import { COMMENTATOR_NAME, type CreateCommentator } from '@ww/shared';
import { cleanSpeech, limitText, readObject } from '../parse';
import { createProvider } from '../providers';
import { errorText, redact } from '../providers/common';
import { buildSystem, buildUser, commentarySchema } from './prompt';

function parseLine(raw: string, maxChars: number): string {
  const { line } = readObject(raw);
  if (typeof line !== 'string') throw new Error('line 必须是字符串');
  const text = cleanSpeech(line, Infinity, COMMENTATOR_NAME);
  if (text.length <= maxChars) return text;
  const prefix = limitText(text, maxChars);
  const end = [...text.matchAll(/(?:[。！？!?]+|\.(?=\s|$))[”’」』]?/gu)]
    .findLast((match) => match.index + match[0].length <= prefix.length);
  return end ? prefix.slice(0, end.index + end[0].length) : prefix;
}

export const createCommentator: CreateCommentator = (opts) => {
  const { provider, onTrace, perspective, maxChars } = opts;
  const system = buildSystem(opts);
  // OpenAI 适配器遇到不支持 response_format 的接口会自动补发请求，解说必须在单次请求内完成。
  const extraBody = { ...provider.extraBody };
  delete extraBody.response_format;
  const adapter = createProvider(provider.kind === 'openai' ? { ...provider, jsonMode: 'none', extraBody } : provider);
  const timeoutMs = Math.min(provider.timeoutMs ?? 90_000, 30_000);

  return {
    async comment(cue, events, previous, signal) {
      const started = performance.now();
      let result: string | null = null;
      let promptChars = 0;
      let rawOutput: string | undefined;
      let error: string | undefined;
      try {
        if (signal?.aborted) throw new Error('请求已中止');
        const user = buildUser(perspective, cue, events, previous);
        promptChars = system.length + user.length;
        rawOutput = redact(await adapter.complete({ system, user, schema: commentarySchema, timeoutMs, signal }), provider.apiKey);
        if (signal?.aborted) throw new Error('请求已中止');
        const line = parseLine(rawOutput, maxChars);
        if (!line) throw new Error('解说词清理后为空');
        if (previous.includes(line)) throw new Error('解说词与已经播出的内容重复');
        result = line;
      } catch (cause) {
        error = signal?.aborted ? '请求已中止' : redact(errorText(cause), provider.apiKey);
      }
      try {
        void Promise.resolve(onTrace?.({
          cue, latencyMs: Math.round(performance.now() - started), ok: result !== null, promptChars, rawOutput, error,
        })).catch(() => {});
      } catch {
        // 日志回调失败时仍应交付已经生成的解说。
      }
      return result;
    },
  };
};
