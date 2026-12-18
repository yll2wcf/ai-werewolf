import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NARRATOR_VOICE } from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import { TtsService } from '../src/tts';
import { cleanText, makeCaptions, splitCaptions } from '../src/tts/captions';
import { EdgeWorker } from '../src/tts/worker';

describe('语音和字幕', () => {
  it('清理 Markdown、表情和括号内的动作描写', () => {
    expect(cleanText('## **天黑**（低头（微笑））🌙，请闭眼！\n> [法官](https://example.com) `提醒`。')).toBe('天黑，请闭眼！ 法官 提醒。');
    expect(cleanText('【低头】（咳嗽）😂 **')).toBe('');
    expect(cleanText('1️⃣请投1号。')).toBe('请投1号。');
  });

  it('按句末和长句中的逗号切分并覆盖全文', () => {
    const text = '天黑请闭眼！第一句话比较长，需要用逗号再切开一点，第三段继续补齐内容……天亮。';
    const parts = splitCaptions(text);
    expect(parts).toEqual(['天黑请闭眼！', '第一句话比较长，', '需要用逗号再切开一点，', '第三段继续补齐内容……', '天亮。']);
    expect(parts.join('')).toBe(text);
  });

  it('按词边界对齐，匹配失败时按字数分配时间', () => {
    const text = '天黑！闭眼。';
    const captions = makeCaptions(text, [
      { offsetMs: 100, durationMs: 300, text: '天黑' },
      { offsetMs: 500, durationMs: 150, text: '闭' },
      { offsetMs: 650, durationMs: 200, text: '眼' },
    ], 1000);
    expect(captions).toEqual([
      { text: '天黑！', startMs: 100, endMs: 400 },
      { text: '闭眼。', startMs: 500, endMs: 850 },
    ]);
    expect(makeCaptions(text, [], 1000)).toEqual([
      { text: '天黑！', startMs: 0, endMs: 500 },
      { text: '闭眼。', startMs: 500, endMs: 1000 },
    ]);
  });

  it('没有 Python 时退化为无语音，空文本直接返回', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ww-tts-offline-'));
    const service = new TtsService(dir, join(dir, '不存在的Python'));
    try {
      await service.start();
      expect(service.available).toBe(false);
      expect(await service.synthesize('天黑请闭眼。', NARRATOR_VOICE)).toEqual({ durationMs: 0 });
      expect(await service.synthesize('（咳嗽）🌙', NARRATOR_VOICE)).toEqual({ durationMs: 0 });
    } finally {
      service.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('常驻进程崩溃时结束待处理请求并自动启动新进程', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ww-tts-restart-'));
    const launcher = join(dir, 'launcher');
    const fake = join(dir, 'worker');
    await writeFile(launcher, '#!/bin/sh\nexec "$2"\n', { mode: 0o700 });
    await writeFile(fake, [
      '#!/bin/sh',
      'echo \'{"id":"ready","ok":true,"bytes":0,"words":[]}\'',
      'read -r line',
      'exit 1',
    ].join('\n') + '\n', { mode: 0o700 });
    const worker = new EdgeWorker(launcher, fake);
    try {
      await worker.start();
      expect(worker.available).toBe(true);
      await expect(worker.request({ text: '测试。', voice: '声音', rate: '+0%', pitch: '+0Hz', out: join(dir, '语音') }))
        .rejects.toThrow('语音进程已退出');
      expect(worker.available).toBe(false);
      await vi.waitFor(() => expect(worker.available).toBe(true), { timeout: 2000 });
    } finally {
      worker.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('中止独占合成会通知语音进程，共享的普通播报继续使用同一合成', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ww-tts-cancel-'));
    const launched = vi.spyOn(EdgeWorker.prototype, 'start').mockImplementation(async function (this: EdgeWorker) {
      this.available = true;
    });
    const waiting: { signal?: AbortSignal; finish(): Promise<void> }[] = [];
    const request = vi.spyOn(EdgeWorker.prototype, 'request').mockImplementation((input, signal) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        waiting.push({ signal, async finish() {
          await writeFile(input.out, '测试语音缓存');
          resolve({ id: '测试请求', ok: true, bytes: 6000, words: [] });
        } });
      }));
    const service = new TtsService(dir, process.execPath);
    try {
      await service.start();
      const obsolete = new AbortController();
      const first = service.synthesize('第一条解说。', NARRATOR_VOICE, obsolete.signal);
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      const stopped = expect(first).rejects.toHaveProperty('name', 'AbortError');
      obsolete.abort();
      await stopped;
      expect(waiting[0].signal?.aborted).toBe(true);

      const cancellable = new AbortController();
      const optional = service.synthesize('共享播报。', NARRATOR_VOICE, cancellable.signal);
      const plain = service.synthesize('共享播报。', NARRATOR_VOICE);
      expect(service.synthesize('共享播报。', NARRATOR_VOICE)).toBe(plain);
      await vi.waitFor(() => expect(waiting).toHaveLength(2));
      const cancelled = expect(optional).rejects.toHaveProperty('name', 'AbortError');
      cancellable.abort();
      await cancelled;
      expect(waiting[1].signal?.aborted).toBe(false);
      await waiting[1].finish();
      expect(await plain).toMatchObject({ durationMs: 1000, audioUrl: expect.stringMatching(/^\/tts\//u) });
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      service.close();
      request.mockRestore();
      launched.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('语音进程按请求编号确认取消，后续请求仍可使用该进程', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ww-worker-cancel-'));
    const launcher = join(dir, 'launcher');
    const fake = join(dir, 'worker.cjs');
    await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "$2"\n`, { mode: 0o700 });
    await writeFile(fake, `
      const send = (id, ok, error) => console.log(JSON.stringify({ id, ok, error, bytes: 0, words: [] }));
      const pending = new Set();
      send('ready', true);
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const request = JSON.parse(line);
        if (request.cancel) {
          if (pending.delete(request.cancel)) send(request.cancel, false, '语音请求已中止');
        } else if (request.text === '中止。') pending.add(request.id);
        else send(request.id, true);
      });
    `);
    const worker = new EdgeWorker(launcher, fake);
    const input = { voice: '声音', rate: '+0%', pitch: '+0Hz', out: join(dir, '语音') };
    try {
      await worker.start();
      const controller = new AbortController();
      const stopped = expect(worker.request({ ...input, text: '中止。' }, controller.signal)).rejects.toThrow('语音请求已中止');
      controller.abort();
      await stopped;
      await expect(worker.request({ ...input, text: '下一条。' })).resolves.toMatchObject({ ok: true });
    } finally {
      worker.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.env.WW_TTS_LIVE !== '1')('实际通过 Edge worker 合成、合并并发并命中缓存', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ww-tts-live-'));
    const python = process.env.WW_PYTHON ?? fileURLToPath(new URL('../../../.venv/bin/python', import.meta.url));
    const service = new TtsService(dir, python);
    try {
      await service.start();
      expect(service.available).toBe(true);
      const first = service.synthesize('天黑请闭眼。狼人请睁眼。', NARRATOR_VOICE);
      const second = service.synthesize('天黑请闭眼。狼人请睁眼。', NARRATOR_VOICE);
      expect(first).toBe(second);
      const media = await first;
      expect(media.audioUrl).toMatch(/^\/tts\/[a-f0-9]{40}\.mp3$/u);
      const name = media.audioUrl!.split('/').at(-1)!;
      const bytes = await readFile(join(dir, name));
      expect(bytes.length).toBeGreaterThan(1000);
      expect(media.durationMs).toBeCloseTo(bytes.length * 8 / 48);
      expect(media.captions?.map(({ text }) => text).join('')).toBe('天黑请闭眼。狼人请睁眼。');
      expect(await readdir(dir)).toHaveLength(2);
      service.close();
      expect(await service.synthesize('天黑请闭眼。狼人请睁眼。', NARRATOR_VOICE)).toEqual(media);
    } finally {
      service.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 125_000);
});
