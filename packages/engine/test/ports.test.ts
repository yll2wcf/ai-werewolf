import {
  GameAbortedError, getBoard, randomLegalResponse,
  type DecisionRequest, type DecisionResponse, type EngineConfig, type GameEvent,
} from '@ww/shared';
import { expect, it } from 'vitest';
import { runGame } from '../src/index';
import { createRng } from '../src/rng';
import { play, quiet } from './helpers';

const board = getBoard('quick6');
const config: EngineConfig = {
  gameId: '端口测试', seed: '同一场月夜', board, rules: { ...board.rules, sheriff: true, maxDays: 2 },
};

function gate() {
  let open!: () => void;
  const ready = new Promise<void>((resolve) => { open = resolve; });
  return { ready, open };
}

it('同种子同响应逐字节复现，结果与并发决策返回顺序无关', async () => {
  async function simulate(reverse: boolean) {
    const events: GameEvent[] = [];
    const rng = createRng('固定机器人');
    const result = await runGame(config, {
      decide: async (req) => {
        const answer = randomLegalResponse(req, rng);
        const ticks = reverse ? board.playerCount - req.seat : req.seat;
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        if (req.kind === 'wolf_kill' || req.kind === 'vote') {
          return { target: '坏座位', thought: `${req.seat}号在想。` } as unknown as DecisionResponse;
        }
        if (req.kind === 'sheriff_run' || req.kind === 'sheriff_withdraw') return {};
        return answer;
      },
      emit: async (event) => { events.push(event); },
    });
    return JSON.stringify({ events, result });
  }
  expect(await simulate(false)).toBe(await simulate(true));
});

it('并发收集狼刀、上警、退水、警长票和放逐票，独白按座位顺序发布', async () => {
  const groups: Record<string, number[]> = {};
  const observed: Record<string, number[]> = {};
  const events: GameEvent[] = [];
  await runGame({ ...config, rules: { ...config.rules, maxDays: 1 } }, {
    decide: async (req) => {
      const { kind, seat } = req;
      const batch = kind === 'vote' ? req.context : kind;
      if (['wolf_kill', 'sheriff_run', 'sheriff_withdraw', 'sheriff', 'exile'].includes(batch)) {
        (groups[batch] ??= []).push(seat);
        await new Promise<void>((resolve) => setImmediate(resolve));
        observed[batch] ??= [...groups[batch]];
      }
      const thought = `${seat}号独白`;
      if (kind === 'sheriff_run') return { run: seat === 3 || seat === 4, thought };
      if (kind === 'vote' && req.context === 'sheriff') return { target: 3, thought };
      return { ...quiet(req), thought };
    },
    emit: async (event) => { events.push(event); },
  });
  expect(observed).toEqual({
    wolf_kill: expect.arrayContaining(groups.wolf_kill),
    sheriff_run: [1, 2, 3, 4, 5, 6],
    sheriff_withdraw: [3, 4],
    sheriff: [1, 2, 5, 6],
    exile: [1, 2, 3, 4, 5, 6],
  });
  const wolfResult = events.findIndex(({ type }) => type === 'wolf_kill');
  expect(events.slice(wolfResult - 2, wolfResult)).toEqual(groups.wolf_kill.map((seat) =>
    expect.objectContaining({ type: 'thought', about: 'wolf_kill', seat, vis: 'god' })));
  for (const [type, group] of [['sheriff_signup', groups.sheriff_run], ['vote', groups.sheriff]] as const) {
    const index = events.findIndex((event) => event.type === type);
    expect(events.slice(index - group.length, index)).toEqual(group.map((seat) =>
      expect.objectContaining({ type: 'thought', seat, vis: 'god' })));
  }
});

it('逐字段保留有效独白、发言和行动，并执行文本清洗与字数上限', async () => {
  const game = await play('quick6', {}, (req) => {
    if (req.kind === 'wolf_kill') return { target: -1, thought: `  ${'想'.repeat(303)}  ` };
    if (req.kind === 'wolf_chat') {
      return { target: [], thought: '先    听', speech: '  听听\t 大家\n的意见。 ' } as unknown as DecisionResponse;
    }
    if (req.kind === 'speech' && req.context === 'last_words') return { speech: '   \n ' };
    if (req.kind === 'speech' && req.context === 'discussion') {
      return {
        speech: req.seat === 3 ? '  ' : `  发言\n\t 开始 ${'🐺'.repeat(610)}   `,
        explode: req.seat === 3 ? true : '自爆',
      } as unknown as DecisionResponse;
    }
  });
  expect(game.of('wolf_chat')[0].text).toBe('听听 大家 的意见。');
  expect(game.of('thought').find(({ about }) => about === 'wolf_chat')?.text).toBe('先    听');
  expect(game.of('thought').find(({ about }) => about === 'wolf_kill')?.text).toBe('想'.repeat(300));
  expect(game.of('wolf_kill')[0].target).toBeGreaterThanOrEqual(3);
  expect(game.of('speech').filter(({ context }) => context === 'last_words')).toEqual([]);
  const discussion = game.of('speech').filter(({ context }) => context === 'discussion');
  const long = discussion.find(({ seat }) => seat !== 3)!;
  expect([...long.text]).toHaveLength(600);
  expect(long.text.startsWith('发言 开始 🐺')).toBe(true);
  expect(long.text.endsWith('🐺')).toBe(true);
  expect(game.of('self_explode')).toEqual([]);

  const blank = await play('quick6', {}, (req) => req.kind === 'speech' ? { speech: ' \n ' } : undefined);
  expect(blank.of('speech').every(({ text }) => text === '过。')).toBe(true);

  const fields = await play('quick6', {}, (req) => {
    if (req.kind === 'speech' && req.context === 'discussion' && req.seat === 1) {
      return Object.defineProperty({ thought: '保留这一句', explode: true }, 'speech', {
        get: () => { throw new Error('坏字段'); },
      });
    }
  });
  expect(fields.of('self_explode')[0].seat).toBe(1);
  expect(fields.of('thought').find(({ seat }) => seat === 1)?.text).toBe('保留这一句');
  expect(fields.of('speech').find(({ seat }) => seat === 1)?.text).toContain('我暂时没有更多信息');
});

it('发出下一条事件前会等待演出端口', async () => {
  const first = gate();
  const delivered = gate();
  const events: GameEvent[] = [];
  const game = runGame(config, {
    decide: async (req) => quiet(req),
    emit: async (event) => {
      events.push(event);
      if (event.seq === 1) {
        delivered.open();
        await first.ready;
      }
    },
  });
  await delivered.ready;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(events).toHaveLength(1);
  first.open();
  expect((await game).eventCount).toBe(events.length);
});

it('开始前和决策进行中收到中止信号都会抛出中止异常', async () => {
  const controller = new AbortController();
  const waiting = gate();
  const game = runGame(config, {
    signal: controller.signal,
    decide: async () => {
      waiting.open();
      return new Promise<DecisionResponse>(() => {});
    },
    emit: async () => {},
  });
  await waiting.ready;
  controller.abort();
  await expect(game).rejects.toBeInstanceOf(GameAbortedError);

  const events: GameEvent[] = [];
  await expect(runGame(config, {
    signal: controller.signal,
    decide: async () => { throw new Error('不应请求决策'); },
    emit: async (event) => { events.push(event); },
  })).rejects.toBeInstanceOf(GameAbortedError);
  expect(events).toEqual([]);
});

it('非法身份分配回到种子发牌，公开板子构成与实际身份一致', async () => {
  async function deal(roleAssignment?: EngineConfig['roleAssignment']) {
    const events: GameEvent[] = [];
    await runGame({ ...config, roleAssignment, rules: { ...config.rules, maxDays: 0 } }, {
      decide: async (req) => quiet(req),
      emit: async (event) => { events.push(event); },
    });
    return events;
  }

  expect(await deal(['seer', 'seer', 'seer', 'seer', 'seer', 'seer'])).toEqual(await deal());
  const valid = [...board.roles].reverse();
  const events = await deal(valid);
  expect(events.filter((event) => event.type === 'deal').map(({ role }) => role)).toEqual(valid);
  expect(events[0]).toMatchObject({ type: 'game_start', roles: board.roles });
});
