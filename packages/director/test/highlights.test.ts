import type { GameEvent, Highlight } from '@ww/shared';
import { expect, it } from 'vitest';
import { detectHighlights, highlightsFor } from '../src';
import { deal, event, speech, stream, turn, vote } from './events';

const nightResult = { type: 'narrate', key: 'night_result', text: '昨夜的情况是——' } as const;
const wolves = [deal(5, 'werewolf'), deal(6, 'werewolf'), deal(7, 'werewolf')];
const resolved = { type: 'night_resolve', wolfTarget: 3, guarded: null, saved: null, poisoned: null } as const;
type Expected = [Highlight['kind'], number[], number, number, Highlight['score'], boolean];
const summary = (h: Highlight): Expected => [h.kind, h.seats, h.startSeq, h.endSeq, h.score, Boolean(h.public)];

const cases: [string, GameEvent[], Expected[]][] = [
  ['预言家报查杀和狼警上悍跳', stream(
    deal(3, 'seer'), deal(5, 'werewolf'), turn(5, 'sheriff_campaign'),
    { type: 'thought', seat: 5, about: 'speech', text: '抢警徽。' }, speech(5, '我是预言家。', 'sheriff_campaign'),
    turn(3), speech(3, '我才是真预言家。昨晚6号是查杀。'), turn(5), speech(5, '本预言家继续归票。'),
  ), [['fake_seer', [5], 3, 5, 5, true], ['seer_claim', [3], 6, 7, 4, true]]],
  ['预言家只报金水和狼警下悍跳', stream(deal(3, 'seer'), deal(5, 'werewolf'), turn(3),
    speech(3, '我这张预言家验了6号金水。'), turn(5), speech(5, '预言家牌在我这儿。')),
  [['seer_claim', [3], 3, 4, 3, true], ['fake_seer', [5], 5, 6, 4, true]]],
  ['女巫救人与毒狼', stream(deal(5, 'werewolf'),
    { type: 'night_step', step: 'witch', status: 'begin' }, { type: 'witch_act', seat: 1, saved: 9, poisoned: null },
    { type: 'night_step', step: 'witch', status: 'end' }, { type: 'phase', phase: 'night' },
    { type: 'night_step', step: 'witch', status: 'begin' }, { type: 'witch_act', seat: 1, saved: null, poisoned: 5 },
    { type: 'night_step', step: 'witch', status: 'end' }),
  [['witch_save', [1, 9], 2, 4, 3, false], ['witch_poison', [1, 5], 6, 8, 5, false]]],
  ['女巫毒到好人', stream(deal(9, 'hunter'), { type: 'night_step', step: 'witch', status: 'begin' },
    { type: 'witch_act', seat: 1, saved: null, poisoned: 9 }, { type: 'night_step', step: 'witch', status: 'end' }),
  [['witch_poison', [1, 9], 2, 4, 4, false]]],
  ['守卫守中、目标存活', stream({ type: 'night_step', step: 'guard', status: 'begin' },
    { type: 'guard_protect', seat: 2, target: 3 }, { type: 'night_step', step: 'guard', status: 'end' },
    { type: 'night_step', step: 'wolf', status: 'begin' }, { type: 'wolf_kill', target: 3, votes: [] },
    { type: 'night_step', step: 'wolf', status: 'end' }, { ...resolved, guarded: 3, deaths: [] }),
  [['guard_block', [2, 3], 1, 6, 3, false]]],
  ['同守同救导致目标出局', stream({ type: 'guard_protect', seat: 2, target: 3 },
    { type: 'wolf_kill', target: 3, votes: [] },
    { ...resolved, guarded: 3, saved: 3, deaths: [{ seat: 3, cause: 'guard_save_conflict' }] }), []],
  ['平安夜含两侧相邻旁白', stream(nightResult, { type: 'night_result', deaths: [] }, nightResult),
  [['peaceful_night', [], 1, 3, 2, true]]],
  ['双死与神职夜间出局', stream(deal(3, 'seer'), deal(9, 'hunter'),
    { ...resolved, deaths: [{ seat: 3, cause: 'wolf' }, { seat: 9, cause: 'poison' }] },
    { type: 'phase', phase: 'dawn' }, nightResult, { type: 'night_result', deaths: [3, 9] },
    { type: 'death', seat: 3, cause: 'night' }, { type: 'death', seat: 9, cause: 'night' }),
  [['double_death', [3, 9], 5, 6, 4, true], ['god_killed', [3], 6, 7, 4, false], ['god_killed', [9], 6, 8, 3, false]]],
  ['狼当选警长和撕毁警徽', stream(deal(5, 'werewolf'), vote('sheriff', { kind: 'tie', seats: [3, 5] }),
    vote('sheriff_pk', { kind: 'chosen', seat: 5 }), { type: 'sheriff_result', sheriff: 5, reason: 'elected' },
    { type: 'narrate', key: 'badge', text: '5号撕毁警徽。' }, { type: 'badge', from: 5, to: null }),
  [['sheriff_elected', [5], 3, 4, 4, true], ['badge_lost', [5], 5, 6, 3, true]]],
  ['唯一候选人自动当选', stream(deal(3, 'seer'), { type: 'sheriff_result', sheriff: 3, reason: 'sole' }),
  [['sheriff_elected', [3], 2, 2, 2, true]]],
  ['竞选失败导致警徽流失', stream({ type: 'narrate', key: 'sheriff_result', text: '警徽流失。' },
    { type: 'sheriff_result', sheriff: null, reason: 'tie' }), [['badge_lost', [], 1, 2, 3, true]]],
  ['平票、半票险胜、放逐与遗言分别成片', stream(...wolves, vote('exile', { kind: 'tie', seats: [3, 5] }),
    { type: 'narrate', key: 'vote_pk', text: '请平票玩家发言。' },
    { type: 'speech_order', context: 'exile_pk', order: [3, 5], direction: 'asc', by: 'system' },
    turn(3, 'exile_pk'), speech(3, '过。', 'exile_pk'), vote('exile_pk', { kind: 'chosen', seat: 5 },
      [{ target: 3, votes: 3 }, { target: 5, votes: 3.5 }]), { type: 'death', seat: 5, cause: 'exile' },
    { type: 'narrate', key: 'last_words', text: '请留遗言。' }, turn(5, 'last_words'), speech(5, '过。', 'last_words')),
  [['tie_vote', [3, 5], 4, 6, 3, true], ['close_vote', [5, 3], 9, 10, 4, true], ['exile_wolf', [5], 9, 13, 4, true]]],
  ['放逐好人且没有遗言', stream(deal(2, 'villager'), deal(3, 'seer'), vote('exile', { kind: 'chosen', seat: 2 }),
    { type: 'death', seat: 2, cause: 'exile' }, { type: 'phase', phase: 'vote' },
    vote('exile', { kind: 'chosen', seat: 3 }), { type: 'death', seat: 3, cause: 'exile' }),
  [['exile_good', [2], 3, 4, 3, true], ['exile_good', [3], 6, 7, 4, true]]],
  ['公开猎人开枪、跳过未公开与放弃开枪', stream({ type: 'hunter_shot', seat: 1, target: null },
    { type: 'role_reveal', seat: 9, role: 'hunter' }, { type: 'hunter_shot', seat: 9, target: 10 },
    { type: 'death', seat: 10, cause: 'shot' }).concat(event(5, { type: 'hunter_shot', seat: 8, target: 2 }, 1, 'god')),
  [['hunter_shot', [9, 10], 2, 4, 5, true]]],
  ['狼在自己发言时自爆', stream(turn(5), speech(5, '我自爆。'), { type: 'self_explode', seat: 5 },
    { type: 'role_reveal', seat: 5, role: 'werewolf' }, { type: 'death', seat: 5, cause: 'explode' }),
  [['self_explode', [5], 1, 5, 5, true]]],
  ['白痴翻牌', stream(vote('exile', { kind: 'chosen', seat: 12 }), { type: 'role_reveal', seat: 12, role: 'idiot' },
    { type: 'idiot_reveal', seat: 12 }), [['idiot_reveal', [12], 1, 3, 4, true]]],
  ['最后一狼后继续、最终结算', stream(...wolves, { type: 'death', seat: 5, cause: 'night' },
    { type: 'death', seat: 6, cause: 'shot' }, { type: 'phase', phase: 'discussion' },
    { type: 'death', seat: 7, cause: 'exile' }, { type: 'phase', phase: 'over' },
    { type: 'narrate', key: 'game_over', text: '游戏结束。' },
    { type: 'game_over', winner: 'good', reason: '狼人全部出局。', roles: [] }),
  [['last_stand', [7], 5, 5, 3, false], ['exile_wolf', [7], 7, 7, 4, true], ['game_over', [], 8, 10, 3, true]]],
  ['仅剩一狼时已分出胜负', stream(deal(5, 'werewolf'), deal(7, 'werewolf'), { type: 'death', seat: 5, cause: 'night' },
    { type: 'phase', phase: 'over' }, { type: 'game_over', winner: 'wolf', reason: '平民全部出局。', roles: [] }),
  [['game_over', [], 4, 5, 3, true]]],
  ['对局未完也识别已发生的片段', stream(...wolves, { type: 'death', seat: 5, cause: 'night' },
    { type: 'death', seat: 6, cause: 'night' }, turn(7), { type: 'self_explode', seat: 7 }),
  [['last_stand', [7], 5, 5, 3, false], ['self_explode', [7], 6, 7, 5, true]]],
];

it.each(cases)('%s', (_, events, expected) => {
  const clips = detectHighlights(events);
  expect(clips.map(summary)).toEqual(expected);
  expect(clips.map(({ id }) => id)).toEqual(clips.map((_, i) => `h${i + 1}`));
  expect(detectHighlights(events)).toEqual(clips);
  for (const clip of clips) {
    expect(clip.title.length).toBeLessThanOrEqual(16);
    expect(clip.detail.length).toBeLessThanOrEqual(40);
    if (clip.public) {
      expect(clip.public.title.length).toBeLessThanOrEqual(16);
      expect(clip.public.detail.length).toBeLessThanOrEqual(40);
    }
  }
});

it.each(['我不是预言家。', '如果我是预言家，那他就只能悍跳。', '若我，5号，是预言家，他就是狼。',
  '假设，我才是预言家。', '他说我是预言家。',
  '4号说：“我是预言家”。', '他问，我是预言家吗？', '我是预言家的话，早就上警了。',
  '请别当成我在说我是预言家。'])('排除否定、假设和转述：%s', (text) => {
  expect(detectHighlights(stream(deal(5, 'werewolf'), turn(5), speech(5, text)))).toEqual([]);
});

it.each(['我是预言家，昨天验出7号是狼。', '我就是真预言家，六号是狼。', '本预言家，查杀：5号。',
  '我，3号，是预言家。首夜验出狼是7号。', '我的底牌是预言家，5号查杀。',
  '预言家牌在我这里，5号是查杀。'])('按座位号识别查杀：%s', (text) => {
  expect(detectHighlights(stream(deal(3, 'seer'), speech(3, text)))[0].score).toBe(4);
});

it('只识别第一次公开认领，并用公开说法替换上帝说法', () => {
  const events = [event(1, deal(5, 'werewolf')), event(2, speech(5, '我是预言家。'), 1, 'god'),
    ...stream(turn(5), speech(5, '我才是预言家。'), { type: 'witch_act', seat: 1, saved: 9, poisoned: null })
      .map((item) => ({ ...item, seq: item.seq + 2 }))];
  const raw = detectHighlights(events);
  expect(raw).toHaveLength(2);
  expect(highlightsFor(raw, 'god')).toEqual(raw);
  const publicClips = highlightsFor(raw, 'audience');
  expect(publicClips).toHaveLength(1);
  expect(publicClips[0]).toMatchObject({ id: 'h1', startSeq: 3, endSeq: 4, title: '5号起跳预言家', kind: 'seer_claim', score: 3 });
  expect(publicClips[0]).not.toHaveProperty('public');
  expect(raw[0]).toHaveProperty('public');
});

it('悬念视角的类型和评分不泄露阵营', () => {
  const exile = (seat: number, role: 'werewolf' | 'seer' | 'villager') => highlightsFor(detectHighlights(stream(
    deal(seat, role), { type: 'death', seat, cause: 'exile' })), 'audience')[0];
  for (const clip of [exile(4, 'werewolf'), exile(4, 'seer'), exile(4, 'villager')]) {
    expect(clip).toMatchObject({ kind: 'exile', score: 3, title: '4号被放逐' });
  }
  const sheriff = (role: 'werewolf' | 'villager') => highlightsFor(detectHighlights(stream(
    deal(5, role), { type: 'sheriff_result', sheriff: 5, reason: 'elected' })), 'audience')[0];
  expect(sheriff('werewolf')).toEqual(sheriff('villager'));
  const claim = (role: 'werewolf' | 'seer') => highlightsFor(detectHighlights(stream(
    deal(3, role), speech(3, '我是预言家，7号查杀。', 'sheriff_campaign'))), 'audience')[0];
  expect(claim('werewolf')).toEqual(claim('seer'));
  expect(claim('seer')).toMatchObject({ kind: 'seer_claim', score: 4 });
});
