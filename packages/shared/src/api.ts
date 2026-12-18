/**
 * 模块间接口：
 *   @ww/engine  导出  runGame: RunGame
 *   @ww/ai      导出  createAgent: CreateAgent, testProvider: TestProvider
 * 服务端（编排层）把它们接起来：engine.decide → agent / 真人；engine.emit → 演出队列 → WebSocket。
 */
import type { GameConfig, Persona, ProviderProfile, SeatConfig } from './config';
import type { DecisionRequest, DecisionResponse } from './decisions';
import type { ReplayCommentary } from './director';
import type { GameEvent } from './events';
import type { BoardDef, RoleId, RuleOptions } from './roles';
import type { TableState } from './state';

/* ───────────────────────── 引擎 ───────────────────────── */

export interface EngineConfig {
  gameId: string;
  seed: string;
  board: BoardDef;
  rules: RuleOptions;
  /** 指定身份（下标 = 座位号 - 1）；不填按种子洗牌 */
  roleAssignment?: RoleId[];
}

export interface EnginePorts {
  /**
   * 向某个座位请求决策。引擎会等待 Promise 返回；
   * 返回值非法时引擎用 randomLegalResponse 兜底，绝不因为坏响应而卡死或抛错。
   * 若 Promise reject，引擎同样兜底。
   */
  decide(req: DecisionRequest): Promise<DecisionResponse>;
  /**
   * 发布事件。引擎必须 await 它（编排层用它控制演出节奏）。
   * 事件对象已带 seq。
   */
  emit(event: GameEvent): Promise<void>;
  /** 可选：外部中止（主持人结束游戏）。引擎应在每个决策点前检查，已中止则抛出 GameAbortedError */
  signal?: AbortSignal;
}

export interface GameResult {
  gameId: string;
  winner: 'wolf' | 'good' | 'draw';
  reason: string;
  /** 进行到第几天 */
  days: number;
  roles: { seat: number; role: RoleId }[];
  /** 结束时存活的座位 */
  survivors: number[];
  /** 事件总数 */
  eventCount: number;
  /** 结束时的警长（无则 null） */
  sheriff?: number | null;
}

export type RunGame = (config: EngineConfig, ports: EnginePorts) => Promise<GameResult>;

export class GameAbortedError extends Error {
  constructor(message = '游戏已被中止') {
    super(message);
    this.name = 'GameAbortedError';
  }
}

/* ───────────────────────── AI ───────────────────────── */

/** 公开的座位信息（给 AI 提示词用，不含任何密钥/大脑信息） */
export interface PublicSeat {
  seat: number;
  name: string;
}

/** AI 做一次决策时能看到的全部信息 */
export interface AgentContext {
  /** 自己的身份 */
  role: RoleId;
  /** 狼队友（非狼人为空数组） */
  teammates: number[];
  /** 由“本座位可见事件”reduce 出来的牌桌状态 */
  state: TableState;
  /** 本座位可见的全部事件（按 seq 升序） */
  events: GameEvent[];
  signal?: AbortSignal;
}

/** 一次模型调用的追踪记录（调试面板 / 日志用） */
export interface AgentTrace {
  seat: number;
  requestId: string;
  kind: DecisionRequest['kind'];
  provider: string;
  model: string;
  latencyMs: number;
  ok: boolean;
  /** 是否走了兜底 */
  fallback: boolean;
  error?: string;
  promptChars?: number;
  rawOutput?: string;
}

export interface PlayerAgent {
  readonly seat: number;
  /**
   * 做出决策。实现必须保证：永远 resolve 一个“对该请求合法”的响应
   * （模型超时/报错/输出不合法时内部重试，最终兜底并在 meta.fallback 标记）。
   */
  decide(req: DecisionRequest, ctx: AgentContext): Promise<DecisionResponse>;
  dispose?(): void;
}

export interface CreateAgentOptions {
  seat: SeatConfig;
  /** brain.kind === 'llm' 时必填 */
  provider: ProviderProfile | null;
  persona: Persona | null;
  board: BoardDef;
  rules: RuleOptions;
  /** 全部座位的公开信息 */
  seats: PublicSeat[];
  /** 发言字数上限 */
  speechMaxChars: number;
  seed: string;
  onTrace?: (trace: AgentTrace) => void;
}

/** brain.kind 为 'llm' 或 'scripted' 的座位用它创建代理；'human' 座位由服务端直接处理 */
export type CreateAgent = (opts: CreateAgentOptions) => PlayerAgent;

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  /** 模型的一句回复（成功时） */
  sample?: string;
  error?: string;
}

/** 连通性测试：让模型用一句话打招呼 */
export type TestProvider = (provider: ProviderProfile) => Promise<ProviderTestResult>;

/** 回放文件结构（data/replays/<gameId>.json） */
export interface ReplayFile {
  version: 1;
  config: GameConfig;
  /** 完整事件流（上帝视角） */
  events: GameEvent[];
  /** 每个事件对应的媒体信息（语音等），key = seq */
  media: Record<number, EventMedia>;
  result: GameResult | null;
  traces?: AgentTrace[];
  /** 本局播出过的解说，按播出顺序（M2） */
  commentary?: ReplayCommentary[];
  /**
   * 直播时每个事件开始演出的真实时刻（毫秒，相对本局第一个事件开播），key = seq（M2）。
   * 解说行的时刻记在 commentaryAiredAt，key = CommentaryLine.id。用来把精彩片段对齐到直播录像。
   */
  airedAt?: Record<number, number>;
  commentaryAiredAt?: Record<string, number>;
}

/** 事件附带的演出信息（由服务端演出层生成，引擎不关心） */
export interface EventMedia {
  /** 语音文件 URL（相对站点根，例如 /tts/ab12cd.mp3） */
  audioUrl?: string;
  /** 本事件在演出时间线上占用的时长（毫秒）。客户端据此做动画节奏 */
  durationMs: number;
  /** 字幕分句及其在音频中的起止时间 */
  captions?: { text: string; startMs: number; endMs: number }[];
}
