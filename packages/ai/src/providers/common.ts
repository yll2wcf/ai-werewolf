export interface JsonSchema {
  type: 'object';
  properties: Record<string, { type: string | string[]; enum?: string[] }>;
  required: string[];
  additionalProperties: false;
}

export function strictObject(properties: JsonSchema['properties']): JsonSchema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export interface Completion {
  system: string;
  user: string;
  schema: JsonSchema;
  signal?: AbortSignal;
  timeoutMs: number;
}

export interface ProviderAdapter {
  complete(request: Completion): Promise<string>;
}

export function redact(text: string, ...secrets: (string | undefined)[]): string {
  for (const secret of secrets) {
    if (!secret) continue;
    const urlEncoded = encodeURIComponent(Buffer.from(secret).toString('utf8'));
    const forms = new Set([secret, JSON.stringify(secret).slice(1, -1), urlEncoded]);
    for (const form of forms) text = text.replaceAll(form, '[已隐去]');
  }
  return text;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : '发生未知错误';
}

export function withDeadline<T>(
  { signal, timeoutMs }: Pick<Completion, 'signal' | 'timeoutMs'>,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(new Error('请求已中止'));
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(new Error('请求已中止'));
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(`模型调用超时（${timeoutMs} 毫秒）`)), timeoutMs);
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  // 有些兼容接口未及时响应中止信号，仍须按时把控制权交还给牌桌。
  return Promise.race([aborted, Promise.resolve().then(() => {
    controller.signal.throwIfAborted();
    return work(controller.signal);
  })]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  });
}

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`模型接口返回 HTTP ${status}${body ? `：${body.slice(0, 300)}` : ''}`);
  }
}

export function endpoint(baseURL: string | undefined, path: string, anthropic = false): string {
  let url: URL;
  try {
    url = new URL(baseURL ?? '');
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
  } catch {
    throw new Error('请填写有效的 HTTP 或 HTTPS 模型接口地址');
  }
  const basePath = url.pathname.replace(/\/+$/u, '');
  url.pathname = anthropic && !basePath.endsWith('/v1') ? `${basePath}/v1${path}` : basePath + path;
  return url.toString();
}

/** 请求太频繁（429）或接口临时过载（503 / 529）：按下面的间隔重发，总等待受本次调用的超时约束。 */
const BUSY_STATUS = new Set([429, 503, 529]);
const BUSY_DELAYS = [1000, 2500, 5000, 8000];
/** 不是“太频繁”，而是账户层面用不了：重发没有意义。 */
// 只认明确的说法；“quota exceeded”“billing”这类词在普通的每分钟限流提示里也会出现，不能算。
const EXHAUSTED = /insufficient[_ ]?quota|exceeded your current quota|SetLimitExceeded|AccountOverdue|service has been paused|余额不足|欠费|额度已用完|已暂停/iu;

function busyDelay(response: Response, attempt: number): number {
  const seconds = Number(response.headers.get('retry-after'));
  const base = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 15_000) : BUSY_DELAYS[attempt];
  return base + Math.random() * 500; // 错开同时被拒的几个座位
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function postJson(
  url: string, headers: Record<string, string>, body: Record<string, unknown>,
  signal: AbortSignal, apiKey: string | undefined,
): Promise<unknown> {
  try {
    let response: Response;
    for (let attempt = 0; ; attempt++) {
      response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body), signal,
      });
      if (!BUSY_STATUS.has(response.status) || attempt >= BUSY_DELAYS.length) break;
      // 额度用完、欠费、服务被暂停也常用 429 返回，等多久都没用，直接把原因报出去。
      const reason = redact(await response.text(), apiKey);
      if (EXHAUSTED.test(reason)) throw new HttpError(response.status, reason);
      // 被限流或接口临时过载：几个座位同时问同一家模型时很常见，等一会儿再发比直接代打好。
      await pause(busyDelay(response, attempt), signal);
    }
    if (!response.ok) throw new HttpError(response.status, redact(await response.text(), apiKey));
    try {
      return await response.json();
    } catch {
      signal.throwIfAborted();
      throw new Error('模型接口返回的响应体不是有效的 JSON');
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new Error(redact(errorText(error), apiKey));
  }
}

export function textBlocks(content: unknown, compatibility = false): string {
  if (!Array.isArray(content)) return '';
  return content.map((block: string | { type?: string; text?: unknown } | null) => {
    if (typeof block === 'string') return compatibility ? block : '';
    if (typeof block?.text !== 'string') return '';
    return block.type === 'text' || (compatibility && (!block.type || block.type === 'output_text')) ? block.text : '';
  }).join('');
}
