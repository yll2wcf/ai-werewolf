import type { DecisionRequest, DecisionResponse } from '@ww/shared';
import { jsonrepair } from 'jsonrepair';

export function readObject(raw: string): Record<string, unknown> {
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first < 0 || last < first) throw new Error('输出缺少完整的 JSON 对象');
  try {
    const value: unknown = JSON.parse(jsonrepair(raw.slice(first, last + 1)));
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    throw new Error('输出的 JSON 对象无法解析');
  }
  throw new Error('输出必须是单个 JSON 对象');
}

export function limitText(text: string, limit: number): string {
  const slice = text.slice(0, Math.max(0, limit));
  return slice.replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function speechLimit(req: DecisionRequest, speechMaxChars: number): number {
  const limit = req.kind === 'speech' ? Math.min(req.maxChars, speechMaxChars) : speechMaxChars;
  return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 180;
}

export function cleanSpeech(raw: string, limit: number, name?: string): string {
  const stripQuotes = (text: string) => text.trim().replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/gu, '').trim();
  let text = stripQuotes(raw
    .replace(/\[[^\[\]\r\n]+\]\(https?:\/\/[^()\r\n]+\)/gu, (link) => link.slice(1, link.indexOf(']')))
    .replace(/^\s*(?:#{1,6}\s+|[-+>]\s+|\d+[.)]\s+)/gmu, '')
    .replace(/[*_`~]/gu, '')
    .replace(/\([^()\r\n]*\)|（[^（）\r\n]*）/gu, '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3]/gu, '')
    .replace(/[ \t]*[\r\n]+[ \t]*/gu, ' ')
    .replace(/\s+/gu, ' '));
  text = text.replace(/^\s*(?:\d+\s*号(?:玩家)?|发言|旁白)\s*[:：]\s*/u, '');
  if (name && text.startsWith(name) && /^\s*[:：]/u.test(text.slice(name.length))) {
    text = text.slice(name.length).replace(/^\s*[:：]\s*/u, '');
  }
  text = stripQuotes(text);
  if (text.length <= limit) return text;
  const prefix = limitText(text, limit);
  if (text.length > limit * 1.3) {
    const end = [...prefix.matchAll(/[。！？!?；;]/gu)].at(-1);
    if (end?.index !== undefined) return prefix.slice(0, end.index + 1);
  }
  return prefix;
}

export interface ParsedDecision {
  response: DecisionResponse;
  notes: string;
}

export function parseDecision(raw: string, req: DecisionRequest, maxChars: number, seatName?: string): ParsedDecision {
  const data = readObject(raw);
  const field = (key: string) => Object.hasOwn(data, key) ? data[key] : undefined;
  const readText = (key: string) => {
    const value = field(key);
    if (typeof value !== 'string') throw new Error(`${key} 必须是字符串`);
    return value.trim();
  };
  const readBoolean = (key: string) => {
    const value = field(key);
    if (typeof value !== 'boolean') throw new Error(`${key} 必须是布尔值 true 或 false`);
    return value;
  };
  const readTarget = (key: 'target' | 'poison', candidates: number[], allowNull: boolean) => {
    const value = field(key);
    if (value === null && allowNull) return null;
    const number = typeof value === 'string' && /^\d+\s*号?$/u.test(value.trim())
      ? Number(value.trim().replace(/号$/u, '')) : value;
    if (typeof number === 'number' && Number.isInteger(number) && candidates.includes(number)) return number;
    const options = candidates.length ? candidates.join('、') : '无座位';
    throw new Error(`${key} 必须是合法座位（${options}）${allowNull ? '或 null' : ''}`);
  };
  const readSpeech = () => {
    const limit = speechLimit(req, maxChars);
    const speech = cleanSpeech(readText('speech'), limit, seatName);
    if (!speech && limit > 0) throw new Error('speech 清理后没有可朗读的文字');
    return speech;
  };

  let response: DecisionResponse;
  switch (req.kind) {
    case 'wolf_chat':
      response = { speech: readSpeech(), target: readTarget('target', req.candidates, true) };
      break;
    case 'speech': {
      const explode = req.canExplode ? readBoolean('explode') : false;
      if (!req.canExplode && field('explode') !== undefined && readBoolean('explode')) {
        throw new Error('本次发言不允许自爆');
      }
      response = { speech: readSpeech(), ...(req.canExplode ? { explode } : {}) };
      break;
    }
    case 'witch_act': {
      const save = readBoolean('save');
      const poison = readTarget('poison', req.poisonCandidates, true);
      if (save && (!req.canSave || req.victim === null)) throw new Error('本夜不能使用解药，save 必须为 false');
      if (poison !== null && !req.canPoison) throw new Error('本夜不能使用毒药，poison 必须为 null');
      if (save && poison !== null) throw new Error('同一晚不能同时使用解药和毒药');
      response = { save, poison };
      break;
    }
    case 'seer_check':
      response = { target: readTarget('target', req.candidates, false) };
      break;
    case 'wolf_kill':
    case 'guard_protect':
    case 'vote':
    case 'hunter_shoot':
    case 'badge_pass':
      response = { target: readTarget('target', req.candidates, true) };
      break;
    case 'sheriff_run':
      response = { run: readBoolean('run') };
      break;
    case 'sheriff_withdraw':
      response = { withdraw: readBoolean('withdraw') };
      break;
    case 'speech_order': {
      const direction = field('direction');
      if (direction !== 'asc' && direction !== 'desc') throw new Error('direction 必须是 asc 或 desc');
      response = { direction };
      break;
    }
  }
  const thought = limitText(readText('thought'), 80);
  if (!thought) throw new Error('thought 必须写一句有内容的内心独白');
  return { response: { ...response, thought }, notes: limitText(readText('notes'), 200) };
}
