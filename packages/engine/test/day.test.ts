import { reduceEvents } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { play } from './helpers';

describe('警长竞选', () => {
  it('首夜死者可竞选并当选，天亮后移交警徽', async () => {
    const game = await play('classic12_idiot', {}, (req) => {
      if (req.kind === 'wolf_kill') return { target: 5 };
      if (req.kind === 'sheriff_run') return { run: req.seat === 5 };
      if (req.kind === 'badge_pass') return { target: 6 };
      if (req.kind === 'speech_order') return { direction: 'desc' };
    });
    expect(game.of('sheriff_result')[0]).toMatchObject({ sheriff: 5, reason: 'sole' });
    expect(game.of('sheriff_result')[0].seq).toBeLessThan(game.of('night_result')[0].seq);
    const resultNarration = game.of('narrate').find(({ key }) => key === 'sheriff_result')!;
    expect(resultNarration.seq + 1).toBe(game.of('sheriff_result')[0].seq);
    expect(game.of('badge')[0]).toMatchObject({ from: 5, to: 6 });
    expect(game.of('speech_order').find(({ context }) => context === 'discussion')).toMatchObject({
      by: 'sheriff', direction: 'desc', order: [4, 3, 2, 1, 12, 11, 10, 9, 8, 7, 6],
    });
    expect(reduceEvents(game.events).sheriff).toBe(6);
  });

  it('候选人退水后不能投警长票，PK 沿用首轮投票人，再平流失', async () => {
    const game = await play('quick6', { sheriff: true }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat <= 3 };
      if (req.kind === 'sheriff_withdraw') return { withdraw: req.seat === 3 };
      if (req.kind === 'vote' && (req.context === 'sheriff' || req.context === 'sheriff_pk')) {
        return { target: req.seat === 4 ? 1 : req.seat === 5 ? 2 : null };
      }
    });
    expect(game.of('sheriff_withdraw').map(({ seat }) => seat)).toEqual([3]);
    expect(game.of('speech').filter(({ context }) => context === 'sheriff_pk').map(({ seat }) => seat))
      .toEqual([1, 2]);
    expect(game.of('vote').slice(0, 2).map(({ context, ballots, outcome }) =>
      [context, ballots.map(({ seat }) => seat), outcome])).toEqual([
      ['sheriff', [4, 5, 6], { kind: 'tie', seats: [1, 2] }],
      ['sheriff_pk', [4, 5, 6], { kind: 'none' }],
    ]);
    expect(game.of('sheriff_result')[0]).toMatchObject({ sheriff: null, reason: 'tie' });
    expect(reduceEvents(game.events).badgeLost).toBe(true);
  });

  it('警长 PK 唯一最高票当选', async () => {
    const game = await play('quick6', { sheriff: true }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat <= 2 };
      if (req.kind === 'vote' && req.context === 'sheriff') {
        return { target: req.seat === 3 ? 1 : req.seat === 4 ? 2 : null };
      }
      if (req.kind === 'vote' && req.context === 'sheriff_pk') return { target: 2 };
    });
    expect(game.of('sheriff_result')[0]).toMatchObject({ sheriff: 2, reason: 'elected' });
  });

  it.each([
    ['全员上警', 'no_voter'], ['无人上警', 'no_candidate'],
    ['全员退水', 'no_candidate'], ['警下全弃', 'tie'],
  ] as const)('%s时失去警徽', async (scenario, reason) => {
    const game = await play('quick6', { sheriff: true }, (req) => {
      if (req.kind === 'sheriff_run') {
        return { run: scenario === '全员上警' || (scenario !== '无人上警' && req.seat <= 2) };
      }
      if (req.kind === 'sheriff_withdraw') return { withdraw: scenario === '全员退水' };
    });
    expect(game.of('sheriff_result')[0]).toMatchObject({ sheriff: null, reason });
    expect(game.of('vote').filter(({ context }) => context === 'sheriff_pk')).toHaveLength(0);
    expect(reduceEvents(game.events).badgeLost).toBe(true);
  });

  it('警上首爆顺延，次日再爆警徽流失，无遗言但首夜猎人能开枪', async () => {
    const game = await play('classic12_idiot', { maxDays: 3, lastWordsNights: 3 }, (req) => {
      if (req.kind === 'wolf_kill') return { target: req.day === 1 ? 11 : req.day === 2 ? 6 : null };
      if (req.kind === 'sheriff_run') return { run: req.seat === req.day };
      if (req.kind === 'speech' && req.context === 'sheriff_campaign') return { speech: '自爆。', explode: true };
      if (req.kind === 'hunter_shoot') return { target: 5 };
    });
    expect(game.of('self_explode').map(({ day, seat }) => [day, seat])).toEqual([[1, 1], [2, 2]]);
    expect(game.of('sheriff_signup').map(({ day, candidates }) => [day, candidates]))
      .toEqual([[1, [1]], [1, []], [2, [2]]]);
    expect(game.of('sheriff_result')).toHaveLength(1);
    expect(game.of('sheriff_result')[0]).toMatchObject({ day: 2, sheriff: null, reason: 'exploded' });
    expect(game.of('hunter_shot')[0]).toMatchObject({ day: 1, seat: 11, target: 5 });
    expect(game.of('speech').filter(({ context }) => context === 'last_words')).toEqual([]);
    expect(game.of('phase').filter(({ day, phase }) => day < 3 && ['discussion', 'vote'].includes(phase))).toEqual([]);
    expect(game.requests.some(({ kind, day, seat }) => kind === 'sheriff_run' && day === 2 && seat === 1)).toBe(false);
  });

  it('自刀又在警上自爆时只出局一次', async () => {
    const game = await play('quick6', { sheriff: true }, (req) => {
      if (req.kind === 'wolf_kill') return { target: 1 };
      if (req.kind === 'sheriff_run') return { run: req.seat === 1 };
      if (req.kind === 'speech' && req.context === 'sheriff_campaign') return { speech: '自爆。', explode: true };
    });
    expect(game.of('death').map(({ seat, cause }) => [seat, cause])).toEqual([[1, 'explode']]);
    expect(game.of('night_result')[0].deaths).toEqual([1]);
  });
});

describe('白天发言和放逐', () => {
  it.each([true, false])('有警长为 %s 时，1.5 票规则改变放逐结果', async (sheriff) => {
    const game = await play('quick6', { sheriff }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat === 5 };
      if (req.kind === 'vote' && req.context === 'exile') {
        return { target: req.seat === 5 ? 1 : req.seat === 3 ? 2 : null };
      }
    });
    const [round] = game.of('vote').filter(({ context }) => context === 'exile');
    expect(round.tally).toEqual([{ target: 1, votes: sheriff ? 1.5 : 1 }, { target: 2, votes: 1 }]);
    expect(round.outcome).toEqual(sheriff ? { kind: 'chosen', seat: 1 } : { kind: 'tie', seats: [1, 2] });
    expect(game.of('death').map(({ seat }) => seat)).toEqual(sheriff ? [1] : []);
  });

  it('白痴翻牌免死、保留警徽，仍发言但不能投票或被投', async () => {
    const game = await play('classic12_idiot', { maxDays: 2 }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat === 12 };
      if (req.kind === 'vote' && req.context === 'exile' && req.day === 1) {
        return { target: req.seat === 12 ? null : 12 };
      }
    });
    expect(game.of('idiot_reveal')[0]).toMatchObject({ seat: 12, day: 1 });
    expect(game.of('death')).toEqual([]);
    expect(game.of('badge')).toEqual([]);
    expect(game.requests).toContainEqual(expect.objectContaining({
      kind: 'speech', day: 2, seat: 12, context: 'discussion',
    }));
    expect(game.requests).toContainEqual(expect.objectContaining({ kind: 'speech_order', day: 2, seat: 12 }));
    expect(game.requests.filter((req) => req.kind === 'vote' && req.day === 2).every(
      (req) => req.kind === 'vote' && req.seat !== 12 && !req.candidates.includes(12),
    )).toBe(true);
    expect(game.requests.some((req) => req.kind === 'speech' && req.context === 'last_words')).toBe(false);
    expect(reduceEvents(game.events).sheriff).toBe(12);
    expect(game.result.survivors).toContain(12);
  });

  it.each([true, false])('放逐 PK 是否选出唯一最高票为 %s', async (chosen) => {
    const game = await play('quick6', {}, (req) => {
      if (req.kind === 'vote' && req.context === 'exile') {
        return { target: req.seat === 3 ? 1 : req.seat === 4 ? 2 : null };
      }
      if (req.kind === 'vote' && req.context === 'exile_pk') return { target: chosen || req.seat % 2 ? 1 : 2 };
    });
    expect(game.of('speech_order').find(({ context }) => context === 'exile_pk')?.order).toEqual([1, 2]);
    const [, pk] = game.of('vote');
    expect(pk.ballots.map(({ seat }) => seat)).toEqual([3, 4, 5, 6]);
    expect(pk.outcome).toEqual(chosen ? { kind: 'chosen', seat: 1 } : { kind: 'none' });
    expect(game.of('death').map(({ seat }) => seat)).toEqual(chosen ? [1] : []);
  });

  it('全员平票、无人可复投时跳过放逐 PK', async () => {
    const game = await play('quick6', {}, (req) => {
      if (req.kind === 'vote' && req.context === 'exile') {
        // 存活玩家依次投下一位，形成环，每人一票全员平票（含残局 1 对 1 互投）。
        return { target: req.candidates.find((seat) => seat > req.seat) ?? req.candidates[0] };
      }
    });
    expect(game.of('vote').some(({ context }) => context === 'exile_pk')).toBe(false);
    expect(game.of('speech_order').some(({ context }) => context === 'exile_pk')).toBe(false);
    expect(game.of('speech').some(({ context }) => context === 'exile_pk')).toBe(false);
    expect(game.of('narrate').some(({ key }) => key === 'vote_pk')).toBe(false);
    expect(game.of('death').some(({ cause }) => cause === 'exile')).toBe(false);
  });

  it('猎人被放逐时可开枪，被枪带走的警长先留遗言再撕徽', async () => {
    const game = await play('classic12_idiot', { lastWordsNights: 0 }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat === 5 };
      if (req.kind === 'vote' && req.context === 'exile' && req.seat !== 11) return { target: 11 };
      if (req.kind === 'hunter_shoot') return { target: 5 };
    });
    expect(game.of('death').map(({ seat, cause }) => [seat, cause])).toEqual([[11, 'exile'], [5, 'shot']]);
    const words = game.of('speech').filter(({ context }) => context === 'last_words');
    expect(words.map(({ seat }) => seat)).toEqual([11, 5]);
    expect(game.of('badge')[0]).toMatchObject({ from: 5, to: null });
    expect(game.of('badge')[0].seq).toBeGreaterThan(words[1].seq);
    expect(reduceEvents(game.events).badgeLost).toBe(true);
  });

  it('警长自爆后移交警徽，当天跳过投票', async () => {
    const game = await play('quick6', { sheriff: true, maxDays: 2 }, (req) => {
      if (req.kind === 'sheriff_run') return { run: req.seat === 1 };
      if (req.kind === 'speech' && req.context === 'discussion' && req.seat === 1) {
        return { speech: '自爆。', explode: true };
      }
      if (req.kind === 'badge_pass') return { target: 3 };
    });
    expect(game.of('self_explode', 1)).toHaveLength(1);
    expect(game.of('vote', 1)).toHaveLength(0);
    expect(game.of('badge', 1)[0]).toMatchObject({ from: 1, to: 3 });
    expect(game.requests).toContainEqual(expect.objectContaining({ kind: 'speech_order', day: 2, seat: 3 }));
    expect(game.of('speech').filter(({ context }) => context === 'last_words')).toEqual([]);
  });

  it('无警长时发言从最小夜间死者的后一位开始', async () => {
    const game = await play('quick6', {}, (req) => {
      if (req.kind === 'wolf_kill') return { target: 4 };
      if (req.kind === 'witch_act') return { save: false, poison: 2 };
    });
    expect(game.of('night_result')[0].deaths).toEqual([2, 4]);
    expect(game.of('speech_order')[0]).toMatchObject({ by: 'system', direction: 'asc', order: [3, 5, 6, 1] });
  });
});
