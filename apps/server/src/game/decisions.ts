import type { DecisionRequest, DecisionResponse } from '@ww/shared';
import { isObject } from '../validation';

function isTarget(value: unknown, candidates: number[]): value is number | null {
  return value === null || (typeof value === 'number' && candidates.includes(value));
}

export function legalDecision(request: DecisionRequest, response: unknown): DecisionResponse | undefined {
  if (!isObject(response)) return;
  const { target, speech, explode, run, withdraw, direction, save, poison } = response;
  switch (request.kind) {
    case 'speech':
      if (explode !== undefined && (typeof explode !== 'boolean' || (explode && !request.canExplode))) return;
      if (typeof speech === 'string') return { speech: Array.from(speech).slice(0, request.maxChars).join(''), explode: explode === true };
      return explode ? { speech: '', explode } : undefined;
    case 'wolf_chat':
      if (typeof speech === 'string' && (target === undefined || isTarget(target, request.candidates))) {
        return { speech: Array.from(speech).slice(0, 600).join(''), target: target ?? null };
      }
      return;
    case 'seer_check':
      return typeof target === 'number' && request.candidates.includes(target) ? { target } : undefined;
    case 'wolf_kill':
    case 'guard_protect':
    case 'vote':
    case 'hunter_shoot':
    case 'badge_pass':
      return isTarget(target, request.candidates) ? { target } : undefined;
    case 'witch_act':
      if (save !== undefined && (typeof save !== 'boolean' || (save && !request.canSave))) return;
      if (poison !== undefined && (!isTarget(poison, request.poisonCandidates) || (poison !== null && !request.canPoison))) return;
      return { save: save === true, poison: save ? null : poison ?? null };
    case 'sheriff_run': return typeof run === 'boolean' ? { run } : undefined;
    case 'sheriff_withdraw': return typeof withdraw === 'boolean' ? { withdraw } : undefined;
    case 'speech_order': return direction === 'asc' || direction === 'desc' ? { direction } : undefined;
  }
}
