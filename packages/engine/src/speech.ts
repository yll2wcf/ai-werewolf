import type { SpeechContext } from '@ww/shared';
import { speechText } from './responses';
import type { Game } from './state';

export async function speak(game: Game, seat: number, context: SpeechContext): Promise<boolean> {
  const longSpeech = context === 'sheriff_campaign' || context === 'discussion';
  const canExplode = longSpeech && game.role(seat) === 'werewolf';
  await game.emit({ type: 'turn', seat, context });
  const answer = await game.ask({ kind: 'speech', seat, context, canExplode, maxChars: longSpeech ? 200 : 120 });
  const text = speechText(answer.speech);
  if (text || context !== 'last_words') {
    await game.emit({ type: 'speech', seat, context, text: text || '过。' });
  }
  return canExplode && answer.explode === true;
}

export async function explode(game: Game, seat: number) {
  await game.emit({ type: 'self_explode', seat });
  await game.emit({ type: 'role_reveal', seat, role: 'werewolf' });
  await game.emit({ type: 'death', seat, cause: 'explode' });
  await game.narrate('self_explode');
}
