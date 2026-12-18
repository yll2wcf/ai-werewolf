import type { DecisionRequest, RoleId } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src';
import { parseDecision } from '../src/parse';
import { context, options } from './fixtures';

const base = { id: '脚本测试', day: 1, seat: 3 };
const discussion = { ...base, kind: 'speech', context: 'discussion', maxChars: 180, canExplode: false } as const;

function settings(level: 'basic' | 'random') {
  const opts = options({ provider: null });
  return { ...opts, seat: { ...opts.seat, brain: { kind: 'scripted' as const, level } } };
}

function generatedRequests(): [DecisionRequest, RoleId][] {
  let value = 8231;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
  return Array.from({ length: 200 }, (_, i) => {
    const req = { ...base, day: 1 + Math.floor(random() * 5), id: `脚本请求${i}` };
    const candidates = [1, 2, 4, 5, 6, 7, 8].filter(() => random() < 0.55);
    const victim = random() < 0.5 ? 7 : null;
    const contexts: [DecisionRequest, RoleId][] = [
      [{ ...req, kind: 'wolf_chat', candidates, round: i % 3 + 1, teammates: [5, 8] }, 'werewolf'],
      [{ ...req, kind: 'wolf_kill', candidates, teammates: [5, 8] }, 'werewolf'],
      [{ ...req, kind: 'guard_protect', candidates, lastProtected: 10 }, 'guard'],
      [{ ...req, kind: 'witch_act', victim, canSave: victim !== null && random() < 0.5, canPoison: random() < 0.5, poisonCandidates: candidates }, 'witch'],
      [{ ...req, kind: 'seer_check', candidates: candidates.length ? candidates : [1] }, 'seer'],
      [{ ...req, kind: 'sheriff_run' }, 'villager'],
      [{ ...req, kind: 'sheriff_withdraw', candidates }, 'seer'],
      [{ ...discussion, ...req, canExplode: random() < 0.5, maxChars: 1 + Math.floor(random() * 160) }, 'werewolf'],
      [{ ...req, kind: 'vote', context: random() < 0.5 ? 'exile_pk' : 'sheriff_pk', candidates }, 'villager'],
      [{ ...req, kind: 'hunter_shoot', candidates }, 'hunter'],
      [{ ...req, kind: 'speech_order' }, 'idiot'],
      [{ ...req, kind: 'badge_pass', candidates }, 'seer'],
    ];
    return contexts[i % contexts.length];
  });
}

describe('规则 Bot', () => {
  it.each(['basic', 'random'] as const)('%s 对全部 12 种决策的 200 个随机请求合法且可复现', async (level) => {
    const opts = settings(level);
    const agents = [createAgent(opts), createAgent(opts)];
    const diversity = new Set<string>();
    for (const [req, role] of generatedRequests()) {
      const ctx = context(role, [], role === 'werewolf' ? [5, 8] : []);
      const [a, b] = await Promise.all(agents.map((agent) => agent.decide(req, ctx)));
      const { meta, ...answer } = a;
      const { meta: _otherMeta, ...repeated } = b;
      expect(meta).toMatchObject({ model: expect.stringContaining('规则 Bot'), latencyMs: expect.any(Number) });
      expect(answer).toEqual(repeated);
      const parsed = parseDecision(JSON.stringify({ ...answer, thought: '测试', notes: '' }), req, opts.speechMaxChars);
      if ('target' in answer) expect(parsed.response.target).toBe(answer.target);
      if (req.kind === 'speech' && (req.maxChars ?? 0) >= 30 && answer.speech) diversity.add(answer.speech);
    }
    expect(diversity.size).toBeGreaterThan(1);
  });

  it('预言家查验新目标，报出全部查验，按查杀归票并给金水传徽', async () => {
    const bot = createAgent(settings('basic'));
    const ctx = context('seer', [
      { day: 1, vis: { seats: [3] }, type: 'seer_check', seat: 3, target: 7, result: 'wolf' },
      { day: 2, vis: { seats: [3] }, type: 'seer_check', seat: 3, target: 5, result: 'good' },
    ]);
    await expect(bot.decide({ ...base, kind: 'seer_check', candidates: [5, 6, 7] }, ctx)).resolves.toMatchObject({ target: 6 });
    const speech = await bot.decide({ ...discussion, day: 2 }, ctx);
    expect(speech.speech).toContain('查验7号是狼人');
    expect(speech.speech).toContain('查验5号是好人');
    await expect(bot.decide({ ...base, kind: 'vote', context: 'exile', candidates: [5, 7, 9] }, ctx)).resolves.toMatchObject({ target: 7 });
    await expect(bot.decide({ ...base, kind: 'badge_pass', candidates: [5, 7, 9] }, ctx)).resolves.toMatchObject({ target: 5 });
  });

  it('好人根据公开查杀行动，狼人优先刀预言家并避免给队友放逐票', async () => {
    const bot = createAgent(settings('basic'));
    const event = { day: 1, vis: 'public', type: 'speech', context: 'discussion', seat: 6, text: '我是预言家，查验7号是狼人。昨夜查验5号是好人。' } as const;
    await expect(bot.decide({ ...base, kind: 'witch_act', victim: 3, canSave: true, canPoison: true, poisonCandidates: [5, 7, 8] }, context('witch', [event])))
      .resolves.toMatchObject({ save: true, poison: null });
    await expect(bot.decide({ ...base, day: 2, kind: 'witch_act', victim: 3, canSave: false, canPoison: true, poisonCandidates: [5, 7, 8] }, context('witch', [event])))
      .resolves.toMatchObject({ save: false, poison: 7 });
    await expect(bot.decide({ ...base, kind: 'hunter_shoot', candidates: [5, 7, 8] }, context('hunter', [event])))
      .resolves.toMatchObject({ target: 7 });
    await expect(bot.decide({ ...base, kind: 'hunter_shoot', candidates: [5] }, context('hunter', [event])))
      .resolves.toMatchObject({ target: null });
    await expect(bot.decide({ ...base, day: 2, kind: 'guard_protect', lastProtected: 4, candidates: [5, 6, 7] }, context('guard', [event])))
      .resolves.toMatchObject({ target: 6 });
    await expect(bot.decide({ ...base, day: 2, kind: 'guard_protect', lastProtected: 6, candidates: [5, 6] }, context('guard', [event])))
      .resolves.toMatchObject({ target: 5 });
    await expect(bot.decide({ ...base, kind: 'vote', context: 'exile', candidates: [5, 7, 8] }, context('villager', [event])))
      .resolves.toMatchObject({ target: 7 });
    await expect(bot.decide({ ...base, kind: 'wolf_kill', candidates: [3, 5, 6, 7, 8], teammates: [5, 7] }, context('werewolf', [event], [5, 7])))
      .resolves.toMatchObject({ target: 6 });
    await expect(bot.decide({ ...base, kind: 'vote', context: 'exile', candidates: [5, 7, 8] }, context('werewolf', [event], [5, 7])))
      .resolves.toMatchObject({ target: 8 });
  });
});
