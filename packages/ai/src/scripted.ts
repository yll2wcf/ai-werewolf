import {
  randomLegalResponse, type AgentContext, type CreateAgentOptions, type DecisionRequest,
  type DecisionResponse, type EventOf, type GameEvent, type SpeechContext,
} from '@ww/shared';
import { cleanSpeech, speechLimit } from './parse';
import { visibleEvents } from './prompt/history';
import { seededRandom } from './random';

const ROOT_LINES: Record<SpeechContext, string[]> = {
  sheriff_campaign: ['我上警是想先把站边听清楚，后面跳预言家的把验人理由说透。', '这一轮先听查验。为什么验他，这句话比抢着拿警徽重要。'],
  sheriff_pk: ['警徽这一票我看谁的查验和前面发言对得上。', '平票了，警下听哪边能把昨晚为什么验、今晚验谁说清楚。'],
  discussion: ['我想听后面的人讲一个具体的怀疑对象，别只跟着前面归票。', '这轮先把昨晚为什么站边说清楚，我会听完理由再落票。'],
  exile_pk: ['给我把刚才那张票讲清楚，前后两轮换票的人尤其要说理由。', '我先看首轮谁带票，再听对面怎么解释站边。'],
  last_words: ['下一轮回头看看带票的人，尤其是改票却没解释的。', '这张票留着盘，盯紧先定人、后找理由的那几个。'],
};

function isClaim(event: EventOf<'speech'>): boolean {
  return /(?:^|[，。！？；、\s])(?:我(?:是|才是|跳(?:个)?|起跳(?:当)?)预言家|预言家是我)(?=$|[，。！？；、\s])/u.test(event.text);
}

function publicInformation(events: GameEvent[]) {
  const speeches = events.filter((event) => event.type === 'speech');
  const claimants = [...new Set(speeches.filter(isClaim).map((event) => event.seat))];
  const results = speeches.flatMap((event) => [...event.text.matchAll(/查验\s*(\d+)\s*号\s*是\s*(狼人|好人)/gu)]
    .map((match) => ({ by: event.seat, target: Number(match[1]), wolf: match[2] === '狼人' })));
  const vote = events.findLast((event): event is EventOf<'vote'> =>
    event.type === 'vote' && (event.context === 'exile' || event.context === 'exile_pk'));
  return { speeches, claimants, results, vote };
}

type Bot = (req: DecisionRequest, ctx: AgentContext) => DecisionResponse;

export function createScripted(opts: CreateAgentOptions, level: 'random' | 'basic'): Bot {
  const rand = seededRandom(`${opts.seed}:${opts.seat.seat}`);
  function pick<T>(values: readonly T[]): T | undefined {
    return values.length ? values[Math.floor(rand() * values.length)] : undefined;
  }

  function spoken(req: DecisionRequest, body: string): string {
    const limit = speechLimit(req, opts.speechMaxChars);
    const persona = opts.persona;
    const prefix = persona?.catchphrase && rand() < 0.2 ? persona.catchphrase
      : persona?.style.match(/冲动|泼辣|爽利/u) ? '我直说啊，'
      : persona?.style.match(/温和|温柔|真诚/u) ? '我想了想，'
      : persona?.style.match(/严谨|冷静|稳重/u) ? '我先说判断，'
      : '';
    return cleanSpeech(prefix && prefix.length + body.length <= limit ? prefix + body : body, limit);
  }

  function randomResponse(req: DecisionRequest): DecisionResponse {
    const response = randomLegalResponse(req, rand);
    if (req.kind === 'speech') response.speech = spoken(req, pick(ROOT_LINES[req.context]) ?? '我先听。');
    if (req.kind === 'wolf_chat') {
      const target = response.target;
      response.speech = spoken(req, target == null
        ? (pick(['先空一刀，别把口径说乱。', '我没有更稳的刀口，先听你们怎么盘。']) ?? '先听你们的。')
        : (pick([`我提议刀${target}号，白天照各自的口径走。`, `${target}号可以下刀，大家先统一目标。`, `今晚看${target}号，明天别一起冲票。`]) ?? `刀${target}号。`));
    }
    return response;
  }

  function basic(req: DecisionRequest, ctx: AgentContext): DecisionResponse {
    const { seat } = req;
    const events = visibleEvents(ctx, seat);
    const { speeches, claimants, results, vote } = publicInformation(events);
    const checks = events.flatMap((e) => e.type === 'seer_check' && e.seat === seat ? [e] : []);
    const wolves = new Set([seat, ...ctx.teammates]);
    const enemySeats = (candidates: number[]) => candidates.filter((s) => !wolves.has(s));
    const ownGold = checks.filter((e) => e.result === 'good').map((e) => e.target);
    const knownWolves = checks.filter((e) => e.result === 'wolf').map((e) => e.target);
    const credible = results.filter((r) => !knownWolves.includes(r.by) && !(r.target === seat && r.wolf));
    const gold = new Set([...ownGold, ...credible.filter((r) => !r.wolf).map((r) => r.target)]);
    const accusation = (candidates: number[]) =>
      credible.findLast((r) => r.wolf && candidates.includes(r.target) && !gold.has(r.target));
    const publicWolves = events.flatMap((e) => e.type === 'role_reveal' && e.role === 'werewolf' ? [e.seat] : []);
    const liveOthers = ctx.state.seats.filter((s) => s.alive && s.seat !== seat).map((s) => s.seat);
    const wolfTarget = (candidates: number[]) => {
      const nonWolves = enemySeats(candidates);
      const priority = claimants.find((s) => nonWolves.includes(s));
      if (priority !== undefined) return priority;
      const teammatePlan = events.findLast((e): e is EventOf<'wolf_chat'> => e.type === 'wolf_chat' && e.day === req.day);
      const agreed = teammatePlan?.text.match(/刀(?:口(?:是|选)?)?\s*(\d+)\s*号/u);
      const target = Number(agreed?.[1]);
      return nonWolves.includes(target) ? target : pick(nonWolves) ?? null;
    };

    switch (req.kind) {
      case 'seer_check': {
        const untested = req.candidates.filter((s) => !checks.some((e) => e.target === s));
        return { target: pick(untested.length ? untested : req.candidates) ?? null };
      }
      case 'wolf_kill':
        return { target: wolfTarget(req.candidates) };
      case 'wolf_chat': {
        const target = wolfTarget(req.candidates);
        const plan = target === null ? '没有合适的刀口，先空刀。' : `今晚我提议刀${target}号。`;
        const follow = claimants.some((s) => s === target) ? '他跳了预言家，能断一晚查验。'
          : '明天分别说理由，别把票全扎在一个人身上。';
        return { target, speech: spoken(req, plan + follow) };
      }
      case 'witch_act': {
        const selfSave = req.victim !== seat || opts.rules.witchSelfSave === 'always' ||
          (req.day === 1 && opts.rules.witchSelfSave === 'first_night');
        const save = req.day === 1 && req.canSave && req.victim !== null && selfSave;
        return { save, poison: !save && req.canPoison ? accusation(req.poisonCandidates)?.target ?? null : null };
      }
      case 'guard_protect': {
        const candidates = req.candidates.filter((s) => s !== req.lastProtected);
        const seer = claimants.find((s) => candidates.includes(s));
        return { target: seer ?? (req.day === 1 ? null : pick(candidates) ?? null) };
      }
      case 'hunter_shoot': {
        const candidates = req.candidates.filter((s) => s !== seat && !gold.has(s));
        return { target: accusation(candidates)?.target ?? pick(candidates) ?? null };
      }
      case 'vote': {
        const sheriff = req.context === 'sheriff' || req.context === 'sheriff_pk';
        if (ctx.role === 'werewolf') {
          const candidates = enemySeats(req.candidates);
          const lastStance = speeches.findLast((e) => e.seat === seat)?.text.match(/(?:投|查验)\s*(\d+)\s*号/u);
          const prior = Number(lastStance?.[1]);
          return { target: candidates.includes(prior) ? prior : accusation(candidates)?.target ?? pick(candidates) ?? null };
        }
        const possible = req.candidates.filter((s) => !knownWolves.includes(s) && !publicWolves.includes(s) && accusation([s]) === undefined);
        return { target: sheriff
          ? claimants.find((s) => possible.includes(s)) ?? pick(possible) ?? null
          : [...knownWolves, ...publicWolves].find((s) => req.candidates.includes(s))
            ?? accusation(req.candidates)?.target ?? pick(req.candidates.filter((s) => !gold.has(s))) ?? null };
      }
      case 'badge_pass': {
        const candidates = ctx.role === 'werewolf' ? req.candidates
          : req.candidates.filter((s) => !knownWolves.includes(s) && !publicWolves.includes(s) && accusation([s]) === undefined);
        const preferred = ctx.role === 'werewolf' ? ctx.teammates : [...ownGold, ...gold];
        return { target: preferred.find((s) => candidates.includes(s)) ?? pick(candidates) ?? null };
      }
      case 'sheriff_run':
        return { run: ctx.role === 'seer' || rand() < (ctx.role === 'werewolf' ? 0.25 : 0.15) };
      case 'sheriff_withdraw':
        return { withdraw: ctx.role !== 'seer' && !claimants.includes(seat) && req.candidates.some((s) => s !== seat) };
      case 'speech': {
        let line: string | undefined;
        if (ctx.role === 'seer' && checks.length) {
          const list = checks.map((check) => `第${check.day}夜查验${check.target}号是${check.result === 'wolf' ? '狼人' : '好人'}`);
          const out = knownWolves.find((s) => liveOthers.includes(s));
          line = `我是预言家，${list.join('，')}。${out === undefined ? '' : `今天我投${out}号。`}`;
        } else if (ctx.role === 'werewolf') {
          const previous = results.find((r) => r.by === seat && r.wolf);
          const target = previous?.target ?? pick(enemySeats(liveOthers));
          const otherClaim = claimants.some((s) => s !== seat && wolves.has(s));
          if (target !== undefined && (previous || (!otherClaim && req.day === 1 &&
            (req.context === 'sheriff_campaign' || req.context === 'discussion') && rand() < 0.15))) {
            line = `我是预言家，首夜查验${target}号是狼人。今天先听${target}号怎么聊，再决定怎么归票。`;
          }
        }
        const suspects = ctx.role === 'werewolf' ? enemySeats(liveOthers) : liveOthers;
        const claim = accusation(suspects);
        if (!line && claim) line = `${claim.by}号给${claim.target}号发了查杀。我先站${claim.by}号这边，放逐票倾向${claim.target}号。`;
        const crucial = vote?.ballots.findLast((ballot) => ballot.target !== null && suspects.includes(ballot.seat));
        if (!line && crucial?.target != null) {
          line = `上一轮${crucial.seat}号投了${crucial.target}号，我想听${crucial.seat}号说说这票的理由。`;
        }
        return { speech: spoken(req, line ?? pick(ROOT_LINES[req.context]) ?? '我先听。'), explode: false };
      }
      case 'speech_order':
        return { direction: pick(['asc', 'desc'] as const) };
    }
  }

  return level === 'basic' ? basic : randomResponse;
}
