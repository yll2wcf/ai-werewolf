# 任务：导演层 `packages/director`（M2）

**归你所有的目录**：`packages/director/`（已建好空壳：`package.json`、`tsconfig.json`、`src/index.ts`，并已链接为 `@ww/director`）。

## 目标

实现一个**纯逻辑、无 IO** 的包，给服务端和前端共用。它从一局游戏的事件流里派生出“节目包装”：什么时候该解说、哪些是名场面、每个事件落在时间线的哪里、怎么导出给剪辑软件。

先读 `docs/GDD.md` 第 10 节，和 `packages/shared/src/director.ts`（本任务的契约类型，全部从 `@ww/shared` 导入）。事件类型见 `packages/shared/src/events.ts`，回放文件结构见 `api.ts` 的 `ReplayFile`。

这个包会在浏览器里运行（前端回放页直接调用），所以**不能用任何 Node 专有 API**（`node:fs`、`Buffer`、`process` 等）。

## 要导出的函数（签名固定，服务端和前端的工程师会按这个签名并行开发）

```ts
import type {
  CommentaryCue, ExportFormat, GameEvent, Highlight, ReplayFile, Timebase, TimelineSpan,
} from '@ww/shared';

/** 观看这份时间线 / 片段清单的视角 */
export type DirectorView = 'god' | 'audience';

/**
 * 这个事件是不是解说的切入点。history 是截至并包含 event 的完整事件流（上帝视角，按 seq 升序）。
 * 一个事件最多对应一个切入点。
 */
export function commentaryCue(event: GameEvent, history: readonly GameEvent[]): CommentaryCue | undefined;

/** 从完整事件流（上帝视角）里识别精彩片段，按 startSeq 升序返回。对局没打完也能调用。 */
export function detectHighlights(events: readonly GameEvent[]): Highlight[];

/**
 * 按视角整理片段：god 原样返回；audience 只保留有 public 说法的片段，
 * 并把 title / detail 换成 public 里的说法（返回的对象不再带 public 字段）。
 */
export function highlightsFor(highlights: readonly Highlight[], view: DirectorView): Highlight[];

/**
 * 算出每个事件和每条解说在时间线上的区间。
 * 回放没有直播时刻记录（replay.airedAt 缺失）而 timebase 是 'live' 时返回 undefined。
 */
export function buildTimeline(
  replay: Pick<ReplayFile, 'events' | 'media' | 'commentary' | 'airedAt' | 'commentaryAiredAt'>,
  options: { timebase: Timebase; view: DirectorView },
): TimelineSpan[] | undefined;

export class ExportError extends Error {}

/** 生成导出文件。无法导出时抛 ExportError（message 是给用户看的中文原因）。 */
export function formatExport(
  format: ExportFormat,
  input: { replay: ReplayFile; timebase: Timebase; view: DirectorView },
): { filename: string; mime: string; text: string };
```

可以再导出你认为有用的小工具（例如时间码格式化），但上面五个函数和 `ExportError`、`DirectorView` 必须有，签名不能变。

## 一、解说切入点 `commentaryCue`

| kind | 触发事件 | 条件 |
|---|---|---|
| `opening` | `phase`，phase 为 `setup` | 无 |
| `night_recap` | `night_result` | 无 |
| `sheriff` | `sheriff_result` | 无 |
| `discussion` | `phase`，phase 为 `vote` | 当天至少有 2 条 context 为 `discussion` 的 `speech` |
| `vote` | `vote`，context 为 `exile` 且 outcome 不是平票；或 context 为 `exile_pk` | 无（首轮平票不解说，等 PK 出结果） |
| `moment` | `hunter_shot`（公开且 target 不为 null）、`self_explode`、`idiot_reveal` | 无 |
| `finale` | `game_over` | 无 |

返回 `{ kind, seq: event.seq, day: event.day }`。

## 二、精彩片段 `detectHighlights`

身份从 `deal` 事件拿，阵营和类别查 `ROLES`。`id` 按返回顺序编 `h1`、`h2`…（同样的输入必须得到同样的输出）。标题不超过 16 字，说明不超过 40 字，用“X号”称呼。

`title` / `detail` 是上帝视角的说法，可以点破身份。`public` 是悬念视角的不剧透说法；片段本身就是隐藏信息（夜间行动）时不要给 `public`。

| kind | 识别规则 | 片段范围 | 评分 | public |
|---|---|---|---|---|
| `seer_claim` | 真预言家第一次在公开发言里自称预言家 | 这条 `speech` 前面紧邻的 `turn` 到这条 `speech` | 3；同一条发言里报了查杀则 4 | “X号起跳预言家” |
| `fake_seer` | 狼人第一次在公开发言里自称预言家 | 同上 | 4；发生在警上发言则 5 | “X号起跳预言家” |
| `witch_save` | `witch_act` 的 saved 不为 null | 当夜女巫环节的 `night_step` begin 到 end | 3 | 无 |
| `witch_poison` | `witch_act` 的 poisoned 不为 null | 同上 | 毒中狼 5；毒到好人 4 | 无 |
| `guard_block` | 当夜 `guard_protect` 的目标等于 `wolf_kill` 的目标，且此人没在当夜出局 | 守卫环节 begin 到狼人环节 end | 3 | 无 |
| `peaceful_night` | `night_result` 的 deaths 为空 | 这条 `night_result` 及其前后紧邻的法官旁白 | 2 | “平安夜” |
| `double_death` | `night_result` 的 deaths 有 2 人或以上 | 同上 | 4 | “一夜双死” |
| `god_killed` | `night_resolve` 的 deaths 里有神职（`ROLES[role].cls === 'god'`） | `night_result` 到对应的 `death` | 预言家、女巫 4；其他神职 3 | 无 |
| `sheriff_elected` | `sheriff_result` 的 sheriff 不为 null | 警长投票的 `vote` 到 `sheriff_result` | 狼人当选 4；否则 2 | “X号当选警长” |
| `badge_lost` | `sheriff_result` 的 sheriff 为 null，或 `badge` 的 to 为 null | 该事件及前一条法官旁白 | 3 | “警徽流失”或“X号撕毁警徽” |
| `tie_vote` | context 为 `exile` 的 `vote` 结果是平票 | 这条 `vote` 到 PK 发言开始前 | 3 | “X号、Y号平票” |
| `close_vote` | 放逐投票选出了人，且第一名只比第二名多不超过 1 票（按票权算，含 1.5 票） | 这条 `vote` 到被放逐者的 `death` | 4 | “一票之差” |
| `exile_wolf` | cause 为 `exile` 的 `death`，出局者是狼人 | 决定放逐的那条 `vote` 到出局者遗言结束（没有遗言就到 `death`） | 4 | “X号被放逐” |
| `exile_good` | 同上，出局者是好人 | 同上 | 神职 4；平民 3 | “X号被放逐” |
| `hunter_shot` | 公开的 `hunter_shot` 且 target 不为 null | 前面的 `role_reveal` 到被带走者的 `death` | 5 | “X号猎人开枪带走Y号” |
| `self_explode` | `self_explode` | 自爆者当次发言的 `turn` 到其 `death` | 5 | “X号狼人自爆” |
| `idiot_reveal` | `idiot_reveal` | 放逐他的那条 `vote` 到 `idiot_reveal` | 4 | “X号白痴翻牌” |
| `last_stand` | 某次出局结算后存活狼人第一次只剩 1 个，且对局还没结束 | 导致这个局面的那条 `death` | 3 | 无 |
| `game_over` | `game_over` | 阶段 `over` 的 `phase` 到 `game_over` | 3 | “狼人胜利”“好人胜利”或“平局” |

“自称预言家”的判断：发言里出现“我是预言家”“我才是预言家”“我是真预言家”“本预言家”“我这张预言家”“预言家牌在我这”这一类第一人称认领（自己写一个覆盖常见说法的匹配，注意排除“我不是预言家”“如果我是预言家”“他说我是预言家”这类否定、假设和转述）。“报查杀”：同一条发言里有“查杀”“是狼”“验出狼”这类说法并带座位号。

同一条发言同时满足多个规则时可以产出多个片段；同一个放逐同时是 `close_vote` 和 `exile_wolf` 也各出一个。不要合并。

## 三、时间线 `buildTimeline`

**回放时间线（`timebase: 'replay'`）**：前端回放播放器 1 倍速时，事件按 seq 顺序一个接一个播，每个事件占 `replay.media[seq].durationMs` 毫秒（没有记录按 0 算）；每条解说紧跟在 `seq === line.afterSeq` 的事件之后播（多条按 `replay.commentary` 里的顺序），占它自己的 `media.durationMs`。

- `view: 'god'`：所有事件和所有解说都算。
- `view: 'audience'`：只算 `vis === 'public'` 的事件和 `line.vis === 'public'` 的解说（悬念视角的回放不播隐藏事件，所以它们不占时间）。

返回值按时间升序，每个事件一个区间（时长为 0 的事件也要有，`startMs === endMs`），解说的区间带 `commentaryId`。

**直播时间线（`timebase: 'live'`）**：`replay.airedAt[seq]` 是这个事件实际开播的时刻。区间起点用它；终点用“起点 + 该事件的 `durationMs`”和“下一个区间的起点”中较小的那个。解说用 `replay.commentaryAiredAt[line.id]`。视角规则同上（只影响哪些区间出现在结果里，不影响时刻）。`airedAt` 缺失时返回 `undefined`；个别事件没有记录时刻的，沿用前一个区间的终点。

## 四、导出 `formatExport`

内部流程：`detectHighlights(replay.events)` → `highlightsFor(…, view)` → `buildTimeline(replay, { timebase, view })`（为 `undefined` 时抛 `ExportError('这局没有直播时刻记录，请改用回放时间线导出。')`）。片段的起止时间 = `startSeq` 所在区间的起点、`endSeq` 所在区间的终点；片段里的事件在当前视角不可见时，取范围内可见事件的最早起点和最晚终点；整个范围都不可见就丢掉这个片段。

文件名用 `月夜议会-<板子名>-<开局日期 YYYYMMDD-HHmm>-<格式>.<扩展名>`（板子名查 `BOARDS`，日期来自 `replay.config.createdAt`，按本地时区）。

- **`chapters`**（`.txt`，`text/plain`）：每行 `HH:MM:SS 标题`。第一行固定 `00:00:00 开局`。按时间升序；同一秒有多个片段时只留评分最高的；只收评分 ≥ 2 的片段。
- **`csv`**（`.csv`，`text/csv`）：表头 `开始,结束,时长秒,第几天,类型,评分,标题,说明,座位`。时间写成 `HH:MM:SS.mmm`，座位用 `/` 分隔。字段里有逗号、引号或换行时按 CSV 规则加引号转义。文本开头加 UTF-8 BOM（`﻿`），这样 Excel 打开不乱码。
- **`srt`**（`.srt`，`application/x-subrip`）：每个片段一条字幕。时间用片段的起止（不足 2 秒的延长到 2 秒），正文两行：第一行是评分对应数量的 `★` 加标题，第二行是说明。
- **`subtitles`**（`.srt`）：全程逐句字幕。`speech`、`narrate`、`wolf_chat`（仅上帝视角）和解说都要出。事件的 `media.captions` 里每一句的起止时间是相对该事件开播的偏移，加上事件区间的起点就是字幕时间；没有 `captions` 但有文字的事件，整段文字作为一条字幕铺满事件区间。直播时间线下对局可能调过速，句子的偏移按“事件实际区间长度 ÷ 事件 `durationMs`”等比缩放。每条字幕前加说话人：发言 `3号 阿哲：`（名字查 `replay.config.seats`），旁白 `法官：`，解说 `解说：`。

SRT 的格式要严格：序号从 1 开始连续，时间行 `HH:MM:SS,mmm --> HH:MM:SS,mmm`，条目之间空一行，条目按开始时间升序，同一条的结束时间不早于开始时间。

## 测试（`packages/director/test/`，vitest）

仓库根的 `vitest.config.ts` 已经包含 `packages/*/test/**/*.test.ts`。至少覆盖：

1. `commentaryCue`：表里每一行各一个命中用例，加上不该触发的用例（首轮平票的 `vote`、只有 1 条发言的 `phase: vote`、不公开或放弃开枪的 `hunter_shot`）。
2. `detectHighlights`：每个 kind 至少一个手写事件流用例，断言 kind、座位、范围、评分和有没有 `public`。悍跳识别要有反例（否定、假设、转述）。
3. 用真实对局回放做端到端断言：`data/replays/` 下有真实模型打出来的回放（例如 `0fa57599-2015-41b3-ba43-61799158f105.json` 是一局 12 人局：9 号猎人第 3 夜被刀后开枪带走 10 号，3 号预言家第 1 天当选警长，5 号狼人警上悍跳）。把你需要的回放**复制**到 `packages/director/test/fixtures/`（只留 `config`、`events`、`media`、`result` 四个字段，去掉 `traces`），断言能识别出这些已知片段。
4. `buildTimeline`：回放时间线在两个视角下的累加、解说插入位置、直播时间线的截断与缺失回退、`airedAt` 缺失返回 `undefined`。
5. `formatExport`：四种格式各自的内容与格式（SRT 用正则逐条校验时间行和序号连续）、CSV 转义、章节去重、直播时间线不可用时抛 `ExportError`。
6. 再用 `@ww/engine` 的 `runGame` 配随机决策（`randomLegalResponse` 来自 `@ww/shared`）跑四个板子各 50 局，断言 `detectHighlights` 不抛错、片段范围合法（`startSeq <= endSeq` 且都是存在的 seq）、`id` 不重复。可以把 `@ww/engine` 写进本包 `package.json` 的 `devDependencies`（值写 `"*"`，它已在工作区里链接好，不需要安装）。

## 验证

```bash
npx tsc --noEmit -p packages/director/tsconfig.json
npx vitest run packages/director
```

另外写一个 `packages/director/src/cli.ts`：`npx tsx packages/director/src/cli.ts <回放文件路径> [--view god|audience]`，在终端打印这局的片段清单（时间、评分、标题、说明）和章节文本。这个文件可以用 Node API（它不会被前端引用，也不要从 `src/index.ts` 导出）。在最终报告里贴出它对上面那局 12 人回放的输出。
