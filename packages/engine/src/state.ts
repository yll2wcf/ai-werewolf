import {
  GameAbortedError, NARRATION, aliveSeats, applyEvent, createTableState,
  type DecisionRequest, type DecisionResponse, type EngineConfig, type EnginePorts,
  type GameEvent, type GameEventBody, type NarrationKey, type RoleId, type Visibility,
} from '@ww/shared';
import { normalizeResponse, truncate } from './responses';
import { createRng, shuffled } from './rng';

type RequestBody<T = DecisionRequest> = T extends DecisionRequest ? Omit<T, 'day' | 'id'> : never;

export class Game {
  readonly table = createTableState();
  readonly rng;
  private requestCount = 0;
  day = 0;

  constructor(readonly config: EngineConfig, private readonly ports: EnginePorts) {
    this.rng = createRng(config.seed);
  }

  get rules() {
    return this.config.rules;
  }

  get alive() {
    return aliveSeats(this.table);
  }

  get voters() {
    return this.table.seats.filter((seat) => seat.alive && seat.canVote).map((seat) => seat.seat);
  }

  role(seat: number) {
    return this.table.seats[seat - 1].role;
  }

  async start() {
    this.checkAbort();
    const { board, roleAssignment } = this.config;
    const roles = isPermutation(board.roles, roleAssignment)
      ? [...roleAssignment]
      : shuffled(board.roles, this.rng);
    const wolves = roles.flatMap((role, index) => role === 'werewolf' ? [index + 1] : []);

    await this.emit({
      type: 'game_start', boardId: board.id, playerCount: board.playerCount,
      roles: [...board.roles], rules: { ...this.rules },
    });
    for (const [index, role] of roles.entries()) {
      const seat = index + 1;
      const teammates = role === 'werewolf' ? wolves.filter((wolf) => wolf !== seat) : [];
      await this.emit({ type: 'deal', seat, role, teammates }, { seats: [seat] });
    }
    await this.emit({ type: 'phase', phase: 'setup' });
    await this.narrate('game_start');
  }

  async emit(body: GameEventBody, vis: Visibility = 'public') {
    const event: GameEvent = { ...body, vis, day: this.day, seq: this.table.seq + 1 };
    applyEvent(this.table, event);
    try {
      await this.ports.emit(event);
    } finally {
      this.checkAbort();
    }
  }

  narrate(key: NarrationKey, text = NARRATION[key]) {
    return this.emit({ type: 'narrate', key, text });
  }

  clearTurn() {
    return this.emit({ type: 'turn', seat: null, context: null });
  }

  async ask(body: RequestBody): Promise<DecisionResponse> {
    const [response] = await this.askAll([body]);
    return response;
  }

  async askAll(bodies: RequestBody[]): Promise<DecisionResponse[]> {
    this.checkAbort();
    const requests = bodies.map((body) => ({
      ...body, day: this.day,
      id: `d${this.day}-${body.kind}-s${body.seat}-${++this.requestCount}`,
    }));
    const pending = Promise.all(requests.map(async (req): Promise<unknown> => {
      this.checkAbort();
      try {
        return await this.ports.decide(structuredClone(req));
      } catch {
        return undefined;
      }
    }));
    const raw = await untilAborted(pending, this.ports.signal);
    this.checkAbort();

    // 按发起顺序分配随机数，决策返回快慢不会改变代打结果。
    const responses = requests.map((req, i) => normalizeResponse(req, raw[i], this.rng));
    const thoughtOrder = requests.map((req, index) => ({ req, index }))
      .sort((a, b) => a.req.seat - b.req.seat);
    for (const { req, index } of thoughtOrder) {
      const text = responses[index].thought?.trim();
      if (text) {
        await this.emit({ type: 'thought', seat: req.seat, about: req.kind, text: truncate(text, 300) }, 'god');
      }
    }
    return responses;
  }

  private checkAbort() {
    if (this.ports.signal?.aborted) throw new GameAbortedError();
  }
}

function isPermutation(roles: RoleId[], assignment?: RoleId[]): assignment is RoleId[] {
  if (!Array.isArray(assignment) || assignment.length !== roles.length) return false;
  const sorted = [...roles].sort();
  return [...assignment].sort().every((role, index) => role === sorted[index]);
}

async function untilAborted<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  let abort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(new GameAbortedError());
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
