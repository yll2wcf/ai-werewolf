// 语音播放诊断：按真实浏览器的默认自动播放策略（不加放行开关）走几条进入牌桌的路径，
// 记录每个语音播放器有没有真的出声、从创建到出声隔了多久。
// 用法：node tools/audio_diag.mjs <服务地址> [输出目录]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [base = 'http://127.0.0.1:8788', outDir = 'logs/shots/audio'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const spy = () => {
  const list = window.__audios = [];
  const Original = window.Audio;
  window.Audio = function Audio(src) {
    const player = new Original(src);
    const record = { player, src, created: performance.now(), playCalls: 0, rejected: [] };
    list.push(record);
    player.addEventListener('playing', () => { record.playingAt ??= performance.now(); });
    const play = player.play.bind(player);
    player.play = () => { record.playCalls++; const result = play(); result.catch((error) => record.rejected.push(error.name)); return result; };
    return player;
  };
  window.Audio.prototype = Original.prototype;
};
const report = (page) => page.evaluate(() => (window.__audios ?? []).map((r) => ({
  file: String(r.src).slice(-12), delayMs: r.playingAt ? Math.round(r.playingAt - r.created) : null,
  playCalls: r.playCalls, rejected: [...new Set(r.rejected)].join(), paused: r.player.paused, time: +r.player.currentTime.toFixed(2),
  volume: +r.player.volume.toFixed(2), error: r.player.error?.code ?? null,
})));
const summary = (rows) => {
  const played = rows.filter((r) => r.delayMs !== null);
  const delays = played.map((r) => r.delayMs).sort((a, b) => a - b);
  return `语音播放器 ${rows.length} 个，真正出声 ${played.length} 个` +
    (delays.length ? `，出声延迟 中位 ${delays[Math.floor(delays.length / 2)]}ms / 最大 ${delays.at(-1)}ms` : '') +
    (rows.some((r) => r.rejected) ? `，被浏览器拒绝：${[...new Set(rows.map((r) => r.rejected).filter(Boolean))].join()}` : '') +
    `，音量 ${[...new Set(rows.map((r) => r.volume))].join('/')}`;
};
async function open(label) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(spy);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  [${label}] pageerror: ${e.message}`));
  return page;
}
const gate = (page) => page.locator('.audio-gate').count();

/* A. 从大厅点「开始对局」进牌桌（有用户点击） */
const a = await open('A');
await a.goto(`${base}/#/`, { waitUntil: 'load' });
await a.getByRole('button', { name: '开始对局' }).click();
await a.waitForFunction(() => window.location.hash.includes('/table'), null, { timeout: 15_000 });
await a.waitForTimeout(25_000);
console.log(`A 大厅点「开始对局」进牌桌：声音闸门 ${await gate(a) ? '出现' : '没出现'}；${summary(await report(a))}`);
await a.screenshot({ path: `${outDir}/a-from-lobby.jpg`, type: 'jpeg', quality: 80 });

/* B. 直接打开牌桌地址（新标签页 / 刷新，没有用户点击） */
const b = await open('B');
await b.goto(`${base}/#/table?view=god`, { waitUntil: 'load' });
await b.waitForTimeout(15_000);
console.log(`B 直接打开牌桌地址：声音闸门 ${await gate(b) ? '出现' : '没出现'}；${summary(await report(b))}`);
await b.screenshot({ path: `${outDir}/b-direct-before.jpg`, type: 'jpeg', quality: 80 });
if (await gate(b)) {
  await b.getByRole('button', { name: '点击进入' }).click();
  await b.waitForTimeout(15_000);
  console.log(`B 点了「点击进入」之后：声音闸门 ${await gate(b) ? '还在' : '消失'}；${summary(await report(b))}`);
}

/* C. 直接打开干净画面（clean=1，没有闸门） */
const c = await open('C');
await c.goto(`${base}/#/table?view=god&clean=1`, { waitUntil: 'load' });
await c.waitForTimeout(15_000);
console.log(`C 直接打开干净画面 clean=1：声音闸门 ${await gate(c) ? '出现' : '没出现'}；提示「在画面上点一下」${await c.getByText('浏览器拦截了自动播放').count() ? '出现' : '没出现'}；${summary(await report(c))}`);
await c.screenshot({ path: `${outDir}/c-clean.jpg`, type: 'jpeg', quality: 80 });
await c.mouse.click(960, 540);
await c.waitForTimeout(12_000);
console.log(`C 在画面上点一下之后：${summary(await report(c))}`);

/* D. 曾经点过「静音进入」或按过 M 的浏览器 */
const d = await open('D');
await d.addInitScript(() => localStorage.setItem('ww.volume.v1', JSON.stringify({ master: .8, voice: 1, ambient: .28, effects: .65, muted: true, demoSpeech: false })));
await d.goto(`${base}/#/`, { waitUntil: 'load' });
await d.goto(`${base}/#/table?view=god`, { waitUntil: 'load' });
await d.mouse.click(960, 540);
await d.waitForTimeout(12_000);
const flag = d.locator('.sound-flag');
console.log(`D 之前静音过的浏览器：「已静音」提示 ${await flag.count() ? '出现' : '没出现'}；${summary(await report(d))}`);
await d.screenshot({ path: `${outDir}/d-muted.jpg`, type: 'jpeg', quality: 80 });
if (await flag.count()) {
  await flag.click();
  await d.waitForTimeout(12_000);
  console.log(`D 点了「已静音」提示之后：提示 ${await flag.count() ? '还在' : '消失'}；${summary(await report(d))}`);
}

/* E. 「静音进入」只对这一次生效 */
const e = await open('E');
await e.goto(`${base}/#/table?view=god`, { waitUntil: 'load' });
await e.locator('.audio-gate').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
if (await gate(e)) {
  await e.getByRole('button', { name: '静音进入' }).click();
  await e.waitForTimeout(800);
  const saved = await e.evaluate(() => localStorage.getItem('ww.volume.v1'));
  console.log(`E 点「静音进入」：「已静音」提示 ${await e.locator('.sound-flag').count() ? '出现' : '没出现'}；写进本机设置的静音 = ${saved ? JSON.parse(saved).muted : '（没有写入）'}`);
} else console.log('E 声音闸门没有出现，跳过');

await fetch(`${base}/api/games/current/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
await browser.close();
