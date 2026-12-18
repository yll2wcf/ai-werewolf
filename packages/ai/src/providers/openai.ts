import type { ProviderProfile } from '@ww/shared';
import { endpoint, HttpError, postJson, redact, textBlocks, withDeadline, type ProviderAdapter } from './common';

const withoutResponseFormat = new Map<string, string>();

export function openai(profile: ProviderProfile): ProviderAdapter {
  return {
    complete: (request) => withDeadline(request, async (signal) => {
      const body: Record<string, unknown> = {
        model: profile.model,
        messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.user }],
        ...(profile.temperature === undefined ? {} : { temperature: profile.temperature }),
        ...(profile.maxTokens === undefined ? {} : { max_tokens: profile.maxTokens }),
        ...profile.extraBody,
      };
      if (profile.jsonMode === 'json_object') body.response_format = { type: 'json_object' };
      if (profile.jsonMode === 'json_schema') {
        body.response_format = {
          type: 'json_schema', json_schema: { name: 'werewolf_decision', strict: true, schema: request.schema },
        };
      }
      const url = endpoint(profile.baseURL, '/chat/completions');
      const configuration = JSON.stringify([url, profile.model]);
      if (withoutResponseFormat.get(profile.id) === configuration) delete body.response_format;
      const headers = profile.apiKey ? { Authorization: `Bearer ${profile.apiKey}` } : undefined;
      const send = async () => await postJson(url, headers ?? {}, body, signal, profile.apiKey) as
        { choices?: { message?: { content?: unknown } }[] } | null;
      let result;
      try {
        result = await send();
      } catch (error) {
        if (!body.response_format || !(error instanceof HttpError) || error.status !== 400 ||
            !/response[ _-]?format|json[ _-]?(schema|object)|structured output/iu.test(error.body)) throw error;
        withoutResponseFormat.set(profile.id, configuration);
        delete body.response_format;
        signal.throwIfAborted();
        result = await send();
      }
      const content = result?.choices?.[0]?.message?.content;
      const text = typeof content === 'string' ? content : textBlocks(content, true);
      if (!text.trim()) throw new Error('模型接口没有返回发言文本');
      return redact(text, profile.apiKey);
    }),
  };
}
