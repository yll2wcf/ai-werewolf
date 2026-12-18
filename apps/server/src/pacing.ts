import type { EventMedia, GameEvent, GameEventType, Phase } from '@ww/shared';

const PHASE_MS: Record<Phase, number> = {
  setup: 1500, night: 2600, sheriff: 2600, dawn: 2600, discussion: 2600, vote: 2600, over: 1200,
};

const EVENT_MS: Record<Exclude<GameEventType, 'speech' | 'narrate' | 'phase' | 'sheriff_signup' | 'hunter_shot' | 'wolf_chat'>, number> = {
  game_start: 2500, vote: 5500, death: 2800, night_result: 1200, role_reveal: 2500,
  idiot_reveal: 2500, self_explode: 3000, sheriff_withdraw: 1200, sheriff_result: 3500,
  badge: 2500, speech_order: 1500,
  guard_protect: 1800, wolf_kill: 1800, witch_info: 1800, witch_act: 1800, seer_check: 1800,
  deal: 0, turn: 0, thought: 0, night_step: 0, night_resolve: 0, game_over: 0,
};

export function speechDuration(text: string): number {
  return 900 + 95 * Array.from(text).length;
}

export function baseDuration(event: GameEvent, voiceWolfChat: boolean, audio?: EventMedia): number {
  switch (event.type) {
    case 'speech':
    case 'narrate':
      return audio?.audioUrl
        ? audio.durationMs + (event.type === 'speech' ? 500 : 350)
        : speechDuration(event.text);
    case 'wolf_chat':
      if (!voiceWolfChat) return 1500;
      return audio?.audioUrl ? audio.durationMs + 300 : speechDuration(event.text);
    case 'phase': return PHASE_MS[event.phase];
    case 'sheriff_signup': return event.candidates.length ? 2500 : 0;
    case 'hunter_shot': return event.vis === 'public' ? 3000 : 0;
    default: return EVENT_MS[event.type];
  }
}

export function pacingScale(): number {
  const value = Number(process.env.WW_PACING_SCALE ?? 1);
  return Number.isFinite(value) && value >= 0 ? value : 1;
}

export function playbackSpeed(value: number): number {
  return Number.isFinite(value) ? Math.min(3, Math.max(0.5, value)) : 1;
}
