import { readFileSync } from 'node:fs';
import { runGame } from '@ww/engine';
import { BOARDS, randomLegalResponse, type GameEvent, type ReplayFile } from '@ww/shared';
import { expect, it } from 'vitest';
import { detectHighlights, formatExport, highlightsFor } from '../src';

const fixture = new URL('./fixtures/0fa57599-2015-41b3-ba43-61799158f105.json', import.meta.url);
const sample: Pick<ReplayFile, 'config' | 'events' | 'media' | 'result'> = JSON.parse(readFileSync(fixture, 'utf8'));

it('真实十二人局识别警上悍跳、警长当选和猎人开枪', () => {
  expect(Object.keys(sample).sort()).toEqual(['config', 'events', 'media', 'result']);
  const clips = detectHighlights(sample.events);
  expect(clips).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'fake_seer', day: 1, seats: [5], startSeq: 69, endSeq: 71, score: 5 }),
    expect.objectContaining({ kind: 'sheriff_elected', day: 1, seats: [3], startSeq: 92, endSeq: 94, score: 2 }),
    expect.objectContaining({ kind: 'hunter_shot', day: 3, seats: [9, 10], startSeq: 286, endSeq: 288, score: 5 }),
  ]));
  const audience = highlightsFor(clips, 'audience');
  expect(audience.find(({ seats }) => seats[0] === 5)?.title).toBe('5号起跳预言家');
  expect(audience.some(({ kind }) => kind === 'witch_save' || kind === 'god_killed')).toBe(false);
  const chapters = formatExport('chapters', { replay: { ...sample, version: 1 }, timebase: 'replay', view: 'god' }).text;
  expect(chapters).toContain('00:02:35 5号狼人悍跳预言家');
  expect(chapters).toContain('00:03:50 3号当选警长');
  expect(chapters).toContain('00:17:12 9号猎人开枪带走10号');
});

it.each(BOARDS)('$id：50 局随机决策的精彩片段范围合法且编号唯一', async (board) => {
  for (let i = 0; i < 50; i++) {
    const seed = `${board.id}-导演测试-${i}`;
    let state = i + 1;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
    const events: GameEvent[] = [];
    await runGame({ gameId: seed, seed, board, rules: board.rules }, {
      decide: async (request) => randomLegalResponse(request, random),
      emit: async (event) => { events.push(event); },
    });
    for (const input of [events, events.slice(0, Math.floor(random() * events.length))]) {
      const clips = detectHighlights(input);
      const seqs = new Set(input.map(({ seq }) => seq));
      expect(new Set(clips.map(({ id }) => id)).size, seed).toBe(clips.length);
      let previous = 0;
      for (const { startSeq, endSeq } of clips) {
        expect(startSeq, seed).toBeGreaterThanOrEqual(previous);
        expect(endSeq, seed).toBeGreaterThanOrEqual(startSeq);
        expect(seqs.has(startSeq) && seqs.has(endSeq), seed).toBe(true);
        previous = startSeq;
      }
    }
  }
});
