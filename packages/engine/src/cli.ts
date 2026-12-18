import { parseArgs } from 'node:util';
import { BOARDS, ROLES, randomLegalResponse, type GameEvent } from '@ww/shared';
import { runGame } from './index';
import { createRng } from './rng';

function print(event: GameEvent, verbose: boolean) {
  if (verbose) {
    console.log(`[${event.seq} · 第${event.day}天] ${JSON.stringify(event)}`);
    return;
  }
  if (event.vis !== 'public') return;
  switch (event.type) {
    case 'narrate':
      console.log(event.text);
      break;
    case 'phase':
      if (event.phase === 'night') console.log(`\n第 ${event.day} 夜`);
      break;
    case 'speech':
      console.log(`  ${event.seat}号：${event.text}`);
      break;
    case 'sheriff_signup':
      console.log(`  上警：${event.candidates.join('、') || '无人'}`);
      break;
    case 'sheriff_withdraw':
      console.log(`  ${event.seat}号退水`);
      break;
    case 'vote':
      console.log(`  票型：${event.ballots.map(({ seat, target, weight }) =>
        `${seat}号 → ${target === null ? '弃票' : `${target}号`}${weight === 1 ? '' : `（${weight}票）`}`).join('，') || '无人投票'}`);
      break;
    case 'death':
      console.log(`  ${event.seat}号出局`);
      break;
    case 'game_over':
      console.log(`身份：${event.roles.map(({ seat, role }) => `${seat}号${ROLES[role].name}`).join('，')}`);
      break;
  }
}

function readArgs() {
  try {
    return parseArgs({
      options: {
        board: { type: 'string', default: 'quick6' },
        seed: { type: 'string', default: 'abc' },
        verbose: { type: 'boolean', default: false },
      },
    }).values;
  } catch {
    throw new Error('参数格式错误。用法：npx tsx packages/engine/src/cli.ts --board quick6 --seed abc [--verbose]');
  }
}

async function main() {
  const values = readArgs();
  const board = BOARDS.find(({ id }) => id === values.board);
  if (!board) throw new Error(`未知板子 ${values.board}。可选：${BOARDS.map(({ id }) => id).join('、')}`);
  const rng = createRng(`机器人-${values.seed}`);
  console.log(`《月夜议会》 ${board.name} · 种子 ${values.seed}`);
  const result = await runGame({ gameId: 'cli', seed: values.seed, board, rules: board.rules }, {
    decide: async (req) => randomLegalResponse(req, rng),
    emit: async (event) => print(event, values.verbose),
  });
  console.log(`共 ${result.days} 天，${result.eventCount} 条事件。存活：${result.survivors.join('、') || '无人'}。`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '对局运行失败。');
  process.exitCode = 1;
});
