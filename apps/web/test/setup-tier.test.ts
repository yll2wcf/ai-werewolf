import type { ProviderProfile } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { drawRoster, tierGroups } from '../src/lobby/setupConfig';

const profile = (id: string, tier?: ProviderProfile['tier']): ProviderProfile =>
  ({ id, name: id, kind: 'openai', model: id, label: id, enabled: true, tier });

describe('开局页的价位分组', () => {
  it('按 省钱档 / 高配档 / 其他 分组，空的组不出现', () => {
    const groups = tierGroups([profile('gpt'), profile('pro', 'premium'), profile('flash', 'budget'), profile('lite', 'budget')]);
    expect(groups.map(([title, entries]) => [title, entries.map((entry) => entry.id)])).toEqual([
      ['省钱档', ['flash', 'lite']], ['高配档', ['pro']], ['其他', ['gpt']],
    ]);
    expect(tierGroups([profile('a'), profile('b')]).map(([title]) => title)).toEqual(['其他']);
  });

  it('大乱斗只从给定的模型里抽：够多时座位不重样，不够时轮着用', () => {
    const pool = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => profile(id, 'budget'));
    const six = drawRoster(pool, 6).map((entry) => entry.id);
    expect(new Set(six).size).toBe(6);
    const twelve = drawRoster(pool.slice(0, 5), 12).map((entry) => entry.id);
    expect(twelve).toHaveLength(12);
    expect(new Set(twelve)).toEqual(new Set(['a', 'b', 'c', 'd', 'e']));
    const counts = twelve.reduce<Record<string, number>>((all, id) => ({ ...all, [id]: (all[id] ?? 0) + 1 }), {});
    expect(Math.max(...Object.values(counts)) - Math.min(...Object.values(counts))).toBeLessThanOrEqual(1);
    expect(drawRoster([], 6)).toEqual([]);
  });
});
