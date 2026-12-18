import type { Ballot, VoteContext, VoteOutcome } from '@ww/shared';
import type { Game } from './state';

export async function vote(
  game: Game, context: VoteContext, voters: number[], candidates: number[],
): Promise<VoteOutcome> {
  const responses = await game.askAll(voters.map((seat) => ({
    kind: 'vote', seat, context, candidates: candidates.filter((candidate) => candidate !== seat),
  })));
  const exile = context === 'exile' || context === 'exile_pk';
  const ballots: Ballot[] = voters.map((seat, i) => ({
    seat,
    target: responses[i].target ?? null,
    weight: exile && game.table.sheriff === seat ? 1.5 : 1,
  }));

  const count = new Map<number, number>();
  for (const { target, weight } of ballots) {
    if (target !== null) count.set(target, (count.get(target) ?? 0) + weight);
  }
  const tally = [...count].map(([target, votes]) => ({ target, votes }))
    .sort((a, b) => b.votes - a.votes || a.target - b.target);
  const leaders = tally.filter(({ votes }) => votes === tally[0]?.votes).map(({ target }) => target);

  let outcome: VoteOutcome = { kind: 'none' };
  if (leaders.length === 1) outcome = { kind: 'chosen', seat: leaders[0] };
  if (leaders.length > 1 && (context === 'exile' || context === 'sheriff')) {
    outcome = { kind: 'tie', seats: leaders };
  }
  await game.emit({ type: 'vote', context, ballots, tally, outcome });
  return outcome;
}
