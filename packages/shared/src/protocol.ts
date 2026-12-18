/** 前后端通信协议：REST（配置/管理）+ WebSocket（对局实时流） */
import type { EventMedia, GameResult, ProviderTestResult } from './api';
import type { GameConfig, Persona, PresentationOptions, ProviderProfile, SeatConfig } from './config';
import type { DecisionKind, DecisionRequest, DecisionResponse } from './decisions';
import type { CommentaryLine, ReplayCommentary } from './director';
import type { GameEvent, Viewer } from './events';
import type { BoardDef, RoleId, RoleMeta, RuleOptions } from './roles';

/* ───────────────────────── WebSocket  /ws ───────────────────────── */

/** 客户端连接时声明自己的视角 */
export type ViewerSpec = { kind: 'god' } | { kind: 'audience' } | { kind: 'seat'; seat: number };

export type ClientMessage =
  /**
   * 连接后第一条消息。token：联机房间里入座时拿到的座位凭证（见 JoinRoomResponse）。
   * 非房主想进玩家视角必须带上与该座位匹配的 token。
   */
  | { t: 'hello'; viewer: ViewerSpec; token?: string }
  /** 真人玩家提交决策 */
  | { t: 'decision'; requestId: string; response: DecisionResponse }
  /** 主持控制：暂停 / 继续 / 跳过当前语音 / 调速 / 结束本局 */
  | { t: 'control'; action: 'pause' | 'resume' | 'skip' | 'stop' }
  | { t: 'control'; action: 'speed'; value: number }
  | { t: 'ping' };

export interface PlaybackState {
  paused: boolean;
  speed: number;
}

export type ServerMessage =
  /**
   * 握手回应：当前对局的公开配置 + 该视角可见的历史事件（断线重连/中途进入时用来恢复画面）。
   * game 为 null 表示当前没有对局。
   */
  | {
      t: 'welcome';
      viewer: Viewer;
      game: PublicGameInfo | null;
      /** 已经“演出完毕或正在演出”的可见事件 */
      events: GameEvent[];
      playback: PlaybackState;
      /** 这条连接是不是房主（本机）。服务端必须给出；只有房主能用上帝视角和演出控制（M2） */
      host?: boolean;
      /**
       * 本局已经播出、且这个视角能看到的解说（刷新页面或中途进入时用来恢复解说日志）。
       * 只恢复日志，不补播；玩家视角永远没有。
       */
      commentary?: ReplayCommentary[];
    }
  /** 新对局开始（所有客户端应重置画面） */
  | { t: 'game'; game: PublicGameInfo }
  /** 一个事件开始演出。media.durationMs 是它在时间线上占用的时长 */
  | { t: 'event'; event: GameEvent; media: EventMedia }
  /**
   * 某些座位正在思考（AI 生成中 / 等待真人）。active=false 表示结束。
   * 夜间私密决策只发给上帝视角和当事人。
   */
  | { t: 'thinking'; seats: number[]; kind: DecisionKind; active: boolean }
  /** 请求真人玩家做决策（仅发给该座位）。deadlineMs 为剩余毫秒数，超时系统代打 */
  | { t: 'request'; request: DecisionRequest; deadlineMs: number }
  /** 撤销尚未回答的请求（超时或对局结束） */
  | { t: 'request_cancel'; requestId: string }
  | { t: 'playback'; playback: PlaybackState }
  /** 一条解说开始播出（M2）。media 含语音与字幕；按 line.vis 只发给上帝视角，或上帝视角 + 悬念视角 */
  | { t: 'commentary'; line: CommentaryLine; media: EventMedia }
  /** 联机房间有变化（建房、入座、离座、上下线、开局、结束、关房）。null = 当前没有房间（M2） */
  | { t: 'room'; room: RoomInfo | null }
  /** 对局结束（含结算数据） */
  | { t: 'result'; result: GameResult }
  | { t: 'error'; message: string }
  | { t: 'pong' };

/** 下发给前端的对局信息（不含密钥；seats 里的 brain 只保留 kind） */
export interface PublicGameInfo {
  gameId: string;
  board: BoardDef;
  rules: RuleOptions;
  seats: PublicSeatInfo[];
  presentation: PresentationOptions;
  status: 'running' | 'finished' | 'aborted';
  /** 真人座位号列表 */
  humanSeats: number[];
}

export type PublicSeatInfo = Omit<SeatConfig, 'brain'> & { brainKind: 'human' | 'scripted' | 'llm' };

/* ───────────────────────── REST  /api ───────────────────────── */

/** GET /api/meta */
export interface MetaResponse {
  boards: BoardDef[];
  roles: Record<RoleId, RoleMeta>;
  personas: Persona[];
  voices: { id: string; name: string; gender: 'male' | 'female'; note: string }[];
  /** 语音服务是否可用（Python 环境与 edge-tts 是否就绪） */
  ttsAvailable: boolean;
  version: string;
}

/** GET /api/providers → ProviderProfile[]（apiKey 打码为 "sk-****abcd" 或空串） */
/** PUT /api/providers/:id  body: ProviderProfile（apiKey 为空或打码串表示不修改） */
/** DELETE /api/providers/:id */
/** POST /api/providers/:id/test → ProviderTestResult */
export type ProvidersResponse = ProviderProfile[];
export type ProviderTestResponse = ProviderTestResult;

/** POST /api/games  创建并立即开始一局 */
export interface CreateGameRequest {
  boardId: string;
  rules?: Partial<RuleOptions>;
  seats: SeatConfig[];
  seed?: string;
  roleAssignment?: RoleId[];
  presentation?: Partial<PresentationOptions>;
}
export interface CreateGameResponse {
  gameId: string;
}

/** GET /api/games/current → { game: PublicGameInfo | null } */
/** POST /api/games/current/stop */

/** GET /api/replays */
export interface ReplaySummary {
  gameId: string;
  createdAt: string;
  boardId: string;
  boardName: string;
  winner: 'wolf' | 'good' | 'draw' | null;
  days: number;
  seats: { seat: number; name: string; modelLabel: string; role: RoleId | null }[];
}
/** GET /api/replays/:gameId → ReplayFile */

/** GET /api/stats 模型天梯 */
export interface ModelStat {
  /** 模型徽章文字 */
  label: string;
  games: number;
  wins: number;
  /** 分阵营 */
  wolfGames: number;
  wolfWins: number;
  goodGames: number;
  goodWins: number;
  /** 存活到终局的次数 */
  survived: number;
  /** 兜底（超时/出错）决策次数 */
  fallbacks: number;
}
export interface StatsResponse {
  totalGames: number;
  models: ModelStat[];
}

/** POST /api/tts/preview  body: { text, voice: VoiceConfig } → { audioUrl, durationMs, captions? }（试听；演示局也用它配音） */

/* ───────────────────────── 局域网联机（M2） ─────────────────────────
 *
 * 房主 = 从本机回环地址（127.0.0.1 / ::1）连进来的客户端；其他地址都是访客。
 * 访客能做的事：读 /api/meta、/api/session、/api/room、/api/games/current，入座 / 离座，
 * 用自己的座位凭证进玩家视角；房间允许旁观时可以进悬念视角。
 * 其余管理接口（模型库、开局、停止、建房、踢人、回放、统计、语音试听）和上帝视角、演出控制，只有房主能用。
 */

/** GET /api/session → 这条连接的身份，以及别的设备该用什么地址连进来 */
export interface SessionInfo {
  host: boolean;
  lan: {
    /** 服务是否监听了局域网地址（HOST=0.0.0.0）。false 时别的设备连不进来 */
    reachable: boolean;
    /** 别的设备可以打开的地址，例如 ["http://192.168.1.23:8787"] */
    urls: string[];
  };
}

export interface RoomSeat {
  seat: number;
  name: string;
  avatar: string;
  brainKind: 'human' | 'scripted' | 'llm';
  modelLabel: string;
  modelColor?: string;
  /** 真人座位是否已有人入座 */
  claimed: boolean;
  /** 入座的玩家此刻是否在线（至少有一条带该座位凭证的连接） */
  online: boolean;
}

/** 房间的公开信息（不含任何座位凭证） */
export interface RoomInfo {
  roomId: string;
  board: BoardDef;
  /** waiting = 等人入座；playing = 对局进行中。一局结束后回到 waiting，入座关系保留 */
  status: 'waiting' | 'playing';
  seats: RoomSeat[];
  /** 没入座的访客能否用悬念视角旁观 */
  allowSpectators: boolean;
  /** 正在进行（或刚结束）的那一局 */
  gameId: string | null;
}

/**
 * POST /api/room（房主）创建房间，已有房间则替换（旧凭证全部失效）；有对局在进行时先停掉。→ { room: RoomInfo }
 * 配置里 brain.kind === 'human' 的座位就是等人入座的位置。
 */
export interface CreateRoomRequest extends CreateGameRequest {
  allowSpectators?: boolean;
}
/** GET /api/room → { room: RoomInfo | null } */
/** DELETE /api/room（房主）关闭房间 → { ok: true } */

/** POST /api/room/join（任何人）入座。只有 waiting 状态、空着的真人座位可以入座 */
export interface JoinRoomRequest {
  seat: number;
  /** 昵称，1–12 个字 */
  name: string;
}
export interface JoinRoomResponse {
  roomId: string;
  seat: number;
  /** 座位凭证：之后 hello 进玩家视角、离座都要带它。客户端存在本机，断线重连用 */
  token: string;
}
/** POST /api/room/leave  body: { token } 离座（仅 waiting 状态；对局中只算掉线，座位保留）→ { ok: true } */
/** POST /api/room/kick（房主）body: { seat } 把某个座位清空（仅 waiting 状态）→ { room: RoomInfo } */
/**
 * POST /api/room/start（房主）body: { seed?: string } 用房间配置开一局 → CreateGameResponse。
 * 没人入座的真人座位由基础脚本 Bot 顶上（徽章“脚本Bot”）。
 */

/* ───────────────────────── 精彩片段与导出（M2） ───────────────────────── */

/**
 * GET /api/replays/:gameId/export?format=<ExportFormat>&timebase=<Timebase>&view=god|audience（房主）
 * → 文本文件（Content-Disposition: attachment）。view=audience 时不含带隐藏信息的片段。
 * 回放没有直播时刻记录（旧回放）而 timebase=live 时返回 400。
 */

export type { GameConfig };
