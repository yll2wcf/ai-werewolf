# 任务：服务端 M2（`apps/server`）

**归你所有的目录**：`apps/server/`。服务端已经完整可用（对局编排、演出队列、语音、模型库、回放、天梯），**现有行为和现有测试必须保持**。本次在它上面加三样东西：局域网联机、自动解说、精彩片段导出。

先读：

1. `docs/GDD.md` 第 10 节（M2 设计）。
2. 契约：`packages/shared/src/director.ts`，以及 `protocol.ts`、`config.ts`、`api.ts` 里标了 M2 的部分。
3. 本目录现有代码，重点是 `src/app.ts`、`src/game/session.ts`、`src/game/hub.ts`、`src/presenter.ts`、`src/validation.ts`。

两个已经交付、可以直接用的包：

- `@ww/director`：`commentaryCue(event, history)`、`detectHighlights(events)`、`highlightsFor(highlights, view)`、`buildTimeline(replay, { timebase, view })`、`formatExport(format, { replay, timebase, view })`、`ExportError`。
- `@ww/ai`：新增导出 `createCommentator`（类型 `CreateCommentator`）。

前端由另一位工程师并行开发，只认契约，所以**消息和接口的形状必须和契约一致**。

## 一、房主与访客

- 房主 = 请求来自回环地址（`127.0.0.1`、`::1`、`::ffff:127.0.0.1`）。用连接的真实对端地址判断，**不信任** `X-Forwarded-For` 等请求头（不要开 `trustProxy`）。
- 给 `createApp` 的依赖加一个可注入的 `isHost(request)`，默认按上面的规则；测试里注入别的判断方式来模拟访客。REST 和 WebSocket 握手都走它。
- **REST 权限**：访客只能访问 `GET /api/meta`、`GET /api/session`、`GET /api/room`、`GET /api/games/current`、`POST /api/room/join`、`POST /api/room/leave`、`GET /tts/*` 和静态页面。其余 `/api/*` 一律 `403 { message: '只有房主可以进行这个操作' }`。用统一的钩子实现，不要逐个路由手写，避免以后新增路由漏掉。
- `GET /api/session` → `SessionInfo`。`lan.reachable`：服务实际监听的地址不是回环地址（例如 `0.0.0.0`、`::` 或某个局域网 IP）。`lan.urls`：本机所有非内部 IPv4 地址拼上端口（`os.networkInterfaces()`）；监听的是某个具体局域网 IP 时只给那一个。不可达时 `urls` 为空数组。
- `src/main.ts`：监听地址不是回环时，启动后多打印一行局域网地址。

## 二、联机房间（建议放 `src/room.ts`）

同一时间最多一个房间。接口见 `protocol.ts` 的“局域网联机”一节，逐条实现：

- `POST /api/room`（房主）：请求体按 `CreateGameRequest` 的规则校验（复用 `gameConfig` 的校验逻辑，但此时不生成对局）。至少要有一个真人座位，否则 400。有对局在进行就先停掉。已有房间则替换，旧凭证全部失效。返回 `{ room }`。
- `GET /api/room` → `{ room: RoomInfo | null }`。`RoomInfo` 里**不能出现任何凭证**。
- `POST /api/room/join`：只有 `waiting` 状态、`brainKind` 为 `human`、且还没人入座的座位可以入座。昵称去掉首尾空白和控制字符后须为 1–12 个字。成功后生成凭证（`crypto.randomBytes(16)` 转十六进制），返回 `JoinRoomResponse`。失败用 400 / 404 / 409 并给出中文原因（没有房间、对局已开始、不是真人座位、座位已有人）。
- `POST /api/room/leave`：凭证有效且房间在 `waiting` 状态时清空该座位。凭证无效返回 404。`playing` 状态返回 409（对局中不能离座，只算掉线）。
- `POST /api/room/kick`（房主）：`waiting` 状态下清空指定座位。
- `POST /api/room/start`（房主）：用房间配置生成一局并开始，走和 `POST /api/games` 相同的串行化流程。已入座的真人座位名字换成玩家昵称；没人入座的真人座位改成 `{ kind: 'scripted', level: 'basic' }`、徽章 `脚本Bot`。每局新的 `gameId`；`seed` 用请求体里的，没给就随机。房间状态变 `playing`，`gameId` 记下这一局。
- `DELETE /api/room`（房主）：关闭房间。不影响正在进行的对局。
- 对局结束（正常结束或中止）后房间回到 `waiting`，入座关系保留，可以再次 `start`。
- 现有的 `POST /api/games`（单机直接开局）保持可用；调用它时如果有房间，先关闭房间。

**房间广播**：房间的任何变化（建房、入座、离座、踢人、上线、下线、开局、结束、关房）都向**所有已连接的 WebSocket** 发 `{ t: 'room', room }`，不论对方有没有发过 `hello`、是什么视角。新连接建立时也立即发一条当前房间状态。

**在线状态**：一个座位“在线” = 至少有一条连接以该座位的玩家视角握手成功。

## 三、WebSocket 握手与权限

`hello` 现在可以带 `token`。按下面的规则决定视角：

| 请求的视角 | 房主 | 访客 |
|---|---|---|
| `god` | 允许 | 拒绝：`只有房主可以使用上帝视角` |
| `audience` | 允许 | 有房间且 `allowSpectators` 为真才允许；否则拒绝：`房主没有开放旁观` |
| `seat:N` | 当前对局的真人座位即可（现有行为）；没有对局时，带了有效凭证也可以 | 必须带与 N 号座位匹配的凭证；否则拒绝：`座位凭证无效，请重新入座` |

- 带有效凭证以玩家视角握手时，即使当前没有对局也要接受：回一条 `welcome`（`game: null`、`events: []`），连接保持在该座位上。之后开局时它会收到 `game` 消息和后续事件，不需要重新握手。注意现有的 `GameSession.start()` 会把不在真人座位里的玩家视角连接降级成悬念视角——没人入座而被 Bot 顶替的座位不会有凭证连接，所以这条逻辑不用改，但请确认已入座的访客不会被降级。
- `welcome` 必须带 `host` 字段。
- `control` 消息只有房主能用，访客发来回 `error`：`只有房主可以控制演出`。
- `decision` 的规则不变（只有该座位的玩家视角连接能提交）。

**离线座位的时限**（改 `session.ts` 的真人决策）：发出请求时该座位没有任何在线连接，时限为 15 秒（可用环境变量 `WW_OFFLINE_DECISION_MS` 覆盖）。如果在这段时间里该座位有连接上线，时限恢复为正常时限（从请求发出时算起），并把带新时限的 `request` 发给它。座位在线时行为和现在一样。

## 四、自动解说

**配置校验**（`validation.ts`）：`presentation.commentary` 可缺省。给了就校验：`enabled` 布尔；`providerId` 字符串；`perspective` 为 `god` 或 `public`；`voice` 走现有的 `voiceConfig`；`maxChars` 为 20–120 的整数，缺省 70。`enabled` 为真时，开局时要求该模型档案存在且已启用，否则 400（和座位的模型档案同样的处理方式）。

**依赖注入**：`createCommentator` 像 `createAgent` 一样由 `main.ts` 传进 `createApp`，再进会话的依赖。测试里注入假的解说员。

**生成**（会话层）：引擎每发出一个事件，调用 `commentaryCue(event, 截至目前的全部事件)`。命中且解说已开启时：

1. 按视角准备事件：`god` 给全部事件；`public` 只给 `vis === 'public'` 的事件。
2. 调 `commentator.comment(cue, events, 已播出的解说原文, signal)`。返回 `null` 就放弃这条。
3. 拿到文字后，若本局开了语音，用 `presentation.commentary.voice` 合成语音（复用现有 `tts.synthesize`，它会返回时长和字幕）；没开语音就按现有无语音发言的时长公式估算。合成失败也放弃这条。
4. 全部就绪后交给演出队列等待播出。

同一时间最多一条在生成。来了新的切入点而上一条还没播出，就中止并丢弃上一条（新的顶替旧的）。对局中止时全部丢弃。

**播出**（改 `presenter.ts`，这是本任务最需要仔细的部分）。解说是演出队列里的一种“插播”，不是引擎事件，没有 seq。规则：

- **R1 空闲时播**：队列为空、也没有正在演出的事件时，如果有已就绪的有效解说，立刻播。
- **R2 抢在下一段发言之前**：下一个要开播的事件是 `speech` 或 `wolf_chat` 时，如果有已就绪的有效解说，先播解说再播它；如果解说还在生成中，最多为它多等 2500 毫秒真实时间（可配置，测试里用假时钟），等到了就先播解说，没等到就照常播事件。其他类型的事件（旁白、阶段转场、出局动画等）前面不插播，保持仪式连贯。
- **R3 作废**：一条解说的切入点之后，只要已经有 `speech` 或 `wolf_chat` 开播，它就作废（解说的是过去的事，不能插到后面的发言之间）。被新切入点顶替、对局中止也作废。
- **R4 终局**：`finale` 解说在 `game_over` 播完之后播。对局结束时，如果它还在生成，最多等 20 秒真实时间（可配置）；等到了就播完再收尾，等不到就放弃。收尾指：保存回放、写统计、广播 `result`。
- 解说播出时和普通带时长的事件一样占用演出时间线：时长取语音时长（受 `WW_PACING_SCALE` 和当前倍速影响，和事件一致），期间后面的事件排队等待；暂停、继续、调速对它同样生效；“跳过”会直接结束当前这条解说。
- 引擎的 `emit` 语义不变：事件开播时 resolve。解说播出期间，下一个事件的 `emit` 自然会多等一会儿。

**下发**：解说开播时广播 `{ t: 'commentary', line, media }`。`line.vis` 取本局的 `perspective`（`god` 或 `public`）。`god` 只发给上帝视角的连接；`public` 发给上帝视角和悬念视角。**任何情况下都不发给玩家视角。**`media.durationMs` 和事件一样按当前倍速换算后下发。`line.id` 按播出顺序编 `c1`、`c2`…；`line.afterSeq` 是它开播前最后一个已开播事件的 seq。

**存档**：回放文件增加 `commentary`（播出过的解说，按播出顺序，`media` 存未按倍速换算的原始值，和事件的 `media` 一致）、`airedAt`（每个事件开播的时刻，毫秒，相对本局第一个事件开播；用注入的时钟）、`commentaryAiredAt`。没开解说时 `commentary` 可以是空数组或省略；`airedAt` 每局都要记。

**日志**：每条解说在服务端日志打一行，格式参考现有的座位决策日志：`解说 · 票型揭晓 · deepseek-chat · 7321毫秒 · 播出`（结尾是 播出 / 作废 / 失败）。

## 五、精彩片段导出

`GET /api/replays/:gameId/export?format=…&timebase=…&view=…`（房主）：读回放 → `formatExport`。参数缺省：`format=chapters`、`timebase=replay`、`view=god`；参数值不合法返回 400。`ExportError` 返回 400 并带它的 `message`。成功时按返回的 `mime` 和 `filename` 设置响应头，`Content-Disposition: attachment`，文件名含中文，要同时给 `filename=`（ASCII 回退名）和 `filename*=UTF-8''…`（百分号编码）。回放不存在返回 404。

## 六、开发工具

- `src/dev/watch.ts`：收到 `commentary` 时打印 `解说 · <文字>`（带语音地址，格式同现有事件行）；收到 `room` 时打印一行房间摘要（状态、已入座几人）。握手时如果环境变量 `WW_TOKEN` 有值就带上。
- `src/dev/quick-game.ts`：增加 `--commentary <模型档案 id>` 和 `--perspective god|public`，开局时打开解说。

## 测试（`apps/server/test/`）

沿用现有测试的做法（`test/helpers.ts` 的隔离数据目录、假时钟、假语音服务）。新增覆盖：

1. **权限**：访客访问房主接口得到 403；访客能访问的接口正常；`GET /api/session` 在房主和访客下的返回。
2. **房间全流程**：建房 → 两个访客入座不同座位 → 同一座位重复入座 409 → 离座 → 踢人 → 开始（没人入座的真人座位变成脚本 Bot，已入座的名字是昵称）→ 对局中再入座被拒 → 对局结束后房间回到 `waiting` 且入座关系保留 → 再开一局 → 关房后旧凭证失效。每一步断言 `room` 广播。
3. **握手**：上表每一格各一个用例；访客的 `control` 被拒；带凭证的玩家视角在开局前握手、开局后能收到事件并能提交决策；访客看不到别的座位的私有事件，也收不到上帝视角的解说。
4. **离线时限**：座位不在线 15 秒后代打；中途上线则恢复正常时限并重发请求。
5. **解说播出规则**（假解说员 + 假时钟，R1–R4 各至少一个用例）：空闲时播；抢在发言前播；发言先开播则作废；新切入点顶替旧的；生成中时发言最多多等 2500 毫秒；终局最多等 20 秒；解说返回 `null` 不影响对局；暂停、调速、跳过对解说生效。
6. **解说下发与存档**：`god` 解说只到上帝视角；`public` 解说到上帝视角和悬念视角；玩家视角永远收不到；回放文件里的 `commentary`、`airedAt`、`commentaryAiredAt` 正确，且 `buildTimeline(replay, { timebase: 'replay', view: 'god' })` 能把每条解说排在它的 `afterSeq` 之后。
7. **导出接口**：四种格式各请求一次，断言响应头和内容非空；非法参数 400；旧回放（没有 `airedAt`）请求 `timebase=live` 得到 400 和中文原因。
8. 现有测试全部照常通过。四个板子的全流程测试里各加一局“开了解说”的，确认解说不会让对局卡住。

## 验证

```bash
npx tsc --noEmit -p apps/server/tsconfig.json
npx vitest run apps/server
```

实机（用独立的数据目录和端口，不要动 `data/`，也不要占用 8787 端口——那里可能有正在运行的服务）：

```bash
WW_DATA_DIR=$(mktemp -d) PORT=8791 HOST=0.0.0.0 WW_PACING_SCALE=0.1 npx tsx apps/server/src/main.ts
```

另开终端用 `curl` 走一遍：建房 → 用本机局域网 IP（不是 127.0.0.1）入座，确认此时是访客身份、访问房主接口得到 403 → 回到 127.0.0.1 开始对局 → 用 `watch.ts` 观察对局跑完 → 请求导出接口。把关键输出贴进报告。验证完关掉服务。如果你的环境拿不到局域网 IP，如实说明，并说明用什么方式替代验证了访客权限。
