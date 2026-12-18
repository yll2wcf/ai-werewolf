import type { ClientMessage, DecisionResponse, ViewerSpec } from '@ww/shared';

export type Control = Extract<ClientMessage, { t: 'control' }>;

export interface EventSource {
  start(): void;
  dispose(): void;
  setView(viewer: ViewerSpec): void;
  control(command: Control): void;
  submit?(requestId: string, response: DecisionResponse): boolean;
}

export function speedValue(value: number): number {
  return Number.isFinite(value) ? Math.min(3, Math.max(0.5, value)) : 1;
}
