/**
 * 牌桌状态 = 对事件流做 reduce 的结果。
 * 客户端渲染、AI 构建上下文、服务端断线重连都用同一个 reducer，保证各处看到的状态一致。
 * 注意：传入的事件应当已经按观看者可见性过滤，因此状态里“知道的身份”天然因人而异。
 */
import type { SpeechContext } from './decisions';
import type { EventOf, GameEvent, NightStep, Phase, PublicDeathCause } from './events';
import type { RoleId, RuleOptions } from './roles';

export interface SeatState {
  seat: number;
  alive: boolean;
  /** 该观看者已知的身份（未知为 null） */
  role: RoleId | null;
  isSheriff: boolean;
  /** 白痴已翻牌（存活但无投票权） */
  idiotRevealed: boolean;
  canVote: boolean;
  death: { day: number; cause: PublicDeathCause } | null;
  /** 警长竞选状态 */
  candidate: 'none' | 'running' | 'withdrawn';
}

export interface TableState {
  started: boolean;
  boardId: string;
  playerCount: number;
  /** 板子角色构成（公开信息） */
  boardRoles: RoleId[];
  rules: RuleOptions | null;
  day: number;
  phase: Phase;
  nightStep: NightStep | null;
  /** 下标 = 座位号 - 1 */
  seats: SeatState[];
  sheriff: number | null;
  /** 警徽已流失/被撕毁（本局不再有警长） */
  badgeLost: boolean;
  speaker: number | null;
  speakerContext: SpeechContext | null;
  speechOrder: number[];
  lastVote: EventOf<'vote'> | null;
  winner: 'wolf' | 'good' | 'draw' | null;
  winReason: string | null;
  /** 已处理的最后一个事件序号 */
  seq: number;
}

export function createTableState(): TableState {
  return {
    started: false,
    boardId: '',
    playerCount: 0,
    boardRoles: [],
    rules: null,
    day: 0,
    phase: 'setup',
    nightStep: null,
    seats: [],
    sheriff: null,
    badgeLost: false,
    speaker: null,
    speakerContext: null,
    speechOrder: [],
    lastVote: null,
    winner: null,
    winReason: null,
    seq: 0,
  };
}

function seatOf(state: TableState, seat: number): SeatState | undefined {
  return state.seats[seat - 1];
}

/** 就地修改并返回 state（调用方如需不可变语义请先 structuredClone） */
export function applyEvent(state: TableState, ev: GameEvent): TableState {
  state.seq = ev.seq;
  if (ev.day > state.day) state.day = ev.day;
  switch (ev.type) {
    case 'game_start':
      state.started = true;
      state.boardId = ev.boardId;
      state.playerCount = ev.playerCount;
      state.boardRoles = ev.roles;
      state.rules = ev.rules;
      state.seats = Array.from({ length: ev.playerCount }, (_, i) => ({
        seat: i + 1,
        alive: true,
        role: null,
        isSheriff: false,
        idiotRevealed: false,
        canVote: true,
        death: null,
        candidate: 'none' as const,
      }));
      break;
    case 'deal': {
      const s = seatOf(state, ev.seat);
      if (s) s.role = ev.role;
      // 狼人能看到队友身份
      for (const mate of ev.teammates) {
        const m = seatOf(state, mate);
        if (m && ev.role === 'werewolf') m.role = 'werewolf';
      }
      break;
    }
    case 'phase':
      state.phase = ev.phase;
      state.nightStep = null;
      if (ev.phase === 'night') {
        state.speaker = null;
        state.speakerContext = null;
        state.speechOrder = [];
        state.lastVote = null;
      }
      break;
    case 'night_step':
      state.nightStep = ev.status === 'begin' ? ev.step : null;
      break;
    case 'death': {
      const s = seatOf(state, ev.seat);
      if (s) {
        s.alive = false;
        s.canVote = false;
        s.death = { day: ev.day, cause: ev.cause };
      }
      if (state.speaker === ev.seat) state.speaker = null;
      break;
    }
    case 'role_reveal': {
      const s = seatOf(state, ev.seat);
      if (s) s.role = ev.role;
      break;
    }
    case 'idiot_reveal': {
      const s = seatOf(state, ev.seat);
      if (s) {
        s.role = 'idiot';
        s.idiotRevealed = true;
        s.canVote = false;
      }
      break;
    }
    case 'sheriff_signup':
      for (const s of state.seats) s.candidate = ev.candidates.includes(s.seat) ? 'running' : 'none';
      break;
    case 'sheriff_withdraw': {
      const s = seatOf(state, ev.seat);
      if (s) s.candidate = 'withdrawn';
      break;
    }
    case 'sheriff_result':
      state.sheriff = ev.sheriff;
      for (const s of state.seats) {
        s.isSheriff = s.seat === ev.sheriff;
        s.candidate = 'none';
      }
      if (ev.sheriff == null && (ev.reason === 'tie' || ev.reason === 'exploded' || ev.reason === 'no_voter' || ev.reason === 'no_candidate')) {
        state.badgeLost = true;
      }
      break;
    case 'badge':
      state.sheriff = ev.to;
      for (const s of state.seats) s.isSheriff = s.seat === ev.to;
      if (ev.to == null) state.badgeLost = true;
      break;
    case 'speech_order':
      state.speechOrder = ev.order;
      break;
    case 'turn':
      state.speaker = ev.seat;
      state.speakerContext = ev.context;
      break;
    case 'vote':
      state.lastVote = ev;
      break;
    case 'game_over':
      state.phase = 'over';
      state.winner = ev.winner;
      state.winReason = ev.reason;
      state.speaker = null;
      for (const r of ev.roles) {
        const s = seatOf(state, r.seat);
        if (s) s.role = r.role;
      }
      break;
    default:
      break;
  }
  return state;
}

export function reduceEvents(events: GameEvent[], from: TableState = createTableState()): TableState {
  for (const ev of events) applyEvent(from, ev);
  return from;
}

export function aliveSeats(state: TableState): number[] {
  return state.seats.filter((s) => s.alive).map((s) => s.seat);
}
