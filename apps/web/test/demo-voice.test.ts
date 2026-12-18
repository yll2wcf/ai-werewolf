import { NARRATOR_VOICE, type EventMedia, type VoiceConfig } from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import { makeDemo, voiceDemo, type Synthesize } from '../src/sources/demo';

const spoken = (type: string) => type === 'speech' || type === 'wolf_chat' || type === 'narrate';
const fake = (text: string, voice: VoiceConfig): EventMedia => ({
  audioUrl: `/tts/${voice.voiceId}-${Array.from(text).length}.mp3`, durationMs: 1000 + Array.from(text).length * 200,
  captions: [{ text, startMs: 0, endMs: 900 }],
});

describe('演示局配音', () => {
  it('旁白用法官的声音、发言和夜聊用座位人设的声音；同一句话只合成一次', async () => {
    const { game, events, media } = await makeDemo('classic12_idiot', 'moon-council');
    const synthesize = vi.fn<Synthesize>(async (text, voice) => fake(text, voice));
    const progress = vi.fn();
    const voiced = await voiceDemo(game, events, media, synthesize, undefined, progress);

    const lines = events.filter((event) => spoken(event.type));
    expect(voiced).toBe(lines.length);
    for (const event of lines) {
      if (event.type !== 'speech' && event.type !== 'wolf_chat' && event.type !== 'narrate') continue;
      const voice = event.type === 'narrate' ? NARRATOR_VOICE : game.seats.find((seat) => seat.seat === event.seat)!.voice;
      expect(media[event.seq]).toEqual(fake(event.text, voice));
    }
    // 没有台词的事件不受影响
    const silent = events.filter((event) => !spoken(event.type));
    expect(silent.every((event) => media[event.seq].audioUrl === undefined)).toBe(true);

    const keys = synthesize.mock.calls.map(([text, voice]) => JSON.stringify([voice, text]));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeLessThan(lines.length);
    expect(progress).toHaveBeenLastCalledWith(keys.length, keys.length);
  });

  it('个别句子合成失败时保持无声、沿用估算时长，其余照常配音', async () => {
    const { game, events, media } = await makeDemo('quick6', 'moon-council');
    const estimated = structuredClone(media);
    const broken = events.find((event) => event.type === 'speech')!;
    const text = broken.type === 'speech' ? broken.text : '';
    let calls = 0;
    const voiced = await voiceDemo(game, events, media, async (line, voice) => {
      calls++;
      if (line === text) throw new Error('语音合成失败');
      return fake(line, voice);
    });
    expect(media[broken.seq]).toEqual(estimated[broken.seq]);
    expect(voiced).toBeGreaterThan(0);
    expect(voiced).toBeLessThan(events.filter((event) => spoken(event.type)).length);
    expect(calls).toBeGreaterThan(3);
  });

  it('服务端连不上时很快放弃：演示保持原样，不会把每一句都等一遍', async () => {
    const { game, events, media } = await makeDemo('classic12_idiot', 'moon-council');
    const estimated = structuredClone(media);
    const synthesize = vi.fn<Synthesize>(async () => { throw new Error('无法连接服务端'); });
    expect(await voiceDemo(game, events, media, synthesize)).toBe(0);
    expect(media).toEqual(estimated);
    expect(synthesize.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('离开页面（信号中止）后不再合成，也不再改动时间线', async () => {
    const { game, events, media } = await makeDemo('quick6', 'moon-council');
    const controller = new AbortController();
    const synthesize = vi.fn<Synthesize>(async (text, voice) => { controller.abort(); return fake(text, voice); });
    const estimated = structuredClone(media);
    expect(await voiceDemo(game, events, media, synthesize, controller.signal)).toBe(0);
    expect(media).toEqual(estimated);
    expect(synthesize.mock.calls.length).toBeLessThanOrEqual(6);
  });
});
