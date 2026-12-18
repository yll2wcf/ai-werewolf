import type { ReplayCommentary, ReplayFile } from '@ww/shared';
import { expect, it } from 'vitest';
import { buildTimeline, type DirectorView } from '../src';
import { event, speech } from './events';

function commentary(id: string, afterSeq: number, durationMs: number, vis: 'god' | 'public'): ReplayCommentary {
  return { line: { id, cue: { kind: 'discussion', seq: afterSeq, day: 1 }, afterSeq, text: id, vis }, media: { durationMs } };
}

const replay: Pick<ReplayFile, 'events' | 'commentary' | 'media'> = {
  events: [event(3, speech(2, '还没结束。')), event(1, { type: 'narrate', key: 'night_start', text: '天黑了。' }),
    event(2, { type: 'wolf_chat', seat: 1, round: 1, text: '狼人夜聊。' }, 1, 'wolves'),
    event(5, { type: 'phase', phase: 'vote' }), event(4, { type: 'phase', phase: 'discussion' })],
  media: { 1: { durationMs: 1000 }, 2: { durationMs: 300 }, 3: { durationMs: 400 }, 4: { durationMs: 350 } },
  commentary: [commentary('c1', 1, 200, 'god'), commentary('c2', 1, 600, 'public'), commentary('c3', 2, 100, 'public')],
};

it.each([
  ['god', [[1, 0, 1000], [1, 1000, 1200, 'c1'], [1, 1200, 1800, 'c2'], [2, 1800, 2100],
    [2, 2100, 2200, 'c3'], [3, 2200, 2600], [4, 2600, 2950], [5, 2950, 2950]]],
  ['audience', [[1, 0, 1000], [1, 1000, 1600, 'c2'], [2, 1600, 1700, 'c3'],
    [3, 1700, 2100], [4, 2100, 2450], [5, 2450, 2450]]],
] satisfies [DirectorView, (number | string)[][]][])('按 %s 视角累加回放时长并插入解说', (view, rows) => {
  expect(buildTimeline(replay, { timebase: 'replay', view })).toEqual(rows.map(([seq, startMs, endMs, commentaryId]) =>
    ({ seq, startMs, endMs, ...(commentaryId && { commentaryId }) })));
});

it('直播按实际开播、前段结束和下一个已知开播时刻截断', () => {
  const live = { ...replay, airedAt: { 1: 0, 2: 1000, 5: 1850 }, commentaryAiredAt: { c1: 400, c2: 700 } };
  const expected = [
    { seq: 1, startMs: 0, endMs: 400 },
    { seq: 1, commentaryId: 'c1', startMs: 400, endMs: 600 },
    { seq: 1, commentaryId: 'c2', startMs: 700, endMs: 1000 },
    { seq: 2, startMs: 1000, endMs: 1300 },
    { seq: 2, commentaryId: 'c3', startMs: 1300, endMs: 1400 },
    { seq: 3, startMs: 1400, endMs: 1800 },
    { seq: 4, startMs: 1800, endMs: 1850 },
    { seq: 5, startMs: 1850, endMs: 1850 },
  ];
  expect(buildTimeline(live, { timebase: 'live', view: 'god' })).toEqual(expected);
  expect(buildTimeline(live, { timebase: 'live', view: 'audience' })).toEqual(expected.filter((_, i) => i !== 1 && i !== 3));
});

it('缺少第一条开播时刻时从零开始，快进时允许连续零时长', () => {
  const live = { ...replay, commentary: undefined, airedAt: { 2: 500, 3: 500 } };
  expect(buildTimeline(live, { timebase: 'live', view: 'god' })?.slice(0, 3)).toEqual([
    { seq: 1, startMs: 0, endMs: 500 }, { seq: 2, startMs: 500, endMs: 500 }, { seq: 3, startMs: 500, endMs: 900 },
  ]);
});

it('旧回放没有直播时刻记录时返回 undefined', () => {
  expect(buildTimeline(replay, { timebase: 'live', view: 'god' })).toBeUndefined();
});
