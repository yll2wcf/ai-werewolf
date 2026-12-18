import {
  getBoard, getPersona, reduceEvents, type AgentContext, type CreateAgentOptions, type GameEvent,
  type NewGameEvent, type ProviderProfile, type RoleId,
} from '@ww/shared';

const board = getBoard('classic12_guard');
const persona = getPersona('laochen');

export function profile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'test', name: '测试档案', label: '测试模型', kind: 'openai', model: '测试模型',
    baseURL: 'https://example.test/v1/', apiKey: 'fake-test-key', enabled: true, ...overrides,
  };
}

export function options(overrides: Partial<CreateAgentOptions> = {}): CreateAgentOptions {
  return {
    seat: {
      seat: 3, name: '老陈', personaId: persona?.id ?? null, avatar: '', voice: { engine: 'none', voiceId: '' },
      brain: { kind: 'llm', providerId: 'test' }, modelLabel: '测试模型',
    },
    provider: profile(), persona, board, rules: board.rules,
    seats: Array.from({ length: board.playerCount }, (_, i) => ({ seat: i + 1, name: i === 2 ? '老陈' : `玩家${i + 1}` })),
    seed: '月夜测试', speechMaxChars: 180, ...overrides,
  };
}

export function context(role: RoleId, events: NewGameEvent[] = [], teammates: number[] = []): AgentContext {
  const history: GameEvent[] = [
    { seq: 1, day: 0, vis: 'public', type: 'game_start', boardId: board.id, playerCount: board.playerCount, roles: board.roles, rules: board.rules },
    { seq: 2, day: 0, vis: { seats: [3] }, type: 'deal', seat: 3, role, teammates },
    ...events.map((event, i) => ({ ...event, seq: i + 3 })),
  ];
  return { role, teammates, events: history, state: reduceEvents(history) };
}
