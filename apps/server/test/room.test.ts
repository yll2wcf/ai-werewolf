import { mkdir, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { DecisionResponse, JoinRoomResponse, RoomInfo, RunGame, ServerMessage, SessionInfo } from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import type { Clock } from '../src/clock';
import { begin, connect, game, server, temporary } from './helpers';

const guest = { 'x-test-guest': '1' };
const isHost = ({ headers }: { headers: Record<string, unknown> }) => headers['x-test-guest'] !== '1';
const result = (gameId: string, eventCount: number) =>
  ({ gameId, winner: 'draw' as const, reason: '测试结束', days: 1, roles: [], survivors: [], eventCount });

function manualClock() {
  let now = 0;
  let nextId = 0;
  type Timer = ReturnType<typeof setTimeout>;
  const timers = new Map<Timer, { at: number; callback: () => void }>();
  const clock: Clock = {
    now: () => now,
    setTimeout(callback, ms) {
      const id = ++nextId as unknown as Timer;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
  };
  return {
    clock,
    deadlines: () => [...timers.values()].map(({ at }) => at),
    advance(ms: number) {
      now += ms;
      for (const [id, { at, callback }] of timers) {
        if (at > now) continue;
        timers.delete(id);
        callback();
      }
    },
  };
}

describe('局域网联机', () => {
  it('统一限制访客管理接口，房主和访客均可读取连接信息、静态页面与语音', async () => {
    const dataDir = await temporary();
    const webDir = await temporary();
    const audio = 'c'.repeat(40) + '.mp3';
    await mkdir(join(dataDir, 'tts-cache'));
    await writeFile(join(dataDir, 'tts-cache', audio), '测试音频');
    await writeFile(join(webDir, 'index.html'), '<html>月夜议会</html>');
    const { app } = await server({ isHost, dataDir, webDir });
    for (const url of ['/api/meta', '/api/room', '/api/games/current', '/', '/room', '/tts/' + audio]) {
      expect((await app.inject({ url, headers: guest })).statusCode).toBe(200);
    }
    const cases = [
      ['GET', '/api/providers'], ['PUT', '/api/providers/other'], ['POST', '/api/games'], ['POST', '/api/room'],
      ['DELETE', '/api/room'], ['POST', '/api/room/kick'], ['POST', '/api/room/start'], ['GET', '/api/stats'],
      ['GET', '/api/replays'], ['GET', '/api/replays/unknown/export'], ['POST', '/api/games/current/stop'],
      ['POST', '/api/tts/preview'], ['GET', '/api/unknown'], ['HEAD', '/api/meta'], ['OPTIONS', '/api/providers'],
    ] as const;
    for (const [method, url] of cases) {
      const response = await app.inject({ method, url, headers: guest });
      expect(response.statusCode, method + ' ' + url).toBe(403);
      if (method !== 'HEAD') expect(response.json()).toEqual({ message: '只有房主可以进行这个操作' });
    }
    expect((await app.inject({ url: '/api/session' })).json<SessionInfo>()).toEqual({
      host: true, lan: { reachable: false, urls: [] },
    });
    expect((await app.inject({ url: '/api/session', headers: guest })).json<SessionInfo>()).toEqual({
      host: false, lan: { reachable: false, urls: [] },
    });
    expect((await app.inject({ method: 'POST', url: '/api/room/join', headers: guest, payload: { seat: 1, name: '访客' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/room/leave', headers: guest, payload: { token: '无效' } })).statusCode).toBe(404);
  });

  it('按真实对端地址判断房主并根据实际监听地址列出局域网入口', async () => {
    const { app } = await server();
    await app.listen({ host: '0.0.0.0', port: 0 });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('未获取监听端口');
    const urls = Object.values(networkInterfaces()).flatMap((entries) =>
      (entries ?? []).filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address: ip }) => `http://${ip}:${address.port}`));
    const read = async (remoteAddress: string, forwarded: string) =>
      (await app.inject({ url: '/api/session', remoteAddress, headers: { 'x-forwarded-for': forwarded } })).json<SessionInfo>();
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      expect(await read(ip, '192.0.2.1')).toEqual({ host: true, lan: { reachable: true, urls: [...new Set(urls)] } });
    }
    expect(await read('192.0.2.1', '127.0.0.1')).toEqual({ host: false, lan: { reachable: true, urls: [...new Set(urls)] } });
  });

  it('广播整个房间生命周期，补位、复用入座关系并撤销失效凭证', async () => {
    const answers: DecisionResponse[] = [];
    const engine: RunGame = async ({ gameId }, ports) => {
      await ports.emit({ type: 'deal', seq: 1, day: 0, vis: { seats: [1] }, seat: 1, role: 'villager', teammates: [] });
      await ports.emit({ type: 'deal', seq: 2, day: 0, vis: { seats: [2] }, seat: 2, role: 'werewolf', teammates: [] });
      const answer = await ports.decide({ id: '投票', day: 1, seat: 1, kind: 'vote', context: 'exile', candidates: [2] });
      answers.push(answer);
      return result(gameId, 2);
    };
    const { app } = await server({ isHost, runGame: engine });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const observer = await connect(app, undefined, { guest: true });
    const host = await connect(app, { kind: 'god' });
    let step = 0;
    const change = async (action: () => Promise<unknown>, match: (room: RoomInfo | null) => boolean) => {
      const next = ++step;
      const counts = [observer.all('room').length, host.all('room').length];
      await action();
      await vi.waitFor(() => {
        for (const [index, peer] of [observer, host].entries()) {
          const updates = peer.all('room').slice(counts[index]).map(({ room }) => room);
          expect(updates.some(match), `第 ${next} 次操作的广播 ${JSON.stringify(updates.map((room) => room && ({
            status: room.status, gameId: room.gameId, seats: room.seats.map(({ name, claimed, online }) => ({ name, claimed, online })),
          })))}`).toBe(true);
        }
      });
    };
    expect((await observer.wait('room')).room).toBeNull();
    expect((await host.wait('room')).room).toBeNull();
    const post = (path: string, payload: unknown, headers = {}) =>
      app.inject({ method: 'POST', url: '/api/room' + path, payload: payload as object, headers });
    const claim = async (seat: number, name: string) => {
      const response = await post('/join', { seat, name }, guest);
      expect(response.statusCode).toBe(200);
      const joined = response.json<JoinRoomResponse>();
      expect(joined.token).toMatch(/^[a-f0-9]{32}$/u);
      return joined;
    };
    expect((await post('', game())).statusCode).toBe(400);
    await change(async () => {
      expect((await post('', game('quick6', [1, 2]))).statusCode).toBe(200);
    }, (room) => room?.status === 'waiting');
    expect((await post('/join', { seat: 3, name: '访客' }, guest)).statusCode).toBe(400);
    expect((await post('/join', { seat: 9, name: '访客' }, guest)).statusCode).toBe(404);
    expect((await post('/join', { seat: 1, name: ' \u0001 ' }, guest)).statusCode).toBe(400);

    let first!: JoinRoomResponse;
    let second!: JoinRoomResponse;
    await change(async () => { first = await claim(1, ' \u0001小月\u0000 '); }, (room) => room?.seats[0].name === '小月');
    await change(async () => { second = await claim(2, '小夜'); }, (room) => room?.seats[1].name === '小夜');
    expect((await post('/join', { seat: 1, name: '重复' }, guest)).statusCode).toBe(409);
    const roomPayload = (await app.inject('/api/room')).body;
    expect(roomPayload).not.toContain(first.token);
    expect(roomPayload).not.toContain(second.token);

    let player!: Awaited<ReturnType<typeof connect>>;
    await change(async () => {
      player = await connect(app, { kind: 'seat', seat: 1 }, { guest: true, token: first.token });
    }, (room) => room?.seats[0].online === true);
    expect(await player.wait('welcome')).toMatchObject({ host: false, game: null, events: [], viewer: { kind: 'seat', seat: 1 } });
    expect((await player.wait('room')).room?.seats[0].online).toBe(false);
    async function seatTab(token: string): Promise<WebSocket> {
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws');
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => socket.send(JSON.stringify({ t: 'hello', viewer: { kind: 'seat', seat: 2 }, token })));
        socket.addEventListener('error', () => reject(new Error('测试连接失败')), { once: true });
        socket.addEventListener('message', ({ data }) => {
          const message = JSON.parse(String(data)) as ServerMessage;
          if (message.t === 'welcome') resolve();
          if (message.t === 'error') reject(new Error(message.message));
        });
      });
      return socket;
    }
    let extra!: WebSocket;
    await change(async () => {
      extra = await seatTab(second.token);
    }, (room) => room?.seats[1].online === true);
    const secondTab = await seatTab(second.token);
    extra.close();
    await vi.waitFor(() => expect(extra.readyState).toBe(extra.CLOSED));
    expect((await app.inject('/api/room')).json().room.seats[1].online).toBe(true);
    await change(async () => { secondTab.close(); }, (room) => room?.seats[1].online === false);

    await change(async () => {
      expect((await post('/leave', { token: second.token }, guest)).statusCode).toBe(200);
    }, (room) => room?.seats[1].claimed === false);
    expect((await post('/leave', { token: second.token }, guest)).statusCode).toBe(404);
    await change(async () => { second = await claim(2, '重入'); }, (room) => room?.seats[1].name === '重入');
    const kicked = await connect(app, { kind: 'seat', seat: 2 }, { guest: true, token: second.token });
    await kicked.wait('welcome');
    await change(async () => {
      expect((await post('/kick', { seat: 2 })).statusCode).toBe(200);
    }, (room) => room?.seats[1].claimed === false);
    expect((await kicked.wait('error')).message).toContain('座位凭证无效');

    let firstId = '';
    await change(async () => {
      const response = await post('/start', { seed: '局域网第一局' });
      expect(response.statusCode).toBe(200);
      firstId = response.json().gameId;
    }, (room) => room?.status === 'playing' && room.gameId === firstId);
    const { game: started } = await player.wait('game');
    expect(started).toMatchObject({ gameId: firstId, humanSeats: [1] });
    expect(started.seats[0]).toMatchObject({ name: '小月', brainKind: 'human' });
    expect(started.seats[1]).toMatchObject({ modelLabel: '脚本Bot', brainKind: 'scripted' });
    expect((await post('/join', { seat: 2, name: '晚到' }, guest)).statusCode).toBe(409);
    expect((await post('/leave', { token: first.token }, guest)).statusCode).toBe(409);
    expect((await post('/start', {})).statusCode).toBe(409);
    const { request } = await player.wait('request');
    await change(async () => {
      player.send({ t: 'decision', requestId: request.id, response: { target: 2 } });
      await player.wait('result');
    }, (room) => room?.status === 'waiting' && room.seats[0].claimed && room.gameId === firstId);
    expect(answers).toEqual([{ target: 2 }]);
    expect(player.all('event').map(({ event }) => event.seq)).toEqual([1]);
    expect(host.all('event').map(({ event }) => event.seq)).toEqual([1, 2]);
    expect((await app.inject('/api/replays/' + firstId)).json().config.seed).toBe('局域网第一局');

    let secondId = '';
    await change(async () => {
      const response = await post('/start', {});
      expect(response.statusCode).toBe(200);
      secondId = response.json().gameId;
    }, (room) => room?.status === 'playing' && room.gameId === secondId);
    expect(secondId).not.toBe(firstId);
    await player.wait('request', ({ request }) => request.id.startsWith(secondId));
    await change(async () => {
      expect((await app.inject({ method: 'POST', url: '/api/games/current/stop' })).json().game.status).toBe('aborted');
    }, (room) => room?.status === 'waiting' && room.seats[0].online && room.gameId === secondId);
    await change(async () => {
      expect((await app.inject({ method: 'DELETE', url: '/api/room' })).json()).toEqual({ ok: true });
    }, (room) => room === null);
    player.send({ t: 'hello', viewer: { kind: 'seat', seat: 1 }, token: first.token });
    expect((await player.wait('error')).message).toBe('座位凭证无效，请重新入座');
    expect((await post('/leave', { token: first.token }, guest)).statusCode).toBe(404);
  });

  it('握手区分房主、旁观者和凭证座位，访客无法控制演出', async () => {
    const { app } = await server({ isHost });
    const blockedGod = await connect(app, { kind: 'god' }, { guest: true });
    expect((await blockedGod.wait('error')).message).toBe('只有房主可以使用上帝视角');
    const blockedAudience = await connect(app, { kind: 'audience' }, { guest: true });
    expect((await blockedAudience.wait('error')).message).toBe('房主没有开放旁观');
    for (const kind of ['god', 'audience'] as const) {
      const peer = await connect(app, { kind });
      expect(await peer.wait('welcome')).toMatchObject({ host: true, viewer: { kind } });
    }
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
    await post('/api/room', { ...game('quick6', [1, 2]), allowSpectators: true });
    const { token } = (await post('/api/room/join', { seat: 1, name: '小月' })).json<JoinRoomResponse>();
    const audience = await connect(app, { kind: 'audience' }, { guest: true });
    expect(await audience.wait('welcome')).toMatchObject({ host: false, viewer: { kind: 'audience' } });
    const invalidSeat = await connect(app, { kind: 'seat', seat: 2 }, { guest: true, token });
    expect((await invalidSeat.wait('error')).message).toBe('座位凭证无效，请重新入座');
    invalidSeat.send({ t: 'control', action: 'skip' });
    expect((await invalidSeat.wait('error', ({ message }) => message.includes('控制'))).message).toBe('只有房主可以控制演出');
    audience.send({ t: 'control', action: 'pause' });
    expect((await audience.wait('error')).message).toBe('只有房主可以控制演出');
    const localPlayer = await connect(app, { kind: 'seat', seat: 1 }, { token });
    expect(await localPlayer.wait('welcome')).toMatchObject({ host: true, game: null, viewer: { kind: 'seat', seat: 1 } });
    await post('/api/room/start', {});
    const localWithoutToken = await connect(app, { kind: 'seat', seat: 1 });
    expect(await localWithoutToken.wait('welcome')).toMatchObject({ host: true, game: { status: 'running' }, viewer: { kind: 'seat', seat: 1 } });

    await post('/api/room', { ...game('quick6', [1]), allowSpectators: false });
    expect((await localPlayer.wait('error')).message).toBe('座位凭证无效，请重新入座');
    const stale = await connect(app, { kind: 'seat', seat: 1 }, { guest: true, token });
    expect((await stale.wait('error')).message).toBe('座位凭证无效，请重新入座');
    const closedAudience = await connect(app, { kind: 'audience' }, { guest: true });
    expect((await closedAudience.wait('error')).message).toBe('房主没有开放旁观');
    // 被取消视角的连接继续发心跳时只回 pong，不会每次都收到一个报错。
    for (const peer of [stale, closedAudience]) {
      peer.send({ t: 'ping' });
      await peer.wait('pong');
      expect(peer.all('error')).toHaveLength(1);
    }
    await begin(app);
    expect((await app.inject('/api/room')).json()).toEqual({ room: null });
  });

  it('对局中关房，现有玩家可以答完这局，凭证无法用于重新握手', async () => {
    const { app } = await server({ isHost, runGame: async ({ gameId }, ports) => {
      await ports.decide({ id: '投票', day: 1, seat: 1, kind: 'vote', context: 'exile', candidates: [2] });
      return result(gameId, 0);
    } });
    await app.inject({ method: 'POST', url: '/api/room', payload: game('quick6', [1]) });
    const { token } = (await app.inject({
      method: 'POST', url: '/api/room/join', payload: { seat: 1, name: '小月' },
    })).json<JoinRoomResponse>();
    const player = await connect(app, { kind: 'seat', seat: 1 }, { guest: true, token });
    await player.wait('welcome');
    await app.inject({ method: 'POST', url: '/api/room/start' });
    const { request } = await player.wait('request');
    await app.inject({ method: 'DELETE', url: '/api/room' });
    await vi.waitFor(() => expect(player.all('room').at(-1)?.room).toBeNull());
    expect((await app.inject('/api/games/current')).json().game.status).toBe('running');
    const stale = await connect(app, { kind: 'seat', seat: 1 }, { guest: true, token });
    expect((await stale.wait('error')).message).toBe('座位凭证无效，请重新入座');
    player.send({ t: 'decision', requestId: request.id, response: { target: 2 } });
    await player.wait('result');
    await player.wait('error', ({ message }) => message.includes('凭证无效'));
  });

  it.each([false, true])('离线决策时限与中途重连（重连 %s）', async (reconnect) => {
    const time = manualClock();
    const decisions: DecisionResponse[] = [];
    const { app } = await server({
      clock: time.clock,
      runGame: async ({ gameId }, ports) => {
        decisions.push(await ports.decide({ id: '投票', day: 1, seat: 1, kind: 'vote', context: 'exile', candidates: [2] }));
        return result(gameId, 0);
      },
    });
    const god = await connect(app, { kind: 'god' });
    await god.wait('welcome');
    await begin(app, game('quick6', [1]));
    await vi.waitFor(() => expect(time.deadlines()).toEqual([15_000]));
    time.advance(14_999);
    expect(decisions).toHaveLength(0);
    if (reconnect) {
      const player = await connect(app, { kind: 'seat', seat: 1 });
      const { request, deadlineMs } = await player.wait('request');
      expect(deadlineMs).toBe(45_001);
      expect(time.deadlines()).toEqual([60_000]);
      time.advance(1);
      expect(decisions).toHaveLength(0);
      player.send({ t: 'decision', requestId: request.id, response: { target: 2 } });
    } else {
      time.advance(1);
    }
    await god.wait('result');
    expect(decisions).toEqual([reconnect ? { target: 2 } : { target: 2, meta: { fallback: true, error: '真人决策超时' } }]);
  });

  it('支持通过环境变量覆盖离线时限', async () => {
    vi.stubEnv('WW_OFFLINE_DECISION_MS', '36');
    try {
      const time = manualClock();
      const { app } = await server({ clock: time.clock });
      await begin(app, game('quick6', [1]));
      await vi.waitFor(() => expect(time.deadlines()).toContain(36));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
