import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgent, testProvider } from '../src/index';
import { createProvider } from '../src/providers';
import { strictObject } from '../src/providers/common';
import { context, options, profile } from './fixtures';

const schema = strictObject({ target: { type: ['integer', 'null'] } });
const request = { system: '规则', user: '本次任务', schema, timeoutMs: 1000 };
const chat = (content: unknown) => Response.json({ choices: [{ message: { content, reasoning_content: '不要把推理混进响应' } }] });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('HTTP 模型适配', () => {
  it('发送 Chat Completions 请求并按顺序拼接文本块', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(chat([
      { type: 'text', text: '{"target":' }, { type: 'reasoning', text: '忽略' }, { text: '7' }, '}',
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createProvider(profile({ temperature: 0.9, maxTokens: 432, extraBody: { top_p: 0.8 }, jsonMode: 'json_schema' }));
    await expect(adapter.complete(request)).resolves.toBe('{"target":7}');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.test/v1/chat/completions');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer fake-test-key' }, signal: expect.any(AbortSignal) });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: '测试模型', messages: [{ role: 'system', content: '规则' }, { role: 'user', content: '本次任务' }],
      temperature: 0.9, max_tokens: 432, top_p: 0.8,
      response_format: { type: 'json_schema', json_schema: { name: 'werewolf_decision', schema, strict: true } },
    });
  });

  it('400 表明 response_format 不受支持时立即降级并复用结果', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('不支持 response_format', { status: 400 }))
      .mockImplementation(async () => chat('{"target":null}'));
    vi.stubGlobal('fetch', fetchMock);
    const shared = profile({ jsonMode: 'json_object' });
    await createProvider({ ...shared }).complete(request);
    await createProvider(shared).complete(request);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0].response_format).toEqual({ type: 'json_object' });
    for (const body of bodies.slice(1)) {
      expect(body).not.toHaveProperty('response_format');
      expect(body).not.toHaveProperty('max_tokens');
      expect(body).not.toHaveProperty('temperature');
    }
  });

  it('HTTP 错误包含状态和有限正文，并对密钥脱敏', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('fake-test-key ' + '甲'.repeat(300) + '超出显示边界', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await testProvider(profile());
    expect(result).toMatchObject({ ok: false, latencyMs: expect.any(Number), error: expect.stringContaining('HTTP 401：[已隐去]') });
    expect(result.error).not.toMatch(/fake-test-key|超出显示边界/u);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['https://example.test/gateway/', 'https://example.test/gateway/v1/'])('拼接 Anthropic 地址 %s，按块读取文本', async (baseURL) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      content: [{ type: 'thinking', thinking: '忽略' }, { type: 'text', text: '甲' }, { type: 'text', text: '乙' }],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createProvider(profile({ kind: 'anthropic', baseURL }));
    await expect(adapter.complete(request)).resolves.toBe('甲乙');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.test/gateway/v1/messages');
    expect(init?.headers).toMatchObject({ 'x-api-key': 'fake-test-key', 'anthropic-version': '2023-06-01' });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: '测试模型', system: '规则', messages: [{ role: 'user', content: '本次任务' }], max_tokens: 1024,
    });
  });

  it('被限流（429）或临时过载（503）时等一会儿重发，不算作失败', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('请求太频繁', { status: 429 }))
      .mockResolvedValueOnce(new Response('过载', { status: 503, headers: { 'Retry-After': '2' } }))
      .mockImplementation(async () => chat('{"target":3}'));
    vi.stubGlobal('fetch', fetchMock);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0); // 去掉错峰用的随机量，间隔才能精确断言
    try {
      const answer = createProvider(profile()).complete({ ...request, timeoutMs: 60_000 });
      await vi.advanceTimersByTimeAsync(900);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(200); // 第一次重发：默认间隔 1 秒
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1800);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(300); // 第二次重发：按接口给的 Retry-After 等 2 秒
      await expect(answer).resolves.toBe('{"target":3}');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally { random.mockRestore(); }
  });

  it('一直被限流时重发有上限，最后报出 429；等待期间超时照常中止', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => new Response('fake-test-key 请求太频繁', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    const failed = expect(createProvider(profile()).complete({ ...request, timeoutMs: 60_000 })).rejects.toThrow(/HTTP 429：\[已隐去\] 请求太频繁/u);
    await vi.advanceTimersByTimeAsync(20_000);
    await failed;
    expect(fetchMock).toHaveBeenCalledTimes(5);

    fetchMock.mockClear();
    const timedOut = expect(createProvider(profile()).complete({ ...request, timeoutMs: 3000 })).rejects.toThrow('模型调用超时（3000 毫秒）');
    await vi.advanceTimersByTimeAsync(3100);
    await timedOut;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('429 说的是额度用完或服务被暂停时不重发，立刻报出原因', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => new Response(
      '{"error":{"code":"SetLimitExceeded","message":"Your account has reached the set usage limit, and the model service has been paused."}}', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(createProvider(profile()).complete({ ...request, timeoutMs: 60_000 })).rejects.toThrow(/HTTP 429：.*SetLimitExceeded/u);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('问候语仅保留首句，使用独立的 60 秒超时', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(chat('{"greeting":"各位晚上好！祝大家玩得开心。"}'))
      .mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    await expect(testProvider(profile())).resolves.toMatchObject({ ok: true, sample: '各位晚上好！' });
    vi.useFakeTimers();
    const completion = testProvider(profile({ timeoutMs: 10 }));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(completion).resolves.toMatchObject({ ok: false, error: expect.stringContaining('60000 毫秒') });
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
  });

  it('接口忽略中止信号时，代理仍在两次超时后代打', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const agent = createAgent(options({ provider: profile({ timeoutMs: 50 }) }));
    const response = agent.decide({ kind: 'seer_check', seat: 3, id: '超时', day: 1, candidates: [7] }, context('seer'));
    await vi.advanceTimersByTimeAsync(100);
    await expect(response).resolves.toMatchObject({ target: 7, meta: { fallback: true, error: expect.stringContaining('超时') } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
  });
});
