import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { WordBoundary } from './captions';

interface WorkerRequest {
  text: string;
  voice: string;
  rate: string;
  pitch: string;
  out: string;
}

interface WorkerResponse {
  id: string;
  ok: boolean;
  bytes: number;
  words: WordBoundary[];
  error?: string;
}

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  resolve(response: WorkerResponse): void;
  reject(error: Error): void;
}

export class EdgeWorker {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<string, Pending>();
  private restart?: ReturnType<typeof setTimeout>;
  private closed = false;
  available = false;

  constructor(private readonly python: string, private readonly script: string) {}

  async start(): Promise<void> {
    if (this.closed || this.child) return;
    const child = spawn(this.python, ['-u', this.script], { stdio: 'pipe' });
    this.child = child;
    const lines = createInterface({ input: child.stdout });
    child.stderr.resume();
    const interrupted = () => {
      if (this.child !== child) return;
      const wasReady = this.available;
      this.available = false;
      this.child = undefined;
      lines.close();
      child.kill();
      for (const id of this.pending.keys()) this.fail(id, new Error('语音进程已退出'));
      if (wasReady && !this.closed) {
        this.restart = setTimeout(() => { void this.start(); }, 300);
        this.restart.unref();
      }
    };
    child.once('error', interrupted);
    child.once('exit', interrupted);
    child.stdin.on('error', interrupted);
    lines.on('line', (line) => {
      let response: WorkerResponse;
      try {
        response = JSON.parse(line) as WorkerResponse;
      } catch {
        return;
      }
      if (response && typeof response.id === 'string') this.receive(response);
    });

    try {
      await this.waitFor('ready', 5000);
      if (this.child === child && !this.closed) this.available = true;
    } catch {
      child.kill();
    }
  }

  request(request: WorkerRequest, signal?: AbortSignal): Promise<WorkerResponse> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const child = this.child;
    if (!this.available || !child) return Promise.reject(new Error('语音服务不可用'));
    const id = randomUUID();
    const response = this.waitFor(id, 120_000);
    const abort = () => { child.stdin.write(JSON.stringify({ cancel: id }) + '\n'); };
    signal?.addEventListener('abort', abort, { once: true });
    child.stdin.write(JSON.stringify({ id, ...request }) + '\n', (error) => {
      if (error) this.fail(id, new Error('无法发送语音请求'));
    });
    return response.finally(() => signal?.removeEventListener('abort', abort));
  }

  close(): void {
    this.closed = true;
    this.available = false;
    clearTimeout(this.restart);
    for (const id of this.pending.keys()) this.fail(id, new Error('语音服务已关闭'));
    this.child?.kill();
  }

  private waitFor(id: string, ms: number): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(id, new Error('语音请求超时')), ms);
      this.pending.set(id, { timer, resolve, reject });
    });
  }

  private take(id: string): Pending | undefined {
    const pending = this.pending.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
    }
    return pending;
  }

  private receive(response: WorkerResponse): void {
    const pending = this.take(response.id);
    if (response.ok) pending?.resolve(response);
    else pending?.reject(new Error(response.error ?? '语音合成失败'));
  }

  private fail(id: string, error: Error): void {
    this.take(id)?.reject(error);
  }
}
