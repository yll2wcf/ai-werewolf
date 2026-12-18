/** 开局配置：座位、大脑（AI/真人/脚本）、模型接入、语音 */
import type { RoleId, RuleOptions } from './roles';

/** 语音配置（默认走 Edge 神经语音） */
export interface VoiceConfig {
  /** 语音引擎：edge = 微软 Edge 在线神经语音；none = 不配音 */
  engine: 'edge' | 'none';
  /** 音色 id，例如 zh-CN-YunxiNeural */
  voiceId: string;
  /** 语速，例如 "+8%" / "-5%" */
  rate?: string;
  /** 音高，例如 "+10Hz" / "-12Hz" */
  pitch?: string;
}

/**
 * 模型接入档案（“模型库”里的一项）。每个座位引用一个 providerId。
 * - openai：任何 OpenAI Chat Completions 兼容接口（DeepSeek / 通义 / Kimi / 智谱 / 豆包 / Gemini 兼容层 / OpenAI / Ollama …）
 * - anthropic：Anthropic Messages 接口
 */
export interface ProviderProfile {
  id: string;
  /** 显示名，例如 “DeepSeek” */
  name: string;
  kind: 'openai' | 'anthropic';
  /** 模型接口地址（如 https://api.deepseek.com/v1 或 https://api.anthropic.com） */
  baseURL?: string;
  /** 密钥只保存在服务端本地文件，下发给前端时必须打码 */
  apiKey?: string;
  model: string;
  /** 座位上的模型徽章文字，例如 “DeepSeek” */
  label: string;
  /** 徽章颜色 */
  color?: string;
  /** 价位分档：只影响开局页下拉里的分组和「省钱大乱斗」的抽取范围，不影响调用 */
  tier?: 'budget' | 'premium';
  temperature?: number;
  maxTokens?: number;
  /** 推理强度（支持 reasoning 的接口可选） */
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** JSON 输出约束方式；none = 仅靠提示词约束 */
  jsonMode?: 'json_object' | 'json_schema' | 'none';
  /** 追加到请求体的额外字段（各家私有参数） */
  extraBody?: Record<string, unknown>;
  /** 单次调用超时，默认 90000 */
  timeoutMs?: number;
  /** 是否启用（模板档案默认不启用，填好密钥后启用） */
  enabled: boolean;
}

/** 座位由谁控制 */
export type BrainConfig =
  | { kind: 'human' }
  /** 无需大模型的规则 Bot：random 完全随机 / basic 有基本常识 */
  | { kind: 'scripted'; level: 'random' | 'basic' }
  | { kind: 'llm'; providerId: string };

/** AI 人设（决定说话风格、默认音色、头像） */
export interface Persona {
  id: string;
  name: string;
  /** 身份称呼，例如 “村长” */
  title: string;
  gender: 'male' | 'female';
  /** 说话风格与性格（写入提示词） */
  style: string;
  /** 口头禅（可选） */
  catchphrase?: string;
  voice: VoiceConfig;
  /** 头像路径（相对站点根） */
  avatar: string;
  /** 代表色 */
  color: string;
}

export interface SeatConfig {
  /** 1-based 座位号 */
  seat: number;
  /** 显示名 */
  name: string;
  personaId: string | null;
  avatar: string;
  voice: VoiceConfig;
  brain: BrainConfig;
  /** 座位上显示的模型徽章（真人显示“真人玩家”） */
  modelLabel: string;
  modelColor?: string;
}

export interface PresentationOptions {
  /** 是否语音播报 */
  tts: boolean;
  /** 演出速度倍率（影响停顿与语速），1 = 正常 */
  speed: number;
  /** 上帝视角下是否朗读狼人夜聊 */
  voiceWolfChat: boolean;
  /** AI 发言字数上限 */
  speechMaxChars: number;
  /** 自动解说（M2）。缺省 = 不开 */
  commentary?: CommentaryOptions;
}

/**
 * 自动解说：一个独立于座位的 AI 解说员，在关键节点生成解说词并配音。
 * 解说只在“等下一个事件”的空档里播出，不会拖慢对局；来不及就丢弃。
 */
export interface CommentaryOptions {
  enabled: boolean;
  /** 解说员使用的模型档案（必须已启用） */
  providerId: string;
  /**
   * 解说视角：
   * - god：知道全部身份和夜间行动，只下发给上帝视角
   * - public：只用公开信息、不剧透，下发给上帝视角和悬念视角
   */
  perspective: 'god' | 'public';
  voice: VoiceConfig;
  /** 单条解说字数上限 */
  maxChars: number;
}

/** 一局游戏的完整配置（服务端保存，回放文件里也会带上） */
export interface GameConfig {
  gameId: string;
  boardId: string;
  rules: RuleOptions;
  seats: SeatConfig[];
  /** 随机种子（发牌、平票随机等都由它决定，可复现） */
  seed: string;
  /** 导演模式：指定身份（下标 = 座位号 - 1）。不填则按种子随机发牌 */
  roleAssignment?: RoleId[];
  presentation: PresentationOptions;
  createdAt: string;
}

export const DEFAULT_PRESENTATION: PresentationOptions = {
  tts: true,
  speed: 1,
  voiceWolfChat: true,
  speechMaxChars: 180,
};

/** 解说员的默认音色与默认配置（providerId 由开局时填入） */
export const COMMENTATOR_VOICE: VoiceConfig = { engine: 'edge', voiceId: 'zh-CN-YunjianNeural', rate: '+12%', pitch: '+0Hz' };
export const COMMENTATOR_NAME = '渡鸦';
export const COMMENTATOR_AVATAR = '/assets/avatars/commentator.webp';
export const DEFAULT_COMMENTARY: Omit<CommentaryOptions, 'providerId'> = {
  enabled: false,
  perspective: 'god',
  voice: COMMENTATOR_VOICE,
  maxChars: 70,
};

/** 法官音色 */
export const NARRATOR_VOICE: VoiceConfig = { engine: 'edge', voiceId: 'zh-CN-YunyangNeural', rate: '-6%', pitch: '-4Hz' };

/** 可选音色清单（Edge 中文神经语音） */
export const EDGE_VOICES: { id: string; name: string; gender: 'male' | 'female'; note: string }[] = [
  { id: 'zh-CN-YunjianNeural', name: '云健', gender: 'male', note: '浑厚有力' },
  { id: 'zh-CN-YunxiNeural', name: '云希', gender: 'male', note: '阳光青年' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏', gender: 'male', note: '少年音' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', gender: 'male', note: '专业播报' },
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', gender: 'female', note: '温暖自然' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', gender: 'female', note: '活泼灵动' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北', gender: 'female', note: '东北话' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮', gender: 'female', note: '陕西话' },
  { id: 'zh-TW-HsiaoChenNeural', name: '晓臻', gender: 'female', note: '台湾腔·温柔' },
  { id: 'zh-TW-HsiaoYuNeural', name: '晓雨', gender: 'female', note: '台湾腔·清亮' },
  { id: 'zh-TW-YunJheNeural', name: '云哲', gender: 'male', note: '台湾腔·斯文' },
];
