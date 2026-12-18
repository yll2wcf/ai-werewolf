import type { ViewerSpec } from '@ww/shared';
import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [path, search] = (hash.slice(1) || '/').split('?');
  return { path, params: new URLSearchParams(search) };
}

export function parseView(value: string | null): ViewerSpec | undefined {
  if (value === 'god' || value === 'audience') return { kind: value };
  if (value && /^seat:[1-9]\d*$/.test(value)) {
    const seat = Number(value.slice(5));
    if (Number.isSafeInteger(seat)) return { kind: 'seat', seat };
  }
}

export function viewValue(viewer: ViewerSpec): string {
  return viewer.kind === 'seat' ? `seat:${viewer.seat}` : viewer.kind;
}

export function updateHashParam(param: string, value: string) {
  const [path, search] = window.location.hash.split('?');
  const params = new URLSearchParams(search);
  params.set(param, value);
  window.history.replaceState(null, '', `${path}?${params}`);
}

export function guardedRoute(path: string, params: URLSearchParams, host: boolean) {
  if (host || path === '/join' || (path === '/table' && params.get('demo') !== '1')) return path;
  return '/join';
}
