// 接入第三方模型的界面验收：起一个本地的假 OpenAI 兼容接口，在模型库里新增档案 → 测试 → 启用 → 分配到座位 → 开局。
// 用法：node tools/model_e2e.mjs <服务地址> [输出目录]   （建议对着临时数据目录的服务跑，不要动正式的模型库）
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';

const [base = 'http://127.0.0.1:8788', outDir = 'logs/shots/models'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const problems = [];
const check = (ok, text) => { console.log(`${ok ? '✓' : '✗'} ${text}`); if (!ok) problems.push(text); };

/* 假的 OpenAI 兼容接口：只认 Bearer sk-test-123，其余返回 401 */
const KEY = 'sk-test-123';
const calls = [];
const mock = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    const send = (status, payload) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(payload)); };
    calls.push({ url: request.url, auth: request.headers.authorization === `Bearer ${KEY}`, model: JSON.parse(body || '{}').model });
    if (request.url !== '/v1/chat/completions') return send(404, { error: { message: 'not found' } });
    if (request.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: { message: 'Incorrect API key provided' } });
    // 「测试」要一句问候（greeting）；对局里的决策要带 notes（给自己的备忘）。
    const system = JSON.parse(body).messages?.[0]?.content ?? '';
    const content = system.includes('greeting') ? { greeting: '大家好，我是第三方测试模型。' }
      : { thought: '先苟住。', speech: '我是第三方测试模型，这轮先过。', notes: '', target: null, run: false };
    send(200, { id: 'mock', object: 'chat.completion', model: 'mock-model', choices: [{ index: 0, finish_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify(content) } }] });
  });
});
await new Promise((resolve) => mock.listen(9911, '127.0.0.1', resolve));

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const shot = (name) => page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 80 });
const visible = (locator, timeout = 8000) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);

// 清掉上一次运行留下的同名测试档案。
for (const old of (await fetch(`${base}/api/providers`).then((r) => r.json())).filter((p) => p.name === '测试 · 第三方模型')) {
  await fetch(`${base}/api/providers/${encodeURIComponent(old.id)}`, { method: 'DELETE' });
}

/* 1. 模型库：新增自定义模型 */
await page.goto(`${base}/#/?tab=models`, { waitUntil: 'load' });
check(await visible(page.getByRole('button', { name: '新增自定义模型' })), '大厅「模型库」页打开，有「新增自定义模型」');
await shot('01-library');
await page.getByRole('button', { name: '新增自定义模型' }).click();
const form = page.getByRole('dialog');
await form.getByLabel('档案名称').fill('测试 · 第三方模型');
await form.getByLabel('接口地址').fill('http://127.0.0.1:9911/v1');
await form.getByLabel('接口密钥').fill('wrong-key');
await form.getByLabel('模型名').fill('mock-model');
await form.getByLabel('徽章文字').fill('Mock');
await shot('02-form');
await form.getByRole('button', { name: '保存档案' }).click();
const card = page.locator('.provider-card', { hasText: '测试 · 第三方模型' });
check(await visible(card), '保存后模型库里出现新档案');

/* 2. 测试：密钥错的时候报出接口返回的原因；改对以后连接成功 */
await card.getByRole('button', { name: '测试', exact: true }).click();
check(await visible(card.getByText('连接失败')), '密钥填错时「测试」显示连接失败');
const failure = (await card.locator('.test-result').textContent()) ?? '';
check(/401/.test(failure) && !failure.includes('wrong-key'), `失败原因里有接口返回的状态码，且不泄露密钥（${failure.replace(/\s+/g, ' ').slice(0, 90)}）`);
await card.getByRole('button', { name: '编辑' }).click();
await form.getByLabel('接口密钥').fill(KEY);
await form.getByText('启用档案').click();
await form.getByRole('button', { name: '保存档案' }).click();
await page.waitForTimeout(800);
await card.getByRole('button', { name: '测试', exact: true }).click();
check(await visible(card.getByText('连接成功')), '密钥改对后「测试」显示连接成功');
await shot('03-tested');
const listed = await fetch(`${base}/api/providers`).then((r) => r.json());
const saved = listed.find((p) => p.name === '测试 · 第三方模型');
check(saved?.enabled === true && !JSON.stringify(saved).includes(KEY), `档案已启用，接口返回的密钥是打码的（${saved?.apiKey}）`);

/* 3. 分配到座位并开局 */
await page.goto(`${base}/#/`, { waitUntil: 'load' });
await page.getByRole('button', { name: /预女\s*6 人/ }).or(page.locator('.board-card', { hasText: '6 人' })).first().click().catch(() => {});
await page.waitForTimeout(500);
const mass = page.getByLabel('全部设为某个模型');
const options = await mass.locator('option').allTextContents();
check(options.some((text) => text.includes('测试 · 第三方模型') || text.includes('Mock')), `「全部设为…」里能选到新模型（${options.join(' / ').slice(0, 120)}）`);
const value = await mass.locator('option', { hasText: /测试 · 第三方模型|Mock/ }).first().getAttribute('value');
await mass.selectOption(value);
await page.waitForTimeout(500);
await shot('04-seats');
calls.length = 0;
await page.getByRole('button', { name: '开始对局' }).click();
await page.waitForFunction(() => window.location.hash.includes('/table'), null, { timeout: 15_000 }).catch(() => {});
await page.waitForTimeout(25_000);
await shot('05-table');
const game = (await fetch(`${base}/api/games/current`).then((r) => r.json())).game;
check(game?.status === 'running' && game.seats.every((seat) => seat.modelLabel === 'Mock'), `对局已开始，${game?.seats?.length} 个座位都是新模型`);
check(calls.length > 0 && calls.every((call) => call.auth && call.url === '/v1/chat/completions' && call.model === 'mock-model'), `对局中假接口收到 ${calls.length} 次调用，地址、密钥、模型名都正确`);
await page.getByRole('button', { name: '对局日志', exact: true }).click();
await page.waitForTimeout(600);
const spoken = await page.locator('.drawer').getByText('我是第三方测试模型').count();
check(spoken > 0, `新模型的回答被采纳并演出（日志里有 ${spoken} 条它的发言）`);
await shot('06-log');
await fetch(`${base}/api/games/current/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

await browser.close();
mock.close();
const unique = [...new Set(problems)];
console.log(unique.length ? `\n发现 ${unique.length} 个问题：\n` + unique.join('\n') : '\n全部通过');
process.exit(unique.length ? 1 : 0);
