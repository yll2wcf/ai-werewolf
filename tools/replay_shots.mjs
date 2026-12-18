// 回放的名场面与导出验收：标记点、抽屉、快捷键、四种导出下载、悬念视角不剧透。
// 用法：node tools/replay_shots.mjs <服务地址> <gameId> [输出目录]
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';

const [base = 'http://127.0.0.1:8787', gameId, outDir = 'logs/shots/m2-replay'] = process.argv.slice(2);
if (!gameId) { console.error('需要 gameId'); process.exit(2); }
mkdirSync(`${outDir}/exports`, { recursive: true });
const problems = [];
const check = (ok, text) => { console.log(`${ok ? '✓' : '✗'} ${text}`); if (!ok) problems.push(text); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
const page = await context.newPage();
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`); });
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/assets/audio/')) problems.push(`HTTP ${r.status()} ${r.url().replace(base, '')}`); });
const shot = (name) => page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 80 });
const rows = () => page.locator('.highlight-row').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
const current = () => page.locator('.highlight-row[aria-current="true"]').first().getAttribute('aria-label', { timeout: 3000 }).catch(() => null);

/* 上帝视角 */
await page.goto(`${base}/#/replay/${gameId}?highlights=1`, { waitUntil: 'load' });
await page.waitForTimeout(3000);
const drawer = page.getByRole('complementary', { name: '名场面' });
check(await drawer.count() === 1, '带 highlights=1 打开回放时名场面抽屉自动展开');
const godRows = await rows();
const markers = await page.locator('[aria-label^="播放名场面"]').count();
check(godRows.length > 0 && markers === godRows.length, `上帝视角 ${godRows.length} 个片段，进度条上 ${markers} 个标记点`);
console.log(godRows.map((row) => '    ' + row).join('\n'));
await shot('01-god-drawer');

await page.keyboard.press('Space'); // 先暂停，跳转后的位置才稳定
await page.locator('.highlight-row').nth(2).click();
await page.waitForTimeout(1500);
check(await current() === godRows[2], `点击第 3 个片段后跳转并高亮（${await current()}）`);
await shot('02-god-seek');
await page.keyboard.press(']');
await page.waitForTimeout(1200);
check(await current() === godRows[3], `按 ] 跳到下一个片段（${await current()}）`);
await page.keyboard.press('[');
await page.waitForTimeout(1200);
check(await current() === godRows[2], `按 [ 回到上一个片段（${await current()}）`);
await page.locator('[aria-label^="播放名场面"]').nth(5).hover();
await page.waitForTimeout(500);
await shot('03-marker-hover');

for (const label of ['章节文本', '片段清单 CSV', '片段标记 SRT', '全程字幕 SRT']) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), drawer.getByRole('button', { name: label }).click()]);
  if (!download) { check(false, `导出「${label}」触发下载`); continue; }
  const file = `${outDir}/exports/${download.suggestedFilename()}`;
  await download.saveAs(file);
  const text = readFileSync(file, 'utf8');
  check(text.length > 40, `导出「${label}」→ ${download.suggestedFilename()}（${text.length} 字符）`);
}
const liveOption = drawer.locator('option[value="live"]');
if (await liveOption.isDisabled()) console.log('    「直播时刻」选项：禁用（旧回放没有直播时刻）');
else {
  await drawer.locator('select').selectOption('live');
  for (const label of ['章节文本', '全程字幕 SRT']) {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), drawer.getByRole('button', { name: label }).click()]);
    if (!download) { check(false, `按直播时刻导出「${label}」触发下载`); continue; }
    const file = `${outDir}/exports/live-${download.suggestedFilename()}`;
    await download.saveAs(file);
    check(readFileSync(file, 'utf8').length > 40, `按直播时刻导出「${label}」→ ${download.suggestedFilename()}`);
  }
  await drawer.locator('select').selectOption('replay');
}
await page.evaluate(() => document.activeElement?.blur()); // 下拉框有焦点时快捷键不响应（避免干扰选择）

/* 回放里的解说：从头播放，解说条应当在对应事件之后出现 */
const replayFile = await fetch(`${base}/api/replays/${gameId}`).then((r) => r.json());
if (replayFile.commentary?.length) {
  await page.keyboard.press('k');
  await page.getByLabel('回放进度').fill('0');
  await page.waitForTimeout(300);
  // 焦点还在进度条滑块上：空格应当照常生效（拖完进度条直接按空格）。
  if (await page.getByRole('button', { name: '继续' }).count()) await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  check(await page.getByRole('button', { name: '暂停' }).count() === 1, '焦点在进度条上时按空格能继续播放');
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowUp'); // 3 倍速
  const heard = [];
  const until = Date.now() + 75_000;
  while (Date.now() < until && heard.length < 2) {
    const text = (await page.locator('.commentary-bar .commentary-text').textContent().catch(() => '')) ?? '';
    const line = replayFile.commentary.find(({ line }) => text.length > 5 && line.text.startsWith(text.slice(0, 5)));
    if (line && !heard.includes(line.line.id)) {
      heard.push(line.line.id);
      const seq = await page.getByLabel('回放进度').inputValue();
      console.log(`    回放到事件 ${seq} 时播出 ${line.line.id}（存档里它紧跟事件 ${line.line.afterSeq}）：${text}`);
      if (heard.length === 1) { await page.waitForTimeout(700); await shot('05-replay-commentary'); }
    }
    await page.waitForTimeout(150);
  }
  check(heard.join() === replayFile.commentary.slice(0, 2).map(({ line }) => line.id).join(), `回放按顺序还原了前两条解说（${heard.join('、') || '无'}）`);
  await page.keyboard.press('Space');
  await page.keyboard.press('l');
  await page.waitForTimeout(500);
  await shot('06-replay-log');
  await page.keyboard.press('Escape');
  await page.keyboard.press('k');
  await page.waitForTimeout(400);
}

await page.keyboard.press('k');
await page.waitForTimeout(500);
check(await drawer.count() === 0, '按 K 收起名场面抽屉');
await page.keyboard.press('k');
await page.waitForTimeout(500);
check(await drawer.count() === 1, '再按 K 展开名场面抽屉');

/* 悬念视角：不剧透 */
await page.goto('about:blank');
await page.goto(`${base}/#/replay/${gameId}?highlights=1&view=audience`, { waitUntil: 'load' });
await page.waitForTimeout(3000);
const audienceRows = await rows();
const kinds = await page.locator('.highlight-kind').allTextContents();
const text = (await drawer.locator('.highlight-list').textContent()) ?? '';
check(audienceRows.length > 0 && audienceRows.length < godRows.length, `悬念视角 ${audienceRows.length} 个片段（少于上帝视角的 ${godRows.length} 个）`);
check(!/悍跳|真预言家|女巫救|女巫毒|守卫|狼人被放逐|平民被放逐|最后一狼/.test(text), '悬念视角的片段文案不含身份信息');
console.log(`    悬念视角的类型标签：${[...new Set(kinds)].join('、')}`);
console.log(audienceRows.map((row) => '    ' + row).join('\n'));
await shot('04-audience-drawer');

await browser.close();
const unique = [...new Set(problems)];
console.log(unique.length ? `\n发现 ${unique.length} 个问题：\n` + unique.slice(0, 20).join('\n') : '\n全部通过');
process.exit(unique.length ? 1 : 0);
