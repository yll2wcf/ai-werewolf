// 演示模式的语音验收：按浏览器默认的自动播放策略（不加放行开关）走两条进演示的路径，
// 报告配音准备用了多久、语音播放器有没有真的出声、字幕有没有跟着语音走。不会开真实对局，不调用大模型。
// 用法：node tools/demo_audio.mjs [服务地址] [输出目录]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [base = 'http://127.0.0.1:8787', outDir = 'logs/shots/demo-audio'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const problems = [];
const check = (ok, text) => { console.log(`${ok ? '✓' : '✗'} ${text}`); if (!ok) problems.push(text); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const spy = () => {
  const list = window.__audios = [];
  const Original = window.Audio;
  window.Audio = function Audio(src) {
    const player = new Original(src);
    const record = { player, src, playCalls: 0, rejected: [] };
    list.push(record);
    player.addEventListener('playing', () => { record.playing = true; });
    const play = player.play.bind(player);
    player.play = () => { record.playCalls++; const result = play(); result.catch((error) => record.rejected.push(error.name)); return result; };
    return player;
  };
  window.Audio.prototype = Original.prototype;
};
const report = (page) => page.evaluate(() => (window.__audios ?? []).map((r) => ({
  tts: String(r.src).includes('/tts/'), playing: !!r.playing, rejected: [...new Set(r.rejected)].join(), time: +r.player.currentTime.toFixed(2), volume: +r.player.volume.toFixed(2),
})));
async function open() {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(spy);
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return page;
}
const tableReady = (page) => page.locator('.table-window .seat, .table-window .seat-card, .table-window [class*="seat"]').first().waitFor({ state: 'attached', timeout: 90_000 });

/* A. 大厅点「观看演示」（有一次点击，浏览器允许出声） */
const a = await open();
await a.goto(`${base}/#/`, { waitUntil: 'load' });
const started = Date.now();
await a.getByRole('link', { name: '观看演示' }).click();
const progress = [];
const watch = setInterval(async () => { const text = await a.locator('.table-status p').first().textContent().catch(() => null); if (text && progress.at(-1) !== text) progress.push(text); }, 120);
await a.locator('.table-status').waitFor({ state: 'detached', timeout: 90_000 }).catch(() => {});
clearInterval(watch);
const loadMs = Date.now() - started;
console.log(`  配音准备 ${(loadMs / 1000).toFixed(1)} 秒；加载页进度：${progress.length ? progress[0] + ' … ' + progress.at(-1) : '（太快，没来得及显示）'}`);
check(loadMs < 60_000, `从点击到进入演示牌桌用时 ${(loadMs / 1000).toFixed(1)} 秒`);
await a.waitForTimeout(22_000);
const rows = await report(a);
const voices = rows.filter((r) => r.tts);
check(voices.length >= 2, `演示里创建了 ${voices.length} 个语音播放器（服务端合成的人声）`);
check(voices.some((r) => r.playing) && voices.every((r) => !r.rejected), `其中 ${voices.filter((r) => r.playing).length} 个真正出声，没有被浏览器拦截（音量 ${[...new Set(voices.map((r) => r.volume))].join('/')}）`);
check(await a.locator('.audio-gate').count() === 0, '从大厅点进来不出现“启用声音”的闸门');
check(await a.getByText('没配上语音').count() === 0, '没有出现“没配上语音”的提示');
await a.screenshot({ path: `${outDir}/a-from-lobby.jpg`, type: 'jpeg', quality: 80 });
// 字幕：等到一段发言，确认字幕在随语音推进
const captions = a.locator('.caption-scroll p');
// 演示开头是一整夜的旁白和夜间行动，第一段白天发言大约在 75 秒处。
await a.locator('.speech-scene .caption-scroll').first().waitFor({ state: 'visible', timeout: 150_000 }).catch(() => {});
await a.waitForTimeout(600);
const first = await captions.count();
const sample = await captions.allTextContents();
await a.waitForTimeout(3500);
const later = await captions.count();
console.log(`  发言字幕：一开始 ${first} 句（${sample.join('').slice(0, 24)}…），3.5 秒后 ${later} 句`);
check(first >= 1 && later >= first, '发言字幕按语音的分句时间逐句出现');
await a.screenshot({ path: `${outDir}/a-speech.jpg`, type: 'jpeg', quality: 80 });

/* B. 直接打开演示地址（没有点击，浏览器会拦截自动播放）→ 闸门 →「点击进入」 */
const b = await open();
const startedB = Date.now();
await b.goto(`${base}/#/table?demo=1`, { waitUntil: 'load' });
// 这里不能用 waitFor / evaluate 等待：自动化工具的这些调用会被浏览器当成“用户操作过页面”，闸门就测不出来了。
await b.waitForTimeout(9000);
const gated = await b.locator('.audio-gate').count();
check(await b.locator('.table-status').count() === 0, `配音有缓存时，直接打开演示地址 9 秒内已进入牌桌（${((Date.now() - startedB) / 1000).toFixed(1)} 秒时检查）`);
check(gated > 0, '直接打开演示地址时出现“启用声音”的闸门');
if (gated) {
  await b.getByRole('button', { name: '点击进入' }).click();
  await b.waitForTimeout(15_000);
  const later = (await report(b)).filter((r) => r.tts);
  check(later.some((r) => r.playing), `点了「点击进入」之后语音出声（${later.filter((r) => r.playing).length}/${later.length} 个播放器）`);
}
await b.screenshot({ path: `${outDir}/b-direct.jpg`, type: 'jpeg', quality: 80 });

await browser.close();
console.log(problems.length ? `\n发现 ${problems.length} 个问题：\n` + [...new Set(problems)].join('\n') : '\n全部通过');
process.exit(problems.length ? 1 : 0);
