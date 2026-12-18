import { BOARDS, DEFAULT_PRESENTATION, type ReplayFile } from '@ww/shared';
import { expect, it } from 'vitest';
import { ExportError, formatExport } from '../src';
import { deal, event, speech, stream, turn, vote } from './events';

const board = BOARDS[0];
const config: ReplayFile['config'] = {
  gameId: 'director-test', boardId: board.id, rules: board.rules, seed: 'test', presentation: DEFAULT_PRESENTATION,
  createdAt: '2026-12-09T14:23:00', seats: [{ seat: 3, name: '阿哲', personaId: null, avatar: '',
    voice: { engine: 'none', voiceId: '' }, brain: { kind: 'human' }, modelLabel: '真人玩家' }],
};

const replay: ReplayFile = {
  version: 1, config, result: null,
  events: stream(
    { type: 'narrate', key: 'game_start', text: '欢迎。' }, { type: 'phase', phase: 'dawn' },
    { type: 'night_result', deaths: [] }, turn(2), { type: 'self_explode', seat: 2 },
    { type: 'death', seat: 2, cause: 'explode' }, { type: 'phase', phase: 'over' },
    { type: 'game_over', winner: 'good', reason: '胜方,"好人"\n请看战报。', roles: [] },
  ),
  media: { 1: { durationMs: 1100 }, 3: { durationMs: 200 }, 4: { durationMs: 100 },
    5: { durationMs: 50 }, 6: { durationMs: 50 }, 7: { durationMs: 1000 }, 8: { durationMs: 1000 } },
};
const input = { replay, view: 'god', timebase: 'replay' } as const;

function checkSrt(text: string) {
  const cues = text.trimEnd().split('\n\n').map((entry) => entry.split('\n'));
  const timing = /^(\d{2,}:\d{2}:\d{2},\d{3}) --> (\d{2,}:\d{2}:\d{2},\d{3})$/;
  let previous = '';
  for (const [i, [sequence, line, ...body]] of cues.entries()) {
    expect(sequence).toBe(String(i + 1));
    expect(line).toMatch(timing);
    const [, start, end] = line.match(timing)!;
    expect(start >= previous).toBe(true);
    expect(end >= start).toBe(true);
    expect(body.every(Boolean) && body.length > 0).toBe(true);
    previous = start;
  }
  return cues;
}

it('导出章节时开局固定，同秒只保留最高分', () => {
  expect(formatExport('chapters', input)).toEqual({ filename: `月夜议会-${board.name}-20261209-1423-chapters.txt`,
    mime: 'text/plain', text: '00:00:00 开局\n00:00:01 2号狼人自爆\n' });
  const immediate = { ...replay, media: {} };
  expect(formatExport('chapters', { ...input, replay: immediate }).text).toBe('00:00:00 开局\n');
});

it('CSV 包含 BOM、标题行、毫秒时间、秒数和按规则转义的文本', () => {
  const { filename, mime, text } = formatExport('csv', input);
  expect(filename).toBe(`月夜议会-${board.name}-20261209-1423-csv.csv`);
  expect(mime).toBe('text/csv');
  expect(text).toBe('\ufeff开始,结束,时长秒,第几天,类型,评分,标题,说明,座位\r\n'
    + '00:00:01.100,00:00:01.300,0.200,1,peaceful_night,2,平安夜,昨夜无人出局。,\r\n'
    + '00:00:01.300,00:00:01.500,0.200,1,self_explode,5,2号狼人自爆,2号在自己的发言轮次自爆。,2\r\n'
    + '00:00:01.500,00:00:03.500,2.000,1,game_over,3,好人胜利,"胜方,""好人""\n请看战报。",\r\n');
});

it('片段标记 SRT 有两行说明，小于两秒的片段延长', () => {
  const { filename, mime, text } = formatExport('srt', input);
  expect(filename).toBe(`月夜议会-${board.name}-20261209-1423-srt.srt`);
  expect(mime).toBe('application/x-subrip');
  expect(checkSrt(text)).toEqual([
    ['1', '00:00:01,100 --> 00:00:03,100', '★★ 平安夜', '昨夜无人出局。'],
    ['2', '00:00:01,300 --> 00:00:03,300', '★★★★★ 2号狼人自爆', '2号在自己的发言轮次自爆。'],
    ['3', '00:00:01,500 --> 00:00:03,500', '★★★ 好人胜利', '胜方,"好人" 请看战报。'],
  ]);
});

it('悬念视角用范围内公开事件的时间，隐藏整段和解说区间不作片段边界', () => {
  const partial: ReplayFile = { ...replay, events: [event(1, deal(5, 'werewolf'), 0, 'god'),
    event(2, vote('sheriff', { kind: 'chosen', seat: 5 }), 1, 'god'),
    event(3, { type: 'narrate', key: 'sheriff_result', text: '警长竞选结果公布。' }),
    event(4, { type: 'sheriff_result', sheriff: 5, reason: 'elected' }),
    event(5, { type: 'night_result', deaths: [] }, 2, 'god'),
  ], media: { 2: { durationMs: 1000 }, 3: { durationMs: 1500 }, 4: { durationMs: 1000 } },
  commentary: [{ line: { id: 'c1', cue: { kind: 'sheriff', day: 1, seq: 4 }, afterSeq: 4, vis: 'public',
    text: '已有警长。' }, media: { durationMs: 500 } }] };
  const { text } = formatExport('csv', { ...input, replay: partial, view: 'audience' });
  expect(text).toContain('00:00:00.000,00:00:02.500,2.500,1,sheriff_elected,2,5号当选警长,5号获得警徽。,5');
  expect(text).not.toContain('狼人');
  expect(text).not.toContain('平安夜');
});

const dialogue: ReplayFile = { ...replay, events: [event(1, { type: 'narrate', key: 'night_start', text: '天黑了。' }),
  event(2, { type: 'wolf_chat', seat: 5, round: 1, text: '听我的。' }, 1, 'wolves'), event(3, speech(3, '先听后验。你们说。')),
  event(4, { type: 'thought', seat: 3, about: 'speech', text: '这是独白。' }, 1, 'god'),
  event(5, speech(3, '过。')), event(6, { type: 'phase', phase: 'vote' })],
media: { 1: { durationMs: 400 }, 2: { durationMs: 1000, captions: [{ startMs: 100, endMs: 900, text: '听我的。' }] },
  3: { durationMs: 1000, captions: [{ startMs: 100, endMs: 400, text: '先听后验。' }, { startMs: 450, endMs: 950, text: '你们说。' }] },
  4: { durationMs: 100 }, 5: { durationMs: 400, captions: [] } },
commentary: [{ line: { id: 'c1', cue: { kind: 'discussion', day: 1, seq: 3 }, afterSeq: 3, vis: 'public',
  text: '轮到解说。' }, media: { durationMs: 600, captions: [{ startMs: 200, endMs: 500, text: '轮到解说。' }] } },
{ line: { id: 'c2', cue: { kind: 'vote', day: 1, seq: 5 }, afterSeq: 5, vis: 'god', text: '上帝私密解说。' }, media: { durationMs: 100 } }] };

it('逐句字幕含发言、旁白、夜聊和解说，并过滤私密内容', () => {
  const god = formatExport('subtitles', { ...input, replay: dialogue });
  expect(god.filename).toBe(`月夜议会-${board.name}-20261209-1423-subtitles.srt`);
  expect(god.mime).toBe('application/x-subrip');
  expect(checkSrt(god.text)).toEqual([
    ['1', '00:00:00,000 --> 00:00:00,400', '法官：天黑了。'],
    ['2', '00:00:00,500 --> 00:00:01,300', '5号：听我的。'],
    ['3', '00:00:01,500 --> 00:00:01,800', '3号 阿哲：先听后验。'],
    ['4', '00:00:01,850 --> 00:00:02,350', '3号 阿哲：你们说。'],
    ['5', '00:00:02,600 --> 00:00:02,900', '解说：轮到解说。'],
    ['6', '00:00:03,100 --> 00:00:03,500', '3号 阿哲：过。'],
    ['7', '00:00:03,500 --> 00:00:03,600', '解说：上帝私密解说。'],
  ]);
  const audience = formatExport('subtitles', { ...input, replay: dialogue, view: 'audience' });
  expect(checkSrt(audience.text).map(([, , body]) => body)).toEqual([
    '法官：天黑了。', '3号 阿哲：先听后验。', '3号 阿哲：你们说。', '解说：轮到解说。', '3号 阿哲：过。',
  ]);
});

it('直播快进对每句发言和解说应用各自的时长比例', () => {
  const live = { ...dialogue, airedAt: { 1: 0, 2: 600, 3: 2000, 4: 2800, 5: 3000, 6: 3000 },
    commentaryAiredAt: { c1: 2500 } };
  const { text } = formatExport('subtitles', { replay: live, timebase: 'live', view: 'audience' });
  expect(checkSrt(text)).toEqual([
    ['1', '00:00:00,000 --> 00:00:00,400', '法官：天黑了。'],
    ['2', '00:00:02,050 --> 00:00:02,200', '3号 阿哲：先听后验。'],
    ['3', '00:00:02,225 --> 00:00:02,475', '3号 阿哲：你们说。'],
    ['4', '00:00:02,600 --> 00:00:02,750', '解说：轮到解说。'],
    ['5', '00:00:03,000 --> 00:00:03,000', '3号 阿哲：过。'],
  ]);
});

it('缺失直播记录时抛出带中文原因的 ExportError', () => {
  const run = () => formatExport('csv', { ...input, timebase: 'live' });
  expect(run).toThrow(ExportError);
  expect(run).toThrow('这局没有直播时刻记录，请改用回放时间线导出。');
});
