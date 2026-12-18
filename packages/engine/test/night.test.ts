import { NARRATION } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { play } from './helpers';

describe('夜间技能和天亮结算', () => {
  it.each([true, false])('同守同救开关为 %s', async (guardSaveConflict) => {
    const game = await play('classic12_guard', { guardSaveConflict, sheriff: false }, (req) => {
      if (req.kind === 'guard_protect' || req.kind === 'wolf_kill') return { target: 5 };
      if (req.kind === 'witch_act') return { save: true, poison: null };
    });
    expect(game.of('night_resolve')[0]).toMatchObject({
      guarded: 5, saved: 5, deaths: guardSaveConflict ? [{ seat: 5, cause: 'guard_save_conflict' }] : [],
    });
    expect(game.result.survivors.includes(5)).toBe(!guardSaveConflict);
    if (guardSaveConflict) {
      const [dawn] = game.of('phase').filter(({ phase }) => phase === 'dawn');
      expect(game.of('death')[0]).toMatchObject({ cause: 'night', seat: 5, seq: dawn.seq + 3 });
    }
  });

  it('守卫不能连守，空守后可重新守护同一个人', async () => {
    const game = await play('classic12_guard', { sheriff: false, maxDays: 3 }, (req) => {
      if (req.kind === 'guard_protect') return { target: req.day === 2 ? null : 12 };
    });
    const choices = game.requests.filter((req) => req.kind === 'guard_protect');
    expect(choices.map(({ lastProtected }) => lastProtected)).toEqual([null, 12, null]);
    expect(choices.map(({ candidates }) => candidates.includes(12))).toEqual([true, false, true]);
    expect(game.of('guard_protect').map(({ target }) => target)).toEqual([12, null, 12]);

    const illegal = await play('classic12_guard', { sheriff: false, maxDays: 2 }, (req) => {
      if (req.kind === 'guard_protect') return { target: 12 };
    });
    expect(illegal.of('guard_protect', 2)[0].target).not.toBe(12);
  });

  it.each([
    ['never', 1, false], ['never', 2, false],
    ['first_night', 1, true], ['first_night', 2, false],
    ['always', 1, true], ['always', 2, true],
  ] as const)('女巫自救规则 %s，第 %i 夜可用为 %s', async (witchSelfSave, attackedDay, allowed) => {
    const game = await play('quick6', { witchSelfSave, maxDays: Math.max(attackedDay, 2) }, (req) => {
      if (req.kind === 'wolf_kill') return { target: req.day === attackedDay ? 6 : null };
      if (req.kind === 'witch_act') return { save: req.day === attackedDay, poison: null };
    });
    expect(game.requests).toContainEqual(expect.objectContaining({
      kind: 'witch_act', day: attackedDay, victim: 6, canSave: allowed,
    }));
    expect(game.of('witch_act', attackedDay)[0].saved).toBe(allowed ? 6 : null);
    expect(game.result.survivors.includes(6)).toBe(allowed);
  });

  it('双药同晚优先用解药，之后不再告知刀口，毒药仍能用一次', async () => {
    const game = await play('quick6', { maxDays: 3 }, (req) => {
      if (req.kind === 'wolf_kill') return { target: req.day === 1 ? 3 : null };
      if (req.kind === 'witch_act') return { save: true, poison: req.day === 3 ? 2 : 1 };
    });
    expect(game.of('witch_info').map(({ day, victim }) => [day, victim])).toEqual([[1, 3]]);
    expect(game.of('witch_act').map(({ saved, poisoned }) => [saved, poisoned]))
      .toEqual([[3, null], [null, 1], [null, null]]);
    expect(game.requests.filter((req) => req.kind === 'witch_act').map(
      ({ victim, canSave, canPoison }) => [victim, canSave, canPoison],
    )).toEqual([[3, true, true], [null, false, true], [null, false, false]]);
  });

  it.each([
    [[9, 5, 6, 5], 5],
    [[null, 6, 5, null], 6],
    [[5, 6, 6, 5], 5],
    [[null, null, null, null], null],
    [[1, 1, 1, 1], 1],
  ] as const)('狼票 %j 的最终刀口为 %s', async (votes, target) => {
    const game = await play('classic12_guard', { sheriff: false, wolfChatRounds: 2 }, (req) => {
      if (req.kind === 'wolf_kill') return { target: votes[req.seat - 1] };
    });
    expect(game.of('wolf_kill')[0]).toMatchObject({
      votes: votes.map((choice, i) => ({ seat: i + 1, target: choice })), target,
    });
    expect(game.of('wolf_chat').map(({ seat, round }) => [round, seat]))
      .toEqual([[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2], [2, 3], [2, 4]]);
  });

  it('中刀又中毒的猎人只出局一次，守卫挡不住毒', async () => {
    const game = await play('classic12_guard', { sheriff: false }, (req) => {
      if (req.kind === 'wolf_kill' || req.kind === 'guard_protect') return { target: 11 };
      if (req.kind === 'witch_act') return { save: false, poison: 11 };
    });
    expect(game.of('night_resolve')[0].deaths).toEqual([{ seat: 11, cause: 'poison' }]);
    expect(game.of('death').map(({ seat }) => seat)).toEqual([11]);
    expect(game.requests.some(({ kind }) => kind === 'hunter_shoot')).toBe(false);
    expect(game.of('role_reveal')).toEqual([]);
  });

  it.each([false, true])('猎人因同守同救 %s 出局仍可开枪', async (conflict) => {
    const game = await play('classic12_guard', { sheriff: false }, (req) => {
      if (req.kind === 'wolf_kill') return { target: 11 };
      if (req.kind === 'guard_protect') return { target: conflict ? 11 : null };
      if (req.kind === 'witch_act') return { save: conflict, poison: null };
      if (req.kind === 'hunter_shoot') return { target: 1 };
    });
    expect(game.of('night_resolve')[0].deaths).toEqual([
      { seat: 11, cause: conflict ? 'guard_save_conflict' : 'wolf' },
    ]);
    expect(game.of('death').map(({ seat, cause }) => [seat, cause])).toEqual([[11, 'night'], [1, 'shot']]);
    expect(game.of('speech').filter(({ context }) => context === 'last_words').map(({ seat }) => seat)).toEqual([11, 1]);
    expect(game.of('hunter_shot')[0]).toMatchObject({ seat: 11, target: 1, vis: 'public' });
  });

  it('猎人放弃开枪时不公开技能或身份', async () => {
    const game = await play('standard9', {}, (req) => {
      if (req.kind === 'wolf_kill') return { target: 9 };
    });
    expect(game.of('hunter_shot')[0]).toMatchObject({ seat: 9, target: null, vis: { seats: [9] } });
    expect(game.of('role_reveal')).toEqual([]);
    expect(game.of('narrate').some(({ key }) => key === 'hunter_shoot')).toBe(false);
  });

  it('只留首夜遗言，已出局角色保留固定夜间旁白', async () => {
    const game = await play('classic12_guard', { sheriff: false, maxDays: 3 }, (req) => {
      if (req.kind === 'wolf_kill') return { target: req.day === 1 ? 10 : req.day === 2 ? 6 : null };
    });
    expect(game.of('speech').filter(({ context }) => context === 'last_words').map(({ day, seat }) => [day, seat]))
      .toEqual([[1, 10]]);
    expect(game.requests.filter(({ kind }) => kind === 'witch_act').map(({ day }) => day)).toEqual([1]);
    expect(game.of('narrate').filter(({ key }) => key === 'witch_open').map(({ text }) => text))
      .toEqual(Array(3).fill(NARRATION.witch_open));
    expect(game.of('night_step', 3).map(({ step, status }) => [step, status])).toEqual([
      ['guard', 'begin'], ['guard', 'end'], ['wolf', 'begin'], ['wolf', 'end'],
      ['witch', 'begin'], ['witch', 'end'], ['seer', 'begin'], ['seer', 'end'],
    ]);
  });
});
