import type { CommentaryCue, GameEvent } from '@ww/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Presenter } from '../src/presenter';

const turn = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'turn', seat: 1, context: 'discussion' });
const speech = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'speech', seat: 1, context: 'discussion', text: '过。' });
const wolfChat = (seq: number): GameEvent => ({ seq, day: 1, vis: 'wolves', type: 'wolf_chat', seat: 1, round: 1, text: '过。' });
const narration = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'narrate', key: 'night_result', text: '天亮了。' });
const gameOver = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'game_over', winner: 'draw', reason: '测试结束', roles: [] });
const cue = (seq: number, kind: CommentaryCue['kind'] = 'night_recap'): CommentaryCue => ({ seq, kind, day: 1 });
const line = { text: '渡鸦解说。', media: { durationMs: 1000 } };
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

function fixture(options: Partial<ConstructorParameters<typeof Presenter>[0]> = {}) {
  const aired: string[] = [];
  const commentary = vi.fn();
  const presenter = new Presenter({
    voiceWolfChat: true, prepare: async () => undefined,
    onEvent: (event) => { aired.push(event.type + event.seq); },
    onCommentary: (cue, text, afterSeq, media, replayMedia) => {
      commentary(cue, text, afterSeq, media, replayMedia);
      aired.push('解说' + cue.seq);
    },
    onPlayback: vi.fn(),
    ...options,
  });
  function offer(point: CommentaryCue) {
    let ready!: (value?: typeof line) => void;
    let signal: AbortSignal | undefined;
    const report = vi.fn();
    const prepared = new Promise<typeof line | undefined>((resolve) => { ready = resolve; });
    presenter.offerCommentary(point, (callSignal) => { signal = callSignal; return prepared; }, report);
    return { ready, report, signal: () => signal };
  }
  return { presenter, aired, commentary, offer };
}

describe('解说演出', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('R1 队列空闲且切入点已经开播时立即插播', async () => {
    const { presenter, aired, commentary, offer } = fixture();
    const pending = offer(cue(1));
    pending.ready(line);
    await advance();
    expect(aired).toEqual([]);
    await presenter.enqueue(turn(1));
    expect(aired).toEqual(['turn1', '解说1']);
    expect(commentary).toHaveBeenCalledWith(cue(1), line.text, 1, line.media, line.media);
    expect(pending.report).toHaveBeenCalledExactlyOnceWith('播出');
    await advance(1000);
    await presenter.idle();
  });

  it.each([speech, wolfChat])('R2 保持法官旁白顺序，然后抢在下一段发言前播出', async (spoken) => {
    const { presenter, aired, offer } = fixture();
    const item = offer(cue(1));
    await presenter.enqueue(narration(1));
    const nextNarration = presenter.enqueue(narration(2));
    const nextSpeech = vi.fn();
    void presenter.enqueue(spoken(3)).then(nextSpeech);
    item.ready(line);
    await advance();
    presenter.skip();
    await nextNarration;
    expect(aired).toEqual(['narrate1', 'narrate2']);
    presenter.skip();
    expect(aired).toEqual(['narrate1', 'narrate2', '解说1']);
    await advance(999);
    expect(nextSpeech).not.toHaveBeenCalled();
    await advance(1);
    expect(nextSpeech).toHaveBeenCalledOnce();
    expect(aired[3]).toBe(spoken(3).type + '3');
    presenter.stop();
  });

  it('R2 生成中可以在等待窗口内赶上，2500 毫秒上限不受倍速或缩放影响', async () => {
    const { presenter, aired, offer } = fixture({ scale: 0.1, speed: 3 });
    const first = offer(cue(1));
    await presenter.enqueue(turn(1));
    const next = presenter.enqueue(speech(2));
    await advance(2400);
    expect(aired).toEqual(['turn1']);
    first.ready(line);
    await advance();
    expect(aired).toEqual(['turn1', '解说1']);
    presenter.skip();
    await next;
    presenter.skip();

    const second = offer(cue(3));
    await presenter.enqueue(turn(3));
    void presenter.enqueue(speech(4));
    await advance(2499);
    expect(aired.at(-1)).toBe('turn3');
    await advance(1);
    expect(aired.at(-1)).toBe('speech4');
    expect(second.signal()?.aborted).toBe(true);
    expect(second.report).toHaveBeenCalledExactlyOnceWith('作废');
    presenter.stop();
  });

  it('R3 发言开播后迟到的解说作废，新切入点也会顶替尚未播出的解说', async () => {
    const { presenter, aired, offer } = fixture({ commentaryWaitMs: 5 });
    const late = offer(cue(1));
    await presenter.enqueue(turn(1));
    void presenter.enqueue(speech(2));
    await advance(5);
    late.ready(line);
    await advance(1500);
    expect(aired).toEqual(['turn1', 'speech2']);
    expect(late.report).toHaveBeenCalledExactlyOnceWith('作废');

    const replaced = offer(cue(3));
    await presenter.enqueue(narration(3));
    replaced.ready(line);
    await advance();
    const newest = offer(cue(4, 'moment'));
    await presenter.enqueue(turn(4));
    newest.ready(line);
    await advance();
    expect(replaced.signal()?.aborted).toBe(true);
    expect(replaced.report).toHaveBeenCalledExactlyOnceWith('作废');
    presenter.skip();
    expect(aired).toEqual(['turn1', 'speech2', 'narrate3', 'turn4', '解说4']);
    presenter.stop();
  });

  it('R4 终局事件之后播解说，收尾等到它播完', async () => {
    const { presenter, aired, offer } = fixture();
    await presenter.enqueue(narration(1));
    const finale = offer(cue(2, 'finale'));
    await presenter.enqueue(gameOver(2));
    const done = vi.fn();
    void presenter.finish().then(done);
    await advance();
    expect(aired).toEqual(['narrate1']);
    presenter.skip();
    expect(aired).toEqual(['narrate1', 'game_over2']);
    await advance(19_999);
    expect(done).not.toHaveBeenCalled();
    finale.ready(line);
    await advance();
    expect(aired).toEqual(['narrate1', 'game_over2', '解说2']);
    await advance(999);
    expect(done).not.toHaveBeenCalled();
    await advance(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it('R4 最多等待二十秒，结束后丢弃迟到解说', async () => {
    const { presenter, aired, offer } = fixture();
    const finale = offer(cue(1, 'finale'));
    await presenter.enqueue(gameOver(1));
    const done = vi.fn();
    void presenter.finish().then(done);
    await advance(19_999);
    expect(done).not.toHaveBeenCalled();
    await advance(1);
    expect(done).toHaveBeenCalledOnce();
    expect(finale.report).toHaveBeenCalledExactlyOnceWith('作废');
    expect(finale.signal()?.aborted).toBe(true);
    finale.ready(line);
    await advance();
    expect(aired).toEqual(['game_over1']);
  });

  it('空解说或生成异常不阻塞结束，中止时取消所有待播解说', async () => {
    const { presenter, aired, offer } = fixture({ finaleWaitMs: 10 });
    await presenter.enqueue(turn(1));
    const failed = vi.fn();
    presenter.offerCommentary(cue(1), async () => { throw new Error('合成失败'); }, failed);
    await advance();
    expect(failed).toHaveBeenCalledExactlyOnceWith('失败');
    const empty = offer(cue(2, 'finale'));
    await presenter.enqueue(gameOver(2));
    const finished = presenter.finish();
    empty.ready();
    await finished;
    expect(empty.report).toHaveBeenCalledExactlyOnceWith('失败');
    const aborted = offer(cue(3));
    await advance();
    presenter.stop();
    expect(aborted.signal()?.aborted).toBe(true);
    expect(aborted.report).toHaveBeenCalledExactlyOnceWith('作废');
    expect(aired).toEqual(['turn1', 'game_over2']);
  });

  it('暂停冻结解说，调速只换算剩余演出时间，跳过立刻放行', async () => {
    const { presenter, aired, commentary, offer } = fixture({ scale: 0.5, speed: 2 });
    const first = offer(cue(1));
    await presenter.enqueue(turn(1));
    first.ready(line);
    await advance(100);
    expect(commentary).toHaveBeenCalledWith(cue(1), line.text, 1, { durationMs: 250 }, { durationMs: 1000 });
    const start = vi.fn();
    void presenter.enqueue(speech(2)).then(start);
    presenter.pause();
    presenter.setSpeed(3);
    await advance(1000);
    expect(start).not.toHaveBeenCalled();
    presenter.resume();
    await advance(99);
    expect(start).not.toHaveBeenCalled();
    await advance(1);
    expect(start).toHaveBeenCalledOnce();
    presenter.skip();

    const second = offer(cue(3));
    await presenter.enqueue(turn(3));
    second.ready(line);
    await advance();
    void presenter.enqueue(speech(4));
    await advance();
    expect(aired.at(-1)).toBe('解说3');
    presenter.skip();
    expect(aired.at(-1)).toBe('speech4');
    presenter.stop();
  });
});
