/**
 * 事件契约：引擎把一局游戏表达为一条有序事件流（event sourcing）。
 * - 客户端只靠事件流渲染画面；AI 只靠“自己可见的事件”构建上下文；回放 = 重放事件流。
 * - 每个事件带可见性 vis，由服务端按观看者身份过滤后下发。
 */
import type { DecisionKind, SpeechContext, VoteContext } from './decisions';
import type { RoleId, RuleOptions } from './roles';

/** 可见性：公开 / 仅上帝 / 狼队（+上帝）/ 指定座位（+上帝） */
export type Visibility = 'public' | 'god' | 'wolves' | { seats: number[] };

/** 观看者身份：上帝视角 / 观众（悬念视角，只看公开信息）/ 某个座位的玩家 */
export type Viewer = { kind: 'god' } | { kind: 'audience' } | { kind: 'seat'; seat: number; isWolf: boolean };

export function canSee(vis: Visibility, viewer: Viewer): boolean {
  if (viewer.kind === 'god') return true;
  if (vis === 'public') return true;
  if (vis === 'god') return false;
  if (viewer.kind !== 'seat') return false;
  if (vis === 'wolves') return viewer.isWolf;
  return vis.seats.includes(viewer.seat);
}

/** 大阶段 */
export type Phase =
  | 'setup' // 发牌
  | 'night' // 黑夜
  | 'sheriff' // 警长竞选（仅第 1 天，天亮后、公布死讯前）
  | 'dawn' // 公布昨夜死讯、遗言、开枪
  | 'discussion' // 轮流发言
  | 'vote' // 放逐投票（含 PK、遗言、开枪）
  | 'over'; // 游戏结束

export type NightStep = 'guard' | 'wolf' | 'witch' | 'seer';

/** 公开的出局方式（夜间死因不公开） */
export type PublicDeathCause = 'night' | 'exile' | 'shot' | 'explode';
/** 真实死因（仅上帝可见） */
export type RealDeathCause = 'wolf' | 'poison' | 'guard_save_conflict' | 'exile' | 'shot' | 'explode';

/** 法官旁白的语义 key（客户端可据此播放音效/转场，服务端据此缓存语音） */
export type NarrationKey =
  | 'game_start'
  | 'night_start'
  | 'guard_open' | 'guard_close'
  | 'wolf_open' | 'wolf_close'
  | 'witch_open' | 'witch_close'
  | 'seer_open' | 'seer_close'
  | 'day_start'
  | 'sheriff_start' | 'sheriff_vote' | 'sheriff_result'
  | 'night_result'
  | 'last_words'
  | 'discussion_start'
  | 'vote_start' | 'vote_result' | 'vote_pk'
  | 'hunter_shoot' | 'idiot_reveal' | 'self_explode' | 'badge'
  | 'game_over';

export interface Ballot {
  seat: number;
  /** null = 弃票 */
  target: number | null;
  /** 票权：普通 1，警长放逐票 1.5 */
  weight: number;
}

export type VoteOutcome =
  | { kind: 'chosen'; seat: number } // 当选 / 被放逐
  | { kind: 'tie'; seats: number[] } // 平票，进入 PK
  | { kind: 'none' }; // 无人当选 / 无人出局（全员弃票或 PK 再平）

interface EvBase {
  /** 全局递增序号，从 1 开始 */
  seq: number;
  /** 第几天（夜晚 N 属于第 N 天；setup 为 0） */
  day: number;
  vis: Visibility;
}

export type GameEventBody =
  /** 游戏开始：公开板子构成（不含座位对应关系） */
  | { type: 'game_start'; boardId: string; playerCount: number; roles: RoleId[]; rules: RuleOptions }
  /** 发牌：vis = {seats:[seat]}。狼人的 teammates 为其他狼队友座位 */
  | { type: 'deal'; seat: number; role: RoleId; teammates: number[] }
  /** 阶段切换 */
  | { type: 'phase'; phase: Phase }
  /** 法官旁白（公开，配法官语音） */
  | { type: 'narrate'; key: NarrationKey; text: string }
  /** 夜间环节开始/结束（公开：无论该角色是否存活都会走流程，避免泄露信息） */
  | { type: 'night_step'; step: NightStep; status: 'begin' | 'end' }
  /** 狼人夜聊（vis = wolves） */
  | { type: 'wolf_chat'; seat: number; round: number; text: string }
  /** 狼人刀人结果（vis = wolves）。target null = 空刀 */
  | { type: 'wolf_kill'; votes: { seat: number; target: number | null }[]; target: number | null }
  /** 守卫守护（vis = 守卫本人） */
  | { type: 'guard_protect'; seat: number; target: number | null }
  /** 女巫得知刀口（vis = 女巫本人；仅解药还在时发出） */
  | { type: 'witch_info'; seat: number; victim: number | null }
  /** 女巫用药（vis = 女巫本人）。saved = 被救的座位或 null */
  | { type: 'witch_act'; seat: number; saved: number | null; poisoned: number | null }
  /** 预言家查验结果（vis = 预言家本人） */
  | { type: 'seer_check'; seat: number; target: number; result: 'wolf' | 'good' }
  /** 夜晚结算明细（vis = god） */
  | {
      type: 'night_resolve';
      wolfTarget: number | null;
      guarded: number | null;
      saved: number | null;
      poisoned: number | null;
      deaths: { seat: number; cause: RealDeathCause }[];
    }
  /** 公布昨夜死讯（公开，按座位号排序；空数组 = 平安夜） */
  | { type: 'night_result'; deaths: number[] }
  /** 玩家出局（公开） */
  | { type: 'death'; seat: number; cause: PublicDeathCause }
  /** 身份公开（白痴翻牌 / 狼人自爆 / 猎人开枪时亮明） */
  | { type: 'role_reveal'; seat: number; role: RoleId }
  /** 上警名单（公开） */
  | { type: 'sheriff_signup'; candidates: number[] }
  /** 退水（公开） */
  | { type: 'sheriff_withdraw'; seat: number }
  /**
   * 警长竞选结果（公开）。sheriff null = 无警长。
   * reason: elected 票选 / sole 唯一候选人自动当选 / no_candidate 无人上警 /
   *         no_voter 全员上警无人投票 / tie 两次平票警徽流失 / exploded 狼人自爆吞警徽
   */
  | {
      type: 'sheriff_result';
      sheriff: number | null;
      reason: 'elected' | 'sole' | 'no_candidate' | 'no_voter' | 'tie' | 'exploded';
    }
  /** 警徽移交（to = 新警长）或撕毁（to = null） */
  | { type: 'badge'; from: number; to: number | null }
  /** 本轮发言顺序（公开） */
  | { type: 'speech_order'; context: SpeechContext; order: number[]; direction: 'asc' | 'desc'; by: 'sheriff' | 'system' }
  /** 当前发言人切换（公开）。seat null = 无人发言 */
  | { type: 'turn'; seat: number | null; context: SpeechContext | null }
  /** AI 内心独白（vis = god）。about 表示是哪类决策时的想法 */
  | { type: 'thought'; seat: number; about: DecisionKind; text: string }
  /** 公开发言 */
  | { type: 'speech'; seat: number; context: SpeechContext; text: string }
  /** 一轮投票的完整票型与结果（公开） */
  | { type: 'vote'; context: VoteContext; ballots: Ballot[]; tally: { target: number; votes: number }[]; outcome: VoteOutcome }
  /** 白痴翻牌（公开）：免于出局、失去投票权 */
  | { type: 'idiot_reveal'; seat: number }
  /** 猎人开枪（公开）。target null = 放弃开枪 */
  | { type: 'hunter_shot'; seat: number; target: number | null }
  /** 狼人自爆（公开） */
  | { type: 'self_explode'; seat: number }
  /** 游戏结束（公开）：公布全部身份 */
  | {
      type: 'game_over';
      winner: 'wolf' | 'good' | 'draw';
      reason: string;
      roles: { seat: number; role: RoleId }[];
    };

export type GameEvent = EvBase & GameEventBody;
export type GameEventType = GameEventBody['type'];
export type EventOf<T extends GameEventType> = Extract<GameEvent, { type: T }>;

/** 引擎发事件时不需要自己填 seq（由引擎内部的 emit 包装统一编号） */
export type NewGameEvent = GameEventBody & { vis: Visibility; day: number };

/** 标准法官台词（引擎与测试共用；服务端会预合成并缓存这些语音） */
export const NARRATION: Record<NarrationKey, string> = {
  game_start: '月夜议会，现在开始。请各位玩家确认自己的身份。',
  night_start: '天黑请闭眼。',
  guard_open: '守卫请睁眼，请选择你要守护的玩家。',
  guard_close: '守卫请闭眼。',
  wolf_open: '狼人请睁眼，请选择你们要袭击的目标。',
  wolf_close: '狼人请闭眼。',
  witch_open: '女巫请睁眼。今晚他倒在了血泊中，你有一瓶解药，要救吗？你有一瓶毒药，要用吗？',
  witch_close: '女巫请闭眼。',
  seer_open: '预言家请睁眼，请选择你要查验的玩家。',
  seer_close: '预言家请闭眼。',
  day_start: '天亮了。',
  sheriff_start: '现在开始警长竞选，想要竞选警长的玩家请上警。',
  sheriff_vote: '警上发言结束，请警下玩家投票。',
  sheriff_result: '警长竞选结果公布。',
  night_result: '昨夜的情况是——',
  last_words: '请留遗言。',
  discussion_start: '现在开始依次发言。',
  vote_start: '发言结束，请所有玩家投票。',
  vote_result: '投票结果公布。',
  vote_pk: '出现平票，请平票玩家依次发言，其余玩家再次投票。',
  hunter_shoot: '猎人发动技能。',
  idiot_reveal: '白痴翻牌，免于放逐。',
  self_explode: '狼人自爆，直接进入黑夜。',
  badge: '警徽变动。',
  game_over: '游戏结束。',
};
