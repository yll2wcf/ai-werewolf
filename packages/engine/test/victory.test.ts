import { getBoard, type BoardDef, type RoleId } from '@ww/shared';
import { expect, it } from 'vitest';
import { play } from './helpers';

function board(roles: RoleId[]): BoardDef {
  return { ...getBoard('quick6'), id: '测试板子', roles, playerCount: roles.length };
}

it.each([
  ['屠边民灭', 'slaughter_side', ['werewolf', 'villager', 'seer'], 2, 'wolf'],
  ['屠边神灭', 'slaughter_side', ['werewolf', 'villager', 'seer'], 3, 'wolf'],
  ['屠边原无神职', 'slaughter_side', ['werewolf', 'villager'], null, 'draw'],
  ['屠边原无平民', 'slaughter_side', ['werewolf', 'seer'], null, 'draw'],
  ['屠城好人多于狼', 'slaughter_all', ['werewolf', 'villager', 'villager', 'seer'], 2, 'draw'],
  ['屠城狼好人数相等', 'slaughter_all', ['werewolf', 'werewolf', 'villager', 'villager', 'seer'], 3, 'wolf'],
  ['屠城好人全灭', 'slaughter_all', ['werewolf', 'villager'], 2, 'wolf'],
  ['屠城持平但女巫还有毒药', 'slaughter_all', ['werewolf', 'villager', 'witch'], 2, 'draw'],
  ['屠城持平但猎人在场', 'slaughter_all', ['werewolf', 'villager', 'hunter'], 2, 'draw'],
] satisfies [string, 'slaughter_side' | 'slaughter_all', RoleId[], number | null, string][])(
  '%s：按原板子的角色类别和存活情况判定',
  async (_, winRule, roles, target, winner) => {
    const game = await play(board(roles), { winRule }, (req) => {
      if (req.kind === 'wolf_kill') return { target };
    });
    expect(game.result.winner).toBe(winner);
    expect(game.events.slice(-3).map(({ type }) => type)).toEqual(['phase', 'narrate', 'game_over']);
    expect(game.of('game_over')[0]).toMatchObject({ day: 1, winner });
    expect(game.of('phase', 2)).toEqual([]);
  },
);

it('屠城持平时女巫用最后的毒药换掉末狼，好人胜', async () => {
  const game = await play(board(['werewolf', 'villager', 'witch']), { winRule: 'slaughter_all', maxDays: 2 }, (req) => {
    if (req.kind === 'wolf_kill') return { target: req.day === 1 ? 2 : 3 };
    if (req.kind === 'witch_act' && req.day === 2) return { save: false, poison: 1 };
  });
  expect(game.result).toMatchObject({ winner: 'good', days: 2, survivors: [] });
  expect(game.of('phase', 1).map(({ phase }) => phase)).toContain('vote');
});

it('屠城持平时女巫的毒药已用掉，直接判狼胜', async () => {
  const game = await play(board(['werewolf', 'villager', 'villager', 'witch']), { winRule: 'slaughter_all' }, (req) => {
    if (req.kind === 'wolf_kill') return { target: 2 };
    if (req.kind === 'witch_act') return { save: false, poison: 3 };
  });
  expect(game.result).toMatchObject({ winner: 'wolf', days: 1, reason: '狼人数不少于好人数。', survivors: [1, 4] });
});

it('先结算完猎枪和整批出局，双胜条件同时达成时好人优先', async () => {
  const game = await play(board(['werewolf', 'hunter']), { winRule: 'slaughter_all' }, (req) => {
    if (req.kind === 'wolf_kill') return { target: 2 };
    if (req.kind === 'hunter_shoot') return { target: 1 };
  });
  expect(game.result).toMatchObject({ winner: 'good', survivors: [] });
  expect(game.of('death').map(({ seat }) => seat)).toEqual([2, 1]);
  expect(game.of('phase').some(({ phase }) => phase === 'discussion')).toBe(false);
});

it('翻牌白痴仍算存活神职', async () => {
  const game = await play(board(['werewolf', 'villager', 'idiot']), { winRule: 'slaughter_side', maxDays: 2 }, (req) => {
    if (req.kind === 'vote' && req.day === 1 && req.seat !== 3) return { target: 3 };
  });
  expect(game.of('idiot_reveal')).toHaveLength(1);
  expect(game.result).toMatchObject({ winner: 'draw', days: 2, survivors: [1, 2, 3] });
});

it('放逐 PK 无其他投票人时直接无人出局', async () => {
  // 屠边且原板子无神职，1 狼 1 民不会提前结束，才能走到白天平票。
  const game = await play(board(['werewolf', 'villager']), { winRule: 'slaughter_side' }, (req) => {
    if (req.kind === 'vote') return { target: req.candidates[0] };
  });
  expect(game.of('vote').map(({ context }) => context)).toEqual(['exile']);
  expect(game.of('speech').some(({ context }) => context === 'exile_pk')).toBe(false);
  expect(game.requests.some((req) => req.kind === 'vote' && req.context === 'exile_pk')).toBe(false);
  expect(game.result.survivors).toEqual([1, 2]);
});

it('天数上限为零时发牌后平局，未开始第一夜', async () => {
  const game = await play('quick6', { maxDays: 0 });
  expect(game.requests).toEqual([]);
  expect(game.of('phase').map(({ phase }) => phase)).toEqual(['setup', 'over']);
  expect(game.result).toMatchObject({ winner: 'draw', days: 0 });
});
