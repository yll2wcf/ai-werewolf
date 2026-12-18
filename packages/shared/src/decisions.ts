/**
 * 决策契约：引擎在需要某个座位做选择时发出 DecisionRequest，
 * 由 AI / 真人 / 脚本 Bot 返回 DecisionResponse。
 * 所有座位号均为 1-based。
 */

/** 发言场景 */
export type SpeechContext =
  | 'sheriff_campaign' // 警上竞选发言
  | 'sheriff_pk' // 警长平票 PK 发言
  | 'discussion' // 白天正常轮流发言
  | 'exile_pk' // 放逐平票 PK 发言
  | 'last_words'; // 遗言

/** 投票场景 */
export type VoteContext = 'sheriff' | 'sheriff_pk' | 'exile' | 'exile_pk';

interface ReqBase {
  /** 请求唯一 id（引擎生成，形如 d12-7-speech） */
  id: string;
  /** 被询问的座位 */
  seat: number;
  /** 第几天（夜晚 N 属于第 N 天） */
  day: number;
}

export type DecisionRequest =
  /** 狼人夜聊：返回 speech（仅狼队可见），可附带 target 表示建议刀口 */
  | (ReqBase & { kind: 'wolf_chat'; round: number; teammates: number[]; candidates: number[] })
  /** 狼人刀人：返回 target（座位号，null = 空刀）。candidates 含全部存活玩家（可自刀） */
  | (ReqBase & { kind: 'wolf_kill'; teammates: number[]; candidates: number[] })
  /** 守卫守护：返回 target（null = 空守）。candidates 已排除上一晚守护的人 */
  | (ReqBase & { kind: 'guard_protect'; candidates: number[]; lastProtected: number | null })
  /**
   * 女巫行动：返回 save（是否用解药救 victim）与 poison（毒谁，null = 不毒）。
   * 同一晚两瓶药不能同时使用（同时给出时引擎只执行 save）。
   * victim 仅在解药还在时告知，否则为 null。
   */
  | (ReqBase & {
      kind: 'witch_act';
      victim: number | null;
      canSave: boolean;
      canPoison: boolean;
      poisonCandidates: number[];
    })
  /** 预言家查验：返回 target（必选，非法则引擎随机） */
  | (ReqBase & { kind: 'seer_check'; candidates: number[] })
  /** 是否上警：返回 run */
  | (ReqBase & { kind: 'sheriff_run' })
  /** 警上发言结束后是否退水：返回 withdraw */
  | (ReqBase & { kind: 'sheriff_withdraw'; candidates: number[] })
  /**
   * 发言：返回 speech。
   * canExplode 为 true（狼人、白天阶段）时可返回 explode: true 自爆。
   */
  | (ReqBase & { kind: 'speech'; context: SpeechContext; canExplode: boolean; maxChars: number })
  /** 投票（警长票 / 放逐票，含 PK 轮）：返回 target（null = 弃票） */
  | (ReqBase & { kind: 'vote'; context: VoteContext; candidates: number[] })
  /** 猎人开枪：返回 target（null = 不开枪） */
  | (ReqBase & { kind: 'hunter_shoot'; candidates: number[] })
  /** 警长决定发言顺序：返回 direction。asc = 从警长下一位按座位号递增（警左），desc = 递减（警右），警长最后发言 */
  | (ReqBase & { kind: 'speech_order' })
  /** 警长死亡移交警徽：返回 target（null = 撕毁警徽） */
  | (ReqBase & { kind: 'badge_pass'; candidates: number[] });

export type DecisionKind = DecisionRequest['kind'];

/** 统一的扁平响应结构（方便大模型输出 JSON）。引擎只读取与当前请求相关的字段，并对非法值做兜底。 */
export interface DecisionResponse {
  /** 内心独白：仅上帝视角可见，直播看点。建议 ≤ 80 字 */
  thought?: string;
  /** 发言内容（speech / wolf_chat） */
  speech?: string;
  /** 目标座位号（刀人/守护/查验/投票/开枪/移交警徽）；null 表示放弃 */
  target?: number | null;
  /** 是否上警 */
  run?: boolean;
  /** 是否退水 */
  withdraw?: boolean;
  /** 女巫：是否使用解药 */
  save?: boolean;
  /** 女巫：毒谁 */
  poison?: number | null;
  /** 狼人：是否自爆 */
  explode?: boolean;
  /** 警长：发言方向 */
  direction?: 'asc' | 'desc';
  /** 运行信息（由编排层/AI 层填写，引擎忽略） */
  meta?: {
    /** 本次决策是否为兜底（AI 超时/报错后由系统代打） */
    fallback?: boolean;
    latencyMs?: number;
    model?: string;
    error?: string;
  };
}

/** 这些决策发生在夜间或属于私密行为，“思考中”提示不能公开广播 */
export const PRIVATE_DECISION_KINDS: DecisionKind[] = [
  'wolf_chat',
  'wolf_kill',
  'guard_protect',
  'witch_act',
  'seer_check',
  // 猎人放弃开枪时身份不公开，所以“思考中”也不能外泄
  'hunter_shoot',
];

export function isPrivateDecision(kind: DecisionKind): boolean {
  return PRIVATE_DECISION_KINDS.includes(kind);
}

/** 伪随机数函数签名：返回 [0,1) */
export type Rand = () => number;

function pick<T>(arr: T[], rand: Rand): T | undefined {
  return arr.length ? arr[Math.floor(rand() * arr.length)] : undefined;
}

/**
 * 生成一个“合法但随机”的响应。用途：
 * 1. 引擎在收到非法响应时兜底；2. AI 调用失败后的最后保险；3. 测试用随机 Bot。
 */
export function randomLegalResponse(req: DecisionRequest, rand: Rand = Math.random): DecisionResponse {
  switch (req.kind) {
    case 'wolf_chat': {
      const nonMates = req.candidates.filter((s) => !req.teammates.includes(s) && s !== req.seat);
      const t = pick(nonMates, rand) ?? null;
      return { speech: t ? `我建议刀${t}号。` : '听你们的。', target: t };
    }
    case 'wolf_kill': {
      const nonMates = req.candidates.filter((s) => !req.teammates.includes(s) && s !== req.seat);
      return { target: pick(nonMates, rand) ?? pick(req.candidates, rand) ?? null };
    }
    case 'guard_protect':
      return { target: pick(req.candidates, rand) ?? null };
    case 'witch_act': {
      if (req.canSave && req.victim != null && rand() < 0.7) return { save: true, poison: null };
      if (req.canPoison && rand() < 0.2) return { save: false, poison: pick(req.poisonCandidates, rand) ?? null };
      return { save: false, poison: null };
    }
    case 'seer_check':
      return { target: pick(req.candidates, rand) ?? null };
    case 'sheriff_run':
      return { run: rand() < 0.4 };
    case 'sheriff_withdraw':
      return { withdraw: rand() < 0.15 };
    case 'speech':
      return { speech: '我暂时没有更多信息，先听听后面的玩家怎么说，过。', explode: false };
    case 'vote':
      return { target: pick(req.candidates, rand) ?? null };
    case 'hunter_shoot':
      return { target: rand() < 0.8 ? pick(req.candidates, rand) ?? null : null };
    case 'speech_order':
      return { direction: rand() < 0.5 ? 'asc' : 'desc' };
    case 'badge_pass':
      return { target: pick(req.candidates, rand) ?? null };
  }
}
