export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
    signal: options?.signal ?? AbortSignal.timeout(15000),
  }).catch(() => { throw new Error('无法连接服务端，请确认 8787 端口的服务已运行。'); });

  if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
    return (response.json() as Promise<T>).catch(() => { throw new Error('服务端返回了无法读取的数据。'); });
  }
  const body = await response.json().catch(() => null) as { message?: string } | null;
  throw new Error(body?.message ?? (response.status >= 500 || response.ok
    ? '无法连接服务端，请确认 8787 端口的服务已运行。'
    : `请求失败（${response.status}）`));
}

export function json(method: 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试。';
}
