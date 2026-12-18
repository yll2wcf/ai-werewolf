import type { EventOf, GameEvent, GameEventBody, RoleId, SpeechContext, Visibility } from '@ww/shared';

export function event<T extends GameEventBody>(seq: number, body: T, day = 1, vis: Visibility = 'public') {
  return { ...body, seq, day, vis };
}

export function stream(...bodies: GameEventBody[]): GameEvent[] {
  return bodies.map((body, index) => event(index + 1, body));
}

export const deal = (seat: number, role: RoleId): Pick<EventOf<'deal'>, 'type' | 'seat' | 'role' | 'teammates'> =>
  ({ type: 'deal', seat, role, teammates: [] });
export const speech = (seat: number, text: string, context: SpeechContext = 'discussion') =>
  ({ type: 'speech', seat, context, text } as const);
export const turn = (seat: number, context: SpeechContext = 'discussion') => ({ type: 'turn', seat, context } as const);

export function vote(context: EventOf<'vote'>['context'], outcome: EventOf<'vote'>['outcome'],
  tally: EventOf<'vote'>['tally'] = []): GameEventBody & { type: 'vote' } {
  return { type: 'vote', context, outcome, ballots: [], tally };
}
