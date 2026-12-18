# 任务：服务端 `apps/server`

**归你所有的目录**：`apps/server/`（`src/`、`test/`、`tts/`）。

## 目标

把规则引擎、AI 玩家、语音合成、真人输入串成一场**可直播的演出**，通过 REST + WebSocket 提供给前端（协议见 `packages/shared/src/protocol.ts`，必须严格实现）。

现状：`@ww/engine` 的 `runGame` 已实现并通过测试（可直接用，也请读它的源码了解事件顺序）；`@ww/ai` 正由另一位工程师并行开发，目前可能还是占位实现——所以**对 `runGame` / `createAgent` / `testProvider` 做依赖注入**，测试里用假代理（`randomLegalResponse`）。

- 监听 `HOST`（默认 `127.0.0.1`）、`PORT`（默认 `8787`）。入口 `src/main.ts`（package.json 的 dev/start 脚本已指向它）。
- 数据目录：`<仓库根>/data/`（环境变量 `WW_DATA_DIR` 可覆盖）：`providers.json`、`replays/<gameId>.json`、`stats.json`、`tts-cache/`、`logs/<gameId>.jsonl`。
- v1 同一时间只有一局对局。

## 一、演出队列 Presenter（`src/presenter.ts`）—— 直播节奏的核心

引擎瞬间就能跑完逻辑，但演出要按“人能看懂”的节奏播放。规则：

- 事件分两类：**计时事件**（占用时间线：发言、旁白、投票动画…）与**瞬时事件**（时长 0）。
- `enqueue(event): Promise<void>`：按入队顺序演出。
  - 瞬时事件：入队后**立即 resolve**（它仍排在队列里，按顺序在轮到时下发）。
  - 计时事件：在它**开始演出**时 resolve（即前面的都演完了）。
  - 效果：引擎最多领先演出一个计时事件。这样上一位玩家的语音还在播放时，下一位 AI 已经在生成发言——**直播不冷场**。这是刻意设计，请写测试守住这个语义。
- 事件开始演出时：向所有“能看到它”的连接（`canSee(event.vis, viewer)`）广播 `{ t:'event', event, media }`；看不到的连接不发，但时间线照常等待（各视角时间同步）。
- 媒体准备（语音合成）在**入队时**就开始，轮到演出时 await 结果，尽量不让合成造成停顿；合成失败则退化为无语音、按字数估时。
- `idle(): Promise<void>`：队列清空且最后一项演完时 resolve（真人决策前要等它）。
- 控制：`pause()` / `resume()`、`skip()`（立刻结束当前项）、`setSpeed(x)`（0.5～3；等待时长 = 基础时长 / speed；下发给客户端的 `media.durationMs` 也按 speed 折算，客户端据 `playback.speed` 调整音频播放速率）。状态变化广播 `{ t:'playback' }`。
- 时长表集中放在 `src/pacing.ts`（我会调参），建议值（毫秒，speed=1）：
  - `speech`：音频时长 + 500；`narrate`：音频时长 + 350；无语音时 `900 + 95 × 字数`。
  - `wolf_chat`：`presentation.voiceWolfChat` 时合成语音，音频时长 + 300；否则 1500。
  - `phase`：night/sheriff/dawn/discussion/vote 2600，setup 1500，over 1200。`game_start` 2500。
  - `vote` 5500；`death` 2800；`night_result` 1200；`role_reveal` 2500；`idiot_reveal` 2500；`hunter_shot`（公开）3000；`self_explode` 3000；`sheriff_signup` 2500（空名单 0）；`sheriff_withdraw` 1200；`sheriff_result` 3500；`badge` 2500；`speech_order` 1500。
  - `guard_protect` / `wolf_kill` / `witch_info` / `witch_act` / `seer_check`：各 1800（上帝视角有演出，其他视角只是等待）。
  - `deal`、`turn`、`thought`、`night_step`、`night_resolve`、`game_over`、仅本人可见的 `hunter_shot`：0。
  - 提供全局缩放（环境变量 `WW_PACING_SCALE`，测试里设为 0 让对局瞬间跑完）。

## 二、语音服务（`src/tts/` + `tts/edge_worker.py`）

- Python 常驻子进程（`<仓库根>/.venv/bin/python`，可用 `WW_PYTHON` 覆盖；已装好 `edge-tts 7.4.2`）。Node 通过 stdin/stdout 的 JSON Lines 与它通信：
  - 请求 `{ id, text, voice, rate, pitch, out }` → 响应 `{ id, ok, bytes, words:[{offsetMs,durationMs,text}], error? }`。
  - 用 `edge_tts.Communicate(text, voice, rate=..., pitch=..., boundary="WordBoundary")`，`stream()` 中收集 audio 字节与词边界（`offset`/`duration` 单位是 100ns）。
  - 微软的旧地址曾被停用过：先用库默认地址；若握手失败（403 等），把 `edge_tts.communicate.WSS_URL` 换成 `wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key={edge_tts.constants.TRUSTED_CLIENT_TOKEN}` 再试，并记住这次切换。
  - 偶发超时/限流（429）：指数退避重试最多 4 次。worker 内并发上限 4。
- Node 侧 `TtsService.synthesize(text, voice: VoiceConfig) → { audioUrl, durationMs, captions }`：
  - 缓存：key = sha1(voiceId|rate|pitch|text)，文件 `data/tts-cache/<key>.mp3` + `<key>.json`（时长与词边界）。命中直接返回。相同 key 的并发请求合并。
  - 时长：Edge 输出为 24kHz 48kbps CBR MP3，`durationMs = bytes × 8 / 48`（已实测与 ffprobe 一致）。
  - 字幕 `captions`：把文本按 `。！？!?；…` 断句，单句超过 22 字时再按 `，、,` 切；用词边界把每段映射到起止时间（对不上时按字数比例兜底）。保证覆盖全文、时间单调。
  - 合成前清洗文本：去掉 markdown 符号、表情符号、括号内的动作描写；空文本直接返回无音频。
  - Python 环境不存在或 worker 启动失败：`available = false`，对局照常进行（按字数估时）。子进程崩溃自动重启。
- 启动后台预热：预合成 `NARRATION` 里全部固定台词（法官音色 `NARRATOR_VOICE`）。
- 音频通过 `GET /tts/<key>.mp3` 静态提供。`POST /api/tts/preview` 用于开局界面试听音色。

## 三、对局会话（`src/game/session.ts`）

`createGameSession({ config, providers, deps })`，`deps = { runGame, createAgent, tts, hub, clock… }`。

- 启动：为每个非真人座位 `createAgent(...)`（`provider` 从模型库按 `brain.providerId` 取，取不到或未启用应在创建对局时就报错）；调用 `runGame`，`ports.decide` / `ports.emit` 如下。
- `emit(event)`：追加到完整事件日志 → `await presenter.enqueue(event)`。
- `decide(req)`：
  - 先向相关连接广播 `{ t:'thinking', seats:[seat], kind, active:true }`，结束后发 `active:false`。**私密决策（`isPrivateDecision(kind)`）只发给上帝视角和当事座位**。
  - AI/脚本座位：构造 `AgentContext`——`events` = 完整日志中该座位可见的事件（`canSee`，`isWolf` 由发牌结果决定），`state = reduceEvents(events)`，`role`/`teammates` 来自 `deal`。调用 `agent.decide`；外层再套一层保险超时（`provider.timeoutMs ?? 90000` + 5 秒），超时或抛错用 `randomLegalResponse` 并标 `meta.fallback`。
  - 真人座位：先 `await presenter.idle()`（让玩家听完前面的发言），再向该座位的连接发送 `{ t:'request', request, deadlineMs }` 并等待 `{ t:'decision' }`；发言限时 150 秒、其他 60 秒（可配置）；超时发 `request_cancel` 并用 `randomLegalResponse` 代打（`meta.fallback`）。未回答的请求要保存，玩家重连时在 `welcome` 之后重发。
- 真人发言同样会被 TTS 朗读（用该座位的音色），所以真人打字，观众听到的是角色配音。
- 结束：广播 `{ t:'result', result }`；写回放（`ReplayFile`，含 `media` 映射、`traces`）；更新 `stats.json`（按座位的 `modelLabel` 聚合，字段见 `ModelStat`；`fallbacks` 统计该座位 `meta.fallback` 的次数）。主持人中止：`AbortController.abort()` → 引擎抛 `GameAbortedError` → 回放照样保存（`result: null`），状态 `aborted`。
- 每次 AI 决策的 `AgentTrace` 追加写入 `data/logs/<gameId>.jsonl`，并在控制台打印一行中文摘要（座位/类型/模型/耗时/是否代打）。

## 四、连接与路由

- WebSocket `/ws`：首条消息 `hello` 声明视角 → 回 `welcome`（`events` = **已经开始演出**且该视角可见的事件；当前无对局则 `game:null`）。视角 `seat` 只允许真人座位，否则回 `error`。支持同一视角多连接、随时切换视角（再发一次 `hello`）。`control` 消息：pause/resume/skip/speed/stop。`ping` → `pong`。
- REST（全部在 `/api` 下，JSON）：
  - `GET /api/meta` → `MetaResponse`。
  - `GET /api/providers`、`PUT /api/providers/:id`、`DELETE /api/providers/:id`、`POST /api/providers/:id/test`。**apiKey 永远不原样返回**：打码为 `sk-****后四位`（无密钥返回空串）。PUT 时 apiKey 为空或等于打码串表示不修改。
  - `POST /api/games`（`CreateGameRequest`）→ 校验（座位数 = 板子人数、座位号连续、llm 座位的 provider 存在且启用、`roleAssignment` 若给出必须与板子角色构成一致）→ 若已有对局先中止 → 创建并启动 → `{ gameId }`；同时向所有连接广播 `{ t:'game' }`。未给的字段用板子默认规则与 `DEFAULT_PRESENTATION` 补全，`seed` 缺省用随机串。
  - `GET /api/games/current`、`POST /api/games/current/stop`。
  - `GET /api/replays`（`ReplaySummary[]`，新的在前）、`GET /api/replays/:gameId`。
  - `GET /api/stats` → `StatsResponse`。
  - `POST /api/tts/preview`。
- 静态：`/tts/*` → 语音缓存；若存在 `apps/web/dist` 则托管它并做 SPA 回退（生产模式一条命令启动）。开发时前端跑在 5173 端口并代理到本服务，所以给 localhost 开 CORS。

## 五、模型库默认内容（`src/stores/providers.ts`）

首次启动 `data/providers.json` 不存在时写入一组**未启用**的官方模板（无密钥，用户填好后启用）：DeepSeek（`https://api.deepseek.com/v1`）、通义千问（`https://dashscope.aliyuncs.com/compatible-mode/v1`）、Kimi（`https://api.moonshot.cn/v1`）、智谱 GLM（`https://open.bigmodel.cn/api/paas/v4`）、豆包（`https://ark.cn-beijing.volces.com/api/v3`）、Gemini 兼容层（`https://generativelanguage.googleapis.com/v1beta/openai`）、OpenAI（`https://api.openai.com/v1`）、Claude（kind `anthropic`，`https://api.anthropic.com`）、Ollama 本地（`http://127.0.0.1:11434/v1`）。各给一个合理的默认 model 名、label 与颜色。

## 六、测试（`apps/server/test/`）与工具

- Presenter：瞬时/计时语义；“最多领先一个计时事件”；顺序保持；pause/resume/skip/speed；idle。
- 可见性：用真实引擎跑一局（假代理、`WW_PACING_SCALE=0`、TTS 关闭），三种视角的假连接各自收集消息，断言：观众连接收到的事件全部 `vis==='public'`；座位连接收不到别人的私有事件；狼人座位能收到 `wolf_chat`；私密 `thinking` 不外泄。
- 全流程：四个板子各跑一局 → 回放文件结构正确且事件数与结果一致 → `stats.json` 更新。
- 真人：请求下发、提交决策被接受、非法 requestId 被忽略、超时代打、重连重发。
- REST：密钥打码与“不修改”语义；创建对局的各种校验错误返回 400 与中文原因。
- TTS：文本清洗与字幕切分的单元测试；真实合成写成可选测试（环境变量 `WW_TTS_LIVE=1` 时才跑，你的环境有网络，可以实际跑一次确认 worker 可用）。
- 工具 `src/dev/watch.ts`：`npx tsx apps/server/src/dev/watch.ts [--viewer god|audience|seat:3]` 连接 `/ws` 并把收到的事件打印成中文流水（供我联调）。
- 工具 `src/dev/quick-game.ts`：`npx tsx apps/server/src/dev/quick-game.ts --board quick6 [--brain scripted|<providerId>]` 调 REST 开一局全 AI 对局（座位按 `PERSONAS` 顺序）。

## 验证

```
npx tsc --noEmit -p apps/server/tsconfig.json
npx vitest run apps/server
# 实机：一个终端 npm run start -w @ww/server，另一个终端 quick-game + watch，确认整局跑完、/tts 下有 mp3、data/replays 下有回放
```
