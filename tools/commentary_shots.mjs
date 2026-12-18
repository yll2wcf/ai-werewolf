// 现场对局的解说验收：同时开上帝视角和悬念视角两个页面，解说条每次出现时截图，直到对局结束。
// 用法：node tools/commentary_shots.mjs <服务地址> [输出目录] [最多截几张]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [base = 'http://127.0.0.1:8787', outDir = 'logs/shots/m2-live', max = '8'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
async function open(view) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => errors.push(`[${view}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(`[${view}] console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/assets/audio/')) errors.push(`[${view}] HTTP ${r.status()} ${r.url().replace(base, '')}`); });
  await page.goto(`${base}/#/table?view=${view}`, { waitUntil: 'load' });
  return page;
}
const god = await open('god');
const audience = await open('audience');
const seen = { god: new Set(), audience: new Set() };
let shots = 0;
const started = Date.now();
let gameId = '';
while (Date.now() - started < 40 * 60_000) {
  const state = await fetch(`${base}/api/games/current`).then((r) => r.json()).catch(() => null);
  gameId = state?.game?.gameId ?? gameId;
  for (const [name, page] of [['god', god], ['audience', audience]]) {
    const bar = page.locator('.commentary-bar');
    if (!await bar.count()) continue;
    const text = (await bar.locator('.commentary-text').textContent().catch(() => '')) ?? '';
    const key = text.slice(0, 6);
    if (text.length < 8 || seen[name].has(key)) continue;
    seen[name].add(key);
    console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${name} 解说条：${text}`);
    if (shots < Number(max)) { await page.waitForTimeout(1200); await page.screenshot({ path: `${outDir}/commentary-${name}-${++shots}.jpg`, type: 'jpeg', quality: 80 }); }
  }
  if (state?.game && state.game.status !== 'running') break;
  await new Promise((resolve) => setTimeout(resolve, 400));
}
await god.waitForTimeout(25_000); // 终局解说最多等 20 秒
for (const [name, page] of [['god', god], ['audience', audience]]) {
  const bar = page.locator('.commentary-bar .commentary-text');
  if (await bar.count()) console.log(`[终局] ${name} 解说条：${await bar.textContent()}`);
  await page.screenshot({ path: `${outDir}/gameover-${name}.jpg`, type: 'jpeg', quality: 80 });
}
await browser.close();
console.log(`对局 ${gameId} · 上帝视角见到 ${seen.god.size} 条解说 · 悬念视角见到 ${seen.audience.size} 条`);
if (errors.length) console.log('页面报错：\n' + [...new Set(errors)].slice(0, 12).join('\n'));
