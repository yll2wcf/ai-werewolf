import type { CommentaryCue, GameEvent } from '@ww/shared';
import { expect, it } from 'vitest';
import { commentaryCue } from '../src';
import { event, speech, stream, vote } from './events';

const cases: [CommentaryCue['kind'], GameEvent[]][] = [
  ['opening', [event(13, { type: 'phase', phase: 'setup' }, 0)]],
  ['night_recap', stream({ type: 'night_result', deaths: [3] })],
  ['sheriff', stream({ type: 'sheriff_result', sheriff: null, reason: 'no_candidate' })],
  ['discussion', stream(speech(3, '过。'), speech(4, '过。'), { type: 'phase', phase: 'vote' })],
  ['vote', stream(vote('exile', { kind: 'chosen', seat: 3 }))],
  ['vote', stream(vote('exile', { kind: 'none' }))],
  ['vote', stream(vote('exile_pk', { kind: 'none' }))],
  ['moment', stream({ type: 'hunter_shot', seat: 9, target: 10 })],
  ['moment', stream({ type: 'self_explode', seat: 5 })],
  ['moment', stream({ type: 'idiot_reveal', seat: 12 })],
  ['finale', stream({ type: 'game_over', winner: 'good', reason: '狼人全部出局。', roles: [] })],
];

it.each(cases)('识别 %s 切入点', (kind, history) => {
  const current = history.at(-1)!;
  expect(commentaryCue(current, history)).toEqual({ kind, seq: current.seq, day: current.day });
});

it.each([
  ['首轮放逐平票', stream(vote('exile', { kind: 'tie', seats: [2, 3] }))],
  ['警长投票', stream(vote('sheriff', { kind: 'chosen', seat: 2 }))],
  ['当天只有一次讨论发言', [event(1, speech(2, '昨天。')), event(2, speech(3, '警上。', 'sheriff_campaign'), 2),
    event(3, speech(2, '今天。'), 2), event(4, { type: 'phase', phase: 'vote' }, 2)]],
  ['未公开的猎人行动', [event(1, { type: 'hunter_shot', seat: 9, target: 10 }, 3, 'god')]],
  ['猎人放弃开枪', stream({ type: 'hunter_shot', seat: 9, target: null })],
] satisfies [string, GameEvent[]][])('%s不触发解说', (_, history) => {
  expect(commentaryCue(history.at(-1)!, history)).toBeUndefined();
});
