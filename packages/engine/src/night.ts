import { roleCamp, type EventOf, type NightStep, type RoleId } from '@ww/shared';
import { speechText } from './responses';
import type { Game } from './state';

type NightDeaths = EventOf<'night_resolve'>['deaths'];
type WolfVotes = EventOf<'wolf_kill'>['votes'];

export class Night {
  private lastProtected: number | null = null;
  private antidote = true;
  private poison = true;

  constructor(private readonly game: Game) {}

  /** 胜负判定要用：毒药还在时，好人人数落后也有翻盘机会。 */
  get poisonLeft() {
    return this.poison;
  }

  async play(): Promise<NightDeaths> {
    const game = this.game;
    await game.emit({ type: 'phase', phase: 'night' });
    await game.narrate('night_start');

    const guarded = await this.step('guard', 'guard', () => this.guard()) ?? null;
    const wolfTarget = await this.step('wolf', 'werewolf', () => this.wolves()) ?? null;
    const medicine = await this.step('witch', 'witch', () => this.witch(wolfTarget));
    const { saved, poisoned } = medicine ?? { saved: null, poisoned: null };
    await this.step('seer', 'seer', () => this.seer());

    const deaths: NightDeaths = [];
    const protectedVictim = wolfTarget !== null && wolfTarget === guarded;
    const savedVictim = wolfTarget !== null && wolfTarget === saved;
    if (wolfTarget !== null && wolfTarget !== poisoned) {
      if (!protectedVictim && !savedVictim) deaths.push({ seat: wolfTarget, cause: 'wolf' });
      if (protectedVictim && savedVictim && game.rules.guardSaveConflict) {
        deaths.push({ seat: wolfTarget, cause: 'guard_save_conflict' });
      }
    }
    // 同一人中刀又中毒时，毒仍然封住猎枪。
    if (poisoned !== null) deaths.push({ seat: poisoned, cause: 'poison' });
    deaths.sort((a, b) => a.seat - b.seat);
    await game.emit({ type: 'night_resolve', wolfTarget, guarded, saved, poisoned, deaths }, 'god');
    return deaths;
  }

  private async step<T>(step: NightStep, role: RoleId, act: () => Promise<T>): Promise<T | undefined> {
    const game = this.game;
    if (!game.config.board.roles.includes(role)) return;
    await game.emit({ type: 'night_step', step, status: 'begin' });
    await game.narrate(`${step}_open`);
    const result = await act();
    await game.narrate(`${step}_close`);
    await game.emit({ type: 'night_step', step, status: 'end' });
    return result;
  }

  private async guard() {
    const game = this.game;
    const seat = game.alive.find((candidate) => game.role(candidate) === 'guard');
    if (seat === undefined) return null;
    const { target } = await game.ask({
      kind: 'guard_protect', seat, lastProtected: this.lastProtected,
      candidates: game.alive.filter((candidate) => candidate !== this.lastProtected),
    });
    this.lastProtected = target ?? null;
    await game.emit({ type: 'guard_protect', seat, target: this.lastProtected }, { seats: [seat] });
    return this.lastProtected;
  }

  private async wolves() {
    const game = this.game;
    const candidates = game.alive;
    const wolves = candidates.filter((seat) => game.role(seat) === 'werewolf');
    if (wolves.length === 0) return null;
    const pack = wolves.map((seat) => ({ seat, teammates: wolves.filter((wolf) => wolf !== seat), candidates }));
    const chatRounds = wolves.length >= 2 && Number.isSafeInteger(game.rules.wolfChatRounds)
      ? game.rules.wolfChatRounds : 0;
    for (let round = 1; round <= chatRounds; round++) {
      for (const wolf of pack) {
        const { speech } = await game.ask({ kind: 'wolf_chat', round, ...wolf });
        await game.emit({ type: 'wolf_chat', seat: wolf.seat, round, text: speechText(speech) }, 'wolves');
      }
    }
    const responses = await game.askAll(pack.map((wolf) => ({ kind: 'wolf_kill', ...wolf })));
    const votes = wolves.map((seat, i) => ({ seat, target: responses[i].target ?? null }));
    const target = chooseWolfTarget(votes);
    await game.emit({ type: 'wolf_kill', votes, target }, 'wolves');
    return target;
  }

  private async witch(target: number | null) {
    const game = this.game;
    const seat = game.alive.find((candidate) => game.role(candidate) === 'witch');
    if (seat === undefined) return;
    const victim = this.antidote ? target : null;
    if (this.antidote) await game.emit({ type: 'witch_info', seat, victim }, { seats: [seat] });
    const rule = game.rules.witchSelfSave;
    const selfSave = rule === 'always' || (rule === 'first_night' && game.day === 1);
    const { save, poison } = await game.ask({
      kind: 'witch_act', seat, victim,
      canSave: victim !== null && (victim !== seat || selfSave),
      canPoison: this.poison,
      poisonCandidates: game.alive.filter((candidate) => candidate !== seat),
    });
    const saved = save ? victim : null;
    const poisoned = saved === null ? poison ?? null : null;
    if (saved !== null) this.antidote = false;
    if (poisoned !== null) this.poison = false;
    await game.emit({ type: 'witch_act', seat, saved, poisoned }, { seats: [seat] });
    return { saved, poisoned };
  }

  private async seer() {
    const game = this.game;
    const alive = game.alive;
    const seat = alive.find((candidate) => game.role(candidate) === 'seer');
    if (seat === undefined || alive.length < 2) return;
    const { target } = await game.ask({
      kind: 'seer_check', seat, candidates: alive.filter((candidate) => candidate !== seat),
    });
    if (target == null) return;
    const role = game.role(target);
    if (role === null) return;
    await game.emit({ type: 'seer_check', seat, target, result: roleCamp(role) }, { seats: [seat] });
  }
}

function chooseWolfTarget(votes: WolfVotes): number | null {
  const counts = new Map<number, number>();
  for (const { target } of votes) {
    if (target !== null) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const highest = Math.max(0, ...counts.values());
  return votes.find(({ target }) => target !== null && counts.get(target) === highest)?.target ?? null;
}
