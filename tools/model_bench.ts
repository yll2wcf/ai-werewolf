// 模型设置对比：拿一局回放里的真实上下文，让同一个模型档案反复做两类决策（白天发言、狼人夜聊），
// 比较不同「额外请求字段 / JSON 模式」下的答错率、代打率和耗时。给新接入的模型挑设置时用。
//
// 用法：npx tsx tools/model_bench.ts <档案id> [--replay <对局id>] [--n 6] [--c 2] [--variants '<JSON>'] [--host http://127.0.0.1:8787]
//   --replay    取哪一局的上下文，默认最近一局（局越长上下文越重）
//   --n / --c   每种设置每类决策调用几次 / 同时最多几个请求（一个模型占几个座位就填几）
//   --variants  [名称, 覆盖字段] 的数组。覆盖字段可以有 extraBody / jsonMode / model / temperature / timeoutMs，
//               填 null 表示清掉档案里已有的值；整项填 null 表示按档案当前的设置。不传就只测当前设置。
//   例：npx tsx tools/model_bench.ts glm --variants '[["当前",null],["打开思考",{"extraBody":null}],["关闭思考+JSON对象",{"extraBody":{"thinking":{"type":"disabled"}},"jsonMode":"json_object"}]]'
//
// 会真实调用模型接口（产生费用）。密钥只从本机的 data/providers.json 读进内存，不打印。
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  canSee, getBoard, getPersona, reduceEvents,
  type DecisionRequest, type GameEvent, type ProviderProfile, type ReplayFile, type RoleId,
} from '@ww/shared';
import { createAgent } from '../packages/ai/src/index';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  replay: { type: 'string' }, n: { type: 'string', default: '6' }, c: { type: 'string', default: '2' },
  variants: { type: 'string', default: '[["当前设置",null]]' }, host: { type: 'string', default: 'http://127.0.0.1:8787' },
} });
const profileId = positionals[0];
if (!profileId) throw new Error('用法：npx tsx tools/model_bench.ts <档案id> [--replay <对局id>] [--n 6] [--c 2] [--variants <JSON>]');
const N = Number(values.n), C = Number(values.c);
const variants = JSON.parse(values.variants) as [string, Record<string, unknown> | null][];

const saved = (JSON.parse(readFileSync('data/providers.json', 'utf8')) as ProviderProfile[]).find((p) => p.id === profileId);
if (!saved) throw new Error(`模型库里没有档案 ${profileId}`);
const replayId = values.replay ?? (await fetch(`${values.host}/api/replays`).then((r) => r.json()) as { gameId: string; createdAt: string }[])
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.gameId;
if (!replayId) throw new Error('还没有回放可以取上下文，先打一局');
const replay = await fetch(`${values.host}/api/replays/${replayId}`).then((r) => r.json()) as ReplayFile;
const board = getBoard(replay.config.boardId);
if (!board) throw new Error(`回放用的板子 ${replay.config.boardId} 不存在`);
const maxChars = replay.config.presentation.speechMaxChars;

/** 某个座位在第 untilSeq 条事件时看到的局面 */
function scene(seat: number, untilSeq: number) {
  const deal = replay.events.find((e): e is Extract<GameEvent, { type: 'deal' }> => e.type === 'deal' && e.seat === seat)!;
  const viewer = { kind: 'seat' as const, seat, isWolf: deal.role === 'werewolf' };
  const events = replay.events.filter((e) => e.seq <= untilSeq && canSee(e.vis, viewer));
  const dead = new Set(replay.events.flatMap((e) => e.seq <= untilSeq && e.type === 'death' ? [e.seat] : []));
  return { seat, role: deal.role as RoleId, teammates: deal.teammates, events, alive: replay.config.seats.map((s) => s.seat).filter((s) => !dead.has(s)) };
}

// 取这一局里最靠后的一次白天发言和一次狼人夜聊：越靠后上下文越长，越能暴露问题。
const cases: [string, ReturnType<typeof scene>, DecisionRequest][] = [];
const turn = replay.events.findLast((e) => e.type === 'turn' && e.context === 'discussion' && e.seat !== null);
if (turn?.type === 'turn' && turn.seat !== null) {
  cases.push(['白天发言', scene(turn.seat, turn.seq),
    { id: 'bench-speech', seat: turn.seat, day: turn.day, kind: 'speech', context: 'discussion', canExplode: false, maxChars }]);
}
const chat = replay.events.findLast((e) => e.type === 'wolf_chat');
if (chat?.type === 'wolf_chat') {
  const s = scene(chat.seat, chat.seq - 1);
  cases.push(['狼人夜聊', s, { id: 'bench-chat', seat: chat.seat, day: chat.day, kind: 'wolf_chat', round: chat.round, teammates: s.teammates, candidates: s.alive }]);
}
console.log(`${saved.name}（${saved.model}）· 上下文取自对局 ${replayId.slice(0, 8)} · 每种设置每类决策 ${N} 次，同时 ${C} 个`);

for (const [label, patch] of variants) {
  const overrides = Object.fromEntries(Object.entries(patch ?? {}).map(([key, value]) => [key, value ?? undefined]));
  for (const [name, s, request] of cases) {
    const run = async (i: number) => {
      const attempts: { ok: boolean; error?: string }[] = [];
      // 每次调用用独立的档案编号，避免适配器记住“这个接口不支持 JSON 模式”而影响后面的对比。
      const provider = { ...saved, ...overrides, id: `bench-${label}-${name}-${i}` } as ProviderProfile;
      const seat = replay.config.seats.find((x) => x.seat === s.seat)!;
      const agent = createAgent({
        seat, provider, persona: getPersona(seat.personaId), board, rules: replay.config.rules,
        seats: replay.config.seats.map(({ seat: number, name: who }) => ({ seat: number, name: who })), speechMaxChars: maxChars, seed: `bench-${i}`,
        onTrace: (trace) => { attempts.push({ ok: trace.ok, error: trace.error }); },
      });
      const started = Date.now();
      const answer = await agent.decide({ ...request, id: `${request.id}-${i}` }, { role: s.role, teammates: s.teammates, events: s.events, state: reduceEvents(s.events) });
      return { ms: Date.now() - started, firstBad: attempts[0]?.ok === false, fallback: answer.meta?.fallback === true,
        errors: attempts.filter((a) => !a.ok).map((a) => String(a.error).slice(0, 28)) };
    };
    const runs: Awaited<ReturnType<typeof run>>[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(C, N) }, async () => { while (next < N) { const i = next++; runs[i] = await run(i); } }));
    const ms = runs.map((r) => r.ms).sort((a, b) => a - b);
    const errors = [...new Set(runs.flatMap((r) => r.errors))].join(' / ');
    console.log(`${label} · ${name} · 首次答错 ${runs.filter((r) => r.firstBad).length}/${N} · 代打 ${runs.filter((r) => r.fallback).length}/${N}` +
      ` · 中位 ${(ms[Math.floor(N / 2)] / 1000).toFixed(1)}s · 最慢 ${(ms.at(-1)! / 1000).toFixed(1)}s${errors ? ' · ' + errors : ''}`);
  }
}
