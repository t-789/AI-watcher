# AI Watcher · 集成契约 (v1)

> 本文件是并行开发的唯一事实来源。任何实现与本文件冲突，以实现方为准的只有"名字/形状"两件事：名字不改，形状不改；内部怎么写归实现者。

## 0. 分层与文件归属

| 层 | 目录 | 归属任务 | 说明 |
| --- | --- | --- | --- |
| 采集适配器 | `extension/**`、`src/adapters/bilibili/**` | TASK-EXT | 唯一与平台绑定的一层；只做"看得见的 DOM → 归一化观测" |
| 归一化契约 | 本文件 + `src/core/index.js` 的 JSDoc | 契约 | `Record` 三实体，平台/端无关 |
| 分析核心 | `src/core/**`、`tests/core/**` | TASK-CORE | 纯函数，无 I/O、无网络、无浏览器 |
| 回放适配器 | `src/adapters/replay/**`、`fixtures/**` | TASK-CORE | 合成日志，用于离线复现 |
| 服务层 | `src/server/**`、`tests/server/**` | TASK-SERVER | node:http + node:sqlite + DeepSeek |
| 面板 UI | `extension/content/overlay.*` | TASK-EXT | 读 `GET /api/profile` 的纯 JSON |
| 文档 | `docs/**`、`README.md` | 调度方 | |

不允许跨归属写文件。需要别人改契约 → 报告给调度方。

## 1. 常量（写死在 `src/core/constants.js`，TASK-CORE 提供，其他任务 import）

```js
export const PORT = 3789;
export const SCHEMA_VERSION = 1;
export const PROFILE_ID = "local-default";
// 固定主题表，K = 10，多主题内容权重和为 1；无法判断 → topics 为空数组（未知）
export const TOPICS = ["tech","science","game","anime","film_tv","music","study","life","sports","news"];
export const TOPIC_LABELS = { tech:"科技·AI·数码", science:"科学·科普", game:"游戏", anime:"动画·二次元",
  film_tv:"影视·剧集", music:"音乐", study:"学习·考试·求职", life:"生活·美食·旅行", sports:"体育·健身", news:"时事·社会·财经" };
export const WINDOW_DAYS = 7;
// 演示用阈值（不是学术标准，界面必须原样披露）
export const THRESHOLDS = { minExposure: 20, minKnownTopicRatio: 0.6, minBehavior: 10,
  outputConcentrationEntropy: 0.45, gapDistance: 0.30, repeatRate: 0.35, topSourceShare: 0.40, narrowingEntropyDrop: 0.10, topDomination: 0.20 };
```

## 2. 记录（`Record`）— 平台无关

```js
ContentItem = {
  content_id,            // 主键，稳定哈希（见 §7）
  platform: "bilibili",
  canonical_key,         // 去重键（同内容不同链接变体应一致）
  title, url, source_id, source_name,   // source_id = UP主 mid 或名字哈希
  duration_s, view_count, danmaku_count, published_at, fetched_at,
  desc, comments: string[],             // 只存用户可见的简介/热评，截断（desc ≤ 800 字，comments ≤ 8 条）
  topics: [{ t, w }],                   // 空数组 = 未知，不强行归类
  facets: [],                           // 事件信息维度，首版留空
  value_notes: null | Record,           // AI 的结构化价值线索
  origin: "real" | "reference" | "synthetic",
  annotation: { status: "pending"|"ai"|"manual"|"unknown", model, at }
}

Exposure = { exposure_id, profile_id, session_id, content_id, exposed_at,
             page_context: "home"|"search"|"video_related", observable_rank, origin }

Action   = { action_id, profile_id, session_id, exposure_id?, content_id?, topic_id?,
             action_type: "open"|"watch"|"like"|"coin"|"favorite"|"search"|"scroll_past",
             occurred_at, watch_seconds?, origin }

GoalProfile = { profile_id, goal_text, intent_mode: "relax"|"learn_event"|"skill"|"exam"|"cure",
                goal_topics: [{ t, w }], exclusions: string[], exploration_level: 0..1,
                updated_at, version, source: "user"|"ai"|"fallback" }
```

## 3. 分析核心导出（`src/core/index.js`）

```js
// 纯函数：同样输入 → 同样输出（不读时钟；now 必须由参数传入）
export function buildSnapshot(input): Snapshot
export function entropy(dist /* [{t,w}] */): number      // 归一化到 [0,1]，K=10，空输入 → 0
export function distance(a, b): number                    // 0.5*Σ|a.w-b.w|，双方都未知 → null
export function repeatRate(exposures, items): number
export function topK(candidates, k, scoreFn): Array      // 手写小根堆
export class RingWindow                                     // 手写环形队列 + 计数表
export function parseGoalText(text, intentMode): GoalProfile  // 无 AI 的关键词兜底
```

`buildSnapshot(input)` 输入：
```js
{ items: ContentItem[], exposures: Exposure[], actions: Action[],
  goal: GoalProfile | null, now /* ms */, windowDays = WINDOW_DAYS, prevWindow?: boolean }
```
输出 `Snapshot`（`GET /api/profile` 的 body 就是它 + `ai` 字段）：
```js
{
  schema_version: 1,
  data_mode: "real"|"synthetic"|"mixed"|"empty",
  generated_at: ms,
  window: { start, end, days, exposure_count, unique_items, action_count, session_count,
            unknown_topic_ratio, known_topic_ratio, page_contexts: {home:n, video_related:n, search:n} },
  goal: { present: bool, text, intent_mode, topics: [{t,w}], source, unmatched_hint? },   // unmatched_hint：目标对不上已知主题时才出现（v1.4 只增）
  exposure: { available: bool, topics: [{t,w,n}], entropy, repeat_rate, unique_items,
              top_source: { id, name, n, share } | null, source_count },
  behavior: { available: bool, topics: [{t,w,n}], sample_n, reason?: string },
  behavior_cmp: { D: number|null, by_topic: [{t, u, p, diff}] } | null,
  goal_cmp:     { D: number|null, by_topic: [{t, g, p, diff}] } | null,
  trend: { prev_entropy: number|null, entropy_delta: number|null, prev_top_source_share: number|null } | null,
  alerts: [{ rule_id, severity: "info"|"warn", title, detail, evidence: [{exposure_id, content_id, title, url, at}], suggestion, thresholds_used }],
  notes: string[]   // 例如 "样本量不足，仅展示基础统计"；界面必须原样显示
}
```
规则（严格照实现，界面按 `alerts` 渲染）：
`output_concentration` / `goal_gap` / `behavior_gap` / `repeat_heavy` / `source_concentration` / `narrowing`。
门槛不满足 → 该规则不触发，并在 `notes` 里写明缺什么。**没有证据就不要出结论。**

## 4. 服务端导出（`src/server/app.js`）

```js
export function createApp(deps): (req, res) => void
// deps = { store, labeler, analyze, clock }   ← 全部可注入，测试用假实现
```
`store` 必须实现：`getItems() getExposures() getActions() getGoal() upsertItem(item) addExposure(e) addAction(a)
setGoal(g) reset() exportJSONL() stats() ensureItemForObservation(obs)`
`labeler` 必须实现：`enqueue(items) status() labelNow(items) narrative(snapshot, goal)`

### HTTP（全部 JSON；`OPTIONS` 回 204 + CORS `*`）

| 方法 | 路径 | 请求 | 响应 |
| --- | --- | --- | --- |
| GET | `/api/status` | – | `{ ok, version, port, data_mode, window, counts:{items,exposures,actions}, ai:{mode:"live"|"degraded"|"off", cached, pending, model}, paused }` |
| POST | `/api/ingest` | §5 | `{ ok, accepted:{exposures,actions}, deduped:{exposures,actions}, new_items, ai_pending }` |
| GET | `/api/profile?days=7` | – | `Snapshot` + `ai:{narrative, suggestions[], model, cached, degraded}` |
| POST | `/api/goal` | `{ goal_text, intent_mode, exclusions?: [] }` | `GoalProfile` |
| POST | `/api/feedback` | `{ content_id, correction:"topic"|"unknown", topics?: [] }` | `{ ok }`（人工更正，标 annotation=manual） |
| POST | `/api/pause` | `{ paused: bool }` | `{ ok, paused }` |
| GET | `/api/export` | – | JSONL（`text/plain`，含三类记录 + goal） |
| POST | `/api/reset` | `{ confirm: true }` | `{ ok, cleared }` |

错误形状统一 `{ ok:false, error:{ code, message } }`，HTTP 4xx/5xx 对应。

## 5. 扩展 → 服务端（唯一采集入口）

内容脚本只上报"这一页现在长什么样"，不做归类、不生成 id：

```js
POST /api/ingest
{
  session_id,                 // 扩展生成的 UUID，一次页面会话一个
  page_context: "home" | "video_related" | "search",
  url, observed_at,           // ms
  cards: [{ title, url, author, author_id?, duration_s?, view_count?, danmaku_count?, rank }],
  actions: [{ action_type, url?, title?, at, watch_seconds? }],
  page: {        // 仅视频页/需要时
    title?, url, author?, author_id?, desc?, comments?: string[],
    duration_s?, view_count?, danmaku_count?, published_at?
  } | null
}
```
服务端负责：`content_id = sha1(platform + canonical_key)`、曝光去重（`exposure_id = sha1(session_id|content_id|page_context|visit_seq)`，同一页面会话内同一内容只计一次曝光；新会话/新加载再增加 → 这样重复曝光率才有意义）。

## 6. AI 契约（DeepSeek）

- Key 只从 `process.env.DEEPSEEK_API_KEY` 读，**任何日志/文件/响应都不能回显 key**。缺失 → `ai.mode="degraded"`，走关键词兜底，绝不 500。
- Base URL `https://api.deepseek.com/chat/completions`，`model: "deepseek-chat"`，`response_format: {"type":"json_object"}`，`temperature: 0`。
- 打标输入只给：`title`、`desc 前 300 字`、`author`、`comments 前 3 条`、`duration`。**禁止**发送页面其它内容。
- 打标输出（必须校验，字段缺失 → 丢该字段，不编造）：
```json
{"topics":[{"t":"tech","w":0.7}],"content_type":"评测|教程|资讯|vlog|娱乐|观点",
 "clickbait":0.0,"emotionality":0.0,"info_density":0.0,
 "value_notes":{"evidence":"weak|medium|strong","timeliness":"recent|dated|unknown","note":"≤40字"},
 "summary":"≤40字"}
```
- 缓存键 = `sha1(title|desc|comments[0..2])`，落 `data/ai-cache.jsonl`；命中不发请求。
- 批量：一次请求最多 8 条内容，并发上限 2，单次超时 25s，失败重试 1 次（仅网络/5xx）。
- 叙述输出：`{"narrative":"≤200字","suggestions":[{"title":"≤20字","why":"≤60字","action":"search|watch_other_source|platform_feedback|keep","evidence_ids":["<content_id>"]}]}`，最多 3 条建议，`evidence_ids` 必须来自传入的证据列表，**不得编造链接/引文**。

## 7. 确定性与数据模式

- 无网络、无 key、无 AI 时全流程仍可演示：打标降级为关键词规则，叙述降级为模板句。
- `data_mode` 由 exposure/item 的 `origin` 推导，界面必须常显；合成数据不得冒充真实观察。
- 同一份 JSONL + 同一 goal + 同一 now → `buildSnapshot` 输出必须逐字节一致（`tests/core/determinism.test.js` 覆盖）。

## 8. 目录与启动

```
docs/            ARCHITECTURE.md  MOBILE-PATH.md  CONTRACT.md
src/core/        constants.js index.js ring.js heap.js metrics.js analyze.js
src/adapters/    bilibili/extract.js  replay/generate.js
src/server/      main.js app.js store.js ai.js labeler.js
extension/       manifest.json background.js content/{capture.js,overlay.js}
tests/           core/*.test.js  server/*.test.js
fixtures/        replay-14d.jsonl（合成，可提交）
tools/           check-extension.mjs  e2e/*.mjs（不进测试入口）
```
`npm start` = `node src/server/main.js`（默认 3789）；`npm run replay` = 生成/加载合成日志到独立 db 后打印报告。

## 10. 增补（v1.1）：推荐候选池 + 抽屉精简

### 10.1 口径变更：搜索页结果不算「平台推荐曝光」
`buildSnapshot` 的曝光画像 `P` 只统计 `page_context ∈ {home, video_related}`。`page_context="search"` 的 Exposure 仍入库、仍在 `window.page_contexts.search` 计数，但**不进 P、不进熵/重复率/来源集中度的分母**——搜索是你主动拉取的内容，算进「平台喂了你什么」会失真。新增字段 `window.search_pull_count`。

### 10.2 推荐候选池（确定性排序，AI 只写理由）
`src/core/recommend.js` 导出：
```js
export function rankRecommendations(input, k = 3): Recommendation[]
// input = { items, exposures, actions, goal, now, windowDays }
```
候选 = 窗口内被记录过、但**没有被 open/watch 过**的内容（含搜索页结果）。排除 goal.exclusions 命中的条目。
```js
Recommendation = {
  content_id, title, url, source_name, page_context, score,        // 0..1
  basis: { goal_match, fills_gap, source_diversity, novelty },     // 各 0..1，供界面解释
  why: null | string                                               // 由 AI 填，≤40 字；AI 不可用则为 null
}
```
权重固定为 `0.40 goal_match + 0.25 fills_gap + 0.20 source_diversity + 0.15 novelty`；选出一条后，同主题与同来源的后续候选分别乘以 0.6 / 0.7 再继续贪心（`initial_plan` §6.6 的动态收益）。同分按 `content_id` 升序保证确定性。

### 10.3 `GET /api/profile` 新增字段（只增不改）
```js
recommendations: Recommendation[]     // ≤3 条；候选不足时允许少于 3 条或为空
```
AI 只允许为**已定序**的候选写 `why`（一句话），不得增删条目、不得改顺序、不得编造 url。AI 不可用时全为 null，界面照样渲染（用 basis 生成模板句）。

### 10.4 抽屉精简（按用户要求）
首屏只保留：**结论**（alerts 标题 + narrative 首句合并）、**主题分布百分比**、**建议**（≤3 条，链接必须显示标题而非裸 URL）、**推荐区块**、**我的目标输入**。
熵、重复率、来源集中度、D 值、阈值、样本数一律**不在首屏显示**（后端字段全部保留，可 `/api/export` 或折叠区查看）。
底部保留一行**不可省略**的小字：`data_mode` + 样本数 + 「为什么不下结论」（证据不足时必须说清，这条不许砍）。

## 11. 增补（v1.2）：屏幕字幕与观看覆盖

> 只记录**用户屏幕上显示过的字幕**和**用户真的播放过的区间**。不取字幕文件、不读网络请求、不读音视频流。字幕不计曝光、不计行为，不进 P / U / G 的任何统计。

### 11.1 `POST /api/ingest` 新增可选字段 `transcript`（只增不改）
```js
transcript: {
  url,                      // 视频页地址（服务端 canonicalize 后定位 content_id；内容必须已在库里，否则跳过）
  segments: [{ t, t_end, text }],   // t/t_end 为视频内秒数；text ≤200 字；一次最多 120 句
  watched: [[start, end]],          // 用户连续播放过的区间（秒）；拖动进度条处断开
  duration_s,                       // 视频时长（秒），未知为 null
  subtitle_seen                     // 本次访问是否见到过字幕
}
```
响应在带 `transcript` 时多一个 `transcript: { stored, segments, watched_s }`；不带时响应形状与之前完全一致。

服务端：句子按 `(content_id, t_ms)` 去重（同句再报只延长 `t_end`，`text` 以最新为准），每条内容最多存 2000 句，超出的新句丢弃；区间与库里已有的取**并集**（相邻 ≤1.5s 合并，最多 200 段），并按时长截断；非法条目丢弃、不修补。

### 11.2 存储（只增）
`transcript_segments(content_id, t_ms, t_end_ms, text, observed_at, origin)`，主键 `(content_id, t_ms)`；`watch_coverage(content_id, intervals JSON, duration_s, subtitle_seen, updated_at)`。`/api/reset` 一并清空；`/api/export` 多两种行 `type:"transcript"` / `type:"coverage"`（`--replay` 加载器能读回）。

### 11.2.1 增补（v1.4）：每次访问的播放时长（只增）
`watch_visits(session_id, content_id, watched_s, duration_s, first_at, last_at, origin)`，主键 `(session_id, content_id)`。服务端在处理带 `transcript` 的 ingest 时，用这次上报的 `watched`（扩展上报的是本次访问的累计区间）合并后求播放秒数，按主键取最大值写入。`/api/reset` 清空；`/api/export` 多 `type:"visit"` 行（`--replay` 加载器能读回）。`buildSnapshot` 新增可选输入 `visits` 与输出块 `dwell`（口径见 `ARCHITECTURE.md` §5.4；没有访问记录时为 `null`）：
```js
dwell: null | {
  available: bool, reason?: string,                       // 窗口内视频数不足 DWELL.minVideos 时 available=false 并写明差多少
  window: DwellStats, recent: DwellStats & { start, end },   // recent = 最近一段连续浏览
  thresholds_used: { shortSeconds, gapMinutes, minVideos }
}
DwellStats = { videos, short_count, median_watched_s, median_completion /* 时长都未知时为 null */ }
```

### 11.3 `GET /api/verify?content_id=`（阶段 1：不联网检索）
```js
{
  ok, content_id, enabled,            // enabled=false：未注入核验模块（如实说未启用）
  gate: { status: "eligible"|"not_applicable"|"pending", reason },
  coverage: { ratio, watched_s, duration_s, gaps },   // ratio/gaps 在时长未知时为 null（不猜）
  transcript: { segments, chars, subtitle_seen },
  basis: "metadata_only"|"partial_transcript"|"transcript",
  claims: [{ text, kind, source, t, query, in_skipped_part }],   // 仅 gate=eligible 时才可能非空，最多 3 条
  degraded, truncated, search: { mode: "disabled" }
}
```
- `claims[].text` 必须是标题/简介/热评/字幕里的**逐字子串**，否则整条丢弃；`t` 由服务端按字幕位置回填。
- `in_skipped_part`：该断言所在字幕落在用户没看过的区间；`t` 为空时为 null。**注意**：字幕只来自屏幕上显示过的部分，所以这个值在实践中几乎恒为 false（实测 523 句中 5 句），不要据此做产品承诺；保留字段是因为边缘情况下仍可能为真。
- 打标得到的 `content_type` 从本版起并入 `items.value_notes.content_type`（门控要用；旧数据没有，门控退回只按主题）。

## 12. 增补（v1.3）：核验结论、落库与接口

> 口径见 `docs/VERIFY-SPEC.md`。AI 只做断言抽取与逐来源立场判断；档位由 `src/core/verify.js` 的 `aggregateVerdict` 按确定性规则给出。

### 12.1 接口
- `POST /api/verify {content_id, force?}`：后台启动核验（同一内容已在跑则复用），立即返回 `{ok, status:"running"|"done"}`。`force=true` 忽略已存结果重跑。
- `GET /api/verify?content_id=`：**阶段 1 的响应形状不变**（`gate / coverage / transcript / basis / claims / search`），新增 `status`（`idle|running|done`）与 `verifications`；每条 `claims[i].verification` 为该断言的核验结论，顶层 `popup` 为应主动提示的那一条（没有则 null）。
- `POST /api/verify/feedback {content_id, claim_text, kind}`，`kind ∈ wrong|mute`；内容或断言不存在返回 404。（`/api/feedback` 仍是主题纠正，不变。）

### 12.2 单条断言的核验结论 `verification`
```js
{
  verdict: "contradicted"|"partially_off"|"consistent"|"undetermined",
  reason: null | "no_sources"|"only_low_tier"|"no_relevant"|"conflict_unclear"|"single_source"|"insufficient_support"
        | "search_unavailable"|"judge_unavailable",
  detail: null | "budget_exhausted"|"all_engines_suspended"|"unreachable"|"timeout"|"engines_unresponsive"|"auth_failed"|"quota_exhausted"|"rate_limited"|"upstream_error"|"disabled"|"bad_query",
  claim: { text, kind, t, query },
  sources: [{ title, url, site, tier, stance:"support"|"contradict"|"irrelevant", quote, diff, published_at }],  // 参与判定的独立来源（档位 1–3）
  related: [{ title, url, site, tier, published_at }],                                                      // 档位 4 与未参与判定的，只作相关链接
  counts: { S, C, independent },
  diffs: ["number"|"time"|"scope"],  stale: boolean,
  text: "固定模板拼出的展示文案",
  thresholds_used: {...}, checked_at, model,
  search_provider,   // 备用链里实际给出结果的服务商；补问过则为 "bocha+searxng"
  search_notes: { from_cache, unresponsive_engines, dropped, attempts, escalation: null | { from, asked, added, before_reason?, reason? } }
}
```

### 12.3 存储（只增）
`verifications(content_id, claim_text, claim_kind, claim_t, verdict, reason, result JSON, thresholds_used JSON, checked_at, model, search_provider)`，主键 `(content_id, claim_text)`；`verify_feedback(feedback_id, content_id, claim_text, kind, at)`。`/api/reset` 清空；`/api/export` 多 `type:"verification"` / `type:"verify_feedback"` 行（`--replay` 加载器能读回）。

### 12.4 增补（v1.4）：浮层用的定位与只读模式（只增）
- 三个核验接口都可用 `url` 代替 `content_id`（`content_id` 优先）：服务端按入库同一套 `canonicalizeUrl` → `contentIdFor` 求出 `content_id`；两者都没有返回 400。响应带 `content_id`。
- `GET /api/verify?peek=1&(content_id|url)=`：**只读已存结论**，不抽断言、不检索。返回 `{ ok, content_id, enabled, gate, coverage:{ratio,watched_s,duration_s}, transcript:{segments,subtitle_seen}, status:"idle"|"running"|"done", verifications, popup, peek:true }`；`verifications` 为该内容已存的全部结论（按 `t` 排序），`popup` 为其中应主动提示的下标。浮层轮询只用这个模式——默认 GET 会按当前字幕重新抽断言，字幕在增长时每次都会产生新的模型请求。


## 13. 日常诊断与增量核验增补（2026-11-16）

旧表与导出类型保留；新增 `debug_records(id TEXT PRIMARY KEY, kind, content_id, at, payload JSON)`，启动时兼容建表，无需迁移旧数据。

- `kind=verify_round`：轮次输入版本、`input_keys`、字幕原文/范围、触发 `auto|manual`、状态、覆盖、接收字符数、缓存/截断、耗时、错误代码、复用/核验数量、`results` 历史结论、检索状态。`running` 但进程无任务时，peek 报 `interrupted`。每种诊断保留最近 2000 条，问题 `issue` 保留 500 条；按记录数量截断，非无限日志。
- `kind=capture`：成功接收批次中的 `capture` 摘要与接收结果。数值非负有界；字段白名单为 `watched_s,duration_s,chars,segments,pending_segments,send_failures,subtitle_seen,visibility,last_error,capture_version`。不保存整页、密钥、请求头、原始异常。播放与字幕上报失败次数在恢复后的批次中带回。
- `POST /api/issues`：`{id?,url,title?,category?,note?,phase?,capture?,observed_at?}`；分类 `capture|layout|claim|verdict|timing|other`；说明最多 500 字。页面可没有内容/核验结果，服务附上已有覆盖和最近轮次 ID。URL 限 B 站 http(s)，只保存 origin+pathname；重复 id 幂等。扩展离线最多暂存 100 条，恢复后补交。
- `GET /api/diagnostics`：`text/markdown` 本地摘要，包括访问记录、核验轮次、问题标记。完整证据通过原 JSONL 导出读取。
- `GET /api/verify?peek=1` 增补 `transcript.chars,last_round,rounds,pending_chars,schedule,search`；状态增加 `no_claims,failed,interrupted`，原有 gate/status 字段保留。普通 GET 仍可抽断言，不用于轮询。
- `POST /api/verify` 增补 `trigger=auto|manual`（默认 manual），返回 `status` 与可选 `reason`；自动门槛未到返回 `waiting`，原因 `need_watch|cooldown|need_new_text|auto_daily_limit`。`force` 保留。`schedule` 给出首轮比例/上下限、冷却、最少新增字数和自动轮次上限。
- `claim.context={entity,qualifiers,title,lines:[{t,text}]}` 为兼容可选字段；均依据已输入原文，与原文断言一起送立场模型，不用检索 query 代替上下文。立场/抽取提示词缓存版本已升级，旧版结果不冒充新版结果。
- `/api/export` 增加 `{type:"debug",...记录}`；`--replay` 可读回。`/api/reset` 一并清空服务端诊断；不会替用户清空扩展本地尚未提交的问题队列。
- 新采集只接纳严格的 B 站完整视频路径（BV 固定长度或 av 数字），以及 festival/blackboard 的显式 bvid；广告结构标记在 DOM 层剔除，服务端拒绝畸形/外部视频 URL。历史广告记录不自动删除。


### 13.1 来源链接与阅读体验增补

- `POST /api/verify/source-link {content_id|url, source_url}`：只接受该内容已有结论中的 sources/related 地址，否则 404。仅做公开 URL 的 HEAD 检查，返回 `{ok,state,http_status,checked_at,method:"HEAD",cached,elapsed_ms?}`；`state` 为 `reachable|restricted|missing|unconfirmed|blocked|budget_exhausted`。无检查依赖返回 503。检查结果不等同于正文事实证据。
- 新 `debug_records.kind=source_link`：`source_url,result` 与内容关联，同一内容同一 URL 更新一条，最多 2000 条；导出/回放/清空沿用 debug 机制，Markdown 报告新增链接检查摘要。
- 结论增加 `source_policy_version`，来源分级变更后主动重核不复用旧策略；阈值数值未改变，`thresholds_used` 继续原样披露。
- 前端 keyed 更新原句条目，无变化轮询不清空面板；条目变化保留展开与焦点。来源折叠、筛选和进度折叠仅属展示状态，不改变服务端排序或结论。

## 14. 增补（v1.5）：核验策略与搜索计划（2026-11-16，只增不改）

口径见 `docs/VERIFY-SPEC.md` §16。默认 `VERIFY_SEARCH_STRATEGY=legacy`，显式 `agent` 才启用新链路；旧字段一个都不变，旧数据（不含策略与计划）照旧可读、可导出、可复用为 legacy 记录。

### 14.1 `GET /api/verify`（非 peek）
- 顶层新增 `strategy: "legacy"|"agent"`、`plan_version: string|null`、`deferred: [{quote,reason,missing,from,i,t}]`。
- `claims[]` 每条在 agent 下多一个 `plan: { question, evidence_needed, anchors:[{quote,kind,from,i,t}], query, query_source:"model"|"fallback", problem: string|null }`；`claim.query` 保持旧语义（确定性去重查询），agent 实际检索的是 `plan.query`。

### 14.2 `GET /api/verify?peek=1`
- 仍只读（不调模型、不检索）。新增 `strategy` 与 `deferred`（取最近一轮的有界累计，每条内容最多 10 条）。
- `last_round` 在 agent 下多出 `strategy, steps:[{claim,step,query?,ok?,requests?,from_cache?,reason?,action?,added?,queries?,at_ms?}], gaps:[{claim,gap,stop_reason,queries}], deferred, requests:{external,cached,model,per_claim,refines,limits,started_at,deadline_at}, plan_limits, deadline_exceeded`。

### 14.3 单条结论 `verification`（只增）
- `strategy: "agent"`（legacy 结论不带该字段，等价于 `"legacy"`）；**复用身份包含策略**。
- `search_notes` 增补 `strategy, plan_version, plan:{question,query,query_source,evidence_needed,anchors}, gap, steps, stop_reason, refine:{query,ok,added,reason,before_reason}|null, requests:{external,cached,model}`；agent 下 `escalation` 恒为 `null`（不再叠加旧的"补问另一家"链）。
- `reason` 与 `detail` 的取值范围不变；`undetermined` 新增 `detail="cancelled"`（总期限用尽时取消在途检索）。

### 14.4 输入与外部调用
- `src/server/search.js` 的 `search(query, {signal, maxRequests, only})` 增补可选的取消信号与调用方额度；返回值 `notes.requests` 为本次真正发出的外部请求数（缓存命中、熔断、额度用尽、取消都是 0），`notes.attempts[].requests` 逐家记录。备用链在 `maxRequests` 用尽后不再问下一家。
- 没有新增环境变量之外的外部出口；`VERIFY_SEARCH_STRATEGY` 只影响新轮次。

## 15. 增补（v1.6）：手动越过门控与打标提示词版本（2026-11-16，只增不改）

口径见 `docs/VERIFY-SPEC.md` §3.1–§3.2。门控规则本身没有放宽。

- `POST /api/verify` 新增可选 `override_gate: true`：**只在 `trigger=manual` 时生效**，自动轮次会被服务端忽略（`overrideGate=false`）。越过门控的这一轮会真的抽取、检索并落库。
- 结论 `verification` 新增 `gate_override: true`（只在越过门控时出现，缺省等价于 `false`）；`GET /api/verify?peek=1` 的 `last_round` 同样新增 `gate_override`，而 `gate.status` 保持真实判定（`not_applicable`）。
- `pickPopup` 先过滤 `gate_override` 结论再挑：这类结论**不会**成为 `popup`，自动展开的去重与每日限额不变。
- 打标：`annotation` 新增 `prompt_version`（由 `ai.labelPromptVersion` 给出，当前 `"v2"`）；`labelCacheKey` 并入提示词版本，规则变更后旧缓存不再命中。
- `store.labelCounts(version?)` 新增可选参数：传当前版本时，版本不一致的 `ai` 标注计入 `pending`/`stale`（即"要重标"），不传时行为与旧版一致。
- 新增工具 `node tools/relabel.mjs --data-dir <目录> [--limit 50] [--yes]`：默认只统计旧版本标注条数；加 `--yes` 才真正重标，模型不可用时直接退出（不用关键词兜底覆盖已有标注）。

## 16. 增补（v1.7）：立场对象的确定性校验、上下文修订与「判错了」生效（2026-11-16，只增不改）

口径见 `docs/VERIFY-SPEC.md` §4、§6、§9。

- 结论 `sources[]` 新增可选 `subject`（该引文讲的对象，逐字出自来源标题或摘要）。`validateStances(raw, sources, {anchors})` 新增第三个参数：断言有核对对象（`context.entity` 或硬锚点）而 `subject` 与它对不上时，`stance` 降级为 `irrelevant` 并带 `downgraded: "subject_mismatch"`。提示词版本 `v6`，旧立场缓存随之作废。
- `claim.context` 新增可选 `entity_source: "local"|"title"|"desc"`：对象来自本句/邻近字幕还是只在标题里。只用于诊断，不参与档位判定。
- `POST /api/verify/feedback {kind:"wrong"}` 现在会同时把那条结论标成 `user_disputed: true` + `user_disputed_at`（结论内容不改写）；它与 `gate_override` 一样被排除在 `popup` 之外，不再自动弹。
- `store.getVerifications()` 不传 `contentId` 时返回全库（诊断用）；新增 `store.markVerificationDisputed(contentId, claimText, at)`。
- `GET /api/diagnostics` 新增「用户标记『判错了』(N 条)」一节，只列用户主动标记的结论。
- 抽取：同一句字幕在不足 1 秒内重复上报时合并后再送模型（`prepareClaimSources`），±3 行的上下文窗口不再被重复行占满。

## 17. 增补（v1.8）：两段式核验对象选择（2026-11-16，只增不改）

口径见 `docs/VERIFY-SPEC.md` §4。抽取与选择拆成两次模型调用。

- 抽取阶段放宽召回上限：`VERIFY.candidateClaims = 8`（`maxClaims = 3` 仍是每轮最终核验上限）；`validateClaims(raw, sources, { limit })` 新增可选 `limit`。
- `ai.selectClaims({ title, claims })`（提示词版本 `v1`，内容哈希缓存）返回 `{ picked: number[], reasons, cached, degraded }`：序号逐条校验（必须存在、不重复、保留模型排在前面的 ≤3 条，输出按候选序号排序）；理由含定性词则置空。
- `GET /api/verify` 与轮次 `verify_round` 新增可选 `selection: { degraded, candidate_count, picked, reasons, cached }`。
- 选择失败 / 无 key → 保留原候选前 3 条并记 `selection.degraded = true`。**不会因为筛选器不可用就少核。**


