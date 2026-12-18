import type { RunGame } from '@ww/shared';
import { dawn, discussion, exileVote } from './day';
import { Night } from './night';
import { SheriffElection } from './sheriff';
import { Game } from './state';
import { DAY_LIMIT, finish, victory } from './victory';

export const runGame: RunGame = async (config, ports) => {
  const game = new Game(config, ports);
  const night = new Night(game);
  const election = new SheriffElection(game);
  await game.start();

  const maxDays = Number.isSafeInteger(game.rules.maxDays) ? game.rules.maxDays : 0;
  for (let day = 1; day <= maxDays; day++) {
    game.day = day;
    const deaths = await night.play();
    const interrupted = await election.playIfDue();
    await dawn(game, deaths, interrupted);
    const dawnWinner = victory(game, night.poisonLeft);
    if (dawnWinner) return finish(game, dawnWinner);

    if (!interrupted) {
      const exploded = await discussion(game, deaths[0]?.seat);
      if (!exploded) await exileVote(game);
      const dayWinner = victory(game, night.poisonLeft);
      if (dayWinner) return finish(game, dayWinner);
    }
  }
  return finish(game, DAY_LIMIT);
};
