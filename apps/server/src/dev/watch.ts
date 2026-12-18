import { parseArgs } from 'node:util';
import { ROLES, type GameEvent, type ServerMessage, type ViewerSpec } from '@ww/shared';
import { DECISION_NAMES, PHASE_NAMES } from '../labels';

const camps = { good: '好人', wolf: '狼人', draw: '平局' };
const steps = { guard: '守卫', wolf: '狼人', witch: '女巫', seer: '预言家' };
const causes = { night: '夜间出局', exile: '放逐', shot: '枪击', explode: '自爆' };
const seat = (number: number | null) => number === null ? '无' : number + '号';
const seats = (numbers: number[]) => numbers.length === 0 ? '无' : numbers.map(seat).join('、');

function describe(event: GameEvent): string {
  switch (event.type) {
    case 'game_start': return `${event.playerCount}人局开始`;
    case 'deal': return `${seat(event.seat)}发牌，身份为${ROLES[event.role].name}`;
    case 'phase': return PHASE_NAMES[event.phase];
    case 'narrate': return '法官 · ' + event.text;
    case 'night_step': return steps[event.step] + (event.status === 'begin' ? '行动开始' : '行动结束');
    case 'wolf_chat': return `狼人夜聊 · ${seat(event.seat)} ${event.text}`;
    case 'wolf_kill': return '狼人刀口 · ' + seat(event.target);
    case 'guard_protect': return '守卫守护 · ' + seat(event.target);
    case 'witch_info': return '女巫得知刀口 · ' + seat(event.victim);
    case 'witch_act': return `女巫用药 · 解药 ${seat(event.saved)}，毒药 ${seat(event.poisoned)}`;
    case 'seer_check': return `查验 · ${seat(event.target)}是${camps[event.result]}`;
    case 'night_resolve': return '夜间结算 · 出局 ' + seats(event.deaths.map(({ seat }) => seat));
    case 'night_result': return event.deaths.length ? '昨夜出局 · ' + seats(event.deaths) : '昨夜平安';
    case 'death': return `${seat(event.seat)}出局（${causes[event.cause]}）`;
    case 'role_reveal': return `${seat(event.seat)}翻牌，身份为${ROLES[event.role].name}`;
    case 'sheriff_signup': return '上警 · ' + seats(event.candidates);
    case 'sheriff_withdraw': return seat(event.seat) + '退水';
    case 'sheriff_result': return event.sheriff === null ? '警徽流失' : seat(event.sheriff) + '当选警长';
    case 'badge': return event.to === null ? seat(event.from) + '撕毁警徽' : `${seat(event.from)}将警徽移交给${seat(event.to)}`;
    case 'speech_order': return '发言顺序 · ' + seats(event.order);
    case 'turn': return event.seat === null ? '本轮发言结束' : '轮到' + seat(event.seat) + '发言';
    case 'thought': return `${seat(event.seat)}内心独白 · ${event.text}`;
    case 'speech': return `${seat(event.seat)}发言 · ${event.text}`;
    case 'vote': return '票型 · ' + event.ballots.map((ballot) => `${seat(ballot.seat)}投${ballot.target === null ? '弃票' : seat(ballot.target)}`).join('、');
    case 'idiot_reveal': return seat(event.seat) + '白痴翻牌';
    case 'hunter_shot': return event.target === null ? seat(event.seat) + '放弃开枪' : `${seat(event.seat)}开枪带走${seat(event.target)}`;
    case 'self_explode': return seat(event.seat) + '自爆';
    case 'game_over': return '对局结束 · ' + event.reason;
  }
}

function printEvent(event: GameEvent, audioUrl?: string): void {
  console.log(`[${event.seq}] 第${event.day}天 ${describe(event)}${audioUrl ? ' ♫ ' + audioUrl : ''}`);
}

try {
  const { values } = parseArgs({ options: { viewer: { type: 'string', default: 'god' } } });
  const requested = values.viewer;
  let viewer: ViewerSpec;
  if (requested === 'god' || requested === 'audience') viewer = { kind: requested };
  else if (/^seat:[1-9]\d*$/u.test(requested)) viewer = { kind: 'seat', seat: Number(requested.slice(5)) };
  else throw new Error('视角须为 god、audience 或 seat:3 这样的真人座位');
  const url = new URL('/ws', process.env.WW_SERVER_URL ?? `http://127.0.0.1:${process.env.PORT ?? 8787}`);
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.protocol === 'https:') url.protocol = 'wss:';
  const socket = new WebSocket(url);
  let gameId: string | undefined;
  let lastSeq = 0;
  function enter(id: string | undefined) {
    if (gameId !== id) lastSeq = 0;
    gameId = id;
  }
  function show(event: GameEvent, audioUrl?: string) {
    if (event.seq <= lastSeq) return;
    lastSeq = event.seq;
    printEvent(event, audioUrl);
  }
  socket.addEventListener('open', () => socket.send(JSON.stringify({ t: 'hello', viewer, token: process.env.WW_TOKEN || undefined })));
  socket.addEventListener('error', () => { console.error('无法连接对局服务'); process.exitCode = 1; });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    switch (message.t) {
      case 'welcome':
        enter(message.game?.gameId);
        console.log(message.game ? '已进入 · ' + message.game.board.name : '已连接，等待开局');
        message.events.forEach((event) => show(event));
        if (message.game?.status === 'aborted') console.log('本局已中止');
        break;
      case 'game':
        enter(message.game.gameId);
        console.log('新对局 · ' + message.game.board.name + ' · ' + message.game.gameId);
        break;
      case 'event': show(message.event, message.media.audioUrl); break;
      case 'commentary': {
        const { line, media } = message;
        console.log(`[${line.id}] 第${line.cue.day}天 解说 · ${line.text}${media.audioUrl ? ' ♫ ' + media.audioUrl : ''}`);
        break;
      }
      case 'room': {
        const { room } = message;
        console.log(room ? `房间 · ${room.status === 'waiting' ? '等待入座' : '对局进行中'} · 已入座${room.seats.filter(({ claimed }) => claimed).length}人` : '房间 · 当前没有联机房间');
        break;
      }
      case 'request': console.log(`等待${seat(message.request.seat)}提交${DECISION_NAMES[message.request.kind]}`); break;
      case 'request_cancel': console.log('决策已结束 · ' + message.requestId); break;
      case 'playback': console.log(`演出${message.playback.paused ? '暂停' : '播放'} · ${message.playback.speed}倍速`); break;
      case 'result': console.log(`结算 · ${camps[message.result.winner]} · 共${message.result.eventCount}个事件`); break;
      case 'error': console.error(message.message); break;
    }
  });
} catch (error) {
  console.error(error instanceof TypeError
    ? '观战参数有误，请使用 --viewer god、--viewer audience 或 --viewer seat:3'
    : error instanceof Error ? error.message : '无法启动观战工具');
  process.exitCode = 1;
}
