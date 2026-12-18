import type { ProviderProfile } from '@ww/shared';
import { endpoint, postJson, redact, textBlocks, withDeadline, type ProviderAdapter } from './common';

export function anthropic(profile: ProviderProfile): ProviderAdapter {
  return {
    complete: (request) => withDeadline(request, async (signal) => {
      const result = await postJson(endpoint(profile.baseURL, '/messages', true), {
        'x-api-key': profile.apiKey ?? '',
        'anthropic-version': '2023-06-01',
      }, {
        model: profile.model, system: request.system, messages: [{ role: 'user', content: request.user }],
        max_tokens: profile.maxTokens ?? 1024,
        ...(profile.temperature === undefined ? {} : { temperature: profile.temperature }),
      }, signal, profile.apiKey) as { content?: unknown } | null;
      const text = textBlocks(result?.content);
      if (!text.trim()) throw new Error('模型接口没有返回发言文本');
      return redact(text, profile.apiKey);
    }),
  };
}
