import {
  applyEvent, canSee, createTableState, type DecisionRequest, type EventMedia, type EventOf,
  type CommentaryLine, type ReplayCommentary, type GameEvent, type PlaybackState, type PublicGameInfo, type TableState, type Viewer,
} from '@ww/shared';
import { create } from 'zustand';

export interface Scene {
  event: GameEvent;
  media: EventMedia;
  animate: boolean;
  revision: number;
}
export interface CommentaryScene extends ReplayCommentary {
  revision: number;
  clock: SceneClock;
}
export interface SceneClock { position: number; since: number }
export interface Pending { request: DecisionRequest; deadline: number }
type Connection = 'connecting' | 'ready' | 'reconnecting';

export interface TableStore {
  game: PublicGameInfo | null;
  replayReady: boolean;
  viewer: Viewer;
  table: TableState;
  events: GameEvent[];
  scene: Scene | null;
  commentary: CommentaryScene | null;
  commentaryLog: ReplayCommentary[];
  receivedDeal: EventOf<'deal'> | null;
  clock: SceneClock;
  thoughts: EventOf<'thought'>[];
  wolfChat: EventOf<'wolf_chat'>[];
  thinking: number[];
  pending: Pending | null;
  selected: number | null;
  playback: PlaybackState;
  connection: Connection;
}

function initial(): TableStore {
  return {
    game: null, replayReady: false, viewer: { kind: 'audience' }, table: createTableState(), events: [], scene: null, commentary: null, commentaryLog: [], receivedDeal: null,
    clock: { position: 0, since: performance.now() }, thoughts: [], wolfChat: [], thinking: [],
    pending: null, selected: null, playback: { paused: false, speed: 1 }, connection: 'connecting',
  };
}

export const useTable = create<TableStore>(initial);
let revision = 0;

export function clearTable() {
  useTable.setState(initial());
}

function sceneEvent(event: GameEvent, viewer: Viewer): boolean {
  if (event.type === 'thought') return false;
  if (event.type === 'turn') return event.seat !== null;
  return event.type !== 'deal' || viewer.kind === 'god' || (viewer.kind === 'seat' && viewer.seat === event.seat);
}

function viewerAfter(viewer: Viewer, event: GameEvent): Viewer {
  if (viewer.kind === 'seat' && event.type === 'deal' && event.seat === viewer.seat) {
    return { ...viewer, isWolf: event.role === 'werewolf' };
  }
  return viewer;
}

export function restoreTable(game: PublicGameInfo | null, viewer: Viewer, events: readonly GameEvent[],
  playback: PlaybackState, options?: { media?: Record<number, EventMedia>; present?: boolean; seq?: number; commentary?: ReplayCommentary[] }) {
  const next = initial();
  next.game = game;
  next.replayReady = game?.status === 'finished';
  next.viewer = viewer;
  next.playback = playback;
  next.commentaryLog = options?.commentary?.filter(({ line }) => seesCommentary(line, viewer)) ?? [];
  next.connection = 'ready';
  for (const event of events) {
    if (!canSee(event.vis, next.viewer) || event.seq <= next.table.seq) continue;
    next.viewer = viewerAfter(next.viewer, event);
    applyEvent(next.table, event);
    next.events.push(event);
    if (event.type === 'thought') next.thoughts.push(event);
    if (event.type === 'game_over' && next.game) next.game = { ...next.game, status: 'finished' };
    if (event.type === 'phase' && event.phase === 'night') next.wolfChat = [];
    if (event.type === 'wolf_chat') next.wolfChat.push(event);
    if (sceneEvent(event, next.viewer) && next.scene?.event.type !== 'game_over') {
      const media = options?.media?.[event.seq] ?? { durationMs: 0 };
      next.scene = { event, media, animate: !!options?.present && event.seq === options.seq, revision: 0 };
    }
  }
  if (next.scene) next.scene = { ...next.scene, revision: ++revision };
  next.clock.position = next.scene?.animate ? 0 : Number.POSITIVE_INFINITY;
  useTable.setState(next);
}

export function acceptEvent(event: GameEvent, media: EventMedia) {
  useTable.setState((state) => {
    if (!canSee(event.vis, state.viewer) || event.seq <= state.table.seq) return state;
    const viewer = viewerAfter(state.viewer, event);
    const table = applyEvent({ ...state.table, seats: state.table.seats.map((seat) => ({ ...seat })) }, event);
    const game = event.type === 'game_over' && state.game ? { ...state.game, status: 'finished' as const } : state.game;
    const instantDeal = event.type === 'deal' && viewer.kind === 'seat' && event.seat === viewer.seat && media.durationMs === 0;
    const scene = !instantDeal && sceneEvent(event, viewer) && state.scene?.event.type !== 'game_over'
      ? { event, media, animate: true, revision: ++revision } : state.scene;
    return {
      game, viewer, table, scene, commentary: null, events: [...state.events, event],
      receivedDeal: instantDeal ? event : state.receivedDeal,
      clock: scene === state.scene ? state.clock : { position: 0, since: performance.now() },
      thoughts: event.type === 'thought' ? [...state.thoughts, event] : state.thoughts,
      wolfChat: event.type === 'wolf_chat' ? [...state.wolfChat, event]
        : event.type === 'phase' && event.phase === 'night' ? [] : state.wolfChat,
    };
  });
}

export function elapsed(clock: SceneClock, playback: PlaybackState, now = performance.now()): number {
  return clock.position + (playback.paused ? 0 : Math.max(0, now - clock.since) * playback.speed);
}

function seesCommentary(line: CommentaryLine, viewer: Viewer) {
  return viewer.kind === 'god' || (viewer.kind === 'audience' && line.vis === 'public');
}

export function acceptCommentary(line: CommentaryLine, media: EventMedia, position = 0) {
  useTable.setState((state) => {
    if (!seesCommentary(line, state.viewer)) return state;
    return {
      commentaryLog: state.commentaryLog.some((item) => item.line.id === line.id)
        ? state.commentaryLog : [...state.commentaryLog, { line, media }],
      commentary: position < media.durationMs
        ? { line, media, revision: ++revision, clock: { position, since: performance.now() } } : null,
    };
  });
}

export function clearCommentary() {
  if (useTable.getState().commentary) useTable.setState({ commentary: null });
}

export function setPlayback(playback: PlaybackState) {
  useTable.setState((state) => {
    const now = performance.now();
    const update = (clock: SceneClock) => ({ position: elapsed(clock, state.playback, now), since: now });
    return {
      playback, clock: update(state.clock),
      commentary: state.commentary ? { ...state.commentary, clock: update(state.commentary.clock) } : null,
    };
  });
}

export function candidatesFor(request: DecisionRequest | undefined): number[] {
  switch (request?.kind) {
    case 'witch_act': return request.canPoison ? request.poisonCandidates : [];
    case 'wolf_chat':
    case 'wolf_kill':
    case 'guard_protect':
    case 'seer_check':
    case 'vote':
    case 'hunter_shoot':
    case 'badge_pass': return request.candidates;
    default: return [];
  }
}
