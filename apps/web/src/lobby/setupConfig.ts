import {
  BOARDS, DEFAULT_COMMENTARY, DEFAULT_PRESENTATION, PERSONAS, type BoardDef, type CreateRoomRequest, type Persona,
  type ProviderProfile, type RoleId, type SeatConfig,
} from '@ww/shared';

export type SetupConfig = CreateRoomRequest;
const key = 'ww.lobby.v1';
export const TRAVELER = '/assets/avatars/traveler.webp';

export function defaultSeats(board: BoardDef, personas = PERSONAS): SeatConfig[] {
  const roster = personas.length ? personas : PERSONAS;
  return Array.from({ length: board.playerCount }, (_, index) => {
    const { id, avatar, voice, name } = roster[index % roster.length];
    return { seat: index + 1, personaId: id, name, avatar, voice, brain: { kind: 'scripted', level: 'basic' }, modelLabel: '脚本Bot', modelColor: '#b69b72' };
  });
}

export function defaultSetup(board = BOARDS[0], personas = PERSONAS): SetupConfig {
  return { boardId: board.id, seats: defaultSeats(board, personas), rules: { ...board.rules }, presentation: { ...DEFAULT_PRESENTATION, commentary: { ...DEFAULT_COMMENTARY, providerId: '' } }, allowSpectators: true, seed: '' };
}

export function loadSetup(): SetupConfig {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as SetupConfig | null;
    const board = BOARDS.find((item) => item.id === saved?.boardId);
    if (saved && board && saved.seats?.length === board.playerCount &&
        saved.seats.every((seat, index) => seat?.seat === index + 1 && seat.brain && seat.voice && typeof seat.name === 'string')) {
      const defaults = defaultSetup(board);
      return {
        ...defaults, ...saved, allowSpectators: saved.allowSpectators ?? true,
        presentation: {
          ...defaults.presentation, ...saved.presentation,
          commentary: { ...DEFAULT_COMMENTARY, providerId: '', ...saved.presentation?.commentary },
        },
      };
    }
  } catch { /* 隐私模式或旧配置损坏时回到默认板子。 */ }
  return defaultSetup();
}

export function saveSetup(setup: SetupConfig) {
  try { localStorage.setItem(key, JSON.stringify(setup)); } catch { /* 临时会话仍可继续配置。 */ }
}

export function chooseBrain(seat: SeatConfig, choice: string, personas: Persona[], providers: ProviderProfile[]): SeatConfig {
  const avatar = personas.find((persona) => persona.id === seat.personaId)?.avatar ?? TRAVELER;
  if (choice === 'human') {
    return { ...seat, brain: { kind: 'human' }, avatar: TRAVELER, modelLabel: '真人玩家', modelColor: '#e6b867' };
  }
  const provider = providers.find((entry) => `llm:${entry.id}` === choice);
  if (provider) {
    return { ...seat, avatar, brain: { kind: 'llm', providerId: provider.id }, modelLabel: provider.label,
      modelColor: provider.color };
  }
  return { ...seat, avatar, brain: { kind: 'scripted', level: choice === 'random' ? 'random' : 'basic' },
    modelLabel: '脚本Bot', modelColor: '#b69b72' };
}

/** 开局页下拉里的分组：省钱档、高配档、没标价位的（GPT、本地模型等）。只有一组时不分组。 */
export function tierGroups(providers: ProviderProfile[]): [title: string, entries: ProviderProfile[]][] {
  const groups: [string, ProviderProfile[]][] = [
    ['省钱档', providers.filter((entry) => entry.tier === 'budget')],
    ['高配档', providers.filter((entry) => entry.tier === 'premium')],
    ['其他', providers.filter((entry) => !entry.tier)],
  ];
  return groups.filter(([, entries]) => entries.length);
}

/** 把一批模型随机铺到 count 个座位上：模型够多时每个座位都不重样，不够时轮着用。 */
export function drawRoster(pool: ProviderProfile[], count: number, rand = Math.random): ProviderProfile[] {
  if (!pool.length) return [];
  const order = shuffle(pool, rand);
  return shuffle(Array.from({ length: count }, (_, index) => order[index % order.length]), rand);
}

export function brainValue(seat: SeatConfig) {
  if (seat.brain.kind === 'llm') return `llm:${seat.brain.providerId}`;
  return seat.brain.kind === 'human' ? 'human' : seat.brain.level;
}

export function assignmentValid(roles: RoleId[], assignment: RoleId[]) {
  return roles.length === assignment.length && [...roles].sort().join(',') === [...assignment].sort().join(',');
}

export function shuffle<T>(values: readonly T[], rand = Math.random): T[] {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(rand() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}
