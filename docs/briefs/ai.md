# 任务：AI 玩家 `packages/ai`

**归你所有的目录**：`packages/ai/`（`src/` 与 `test/`）。

## 目标

实现 `createAgent: CreateAgent` 与 `testProvider: TestProvider`（类型见 `packages/shared/src/api.ts`），让任意大模型都能坐上牌桌打一局像样的狼人杀——**会伪装、会推理、说人话、有个性**，并且**永远按时给出合法决策**。

这是节目效果的核心：观众看的是 AI 的发言和内心独白。提示词质量是本模块最重要的工作。

```ts
import { createAgent, testProvider } from '@ww/ai';
const agent = createAgent({ seat, provider, persona, board, rules, seats, speechMaxChars, seed, onTrace });
const resp = await agent.decide(req, { role, teammates, state, events, signal });
```

- `seat.brain.kind === 'llm'` → 大模型代理（`provider` 必填）；`'scripted'` → 规则 Bot。`'human'` 不会传进来（传了就抛错）。
- `decide` **必须永远 resolve 一个对该请求合法的响应**：模型超时/报错/输出不合法 → 重试 1 次（把错误原因附给模型）→ 仍失败用规则 Bot 的决策兜底，并设置 `meta.fallback = true`、`meta.error`。每次调用通过 `onTrace` 上报 `AgentTrace`。
- 响应里填好 `meta.latencyMs`、`meta.model`。

## 一、模型适配器（`src/providers/`）

统一接口：`complete({ system, user, schema, signal, timeoutMs }) → Promise<string>`（返回模型原始文本）。

### 1. `openai`（Chat Completions 兼容）

- `POST {baseURL}/chat/completions`，`Authorization: Bearer {apiKey}`。`baseURL` 末尾斜杠要处理；用户可能填到 `/v1` 为止。
- body：`model`、`messages:[system,user]`、`temperature`（默认 0.9，未设置则不传）、`max_tokens`（设置了才传）、`...extraBody`。
- `jsonMode`：`json_object` → `response_format:{type:'json_object'}`；`json_schema` → `response_format:{type:'json_schema',json_schema:{name,strict:true,schema}}`；`none`/未设 → 不传（只靠提示词）。若接口因 `response_format` 返回 400，自动降级为不带该字段重试一次并记住（同一 provider 后续不再带）。
- 取 `choices[0].message.content`（数组形式的 content 要拼接文本；忽略 `reasoning_content`）。非 2xx 时把状态码和响应体前 300 字放进错误信息（**不要泄露密钥**）。

### 2. `anthropic`（Messages）

- `POST {baseURL}/v1/messages`（baseURL 已含 `/v1` 则不重复），头：`x-api-key`、`anthropic-version: 2023-06-01`。
- body：`model`、`system`、`messages:[{role:'user',content}]`、`max_tokens`（默认 1024）、`temperature`（设置了才传）。取 `content` 中所有 `text` 块拼接。

### 3. `testProvider`

让模型回复一句不超过 20 字的打招呼，返回 `{ ok, latencyMs, sample | error }`，超时 60 秒。

## 二、提示词（`src/prompt/`）

每次决策构造 `system` + `user` 两段。

**system（同一座位整局基本不变，利于缓存）**

1. 节目与规则：这是 AI 狼人杀对战节目《月夜议会》；本局板子构成、与本局规则开关对应的规则摘要（由 `board`/`rules` 生成，不要写死 12 人）。
2. 你是谁：座位号、名字、人设（`persona.style`、口头禅——口头禅偶尔自然出现，不要每次都说）。
3. 你的身份与技能、阵营目标；狼人写明队友座位。
4. **分角色打法手册**（见下，写得具体、可执行，这是 AI 水平的关键）。
5. 发言规范：口语化、像真人在桌上说话；称呼别人用“X号”；必须有立场和理由（引用具体的发言、票型、行为）；不复读别人；不说“作为 AI”；不输出动作描写/表情符号/markdown；字数严格不超过上限；好人不要随意自曝关键神职，狼人绝不能在公开发言中暴露自己或队友。
6. 输出格式：只输出一个 JSON 对象，不要代码块围栏，字段含义说明。

**user（每次决策重建）**

1. 【对局记录】把 `ctx.events` 整理成按天分段的中文时间线：
   - 夜间私有信息（验人结果、女巫所见与用药、守护记录、狼队夜聊与刀口）。
   - 上警名单、退水、警长结果、警徽移交。
   - 死讯、遗言、身份公开、猎人开枪、自爆。
   - **发言原文**（标注座位与场景）。
   - **票型**（谁投了谁、结果）。
   - 记录过长时（超过约 12000 字）压缩较早天的发言：保留票型与关键事件，发言截断为每条前 60 字。
2. 【当前局面】第几天、阶段、存活/出局名单（含公开的出局方式）、警长、你已掌握的关键信息汇总（预言家：验人记录；女巫：两瓶药状态；守卫：上次守护；狼人：队友存活情况）。
3. 【你的备忘】上一次决策时写下的 `notes`（代理内部保存，每次覆盖）。
4. 【本次任务】按 `req.kind` 写清楚要做什么、合法选项（座位号列表）、字数上限 `min(req.maxChars, speechMaxChars)`、以及**本次必须输出的字段**。

**输出 JSON（扁平）**：`thought`（内心独白，≤80 字，真实想法，观众爱看：说谎时写出自己在骗什么）、`speech`、`target`、`run`、`withdraw`、`save`、`poison`、`explode`、`direction`、`notes`（更新后的备忘，≤200 字：怀疑谁/信任谁/自己对外的身份口径/下一步计划）。每种决策只要求相关字段 + `thought` + `notes`。`notes` 存在代理内部，不放进返回的 `DecisionResponse`。

**打法手册要点（请扩写成高质量、分角色的指导）**

- 通用：听发言找矛盾（前后不一、划水、跟风、为狼人说话），看票型找抱团；发言要给出“我认为谁是狼、为什么、今天投谁”。
- 预言家：通常首日上警跳身份，报查验（金水/查杀）与心路，留“警徽流”（接下来两晚验谁）；被悍跳时对比双方发言与验人逻辑；警长死亡把警徽交给信任的金水。
- 女巫：首夜通常用解药救人（注意规则里自救的限制）；毒药用在高度确定的狼身上；被逼到绝境或需要报银水信息时再跳身份。
- 猎人：隐藏身份；被投出时带走最像狼的人；不要带走有预言家金水的人。
- 守卫：不暴露；首夜可空守或自守；避免与女巫同守同救；预言家跳出后守预言家，但不能连守。
- 白痴：身份可以挡一次票，适时表明“我是可以翻牌的身份”。
- 平民：敢站边，分析并表态，不要怕说错；认真对比对跳的预言家。
- 狼人：夜聊分工——谁悍跳预言家（给谁发查杀或金水）、谁倒钩（站真预言家一边混好人）、谁深水；白天互相不要明显做身份、可以适度“踩”队友；统一刀口优先刀真预言家/女巫等神职（屠边思路：盯着神或民一边刀）；警长竞选被查杀或局势崩盘时考虑自爆吞警徽/保队友；`explode` 只有在收益明确时才用。
- 警长竞选：`sheriff_run` 时神职和想悍跳的狼更该上警，平民也可以上警帮好人拿警徽；退水要有理由。
- 投票：必须与自己的发言立场一致（除非是狼人有意倒钩/冲锋）。

## 三、解析与校验（`src/parse.ts`）

- 用 `jsonrepair` 容错解析：去掉 ```json 围栏、截取第一个 `{` 到最后一个 `}`、修复尾逗号等。
- 按 `req.kind` 校验字段是否合法（座位在 `candidates` 内、布尔字段类型正确、女巫不能在不可救时 save…）。数字可能以字符串 `"7"` 或 `"7号"` 给出，要宽容转换。
- 发言后处理：去掉首尾引号/角色名前缀（如“3号：”）、括号里的动作描写、markdown 符号、换行合并；超过字数上限 1.3 倍时在句末标点处截断。
- 不合法 → 带着具体错误原因重试一次；仍不合法 → 规则 Bot 兜底。

## 四、规则 Bot（`src/scripted.ts`）

`level:'random'`：直接 `randomLegalResponse`，但发言用一组与场景相关的模板句（不要永远同一句）。

`level:'basic'`：有基本常识、能产生“看得懂”的对局，用于无模型时的测试与补位：

- 预言家：验未验过的人；白天/竞选发言报出全部验人结果（固定句式，如“我是预言家，昨晚查验7号是狼人”）；投已验出的狼。
- 狼人：刀非队友，优先刀公开跳预言家的人；发言装好人，可小概率悍跳预言家给好人发查杀；投票投非队友。
- 女巫：首夜按规则救人；毒被预言家公开查杀且存活的人。
- 猎人：开枪带走被公开查杀的人，否则随机非自己。
- 好人：通过正则解析公开发言里的“查验X号是狼人/好人”来跟随查杀投票。
- 守卫：不连守，优先守跳预言家的人。
- 所有发言模板带一点人设口吻差异即可。使用以 `seed + seat` 初始化的确定性随机。

## 五、测试（`test/`）

- 解析与校验：各种脏输出（围栏、前后废话、字符串数字、非法座位、缺字段）。
- 提示词：对一段构造的事件流生成 user 提示词，断言包含验人结果/票型/发言原文，且**不包含该座位不可见的信息**（传入的 events 已过滤，但要测试压缩逻辑不出错）。把一份完整提示词样例写到 `packages/ai/test/__samples__/`（预言家第 2 天发言、狼人夜聊各一份）方便人工审阅。
- 适配器：mock `fetch` 测 openai / anthropic 的请求体与降级逻辑。
- 代理：mock 适配器返回垃圾 → 触发重试 → 兜底，断言最终响应合法且 `meta.fallback` 为真、`onTrace` 被调用。
- 规则 Bot：对每种 `DecisionRequest` 都返回合法响应（随机构造 200 个请求）。
- 另写 `src/smoke.ts`：`SMOKE_API_KEY=<密钥> npx tsx packages/ai/src/smoke.ts --kind openai --base-url https://api.deepseek.com/v1 --model deepseek-chat` 用真实模型做一次“预言家首日发言”决策并打印提示词长度、耗时、原始输出（支持 `openai` / `anthropic`，密钥从环境变量 `SMOKE_API_KEY` 读）。

## 验证

```
npx tsc --noEmit -p packages/ai/tsconfig.json
npx vitest run packages/ai
```
