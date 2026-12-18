import { randomBytes, randomUUID } from 'node:crypto';
import { getBoard, type JoinRoomResponse, type RoomInfo } from '@ww/shared';
import { bool, gameSettings, InputError, int, newGame, object, optional, string } from './validation';

export class RoomError extends Error {
  constructor(readonly statusCode: 404 | 409, message: string) { super(message); }
}

interface Claim {
  name: string;
  token: string;
}

export class Room {
  readonly id = randomUUID();
  readonly allowSpectators: boolean;
  private readonly settings;
  private readonly claims = new Map<number, Claim>();
  private status: RoomInfo['status'] = 'waiting';
  gameId: string | null = null;

  constructor(value: unknown) {
    const body = object(value, '房间配置');
    this.settings = gameSettings(body);
    this.allowSpectators = optional(body.allowSpectators, (x) => bool(x, '允许旁观')) ?? false;
    if (!this.settings.seats.some(({ brain }) => brain.kind === 'human')) throw new InputError('房间至少需要一个真人座位');
  }

  info(online: (seat: number, token: string) => boolean): RoomInfo {
    return {
      roomId: this.id, board: getBoard(this.settings.boardId), status: this.status,
      gameId: this.gameId, allowSpectators: this.allowSpectators,
      seats: this.settings.seats.map(({ seat, name, avatar, brain, modelLabel, modelColor }) => {
        const claim = this.claims.get(seat);
        return { seat, name: claim?.name ?? name, avatar, brainKind: brain.kind, modelLabel, modelColor,
          claimed: !!claim, online: !!claim && online(seat, claim.token) };
      }),
    };
  }

  matches(seat: number, token?: string): boolean {
    return token !== undefined && this.claims.get(seat)?.token === token;
  }

  join(value: unknown): JoinRoomResponse {
    this.assertWaiting('对局已开始，暂时不能入座');
    const body = object(value, '入座请求');
    const seat = this.humanSeat(body.seat);
    if (this.claims.has(seat)) throw new RoomError(409, '这个座位已有人入座');
    const name = string(body.name, '昵称', true).replace(/\p{Cc}/gu, '').trim();
    const length = Array.from(name).length;
    if (length < 1 || length > 12) throw new InputError('昵称必须为 1 到 12 个字');
    const token = randomBytes(16).toString('hex');
    this.claims.set(seat, { name, token });
    return { roomId: this.id, seat, token };
  }

  leave(value: unknown): void {
    const { token } = object(value, '离座请求');
    const entry = [...this.claims].find(([, claim]) => claim.token === token);
    if (!entry) throw new RoomError(404, '座位凭证无效，请重新入座');
    this.assertWaiting('对局中不能离座，只算掉线');
    this.claims.delete(entry[0]);
  }

  kick(value: unknown): void {
    this.assertWaiting('对局中不能踢出玩家');
    this.claims.delete(this.humanSeat(object(value, '踢人请求').seat));
  }

  configForStart(value: unknown) {
    this.assertWaiting('对局已开始');
    const body = value === undefined ? {} : object(value, '开局请求');
    return newGame({
      ...this.settings, seed: optional(body.seed, (x) => string(x, '随机种子', true)),
      seats: this.settings.seats.map((seat) => {
        if (seat.brain.kind !== 'human') return seat;
        const claim = this.claims.get(seat.seat);
        if (claim) return { ...seat, name: claim.name };
        return { ...seat, brain: { kind: 'scripted', level: 'basic' }, modelLabel: '脚本Bot', modelColor: undefined };
      }),
    });
  }

  started(gameId: string): void {
    this.status = 'playing';
    this.gameId = gameId;
  }

  finished(): void { this.status = 'waiting'; }

  private humanSeat(value: unknown): number {
    const seat = int(value, '座位号', 1);
    const entry = this.settings.seats[seat - 1];
    if (!entry) throw new RoomError(404, '找不到这个座位');
    if (entry.brain.kind !== 'human') throw new InputError('这个座位不是真人座位');
    return seat;
  }

  private assertWaiting(message: string): void {
    if (this.status !== 'waiting') throw new RoomError(409, message);
  }
}
