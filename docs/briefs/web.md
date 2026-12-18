# 任务：前端 `apps/web`

**归你所有的目录**：`apps/web/`（`src/`、`index.html`、`vite.config.ts` 等）。`apps/web/public/assets/` 下已有的图片**不要改动或删除**（可以新增 `public/assets/audio/`）。

## 目标

做出一个**可以直接上直播的狼人杀舞台**：PC 浏览器，1920×1080 设计稿等比缩放。观众打开就能看懂场上发生了什么，画面要有电影感和仪式感——这是本项目的门面，视觉品质是第一优先级。

技术栈（依赖已装好）：React 19 + Vite + TypeScript、`motion`（`import { motion, AnimatePresence } from 'motion/react'`）、`zustand`、`clsx`、`lucide-react`（图标，**不要用 emoji 当图标**）、字体包 `@fontsource/zcool-xiaowei`、`@fontsource/ma-shan-zheng`、`@fontsource/noto-serif-sc`。样式用原生 CSS（CSS 变量做设计令牌 + 按组件拆分的 css 文件），不要引入 Tailwind 或 UI 库。路由自己写一个极简 hash 路由（没有装 react-router）。

服务端由另一位工程师并行开发（协议见 `packages/shared/src/protocol.ts`，端口 8787）。`vite.config.ts`：端口 5173，代理 `/api`、`/tts` → `http://127.0.0.1:8787`，`/ws` → ws。

## 已有美术资源（暗夜童话绘本风：水粉手绘，靛蓝夜色 + 琥珀灯火 + 金色点缀）

- `/assets/bg/night.webp`、`/assets/bg/day.webp`：**同一构图**的村庄广场夜景/晨景（1920×1280，中央留空），昼夜切换请做交叉淡入。
- `/assets/bg/lobby.webp`：主视觉（右侧巨月与狼的剪影，左半边留给标题）。
- `/assets/roles/{werewolf,villager,seer,witch,hunter,guard,idiot}.webp` + `back.webp`：身份牌与牌背（768×1152，竖版，自带金色描边）。
- `/assets/avatars/<personaId>.webp`（16 个人设，id 见 `PERSONAS`）+ `judge.webp`（法官猫头鹰）+ `traveler.webp`（真人玩家默认头像），512×512。
- `/assets/ui/emblem.png`：金色狼月徽标（透明底）。

**视觉规范**

- 色板：夜 `#0b0e1a` / 靛 `#1a1f3a` / 墨青 `#1f4e5a` / 琥珀 `#f2b866` / 金 `#d4a94a` / 血红 `#c0392b` / 羊皮纸 `#efe3c8`；角色主题色用 `ROLES[role].color`，模型徽章色用座位的 `modelColor`。
- 字体：标题与大字报用 `Ma Shan Zheng`（如“天黑请闭眼”）；次级标题、号码用 `ZCOOL XiaoWei`；正文与字幕用 `"Noto Serif SC", "PingFang SC", serif`。
- 面板：深色毛玻璃（`rgba(12,14,28,.72)` + `backdrop-filter: blur`）+ 细金边（渐变描边）+ 四角小纹饰；按钮有按压与悬停反馈；所有出现/消失都有过渡。
- 氛围：背景上叠一层 canvas 粒子（夜晚萤火/薄雾，白天浮尘）、暗角；发言人有聚光与呼吸光。
- 不能出现浏览器默认样式（默认按钮、默认下拉、默认滚动条都要处理）。

## 页面

### 1. 大厅 `#/`

背景 `lobby.webp`，左上徽标 + 标题“月夜议会”+ 副标题“AI 狼人杀”。顶部导航：**开局 / 模型库 / 回放 / 天梯**。数据来自 `GET /api/meta`、`/api/providers` 等。

**开局**

- 板子选择（卡片，显示名称、tagline、角色构成小图标）。
- 座位配置（按板子人数的网格卡片）：头像、名字（可改）、人设下拉（切换后同步头像/音色/名字）、**大脑**下拉（已启用的模型档案 / 脚本Bot·基础 / 脚本Bot·随机 / 真人）、音色下拉 + 试听按钮（`POST /api/tts/preview`）。选“真人”时头像默认 `traveler.webp`、徽章“真人玩家”；选模型时 `modelLabel`/`modelColor` 取该档案的 `label`/`color`；脚本 Bot 徽章“脚本Bot”。
- 快捷操作：全部设为某模型；**模型大乱斗**（把已启用的模型随机均分到各座位）；我来参战（选一个座位设为真人）；重置。
- 选项面板：语音播报开关、演出速度、发言字数上限、上帝视角朗读狼人夜聊；规则开关（警长、女巫自救、同守同救、遗言夜数、狼聊轮数）；随机种子（可留空）；**导演模式**（勾选后可给每个座位指定身份，实时校验与板子构成一致）。
- “开始对局”→ `POST /api/games` → 跳到 `#/table`。错误用 toast 显示服务端返回的中文原因。
- 上次的配置存 localStorage。若 `GET /api/games/current` 有进行中的对局，显示“对局进行中 · 进入观战”。
- 服务端连不上时给出明确提示，并提供“演示模式”入口（见下）。

**模型库**：档案卡片列表（名称、类型、模型名、徽章预览、启用开关、测试按钮显示耗时与模型回复）；编辑表单（类型 openai/anthropic、baseURL、apiKey 密码框（显示打码值，不改则原样提交）、model、label、颜色、temperature、jsonMode、超时）；新增自定义、删除。

**回放**：`GET /api/replays` 列表（时间、板子、胜者、天数、各座位模型徽章与身份）→ 点击进入 `#/replay/<gameId>`。

**天梯**：`GET /api/stats`，按胜率排序的表格 + 条形图（总胜率、狼人胜率、好人胜率、场次、代打次数）。

### 2. 牌桌 `#/table`（核心）

URL 参数：`view=god|audience|seat:N`（缺省：有真人座位则进该座位，否则上帝视角）、`clean=1`（隐藏所有控制按钮，给 OBS 用）。

**舞台缩放**：固定 1920×1080 的舞台容器，按窗口 `min(w/1920, h/1080)` 缩放并居中；背景图铺满整个窗口（cover），不出现黑边。

**布局**

- 顶栏（高约 72）：徽标、板子名、**第 N 夜/天 + 阶段徽章**、阵营存活计数（上帝视角显示狼/神/民，其他视角只显示存活人数）、视角切换、控制（暂停/继续、跳过、速度、音量、日志、全屏、返回大厅）。
- 左右两列座位卡：左列为前一半座位（自上而下），右列为后一半。12 人每侧 6 张、9 人左 5 右 4、6 人每侧 3 张（卡片相应放大）。座位卡内容：
  - 头像（金色环；**发言中**有流动光环与声波；**思考中**有跳动的省略点；出局后去色 + “出局”印章 + 出局方式小图标）。
  - 大号座位号、名字、称谓；模型徽章（带颜色）。
  - 身份角标（该视角已知时显示：角色色块 + 单字简称；上帝视角全显示）。
  - 警徽（警长）、举手（上警中）、退水标记、白痴翻牌标记、无票权标记。
  - 投票事件演出期间，在卡片上显示“→ 7号”。
- 中央舞台：根据当前演出的事件切换场景（见下）。
- 上帝视角专属：**内心独白**（与当前发言并排显示的思考气泡 + 可滚动的独白流）。
- 日志抽屉（默认收起）：全部可见事件的中文流水，可按类型筛选，自动滚动。

**中央舞台场景（每类事件都要有对应演出）**

1. `phase` 转场：全屏大字报——“第 1 夜 · 天黑请闭眼”（背景切到夜景，月亮升起）、“天亮了”（切到晨景，光束）、“警长竞选”、“放逐公投”等，约 2.6 秒。
2. `narrate`：法官猫头鹰头像 + 金色台词，配法官语音。
3. `speech`：发言人大头像、名字、场景标签（警上发言/发言/PK 发言/遗言）、**逐句字幕**（按 `media.captions` 与音频时间同步高亮当前句，已说过的句子淡化保留）、声波条。无音频时按 `durationMs` 做打字机效果。
4. 夜间环节 `night_step`：四个环节图标（守卫/狼人/女巫/预言家，只显示板子里有的），当前环节点亮。上帝视角额外显示：
   - `wolf_chat`：狼人头像 + 聊天气泡列表；`wolf_kill`：狼群 → 爪痕 → 目标头像（空刀显示“空刀”）。
   - `witch_info`/`witch_act`：解药救了谁 / 毒了谁 / 未用药。
   - `seer_check`：目标头像 + “好人/狼人”印章。
   - `guard_protect`：盾牌落在目标头像上。
   - 非上帝视角：只显示“狼人正在行动…”这类中性文案。玩家视角下，自己的私有事件（如自己的验人结果）同样按上面的方式演出。
5. `sheriff_signup`：上警者头像一字排开举手；`sheriff_withdraw`；`sheriff_result`：警徽飞到当选者座位，或“警徽流失”。
6. `vote`：**票型板**——按被投目标分列，投票者小头像依次飞入，显示票数（警长 1.5 票要标出），弃票单列；最后弹出结果横幅（“9号 被放逐”/“平票 · 进入 PK”/“无人出局”/“5号 当选警长”）。
7. `night_result` + `death`：死讯公布；出局者大头像去色 + 划痕，按出局方式有不同点缀（夜间/放逐/枪杀/自爆）。平安夜有“平安夜”字样。
8. `role_reveal` / `idiot_reveal`：身份牌翻面动画（牌背 → 牌面）。`hunter_shot`：枪口火光指向目标。`self_explode`：爆裂效果 + 亮狼牌。`badge`：警徽移交或撕毁。
9. `deal`（开局）：发牌动画；玩家视角下中央大牌翻开“你的身份是……”。
10. `game_over`：结算大屏——胜利阵营横幅（好人金色/狼人血色/平局）、全部座位的身份牌翻开并标注模型徽章与存活状态、对局天数；按钮：再来一局（回大厅并保留配置）/ 查看回放 / 返回大厅。

**真人玩家**（`view=seat:N`）

- 左下角“我的身份牌”（可点击翻看）+ “我的信息”（验人记录、药剂状态、狼队友等，从自己可见的事件整理）。
- 收到 `request` 时底部弹出**决策面板**，带倒计时环；按 `kind` 渲染：
  - `speech`：文本框 + 字数统计 + 麦克风按钮（浏览器语音识别 `webkitSpeechRecognition`，`zh-CN`，不支持则隐藏）+ “发言”/“过”；`canExplode` 时有“自爆”（二次确认）。
  - `wolf_chat`：文本框 + 可选的建议刀口。
  - 选目标类（`wolf_kill`/`guard_protect`/`seer_check`/`vote`/`hunter_shoot`/`badge_pass`）：候选人头像按钮（也可以直接点座位卡选择，候选座位高亮）+ 放弃类按钮（空刀/空守/弃票/不开枪/撕毁警徽）。
  - `witch_act`：显示今晚的刀口；“使用解药”开关（`canSave` 才可用）与毒药目标选择（二者互斥）；提交。
  - `sheriff_run`：上警/不上警；`sheriff_withdraw`：退水/留在警上；`speech_order`：警左（递增）/警右（递减）。
  - 提交 `{ t:'decision', requestId, response }`；收到 `request_cancel` 关闭面板并提示“已超时，系统代打”。

**数据流**

- 写一个事件源抽象，两种实现喂同一个 store：`LiveSource`（WebSocket，自动重连，重连后用 `welcome.events` 恢复）与 `ReplaySource`（给定事件数组 + media 映射，在本地按 `durationMs` 调度，支持暂停/跳过/调速/跳到某个事件）。
- store（zustand）：对局信息、`TableState`（用 `@ww/shared` 的 `applyEvent`，不要自己重写规则）、已收到的事件、当前场景、独白流、思考中的座位、待决请求、播放状态。
- **服务端驱动时间线**：直播模式下收到 `event` 消息就立即演出，`media.durationMs` 是该事件占用的时长；不要在客户端再排队延迟。
- 断线重连或中途进入时，历史事件直接 reduce 成状态，不重播动画。

**音频**

- 发言/旁白：`media.audioUrl`，按 `playback.speed` 设置 `playbackRate`；`skip` 或下一个带音频的事件到来时停止上一段。
- 氛围与音效：WebAudio 程序合成（夜晚低鸣风声、白天轻柔铺底；钟声、木槌、心跳、翻牌、利爪、枪声等短音效），语音播放时自动压低氛围音。若 `/assets/audio/<名字>.mp3` 存在则优先用文件（启动时探测）。
- 音量面板：总音量/语音/氛围/音效。浏览器自动播放受限时显示“点击进入”遮罩来解锁音频。

**快捷键**：空格 暂停/继续；→ 跳过；↑/↓ 调速；G 切换上帝/悬念视角（仅观战）；L 日志；M 静音；F 全屏；H 隐藏/显示控制栏。

### 3. 回放 `#/replay/<gameId>`

同一个牌桌组件，用 `ReplaySource` 驱动（`GET /api/replays/:id`），视角可切换（客户端用 `canSee` 过滤）；底部多一个进度条（按事件序号，标出每一天的分界），可拖动跳转。

### 4. 演示模式 `#/table?demo=1`（无需服务端，开发与预览用）

直接在浏览器里运行真实规则引擎：`import { runGame } from '@ww/engine'`（workspace 已链接，可直接导入；它是纯逻辑、无 IO）。`decide` 用 `randomLegalResponse` + 一个内置中文台词库（按身份/场景给出像样的发言与内心独白），`emit` 收集成事件数组，再交给 `ReplaySource` 播放（时长按字数估算，无语音；可用浏览器 `speechSynthesis` 作为可选朗读）。URL 可带 `board=`、`seed=`、`view=`、`speed=`、`at=<事件序号>`（直接跳到该事件，便于我截图检查各个场景）。**这个模式必须能完整跑通，我会用它做视觉验收。**

## 工程要求

- 目录建议：`src/app/`（路由、布局）、`src/lobby/`、`src/table/`（舞台、座位、各场景组件）、`src/sources/`、`src/store/`、`src/audio/`、`src/ui/`（按钮、下拉、开关、弹窗、toast 等基础组件）、`src/styles/`。
- 组件拆细，场景组件一事件一文件；动画用 `motion`，注意 `AnimatePresence` 的 key。
- 性能：座位卡、字幕不要因为无关状态重渲染（zustand selector）；粒子用单个 canvas。
- 所有文案简体中文。
- `index.html` 标题“月夜议会 · AI 狼人杀”，favicon 用 `/assets/ui/emblem.png`。

## 验证

```
npx tsc --noEmit -p apps/web/tsconfig.json
npm run build -w @ww/web
```

两条都必须通过。如果你的环境能启动 `npm run dev -w @ww/web` 并用无头浏览器截图，请对演示模式的几个关键场景（大厅、夜晚、发言、投票、结算）截图自查；不能的话我来做视觉验收。
