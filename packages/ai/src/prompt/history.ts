import {
  canSee, ROLES, type AgentContext, type EventOf, type GameEvent, type Phase, type PublicDeathCause,
  type SpeechContext, type VoteContext, type VoteOutcome,
} from '@ww/shared';
import { limitText } from '../parse';

export const speechLabels: Record<SpeechContext, string> = {
  sheriff_campaign: '警上发言', sheriff_pk: '警长 PK 发言', discussion: '白天发言',
  exile_pk: '放逐 PK 发言', last_words: '遗言',
};
export const voteLabels: Record<VoteContext, string> = {
  sheriff: '警长投票', sheriff_pk: '警长 PK 投票', exile: '放逐投票', exile_pk: '放逐 PK 投票',
};
const phases: Record<Phase, string> = {
  setup: '发牌', night: '夜晚', sheriff: '警长竞选', dawn: '公布死讯', discussion: '白天发言', vote: '放逐', over: '结算',
};
const deathLabels: Record<PublicDeathCause, string> = {
  night: '夜间出局', exile: '放逐', shot: '被猎枪带走', explode: '自爆',
};
const sheriffReasons = {
  elected: '票选', sole: '唯一候选人', no_candidate: '无人上警', no_voter: '全员上警、无人投票',
  tie: '两轮平票', exploded: '狼自爆中止竞选',
};

export const seatList = (seats: number[]) => seats.length ? seats.map((seat) => `${seat}号`).join('、') : '无';
const seatOr = (seat: number | null, none: string) => seat === null ? none : `${seat}号`;
/** 发言人：自己说过的话标上“（你）”，弱一点的模型否则会把自己的座位号当成别人 */
const who = (speaker: number, self: number) => speaker === self ? `${speaker}号（你）` : `${speaker}号`;
const camp = (value: 'wolf' | 'good') => value === 'wolf' ? '狼人' : '好人';

export function visibleEvents(ctx: AgentContext, seat: number): GameEvent[] {
  return ctx.events.filter((event) => canSee(event.vis, { kind: 'seat', seat, isWolf: ctx.role === 'werewolf' }));
}

function voteResult(outcome: VoteOutcome, context: VoteContext): string {
  const sheriff = context === 'sheriff' || context === 'sheriff_pk';
  switch (outcome.kind) {
    case 'chosen': return `${outcome.seat}号${sheriff ? '当选' : '被选中放逐'}`;
    case 'tie': return `${seatList(outcome.seats)}平票`;
    case 'none': return sheriff ? '无人当选' : '无人被放逐';
  }
}

function eventLine(event: GameEvent, seat: number, compact: boolean): string | undefined {
  const speech = (text: string) => compact && text.length > 60 ? `${limitText(text, 60)}……` : text;
  switch (event.type) {
    case 'phase': return `进入${phases[event.phase]}阶段。`;
    case 'seer_check': return event.seat === seat ? `你的查验：${event.target}号是${camp(event.result)}。` : undefined;
    case 'witch_info': return event.seat === seat ? `你看到刀口：${seatOr(event.victim, '无人被刀')}。` : undefined;
    case 'witch_act': return event.seat === seat
      ? `你用药：${seatOr(event.saved, '未救')}（解药），${seatOr(event.poisoned, '未毒')}（毒药）。` : undefined;
    case 'guard_protect': return event.seat === seat ? `你的守护：${seatOr(event.target, '空守')}。` : undefined;
    case 'wolf_chat': return `狼队夜聊第${event.round}轮，${who(event.seat, seat)}：${speech(event.text)}`;
    case 'wolf_kill': return `狼队刀票：${event.votes.map((v) => `${v.seat}号投${seatOr(v.target, '空刀')}`).join('、')}；刀口：${seatOr(event.target, '空刀')}。`;
    case 'sheriff_signup': return `上警名单：${seatList(event.candidates)}。`;
    case 'sheriff_withdraw': return `${event.seat}号退水。`;
    case 'sheriff_result': return `警长结果：${seatOr(event.sheriff, '无警长')}（${sheriffReasons[event.reason]}）。`;
    case 'badge': return event.to === null ? `${event.from}号撕毁警徽。` : `${event.from}号将警徽交给${event.to}号。`;
    case 'speech_order': return `${speechLabels[event.context]}顺序：${seatList(event.order)}。`;
    case 'night_result': return event.deaths.length ? `天亮死讯：${seatList(event.deaths)}出局，死因未公开。` : '天亮死讯：平安夜。';
    case 'death': return `${event.seat}号出局（${deathLabels[event.cause]}）。`;
    case 'role_reveal': return `公开身份：${event.seat}号是${ROLES[event.role].name}。`;
    case 'idiot_reveal': return `${event.seat}号白痴翻牌，继续存活，失去投票权。`;
    case 'hunter_shot': return event.target === null ? `猎人${event.seat}号收枪。` : `猎人${event.seat}号开枪带走${event.target}号。`;
    case 'self_explode': return `${event.seat}号狼人自爆。`;
    case 'speech': return `${speechLabels[event.context]}，${who(event.seat, seat)}：${speech(event.text)}`;
    case 'vote': {
      const ballots = event.ballots.map((b) => `${b.seat}号→${seatOr(b.target, '弃票')}${b.weight === 1 ? '' : `（${b.weight}票）`}`);
      const tally = event.tally.map((t) => `${t.target}号${t.votes}票`);
      return `${voteLabels[event.context]}票型：${ballots.join('、') || '无投票'}；计票：${tally.join('、') || '无有效票'}；结果：${voteResult(event.outcome, event.context)}。`;
    }
  }
}

export function timeline(events: GameEvent[], seat: number, currentDay: number): string {
  const days = new Map<number, GameEvent[]>();
  for (const event of events) {
    const group = days.get(event.day) ?? [];
    group.push(event);
    days.set(event.day, group);
  }
  const printDay = (day: number, group: GameEvent[], compact: boolean) => {
    const lines = group.flatMap((event) => eventLine(event, seat, compact) ?? []);
    return lines.length ? [day ? `第${day}天` : '开局', ...lines].join('\n') : '';
  };
  const sections = [...days].map(([day, group]) => ({ day, group, text: printDay(day, group, false) }));
  let size = sections.reduce((total, section) => total + section.text.length + 2, 0);
  for (const section of sections) {
    if (size <= 12_000 || section.day >= currentDay) break;
    const compacted = printDay(section.day, section.group, true);
    size -= section.text.length - compacted.length;
    section.text = compacted;
  }
  return sections.map((section) => section.text).filter(Boolean).join('\n\n') || '暂无记录。';
}

export function situation(ctx: AgentContext, seat: number, day: number, events: GameEvent[]): string {
  const { state } = ctx;
  const alive = state.seats.filter((s) => s.alive);
  const dead = state.seats.filter((s) => !s.alive);
  const lines = [
    `第${day}天，当前阶段：${phases[state.phase]}。`,
    `存活：${alive.map((s) => `${s.seat}号${s.idiotRevealed ? '（翻牌，无投票权）' : ''}`).join('、') || '无'}。`,
    `出局：${dead.map((s) => `${s.seat}号${s.death ? `（第${s.death.day}天${deathLabels[s.death.cause]}）` : ''}`).join('、') || '无'}。`,
    `警长：${seatOr(state.sheriff, state.badgeLost ? '无，警徽已流失' : '无')}。`,
  ];
  if (ctx.role === 'seer') {
    const checks = events.flatMap((e) => e.type === 'seer_check' && e.seat === seat ? [`第${e.day}夜${e.target}号是${camp(e.result)}`] : []);
    lines.push(`你的查验记录：${checks.join('、') || '暂无'}。`);
  }
  if (ctx.role === 'witch') {
    const acts = events.filter((e): e is EventOf<'witch_act'> => e.type === 'witch_act' && e.seat === seat);
    lines.push(`你的解药：${acts.some((e) => e.saved !== null) ? '已用' : '还在'}；毒药：${acts.some((e) => e.poisoned !== null) ? '已用' : '还在'}。`);
  }
  if (ctx.role === 'guard') {
    const last = events.findLast((e) => e.type === 'guard_protect' && e.seat === seat);
    if (last?.type === 'guard_protect') lines.push(`上次守护（第${last.day}夜）：${seatOr(last.target, '空守')}。`);
    else lines.push('暂无守护记录。');
  }
  if (ctx.role === 'werewolf') {
    lines.push(`狼队友：${ctx.teammates.map((s) => `${s}号（${dead.some((d) => d.seat === s) ? '已出局' : '存活'}）`).join('、') || '无'}。`);
  }
  return lines.join('\n');
}
