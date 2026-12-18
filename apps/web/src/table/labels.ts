import { ROLES, type DecisionKind, type GameEvent, type NightStep, type Phase, type PublicDeathCause, type SpeechContext, type VoteContext } from '@ww/shared';

export const phaseLabels: Record<Phase, string> = {
  setup: '身份发牌', night: '夜幕降临', sheriff: '警长竞选', dawn: '公布死讯',
  discussion: '轮流发言', vote: '放逐公投', over: '终局结算',
};
export const phaseTitles: Record<Phase, string> = {
  ...phaseLabels, night: '天黑请闭眼', dawn: '天亮了',
};
export const nightLabels: Record<NightStep, string> = { guard: '守卫', wolf: '狼人', witch: '女巫', seer: '预言家' };
export const speechLabels: Record<SpeechContext, string> = {
  sheriff_campaign: '警上发言', sheriff_pk: '警长 PK 发言', discussion: '白天发言', exile_pk: '放逐 PK 发言', last_words: '遗言',
};
export const voteLabels: Record<VoteContext, string> = { sheriff: '警长投票', sheriff_pk: '警长 PK 投票', exile: '放逐公投', exile_pk: '放逐 PK 投票' };
export const deathLabels: Record<PublicDeathCause, string> = { night: '夜间出局', exile: '放逐出局', shot: '猎人开枪', explode: '狼人自爆' };
export const winnerLabels = { wolf: '狼人胜利', good: '好人胜利', draw: '平局' };
export const decisionLabels: Record<DecisionKind, string> = {
  wolf_chat: '狼人夜聊', wolf_kill: '选择刀口', guard_protect: '选择守护目标', witch_act: '女巫用药',
  seer_check: '选择查验目标', sheriff_run: '是否上警', sheriff_withdraw: '是否退水',
  speech: '轮到你发言', vote: '请投票', hunter_shoot: '选择开枪目标', speech_order: '决定发言方向', badge_pass: '移交警徽',
};

export const eventLabels: Record<GameEvent['type'], string> = {
  game_start: '开局', deal: '发牌', phase: '阶段', narrate: '法官', night_step: '夜间环节',
  wolf_chat: '狼队夜聊', wolf_kill: '狼人袭击', guard_protect: '守卫行动', witch_info: '女巫刀口',
  witch_act: '女巫行动', seer_check: '预言家查验', night_resolve: '夜间结算', night_result: '死讯',
  death: '出局', role_reveal: '身份公开', sheriff_signup: '上警', sheriff_withdraw: '退水',
  sheriff_result: '竞选结果', badge: '警徽', speech_order: '发言顺序', turn: '发言轮次',
  thought: '内心独白', speech: '发言', vote: '投票', idiot_reveal: '白痴翻牌',
  hunter_shot: '猎人行动', self_explode: '自爆', game_over: '终局',
};

export function numberSeat(seat: number | null | undefined, empty = '无') {
  return seat == null ? empty : `${seat} 号`;
}

export function voteResult(event: Extract<GameEvent, { type: 'vote' }>) {
  const sheriff = event.context === 'sheriff' || event.context === 'sheriff_pk';
  if (event.outcome.kind === 'chosen') return `${numberSeat(event.outcome.seat)} ${sheriff ? '当选警长' : '被放逐'}`;
  if (event.outcome.kind === 'tie') return '平票 · 进入 PK';
  return sheriff ? '无人当选' : '无人出局';
}

export function eventText(event: GameEvent): string {
  switch (event.type) {
    case 'game_start': return `${event.playerCount} 位玩家入席`;
    case 'phase': return phaseTitles[event.phase];
    case 'deal':
    case 'role_reveal': return `${numberSeat(event.seat)} · ${ROLES[event.role].name}`;
    case 'narrate': return event.text;
    case 'thought':
    case 'speech':
    case 'wolf_chat': return `${numberSeat(event.seat)} · ${event.text}`;
    case 'turn': return event.seat == null ? '本轮发言结束' : `${numberSeat(event.seat)} 轮到发言`;
    case 'night_step': return `${nightLabels[event.step]}${event.status === 'begin' ? '开始' : '结束'}行动`;
    case 'wolf_kill': return numberSeat(event.target, '空刀');
    case 'guard_protect': return numberSeat(event.target, '空守');
    case 'witch_info': return numberSeat(event.victim, '未获知刀口');
    case 'witch_act': return event.saved != null ? `解救 ${numberSeat(event.saved)}` : event.poisoned != null ? `毒杀 ${numberSeat(event.poisoned)}` : '未用药';
    case 'seer_check': return `${numberSeat(event.target)} · ${event.result === 'wolf' ? '狼人' : '好人'}`;
    case 'night_resolve': return event.deaths.length ? `出局座位：${event.deaths.map((item) => numberSeat(item.seat)).join('、')}` : '本夜无人出局';
    case 'night_result': return event.deaths.length ? event.deaths.map((seat) => numberSeat(seat)).join('、') : '平安夜';
    case 'death': return `${numberSeat(event.seat)} · ${deathLabels[event.cause]}`;
    case 'sheriff_signup': return event.candidates.map((seat) => numberSeat(seat)).join('、') || '无人上警';
    case 'sheriff_withdraw': return `${numberSeat(event.seat)} 退水`;
    case 'sheriff_result': return event.sheriff == null ? '警徽流失' : `${numberSeat(event.sheriff)} 当选警长`;
    case 'badge': return event.to == null ? `${numberSeat(event.from)} 撕毁警徽` : `${numberSeat(event.from)} → ${numberSeat(event.to)}`;
    case 'speech_order': return event.order.map((seat) => numberSeat(seat)).join(' → ');
    case 'vote': return voteResult(event);
    case 'idiot_reveal': return `${numberSeat(event.seat)} 翻牌免于出局`;
    case 'hunter_shot': return event.target == null ? `${numberSeat(event.seat)} 放弃开枪` : `${numberSeat(event.seat)} → ${numberSeat(event.target)}`;
    case 'self_explode': return `${numberSeat(event.seat)} 自爆`;
    case 'game_over': return `${winnerLabels[event.winner]} · ${event.reason}`;
  }
}
