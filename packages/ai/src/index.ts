import {
  randomLegalResponse, type AgentTrace, type CreateAgent, type DecisionResponse, type TestProvider,
} from '@ww/shared';
import { cleanSpeech, limitText, parseDecision, readObject, speechLimit } from './parse';
import { buildSystem, buildTurn } from './prompt';
import { createProvider } from './providers';
import { errorText, redact, strictObject } from './providers/common';
import { createScripted } from './scripted';

export { createCommentator } from './commentary';

export const createAgent: CreateAgent = (opts) => {
  const { seat, provider, onTrace } = opts;
  if (seat.brain.kind === 'human') throw new Error('真人座位由服务端处理，不能创建 AI 代理');
  if (seat.brain.kind === 'llm' && !provider) throw new Error(`${seat.seat}号座位没有配置模型接入档案`);
  const profile = seat.brain.kind === 'llm' ? provider : null;
  const adapter = profile ? createProvider(profile) : null;
  const bot = createScripted(opts, seat.brain.kind === 'scripted' ? seat.brain.level : 'basic');
  const model = profile?.model ?? (seat.brain.kind === 'scripted' ? `规则 Bot（${seat.brain.level === 'basic' ? '基础' : '随机'}）` : '规则 Bot');
  const providerName = profile?.id ?? 'scripted';
  let notes = '';
  let systemCache: { key: string; text: string } | undefined;

  const trace = (record: Omit<AgentTrace, 'seat' | 'provider' | 'model'>) => {
    try {
      void Promise.resolve(onTrace?.({ ...record, seat: seat.seat, provider: providerName, model })).catch(() => {});
    } catch {
      // 日志回调失败不能阻断牌桌。
    }
  };

  return {
    seat: seat.seat,
    async decide(req, ctx) {
      const started = performance.now();
      const duration = () => Math.round(performance.now() - started);
      const report = (data: Omit<AgentTrace, 'seat' | 'provider' | 'model' | 'requestId' | 'kind'>) =>
        trace({ ...data, requestId: req.id, kind: req.kind });
      const scripted = (): DecisionResponse => {
        try {
          return bot(req, ctx);
        } catch {
          const response = randomLegalResponse(req, () => 0);
          if (response.speech !== undefined) response.speech = cleanSpeech(response.speech, speechLimit(req, opts.speechMaxChars));
          return response;
        }
      };
      if (!profile || !adapter) {
        const response = scripted();
        const latencyMs = duration();
        report({ latencyMs, ok: true, fallback: false });
        return { ...response, meta: { model, latencyMs } };
      }

      let error = '模型未给出合法决策';
      let promptChars: number | undefined;
      let rawOutput: string | undefined;
      let attemptLatencyMs: number | undefined;
      try {
        const key = `${ctx.role}:${ctx.teammates.join(',')}`;
        if (systemCache?.key !== key) systemCache = { key, text: buildSystem(opts, ctx) };
        const system = systemCache.text;
        const { user, schema } = buildTurn(opts, req, ctx, notes);
        const timeoutMs = profile.timeoutMs !== undefined && Number.isFinite(profile.timeoutMs) && profile.timeoutMs > 0
          ? Math.min(2_147_483_647, profile.timeoutMs) : 90_000;
        for (let attempt = 0; attempt < 2 && !ctx.signal?.aborted; attempt++) {
          const attemptStart = performance.now();
          const message = attempt === 0 ? user
            : `${user}\n\n【重试】上次未通过：${error}。请修正这个问题，只输出本次要求的 JSON 对象。`;
          promptChars = system.length + message.length;
          rawOutput = undefined;
          try {
            rawOutput = await adapter.complete({ system, user: message, schema, timeoutMs, signal: ctx.signal });
            const parsed = parseDecision(rawOutput, req, opts.speechMaxChars, seat.name);
            notes = parsed.notes;
            report({ latencyMs: Math.round(performance.now() - attemptStart), ok: true, fallback: false, promptChars, rawOutput });
            return { ...parsed.response, meta: { model, latencyMs: duration() } };
          } catch (cause) {
            attemptLatencyMs = Math.round(performance.now() - attemptStart);
            error = limitText(redact(errorText(cause), profile.apiKey), 400);
            if (attempt === 0 && !ctx.signal?.aborted) {
              report({
                latencyMs: attemptLatencyMs, ok: false, fallback: false,
                error, promptChars, rawOutput,
              });
            }
          }
        }
        if (ctx.signal?.aborted) error = '请求已中止';
      } catch (cause) {
        error = limitText(redact(errorText(cause), profile.apiKey), 400);
      }
      const response = scripted();
      const latencyMs = duration();
      report({ latencyMs: attemptLatencyMs ?? latencyMs, ok: false, fallback: true, error, promptChars, rawOutput });
      return { ...response, meta: { model, latencyMs, fallback: true, error } };
    },
  };
};

export const testProvider: TestProvider = async (profile) => {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const raw = await createProvider(profile).complete({
      system: '你即将参加狼人杀节目《月夜议会》。请只输出 JSON 对象，greeting 是一句不超过20字的中文问候。',
      user: '请和牌桌上的玩家打声招呼。',
      schema: strictObject({ greeting: { type: 'string' } }),
      timeoutMs: 60_000,
    });
    const greeting = raw.includes('{') ? readObject(raw).greeting : raw;
    if (typeof greeting !== 'string') throw new Error('模型没有返回问候语');
    const firstSentence = greeting.trim().match(/^[^。！？!?]*[。！？!?]?/u)?.[0] ?? '';
    const sample = cleanSpeech(firstSentence, 20);
    if (!sample) throw new Error('模型返回的问候语为空');
    return { ok: true, latencyMs: elapsed(), sample };
  } catch (cause) {
    return { ok: false, latencyMs: elapsed(), error: redact(errorText(cause), profile.apiKey) };
  }
};
