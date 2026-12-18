import { mkdtemp, rm } from 'node:fs/promises';
import { Socket as NetSocket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGame } from '@ww/engine';
import {
  getBoard, PERSONAS, randomLegalResponse, type ClientMessage, type CreateAgent, type CreateGameRequest,
  type ServerMessage, type ViewerSpec,
} from '@ww/shared';
import { afterEach, expect, vi } from 'vitest';
import { createApp } from '../src/app';

type Server = Awaited<ReturnType<typeof createApp>>;
type Socket = Awaited<ReturnType<Server['injectWS']>>;
type Message<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

export const fakeAgent: CreateAgent = ({ seat }) => ({
  seat: seat.seat,
  decide: async (request) => randomLegalResponse(request, () => 0.43),
});

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

export async function temporary(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ww-server-test-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export async function server(options: Partial<Parameters<typeof createApp>[0]> = {}) {
  const dir = options.dataDir ?? await temporary();
  const app = await createApp({
    runGame, createAgent: fakeAgent, pacingScale: 0, dataDir: dir, log: () => undefined,
    createCommentator: () => ({ comment: async () => null }),
    testProvider: async () => ({ ok: true, latencyMs: 1, sample: '你好。' }),
    tts: { available: false, synthesize: async () => ({ durationMs: 0 }) },
    ...options,
  });
  cleanup.push(() => app.close());
  return { app, dir };
}

export function game(boardId = 'quick6', humans: number[] = []): CreateGameRequest {
  const board = getBoard(boardId);
  return {
    boardId, seed: '演出测试种子', roleAssignment: board.roles.slice(), presentation: { tts: false },
    seats: PERSONAS.slice(0, board.playerCount).map((persona, index) => ({
      seat: index + 1, name: persona.name, personaId: persona.id, avatar: persona.avatar,
      voice: persona.voice, brain: humans.includes(index + 1) ? { kind: 'human' } : { kind: 'scripted', level: 'random' },
      modelLabel: index < 2 ? '月光模型' : '议会模型',
    })),
  };
}

export async function begin(app: Server, payload = game()): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/games', payload });
  expect(response.statusCode).toBe(200);
  return response.json<{ gameId: string }>().gameId;
}

export async function connect(app: Server, viewer?: ViewerSpec, options: { guest?: boolean; token?: string } = {}) {
  const received: ServerMessage[] = [];
  const handlers = new Set<(message: ServerMessage) => void>();
  const rawSocket = new NetSocket();
  Object.defineProperty(rawSocket, 'remoteAddress', { value: options.guest ? '192.0.2.10' : '127.0.0.1' });
  const socket: Socket = await app.injectWS('/ws', { socket: rawSocket, headers: options.guest ? { 'x-test-guest': '1' } : {} }, {
    onInit: (socket) => socket.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      received.push(message);
      for (const handle of handlers) handle(message);
    }),
  });
  cleanup.push(async () => { socket.terminate(); });
  const send = (message: ClientMessage) => { socket.send(JSON.stringify(message)); };
  const all = <T extends ServerMessage['t']>(t: T): Message<T>[] =>
    received.filter((message): message is Message<T> => message.t === t);
  const wait = <T extends ServerMessage['t']>(t: T, match: (message: Message<T>) => boolean = () => true) =>
    vi.waitFor(() => {
      const message = all(t).find(match);
      if (!message) throw new Error('尚未收到消息 ' + t);
      return message;
    }, { timeout: 5000, interval: 10 });
  if (viewer) send({ t: 'hello', viewer, token: options.token });
  return { socket, received, handlers, send, all, wait };
}
