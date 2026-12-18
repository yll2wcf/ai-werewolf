import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  canSee, DEFAULT_COMMENTARY, getBoard, type CommentaryCue, type GameEvent, type ProviderProfile, type ReplayFile,
} from '@ww/shared';
import { createCommentator } from './index';

function cueKind(event: GameEvent): CommentaryCue['kind'] | undefined {
  switch (event.type) {
    case 'phase': return event.phase === 'setup' ? 'opening' : undefined;
    case 'night_result': return 'night_recap';
    case 'sheriff_result': return 'sheriff';
    case 'vote': return (event.context === 'exile' || event.context === 'exile_pk') && event.outcome.kind !== 'tie' ? 'vote' : undefined;
    case 'game_over': return 'finale';
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    kind: { type: 'string', default: 'openai' },
    'base-url': { type: 'string', default: 'https://api.deepseek.com/v1' },
    model: { type: 'string', default: 'deepseek-chat' },
    perspective: { type: 'string', default: DEFAULT_COMMENTARY.perspective },
    max: { type: 'string', default: '6' },
  } });
  if (positionals.length !== 1) throw new Error('请提供一份回放文件：SMOKE_API_KEY=<密钥> npx tsx packages/ai/src/commentary/smoke.ts <回放文件路径> [--kind openai|anthropic] [--base-url <地址>] [--model deepseek-chat] [--perspective god|public] [--max 6]');
  const { kind, model, perspective } = values;
  if (kind !== 'openai' && kind !== 'anthropic') throw new Error('--kind 只支持 openai 或 anthropic');
  if (perspective !== 'god' && perspective !== 'public') throw new Error('--perspective 只支持 god 或 public');
  const max = Number(values.max);
  if (!/^\d+$/u.test(values.max) || !Number.isSafeInteger(max)) throw new Error('--max 必须是非负整数');

  const { config, events } = JSON.parse(await readFile(positionals[0], 'utf8')) as ReplayFile;
  const provider: ProviderProfile = {
    id: 'commentary-smoke', name: '实机验证', label: model, enabled: true, kind, model,
    baseURL: values['base-url'], apiKey: process.env.SMOKE_API_KEY,
  };
  let latencyMs = 0;
  let error: string | undefined;
  const commentator = createCommentator({
    provider, board: getBoard(config.boardId), rules: config.rules, seats: config.seats,
    perspective, maxChars: config.presentation.commentary?.maxChars ?? DEFAULT_COMMENTARY.maxChars,
    onTrace(trace) { ({ latencyMs, error } = trace); },
  });
  const viewer = { kind: perspective === 'god' ? 'god' : 'audience' } as const;
  const history: GameEvent[] = [];
  const previous: string[] = [];
  let calls = 0;
  for (const event of events) {
    if (calls >= max) break;
    if (!canSee(event.vis, viewer)) continue;
    history.push(event);
    const kind = cueKind(event);
    if (!kind) continue;
    calls++;
    const line = await commentator.comment({ kind, seq: event.seq, day: event.day }, history, previous);
    if (line) previous.push(line);
    else process.exitCode = 1;
    console.log(`${kind} · 第${event.day}天 · ${latencyMs} 毫秒 · ${line ?? `未生成解说（${error ?? '未知原因'}）`}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '实机验证失败');
  process.exitCode = 1;
});
