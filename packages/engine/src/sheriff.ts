import type { EventOf } from '@ww/shared';
import { randomStart } from './rng';
import { explode, speak } from './speech';
import type { Game } from './state';
import { vote } from './vote';

export class SheriffElection {
  private postponed = false;

  constructor(private readonly game: Game) {}

  async playIfDue(): Promise<boolean> {
    const game = this.game;
    const { sheriff, badgeLost } = game.table;
    const due = game.day === 1 || (game.day === 2 && this.postponed);
    if (!game.rules.sheriff || sheriff !== null || badgeLost || !due) {
      await game.narrate('day_start');
      return false;
    }
    await game.emit({ type: 'phase', phase: 'sheriff' });
    await game.narrate('day_start');
    await game.narrate('sheriff_start');

    const participants = game.alive;
    const signup = await game.askAll(participants.map((seat) => ({ kind: 'sheriff_run', seat })));
    const candidates = participants.filter((_, i) => signup[i].run);
    await game.emit({ type: 'sheriff_signup', candidates });
    if (candidates.length === 0) {
      await this.result(null, 'no_candidate');
      return false;
    }

    const order = randomStart(candidates, game.rng);
    await game.emit({ type: 'speech_order', context: 'sheriff_campaign', order, direction: 'asc', by: 'system' });
    for (const seat of order) {
      if (!await speak(game, seat, 'sheriff_campaign')) continue;
      await explode(game, seat);
      await game.clearTurn();
      if (this.postponed) {
        await this.result(null, 'exploded');
      } else {
        this.postponed = true;
        await game.emit({ type: 'sheriff_signup', candidates: [] });
      }
      return true;
    }
    await game.clearTurn();

    const withdrawal = await game.askAll(candidates.map((seat) => ({ kind: 'sheriff_withdraw', seat, candidates })));
    const remaining: number[] = [];
    for (const [i, seat] of candidates.entries()) {
      if (withdrawal[i].withdraw) await game.emit({ type: 'sheriff_withdraw', seat });
      else remaining.push(seat);
    }
    if (remaining.length === 0) {
      await this.result(null, 'no_candidate');
      return false;
    }
    if (remaining.length === 1) {
      await this.result(remaining[0], 'sole');
      return false;
    }

    const voters = participants.filter((seat) => !candidates.includes(seat));
    if (voters.length === 0) {
      await this.result(null, 'no_voter');
      return false;
    }

    await game.narrate('sheriff_vote');
    let outcome = await vote(game, 'sheriff', voters, remaining);
    if (outcome.kind === 'tie') {
      const tied = outcome.seats;
      for (const seat of tied) await speak(game, seat, 'sheriff_pk');
      await game.clearTurn();
      outcome = await vote(game, 'sheriff_pk', voters, tied);
    }
    if (outcome.kind === 'chosen') await this.result(outcome.seat, 'elected');
    else await this.result(null, 'tie');
    return false;
  }

  private async result(sheriff: number | null, reason: EventOf<'sheriff_result'>['reason']) {
    await this.game.narrate('sheriff_result', sheriff === null ? '警徽流失。' : `${sheriff}号玩家当选警长。`);
    await this.game.emit({ type: 'sheriff_result', sheriff, reason });
  }
}
