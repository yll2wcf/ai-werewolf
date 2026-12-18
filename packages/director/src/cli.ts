import { readFile } from 'node:fs/promises';
import type { ReplayFile } from '@ww/shared';
import { formatTime, timedHighlights } from './export';
import { buildTimeline, detectHighlights, formatExport, highlightsFor } from './index';

async function main(args: string[]) {
  const [path, flag, value] = args;
  if (!path || (args.length !== 1 && (args.length !== 3 || flag !== '--view' || (value !== 'god' && value !== 'audience')))) {
    throw new Error('用法：npx tsx packages/director/src/cli.ts <回放文件路径> [--view god|audience]');
  }
  const replay = JSON.parse(await readFile(path, 'utf8')) as ReplayFile;
  const view = value === 'audience' ? 'audience' : 'god';
  const timebase = 'replay';
  const timeline = buildTimeline(replay, { timebase, view }) ?? [];
  const clips = timedHighlights(highlightsFor(detectHighlights(replay.events), view), timeline);
  const { text } = formatExport('chapters', { replay, timebase, view });
  console.log(`精彩片段（${view === 'god' ? '上帝' : '悬念'}视角，${clips.length} 条）`);
  for (const { highlight, startMs, endMs } of clips) {
    console.log(`${formatTime(startMs, '.')} - ${formatTime(endMs, '.')}  ${'★'.repeat(highlight.score)}  ${highlight.title}｜${highlight.detail}`);
  }
  console.log(`\n章节\n${text.trimEnd()}`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`无法打印精彩片段：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
