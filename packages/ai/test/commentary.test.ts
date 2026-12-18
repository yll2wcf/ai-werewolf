import { readFileSync, writeFileSync } from 'node:fs';
import { getBoard, type CommentaryCue, type CommentatorOptions, type GameEvent, type NewGameEvent } from '@ww/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCommentator } from '../src/index';
import { buildUser, commentarySchema } from '../src/commentary/prompt';
import { profile } from './fixtures';

const board = getBoard('quick6');
const seats = ['老陈', '小满', '阿哲', '翠花', '云舟', '秦娘'].map((name, index) => ({
  seat: index + 1, name, modelLabel: index % 2 ? 'DeepSeek' : 'Qwen 3.8',
}));
const nightScene: NewGameEvent[] = [
  { day: 0, vis: 'public', type: 'game_start', boardId: board.id, playerCount: board.playerCount, roles: board.roles, rules: board.rules },
  { day: 0, vis: { seats: [1] }, type: 'deal', seat: 1, role: 'seer', teammates: [] },
  { day: 0, vis: { seats: [2] }, type: 'deal', seat: 2, role: 'villager', teammates: [] },
  { day: 0, vis: { seats: [3] }, type: 'deal', seat: 3, role: 'werewolf', teammates: [5] },
  { day: 0, vis: { seats: [4] }, type: 'deal', seat: 4, role: 'witch', teammates: [] },
  { day: 0, vis: { seats: [5] }, type: 'deal', seat: 5, role: 'werewolf', teammates: [3] },
  { day: 0, vis: { seats: [6] }, type: 'deal', seat: 6, role: 'villager', teammates: [] },
  { day: 0, vis: 'public', type: 'phase', phase: 'setup' },
  { day: 1, vis: 'public', type: 'phase', phase: 'night' },
  { day: 1, vis: 'wolves', type: 'wolf_chat', seat: 3, round: 1, text: '刀2号，我明天给6号发金水。' },
  { day: 1, vis: 'wolves', type: 'wolf_kill', votes: [{ seat: 3, target: 2 }, { seat: 5, target: 2 }], target: 2 },
  { day: 1, vis: { seats: [4] }, type: 'witch_info', seat: 4, victim: 2 },
  { day: 1, vis: { seats: [4] }, type: 'witch_act', seat: 4, saved: null, poisoned: null },
  { day: 1, vis: { seats: [1] }, type: 'seer_check', seat: 1, target: 3, result: 'wolf' },
  { day: 1, vis: 'god', type: 'night_resolve', wolfTarget: 2, guarded: null, saved: null, poisoned: null, deaths: [{ seat: 2, cause: 'wolf' }] },
  { day: 1, vis: 'public', type: 'phase', phase: 'dawn' },
  { day: 1, vis: 'public', type: 'night_result', deaths: [2] },
];
const voteScene: NewGameEvent[] = [
  { day: 1, vis: 'public', type: 'death', seat: 2, cause: 'night' },
  { day: 1, vis: 'god', type: 'thought', seat: 3, about: 'speech', text: '先用金水拉住6号，别让他去信1号。' },
  { day: 1, vis: 'public', type: 'speech', seat: 3, context: 'discussion', text: '我验了6号，是好人。' },
  { day: 1, vis: 'public', type: 'speech', seat: 1, context: 'discussion', text: '3号这张牌我验过，是查杀。' },
  { day: 1, vis: 'public', type: 'speech', seat: 6, context: 'discussion', text: '3号给我发金水，可没说为什么验我。这票我跟1号。' },
  { day: 1, vis: 'public', type: 'vote', context: 'exile', ballots: [
    { seat: 1, target: 3, weight: 1 }, { seat: 3, target: 1, weight: 1 }, { seat: 4, target: 3, weight: 1 },
    { seat: 5, target: 1, weight: 1 }, { seat: 6, target: 3, weight: 1 },
  ], tally: [{ target: 3, votes: 3 }, { target: 1, votes: 2 }], outcome: { kind: 'chosen', seat: 3 } },
];

const sequence = (events: NewGameEvent[]): GameEvent[] => events.map((event, index) => ({ ...event, seq: index + 1 }));
const godEvents = sequence([...nightScene, ...voteScene]);
const publicEvents = godEvents.filter((event) => event.vis === 'public' && event.seq <= nightScene.length);
const voteCue = { kind: 'vote', seq: godEvents.length, day: 1 } satisfies CommentaryCue;
const nightCue = { kind: 'night_recap', seq: nightScene.length, day: 1 } satisfies CommentaryCue;
const chat = (content: string) => Response.json({ choices: [{ message: { content } }] });
const sample = '这张票投进了狼窝。';

function setup(overrides: Partial<CommentatorOptions> = {}) {
  const trace = vi.fn<NonNullable<CommentatorOptions['onTrace']>>();
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => chat(JSON.stringify({ line: sample })));
  vi.stubGlobal('fetch', fetchMock);
  const commentator = createCommentator({ board, rules: board.rules, seats, provider: profile(),
    perspective: 'god', maxChars: 70, onTrace: trace, ...overrides });
  function messages() {
    const { messages } = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: { content: string }[] };
    return { system: messages[0].content, user: messages[1].content };
  }
  return { commentator, trace, fetchMock, messages };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('渡鸦解说员', () => {
  it.each([
    ['清除格式、表情、动作和首尾引号', 70, '“**这票绝了！**（拍桌）😲”', '这票绝了！'],
    ['优先截在完整句末', 8, '这票绝了！后面还有很多字。', '这票绝了！'],
    ['轻微超长也优先截在完整句末', 8, '这票绝了！谁能想到', '这票绝了！'],
    ['模型版本号的小数点不算句末', 10, '这票狠！Qwen 3.8 都没想到。', '这票狠！'],
    ['没有句末就按上限截断', 5, '这个票型真的很危险', '这个票型真'],
  ])('%s', async (_label, maxChars, line, expected) => {
    const { commentator, fetchMock, trace, messages } = setup({ maxChars });
    const raw = `\x60\x60\x60json\n${JSON.stringify({ line })}\n\x60\x60\x60`;
    fetchMock.mockResolvedValueOnce(chat(raw));
    await expect(commentator.comment(voteCue, godEvents, [])).resolves.toBe(expected);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledExactlyOnceWith({ cue: voteCue, ok: true, latencyMs: expect.any(Number),
      promptChars: messages().system.length + messages().user.length, rawOutput: raw, error: undefined });
  });

  it.each([
    ['HTTP 报错', () => new Response('请求失败', { status: 500 }), [], 'HTTP 500'],
    ['无效 JSON', () => chat('这个票型要变天。'), [], 'JSON'],
    ['line 不是字符串', () => chat('{"line":5}'), [], 'line 必须是字符串'],
    ['清洗后为空', () => chat('{"line":"（笑）😲"}'), [], '清理后为空'],
    ['与较早的解说重复', () => chat(JSON.stringify({ line: `“**${sample}**”` })), [sample, '甲', '乙', '丙', '丁', '戊'], '重复'],
  ] as const)('%s时返回空值且不重试', async (_label, response, previous, error) => {
    const { commentator, fetchMock, trace } = setup();
    fetchMock.mockResolvedValueOnce(response());
    await expect(commentator.comment(voteCue, godEvents, [...previous])).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false, error: expect.stringContaining(error) }));
  });

  it.each([[90_000, 30_000], [10_000, 10_000], [undefined, 30_000]])('档案超时 %s 采用 %s 毫秒的单次截止时间', async (configured, timeoutMs) => {
    vi.useFakeTimers();
    const { commentator, fetchMock, trace } = setup({ provider: profile({ timeoutMs: configured }) });
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = commentator.comment(voteCue, godEvents, []);
    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
    expect(trace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(trace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false, error: expect.stringContaining(`超时（${timeoutMs} 毫秒）`) }));
  });

  it('调用前已经中止时跳过模型并记录一次', async () => {
    const { commentator, fetchMock, trace } = setup();
    await expect(commentator.comment(voteCue, godEvents, [], AbortSignal.abort('fake-test-key'))).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false, promptChars: 0, error: '请求已中止' }));
  });

  it('模型调用中止后立即返回空值，即使接口忽略中止信号', async () => {
    const { commentator, fetchMock, trace } = setup();
    const controller = new AbortController();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = commentator.comment(voteCue, godEvents, [], controller.signal);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    controller.abort('fake-test-key');
    await expect(pending).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(trace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false, error: '请求已中止' }));
  });

  it('拒绝结构化输出的 HTTP 400 也不触发适配器补发', async () => {
    const provider = profile({ jsonMode: 'json_schema', extraBody: { response_format: { type: 'json_schema' }, top_p: 0.8 } });
    const { commentator, fetchMock, trace } = setup({ provider });
    fetchMock.mockResolvedValueOnce(new Response('不支持 response_format', { status: 400 }));
    await expect(commentator.comment(voteCue, godEvents, [])).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false, error: expect.stringContaining('HTTP 400') }));
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).not.toHaveProperty('response_format');
    expect(body.top_p).toBe(0.8);
    expect(provider.jsonMode).toBe('json_schema');
    expect(provider.extraBody).toHaveProperty('response_format');
  });

  it('追踪回调抛错时仍返回解说词', async () => {
    const onTrace = vi.fn(() => { throw new Error('无法记录日志'); });
    const { commentator } = setup({ onTrace });
    await expect(commentator.comment(voteCue, godEvents, [])).resolves.toBe(sample);
    expect(onTrace).toHaveBeenCalledTimes(1);
  });

  it('原始输出和错误追踪均隐藏密钥', async () => {
    const { commentator, fetchMock, trace } = setup();
    fetchMock.mockResolvedValueOnce(new Response('令牌 fake-test-key 无效', { status: 401 }))
      .mockResolvedValueOnce(chat('无效的纯文本 fake-test-key'));
    await expect(commentator.comment(voteCue, godEvents, [])).resolves.toBeNull();
    await expect(commentator.comment(voteCue, godEvents, [])).resolves.toBeNull();
    expect(trace.mock.calls[0][0].error).toContain('HTTP 401：令牌 [已隐去] 无效');
    expect(trace.mock.calls[1][0].rawOutput).toBe('无效的纯文本 [已隐去]');
    expect(JSON.stringify(trace.mock.calls)).not.toContain('fake-test-key');
  });
});

describe('解说提示词', () => {
  it.each([
    { file: 'commentary-god-vote.txt', perspective: 'god', cue: voteCue, events: godEvents, previous: ['这局有两组同模型对座。', '首夜解药没动。'] },
    { file: 'commentary-public-night.txt', perspective: 'public', cue: nightCue, events: publicEvents, previous: ['同款模型分坐两边，先看看两边怎么起手。'] },
  ] as const)('生成完整样例 $file', async ({ file, perspective, cue, events, previous }) => {
    const { commentator, messages } = setup({ perspective });
    await expect(commentator.comment(cue, events, [...previous])).resolves.toBe(sample);
    const { system, user } = messages();
    expect(system).toContain('1号老陈（Qwen 3.8）');
    expect(system).toContain('无警长竞选');
    expect(system).toContain('存活狼不少于好人');
    expect(user).toContain('存活：1号、3号、4号、5号、6号');
    expect(user).toContain('出局：2号');
    if (perspective === 'public') {
      expect(system).not.toContain('上帝视角');
      expect(system).toContain('我怀疑');
      for (const text of ['身份', '夜聊', '内心独白', '查验', '真实死因', '刀2号']) expect(user).not.toContain(text);
      expect(user).toContain('天亮死讯：2号出局');
    } else {
      expect(system).toContain('上帝视角');
      for (const text of ['1号是预言家', '刀2号，我明天给6号发金水', '先用金水拉住6号', '5号→1号', '2号（狼刀）', '狼队2人，好人3人']) {
        expect(user).toContain(text);
      }
    }
    const sampleText = `系统提示\n\n${system}\n\n用户提示\n\n${user}\n\n输出约束\n\n${JSON.stringify(commentarySchema, null, 2)}\n`;
    const path = new URL(`./__samples__/${file}`, import.meta.url);
    if (process.env.WW_UPDATE_AI_SAMPLES === '1') writeFileSync(path, sampleText);
    expect(readFileSync(path, 'utf8')).toBe(sampleText);
  });

  it('长记录保留最近两天的发言原文，早期保留票型、出局和身份', () => {
    const old: NewGameEvent = { type: 'speech', context: 'discussion', seat: 1, vis: 'public', day: 1, text: '早期发言' + '甲'.repeat(290) };
    const events = sequence([...nightScene, ...Array.from({ length: 55 }, () => old), ...voteScene,
      { ...old, day: 2, text: '第二天完整原话。' }, { ...old, day: 3, text: '第三天开头，' + '乙'.repeat(240) + '第三天末尾。' },
    ]);
    const user = buildUser('god', { kind: 'discussion', day: 3, seq: events.length }, events, ['最早一句', '甲', '乙', '丙', '丁', '最新一句']);
    for (const text of ['第二天完整原话。', '第三天开头，', '1号→3号', '1号是预言家', '夜间出局及真实死因：2号（狼刀）', '- 最新一句']) {
      expect(user).toContain(text);
    }
    for (const text of ['早期发言', '第三天末尾', '狼队刀票', '内心独白', '最早一句']) expect(user).not.toContain(text);
    expect(user).toContain('不要重复这些内容和句式');
  });
});
