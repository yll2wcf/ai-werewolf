import { ROLES, type EventOf, type GameEvent, type GameEventType, type Highlight, type RoleId } from '@ww/shared';
import { claimsSeer, reportsWolf } from './claims';
import type { DirectorView } from './timeline';

type Clip = Omit<Highlight, 'id'>;
type Copy = NonNullable<Highlight['public']>;
const copy = (title: string, detail: string): Copy => ({ title, detail });
const seatLabel = (seat: number) => `${seat}号`;
const seatsText = (seats: readonly number[]) => seats.map(seatLabel).join('、');
const isExile = (vote: EventOf<'vote'>) => vote.context === 'exile' || vote.context === 'exile_pk';

export function detectHighlights(events: readonly GameEvent[]): Highlight[] {
  const clips: Clip[] = [];
  const roles = new Map<number, RoleId>();
  const aliveWolves = new Set<number>();
  const claimed = new Set<number>();
  let lastStand: Clip | undefined;
  let reachedLastStand = false;

  for (const [i, event] of events.entries()) {
    const { seq, day } = event;
    const previous = events[i - 1];
    const next = events[i + 1];
    const beforeNarration = previous?.day === day && previous.type === 'narrate' ? previous.seq : seq;

    function add(kind: Clip['kind'], startSeq: number, endSeq: number, seats: number[], score: Clip['score'],
      godCopy: Copy, publicCopy?: Copy) {
      clips.push({ kind, day, startSeq, endSeq, seats, score, ...godCopy, ...(publicCopy && { public: publicCopy }) });
    }

    function find<K extends GameEventType>(step: -1 | 1, type: K,
      matches?: (candidate: EventOf<K>) => boolean, crossPhase = false): EventOf<K> | undefined {
      for (let j = i + step; events[j]?.day === day; j += step) {
        const candidate = events[j];
        if (!crossPhase && candidate.type === 'phase' && type !== 'phase') break;
        if (candidate.type !== type) continue;
        const typed = candidate as EventOf<K>;
        if (!matches || matches(typed)) return typed;
      }
    }

    function decidingVote(seat: number) {
      const vote = find(-1, 'vote', isExile);
      return vote?.outcome.kind === 'chosen' && vote.outcome.seat === seat ? vote.seq : seq;
    }

    switch (event.type) {
      case 'deal':
        roles.set(event.seat, event.role);
        if (ROLES[event.role].camp === 'wolf') aliveWolves.add(event.seat);
        break;
      case 'speech': {
        const role = roles.get(event.seat);
        if (event.vis !== 'public' || !role || claimed.has(event.seat)) break;
        const isWolf = ROLES[role].camp === 'wolf';
        if ((!isWolf && role !== 'seer') || !claimsSeer(event.text)) break;
        claimed.add(event.seat);
        let j = i - 1;
        // 引擎在切换发言人后可能先发出同一座位的私密独白。
        while (events[j]?.type === 'thought' && events[j].day === day) j--;
        const turn = events[j];
        const start = turn?.type === 'turn' && turn.day === day && turn.seat === event.seat
          && turn.context === event.context ? turn.seq : seq;
        const player = seatLabel(event.seat);
        const check = reportsWolf(event.text);
        // 悬念视角不分真假预言家：类型和评分都只由公开信息决定。
        const publicCopy: Copy = { ...copy(`${player}起跳预言家`, `${player}在公开发言中自称预言家。`),
          kind: 'seer_claim', score: check ? 4 : 3 };
        if (isWolf) {
          add('fake_seer', start, seq, [event.seat], event.context.startsWith('sheriff_') ? 5 : 4,
            copy(`${player}狼人悍跳预言家`, `${player}狼人公开冒认预言家。`), publicCopy);
        } else {
          add('seer_claim', start, seq, [event.seat], check ? 4 : 3,
            copy(`${player}真预言家${check ? '报查杀' : '起跳'}`,
              `${player}亮明预言家身份${check ? '并报出查杀' : ''}。`), publicCopy);
        }
        break;
      }
      case 'witch_act': {
        const start = find(-1, 'night_step', (step) => step.step === 'witch' && step.status === 'begin')?.seq ?? seq;
        const end = find(1, 'night_step', (step) => step.step === 'witch' && step.status === 'end')?.seq ?? seq;
        const witch = seatLabel(event.seat);
        if (event.saved !== null) {
          const target = seatLabel(event.saved);
          add('witch_save', start, end, [event.seat, event.saved], 3,
            copy(`${witch}女巫救${target}`, `${witch}用解药救了${target}。`));
        }
        if (event.poisoned !== null) {
          const role = roles.get(event.poisoned);
          const isWolf = role !== undefined && ROLES[role].camp === 'wolf';
          const target = seatLabel(event.poisoned);
          add('witch_poison', start, end, [event.seat, event.poisoned], isWolf ? 5 : 4,
            copy(`${witch}女巫毒${target}`, `${witch}用毒药带走了${target}${role ? ROLES[role].name : ''}。`));
        }
        break;
      }
      case 'guard_protect': {
        const target = event.target;
        if (target === null || find(1, 'wolf_kill')?.target !== target) break;
        const resolve = find(1, 'night_resolve');
        const result = find(1, 'night_result', undefined, true);
        if (!resolve && !result) break;
        if (resolve?.deaths.some(({ seat }) => seat === target) || result?.deaths.includes(target)) break;
        const end = find(1, 'night_step', (step) => step.step === 'wolf' && step.status === 'end');
        const start = find(-1, 'night_step', (step) => step.step === 'guard' && step.status === 'begin');
        add('guard_block', start?.seq ?? seq, end?.seq ?? seq, [event.seat, target], 3,
          copy(`${seatLabel(event.seat)}守卫守中刀口`, `狼人袭击${seatLabel(target)}，${seatLabel(event.seat)}的守护命中刀口。`));
        break;
      }
      case 'night_result': {
        const end = next?.day === day && next.type === 'narrate' ? next.seq : seq;
        if (event.deaths.length === 0) {
          const wording = copy('平安夜', '昨夜无人出局。');
          add('peaceful_night', beforeNarration, end, [], 2, wording, wording);
        } else if (event.deaths.length >= 2) {
          const players = `${seatsText(event.deaths)}昨夜出局。`;
          const wording = copy('一夜双死', players.length <= 40 ? players : `昨夜共有${event.deaths.length}人出局。`);
          add('double_death', beforeNarration, end, event.deaths, 4, wording, wording);
        }
        break;
      }
      case 'night_resolve': {
        const result = find(1, 'night_result', undefined, true);
        if (!result) break;
        for (const { seat } of event.deaths) {
          const role = roles.get(seat);
          if (!role || ROLES[role].cls !== 'god') continue;
          const death = find(1, 'death', (candidate) => candidate.cause === 'night' && candidate.seat === seat, true);
          const name = ROLES[role].name;
          add('god_killed', result.seq, death?.seq ?? result.seq, [seat], role === 'seer' || role === 'witch' ? 4 : 3,
            copy(`${seatLabel(seat)}${name}夜间出局`, `${seatLabel(seat)}${name}在昨夜出局。`));
        }
        break;
      }
      case 'sheriff_result': {
        if (event.sheriff === null) {
          const wording = copy('警徽流失', '本局未能选出警长。');
          add('badge_lost', beforeNarration, seq, [], 3, wording, wording);
          break;
        }
        const seat = event.sheriff;
        const vote = find(-1, 'vote', (candidate) => (candidate.context === 'sheriff' || candidate.context === 'sheriff_pk')
          && candidate.outcome.kind === 'chosen' && candidate.outcome.seat === seat);
        const role = roles.get(seat);
        const isWolf = role !== undefined && ROLES[role].camp === 'wolf';
        const wording = copy(`${seatLabel(seat)}当选警长`, `${seatLabel(seat)}获得警徽。`);
        add('sheriff_elected', vote?.seq ?? seq, seq, [seat], isWolf ? 4 : 2,
          isWolf ? copy(`${seatLabel(seat)}狼人当选警长`, `${seatLabel(seat)}狼人获得警徽。`) : wording,
          { ...wording, score: 2 });
        break;
      }
      case 'badge': {
        if (event.to !== null) break;
        const wording = copy(`${seatLabel(event.from)}撕毁警徽`, `${seatLabel(event.from)}出局后选择撕毁警徽。`);
        add('badge_lost', beforeNarration, seq, [event.from], 3, wording, wording);
        break;
      }
      case 'vote': {
        if (!isExile(event)) break;
        if (event.context === 'exile' && event.outcome.kind === 'tie') {
          const seats = event.outcome.seats;
          const title = `${seatsText(seats)}平票`;
          const detail = `${title}，并列最高票。`;
          const wording = copy(title.length <= 16 ? title : `${seats.length}人平票`,
            detail.length <= 40 ? detail : `${seats.length}名玩家并列最高票。`);
          add('tie_vote', seq, tieEnd(events, i), seats, 3, wording, wording);
        }
        if (event.outcome.kind !== 'chosen') break;
        const seat = event.outcome.seat;
        const [first, second] = [...event.tally].sort((a, b) => b.votes - a.votes);
        if (!first || !second || first.target !== seat || first.votes - second.votes > 1) break;
        const death = find(1, 'death', (candidate) => candidate.seat === seat && candidate.cause === 'exile');
        const reveal = find(1, 'idiot_reveal', (candidate) => candidate.seat === seat);
        const wording = copy('一票之差', `${seatLabel(seat)}以${first.votes - second.votes}票优势获得最高票。`);
        add('close_vote', seq, death?.seq ?? reveal?.seq ?? seq, [seat, second.target], 4, wording, wording);
        break;
      }
      case 'death': {
        if (event.cause === 'exile') {
          const role = roles.get(event.seat);
          if (role) {
            const meta = ROLES[role];
            const player = seatLabel(event.seat);
            const wolf = meta.camp === 'wolf';
            const wording: Copy = { ...copy(`${player}被放逐`, `${player}得票最高，被投票放逐。`), kind: 'exile', score: 3 };
            add(wolf ? 'exile_wolf' : 'exile_good', decidingVote(event.seat), lastWordsEnd(events, i, event),
              [event.seat], meta.cls === 'villager' ? 3 : 4,
              copy(`${player}${meta.name}被放逐`, `${player}${meta.name}被投票放逐。`), wording);
          }
        }
        if (aliveWolves.delete(event.seat)) {
          if (aliveWolves.size === 0) lastStand = undefined;
          if (!reachedLastStand && aliveWolves.size === 1) {
            reachedLastStand = true;
            const [survivor] = aliveWolves;
            lastStand = { kind: 'last_stand', day, startSeq: seq, endSeq: seq, seats: [survivor], score: 3,
              ...copy('仅剩最后一狼', `${seatLabel(event.seat)}出局，狼队只剩${seatLabel(survivor)}。`) };
          }
        }
        break;
      }
      case 'hunter_shot': {
        if (event.vis !== 'public' || event.target === null) break;
        const start = find(-1, 'role_reveal', (candidate) => candidate.seat === event.seat && candidate.role === 'hunter');
        const end = find(1, 'death', (candidate) => candidate.seat === event.target && candidate.cause === 'shot');
        const wording = copy(`${seatLabel(event.seat)}猎人开枪带走${seatLabel(event.target)}`,
          `${seatLabel(event.seat)}亮明猎人身份，开枪带走${seatLabel(event.target)}。`);
        add('hunter_shot', start?.seq ?? seq, end?.seq ?? seq, [event.seat, event.target], 5, wording, wording);
        break;
      }
      case 'self_explode': {
        const turn = find(-1, 'turn');
        const death = find(1, 'death', (candidate) => candidate.seat === event.seat && candidate.cause === 'explode');
        const wording = copy(`${seatLabel(event.seat)}狼人自爆`, `${seatLabel(event.seat)}在自己的发言轮次自爆。`);
        add('self_explode', turn?.seat === event.seat ? turn.seq : seq, death?.seq ?? seq, [event.seat], 5, wording, wording);
        break;
      }
      case 'idiot_reveal': {
        const wording = copy(`${seatLabel(event.seat)}白痴翻牌`, `${seatLabel(event.seat)}翻牌免于放逐，失去投票权。`);
        add('idiot_reveal', decidingVote(event.seat), seq, [event.seat], 4, wording, wording);
        break;
      }
      case 'phase':
        // 继续发言或进入下一轮才确认残局成立。同一批出局可能直接结束对局。
        if (event.phase === 'over') lastStand = undefined;
        else if (lastStand && (event.phase === 'night' || event.phase === 'discussion' || event.phase === 'vote')) {
          clips.push(lastStand);
          lastStand = undefined;
        }
        break;
      case 'game_over': {
        lastStand = undefined;
        const start = find(-1, 'phase', (candidate) => candidate.phase === 'over');
        const title = { wolf: '狼人胜利', good: '好人胜利', draw: '平局' }[event.winner];
        const wording = copy(title, [...(event.reason.trim() || title)].slice(0, 40).join(''));
        add('game_over', start?.seq ?? seq, seq, [], 3, wording, wording);
        break;
      }
    }
  }

  if (lastStand) clips.push(lastStand);
  return clips.sort((a, b) => a.startSeq - b.startSeq).map((clip, i) => ({ id: `h${i + 1}`, ...clip }));
}

function tieEnd(events: readonly GameEvent[], index: number): number {
  const vote = events[index];
  let end = vote.seq;
  for (let i = index + 1; events[i]?.day === vote.day; i++) {
    const event = events[i];
    if (event.type === 'narrate' && (event.key === 'vote_result' || event.key === 'vote_pk')
      || event.type === 'speech_order' && event.context === 'exile_pk') end = event.seq;
    else break;
  }
  return end;
}

function lastWordsEnd(events: readonly GameEvent[], index: number, death: EventOf<'death'>): number {
  for (let i = index + 1; events[i]?.day === death.day; i++) {
    const event = events[i];
    if (event.type === 'speech' && event.context === 'last_words' && event.seat === death.seat) return event.seq;
    if (event.type === 'narrate' && event.key === 'last_words') continue;
    if (event.type === 'turn' && event.context === 'last_words' && event.seat === death.seat) continue;
    if (event.type === 'thought' && event.seat === death.seat) continue;
    break;
  }
  return death.seq;
}

export function highlightsFor(highlights: readonly Highlight[], view: DirectorView): Highlight[] {
  if (view === 'god') return [...highlights];
  return highlights.flatMap(({ public: wording, ...highlight }) => wording ? [{ ...highlight, ...wording }] : []);
}
