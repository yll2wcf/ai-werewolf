import { ROLES, type GameResult } from '@ww/shared';
import type { Game } from './state';

type Outcome = Pick<GameResult, 'winner' | 'reason'>;
type EngineResult = GameResult & { sheriff: number | null };

export const DAY_LIMIT: Outcome = { winner: 'draw', reason: '达到对局天数上限。' };

/** witchHasPoison：女巫的毒药是否还没用掉（药剂状态由夜晚流程持有）。 */
export function victory(game: Game, witchHasPoison = false): Outcome | undefined {
  const aliveRoles = game.table.seats.flatMap(({ alive, role }) => alive && role !== null ? [role] : []);
  const hasWolf = aliveRoles.some((role) => ROLES[role].camp === 'wolf');
  if (!hasWolf) return { winner: 'good', reason: '狼人全部出局。' };
  if (game.rules.winRule === 'slaughter_all') {
    const wolves = aliveRoles.filter((role) => ROLES[role].camp === 'wolf').length;
    const good = aliveRoles.length - wolves;
    if (good === 0) return { winner: 'wolf', reason: '好人全部出局。' };
    // 狼人数不少于好人数时，白天投票已无法放逐狼人，直接判狼胜。
    // 例外：好人还握着能带走狼人的技能（女巫的毒药、猎人的枪）时仍可能翻盘，继续打。
    const canStrikeBack = aliveRoles.includes('hunter') || (witchHasPoison && aliveRoles.includes('witch'));
    if (wolves >= good && !canStrikeBack) return { winner: 'wolf', reason: '狼人数不少于好人数。' };
    return;
  }

  const original = game.config.board.roles;
  for (const [category, reason] of [
    ['god', '神职全部出局。'],
    ['villager', '平民全部出局。'],
  ] as const) {
    if (original.some((role) => ROLES[role].cls === category)
      && !aliveRoles.some((role) => ROLES[role].cls === category)) {
      return { winner: 'wolf', reason };
    }
  }
}

export async function finish(game: Game, outcome: Outcome): Promise<EngineResult> {
  const roles = game.table.seats.flatMap(({ seat, role }) => role === null ? [] : [{ seat, role }]);
  const title = { good: '好人获胜', wolf: '狼人获胜', draw: '本局平局' }[outcome.winner];
  await game.emit({ type: 'phase', phase: 'over' });
  await game.narrate('game_over', `${title}。${outcome.reason}`);
  await game.emit({ type: 'game_over', ...outcome, roles });
  return {
    gameId: game.config.gameId, ...outcome, days: game.day, roles,
    survivors: game.alive, eventCount: game.table.seq, sheriff: game.table.sheriff,
  };
}
