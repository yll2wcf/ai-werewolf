import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import serveStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyRequest } from 'fastify';
import { ExportError, formatExport } from '@ww/director';
import {
  BOARDS, EDGE_VOICES, PERSONAS, ROLES, type ClientMessage, type CreateGameResponse, type GameConfig, type MetaResponse,
  type ServerMessage, type SessionInfo, type TestProvider, type ViewerSpec,
} from '@ww/shared';
import { createGameSession, type GameSession, type SessionDependencies } from './game/session';
import { Hub, type Peer } from './game/hub';
import { isHostAddress, lanInfo } from './lan';
import { Room, RoomError } from './room';
import { ProviderStore, redactKey } from './stores/providers';
import { ReplayStore } from './stores/replays';
import { StatsStore } from './stores/stats';
import { TtsService, type SpeechService } from './tts';
import { choice, gameConfig, InputError, isObject, object, providerProfile, voiceConfig } from './validation';
import pkg from '../package.json';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const IDLE_PLAYBACK = { paused: false, speed: 1 };
const GUEST_API = new Set([
  'GET /api/meta', 'GET /api/session', 'GET /api/room', 'GET /api/games/current', 'POST /api/room/join', 'POST /api/room/leave',
]);
const INVALID_TOKEN = '座位凭证无效，请重新入座';

type AppDependencies = Omit<SessionDependencies, 'tts' | 'hub' | 'replays' | 'stats' | 'logsDir'> & {
  testProvider: TestProvider; tts?: SpeechService; dataDir?: string; webDir?: string;
  isHost?: (request: FastifyRequest) => boolean;
};

function allowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function sameHost(origin: string, host?: string): boolean {
  try { return new URL(origin).host === host; } catch { return false; }
}

function viewerSpec(value: unknown): ViewerSpec | undefined {
  if (!isObject(value)) return;
  if (value.kind === 'god' || value.kind === 'audience') return { kind: value.kind };
  if (value.kind === 'seat' && typeof value.seat === 'number' && Number.isSafeInteger(value.seat) && value.seat > 0) {
    return { kind: 'seat', seat: value.seat };
  }
}

function control(value: Record<string, unknown>): Extract<ClientMessage, { t: 'control' }> | undefined {
  switch (value.action) {
    case 'pause':
    case 'resume':
    case 'skip':
    case 'stop': return { t: 'control', action: value.action };
    case 'speed':
      if (typeof value.value === 'number' && Number.isFinite(value.value)) return { t: 'control', action: 'speed', value: value.value };
  }
}

function deadline(value?: string): number | undefined {
  if (!value) return;
  const ms = Number(value);
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : undefined;
}

export async function createApp(deps: AppDependencies) {
  const dataDir = resolve(deps.dataDir ?? process.env.WW_DATA_DIR ?? join(ROOT, 'data'));
  const webDir = resolve(deps.webDir ?? join(ROOT, 'apps/web/dist'));
  const cacheDir = join(dataDir, 'tts-cache');
  const providers = await ProviderStore.open(join(dataDir, 'providers.json'));
  const replays = new ReplayStore(join(dataDir, 'replays'));
  const stats = new StatsStore(join(dataDir, 'stats.json'));
  const voiceService = deps.tts ? undefined : new TtsService(cacheDir, process.env.WW_PYTHON ?? join(ROOT, '.venv/bin/python'));
  const tts = deps.tts ?? voiceService!;
  const hub = new Hub();
  const isHost = deps.isHost ?? ((request: FastifyRequest) => isHostAddress(request.raw.socket?.remoteAddress));
  const sessionDeps: SessionDependencies = {
    ...deps, tts, hub, replays, stats, logsDir: join(dataDir, 'logs'),
    humanSpeechMs: deps.humanSpeechMs ?? deadline(process.env.WW_HUMAN_SPEECH_MS),
    humanDecisionMs: deps.humanDecisionMs ?? deadline(process.env.WW_HUMAN_DECISION_MS),
    offlineDecisionMs: deps.offlineDecisionMs ?? deadline(process.env.WW_OFFLINE_DECISION_MS),
    commentaryWaitMs: deps.commentaryWaitMs ?? deadline(process.env.WW_COMMENTARY_WAIT_MS),
    finaleWaitMs: deps.finaleWaitMs ?? deadline(process.env.WW_FINALE_WAIT_MS),
  };
  let current: GameSession | undefined;
  let room: Room | undefined;
  let changes = Promise.resolve();
  let closing = false;
  function change<T>(work: () => Promise<T>): Promise<T> {
    const next = changes.then(work);
    changes = next.then(() => undefined, () => undefined);
    return next;
  }

  const roomInfo = () => room?.info((seat, token) => hub.seatOnline(seat, token)) ?? null;
  function publishRoom(): void {
    const info = roomInfo();
    hub.eachPeer((peer) => peer.send({ t: 'room', room: info }));
  }

  function requireRoom(): Room {
    if (!room) throw new RoomError(404, '当前没有联机房间');
    return room;
  }

  function pruneRoomPeers(): void {
    hub.each((peer, viewer) => {
      if (viewer.kind === 'seat' && peer.token && !room?.matches(viewer.seat, peer.token)) {
        peer.token = undefined;
        peer.viewer = undefined;
        peer.send({ t: 'error', message: INVALID_TOKEN });
      } else if (!peer.host && viewer.kind === 'audience' && !room?.allowSpectators) {
        peer.viewer = undefined;
        peer.send({ t: 'error', message: '房主没有开放旁观' });
      }
    });
  }

  function changePeer(shift: () => void): void {
    const before = roomInfo()?.seats.map(({ online }) => online).join();
    shift();
    if (roomInfo()?.seats.map(({ online }) => online).join() !== before) publishRoom();
  }

  async function startGame(config: GameConfig, gameRoom?: Room): Promise<CreateGameResponse> {
    if (closing) throw new Error('服务正在关闭');
    const session = createGameSession({ config, providers, deps: sessionDeps });
    await current?.stop();
    if (!gameRoom && room) {
      room = undefined;
      publishRoom();
    }
    pruneRoomPeers();
    current = session;
    if (gameRoom) {
      gameRoom.started(config.gameId);
      publishRoom();
    }
    void session.start().then(() => {
      if (gameRoom && room === gameRoom && gameRoom.gameId === config.gameId) {
        gameRoom.finished();
        publishRoom();
      } else if (!room) {
        pruneRoomPeers();
      }
    });
    return { gameId: config.gameId };
  }

  function welcomeIdle(peer: Peer, viewer: ViewerSpec): void {
    peer.send({ t: 'welcome', viewer: viewer.kind === 'seat' ? { ...viewer, isWolf: false } : viewer,
      host: peer.host, game: null, events: [], playback: IDLE_PLAYBACK });
  }

  const app = Fastify();
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0];
    const routePath = request.routeOptions.url ?? path;
    const apiPath = /^\/api(?:\/|$)/u;
    if ((apiPath.test(path) || apiPath.test(routePath)) && !GUEST_API.has(`${request.method} ${routePath}`) && !isHost(request)) {
      return reply.code(403).send({ message: '只有房主可以进行这个操作' });
    }
  });
  app.addHook('onClose', async () => {
    closing = true;
    await change(async () => { await current?.stop(); });
    voiceService?.close();
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof InputError) return reply.code(400).send({ message: error.message });
    if (error instanceof RoomError) return reply.code(error.statusCode).send({ message: error.message });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ message: '请求格式不正确或超出限制' });
    (deps.log ?? console.error)('服务器处理请求失败');
    return reply.code(500).send({ message: '服务器处理请求失败' });
  });
  try {
    await app.register(cors, { origin: (origin, next) => next(null, !!origin && allowedOrigin(origin)), methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'] });
    await app.register(websocket, { options: { maxPayload: 64 * 1024 } });
    await app.register(serveStatic, { root: cacheDir, serve: false, decorateReply: true });
    app.get('/ws', {
      websocket: true,
      preValidation(request, reply, done) {
        const origin = request.headers.origin;
        if (origin && !allowedOrigin(origin) && !sameHost(origin, request.headers.host)) {
          void reply.code(403).send({ message: '此来源不能连接对局' });
          return;
        }
        done();
      },
    }, (socket, request) => {
      const peer = hub.attach((message: ServerMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      }, isHost(request));
      peer.send({ t: 'room', room: roomInfo() });
      const fail = (message: string) => peer.send({ t: 'error', message });
      const detach = () => changePeer(() => hub.detach(peer));
      socket.on('close', detach);
      socket.on('error', detach);
      socket.on('message', (data: Buffer) => {
        let message: unknown;
        try { message = JSON.parse(data.toString()); } catch { return fail('连接消息必须是有效的 JSON'); }
        if (!isObject(message)) return fail('连接消息必须是对象');
        if (message.t === 'hello') {
          const viewer = viewerSpec(message.viewer);
          if (!viewer) return fail('无效的观战视角');
          if (!peer.host && viewer.kind === 'god') return fail('只有房主可以使用上帝视角');
          if (!peer.host && viewer.kind === 'audience' && !room?.allowSpectators) return fail('房主没有开放旁观');
          let token: string | undefined;
          let session = current;
          if (viewer.kind === 'seat') {
            if (typeof message.token === 'string' && room?.matches(viewer.seat, message.token)) token = message.token;
            if (!peer.host && !token) return fail(INVALID_TOKEN);
            const human = current?.info.humanSeats.includes(viewer.seat);
            if (token && (!human || current?.info.status !== 'running' || room?.gameId !== current.config.gameId)) {
              session = undefined;
            } else if (!human) {
              return fail('只有真人座位可以进入玩家视角');
            }
          }
          changePeer(() => {
            peer.viewer = viewer;
            peer.token = token;
            if (session) session.welcome(peer, viewer);
            else welcomeIdle(peer, viewer);
          });
          return;
        }
        // 心跳不要求先握手：房间关闭后被取消视角的连接还会继续发心跳，不能每次都回一个报错。
        if (message.t === 'ping') { peer.send({ t: 'pong' }); return; }
        if (message.t === 'control' && !peer.host) return fail('只有房主可以控制演出');
        if (!peer.viewer) return fail('请先选择观战视角');
        switch (message.t) {
          case 'decision':
            if (peer.viewer.kind === 'seat' && typeof message.requestId === 'string') {
              current?.submit(peer, message.requestId, message.response);
            }
            break;
          case 'control': {
            const command = control(message);
            if (!command) return fail('无效的演出控制指令');
            if (command.action === 'stop') void change(async () => { await current?.stop(); }).catch(() => fail('中止对局失败'));
            else void current?.control(command);
            break;
          }
          default: fail('未知的连接消息');
        }
      });
    });

    app.get('/api/meta', (): MetaResponse => ({
      boards: BOARDS, roles: ROLES, personas: PERSONAS, voices: EDGE_VOICES, ttsAvailable: tts.available, version: pkg.version,
    }));
    app.get('/api/session', (request): SessionInfo => ({ host: isHost(request), lan: lanInfo(app.server.address()) }));
    app.get('/api/room', () => ({ room: roomInfo() }));
    app.post('/api/room', (request) => {
      const next = new Room(request.body);
      return change(async () => {
        await current?.stop();
        room = next;
        pruneRoomPeers();
        publishRoom();
        return { room: roomInfo() };
      });
    });
    app.post('/api/room/join', (request) => change(async () => {
      const joined = requireRoom().join(request.body);
      publishRoom();
      return joined;
    }));
    app.post('/api/room/leave', (request) => change(async () => {
      if (!room) throw new RoomError(404, INVALID_TOKEN);
      room.leave(request.body);
      pruneRoomPeers();
      publishRoom();
      return { ok: true };
    }));
    app.post('/api/room/kick', (request) => change(async () => {
      requireRoom().kick(request.body);
      pruneRoomPeers();
      publishRoom();
      return { room: roomInfo() };
    }));
    app.post('/api/room/start', (request) => change(async () => {
      const activeRoom = requireRoom();
      return startGame(activeRoom.configForStart(request.body), activeRoom);
    }));
    app.delete('/api/room', () => change(async () => {
      const playing = current?.info.status === 'running' && room?.gameId === current.config.gameId;
      room = undefined;
      // 正在参战的连接可以打完这一局，新的握手仍需有效凭证。
      if (!playing) pruneRoomPeers();
      publishRoom();
      return { ok: true };
    }));
    app.get('/api/providers', () => providers.list());
    app.put<{ Params: { id: string } }>('/api/providers/:id', (request) =>
      providers.put(providerProfile(request.params.id, request.body)));
    app.delete<{ Params: { id: string } }>('/api/providers/:id', async (request, reply) => {
      if (!await providers.delete(request.params.id)) return reply.code(404).send({ message: '找不到该模型档案' });
      return { ok: true };
    });
    app.post<{ Params: { id: string } }>('/api/providers/:id/test', async (request, reply) => {
      const profile = providers.get(request.params.id);
      if (!profile) return reply.code(404).send({ message: '找不到该模型档案' });
      const start = performance.now();
      try {
        const result = await deps.testProvider(profile);
        return {
          ok: result.ok, latencyMs: result.latencyMs,
          sample: redactKey(result.sample, profile.apiKey), error: redactKey(result.error, profile.apiKey),
        };
      } catch {
        return { ok: false, latencyMs: Math.round(performance.now() - start), error: '模型连通性测试失败' };
      }
    });

    app.post('/api/games', (request): Promise<CreateGameResponse> => {
      const config = gameConfig(request.body);
      return change(() => startGame(config));
    });
    app.get('/api/games/current', () => ({ game: current?.info ?? null }));
    app.post('/api/games/current/stop', () => change(async () => {
      await current?.stop();
      return { game: current?.info ?? null };
    }));
    app.get('/api/replays', () => replays.list());
    app.get<{ Params: { gameId: string } }>('/api/replays/:gameId', async (request, reply) => {
      const replay = await replays.read(request.params.gameId);
      if (!replay) return reply.code(404).send({ message: '找不到该局回放' });
      return replay;
    });
    app.get<{ Params: { gameId: string }; Querystring: Record<string, unknown> }>('/api/replays/:gameId/export', async (request, reply) => {
      const format = choice(request.query.format ?? 'chapters', '导出格式', ['chapters', 'csv', 'srt', 'subtitles']);
      const timebase = choice(request.query.timebase ?? 'replay', '时间基准', ['replay', 'live']);
      const view = choice(request.query.view ?? 'god', '导出视角', ['god', 'audience']);
      const replay = await replays.read(request.params.gameId);
      if (!replay) return reply.code(404).send({ message: '找不到该局回放' });
      try {
        const { filename, mime, text } = formatExport(format, { replay, timebase, view });
        const fallback = `moonlit-council-${format}.${filename.split('.').at(-1)}`;
        const encoded = encodeURIComponent(filename).replace(/['()*]/gu, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
        return reply.type(mime).header('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`).send(text);
      } catch (error) {
        if (error instanceof ExportError) return reply.code(400).send({ message: error.message });
        throw error;
      }
    });
    app.get('/api/stats', () => stats.read());
    app.post('/api/tts/preview', async (request, reply) => {
      const body = object(request.body, '试听请求');
      if (typeof body.text !== 'string' || Array.from(body.text).length > 500) {
        throw new InputError('试听文本必须为不超过 500 字的文本');
      }
      const voice = voiceConfig(body.voice);
      try {
        const { audioUrl, durationMs, captions } = await tts.synthesize(body.text, voice);
        return { audioUrl: audioUrl ?? '', durationMs, captions };
      } catch {
        return reply.code(502).send({ message: '语音合成失败，请稍后重试' });
      }
    });
    app.get<{ Params: { file: string } }>('/tts/:file', (request, reply) => {
      if (!/^[a-f0-9]{40}\.mp3$/u.test(request.params.file)) return reply.code(404).send({ message: '找不到该段语音' });
      return reply.type('audio/mpeg').sendFile(request.params.file, cacheDir, { maxAge: '1y', immutable: true });
    });

    const hasWeb = await stat(join(webDir, 'index.html')).then((file) => file.isFile(), () => false);
    if (hasWeb) await app.register(serveStatic, { root: webDir, decorateReply: false });
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split('?')[0];
      const reserved = /^\/(?:api|tts|ws)(?:\/|$)/u.test(path);
      if (hasWeb && !reserved && !path.split('/').at(-1)?.includes('.') && ['GET', 'HEAD'].includes(request.method)) {
        return reply.sendFile('index.html', webDir);
      }
      return reply.code(404).send({ message: '找不到该地址' });
    });
    await app.ready();
    await voiceService?.start();
    void voiceService?.prewarm();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
