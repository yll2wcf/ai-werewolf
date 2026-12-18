import { randomUUID } from 'node:crypto';
import {
  BOARDS, DEFAULT_COMMENTARY, DEFAULT_PRESENTATION, type BrainConfig, type CommentaryOptions, type GameConfig, type ProviderProfile, type RoleId, type SeatConfig,
  type VoiceConfig,
} from '@ww/shared';

export class InputError extends Error {}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function object(value: unknown, label: string): Record<string, unknown> {
  if (!isObject(value)) throw new InputError(label + '必须是对象');
  return value;
}

export function string(value: unknown, label: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw new InputError(label + '必须是有效文本');
  return value;
}

export function bool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new InputError(label + '必须是布尔值');
  return value;
}

export function int(value: unknown, label: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new InputError(label + '超出允许的整数范围');
  }
  return value;
}

export function choice<const T extends string>(value: unknown, label: string, choices: readonly T[]): T {
  const match = choices.find((item) => item === value);
  if (match === undefined) throw new InputError(label + '不在可选范围内');
  return match;
}

export function optional<T>(value: unknown, parse: (value: unknown) => T): T | undefined {
  return value === undefined ? undefined : parse(value);
}

export function voiceConfig(value: unknown): VoiceConfig {
  const body = object(value, '音色');
  const engine = choice(body.engine, '语音引擎', ['edge', 'none']);
  const voiceId = string(body.voiceId, '音色编号', engine === 'none');
  if (engine === 'edge' && !/^[\w-]+$/u.test(voiceId)) throw new InputError('音色编号格式不正确');
  function tuning(value: unknown, label: string, pattern: RegExp): string | undefined {
    if (value === undefined) return undefined;
    const text = string(value, label);
    if (!pattern.test(text)) throw new InputError(label + '格式不正确');
    return text;
  }
  return { engine, voiceId, rate: tuning(body.rate, '语速', /^[+-]\d+%$/u), pitch: tuning(body.pitch, '音高', /^[+-]\d+Hz$/u) };
}

function seatConfig(value: unknown, seat: number): SeatConfig {
  const body = object(value, seat + '号座位');
  const brainInput = object(body.brain, seat + '号座位的玩家类型');
  const kind = choice(brainInput.kind, '玩家类型', ['human', 'scripted', 'llm']);
  let brain: BrainConfig;
  switch (kind) {
    case 'human': brain = { kind }; break;
    case 'scripted': brain = { kind, level: choice(brainInput.level, '脚本等级', ['random', 'basic']) }; break;
    case 'llm': brain = { kind, providerId: string(brainInput.providerId, '模型档案编号') }; break;
  }
  return {
    seat, brain,
    name: string(body.name, seat + '号座位的名字'),
    personaId: body.personaId === null ? null : string(body.personaId, '人设编号'),
    avatar: string(body.avatar, '头像地址', true),
    voice: voiceConfig(body.voice),
    modelLabel: string(body.modelLabel, '模型徽章', true),
    modelColor: optional(body.modelColor, (value) => string(value, '模型颜色')),
  };
}

function commentaryConfig(value: unknown): CommentaryOptions {
  const body = object(value, '自动解说配置');
  return {
    enabled: bool(body.enabled, '自动解说的启用状态'),
    providerId: string(body.providerId, '解说模型档案编号', true),
    perspective: choice(body.perspective, '解说视角', ['god', 'public']),
    voice: voiceConfig(body.voice),
    maxChars: optional(body.maxChars, (x) => int(x, '解说字数上限', 20, 120)) ?? DEFAULT_COMMENTARY.maxChars,
  };
}

export function gameSettings(value: unknown): Omit<GameConfig, 'gameId' | 'createdAt' | 'seed'> & { seed?: string } {
  const body = object(value, '开局配置');
  const board = BOARDS.find(({ id }) => id === body.boardId);
  if (!board) throw new InputError('找不到指定的板子');
  if (!Array.isArray(body.seats) || body.seats.length !== board.playerCount) {
    throw new InputError('座位数必须等于板子人数（' + board.playerCount + '人）');
  }
  const numbered = body.seats.map((value) => object(value, '座位'));
  const seatsByNumber = new Map(numbered.map((value) => [value.seat, value]));
  const ordered = Array.from({ length: board.playerCount }, (_, index) => seatsByNumber.get(index + 1));
  if (ordered.some((entry) => !entry)) throw new InputError('座位号必须从 1 连续编号且不能重复');
  const seats = ordered.map((entry, index) => seatConfig(entry, index + 1));

  let roleAssignment: RoleId[] | undefined;
  if (body.roleAssignment !== undefined) {
    const expected = [...board.roles].sort();
    if (!Array.isArray(body.roleAssignment) || body.roleAssignment.length !== expected.length ||
        !body.roleAssignment.every((role) => typeof role === 'string') ||
        ![...body.roleAssignment].sort().every((role, index) => role === expected[index])) {
      throw new InputError('指定身份必须与板子的角色构成一致');
    }
    roleAssignment = body.roleAssignment.slice() as RoleId[];
  }

  const r = body.rules === undefined ? {} : object(body.rules, '规则');
  const rules = {
    sheriff: optional(r.sheriff, (x) => bool(x, '警长竞选')) ?? board.rules.sheriff,
    witchSelfSave: optional(r.witchSelfSave, (x) => choice(x, '女巫自救', ['never', 'first_night', 'always'])) ?? board.rules.witchSelfSave,
    guardSaveConflict: optional(r.guardSaveConflict, (x) => bool(x, '同守同救')) ?? board.rules.guardSaveConflict,
    lastWordsNights: optional(r.lastWordsNights, (x) => int(x, '遗言夜数', 0)) ?? board.rules.lastWordsNights,
    winRule: optional(r.winRule, (x) => choice(x, '胜利条件', ['slaughter_side', 'slaughter_all'])) ?? board.rules.winRule,
    wolfChatRounds: optional(r.wolfChatRounds, (x) => int(x, '狼人夜聊轮数', 0)) ?? board.rules.wolfChatRounds,
    maxDays: optional(r.maxDays, (x) => int(x, '天数上限', 1)) ?? board.rules.maxDays,
  };
  const p = body.presentation === undefined ? {} : object(body.presentation, '演出配置');
  const speed = p.speed === undefined ? DEFAULT_PRESENTATION.speed : p.speed;
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.5 || speed > 3) {
    throw new InputError('演出速度必须在 0.5 到 3 之间');
  }
  const presentation = {
    speed,
    tts: optional(p.tts, (x) => bool(x, '语音播报')) ?? DEFAULT_PRESENTATION.tts,
    voiceWolfChat: optional(p.voiceWolfChat, (x) => bool(x, '狼人夜聊朗读')) ?? DEFAULT_PRESENTATION.voiceWolfChat,
    speechMaxChars: optional(p.speechMaxChars, (x) => int(x, '发言字数上限', 1)) ?? DEFAULT_PRESENTATION.speechMaxChars,
    commentary: optional(p.commentary, commentaryConfig),
  };

  return {
    boardId: board.id, seats, rules, roleAssignment, presentation,
    seed: optional(body.seed, (x) => string(x, '随机种子', true)),
  };
}

export function newGame(settings: ReturnType<typeof gameSettings>): GameConfig {
  return { ...settings, gameId: randomUUID(), createdAt: new Date().toISOString(), seed: settings.seed ?? randomUUID() };
}

export function gameConfig(value: unknown): GameConfig {
  return newGame(gameSettings(value));
}

export function providerProfile(id: string, value: unknown): ProviderProfile {
  if (!/^[\w.-]+$/u.test(id)) throw new InputError('模型档案编号格式不正确');
  const body = object(value, '模型档案');
  if (body.id !== undefined && body.id !== id) throw new InputError('模型档案编号与地址不一致');
  const baseURL = optional(body.baseURL, (x) => string(x, '模型接口地址', true));
  if (baseURL) {
    try {
      const url = new URL(baseURL);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch {
      throw new InputError('模型接口地址必须是有效的 HTTP 或 HTTPS 地址');
    }
  }
  const temperature = body.temperature;
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature))) {
    throw new InputError('模型温度必须是有效数字');
  }
  return {
    id, temperature, baseURL,
    kind: choice(body.kind, '模型接口类型', ['openai', 'anthropic']),
    enabled: bool(body.enabled, '启用状态'),
    name: string(body.name, '模型档案名'),
    label: string(body.label, '模型徽章'),
    model: string(body.model, '模型名'),
    color: optional(body.color, (x) => string(x, '模型颜色')),
    tier: optional(body.tier, (x) => choice(x, '价位分档', ['budget', 'premium'])),
    apiKey: optional(body.apiKey, (x) => string(x, '模型密钥', true)),
    maxTokens: optional(body.maxTokens, (x) => int(x, '输出令牌上限', 1)),
    timeoutMs: optional(body.timeoutMs, (x) => int(x, '超时时间', 1, 2_147_478_647)),
    reasoningEffort: optional(body.reasoningEffort, (x) => choice(x, '推理强度', ['low', 'medium', 'high'])),
    jsonMode: optional(body.jsonMode, (x) => choice(x, 'JSON 输出模式', ['json_object', 'json_schema', 'none'])),
    extraBody: optional(body.extraBody, (x) => object(x, '额外请求字段')),
  };
}
