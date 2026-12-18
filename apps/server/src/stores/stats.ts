import { roleCamp, type GameConfig, type GameResult, type ModelStat, type StatsResponse } from '@ww/shared';
import { readJson, writeJson } from './json';

export class StatsStore {
  constructor(private readonly path: string) {}

  async read(): Promise<StatsResponse> {
    return await readJson<StatsResponse>(this.path) ?? { totalGames: 0, models: [] };
  }

  async add(config: GameConfig, result: GameResult, fallbacks: ReadonlyMap<number, number>): Promise<void> {
    const previous = await this.read();
    const models = new Map(previous.models.map((stat) => [stat.label, stat]));
    const roleBySeat = new Map(result.roles.map(({ seat, role }) => [seat, role]));
    const survivors = new Set(result.survivors);
    for (const { seat, modelLabel: label } of config.seats) {
      const role = roleBySeat.get(seat);
      if (!role) continue;
      const stat: ModelStat = models.get(label) ?? {
        label, games: 0, wins: 0, wolfGames: 0, wolfWins: 0, goodGames: 0, goodWins: 0, survived: 0, fallbacks: 0,
      };
      const camp = roleCamp(role);
      const won = result.winner === camp;
      stat.games++;
      if (won) stat.wins++;
      if (camp === 'wolf') {
        stat.wolfGames++;
        if (won) stat.wolfWins++;
      } else {
        stat.goodGames++;
        if (won) stat.goodWins++;
      }
      if (survivors.has(seat)) stat.survived++;
      stat.fallbacks += fallbacks.get(seat) ?? 0;
      models.set(label, stat);
    }
    await writeJson(this.path, {
      totalGames: previous.totalGames + 1,
      models: [...models.values()],
    } satisfies StatsResponse);
  }
}
