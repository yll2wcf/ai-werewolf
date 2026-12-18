// 视觉验收用的截图工具：node tools/shot.mjs <输出目录> <名字=URL[@等待毫秒]> ...
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [outDir, ...targets] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });
for (const t of targets) {
  const eq = t.indexOf('=');
  const name = t.slice(0, eq);
  let url = t.slice(eq + 1);
  let wait = 2500;
  const at = url.lastIndexOf('@');
  if (at > 0 && /^\d+$/.test(url.slice(at + 1))) { wait = Number(url.slice(at + 1)); url = url.slice(0, at); }
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 80 });
  console.log(`✓ ${name}`);
}
if (errors.length) console.log('页面报错：\n' + [...new Set(errors)].slice(0, 12).join('\n'));
await browser.close();
