import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildTimeline } from '@ww/director';
import {
  BOARDS, COMMENTATOR_VOICE, DEFAULT_COMMENTARY, type CommentaryOptions, type CreateCommentator,
  type CreateGameRequest, type JoinRoomResponse, type ReplayFile, type RunGame,
} from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import { clock } from '../src/clock';
import { begin, connect, game, server } from './helpers';

async function addProvider(app: Awaited<ReturnType<typeof server>>['app']) {
  const response = await app.inject({
    method: 'PUT', url: '/api/providers/host-test', payload: {
      name: '测试解说', kind: 'openai', model: 'commentary-test', label: '测试解说', enabled: true,
    },
  });
  expect(response.statusCode).toBe(200);
}

function enable(input: CreateGameRequest, perspective: CommentaryOptions['perspective'] = 'god') {
  input.presentation = { ...input.presentation, commentary: {
    ...DEFAULT_COMMENTARY, enabled: true, perspective, providerId: 'host-test',
  } };
  return input;
}

describe('解说会话与回放导出', () => {
  it.each(['god', 'public'] as const)('按 %s 视角过滤解说上下文、下发消息并持久化时间', async (perspective) => {
    let now = 10;
    let advanceGame!: () => void;
    const gate = new Promise<void>((resolve) => { advanceGame = resolve; });
    const texts = { opening: '开场解说。', finale: '终局解说。' };
    const optionsSeen = vi.fn();
    const comment = vi.fn<ReturnType<CreateCommentator>['comment']>(async (cue) => {
      if (cue.kind === 'opening') {
        now = 44;
        return texts.opening;
      }
      now = 110;
      return texts.finale;
    });
    const runGame: RunGame = async ({ gameId }, ports) => {
      await ports.emit({ seq: 1, day: 0, vis: { seats: [2] }, type: 'deal', seat: 2, role: 'werewolf', teammates: [] });
      now = 30;
      await ports.emit({ seq: 2, day: 0, vis: 'public', type: 'phase', phase: 'setup' });
      await gate;
      now = 65;
      await ports.emit({ seq: 3, day: 1, vis: 'public', type: 'speech', seat: 2, context: 'discussion', text: '公开发言。' });
      now = 90;
      await ports.emit({ seq: 4, day: 1, vis: 'public', type: 'game_over', winner: 'draw', reason: '联机解说测试结束', roles: [] });
      return { gameId, winner: 'draw', reason: '联机解说测试结束', days: 1, roles: [], survivors: [], eventCount: 4 };
    };
    const synthesize = vi.fn(async (text: string) => ({
      durationMs: 800, audioUrl: '/tts/' + '0'.repeat(40) + '.mp3',
      captions: [{ text, startMs: 0, endMs: 800 }],
    }));
    const log = vi.fn();
    const dispose = vi.fn();
    const { app } = await server({
      runGame, clock: { ...clock, now: () => now }, log,
      tts: { available: true, synthesize },
      createCommentator: (options) => { optionsSeen(options); return { comment, dispose }; },
      isHost: ({ headers }) => headers['x-test-guest'] !== '1',
    });
    await addProvider(app);
    const payload = enable(game('quick6', [1]), perspective);
    payload.presentation!.tts = true;
    expect((await app.inject({
      method: 'POST', url: '/api/room', payload: { ...payload, allowSpectators: true },
    })).statusCode).toBe(200);
    const { token } = (await app.inject({
      method: 'POST', url: '/api/room/join', payload: { seat: 1, name: '小月' },
    })).json<JoinRoomResponse>();
    const god = await connect(app, { kind: 'god' });
    const audience = await connect(app, { kind: 'audience' }, { guest: true });
    const player = await connect(app, { kind: 'seat', seat: 1 }, { guest: true, token });
    try {
      await Promise.all([god, audience, player].map((peer) => peer.wait('welcome')));
      const start = await app.inject({ method: 'POST', url: '/api/room/start' });
      expect(start.statusCode).toBe(200);
      const { gameId } = start.json();
      const opening = await god.wait('commentary');
      expect(opening).toMatchObject({
        line: { id: 'c1', text: texts.opening, afterSeq: 2, vis: perspective },
        media: { durationMs: 0, captions: [{ text: texts.opening, startMs: 0, endMs: 800 }] },
      });
      // 中途进入（或刷新页面）的连接，在握手回应里拿到这个视角能看到的已播解说。
      const late = await Promise.all([
        connect(app, { kind: 'god' }), connect(app, { kind: 'audience' }, { guest: true }),
        connect(app, { kind: 'seat', seat: 1 }, { guest: true, token }),
      ]);
      const backlog = await Promise.all(late.map(async (peer) => (await peer.wait('welcome')).commentary?.map(({ line }) => line.text)));
      expect(backlog).toEqual([[texts.opening], perspective === 'public' ? [texts.opening] : [], []]);
      advanceGame();
      await Promise.all([god, audience, player].map((peer) => peer.wait('result')));
      expect(god.all('commentary').map(({ line }) => line.text)).toEqual([texts.opening, texts.finale]);
      expect(audience.all('commentary').map(({ line }) => line.text)).toEqual(perspective === 'public' ? [texts.opening, texts.finale] : []);
      expect(player.all('commentary')).toEqual([]);
      expect(player.all('event').map(({ event }) => event.seq)).toEqual([2, 3, 4]);
      expect(comment.mock.calls.map(([, events]) => events.map(({ seq }) => seq))).toEqual(
        perspective === 'god' ? [[1, 2], [1, 2, 3, 4]] : [[2], [2, 3, 4]],
      );
      expect(comment.mock.calls.map(([, , previous]) => previous)).toEqual([[], [texts.opening]]);
      expect(optionsSeen).toHaveBeenCalledWith(expect.objectContaining({
        perspective, maxChars: 70, seats: expect.arrayContaining([expect.objectContaining({ seat: 1, name: '小月' })]),
      }));
      for (const text of Object.values(texts)) expect(synthesize).toHaveBeenCalledWith(text, COMMENTATOR_VOICE, expect.any(AbortSignal));
      expect(dispose).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith('解说 · 终局总结 · commentary-test · 20毫秒 · 播出');

      const replay = (await app.inject('/api/replays/' + gameId)).json<ReplayFile>();
      expect(replay.airedAt).toEqual({ 1: 0, 2: 34, 3: 55, 4: 80 });
      expect(replay.commentaryAiredAt).toEqual({ c1: 34, c2: 100 });
      expect(replay.commentary?.map(({ line, media }) => [line.id, line.afterSeq, media.durationMs]))
        .toEqual([['c1', 2, 800], ['c2', 4, 800]]);
      const timeline = buildTimeline(replay, { timebase: 'replay', view: 'god' })!;
      for (const { line } of replay.commentary!) {
        const after = timeline.findIndex(({ seq, commentaryId }) => seq === line.afterSeq && !commentaryId);
        expect(timeline[after + 1]).toMatchObject({ commentaryId: line.id, startMs: timeline[after].endMs });
      }
    } finally {
      advanceGame();
    }
  });

  it('校验解说配置，开局时检查模型启用状态，字数默认 70', async () => {
    const { app } = await server();
    const running = await begin(app, game('quick6', [1]));
    const input = enable(game());
    const commentary = input.presentation!.commentary!;
    for (const invalid of [
      { enabled: 'true' }, { providerId: 123 }, { perspective: 'audience' },
      { voice: null }, { maxChars: 19 }, { maxChars: 121 }, { maxChars: 20.5 },
    ]) {
      const response = await app.inject({ method: 'POST', url: '/api/games', payload: {
        ...input, presentation: { commentary: { ...commentary, ...invalid } },
      } });
      expect(response.statusCode).toBe(400);
    }
    const missing = await app.inject({ method: 'POST', url: '/api/games', payload: input });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toBe('解说模型档案不存在或未启用');
    const disabled = await app.inject({ method: 'POST', url: '/api/games', payload: {
      ...input, presentation: { commentary: { ...commentary, providerId: 'deepseek' } },
    } });
    expect(disabled.statusCode).toBe(400);
    expect((await app.inject('/api/games/current')).json().game.gameId).toBe(running);
    await addProvider(app);
    const response = await app.inject({ method: 'POST', url: '/api/games', payload: {
      ...input, presentation: { tts: false, commentary: { ...commentary, maxChars: undefined } },
    } });
    expect(response.statusCode).toBe(200);
    const id = response.json().gameId;
    expect((await app.inject('/api/games/current')).json().game).toMatchObject({ gameId: id, presentation: { commentary: { maxChars: 70 } } });
  });

  it.each([null, '解说词。'])('解说返回 %s 或语音合成失败时仍可结算', async (text) => {
    const log = vi.fn();
    const synthesize = vi.fn(async () => { throw new Error('模拟合成失败'); });
    const { app } = await server({
      log, createCommentator: () => ({ comment: async () => text }),
      tts: { available: true, synthesize },
      runGame: async ({ gameId }, ports) => {
        await ports.emit({ seq: 1, day: 1, vis: 'public', type: 'game_over', winner: 'draw', reason: '测试结束', roles: [] });
        return { gameId, winner: 'draw', reason: '测试结束', days: 1, roles: [], survivors: [], eventCount: 1 };
      },
    });
    await addProvider(app);
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    const input = enable(game());
    input.presentation!.tts = true;
    const id = await begin(app, input);
    await god.wait('result');
    expect(synthesize).toHaveBeenCalledTimes(text ? 1 : 0);
    expect(god.all('commentary')).toEqual([]);
    expect((await app.inject('/api/replays/' + id)).json()).toMatchObject({ commentary: [], airedAt: { 1: 0 } });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^解说 · 终局总结 · commentary-test · \d+毫秒 · 失败$/u));
  });

  it.each(BOARDS)('$name 开解说后仍可跑完整局', async (board) => {
    const { app } = await server({ createCommentator: () => ({
      comment: async (cue) => `第${cue.seq}个事件之后的联调解说。`,
    }) });
    await addProvider(app);
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    const gameId = await begin(app, enable(game(board.id)));
    const { result } = await god.wait('result');
    expect(result.gameId).toBe(gameId);
    const replay = (await app.inject('/api/replays/' + gameId)).json<ReplayFile>();
    expect(replay.events.at(-1)?.type).toBe('game_over');
    const finale = replay.commentary?.at(-1);
    expect(finale?.line).toMatchObject({ cue: { kind: 'finale' }, afterSeq: replay.events.at(-1)?.seq });
    expect(finale?.media.durationMs).toBe(900 + 95 * Array.from(finale!.line.text).length);
    expect(Object.keys(replay.airedAt!)).toHaveLength(result.eventCount);
  });

  it('导出四种格式，按下载契约传文件名、类型和时间基准错误', async () => {
    const { app, dir } = await server();
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    const gameId = await begin(app, game());
    await god.wait('result');
    const url = '/api/replays/' + gameId + '/export';
    const formats = [
      ['chapters', 'text/plain', '开局'], ['csv', 'text/csv', '开始,结束'],
      ['srt', 'application/x-subrip', ' --> '], ['subtitles', 'application/x-subrip', '法官：'],
    ] as const;
    for (const [format, mime, content] of formats) {
      const response = await app.inject(url + '?format=' + format + '&timebase=replay&view=audience');
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain(mime);
      expect(response.body).toContain(content);
      const disposition = String(response.headers['content-disposition']);
      expect(disposition).toMatch(/^attachment; filename="moonlit-council-[a-z]+\.[a-z]+"; filename\*=UTF-8''/u);
      expect(decodeURIComponent(disposition.split("UTF-8''")[1])).toContain('月夜议会-预女');
    }
    expect((await app.inject(url)).body).toContain('00:00:00 开局');
    expect((await app.inject(url + '?timebase=live')).statusCode).toBe(200);
    for (const query of ['format=mp4', 'timebase=wall', 'view=public', 'format=csv&format=srt']) {
      expect((await app.inject(url + '?' + query)).statusCode).toBe(400);
    }
    expect((await app.inject('/api/replays/不存在/export')).statusCode).toBe(404);
    const replay = (await app.inject('/api/replays/' + gameId)).json<ReplayFile>();
    delete replay.airedAt;
    await writeFile(join(dir, 'replays', 'legacy.json'), JSON.stringify(replay));
    const old = await app.inject('/api/replays/legacy/export?timebase=live');
    expect(old.statusCode).toBe(400);
    expect(old.json().message).toBe('这局没有直播时刻记录，请改用回放时间线导出。');
    expect((await app.inject('/api/replays/legacy/export')).statusCode).toBe(200);
  });
});
