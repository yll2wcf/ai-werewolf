import {
  getBoard, type BoardDef, type DecisionRequest, type DecisionResponse, type EventOf,
  type GameEvent, type GameEventType, type RuleOptions,
} from '@ww/shared';
import { runGame } from '../src/index';

export function quiet(req: DecisionRequest): DecisionResponse {
  switch (req.kind) {
    case 'wolf_chat': return { speech: '先听听大家的意见。' };
    case 'seer_check': return { target: req.candidates[0] };
    case 'witch_act': return { save: false, poison: null };
    case 'speech': return { speech: '过。', explode: false };
    case 'speech_order': return { direction: 'asc' };
    case 'sheriff_run': return { run: false };
    case 'sheriff_withdraw': return { withdraw: false };
    default: return { target: null };
  }
}

export async function play(
  boardOrId: string | BoardDef,
  rules: Partial<RuleOptions> = {},
  script: (req: DecisionRequest) => DecisionResponse | undefined = () => undefined,
) {
  const board = typeof boardOrId === 'string' ? getBoard(boardOrId) : boardOrId;
  const events: GameEvent[] = [];
  const requests: DecisionRequest[] = [];
  const result = await runGame({
    gameId: '场景测试', board, seed: '月夜', rules: { ...board.rules, maxDays: 1, ...rules },
    roleAssignment: board.roles,
  }, {
    decide: async (req) => {
      requests.push(req);
      return script(req) ?? quiet(req);
    },
    emit: async (event) => { events.push(event); },
  });
  return {
    events,
    requests,
    result,
    of: <T extends GameEventType>(type: T, day?: number) => events.filter(
      (event): event is EventOf<T> => event.type === type && (day === undefined || event.day === day),
    ),
  };
}
