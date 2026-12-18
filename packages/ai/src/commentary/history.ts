import { ROLES, type GameEvent, type RealDeathCause } from '@ww/shared';
import { limitText } from '../parse';
import { seatList, speechLabels, voteLabels } from '../prompt/history';

const recentTextLimit = 240;
const compactAfterChars = 12_000;
const retainedEarlyEvents = new Set<GameEvent['type']>([
  'deal', 'vote', 'night_result', 'night_resolve', 'death', 'role_reveal',
  'idiot_reveal', 'hunter_shot', 'self_explode', 'game_over',
]);
const nightDeathLabels: Record<RealDeathCause, string> = {
  wolf: '狼刀', poison: '女巫毒药', guard_save_conflict: '同守同救', exile: '放逐', shot: '猎枪', explode: '自爆',
};
const deathLabels = { night: '夜间出局', exile: '放逐', shot: '被猎枪带走', explode: '自爆' };
const sheriffReasons = {
  elected: '票选', sole: '唯一候选人', no_candidate: '无人上警', no_voter: '全员上警、无人投票',
  tie: '两轮平票', exploded: '狼人自爆中止竞选',
};
const winners = { good: '好人胜', wolf: '狼队胜', draw: '平局' };
const seatOr = (seat: number | null, none: string) => seat === null ? none : `${seat}号`;
const quote = (text: string) => `“${limitText(text, recentTextLimit)}${text.length > recentTextLimit ? '……' : ''}”`;

function describeEvent(event: GameEvent, compact = false): string | undefined {
  switch (event.type) {
    case 'deal': return `发牌：${event.seat}号是${ROLES[event.role].name}。`;
    case 'wolf_chat': return `狼队夜聊第${event.round}轮，${event.seat}号：${quote(event.text)}`;
    case 'wolf_kill': return `狼队刀票：${event.votes.map((v) => `${v.seat}号→${seatOr(v.target, '空刀')}`).join('、') || '无'}；刀口：${seatOr(event.target, '空刀')}。`;
    case 'guard_protect': return `守卫${event.seat}号：${event.target === null ? '空守' : `守护${event.target}号`}。`;
    case 'witch_info': return `女巫${event.seat}号看到刀口：${seatOr(event.victim, '无人被刀')}。`;
    case 'witch_act': return `女巫${event.seat}号用药：${event.saved === null ? '未救' : `救${event.saved}号`}，${event.poisoned === null ? '未毒' : `毒${event.poisoned}号`}。`;
    case 'seer_check': return `预言家${event.seat}号查验${event.target}号，结果是${event.result === 'wolf' ? '狼人' : '好人'}。`;
    case 'night_resolve': {
      const deaths = event.deaths.map(({ seat, cause }) => `${seat}号（${nightDeathLabels[cause]}）`).join('、');
      if (compact) return deaths ? `夜间出局及真实死因：${deaths}。` : undefined;
      return `夜间结算：刀口${seatOr(event.wolfTarget, '无')}，守护${seatOr(event.guarded, '无')}，解药${seatOr(event.saved, '无')}，毒药${seatOr(event.poisoned, '无')}；出局及真实死因：${deaths || '无'}。`;
    }
    case 'night_result': return `天亮死讯：${event.deaths.length ? `${seatList(event.deaths)}出局，死因未公开` : '平安夜'}。`;
    case 'death': return `${event.seat}号出局（${deathLabels[event.cause]}）。`;
    case 'role_reveal': return `公开亮牌：${event.seat}号是${ROLES[event.role].name}。`;
    case 'sheriff_signup': return `上警名单：${seatList(event.candidates)}。`;
    case 'sheriff_withdraw': return `${event.seat}号退水。`;
    case 'sheriff_result': return `警长结果：${seatOr(event.sheriff, '无警长')}（${sheriffReasons[event.reason]}）。`;
    case 'badge': return event.to === null ? `${event.from}号撕毁警徽。` : `${event.from}号把警徽交给${event.to}号。`;
    case 'thought': return `内心独白，${event.seat}号：${quote(event.text)}`;
    case 'speech': return `${speechLabels[event.context]}，${event.seat}号：${quote(event.text)}`;
    case 'vote': {
      const ballots = event.ballots.map((b) => `${b.seat}号→${seatOr(b.target, '弃票')}${b.weight === 1 ? '' : `（${b.weight}票）`}`);
      const tally = event.tally.map((t) => `${t.target}号${t.votes}票`);
      const isSheriff = event.context === 'sheriff' || event.context === 'sheriff_pk';
      const { outcome } = event;
      const result = outcome.kind === 'tie' ? `${seatList(outcome.seats)}平票`
        : outcome.kind === 'chosen' ? `${outcome.seat}号${isSheriff ? '当选' : '得票最高，进入放逐结算'}`
        : isSheriff ? '无人当选' : '无人被放逐';
      return `${voteLabels[event.context]}票型：${ballots.join('、') || '无投票'}；计票：${tally.join('、') || '无有效票'}；结果：${result}。`;
    }
    case 'idiot_reveal': return `${event.seat}号白痴翻牌，继续存活，失去投票权。`;
    case 'hunter_shot': return event.target === null
      ? (compact ? undefined : `猎人${event.seat}号收枪。`)
      : `猎人${event.seat}号开枪带走${event.target}号。`;
    case 'self_explode': return `${event.seat}号狼人自爆。`;
    case 'game_over': return `终局：${winners[event.winner]}。${event.reason}\n终局亮牌：${event.roles.map(({ seat, role }) => `${seat}号${ROLES[role].name}`).join('、')}。`;
  }
}

export function commentaryTimeline(events: GameEvent[], day: number): string {
  const lines = events.flatMap((event) => {
    const text = describeEvent(event);
    return text ? [{ event, text }] : [];
  });
  const size = lines.reduce((total, { text }) => total + text.length + 1, 0);
  const compact = size > compactAfterChars;
  const sections: string[] = [];
  let lastDay: number | undefined;
  for (const { event, text } of lines) {
    const early = compact && event.day < day - 1;
    const line = early ? (retainedEarlyEvents.has(event.type) ? describeEvent(event, true) : undefined) : text;
    if (!line) continue;
    if (event.day !== lastDay) {
      if (sections.length) sections.push('');
      sections.push(event.day ? `第${event.day}天` : '开局');
      lastDay = event.day;
    }
    sections.push(line);
  }
  return sections.join('\n') || '暂无记录。';
}
