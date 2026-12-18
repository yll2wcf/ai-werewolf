import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NARRATION, NARRATOR_VOICE, type EventMedia, type VoiceConfig } from '@ww/shared';
import { cleanText, makeCaptions, type WordBoundary } from './captions';
import { EdgeWorker } from './worker';

export interface SpeechService {
  readonly available: boolean;
  synthesize(text: string, voice: VoiceConfig, signal?: AbortSignal): Promise<EventMedia>;
}

interface CachedMedia {
  durationMs: number;
  words: WordBoundary[];
}

interface Synthesis {
  controller: AbortController;
  result: Promise<EventMedia>;
  shared: boolean;
  subscribers: number;
}

const script = fileURLToPath(new URL('../../tts/edge_worker.py', import.meta.url));

export class TtsService implements SpeechService {
  private readonly worker: EdgeWorker;
  private readonly inFlight = new Map<string, Synthesis>();
  private closed = false;

  constructor(private readonly cacheDir: string, python: string) {
    this.worker = new EdgeWorker(python, script);
  }

  get available(): boolean {
    return this.worker.available;
  }

  async start(): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true });
    await this.worker.start();
  }

  close(): void {
    this.closed = true;
    this.worker.close();
  }

  async prewarm(): Promise<void> {
    for (const text of new Set(Object.values(NARRATION))) {
      if (this.closed || !this.available) return;
      // 逐条预热，给直播中的插入请求保留合成并发。
      await this.synthesize(text, NARRATOR_VOICE).catch(() => undefined);
    }
  }

  synthesize(text: string, voice: VoiceConfig, signal?: AbortSignal): Promise<EventMedia> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const cleaned = cleanText(text);
    if (!cleaned || voice.engine === 'none') return Promise.resolve({ durationMs: 0 });
    const rate = voice.rate ?? '+0%';
    const pitch = voice.pitch ?? '+0Hz';
    const key = createHash('sha1').update([voice.voiceId, rate, pitch, cleaned].join('|')).digest('hex');
    let pending = this.inFlight.get(key);
    if (!pending) {
      const controller = new AbortController();
      const result = this.loadOrSynthesize(key, cleaned, voice.voiceId, rate, pitch, controller.signal).finally(() => {
        if (this.inFlight.get(key)?.result === result) this.inFlight.delete(key);
      });
      pending = { controller, result, shared: false, subscribers: 0 };
      this.inFlight.set(key, pending);
    }
    if (!signal) {
      pending.shared = true;
      return pending.result;
    }
    return this.subscribe(key, pending, signal);
  }

  private subscribe(key: string, pending: Synthesis, signal: AbortSignal): Promise<EventMedia> {
    pending.subscribers++;
    return new Promise((resolve, reject) => {
      const release = () => {
        pending.subscribers--;
        signal.removeEventListener('abort', abort);
      };
      const abort = () => {
        release();
        // 解说作废时只取消自己独占的合成，其他消费者仍可使用同一份音频。
        if (!pending.shared && pending.subscribers === 0 && this.inFlight.get(key) === pending) {
          this.inFlight.delete(key);
          pending.controller.abort();
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void pending.result.then((media) => {
        if (signal.aborted) return;
        release();
        resolve(media);
      }, (error) => {
        if (signal.aborted) return;
        release();
        reject(error);
      });
    });
  }

  private async loadOrSynthesize(key: string, text: string, voice: string, rate: string, pitch: string, signal: AbortSignal): Promise<EventMedia> {
    const audio = join(this.cacheDir, key + '.mp3');
    const metadata = join(this.cacheDir, key + '.json');
    const buildMedia = ({ durationMs, words }: CachedMedia): EventMedia => ({
      audioUrl: '/tts/' + key + '.mp3', durationMs, captions: makeCaptions(text, words, durationMs),
    });

    try {
      const cached = JSON.parse(await readFile(metadata, 'utf8')) as CachedMedia;
      if (Number.isFinite(cached.durationMs) && cached.durationMs > 0 && Array.isArray(cached.words) && (await stat(audio)).size > 0) {
        return buildMedia(cached);
      }
    } catch {
      // 缓存不完整时重新合成，以免返回无法播放的地址。
    }
    signal.throwIfAborted();
    if (!this.available) return { durationMs: 0 };

    const temp = join(this.cacheDir, key + '.' + randomUUID());
    try {
      const result = await this.worker.request({ text, voice, rate, pitch, out: temp + '.mp3' }, signal);
      signal.throwIfAborted();
      const cached: CachedMedia = { durationMs: result.bytes * 8 / 48, words: result.words };
      if (!Number.isFinite(cached.durationMs) || cached.durationMs <= 0) throw new Error('语音进程返回了空音频');
      await writeFile(temp + '.json', JSON.stringify(cached));
      await rename(temp + '.mp3', audio);
      await rename(temp + '.json', metadata);
      return buildMedia(cached);
    } finally {
      await Promise.allSettled([rm(temp + '.mp3', { force: true }), rm(temp + '.json', { force: true })]);
    }
  }
}
