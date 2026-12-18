import { BOARDS, canSee, type PublicGameInfo } from '@ww/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeDemo } from '../src/sources/demo';
import { ReplaySource } from '../src/sources/ReplaySource';
import { acceptEvent, candidatesFor, clearTable, restoreTable, useTable } from '../src/store/table';

afterEach(() => {
  vi.useRealTimers();
  clearTable();
});

describe('演示规则引擎', () => {
  it.each(BOARDS.map((board) => board.id))('%s 从发牌完整运行到结算且可复现', async (board) => {
    const seed = 'moon-council';
    const first = await makeDemo(board, seed);
    const second = await makeDemo(board, seed);
    expect(first.events).toEqual(second.events);
    expect(first.events[0]?.type).toBe('game_start');
    expect(first.events.at(-1)?.type).toBe('game_over');
    expect(first.events.every((event, index) => event.seq === index + 1)).toBe(true);
    expect(first.events.every((event) => Number.isFinite(first.media[event.seq].durationMs))).toBe(true);
    expect(first.events.some((event) => event.type === 'speech')).toBe(true);
    expect(first.events.some((event) => event.type === 'vote')).toBe(true);
  });
});

describe('牌桌与回放时间线', () => {
  it('使用欢迎消息重建历史，拒绝重复事件和视角外事件', async () => {
    const { game, events } = await makeDemo('quick6', 'moon-council');
    const wolf = events.find((event) => event.type === 'deal' && event.role === 'werewolf');
    if (wolf?.type !== 'deal') throw new Error('演示中没有狼人身份牌');
    const endpoint = events.findIndex((event) => event.type === 'wolf_chat') + 1;
    const history = events.slice(0, endpoint);
    restoreTable(game, { kind: 'audience' }, history, { paused: false, speed: 1 });
    expect(useTable.getState().table.seats.every((seat) => seat.role === null)).toBe(true);
    expect(useTable.getState().scene?.animate).toBe(false);
    expect(useTable.getState().wolfChat).toHaveLength(0);
    expect(useTable.getState().thoughts).toHaveLength(0);

    restoreTable(game, { kind: 'seat', seat: wolf.seat, isWolf: false }, history, { paused: false, speed: 1 });
    const state = useTable.getState();
    expect(state.wolfChat).toHaveLength(1);
    expect(state.table.seats[wolf.seat - 1]?.role).toBe('werewolf');
    acceptEvent(history.at(-1)!, { durationMs: 1000 });
    expect(useTable.getState().events).toBe(state.events);
    const thought = events.find((event) => event.seq > state.table.seq && event.type === 'thought');
    if (thought) acceptEvent(thought, { durationMs: 1000 });
    expect(useTable.getState().thoughts).toHaveLength(0);
  });

  it('从结算向前拖动并切到悬念视角时清空身份、独白及私有历史', async () => {
    const { game, events, media } = await makeDemo('classic12_idiot', 'moon-council');
    const end = events.at(-1)!.seq;
    const source = new ReplaySource(game, events, media, { kind: 'god' }, 1, end);
    try {
      source.start();
      expect(useTable.getState().table.winner).toBeTruthy();
      const firstSpeech = events.find((event) => event.type === 'speech')!;
      source.seek(firstSpeech.seq);
      expect(useTable.getState().scene?.event.seq).toBe(firstSpeech.seq);
      expect(useTable.getState().table.winner).toBeNull();
      expect(useTable.getState().thoughts.length).toBeGreaterThan(0);
      source.setView({ kind: 'audience' });
      const state = useTable.getState();
      expect(state.scene?.event.seq).toBe(firstSpeech.seq);
      expect(state.scene?.animate).toBe(false);
      expect(state.events.every((event) => canSee(event.vis, state.viewer))).toBe(true);
      expect(state.table.seats.every((seat) => seat.role === null)).toBe(true);
      expect(state.thoughts).toHaveLength(0);
    } finally { source.dispose(); }
  });

  it('定位后完整播放当前事件，暂停冻结时长，恢复沿用剩余时长', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const board = BOARDS[3];
    const game: PublicGameInfo = {
      gameId: 'playback-test', board, rules: board.rules, seats: [], humanSeats: [], status: 'running',
      presentation: { tts: false, speed: 1, voiceWolfChat: false, speechMaxChars: 180 },
    };
    const source = new ReplaySource(game, [
      { type: 'phase', phase: 'night', seq: 1, day: 1, vis: 'public' },
      { type: 'phase', phase: 'dawn', seq: 2, day: 1, vis: 'public' },
      { type: 'phase', phase: 'discussion', seq: 3, day: 1, vis: 'public' },
    ], { 1: { durationMs: 1000 }, 2: { durationMs: 1000 }, 3: { durationMs: 1000 } }, { kind: 'god' });
    try {
      source.start();
      source.seek(2);
      expect(useTable.getState().table.phase).toBe('dawn');
      vi.advanceTimersByTime(200);
      source.control({ t: 'control', action: 'pause' });
      vi.advanceTimersByTime(1500);
      expect(useTable.getState().table.phase).toBe('dawn');
      source.control({ t: 'control', action: 'speed', value: 2 });
      source.control({ t: 'control', action: 'resume' });
      vi.advanceTimersByTime(399);
      expect(useTable.getState().table.phase).toBe('dawn');
      vi.advanceTimersByTime(1);
      expect(useTable.getState().table.phase).toBe('discussion');
    } finally { source.dispose(); }
  });

  it('零时长真人发牌生成专属演出，恢复历史时不重复播放', async () => {
    const { game, events } = await makeDemo('quick6', 'moon-council');
    const start = events.find((event) => event.type === 'game_start')!;
    const deal = events.find((event) => event.type === 'deal' && event.seat === 1)!;
    const viewer = { kind: 'seat', seat: 1, isWolf: false } as const;
    restoreTable(game, viewer, [start], { paused: false, speed: 1 });
    acceptEvent(deal, { durationMs: 0 });
    expect(useTable.getState().receivedDeal).toBe(deal);
    restoreTable(game, viewer, [start, deal], { paused: false, speed: 1 });
    expect(useTable.getState().receivedDeal).toBeNull();
    expect(useTable.getState().table.seats[0]?.role).not.toBeNull();
  });

  it('只高亮合法候选人', () => {
    const base = { id: 'request', seat: 1, day: 1 };
    expect(candidatesFor({ ...base, kind: 'sheriff_withdraw', candidates: [1, 3] })).toEqual([]);
    expect(candidatesFor({ ...base, kind: 'witch_act', victim: 2, canSave: true, canPoison: false, poisonCandidates: [1, 3] })).toEqual([]);
    expect(candidatesFor({ ...base, kind: 'vote', context: 'exile', candidates: [1, 3] })).toEqual([1, 3]);
  });
});
