# 任务：规则引擎 `packages/engine`

**归你所有的目录**：`packages/engine/`（`src/` 与 `test/`）。

## 目标

实现 `runGame: RunGame`（类型见 `packages/shared/src/api.ts`），把 `docs/GDD.md` 第 3 章的规则完整、精确地实现为一个**纯逻辑、无 IO、可用种子复现**的异步流程：

```ts
import { runGame } from '@ww/engine';
const result = await runGame({ gameId, seed, board, rules, roleAssignment? }, { decide, emit, signal? });
```

- 需要玩家做选择时 `await ports.decide(req)`；每产生一个事件 `await ports.emit(event)`（必须 await，外部靠它控制演出节奏）。
- 同时进行的决策（上警、投票、退水、狼人提交刀口）用 `Promise.all` 并发请求。
- 引擎自己维护权威状态；事件流经 `applyEvent` reduce 后必须与引擎状态一致。

## 硬性要求

1. **永不卡死、永不因坏输入抛错**：`decide` reject、返回 `null`/垃圾对象/非法座位号时，逐字段用 `randomLegalResponse(req, rng)` 兜底（保留合法的 `thought`/`speech`）。只有 `signal` 中止时抛 `GameAbortedError`（每个决策点前检查）。
2. **确定性**：所有随机（洗牌、起始发言位、兜底）来自由 `seed` 初始化的 PRNG（自己实现 mulberry32/xmur3 即可，不要用 `Math.random`）。同种子 + 同样的决策响应 ⇒ 事件流逐字节一致。
3. **可见性正确**：严格按 `events.ts` 注释设置每个事件的 `vis`。任何泄露身份或夜间信息的事件都不能是 `public`。
4. **seq 从 1 开始严格递增**；`day`：发牌阶段为 0，第 N 夜与第 N 天均为 N。
5. 请求 id 全局唯一，形如 `d{day}-{kind}-s{seat}-{自增}`。
6. 只向“该决策合法的座位”发请求：例如不向死人要投票；`candidates` 必须恰好是合法目标集合。

## 事件发出顺序（精确规格）

**开局**：`game_start`(public) → 每个座位一条 `deal`(vis={seats:[seat]}，狼人的 `teammates` = 其他狼) → `phase: setup` → `narrate: game_start`。

**夜晚 N**（若 N > rules.maxDays：直接 `game_over` 平局）：`phase: night` → `narrate: night_start`，然后按顺序执行板子里存在的环节（板子没有该角色则整段跳过；角色已死则只发 `night_step`/`narrate`，不发决策）：

- 守卫：`night_step guard begin` → `narrate guard_open` → [decide `guard_protect`，candidates = 存活者去掉上一晚守护的人] → `thought`? → `guard_protect`(vis=守卫) → `narrate guard_close` → `night_step guard end`。
- 狼人：`night_step wolf begin` → `narrate wolf_open` → 夜聊：存活狼 ≥ 2 时进行 `rules.wolfChatRounds` 轮，每轮按座位号依次 decide `wolf_chat` → `thought`? → `wolf_chat`(vis=wolves) → 所有存活狼并发 decide `wolf_kill`（candidates = 全部存活者）→ 各自 `thought`? → `wolf_kill`(vis=wolves，含每只狼的票和最终 target) → `narrate wolf_close` → `night_step wolf end`。
  - 刀口决定：得票最多的目标；平票取“座位号最小的狼”所投的那个；全员 null = 空刀。
- 女巫：`night_step witch begin` → `narrate witch_open` → 若女巫存活：解药还在则发 `witch_info`(vis=女巫，victim=刀口或 null) → decide `witch_act`（`victim` 仅解药在时给出；`canSave` = 解药在 && victim != null && 自救规则允许；`canPoison` = 毒药在；`poisonCandidates` = 除自己外的存活者）→ `thought`? → `witch_act`(vis=女巫)。同时给出 save 与 poison 时只执行 save。→ `narrate witch_close` → `night_step witch end`。
- 预言家：`night_step seer begin` → `narrate seer_open` → [decide `seer_check`，candidates = 除自己外的存活者] → `thought`? → `seer_check`(vis=预言家) → `narrate seer_close` → `night_step seer end`。
- 结算：按 GDD 3.2 计算死亡名单（按座位号排序）→ `night_resolve`(vis=god)。此时**不要**发 `death`，死讯在天亮后公布。

**白天 N**：

1. 若需要警长竞选（`rules.sheriff` 且警长尚未产生、警徽未流失、且是第 1 天或“顺延的次日”）：`phase: sheriff` → `narrate day_start` → `narrate sheriff_start` → 竞选流程（见下）。否则 `narrate day_start`。
2. `phase: dawn` → `narrate night_result`（文本动态生成，如“昨夜是平安夜。”/“昨夜出局的是3号、7号玩家。”）→ `night_result` → 每个死者一条 `death`(cause='night') → 对每个死者按座位号：遗言（N ≤ rules.lastWordsNights 时：`narrate last_words` → `turn` → decide `speech`(last_words) → `thought`? → `speech`）→ 猎人被刀（非毒、非同守同救以外的毒杀…规则：只有被毒不能开枪）则 decide `hunter_shoot`：target 非 null 时发 `narrate hunter_shoot` → `role_reveal`(猎人) → `hunter_shot`(public) → 被带走者 `death`(cause='shot') → 被带走者遗言（同样受 lastWordsNights 约束）→ 被带走者若是警长则移交警徽；target 为 null 时只发 `hunter_shot`(vis={seats:[猎人]})，不公开任何信息 → 死者若是警长：decide `badge_pass` → `narrate badge` → `badge`。→ `turn(null)` → **胜负判定**。
3. `phase: discussion` → `narrate discussion_start` → 确定发言顺序（有存活警长：decide `speech_order`，从警长在该方向的相邻存活者开始，警长最后，`by='sheriff'`；无警长：昨夜有死者则从“座位号最小的死者”的下一位起递增环绕，平安夜随机起始，`by='system'`）→ `speech_order` → 每位：`turn` → decide `speech`(discussion，狼人 `canExplode=true`) → `thought`? → `speech`（有文本才发）→ 若自爆：`self_explode` → `role_reveal` → `death`(cause='explode') → `narrate self_explode` → 若其是警长则移交警徽 → `turn(null)` → 胜负判定 → 直接进入下一夜（跳过投票）。→ 全部说完 `turn(null)`。
4. `phase: vote` → `narrate vote_start` → 有投票权者（存活且未翻牌的白痴除外）并发 decide `vote`(exile，candidates = 存活 − 自己 − 已翻牌白痴) → 各自 `thought`? → `vote`（ballots 含权重：警长 1.5；tally 按票数降序、座位号升序；outcome）→ `narrate vote_result`（动态文本）→
   - 唯一最高票：执行放逐。
   - 平票：`narrate vote_pk` → `speech_order`(exile_pk，平票者座位号升序) → 平票者依次 `speech`(exile_pk) → 其余有票权者并发 `vote`(exile_pk，candidates = 平票者) → `vote` → 唯一最高则放逐，否则无人出局。
   - 全员弃票或无人可投：无人出局。
   - 放逐执行：若是未翻牌的白痴：`narrate idiot_reveal` → `role_reveal` → `idiot_reveal`（不死、不留遗言、保留警徽）。否则 `death`(cause='exile') → 遗言（白天出局必有遗言）→ 猎人开枪流程（同上，被带走者在白天必有遗言）→ 警长移交警徽。
   - `turn(null)` → 胜负判定 → 下一夜。

**警长竞选**（参与者 = 尚未被公开宣布出局的所有玩家，首夜被刀者照常参与）：

- 全员并发 decide `sheriff_run` → 各自 `thought`? → `sheriff_signup`。
- 无人上警：`sheriff_result(null,'no_candidate')`。
- `speech_order`(sheriff_campaign，随机起始、座位号递增环绕、`by='system'`) → 候选人依次 `turn` → `speech`(sheriff_campaign，狼人可自爆) …
  - 自爆：`speech`? → `self_explode` → `role_reveal` → `death`(explode) → `narrate self_explode` → `turn(null)` → 竞选中止：若这是第一次因自爆中止 → 顺延到次日天亮重新竞选（清空上警状态，发一条 `sheriff_signup` 空名单以重置）；若已顺延过一次 → `sheriff_result(null,'exploded')`。然后进入 `phase: dawn`：只公布死讯与 `death` 事件，**不留遗言**，但被刀的猎人仍可开枪；胜负判定；直接入夜。
- 发言完毕 `turn(null)` → 候选人并发 decide `sheriff_withdraw` → 退水者各一条 `sheriff_withdraw`。
- 剩 0 人：`sheriff_result(null,'no_candidate')`；剩 1 人：`sheriff_result(x,'sole')`。
- 否则投票人 = 参与者中从未上警的人；为空 → `sheriff_result(null,'no_voter')`。`narrate sheriff_vote` → 并发 `vote`(sheriff) → `vote` 事件 → 唯一最高：`sheriff_result(x,'elected')`；平票：平票者 `speech`(sheriff_pk) → 同一批投票人 `vote`(sheriff_pk) → 唯一最高当选，否则 `sheriff_result(null,'tie')`；全员弃票视同平票流失。
- `narrate sheriff_result`（动态文本，如“5号玩家当选警长。”/“警徽流失。”）应在 `sheriff_result` 事件之前或之后紧邻发出（二选一并保持一致）。

**胜负判定**（每批死亡完整结算后）：狼全灭 → 好人胜；否则按 `rules.winRule`：屠边 = 神全灭或民全灭（只对板子里原本存在的类别判定）；屠城 = 好人全灭 → 狼人胜。结束时：`phase: over` → `narrate game_over`（动态文本）→ `game_over`（含全部身份）。翻牌白痴仍算存活的神。

**其他细节**

- `thought`：响应里有非空 `thought` 才发（vis='god'），截断到 300 字。并发决策的 thought 按座位号顺序发在结果事件之前。
- `speech` 文本：去首尾空白、合并空白符、硬上限 600 字；空文本在 discussion/campaign/pk 场景替换为“过。”，遗言为空则不发 `speech`。
- `maxChars` 建议值：campaign/discussion 200，pk 120，last_words 120。
- `narrate` 的 `text`：固定台词用 `NARRATION[key]`；带座位号的动态台词由引擎拼。
- 女巫 `witch_open`、预言家等旁白必须是固定文本，不得泄露信息。

## 交付物

- `src/index.ts` 导出 `runGame`（替换现有占位实现），按职责拆分文件（rng、状态、夜晚、竞选、白天、投票、胜负等）。
- `src/cli.ts`：`npx tsx packages/engine/src/cli.ts --board quick6 --seed abc [--verbose]` 用随机 Bot 跑一局并打印可读的中文对局记录（调试用）。
- `test/`：
  - **场景测试**（固定 `roleAssignment` + 脚本化 decide）：同守同救致死/关闭规则后存活；守卫不能连守；女巫首夜自救规则三种取值；双药同晚只执行解药；毒杀的猎人不能开枪、被刀/被票的猎人可开枪；白痴翻牌后无票权且不能再被投；警长 1.5 票改变放逐结果；竞选平票→PK→再平流失；竞选唯一候选人自动当选；全员上警无人投票；竞选自爆顺延、次日再自爆流失；白天自爆跳过投票；警长死亡移交/撕毁警徽；放逐平票 PK；屠边/屠城各胜负条件；仅首夜有遗言；每类事件的 `vis` 正确。
  - **模糊测试**：四个板子各 ≥ 300 局随机 Bot（其中掺入约 10% 的坏响应：抛错、空对象、非法座位、错误类型），断言：必定结束并返回结果；seq 严格递增；从不向不合法座位发请求；对全量事件 `reduceEvents` 后存活名单/警长/胜者与 `GameResult` 一致；对“仅 public 事件”reduce 也不报错；公开事件中不出现未公开身份。
  - **确定性测试**：同种子同响应两次运行事件流完全相同。
- 全部测试应在几十秒内跑完。

## 验证

```
npx tsc --noEmit -p packages/engine/tsconfig.json
npx vitest run packages/engine
npx tsx packages/engine/src/cli.ts --board classic12_idiot --seed demo
```
