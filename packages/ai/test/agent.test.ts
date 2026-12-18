import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentTrace, DecisionRequest } from '@ww/shared';
import { createAgent } from '../src';
import type { Completion, ProviderAdapter } from '../src/providers/common';
import { context, options, profile } from './fixtures';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<ProviderAdapter['complete']>() }));
vi.mock('../src/providers', () => ({ createProvider: () => ({ complete }) }));

const req: DecisionRequest = { id: '测试投票', kind: 'vote', context: 'exile', day: 1, seat: 3, candidates: [1, 7] };
const json = (target: number, notes = '明天听7号改票理由。') => JSON.stringify({ target, thought: '我先看归票。', notes });
afterEach(() => complete.mockReset());

describe('代理调度', () => {
  it('垃圾响应重试一次后用规则 Bot，追踪原文、诊断和代打标记', async () => {
    complete.mockResolvedValueOnce('完全没有 JSON').mockResolvedValueOnce(json(99));
    const onTrace = vi.fn<(trace: AgentTrace) => void>();
    const result = await createAgent(options({ onTrace })).decide(req, context('villager'));
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1][0].user).toContain('上次未通过：输出缺少完整的 JSON 对象');
    expect([1, 7]).toContain(result.target);
    expect(result.meta).toMatchObject({ fallback: true, error: expect.stringContaining('合法座位'), model: '测试模型', latencyMs: expect.any(Number) });
    expect(onTrace.mock.calls.map(([t]) => t)).toMatchObject([
      { seat: 3, requestId: req.id, kind: 'vote', provider: 'test', rawOutput: '完全没有 JSON', ok: false, fallback: false },
      { seat: 3, requestId: req.id, rawOutput: json(99), ok: false, fallback: true },
    ]);
  });

  it('重试成功后只把最新备忘留在座位内部，日志回调失败也能落票', async () => {
    complete.mockRejectedValueOnce(new Error('暂时不可用')).mockResolvedValueOnce(json(7)).mockResolvedValueOnce(json(1, ''));
    const onTrace = vi.fn(() => { throw new Error('日志设备无法写入'); });
    const agent = createAgent(options({ onTrace }));
    const ctx = context('villager');
    const result = await agent.decide(req, ctx);
    expect(result).toMatchObject({ target: 7, thought: '我先看归票。', meta: { model: '测试模型', latencyMs: expect.any(Number) } });
    expect(result).not.toHaveProperty('notes');
    expect(result.meta?.fallback).toBeUndefined();
    await expect(agent.decide({ ...req, id: '第二次' }, ctx)).resolves.toMatchObject({ target: 1 });
    const calls = complete.mock.calls.map(([call]: [Completion]) => call);
    expect(calls[1].user).toContain('暂时不可用');
    expect(calls[2].user).toContain('明天听7号改票理由。');
    expect(calls[2].system).toBe(calls[0].system);
    expect(onTrace).toHaveBeenCalledTimes(3);
  });

  it('中止后立即返回合法代打，并跳过已失效的模型尝试', async () => {
    const controller = new AbortController();
    controller.abort('中止测试');
    const onTrace = vi.fn();
    const result = await createAgent(options({ onTrace })).decide(req, { ...context('villager'), signal: controller.signal });
    expect(complete).not.toHaveBeenCalled();
    expect([1, 7]).toContain(result.target);
    expect(result.meta).toMatchObject({ fallback: true, error: '请求已中止' });
    expect(onTrace).toHaveBeenCalledOnce();
  });

  it('缺少模型档案和真人座位在构造时明确报错', () => {
    expect(() => createAgent(options({ provider: null }))).toThrow(/没有配置模型/u);
    const opts = options({ provider: profile() });
    expect(() => createAgent({ ...opts, seat: { ...opts.seat, brain: { kind: 'human' } } })).toThrow(/真人座位/u);
  });
});
