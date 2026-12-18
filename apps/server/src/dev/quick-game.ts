import { parseArgs } from 'node:util';
import {
  DEFAULT_COMMENTARY, getBoard, PERSONAS, type BrainConfig, type CreateGameRequest, type CreateGameResponse, type ProviderProfile,
} from '@ww/shared';

try {
  const { values } = parseArgs({ options: {
    board: { type: 'string', default: 'quick6' },
    brain: { type: 'string', default: 'scripted' },
    commentary: { type: 'string' },
    perspective: { type: 'string', default: 'god' },
  } });
  const { perspective } = values;
  if (perspective !== 'god' && perspective !== 'public') throw new Error('解说视角须为 god 或 public');
  const board = getBoard(values.board);
  const base = process.env.WW_SERVER_URL ?? `http://127.0.0.1:${process.env.PORT ?? 8787}`;
  let brain: BrainConfig = { kind: 'scripted', level: 'basic' };
  let modelLabel = '脚本玩家';
  let modelColor: string | undefined;
  if (values.brain !== 'scripted') {
    const response = await fetch(new URL('/api/providers', base));
    if (!response.ok) throw new Error('无法读取模型库');
    const providers = await response.json() as ProviderProfile[];
    const provider = providers.find(({ id, enabled }) => id === values.brain && enabled);
    if (!provider) throw new Error('指定模型档案不存在或未启用');
    brain = { kind: 'llm', providerId: provider.id };
    modelLabel = provider.label;
    modelColor = provider.color;
  }
  const input: CreateGameRequest = {
    boardId: board.id,
    seats: PERSONAS.slice(0, board.playerCount).map((persona, index) => ({
      seat: index + 1, name: persona.name, personaId: persona.id, avatar: persona.avatar,
      voice: persona.voice, brain, modelLabel, modelColor,
    })),
  };
  if (values.commentary !== undefined) input.presentation = {
    commentary: { ...DEFAULT_COMMENTARY, enabled: true, providerId: values.commentary, perspective },
  };
  const response = await fetch(new URL('/api/games', base), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) {
    const { message } = await response.json() as { message?: string };
    throw new Error(message ?? '开局失败');
  }
  const { gameId } = await response.json() as CreateGameResponse;
  console.log(`已开局 · ${board.name} · ${gameId}`);
} catch (error) {
  if (error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')) {
    console.error('开局参数有误，可使用 --board quick6 --brain scripted --commentary 模型档案编号 --perspective god');
  } else {
    console.error(error instanceof TypeError ? '无法访问开局服务，请检查服务地址' : error instanceof Error ? error.message : '开局失败');
  }
  process.exitCode = 1;
}
