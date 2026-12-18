import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BOARDS, type EventOf, type ReplayFile, type ReplaySummary } from '@ww/shared';
import { readJson, writeJson } from './json';

export class ReplayStore {
  constructor(private readonly dir: string) {}

  save(replay: ReplayFile): Promise<void> {
    return writeJson(join(this.dir, replay.config.gameId + '.json'), replay);
  }

  read(gameId: string): Promise<ReplayFile | undefined> {
    if (!/^[\w-]+$/u.test(gameId)) return Promise.resolve(undefined);
    return readJson<ReplayFile>(join(this.dir, gameId + '.json'));
  }

  async list(): Promise<ReplaySummary[]> {
    const files = await readdir(this.dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const replays = await Promise.all(files.filter((file) => file.endsWith('.json')).map((file) => this.read(file.slice(0, -5))));
    return replays.flatMap((replay) => replay ? [summarize(replay)] : [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

function summarize({ config, result, events }: ReplayFile): ReplaySummary {
  const roles = new Map(events.filter((event): event is EventOf<'deal'> => event.type === 'deal')
    .map((event) => [event.seat, event.role]));
  return {
    gameId: config.gameId,
    createdAt: config.createdAt,
    boardId: config.boardId,
    boardName: BOARDS.find((board) => board.id === config.boardId)?.name ?? config.boardId,
    winner: result?.winner ?? null,
    days: result?.days ?? events.at(-1)?.day ?? 0,
    seats: config.seats.map(({ seat, name, modelLabel }) => ({ seat, name, modelLabel, role: roles.get(seat) ?? null })),
  };
}
