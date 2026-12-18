/**
 * 导演层契约（M2）：自动解说 + 精彩片段。
 * 引擎不知道这些东西——它们都是从事件流派生出来的“节目包装”。
 *   @ww/director  导出  commentaryCue / detectHighlights / highlightsFor / buildTimeline / formatExport（纯函数）
 *   @ww/ai        导出  createCommentator: CreateCommentator
 */
import type { EventMedia, PublicSeat } from './api';
import type { ProviderProfile } from './config';
import type { GameEvent } from './events';
import type { BoardDef, RuleOptions } from './roles';

/* ───────────────────────── 自动解说 ───────────────────────── */

/** 解说的切入点 */
export type CommentaryCueKind =
  | 'opening' // 发牌结束：介绍阵容
  | 'night_recap' // 天亮公布死讯后：复盘昨夜
  | 'sheriff' // 警长竞选出结果
  | 'discussion' // 一轮白天发言结束、投票之前：梳理站边
  | 'vote' // 放逐票型有了最终结果
  | 'moment' // 突发名场面：猎人开枪 / 狼人自爆 / 白痴翻牌
  | 'finale'; // 终局总结

export interface CommentaryCue {
  kind: CommentaryCueKind;
  /** 触发这次解说的事件 */
  seq: number;
  day: number;
}

/** 一条播出的解说 */
export interface CommentaryLine {
  /** 局内唯一，例如 "c3" */
  id: string;
  cue: CommentaryCue;
  /**
   * 实际播出位置：紧跟在 seq = afterSeq 的事件之后。
   * 解说只在等待下一个事件的空档里播出，所以 afterSeq >= cue.seq；回放按它还原播出顺序。
   */
  afterSeq: number;
  text: string;
  /**
   * god = 含隐藏信息，只发给上帝视角；public = 只用了公开信息，发给上帝视角和悬念视角。
   * 两种都不发给玩家视角。
   */
  vis: 'god' | 'public';
}

export interface CommentatorOptions {
  provider: ProviderProfile;
  board: BoardDef;
  rules: RuleOptions;
  /** 全部座位的公开信息 + 模型徽章（解说可以拿“哪个模型在几号位”做文章） */
  seats: (PublicSeat & { modelLabel: string })[];
  perspective: 'god' | 'public';
  /** 单条解说字数上限 */
  maxChars: number;
  onTrace?: (trace: { cue: CommentaryCue; latencyMs: number; ok: boolean; error?: string; promptChars?: number; rawOutput?: string }) => void;
}

export interface Commentator {
  /**
   * 生成一条解说。
   * - events：截至切入点、已按解说视角过滤的事件（god = 全部；public = 仅 vis 为 'public' 的事件），按 seq 升序。
   * - previous：本局已播出的解说原文（避免重复同样的话）。
   * 模型超时、报错、输出不合格或 signal 中止时 resolve null；绝不 reject。
   */
  comment(cue: CommentaryCue, events: GameEvent[], previous: string[], signal?: AbortSignal): Promise<string | null>;
  dispose?(): void;
}

export type CreateCommentator = (opts: CommentatorOptions) => Commentator;

/* ───────────────────────── 精彩片段 ───────────────────────── */

export type HighlightKind =
  | 'fake_seer' // 狼人悍跳预言家
  | 'seer_claim' // 真预言家起跳、报查杀
  | 'witch_save' // 女巫救人
  | 'witch_poison' // 女巫毒人（毒中狼 / 毒错人）
  | 'guard_block' // 守卫守中刀口
  | 'peaceful_night' // 平安夜
  | 'double_death' // 一夜双死
  | 'god_killed' // 神职夜间出局
  | 'sheriff_elected' // 警长当选
  | 'badge_lost' // 警徽流失 / 撕毁警徽
  | 'tie_vote' // 平票进 PK
  | 'close_vote' // 一票之差
  | 'exile_wolf' // 放逐了狼人
  | 'exile_good' // 好人被冤出局
  | 'exile' // 有人被放逐（只出现在悬念视角：不透露被放逐者的阵营）
  | 'hunter_shot' // 猎人开枪
  | 'self_explode' // 狼人自爆
  | 'idiot_reveal' // 白痴翻牌
  | 'last_stand' // 残局决胜
  | 'game_over'; // 终局

export interface Highlight {
  /** 局内唯一，例如 "h7" */
  id: string;
  kind: HighlightKind;
  /** 短标题（不超过 16 字），上帝视角的说法，可以点破身份，例如 “4号狼人悍跳预言家” */
  title: string;
  /** 一句话说明（不超过 40 字），上帝视角的说法 */
  detail: string;
  /**
   * 悬念视角的不剧透说法，例如 “4号起跳预言家”。
   * 缺省表示这个片段本身就是隐藏信息（夜间行动等），悬念视角不显示。
   * kind / score 是悬念视角下的类型和评分：上帝视角的类型（fake_seer、exile_wolf）和评分
   * （狼人当选警长分更高）本身会剧透，所以悬念视角用这里的值覆盖；缺省表示和上帝视角相同。
   */
  public?: { title: string; detail: string; kind?: HighlightKind; score?: 1 | 2 | 3 | 4 | 5 };
  day: number;
  /** 片段覆盖的事件范围（含两端）。剪辑时从 startSeq 开播的时刻切到 endSeq 播完的时刻 */
  startSeq: number;
  endSeq: number;
  /** 涉及的座位 */
  seats: number[];
  /** 精彩程度 1–5 */
  score: 1 | 2 | 3 | 4 | 5;
}

/** 一个事件（或一条解说）在时间线上占的区间 */
export interface TimelineSpan {
  /** 事件的 seq；解说行用它的 afterSeq */
  seq: number;
  /** 解说行才有：对应 CommentaryLine.id */
  commentaryId?: string;
  startMs: number;
  endMs: number;
}

/**
 * 时间基准：
 * - replay：按回放播放器 1 倍速的时间线（各事件演出时长累加，没有等 AI 思考的空档）。录“回放”时用它。
 * - live：直播当时的真实时刻（含思考空档、暂停）。直播时同步录屏的，用它对齐录像。
 */
export type Timebase = 'replay' | 'live';

/**
 * 导出格式：
 * - chapters：章节文本（每行 “00:03:12 4号悍跳预言家”），B 站 / YouTube 简介可直接粘贴
 * - csv：片段清单（起止时间、标题、类型、评分）
 * - srt：把每个精彩片段写成一条字幕，导入剪映 / Premiere / 达芬奇后就是时间线上的标记
 * - subtitles：全部发言、旁白与解说的逐句字幕（SRT）
 */
export type ExportFormat = 'chapters' | 'csv' | 'srt' | 'subtitles';

/** 回放文件里保存的一条解说 */
export interface ReplayCommentary {
  line: CommentaryLine;
  media: EventMedia;
}
