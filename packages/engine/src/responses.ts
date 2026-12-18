import { randomLegalResponse, type DecisionRequest, type DecisionResponse, type Rand } from '@ww/shared';

export function normalizeResponse(req: DecisionRequest, raw: unknown, rng: Rand): DecisionResponse {
  let fallback: DecisionResponse | undefined;
  const field = <K extends keyof DecisionResponse>(
    key: K,
    valid: (value: unknown) => value is DecisionResponse[K],
  ): DecisionResponse[K] => {
    const value = readField(raw, key);
    if (valid(value)) return value;
    fallback ??= randomLegalResponse(req, rng);
    return fallback[key];
  };
  const thought = readField(raw, 'thought');
  const common = typeof thought === 'string' ? { thought } : {};

  switch (req.kind) {
    case 'wolf_chat':
      return {
        ...common,
        speech: field('speech', isString),
        target: field('target', targetIn(req.candidates)),
      };
    case 'speech':
      return {
        ...common,
        speech: field('speech', isString),
        explode: req.canExplode && (field('explode', isBoolean) ?? false),
      };
    case 'seer_check':
      return { ...common, target: field('target', (value): value is number =>
        typeof value === 'number' && req.candidates.includes(value)) };
    case 'wolf_kill':
    case 'guard_protect':
    case 'vote':
    case 'hunter_shoot':
    case 'badge_pass':
      return { ...common, target: field('target', targetIn(req.candidates)) };
    case 'witch_act':
      return {
        ...common,
        save: req.canSave && field('save', isBoolean),
        poison: req.canPoison ? field('poison', targetIn(req.poisonCandidates)) : null,
      };
    case 'sheriff_run':
      return { ...common, run: field('run', isBoolean) };
    case 'sheriff_withdraw':
      return { ...common, withdraw: field('withdraw', isBoolean) };
    case 'speech_order':
      return { ...common, direction: field('direction', (value): value is 'asc' | 'desc' =>
        value === 'asc' || value === 'desc') };
  }
}

function readField(raw: unknown, key: keyof DecisionResponse): unknown {
  if (raw === null || typeof raw !== 'object') return undefined;
  try {
    if (Array.isArray(raw) || !Object.hasOwn(raw, key)) return undefined;
    return Reflect.get(raw, key);
  } catch {
    return undefined;
  }
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function targetIn(candidates: number[]) {
  return (value: unknown): value is number | null =>
    value === null || (typeof value === 'number' && candidates.includes(value));
}

export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let result = '';
  let count = 0;
  for (const char of text) {
    result += char;
    if (++count === limit) break;
  }
  return result;
}

export function speechText(speech: string | undefined): string {
  return truncate((speech ?? '').trim().replace(/\s+/gu, ' '), 600);
}
