import { buildTimeline } from '@ww/director';
import {
  BOARDS, COMMENTATOR_VOICE, DEFAULT_COMMENTARY, DEFAULT_PRESENTATION,
  type EventMedia, type GameEvent, type PublicGameInfo, type ReplayFile, type RoomInfo, type ServerMessage, type ViewerSpec,
} from '@ww/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardedRoute } from '../src/app/router';
import { defaultSetup, loadSetup, saveSetup } from '../src/lobby/setupConfig';
import { acceptRoom, claimSeat, clearCredential, helloFor, useRoom } from '../src/room/store';
import { LiveSource } from '../src/sources/LiveSource';
import { ReplaySource } from '../src/sources/ReplaySource';
import { clearTable, useTable } from '../src/store/table';
import { highlightView, markPosition, visibleHighlights } from '../src/table/highlightModel';

const board = BOARDS[3];
const setup = defaultSetup(board);
const game: PublicGameInfo = {
  gameId: 'm2-test', board, rules: board.rules, presentation: DEFAULT_PRESENTATION,
  seats: setup.seats.map(({ brain: _, ...seat }) => ({ ...seat, brainKind: 'human' })),
  status: 'running', humanSeats: [1],
};

const events: GameEvent[] = [
  { type: 'phase', phase: 'night', seq: 1, day: 1, vis: 'public' },
  { type: 'wolf_kill', votes: [], target: null, seq: 2, day: 1, vis: 'wolves' },
  { type: 'phase', phase: 'dawn', seq: 3, day: 1, vis: 'public' },
  { type: 'phase', phase: 'discussion', seq: 4, day: 1, vis: 'public' },
];
const media: Record<number, EventMedia> = {
  1: { durationMs: 100 }, 2: { durationMs: 450 }, 3: { durationMs: 0 }, 4: { durationMs: 100 },
};
const replay: ReplayFile = {
  version: 1, config: { gameId: game.gameId, boardId: board.id, rules: board.rules, seats: setup.seats,
    presentation: DEFAULT_PRESENTATION, seed: '回放', createdAt: '2026-12-09T00:00:00Z' },
  events, media, result: null,
  commentary: [
    { line: { id: 'c1', cue: { kind: 'opening', seq: 1, day: 1 }, afterSeq: 1, text: '公开甲', vis: 'public' }, media: { durationMs: 200 } },
    { line: { id: 'c2', cue: { kind: 'opening', seq: 1, day: 1 }, afterSeq: 1, text: '上帝乙', vis: 'god' }, media: { durationMs: 350 } },
    { line: { id: 'c3', cue: { kind: 'night_recap', seq: 2, day: 1 }, afterSeq: 2, text: '公开丙', vis: 'public' }, media: { durationMs: 500 } },
    { line: { id: 'c4', cue: { kind: 'discussion', seq: 4, day: 1 }, afterSeq: 4, text: '末尾', vis: 'public' }, media: { durationMs: 400 } },
  ],
};

class Socket {
  static last: Socket;
  static OPEN = 1;
  readyState = Socket.OPEN;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onmessage?: (message: { data: string }) => void;

  constructor() { Socket.last = this; }

  emit(message: ServerMessage) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  useRoom.setState({ session: null, room: null, credential: null });
});

afterEach(() => {
  clearTable();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('解说回放时间线', () => {
  it.each(['god', 'audience'] as const)('%s 的每个事件和每条解说均在导演时间线的起止位置播出', (kind) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const source = new ReplaySource(game, events, media, { kind }, 1, undefined, replay);
    const started = performance.now();
    const spans = buildTimeline(replay, { view: kind, timebase: 'replay' })!;
    const opened: { id: string; start: number }[] = [];
    const closed: { id: string; end: number }[] = [];
    const eventStarts: { seq: number; start: number }[] = [];
    const unsubscribe = useTable.subscribe((state, prev) => {
      const before = prev.commentary?.line.id;
      const active = state.commentary?.line.id;
      const now = performance.now() - started;
      if (before !== active) {
        if (before) closed.push({ id: before, end: now });
        if (active) opened.push({ id: active, start: now });
      }
      if (state.table.seq !== prev.table.seq) eventStarts.push({ seq: state.table.seq, start: now });
    });
    try {
      source.start();
      vi.runAllTimers();
      const lines = spans.filter((span) => span.commentaryId);
      expect(opened).toEqual(lines.map((span) => ({ id: span.commentaryId, start: span.startMs })));
      expect(closed).toEqual(lines.map((span) => ({ id: span.commentaryId, end: span.endMs })));
      expect(eventStarts).toEqual(spans.filter((span) => !span.commentaryId).map((span) => ({ seq: span.seq, start: span.startMs })));
      expect(opened.map(({ id }) => id)).toEqual(kind === 'god' ? ['c1', 'c2', 'c3', 'c4'] : ['c1', 'c3', 'c4']);
    } finally { source.dispose(); unsubscribe(); }
  });

  it('暂停冻结解说，调速沿用剩余时长，跳转只播目标事件以后的解说', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const source = new ReplaySource(game, events, media, { kind: 'god' }, 1, undefined, replay);
    try {
      source.start();
      vi.advanceTimersByTime(150);
      expect(useTable.getState().commentary?.line.id).toBe('c1');
      expect(useTable.getState().scene?.event.seq).toBe(1);
      source.control({ t: 'control', action: 'pause' });
      vi.advanceTimersByTime(1000);
      expect(useTable.getState().commentary?.line.id).toBe('c1');
      source.control({ t: 'control', action: 'speed', value: 2 });
      source.control({ t: 'control', action: 'resume' });
      vi.advanceTimersByTime(74);
      expect(useTable.getState().commentary?.line.id).toBe('c1');
      vi.advanceTimersByTime(1);
      expect(useTable.getState().commentary?.line.id).toBe('c2');
      source.seek(4);
      expect(useTable.getState().commentary).toBeNull();
      vi.advanceTimersByTime(50);
      expect(useTable.getState().commentary?.line.id).toBe('c4');
    } finally { source.dispose(); }
  });

  it('玩家视角不播解说，切进悬念视角不会留下上帝解说', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const source = new ReplaySource(game, events, media, { kind: 'god' }, 1, undefined, replay);
    try {
      source.start();
      vi.advanceTimersByTime(300);
      expect(useTable.getState().commentary?.line.id).toBe('c2');
      source.setView({ kind: 'audience' });
      expect(useTable.getState().commentary?.line.id).toBe('c3');
      expect(useTable.getState().commentaryLog.map(({ line }) => line.id)).toEqual(['c1', 'c3']);
      source.setView({ kind: 'seat', seat: 1 });
      vi.runAllTimers();
      expect(useTable.getState().viewer.kind).toBe('seat');
      expect(useTable.getState().commentaryLog).toEqual([]);
      expect(useTable.getState().commentary).toBeNull();
    } finally { source.dispose(); }
  });
});

describe('联机会话与凭证', () => {
  const room: RoomInfo = {
    roomId: '房间甲', board, gameId: null, status: 'waiting', allowSpectators: true,
    seats: [{ seat: 1, name: '旅人', avatar: '/旅人.webp', brainKind: 'human', modelLabel: '真人玩家', claimed: true, online: false }],
  };
  const response = { roomId: room.roomId, seat: 1, token: 'seat-token' };

  it.each(['/', '/?tab=models', '/?tab=ladder', '/?tab=replays', '/replay/局号', '/room', '/table?demo=1'])(
    '访客打开 %s 回入座，房主保留原路由', (url) => {
      const [path, search] = url.split('?');
      expect(guardedRoute(path, new URLSearchParams(search), false)).toBe('/join');
      expect(guardedRoute(path, new URLSearchParams(search), true)).toBe(path);
    },
  );

  it('访客可以进入入座页和现场牌桌', () => {
    expect(guardedRoute('/join', new URLSearchParams(), false)).toBe('/join');
    expect(guardedRoute('/table', new URLSearchParams('view=seat:1'), false)).toBe('/table');
  });

  async function join() {
    const fetch = vi.fn(async () => new Response(JSON.stringify(response), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    expect(await claimSeat(1, ' 旅人 ')).toEqual({ ...response, name: '旅人' });
    expect(fetch).toHaveBeenCalledWith('/api/room/join', expect.objectContaining({ method: 'POST', body: '{"seat":1,"name":"旅人"}' }));
  }

  it.each([
    ['房间更换', { ...room, roomId: '房间乙' }],
    ['座位被清空', { ...room, seats: [{ ...room.seats[0], claimed: false }] }],
    ['房间关闭', null],
  ] as const)('%s 时清除存储中的座位凭证', async (_, changed) => {
    await join();
    expect(JSON.parse(localStorage.getItem('ww.room.seat.v1')!)).toEqual({ ...response, name: '旅人' });
    acceptRoom(room);
    expect(useRoom.getState().credential?.token).toBe(response.token);
    acceptRoom(changed);
    expect(useRoom.getState().credential).toBeNull();
    expect(localStorage.getItem('ww.room.seat.v1')).toBeNull();
  });

  it('实际牌桌握手只为匹配的玩家座位携带凭证，拒绝后清除并返回入座', async () => {
    await join();
    const replace = vi.fn();
    vi.stubGlobal('window', { location: { protocol: 'http:', host: 'localhost:8787', replace }, setTimeout });
    vi.stubGlobal('WebSocket', Socket);
    const seat: ViewerSpec = { kind: 'seat', seat: 1 };
    const credential = useRoom.getState().credential;
    expect(helloFor({ kind: 'seat', seat: 2 }, credential)).not.toHaveProperty('token');
    expect(helloFor({ kind: 'audience' }, credential)).not.toHaveProperty('token');
    const source = new LiveSource(seat);
    try {
      source.start();
      Socket.last.onopen?.();
      expect(Socket.last.send).toHaveBeenCalledWith(JSON.stringify({ t: 'hello', viewer: seat, token: response.token }));
      Socket.last.emit({ t: 'error', message: '座位凭证无效' });
      expect(replace).toHaveBeenCalledWith('#/join');
      expect(useRoom.getState().credential).toBeNull();
      expect(localStorage.getItem('ww.room.seat.v1')).toBeNull();
    } finally { source.dispose(); clearCredential(); }
  });
});

describe('现场解说', () => {
  it('按欢迎消息更新身份，过滤隐藏解说并让字幕跟随暂停和调速', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    vi.stubGlobal('window', { location: { protocol: 'http:', host: 'localhost:8787' }, setTimeout });
    vi.stubGlobal('WebSocket', Socket);
    const source = new LiveSource({ kind: 'audience' });
    try {
      source.start();
      Socket.last.onopen?.();
      Socket.last.emit({ t: 'welcome', host: false, viewer: { kind: 'audience' }, game, events: [events[0]],
        playback: { paused: false, speed: 2 } });
      expect(useRoom.getState().session?.host).toBe(false);
      const [publicLine, privateLine] = replay.commentary!;
      Socket.last.emit({ t: 'commentary', ...privateLine });
      expect(useTable.getState().commentaryLog).toHaveLength(0);
      Socket.last.emit({ t: 'commentary', line: publicLine.line, media: { durationMs: 100 } });
      expect(useTable.getState().commentary?.media.durationMs).toBe(200);
      expect(useTable.getState().scene?.event.seq).toBe(1);
      vi.advanceTimersByTime(40);
      Socket.last.emit({ t: 'playback', playback: { paused: true, speed: 2 } });
      vi.advanceTimersByTime(1000);
      expect(useTable.getState().commentary?.line.id).toBe(publicLine.line.id);
      Socket.last.emit({ t: 'playback', playback: { paused: false, speed: 1 } });
      vi.advanceTimersByTime(119);
      expect(useTable.getState().commentary).not.toBeNull();
      vi.advanceTimersByTime(1);
      expect(useTable.getState().commentary).toBeNull();
      expect(useTable.getState().commentaryLog.map(({ line }) => line.id)).toEqual([publicLine.line.id]);
    } finally { source.dispose(); }
  });
});

describe('名场面与旧配置', () => {
  it('悬念和玩家视角使用中性类型、文案和分数，进度点按可见事件下标定位', () => {
    const clips: GameEvent[] = [
      { type: 'deal', seq: 1, day: 1, vis: { seats: [1] }, seat: 1, role: 'werewolf', teammates: [] },
      { type: 'speech', seq: 2, day: 1, vis: 'public', seat: 1, context: 'sheriff_campaign', text: '我是预言家。' },
      { type: 'sheriff_result', seq: 5, day: 1, vis: 'public', sheriff: 1, reason: 'elected' },
      { type: 'death', seq: 8, day: 1, vis: 'public', seat: 1, cause: 'exile' },
      { type: 'witch_act', seq: 9, day: 1, vis: { seats: [2] }, seat: 2, saved: 3, poisoned: null },
    ];
    const god = visibleHighlights(clips, 'god');
    const safe = visibleHighlights(clips, highlightView({ kind: 'seat', seat: 1 }));
    expect(god.map(({ kind, score }) => [kind, score])).toEqual(expect.arrayContaining([['fake_seer', 5], ['sheriff_elected', 4], ['witch_save', 3]]));
    expect(safe.map(({ kind, score }) => [kind, score])).toEqual(expect.arrayContaining([['seer_claim', 3], ['sheriff_elected', 2], ['exile', 3]]));
    expect(safe.map(({ kind }) => kind)).not.toContain('witch_save');
    expect(safe.find(({ kind }) => kind === 'seer_claim')?.title).toBe('1号起跳预言家');
    const rail = clips.filter(({ vis }) => vis === 'public');
    expect(markPosition(rail, { startSeq: 4, endSeq: 8 })).toEqual({ seq: 5, percent: 50 });
    expect(markPosition(rail, { startSeq: 8, endSeq: 8 })).toEqual({ seq: 8, percent: 100 });
    expect(markPosition(rail, { startSeq: 9, endSeq: 9 })).toBeUndefined();
  });

  it('旧存档读取默认解说和旁观选项，保存后能恢复新选项', () => {
    localStorage.setItem('ww.lobby.v1', JSON.stringify({ boardId: board.id, seats: setup.seats, presentation: { tts: false }, seed: '旧种子' }));
    const migrated = loadSetup();
    expect(migrated.allowSpectators).toBe(true);
    expect(migrated.seed).toBe('旧种子');
    expect(migrated.presentation).toMatchObject({ tts: false, speed: 1, commentary: { ...DEFAULT_COMMENTARY, providerId: '' } });
    saveSetup({ ...migrated, allowSpectators: false, presentation: { ...migrated.presentation,
      commentary: { ...DEFAULT_COMMENTARY, enabled: true, perspective: 'public', voice: COMMENTATOR_VOICE, providerId: 'model' } } });
    expect(loadSetup()).toMatchObject({ allowSpectators: false, presentation: { commentary: { enabled: true, perspective: 'public', providerId: 'model' } } });
  });
});
