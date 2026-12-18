import { parseArgs } from 'node:util';
import {
  getBoard, getPersona, reduceEvents, type CreateAgentOptions, type GameEvent, type ProviderProfile,
} from '@ww/shared';
import { createAgent } from './index';

async function main() {
  const { values } = parseArgs({ options: {
    kind: { type: 'string', default: 'openai' },
    model: { type: 'string', default: 'deepseek-chat' },
    'base-url': { type: 'string', default: 'https://api.deepseek.com/v1' },
  } });
  if (values.kind !== 'openai' && values.kind !== 'anthropic') throw new Error('--kind 只支持 openai 或 anthropic');
  if (!values['base-url']) throw new Error('需要通过 --base-url 指定模型接口地址');
  const provider: ProviderProfile = {
    id: 'smoke', name: '实机验证', label: values.model, enabled: true, kind: values.kind,
    model: values.model, baseURL: values['base-url'], apiKey: process.env.SMOKE_API_KEY,
  };
  const board = getBoard('classic12_idiot');
  const persona = getPersona('laochen');
  const events: GameEvent[] = [
    { seq: 1, day: 0, vis: 'public', type: 'game_start', boardId: board.id, playerCount: board.playerCount, roles: board.roles, rules: board.rules },
    { seq: 2, day: 0, vis: { seats: [1] }, type: 'deal', seat: 1, role: 'seer', teammates: [] },
    { seq: 3, day: 1, vis: { seats: [1] }, type: 'seer_check', seat: 1, target: 7, result: 'wolf' },
    { seq: 4, day: 1, vis: 'public', type: 'phase', phase: 'sheriff' },
    { seq: 5, day: 1, vis: 'public', type: 'sheriff_signup', candidates: [1, 6, 9] },
  ];
  const opts: CreateAgentOptions = {
    seat: {
      seat: 1, name: '老陈', personaId: persona?.id ?? null, avatar: persona?.avatar ?? '',
      voice: persona?.voice ?? { engine: 'none', voiceId: '' }, brain: { kind: 'llm', providerId: provider.id }, modelLabel: provider.label,
    },
    provider, persona, board, rules: board.rules,
    seats: Array.from({ length: board.playerCount }, (_, i) => ({ seat: i + 1, name: i === 0 ? '老陈' : `玩家${i + 1}` })),
    speechMaxChars: 180, seed: 'smoke',
    onTrace(trace) {
      console.log(`提示词 ${trace.promptChars ?? 0} 字，耗时 ${trace.latencyMs} 毫秒`);
      if (trace.rawOutput) console.log(`原始输出\n${trace.rawOutput}`);
      if (trace.error) console.error(trace.error);
    },
  };
  const answer = await createAgent(opts).decide(
    { seat: 1, id: 'smoke-speech', day: 1, kind: 'speech', context: 'sheriff_campaign', maxChars: 180, canExplode: false },
    { role: 'seer', teammates: [], events, state: reduceEvents(events) },
  );
  console.log(JSON.stringify(answer, null, 2));
  if (answer.meta?.fallback) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '实机验证失败');
  process.exitCode = 1;
});
