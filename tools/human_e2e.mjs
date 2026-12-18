// 真人参战的浏览器端到端验收：1 号座位由无头浏览器扮演真人，其余座位是脚本 Bot。
// 用法：node tools/human_e2e.mjs <服务地址> <板子> <1号身份> [输出目录]
// 例：  node tools/human_e2e.mjs http://127.0.0.1:8788 quick6 werewolf logs/shots
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [base = 'http://127.0.0.1:8788', boardId = 'quick6', wantRole = 'werewolf', outDir = 'logs/shots'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const json = async (path, body) => {
  const res = await fetch(base + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
};

const meta = await json('/api/meta');
const board = meta.boards.find((b) => b.id === boardId);
if (!board) throw new Error('未知板子 ' + boardId);
// 导演模式：把想验的身份放到 1 号座位，其余顺延。
const roles = [...board.roles];
const at = roles.indexOf(wantRole);
if (at < 0) throw new Error(`板子 ${boardId} 没有身份 ${wantRole}`);
roles.splice(at, 1);
roles.unshift(wantRole);
const seats = meta.personas.slice(0, board.playerCount).map((p, i) => ({
  seat: i + 1, name: i === 0 ? '真人玩家' : p.name, personaId: p.id, avatar: p.avatar, voice: p.voice,
  brain: i === 0 ? { kind: 'human' } : { kind: 'scripted', level: 'basic' },
  modelLabel: i === 0 ? '真人' : '脚本玩家',
}));
await json('/api/games/current/stop', {}).catch(() => {});
const { gameId } = await json('/api/games', { boardId, seats, roleAssignment: roles, seed: `human-${wantRole}` });
console.log(`已开局 ${board.name} · 1 号 = ${wantRole} · ${gameId}`);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(`console: ${m.text().slice(0, 200)}`); });
page.on('response', (r) => { // /assets/audio/*.mp3 是可选的音效覆盖文件，不存在时回退到程序合成音效，404 属正常。
  if (r.status() >= 400 && !r.url().includes('/assets/audio/')) errors.push(`HTTP ${r.status()} ${r.url()}`); });
await page.goto(`${base}/#/table?view=seat:1`, { waitUntil: 'load' });

const panel = page.locator('section[aria-label="真人决策"]');
const seen = new Map();
const shot = (name) => page.screenshot({ path: `${outDir}/human-${wantRole}-${name}.jpg`, type: 'jpeg', quality: 80 });
const click = async (name) => {
  const button = panel.getByRole('button', { name, exact: true });
  if (await button.count() && await button.first().isEnabled()) { await button.first().click(); return true; }
  return false;
};

let lastTitle = '';
let stuckSince = Date.now();
const started = Date.now();
let over = false;
while (Date.now() - started < 8 * 60_000) {
  const state = await json('/api/games/current');
  if (!state.game || state.game.status !== 'running') { over = true; break; }
  if (!await panel.count()) { await page.waitForTimeout(250); stuckSince = Date.now(); continue; }
  const title = (await panel.locator('h2').textContent().catch(() => '')) ?? '';
  if (!title) continue;
  const first = !seen.has(title);
  seen.set(title, (seen.get(title) ?? 0) + 1);
  if (first) { await page.waitForTimeout(600); await shot(`${seen.size}-${title}`); }
  if (title !== lastTitle) { lastTitle = title; stuckSince = Date.now(); }
  if (Date.now() - stuckSince > 45_000) { errors.push(`决策面板卡在「${title}」超过 45 秒`); await shot('stuck'); break; }

  const textarea = panel.locator('textarea');
  if (await textarea.count()) {
    await textarea.fill(title.includes('夜聊') ? '今晚先刀后置位，白天我来悍跳。' : '我是好人牌，先听后面的发言，票会跟着逻辑走。');
    await click('发言');
  } else if (title === '女巫用药') {
    // 能救就救一次，之后都不用药，顺带验证解药开关和确认按钮。
    const toggle = panel.getByText('使用解药');
    if (seen.get(title) === 1 && await toggle.count()) await toggle.click().catch(() => {});
    await click('提交') || await click('确认不用药');
  } else if (await panel.locator('.target-button').count()) {
    await panel.locator('.target-button').first().click();
    await click('提交');
  } else {
    await click('上警') || await click('留在警上') || await click('警左 · 递增') || await click('提交');
  }
  await page.waitForTimeout(400);
}

await page.waitForTimeout(2500);
await shot('end');
// 私有信息面板：真人随时能查自己的身份和记录。
const info = page.getByRole('button', { name: '我的信息' });
if (await info.count()) { await info.click(); await page.waitForTimeout(500); await shot('info'); }
const result = (await json('/api/replays')).find((r) => r.gameId === gameId);
await browser.close();

console.log('经历的决策：' + [...seen].map(([k, n]) => `${k}×${n}`).join('、'));
console.log(over ? `对局正常结束 · 胜方 ${result?.winner ?? '未知'} · 第 ${result?.days ?? '?'} 天` : '⚠️ 对局未在时限内结束');
if (errors.length) console.log('问题：\n' + [...new Set(errors)].slice(0, 12).join('\n'));
process.exit(over && !errors.length ? 0 : 1);
