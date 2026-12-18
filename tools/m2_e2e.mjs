// 局域网联机的浏览器端到端验收：1 个房主 + 2 个入座访客 + 1 个旁观访客，其余座位是脚本 Bot。
// 房主走回环地址，访客走本机的局域网 IP（服务端按连接对端判断身份，所以同一台机器就能验访客权限）。
// 用法：node tools/m2_e2e.mjs <房主地址> <访客地址> [输出目录]
// 例：  node tools/m2_e2e.mjs http://127.0.0.1:8788 http://10.0.0.5:8788 logs/shots/m2
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [hostBase = 'http://127.0.0.1:8788', guestBase, outDir = 'logs/shots/m2'] = process.argv.slice(2);
if (!guestBase) { console.error('需要访客地址（本机局域网 IP）'); process.exit(2); }
mkdirSync(outDir, { recursive: true });

const problems = [];
const check = (ok, text) => { console.log(`${ok ? '✓' : '✗'} ${text}`); if (!ok) problems.push(text); };
const hostApi = async (path, init) => {
  const res = await fetch(hostBase + path, init);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const meta = (await hostApi('/api/meta')).body;
const board = meta.boards.find((b) => b.id === 'quick6');
const seats = meta.personas.slice(0, board.playerCount).map((p, i) => i < 2
  ? { seat: i + 1, name: p.name, personaId: p.id, avatar: '/assets/avatars/traveler.webp', voice: p.voice, brain: { kind: 'human' }, modelLabel: '真人玩家', modelColor: '#e6b867' }
  : { seat: i + 1, name: p.name, personaId: p.id, avatar: p.avatar, voice: p.voice, brain: { kind: 'scripted', level: 'basic' }, modelLabel: '脚本Bot', modelColor: '#b69b72' });
// 环境变量 M2_COMMENTARY=<模型档案 id> 时打开悬念视角的 AI 解说（会真实调用模型），顺带验证解说的下发范围和刷新后的恢复。
const commentator = process.env.M2_COMMENTARY;
const setup = { boardId: board.id, seats, rules: { ...board.rules }, allowSpectators: true, seed: 'm2-e2e',
  ...(commentator && { presentation: { commentary: { enabled: true, providerId: commentator, perspective: 'public', maxChars: 70,
    voice: { engine: 'edge', voiceId: 'zh-CN-YunjianNeural', rate: '+12%', pitch: '+0Hz' } } } }) };
await hostApi('/api/games/current/stop', post({}));
await hostApi('/api/room', { method: 'DELETE' });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
async function open(label, base, viewport = { width: 1920, height: 1080 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { // /assets/audio/*.mp3 是可选的音效覆盖文件，404 属正常。
    if (r.status() >= 400 && !r.url().includes('/assets/audio/')) problems.push(`[${label}] HTTP ${r.status()} ${r.url().replace(base, '')}`); });
  const shot = (name) => page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 80 });
  const go = async (hash) => { await page.goto(`${base}/${hash}`, { waitUntil: 'load' }); await page.waitForTimeout(900); };
  return { label, page, shot, go, context };
}
const hashOf = (page) => page.evaluate(() => window.location.hash);
const waitHash = (page, part, timeout = 15_000) => page.waitForFunction((p) => window.location.hash.includes(p), part, { timeout }).then(() => true, () => false);
const visible = (locator, timeout = 8000) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);

/* ── 1. 房主：配置页 → 创建房间 ── */
const host = await open('房主', hostBase);
await host.context.addInitScript((value) => { if (!localStorage.getItem('ww.lobby.v1')) localStorage.setItem('ww.lobby.v1', value); }, JSON.stringify(setup));
await host.go('#/');
const createRoom = host.page.getByRole('button', { name: '创建联机房间' });
check(await visible(createRoom), '配置页有真人座位时出现「创建联机房间」');
await host.page.getByRole('button', { name: /演出与规则/ }).click();
await host.page.waitForTimeout(400);
check(await visible(host.page.getByText('允许访客旁观')), '配置页有「允许访客旁观」开关');
check(await visible(host.page.getByLabel('AI 解说设置')), '配置页有 AI 解说设置');
await host.shot('01-setup');
await createRoom.click();
check(await waitHash(host.page, '/room'), '创建后进入房间页');
check(await visible(host.page.locator('.room-qr')), '房间页显示二维码');
check(await visible(host.page.getByText(guestBase, { exact: true })), `房间页显示局域网地址 ${guestBase}`);
await host.shot('02-room-empty');

/* ── 2. 访客：被限制在入座页，选座入座 ── */
const a = await open('访客A', guestBase);
await a.go('#/');
check(await visible(a.page.locator('.join-page')) && !(await a.page.locator('.host-room').count()), '访客打开首页只能看到入座页');
await a.go('#/room');
check(await visible(a.page.locator('.join-page')) && !(await a.page.locator('.host-room').count()), '访客打开房间管理页被挡回入座页');
await a.shot('03-join-select');
async function join(guest, seat, name) {
  await guest.page.getByPlaceholder('输入 1–12 个字').fill(name);
  await guest.page.getByRole('button', { name: `选择 ${seat} 号座位` }).click();
  await guest.page.getByRole('button', { name: '入座', exact: true }).click();
  return visible(guest.page.getByText(`已入座 ${seat} 号`));
}
check(await join(a, 1, '阿青'), '访客 A 入座 1 号');
await a.shot('04-join-claimed');

const b = await open('访客B', guestBase, { width: 390, height: 844 }); // 手机竖屏
await b.go('#/join');
await b.shot('05-join-phone');
check(await join(b, 2, '小北'), '访客 B（手机尺寸）入座 2 号');
check(await visible(host.page.getByText('已入座 2 / 2')), '房主端实时看到 2 / 2 入座');
check(await host.page.locator('.room-seat-state[data-online="true"]').count() === 2, '房主端两个真人座位都显示在线');
await host.shot('06-room-full');

/* ── 3. 请离与重新入座 ── */
await host.page.getByRole('button', { name: '请离 2 号玩家' }).click();
check(await visible(b.page.getByRole('heading', { name: '选择座位' })), '被请离的访客回到选座状态');
check(await b.page.evaluate(() => localStorage.getItem('ww.room.seat.v1')) === null, '被请离后本地凭证已清除');
check(await join(b, 2, '小北'), '访客 B 重新入座 2 号');

const c = await open('旁观C', guestBase);
await c.go('#/join');

/* ── 4. 房主开始，访客自动进牌桌 ── */
await host.page.getByRole('button', { name: '开始对局' }).click();
check(await waitHash(host.page, '/table?view=god'), '房主进入上帝视角牌桌');
check(await waitHash(a.page, '/table?view=seat:1'), '访客 A 自动进入 1 号玩家视角');
check(await waitHash(b.page, '/table?view=seat:2'), '访客 B 自动进入 2 号玩家视角');
const watch = c.page.getByRole('link', { name: '旁观' });
check(await visible(watch), '未入座访客看到「对局已经开始」和旁观入口');
await watch.click();
check(await waitHash(c.page, '/table?view=audience'), '旁观访客进入悬念视角');
await b.page.setViewportSize({ width: 844, height: 390 }); // 手机横屏打牌
const game = (await hostApi('/api/games/current')).body?.game;
check(game?.seats?.[0]?.name === '阿青' && game?.seats?.[1]?.name === '小北', '对局里真人座位的名字是玩家昵称');

/* ── 5. 两位访客把这局打完 ── */
async function play(guest) {
  const panel = guest.page.locator('section[aria-label="真人决策"]');
  const click = async (name) => {
    const button = panel.getByRole('button', { name, exact: true });
    if (await button.count() && await button.first().isEnabled()) { await button.first().click(); return true; }
    return false;
  };
  const seen = new Map();
  let lastTitle = '', stuckSince = Date.now();
  while (!over) {
    if (!await panel.count()) { await guest.page.waitForTimeout(250); stuckSince = Date.now(); continue; }
    const title = (await panel.locator('h2').textContent().catch(() => '')) ?? '';
    if (!title) continue;
    if (!seen.has(title) && seen.size < 2) { await guest.page.waitForTimeout(500); await guest.shot(`07-${guest.label}-${seen.size + 1}-${title}`); }
    seen.set(title, (seen.get(title) ?? 0) + 1);
    if (title !== lastTitle) { lastTitle = title; stuckSince = Date.now(); }
    if (Date.now() - stuckSince > 45_000) { problems.push(`[${guest.label}] 决策面板卡在「${title}」超过 45 秒`); await guest.shot(`stuck-${guest.label}`); return seen; }
    const textarea = panel.locator('textarea');
    if (await textarea.count()) {
      await textarea.fill(title.includes('夜聊') ? '今晚先刀后置位。' : `我是${guest.label}，先听后面的发言再投票。`);
      await click('发言');
    } else if (title === '女巫用药') {
      await click('提交') || await click('确认不用药');
    } else if (await panel.locator('.target-button').count()) {
      await panel.locator('.target-button').first().click();
      await click('提交');
    } else {
      await click('上警') || await click('留在警上') || await click('警左 · 递增') || await click('提交');
    }
    await guest.page.waitForTimeout(400);
  }
  return seen;
}
let over = false;
const started = Date.now();
const watcher = (async () => {
  while (Date.now() - started < 8 * 60_000) {
    const state = (await hostApi('/api/games/current')).body;
    if (!state?.game || state.game.status !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  over = true;
})();
// 开局后各截一张，确认访客界面没有房主的控制项。
await a.page.waitForTimeout(1500);
const views = await a.page.getByLabel('切换视角').locator('option').evaluateAll((options) => options.map((option) => option.value));
check(await a.page.getByRole('button', { name: '跳过' }).count() === 0 && views.join() === 'seat:1', `入座访客的牌桌没有演出控制，视角只有自己的座位（${views.join()}）`);
check(await c.page.getByRole('button', { name: '跳过' }).count() === 0, '旁观访客的牌桌没有演出控制');
check(await host.page.getByRole('button', { name: '跳过' }).count() === 1, '房主的牌桌有演出控制');
await c.shot('08-spectator-table');
const [seenA, seenB] = await Promise.all([play(a), play(b), watcher]);
const final = (await hostApi('/api/games/current')).body?.game;
check(final?.status === 'finished', `对局正常结束（状态 ${final?.status}，用时 ${Math.round((Date.now() - started) / 1000)} 秒）`);
console.log(`  访客 A 的决策：${[...seenA].map(([k, n]) => `${k}×${n}`).join('、') || '无'}`);
console.log(`  访客 B 的决策：${[...seenB].map(([k, n]) => `${k}×${n}`).join('、') || '无'}`);

/* ── 6. 结算与回到房间 ── */
await host.page.waitForTimeout(6000);
await host.shot('09-host-gameover');
await a.shot('10-guest-gameover');
await b.shot('11-guest-phone-gameover');
if (commentator) {
  // 终局解说最多等 20 秒；悬念视角的解说发给房主和旁观者，不发给入座的玩家。
  const logged = async (guest) => {
    const toggle = guest.page.getByRole('button', { name: '对局日志', exact: true });
    await toggle.click();
    await guest.page.waitForTimeout(600);
    const count = await guest.page.locator('.drawer').getByText('· 解说').count();
    await toggle.click();
    return count;
  };
  await host.page.waitForTimeout(24_000);
  const hostLines = await logged(host);
  check(hostLines > 0, `房主的日志里有解说（${hostLines} 条）`);
  check(await logged(c) === hostLines, '旁观访客（悬念视角）收到同样多的解说');
  check(await logged(a) === 0, '入座访客（玩家视角）收不到解说');
  await host.go('#/table?view=god');
  await host.page.waitForTimeout(1500);
  check(await logged(host) === hostLines, '房主刷新页面后，日志里的解说还在');
  await host.shot('09b-host-reload-log');
}
const room = (await hostApi('/api/room')).body?.room;
check(room?.status === 'waiting' && room.seats.filter((s) => s.claimed).length === 2, '对局结束后房间回到等待状态，入座关系保留');
const back = a.page.getByRole('link', { name: '返回房间' });
check(await visible(back, 20_000), '访客结算画面有「返回房间」');
await back.click();
check(await visible(a.page.getByText('已入座 1 号')), '访客回到入座页仍是已入座');

/* ── 6b. 再来一局：座位保留，访客自动回到牌桌；访客刷新页面后回到自己的座位 ── */
const again = host.page.getByRole('button', { name: '再来一局' });
check(await visible(again, 20_000), '房主结算画面有「再来一局」');
await again.click();
check(await waitHash(a.page, '/table?view=seat:1'), '再来一局后，在入座页等待的访客 A 自动回到牌桌');
const second = (await hostApi('/api/games/current')).body?.game;
check(second?.status === 'running' && second.gameId !== final?.gameId && second.seats?.[1]?.name === '小北', '第二局已开始，真人座位和昵称保留');
await b.go('#/');
check(await waitHash(b.page, '/table?view=seat:2'), '访客 B 重新打开首页后自动回到 2 号座位的牌桌');
check(await visible(b.page.getByRole('button', { name: '我的身份牌' })), '访客 B 回到牌桌后能看到自己的身份牌入口');
await hostApi('/api/games/current/stop', post({}));
await host.page.waitForTimeout(1500);
check((await hostApi('/api/room')).body?.room?.status === 'waiting', '房主中止第二局后房间回到等待状态');
await host.go('#/room');
check(await waitHash(host.page, '/room') && await visible(host.page.locator('.host-room')), '房主回到房间页');

/* ── 7. 关闭房间 ── */
await host.page.getByRole('button', { name: '关闭房间' }).click();
await host.page.getByRole('button', { name: '确认关闭' }).click();
check(await visible(a.page.getByText('房主还没有创建房间')), '关房后访客看到「房主还没有创建房间」');
check(await a.page.evaluate(() => localStorage.getItem('ww.room.seat.v1')) === null, '关房后访客的本地凭证已清除');
await a.shot('12-join-empty');

await browser.close();
const unique = [...new Set(problems)];
console.log(unique.length ? `\n发现 ${unique.length} 个问题：\n` + unique.slice(0, 30).join('\n') : '\n全部通过');
process.exit(unique.length ? 1 : 0);
