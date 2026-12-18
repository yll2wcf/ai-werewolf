import type { CommentaryCue, GameEvent } from '@ww/shared';

function cueKind(event: GameEvent, history: readonly GameEvent[]): CommentaryCue['kind'] | undefined {
  switch (event.type) {
    case 'phase': {
      if (event.phase === 'setup') return 'opening';
      if (event.phase !== 'vote') return;
      let speeches = 0;
      for (let i = history.length - 1; i >= 0 && history[i].day === event.day; i--) {
        const previous = history[i];
        if (previous.type === 'speech' && previous.context === 'discussion' && ++speeches === 2) {
          return 'discussion';
        }
      }
      return;
    }
    case 'night_result': return 'night_recap';
    case 'sheriff_result': return 'sheriff';
    case 'vote':
      if (event.context === 'exile_pk' || (event.context === 'exile' && event.outcome.kind !== 'tie')) return 'vote';
      return;
    case 'hunter_shot':
      if (event.vis === 'public' && event.target !== null) return 'moment';
      return;
    case 'idiot_reveal':
    case 'self_explode': return 'moment';
    case 'game_over': return 'finale';
  }
}

export function commentaryCue(event: GameEvent, history: readonly GameEvent[]): CommentaryCue | undefined {
  const kind = cueKind(event, history);
  if (kind) return { kind, seq: event.seq, day: event.day };
}
