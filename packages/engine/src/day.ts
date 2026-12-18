import type { EventOf, VoteOutcome } from '@ww/shared';
import { randomStart } from './rng';
import { explode, speak } from './speech';
import type { Game } from './state';
import { vote } from './vote';

export async function dawn(game: Game, deaths: EventOf<'night_resolve'>['deaths'], interrupted: boolean) {
  await game.emit({ type: 'phase', phase: 'dawn' });
  const seats = deaths.map(({ seat }) => seat);
  await game.narrate('night_result', seats.length
    ? `昨夜出局的是${seats.map((seat) => `${seat}号`).join('、')}玩家。`
    : '昨夜是平安夜。');
  await game.emit({ type: 'night_result', deaths: seats });
  const alive = game.alive;
  // 昨夜中刀或中毒的狼人仍可在警上自爆，公开出局只登记一次。
  const newlyDead = deaths.filter(({ seat }) => alive.includes(seat));
  for (const { seat } of newlyDead) await game.emit({ type: 'death', seat, cause: 'night' });

  const allowLastWords = !interrupted && game.day <= game.rules.lastWordsNights;
  for (const { seat, cause } of newlyDead) {
    if (allowLastWords) await lastWords(game, seat);
    if (cause !== 'poison') await hunterShoot(game, seat, allowLastWords);
    await passBadge(game, seat);
  }
  await game.clearTurn();
}

export async function discussion(game: Game, firstDeath: number | undefined): Promise<boolean> {
  await game.emit({ type: 'phase', phase: 'discussion' });
  await game.narrate('discussion_start');
  const seats = game.alive;
  const sheriff = game.table.sheriff;
  const hasSheriff = sheriff !== null && seats.includes(sheriff);
  let order: number[];
  let direction: 'asc' | 'desc' = 'asc';

  if (hasSheriff) {
    const choice = await game.ask({ kind: 'speech_order', seat: sheriff });
    direction = choice.direction ?? 'asc';
    order = direction === 'asc'
      ? [...seats.filter((seat) => seat > sheriff), ...seats.filter((seat) => seat <= sheriff)]
      : [...seats.filter((seat) => seat < sheriff).reverse(), ...seats.filter((seat) => seat >= sheriff).reverse()];
  } else {
    order = firstDeath === undefined ? randomStart(seats, game.rng)
      : [...seats.filter((seat) => seat > firstDeath), ...seats.filter((seat) => seat <= firstDeath)];
  }

  await game.emit({
    type: 'speech_order', context: 'discussion', order, direction, by: hasSheriff ? 'sheriff' : 'system',
  });
  for (const seat of order) {
    if (!await speak(game, seat, 'discussion')) continue;
    await explode(game, seat);
    await passBadge(game, seat);
    await game.clearTurn();
    return true;
  }
  await game.clearTurn();
  return false;
}

export async function exileVote(game: Game) {
  await game.emit({ type: 'phase', phase: 'vote' });
  await game.narrate('vote_start');
  const voters = game.voters;
  let outcome = await vote(game, 'exile', voters, voters);
  await game.narrate('vote_result', voteText(outcome));
  if (outcome.kind === 'tie') {
    const tied = outcome.seats;
    const pkVoters = voters.filter((seat) => !tied.includes(seat));
    if (pkVoters.length) {
      await game.narrate('vote_pk');
      await game.emit({ type: 'speech_order', context: 'exile_pk', order: tied, direction: 'asc', by: 'system' });
      for (const seat of tied) await speak(game, seat, 'exile_pk');
      outcome = await vote(game, 'exile_pk', pkVoters, tied);
    } else {
      // 平票玩家之外没有可投票的人（如残局 1 对 1），PK 复投必然空票，直接跳过。
      await game.narrate('vote_result', '平票玩家之外无人可以投票，本轮无人出局。');
    }
  }
  if (outcome.kind === 'chosen') await exile(game, outcome.seat);
  await game.clearTurn();
}

async function exile(game: Game, seat: number) {
  if (game.role(seat) === 'idiot' && !game.table.seats[seat - 1].idiotRevealed) {
    await game.narrate('idiot_reveal');
    await game.emit({ type: 'role_reveal', seat, role: 'idiot' });
    await game.emit({ type: 'idiot_reveal', seat });
    return;
  }
  await game.emit({ type: 'death', seat, cause: 'exile' });
  await lastWords(game, seat);
  await hunterShoot(game, seat, true);
  await passBadge(game, seat);
}

async function lastWords(game: Game, seat: number) {
  await game.narrate('last_words');
  await speak(game, seat, 'last_words');
}

async function hunterShoot(game: Game, seat: number, allowLastWords: boolean) {
  if (game.role(seat) !== 'hunter') return;
  const answer = await game.ask({ kind: 'hunter_shoot', seat, candidates: game.alive });
  const target = answer.target ?? null;
  if (target === null) {
    await game.emit({ type: 'hunter_shot', seat, target }, { seats: [seat] });
    return;
  }
  await game.narrate('hunter_shoot');
  await game.emit({ type: 'role_reveal', seat, role: 'hunter' });
  await game.emit({ type: 'hunter_shot', seat, target });
  await game.emit({ type: 'death', seat: target, cause: 'shot' });
  if (allowLastWords) await lastWords(game, target);
  await passBadge(game, target);
}

async function passBadge(game: Game, seat: number) {
  if (game.table.sheriff !== seat) return;
  const { target } = await game.ask({ kind: 'badge_pass', seat, candidates: game.alive });
  const to = target ?? null;
  await game.narrate('badge', to === null ? `${seat}号玩家撕毁了警徽。` : `${seat}号玩家将警徽移交给${to}号玩家。`);
  await game.emit({ type: 'badge', from: seat, to });
}

function voteText(outcome: VoteOutcome) {
  if (outcome.kind === 'chosen') return `${outcome.seat}号玩家获得最高票。`;
  if (outcome.kind === 'tie') return `${outcome.seats.map((seat) => `${seat}号`).join('、')}玩家平票。`;
  return '本轮无人出局。';
}
