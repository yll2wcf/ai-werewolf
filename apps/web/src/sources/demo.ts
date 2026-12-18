import {
  BOARDS, DEFAULT_PRESENTATION, GameAbortedError, NARRATOR_VOICE, PERSONAS, randomLegalResponse,
  type DecisionRequest, type EventMedia, type GameEvent, type PublicGameInfo, type RoleId, type VoiceConfig,
} from '@ww/shared';
import { runGame } from '@ww/engine';
import { defaultSeats } from '../lobby/setupConfig';

const MODELS = [
  { label: 'GPT', color: '#74c6ac' }, { label: 'DeepSeek', color: '#83aaff' },
  { label: 'Claude', color: '#df9d78' }, { label: '通义', color: '#c7a8f9' },
];

const ROLE_LINES: Record<RoleId, { speech: string; thought: string }> = {
  werewolf: { speech: '站边先缓一轮。我会记住今天谁先归票，谁又在最后改口。', thought: '先顺着真预言家的逻辑盘。只要没人追我的票，队友还有回旋余地。' },
  villager: { speech: '听完这一圈，我想知道几位改口的人到底信谁。等票出来，我们再一张一张对。', thought: '我能抓住的只有票和发言。先记下谁在回避同一个问题。' },
  seer: { speech: '我有查验信息。先听完这轮，再把我昨天和今天的理由放在一起盘。', thought: '如果今天能把查验结果留下，出局后好人还有线索。' },
  witch: { speech: '昨晚的事先别急着下结论。我更在意谁对这个死讯早有准备。', thought: '别顺着他们聊药。先听狼队会不会主动把话题往夜里带。' },
  hunter: { speech: '可以质疑我。把你准备投谁、为什么投说清楚，这一轮我想听真话。', thought: '先把票型看全。现在被逼出来，只会让狼队掌握主动权。' },
  guard: { speech: '昨天有人先叫大家留手，自己却投得最坚决。这个转变得给个理由。', thought: '白天还得藏住。今晚最要紧的是别让狼人猜中我会守谁。' },
  idiot: { speech: '我听得慢，但我记得谁说过可以接受这张票。等一会儿我会盯着看。', thought: '留住发言机会比什么都重要。我的立场得先让后置位听见。' },
};

function randomFor(seed: string) {
  let value = 2166136261;
  for (const part of seed) value = Math.imul(value ^ part.codePointAt(0)!, 16777619);
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function speechFor(request: Extract<DecisionRequest, { kind: 'speech' }>, role: RoleId, check?: string) {
  const line = ROLE_LINES[role];
  const first = PERSONAS[request.seat - 1]?.catchphrase ?? '各位听我说。';
  if (request.context === 'last_words') return '我这一轮只能说到这里。回头看看最早把话题引到我身上的人，别漏了他的票。';
  if (request.context === 'exile_pk' || request.context === 'sheriff_pk') return `${first} 刚才那轮平票里，有几张票值得重新看。希望下一轮每个人都说清自己为什么站这一边。`;
  if (request.context === 'sheriff_campaign') return `${first} 我上警是想把两边的思路摊开。 ${check ?? line.speech}`;
  return `${first} ${check ?? line.speech}`;
}

export function demoMedia(event: GameEvent): EventMedia {
  switch (event.type) {
    case 'narrate': return { durationMs: Math.min(7000, 1050 + Array.from(event.text).length * 105) };
    case 'wolf_chat':
    case 'speech': return { durationMs: 1400 + Array.from(event.text).length * 125 };
    case 'phase': return { durationMs: 2600 };
    case 'vote': return { durationMs: 5400 };
    case 'role_reveal':
    case 'idiot_reveal':
    case 'self_explode':
    case 'hunter_shot':
    case 'sheriff_result':
    case 'death':
    case 'night_result':
    case 'badge': return { durationMs: 2600 };
    case 'deal': return { durationMs: 240 };
    case 'game_over':
    case 'thought':
    case 'turn': return { durationMs: 0 };
    default: return { durationMs: 1350 };
  }
}

export async function makeDemo(boardId: string | null, seed: string, signal?: AbortSignal) {
  const board = BOARDS.find((item) => item.id === boardId) ?? BOARDS[0];
  const gameId = `demo-${board.id}`;
  const events: GameEvent[] = [];
  const media: Record<number, EventMedia> = {};
  const roles = new Map<number, RoleId>();
  const checks = new Map<number, string>();
  const rand = randomFor(seed);
  const seats = defaultSeats(board).map(({ brain, ...seat }, index) => {
    const model = MODELS[index % MODELS.length];
    return { ...seat, brainKind: brain.kind, modelLabel: model.label, modelColor: model.color };
  });
  const game: PublicGameInfo = {
    gameId, board, seats, humanSeats: [], rules: board.rules, status: 'running',
    presentation: { ...DEFAULT_PRESENTATION, tts: false },
  };
  await runGame({ gameId, seed, board, rules: board.rules }, {
    signal,
    async decide(request) {
      const answer = randomLegalResponse(request, rand);
      const role = roles.get(request.seat) ?? 'villager';
      const thought = ROLE_LINES[role].thought;
      if (request.kind === 'speech') return {
        ...answer, thought, speech: Array.from(speechFor(request, role, checks.get(request.seat))).slice(0, request.maxChars).join(''),
      };
      if (request.kind === 'wolf_chat') return {
        ...answer, thought, speech: answer.target == null
          ? '先听大家的。等天亮再看谁在带票。'
          : `我倾向动 ${answer.target} 号。白天先分开站边，别把我们的票绑在一起。`,
      };
      if (request.kind === 'sheriff_run' && role === 'seer') return { run: true, thought };
      return { ...answer, thought };
    },
    async emit(event) {
      if (signal?.aborted) throw new GameAbortedError();
      if (event.type === 'deal') roles.set(event.seat, event.role);
      if (event.type === 'seer_check') {
        checks.set(event.seat, `我昨晚查了 ${event.target} 号，验出来是${event.result === 'wolf' ? '狼人' : '好人'}。`);
      }
      events.push(event);
      media[event.seq] = demoMedia(event);
    },
  });
  return { game, events, media };
}

/** 这条事件由谁念：旁白是法官的声音，发言和狼人夜聊是座位人设的声音；其余事件没有台词。 */
function voiceOf(event: GameEvent, game: PublicGameInfo): { text: string; voice: VoiceConfig } | undefined {
  if (event.type === 'narrate') return { text: event.text, voice: NARRATOR_VOICE };
  if (event.type !== 'speech' && event.type !== 'wolf_chat') return;
  const voice = game.seats.find((seat) => seat.seat === event.seat)?.voice;
  return voice && voice.engine !== 'none' ? { text: event.text, voice } : undefined;
}

export type Synthesize = (text: string, voice: VoiceConfig, signal: AbortSignal) => Promise<EventMedia>;

/**
 * 给演示局配上真实语音：和正式对局一样交给服务端合成，同一句话合成过就直接取缓存，所以只有第一次慢。
 * 合成成功的句子换成真实的语音和时长；失败的保持无声、沿用估算时长，演示照常进行。
 * 开头连续失败（服务端没开，或语音合成不可用）就不再等剩下的。返回配上语音的事件数。
 */
export async function voiceDemo(
  game: PublicGameInfo, events: GameEvent[], media: Record<number, EventMedia>, synthesize: Synthesize,
  signal?: AbortSignal, onProgress?: (done: number, total: number) => void,
): Promise<number> {
  const lines = new Map<string, { text: string; voice: VoiceConfig; seqs: number[] }>();
  for (const event of events) {
    const line = voiceOf(event, game);
    if (!line) continue;
    const key = JSON.stringify([line.voice, line.text]);
    const entry = lines.get(key) ?? { ...line, seqs: [] };
    entry.seqs.push(event.seq);
    lines.set(key, entry);
  }
  const queue = [...lines.values()];
  const gate = new AbortController();
  const stop = signal ? AbortSignal.any([signal, gate.signal]) : gate.signal;
  let done = 0, failed = 0, voiced = 0;
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
    for (let line = queue.shift(); line && !stop.aborted; line = queue.shift()) {
      const result = await synthesize(line.text, line.voice, stop).catch(() => undefined);
      if (stop.aborted) return;
      if (result?.audioUrl && result.durationMs > 0) {
        for (const seq of line.seqs) media[seq] = result;
        voiced += line.seqs.length;
      } else if (++failed >= 3 && !voiced) gate.abort();
      onProgress?.(++done, lines.size);
    }
  }));
  return voiced;
}
