import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOARDS, canSee, isPrivateDecision, randomLegalResponse, type AgentContext, type DecisionRequest, type GameEvent,
  type ReplayFile, type ReplaySummary, type RunGame, type StatsResponse, type Viewer,
} from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import { clock } from '../src/clock';
import { begin, connect, fakeAgent, game, server } from './helpers';

describe('对局会话', () => {
  it('四个板子通过真实引擎结算并持久化回放、追踪和模型天梯', async () => {
    vi.stubEnv('WW_PACING_SCALE', '0');
    try {
      const { app, dir } = await server({ pacingScale: undefined });
      const god = await connect(app, { kind: 'god' });
      expect((await god.wait('welcome')).game).toBeNull();
      const gameIds: string[] = [];
      for (const board of BOARDS) {
        const gameId = await begin(app, game(board.id));
        gameIds.push(gameId);
        const { result } = await god.wait('result', (message) => message.result.gameId === gameId);
        const response = await app.inject('/api/replays/' + gameId);
        expect(response.statusCode).toBe(200);
        const replay = response.json<ReplayFile>();
        expect(replay).toMatchObject({ version: 1, config: { gameId, boardId: board.id, rules: board.rules }, result });
        expect(replay.events).toHaveLength(result.eventCount);
        expect(replay.events.map((event) => event.seq)).toEqual(Array.from({ length: result.eventCount }, (_, index) => index + 1));
        expect(replay.events.at(-1)?.type).toBe('game_over');
        expect(Object.keys(replay.media)).toHaveLength(result.eventCount);
        expect(replay.traces?.length).toBeGreaterThan(0);
        const log = await readFile(join(dir, 'logs', gameId + '.jsonl'), 'utf8');
        expect(log.trim().split('\n').map((line) => JSON.parse(line))).toEqual(replay.traces);
      }

      const summaries = (await app.inject('/api/replays')).json<ReplaySummary[]>();
      expect(summaries.map(({ gameId }) => gameId)).toEqual(gameIds.reverse());
      expect(summaries.every(({ winner, seats }) => winner && seats.every(({ role }) => role))).toBe(true);
      const stats = (await app.inject('/api/stats')).json<StatsResponse>();
      expect(stats.totalGames).toBe(4);
      expect(stats.models.reduce((sum, model) => sum + model.games, 0)).toBe(39);
      for (const model of stats.models) {
        expect(model.games).toBe(model.goodGames + model.wolfGames);
        expect(model.wins).toBe(model.goodWins + model.wolfWins);
        expect(model.fallbacks).toBe(0);
      }
      expect(JSON.parse(await readFile(join(dir, 'stats.json'), 'utf8'))).toEqual(stats);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('按真实引擎的发牌结果过滤观众、狼人与非狼玩家的事件、请求和思考状态', async () => {
    const contexts: { request: DecisionRequest; context: AgentContext }[] = [];
    const { app } = await server({
      humanDecisionMs: 1500, humanSpeechMs: 1500,
      createAgent: (options) => {
        const agent = fakeAgent(options);
        return { seat: agent.seat, decide: (request, context) => {
          contexts.push({ request, context });
          return agent.decide(request, context);
        } };
      },
    });
    const god = await connect(app, { kind: 'god' });
    const audience = await connect(app, { kind: 'audience' });
    await Promise.all([god.wait('welcome'), audience.wait('welcome')]);
    const gameId = await begin(app, game('quick6', [1, 3]));
    const wolf = await connect(app, { kind: 'seat', seat: 1 });
    const good = await connect(app, { kind: 'seat', seat: 3 });
    for (const player of [wolf, good]) {
      player.handlers.add((message) => {
        if (message.t === 'request') player.send({
          t: 'decision', requestId: message.request.id, response: randomLegalResponse(message.request, () => 0.43),
        });
      });
      for (const { request } of player.all('request')) {
        player.send({ t: 'decision', requestId: request.id, response: randomLegalResponse(request, () => 0.43) });
      }
    }
    expect((await wolf.wait('welcome')).viewer).toEqual({ kind: 'seat', seat: 1, isWolf: true });
    expect((await good.wait('welcome')).viewer).toEqual({ kind: 'seat', seat: 3, isWolf: false });
    await Promise.all([god, audience, wolf, good].map((peer) => peer.wait('result', (message) => message.result.gameId === gameId)));
    const history = (peer: typeof audience) => [...peer.all('welcome').flatMap(({ events }) => events), ...peer.all('event').map(({ event }) => event)];
    expect(history(audience).every((event) => event.vis === 'public')).toBe(true);
    expect(history(wolf).some((event) => event.type === 'wolf_chat')).toBe(true);
    expect(history(good).some((event) => event.type === 'wolf_chat')).toBe(false);

    for (const [peer, seat, isWolf] of [[wolf, 1, true], [good, 3, false]] as const) {
      const viewer: Viewer = { kind: 'seat', seat, isWolf };
      expect(history(peer).every(({ vis }) => canSee(vis, viewer))).toBe(true);
      expect(peer.all('request').every(({ request }) => request.seat === seat)).toBe(true);
      expect(peer.all('thinking').filter(({ kind }) => isPrivateDecision(kind)).every(({ seats }) => seats[0] === seat)).toBe(true);
    }
    expect(wolf.all('thinking').some(({ kind, active }) => isPrivateDecision(kind) && active)).toBe(true);
    expect(god.all('thinking').some(({ kind, active }) => isPrivateDecision(kind) && active)).toBe(true);
    expect(audience.all('thinking').some(({ kind }) => isPrivateDecision(kind))).toBe(false);
    expect(audience.all('request')).toHaveLength(0);
    expect(god.all('request')).toHaveLength(0);
    expect(contexts.length).toBeGreaterThan(0);
    for (const { request, context } of contexts) {
      expect(context.state.seats[request.seat - 1].role).toBe(context.role);
      expect(context.events.every(({ vis }) => canSee(vis, {
        kind: 'seat', seat: request.seat, isWolf: context.role === 'werewolf',
      }))).toBe(true);
      expect(context.teammates).toEqual(context.role === 'werewolf' ? [1] : []);
    }
  });

  it('真人听完后收请求，重连补发，拒绝错误编号和非法选择，超时计入代打', async () => {
    const accepted: unknown[] = [];
    const synthesized: string[] = [];
    let reconnectElapsed = 0;
    const scriptedEngine: RunGame = async ({ gameId }, ports) => {
      const events: GameEvent[] = [
        { type: 'deal', seq: 1, day: 0, vis: { seats: [1] }, seat: 1, role: 'villager', teammates: [] },
        { type: 'speech', seq: 2, day: 1, vis: 'public', seat: 2, context: 'discussion', text: '上一位玩家的发言。' },
      ];
      for (const event of events) await ports.emit(event);
      const answer = await ports.decide({ id: '真人发言', day: 1, seat: 1, kind: 'speech', maxChars: 30, canExplode: false, context: 'discussion' });
      accepted.push(answer);
      await ports.emit({ type: 'speech', seq: 3, day: 1, vis: 'public', seat: 1, context: 'discussion', text: answer.speech! });
      accepted.push(await ports.decide({ id: '真人投票', day: 1, seat: 1, kind: 'vote', candidates: [2], context: 'exile' }));
      return { gameId, winner: 'draw', reason: '测试结束', days: 1, roles: [{ seat: 1, role: 'villager' }], survivors: [1], eventCount: 3 };
    };
    const { app } = await server({
      runGame: scriptedEngine, humanSpeechMs: 1000, humanDecisionMs: 80, pacingScale: 0.2,
      clock: { ...clock, now: () => clock.now() + reconnectElapsed },
      tts: { available: true, synthesize: async (text) => {
        synthesized.push(text);
        return { durationMs: 300, audioUrl: '/tts/测试.mp3' };
      } },
    });
    const input = game('quick6', [1, 2]);
    input.presentation = { tts: true };
    await begin(app, input);
    const first = await connect(app, { kind: 'seat', seat: 1 });
    const other = await connect(app, { kind: 'seat', seat: 2 });
    await first.wait('welcome');
    expect(first.all('request')).toHaveLength(0);
    const { request, deadlineMs } = await first.wait('request', ({ request }) => request.kind === 'speech');
    first.socket.terminate();
    reconnectElapsed += 20;
    const reconnect = await connect(app, { kind: 'seat', seat: 1 });
    const repeated = await reconnect.wait('request', ({ request: pending }) => pending.id === request.id);
    expect(reconnect.received.slice(0, 3).map((message) => message.t)).toEqual(['room', 'welcome', 'request']);
    expect(repeated.deadlineMs).toBeGreaterThan(0);
    expect(repeated.deadlineMs).toBeLessThan(deadlineMs);
    const sameSeat = await connect(app, { kind: 'seat', seat: 1 });
    await sameSeat.wait('request', ({ request: pending }) => pending.id === request.id);
    reconnect.send({ t: 'decision', requestId: '不存在的编号', response: { speech: '错编号' } });
    other.send({ t: 'decision', requestId: request.id, response: { speech: '其他座位冒交' } });
    reconnect.send({ t: 'decision', requestId: request.id, response: { explode: true } });
    reconnect.send({ t: 'ping' });
    await reconnect.wait('pong');
    expect(accepted).toHaveLength(0);
    reconnect.send({ t: 'decision', requestId: request.id, response: { speech: '我是真人发言。', meta: { fallback: true } } });
    await vi.waitFor(() => expect(sameSeat.all('welcome')).toHaveLength(2));
    expect(sameSeat.all('request_cancel')).toHaveLength(0);
    const vote = await reconnect.wait('request', ({ request }) => request.kind === 'vote');
    reconnect.send({ t: 'decision', requestId: vote.request.id, response: { target: 99 } });
    await reconnect.wait('request_cancel', (message) => message.requestId === vote.request.id);
    await reconnect.wait('result');
    expect(accepted).toEqual([{ speech: '我是真人发言。', explode: false }, { target: 2, meta: { fallback: true, error: '真人决策超时' } }]);
    expect(synthesized).toEqual(['上一位玩家的发言。', '我是真人发言。']);
    expect(other.all('request')).toHaveLength(0);
    expect((await app.inject('/api/stats')).json<StatsResponse>().models[0].fallbacks).toBe(1);
  });

  it('中止暂停中的对局，保存未播事件并让新对局接管', async () => {
    const { app } = await server({ pacingScale: 1 });
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    const firstId = await begin(app);
    await god.wait('event', ({ event }) => event.type === 'game_start');
    god.send({ t: 'control', action: 'pause' });
    await god.wait('playback', ({ playback }) => playback.paused);
    god.send({ t: 'hello', viewer: { kind: 'audience' } });
    const welcome = await god.wait('welcome', ({ game }) => game?.gameId === firstId);
    expect(welcome.events.map(({ type }) => type)).toEqual(['game_start']);
    expect(welcome.viewer.kind).toBe('audience');
    const replacement = await begin(app);
    await god.wait('game', ({ game }) => game.gameId === replacement);
    const replay = (await app.inject('/api/replays/' + firstId)).json<ReplayFile>();
    expect(replay.result).toBeNull();
    expect(replay.events.some(({ type }) => type === 'deal')).toBe(true);
    expect(replay.events.some(({ type }) => type === 'phase')).toBe(true);
    expect(god.all('welcome').some(({ game }) => game?.status === 'aborted')).toBe(true);
    expect((await app.inject({ method: 'POST', url: '/api/games/current/stop' })).json().game.status).toBe('aborted');
    expect((await app.inject('/api/stats')).json<StatsResponse>().totalGames).toBe(0);
  });

  it('替换对局时撤销旧请求，迟到的旧决策无法提交到新局', async () => {
    const { app } = await server();
    const input = game('quick6', [1]);
    await begin(app, input);
    const player = await connect(app, { kind: 'seat', seat: 1 });
    const first = await player.wait('request');
    await begin(app, input);
    await player.wait('request_cancel', ({ requestId }) => requestId === first.request.id);
    const next = await player.wait('request', ({ request }) => request.id !== first.request.id);
    expect(next.request.kind).toBe(first.request.kind);
    player.send({ t: 'decision', requestId: first.request.id, response: { speech: '旧对局的发言。' } });
    player.send({ t: 'ping' });
    await player.wait('pong');
    expect(player.all('event').some(({ event }) => event.type === 'wolf_chat' && event.text === '旧对局的发言。')).toBe(false);
    player.send({ t: 'decision', requestId: next.request.id, response: { speech: '新对局的发言。' } });
    await player.wait('event', ({ event }) => event.type === 'wolf_chat' && event.text === '新对局的发言。');
  });

  it('强制终止卡死的代理，记录超时与异常代打并保留完整对局', async () => {
    const stuck: AbortSignal[] = [];
    const { app } = await server({
      clock: { ...clock, setTimeout: (callback, ms) => clock.setTimeout(callback, ms === 5001 ? 5 : ms) },
      createAgent: (options) => {
        const agent = fakeAgent(options);
        return { seat: agent.seat, decide(request, context) {
          if (request.seat === 1 && request.kind === 'wolf_chat') {
            stuck.push(context.signal!);
            return new Promise(() => undefined);
          }
          if (request.seat === 2 && request.kind === 'wolf_chat') throw new Error('测试代理拒绝决策');
          return agent.decide(request, context);
        } };
      },
    });
    await app.inject({
      method: 'PUT', url: '/api/providers/test', payload: { id: 'test', name: '测试', label: '测试', model: 'test', kind: 'openai', enabled: true, timeoutMs: 1 },
    });
    const input = game();
    input.seats[0].brain = { kind: 'llm', providerId: 'test' };
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    const id = await begin(app, input);
    await god.wait('result', ({ result }) => result.gameId === id);
    expect(stuck.length).toBeGreaterThan(0);
    expect(stuck.every((signal) => signal.aborted)).toBe(true);
    const replay = (await app.inject('/api/replays/' + id)).json<ReplayFile>();
    const fallbacks = replay.traces?.filter(({ fallback }) => fallback) ?? [];
    expect(fallbacks.map(({ error }) => error)).toContain('AI 决策超时');
    expect(fallbacks.map(({ error }) => error)).toContain('测试代理拒绝决策');
    expect((await app.inject('/api/stats')).json<StatsResponse>().models.find(({ label }) => label === '月光模型')?.fallbacks).toBe(fallbacks.length);
  });
});
