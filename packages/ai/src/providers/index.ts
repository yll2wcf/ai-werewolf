import type { ProviderProfile } from '@ww/shared';
import { anthropic } from './anthropic';
import type { ProviderAdapter } from './common';
import { openai } from './openai';

export function createProvider(profile: ProviderProfile): ProviderAdapter {
  switch (profile.kind) {
    case 'openai': return openai(profile);
    case 'anthropic': return anthropic(profile);
  }
}
