import type { EventMedia, GameEvent, PlaybackState } from '@ww/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseDuration } from '../src/pacing';
import { Presenter } from '../src/presenter';

const turn = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'turn', seat: 1, context: 'discussion' });
const speech = (seq: number): GameEvent => ({ seq, day: 1, vis: 'public', type: 'speech', seat: 1, context: 'discussion', text: '过。' });
const audio = { durationMs: 500, audioUrl: '/tts/tts.mp3', captions: [{ text: '过。', startMs: 0, endMs: 500 }] };
const settle = () => vi.advanceTimersByTimeAsync(0);

function fixture(prepare = vi.fn<(event: GameEvent) => Promise<EventMedia | undefined>>().mockResolvedValue(audio)) {
  const events: { seq: number; media: EventMedia; replay: EventMedia }[] = [];
  const playback: PlaybackState[] = [];
  const presenter = new Presenter({
    prepare, voiceWolfChat: true,
    onEvent: (event, media, replay) => events.push({ seq: event.seq, media, replay }),
    onPlayback: (state) => playback.push(state),
  });
  return { presenter, prepare, events, playback };
}

describe('演出队列', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('瞬时事件立即给引擎放行，计时事件只在开演时放行，逻辑最多领先一个计时事件', async () => {
    const { presenter, events, prepare } = fixture();
    const engineProgress: number[] = [];
    const engine = (async () => {
      for (const event of [speech(1), turn(2), speech(3), turn(4), speech(5)]) {
        await presenter.enqueue(event);
        engineProgress.push(event.seq);
      }
    })();

    await settle();
    expect(engineProgress).toEqual([1, 2]);
    expect(events.map(({ seq }) => seq)).toEqual([1]);
    expect(prepare.mock.calls.map(([event]) => event.seq)).toEqual([1, 3]);

    await vi.advanceTimersByTimeAsync(999);
    expect(engineProgress).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(1);
    expect(engineProgress).toEqual([1, 2, 3, 4]);
    expect(events.map(({ seq }) => seq)).toEqual([1, 2, 3]);
    expect(prepare.mock.calls.map(([event]) => event.seq)).toEqual([1, 3, 5]);

    await vi.advanceTimersByTimeAsync(1000);
    await engine;
    expect(events.map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 5]);
    const idle = vi.fn();
    void presenter.idle().then(idle);
    await vi.advanceTimersByTimeAsync(999);
    expect(idle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(idle).toHaveBeenCalledOnce();
  });

  it('暂停冻结时间，调速折算剩余时长与下一项的媒体时长，跳过可立即推进', async () => {
    const { presenter, events, playback } = fixture();
    await presenter.enqueue(speech(1));
    const pending = presenter.enqueue(speech(2));
    await vi.advanceTimersByTimeAsync(250);
    presenter.pause();
    presenter.setSpeed(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(events.map(({ seq }) => seq)).toEqual([1]);
    presenter.resume();
    await vi.advanceTimersByTimeAsync(374);
    expect(events.map(({ seq }) => seq)).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(events[1].media).toEqual({ ...audio, durationMs: 500 });
    expect(events[1].replay.durationMs).toBe(1000);
    presenter.pause();
    const instant = presenter.enqueue(turn(3));
    await instant;
    presenter.skip();
    expect(events.map(({ seq }) => seq)).toEqual([1, 2]);
    presenter.resume();
    await presenter.idle();
    presenter.setSpeed(10);
    presenter.setSpeed(0);
    expect(playback).toEqual([
      { paused: true, speed: 1 }, { paused: true, speed: 2 }, { paused: false, speed: 2 },
      { paused: true, speed: 2 }, { paused: false, speed: 2 }, { paused: false, speed: 3 }, { paused: false, speed: 0.5 },
    ]);
    expect(events.map(({ seq }) => seq)).toEqual([1, 2, 3]);
  });

  it('暂停期间仍准备下一项，合成失败后按字数估时', async () => {
    let finish!: (media: EventMedia) => void;
    const pendingAudio = new Promise<EventMedia>((resolve) => { finish = resolve; });
    const { presenter, events, prepare } = fixture(vi.fn().mockReturnValueOnce(pendingAudio).mockRejectedValueOnce(new Error('合成失败')));
    const start = vi.fn();
    void presenter.enqueue(speech(1)).then(start);
    await settle();
    presenter.pause();
    finish(audio);
    await settle();
    expect(start).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
    presenter.resume();
    expect(events).toHaveLength(1);
    void presenter.enqueue(speech(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(events[1].media).toEqual({ durationMs: 1090 });
    presenter.skip();
    await presenter.idle();
  });

  it('零缩放保持广播顺序并等待媒体，停止可以结束未完成的准备', async () => {
    let prepared!: (media: EventMedia) => void;
    const sent: number[] = [];
    const presenter = new Presenter({
      prepare: () => new Promise((resolve) => { prepared = resolve; }),
      scale: 0, voiceWolfChat: false,
      onEvent: (event, media) => { sent.push(event.seq); expect(media.durationMs).toBe(0); },
      onPlayback: () => undefined,
    });
    const started = presenter.enqueue(speech(1));
    await presenter.enqueue(turn(2));
    expect(sent).toEqual([]);
    prepared(audio);
    await started;
    await presenter.idle();
    expect(sent).toEqual([1, 2]);
    const next = presenter.enqueue(speech(3));
    const idle = presenter.idle();
    await settle();
    presenter.stop();
    await Promise.all([next, idle]);
    prepared(audio);
    await settle();
    expect(sent).toEqual([1, 2]);
  });

  it('空上警和私密猎枪为瞬时事件，关闭夜聊播报时使用固定时长', () => {
    expect(baseDuration({ seq: 1, day: 1, vis: 'public', type: 'sheriff_signup', candidates: [] }, true)).toBe(0);
    expect(baseDuration({ seq: 1, day: 1, vis: { seats: [1] }, type: 'hunter_shot', seat: 1, target: null }, true)).toBe(0);
    expect(baseDuration({ seq: 1, day: 1, vis: 'wolves', type: 'wolf_chat', seat: 1, round: 1, text: '过。' }, false, audio)).toBe(1500);
  });
});
