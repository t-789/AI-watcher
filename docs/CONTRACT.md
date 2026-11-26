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
// 演示用阈值（不是学术标准，接口通过 thresholds_used 返回实际使用的数值）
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
| GET | `/api/status` | – | `{ ok, version, port, data_mode, window, counts:{items,exposures,actions}, ai:{mode:"live"|"degraded"|"off", cached, pending, model, credentials:{model,search}}, paused }`。`credentials` 只回非秘密状态：`missing`（没配）/ `locked`（配了但本机密钥不可用）/ `configured`（可用）/ `disabled`（检索被 `SEARCH_PROVIDER=none` 主动关掉，此时提示"去配置 Key"没有出口，故不提示），抽屉据此显示顶部提示并把悬浮球转灰；该字段只读配置行与最近一次读取的可用状态，不在轮询里解密 |
| POST | `/api/local-credentials` | 扩展后台发送 JSON，带 `X-AI-Watcher-Settings: 1`，来源须为扩展。`action` 为 `status` / `pair` / `save`；保存需配对会话（`X-AI-Watcher-Session`）。详见 §20 | 只返回本机存储可用性、配对状态与两类服务的非秘密配置（基址、模型名、已配置）。此路由没有跨域预检许可，不返回密钥。 |
| POST | `/api/ingest` | §5 | `{ ok, accepted:{exposures,actions}, deduped:{exposures,actions}, new_items, ai_pending }` |
| GET | `/api/profile?days=7` | – | `Snapshot` + `ai:{narrative, suggestions[], model, cached, degraded}` |
| POST | `/api/goal` | `{ goal_text, intent_mode, exclusions?: [], defer_analysis?: bool }` | `GoalProfile`，延后分析时另含 `analysis_pending` |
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

- Key 从本机凭据库按次读取（§20），**任何日志/文件/响应都不能回显 key**。缺失 → `ai.mode="degraded"`，走关键词兜底，绝不 500。产品运行时不从环境变量或 .env 取 Key；环境变量只留给开发与测评脚本显式传参。
- 默认 Base URL `https://api.deepseek.com`（拼接为 `/chat/completions`），默认 `model: "deepseek-chat"`；用户可在设置页换成其他 OpenAI Chat Completions 兼容基址与模型名（§20）。`response_format: {"type":"json_object"}`、`temperature: 0` 保持不变，输出仍按本契约校验。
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

### 10.4 统一抽屉与近期记录

- 「推荐观察 → 概览」显示观察结论、近期行为、近期平台推荐记录、建议和推荐清单。主题分布、熵、重复率、来源集中度、D 值和观察条件在「统计依据」显示。提醒判断使用的原始参数在 `alerts[].thresholds_used` 返回。
- 「内容核验」呈现当前视频的核验结果。符合 §12 提示条件时打开抽屉并切到此页。
- 「用户设置」涵盖目标、API 配置说明与状态、问题反馈和数据管理。保存目标后用摘要和「修改目标」按钮结束编辑。
- 抽屉底部常显 `data_mode`、推荐曝光样本数和证据不足时的原因。「展开细节」保留完整条件。球旁状态条仅在悬停时展示。

`GET /api/profile` 增补可选字段，每组最多三个不同内容，按各内容最近记录时间降序。两组都使用画像的半开时间窗。

```js
recent: {
  activity: [{ content_id, title, url, at, action_type: "open"|"watch", origin }],
  recommendations: [{ content_id, title, url, at, page_context: "home"|"video_related", origin }]
}
```

`recommendations` 取计入 P 的推荐曝光卡片。各条 `origin` 供界面标识演示或参考数据。`recent.recommendations` 是已记录的推荐卡片，顶层 `recommendations` 是本工具给出的候选。近期记录只用于本地展示。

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

> AI 负责断言抽取与逐来源立场判断。三档来源和新结论由代码确定。以下四档字段继续提供给旧客户端，版本化字段见 §12.5。 [事实核验规范](VERIFY-SPEC.md)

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
  search_provider,   // 当前在线运行只会是 "bocha"；历史记录可能保留 "bocha+searxng"
  search_notes: { from_cache, dropped, attempts, escalation: null | { from, asked, added, before_reason?, reason? } } // 旧记录可含 SearXNG 尝试信息
}
```

### 12.3 存储（只增）
`verifications(content_id, claim_text, claim_kind, claim_t, verdict, reason, result JSON, thresholds_used JSON, checked_at, model, search_provider)`，主键 `(content_id, claim_text)`；`verify_feedback(feedback_id, content_id, claim_text, kind, at)`。`/api/reset` 清空；`/api/export` 多 `type:"verification"` / `type:"verify_feedback"` 行（`--replay` 加载器能读回）。

### 12.4 增补（v1.4）：浮层用的定位与只读模式（只增）
- 三个核验接口都可用 `url` 代替 `content_id`（`content_id` 优先）：服务端按入库同一套 `canonicalizeUrl` → `contentIdFor` 求出 `content_id`；两者都没有返回 400。响应带 `content_id`。
- `GET /api/verify?peek=1&(content_id|url)=`：**只读已存结论**，不抽断言、不检索。返回 `{ ok, content_id, enabled, gate, coverage:{ratio,watched_s,duration_s}, transcript:{segments,subtitle_seen}, status:"idle"|"running"|"done", verifications, popup, peek:true }`；`verifications` 为该内容已存的全部结论（按 `t` 排序），`popup` 为其中应主动提示的下标。浮层轮询只用这个模式——默认 GET 会按当前字幕重新抽断言，字幕在增长时每次都会产生新的模型请求。


### 12.5 增补（2026-11-23）三档来源与核验结论

自 `source_policy_version="2026-11-23a"` 起增补以下字段。当前策略 `2026-11-24a` 额外核对统计发布口径、性能测试项目、画面实例身份与统计对象绑定，结构版本沿用 `1`。缺少 `assessment_version` 或为未知版本时可看旧结果，客户端应提示重核。`peek` 只读，并返回 `needs_reverification`。老数据和 `/api/export`、回放继续使用同一结果 JSON。

| 字段 | 含义 |
| --- | --- |
| `assessment_version` | 当前结构版本为 `1` |
| `assessment` / `assessment_label` | `strong_contradict` 错误、`weak_contradict` 倾向错误、`conflicting` 来源矛盾、`weak_support` 倾向正确、`strong_support` 正确、`undetermined` 待补证 |
| `assessment_reason` | `search_unavailable / judge_unavailable / no_sources / only_low_tier / no_relevant`。有判定时为 null。检索故障详情沿用 `detail` |
| `assessment_counts` | `{support:{tier1,tier2},contradict:{tier1,tier2}}`，各格为独立原件票数 |
| `assessment_basis` / `assessment_scope` | 可读的判定依据或失败原因、检索与核验范围说明 |
| `assessment_sources` / `assessment_related` | 新口径的送判列表与三档参考链接。来源增补 `fact_source:{tier,publisher,group,rule,reason,scope,origin?}`。送判材料保留引文、证据类型、`evidence_group`、`fact_vote` 及适用时的 `fact_exclusion` |
| `auto_open_eligible` | 证据层的资格。顶层 `popup` 还排除旧版、越门控和历史判错。扩展执行分类静音、去重和每日限额 |
| `search_notes.source_selection` | 未入选页的 URL、命中依据、原因及代表页，用于本机复审 |
| `search_notes.search_runs` | 按实际执行顺序记录 `{step, query, provider, ok, results, fetched_at}`。包含首查及实际调用的补查或备用检索，`provider` 为该次返回方，`results` 为返回条数，`fetched_at` 可定位对应缓存。旧记录可缺省 |

`verdict`、`reason`、`counts`、`sources`、`related` 和 `text` 仍提供旧四档兼容视图。只使用同批实际送判的材料，且只有满足旧来源档位和原计票门槛的材料能贡献兼容结论。新档位始终使用 `fact_source.tier`，兼容行继续用 `tier` 表示旧档位。两条检索路径按 `assessment` 和 `assessment_reason` 决定补查，避免兼容字段带来的额外请求。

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

## 18. 增补（v1.9）：对象归属、输入窗口、语用语义与候选去向（2026-11-18，只增不改）

口径见 `docs/VERIFY-SPEC.md` §4、§6、§14、§17。旧字段一个都不改：`input_keys` 仍是「本轮新字幕」，`pending_chars` 仍是「下一批多大」；旧数据（无 `policy_version`、无语义字段、无 `verify_progress` 行）照旧可读、可导出、可回放。

### 18.1 版本常量

| 常量 | 旧值 | 新值 | 失效范围 |
| --- | --- | --- | --- |
| `VERIFY.sourcePolicyVersion`（`src/core/constants.js:112`） | `2026-11-16b` | `2026-11-18c`（第三轮审核 C01/C02 同步升级立场规则） | 结论的 `source_policy_version` 与当前值不一致即不算 fresh、也不进入自动提示；**紧邻的上一版 `b` 同样失效**，必须重新核验后才恢复弹窗资格 |
| `VERIFY.inputPolicyVersion`（`constants.js:117`） | 无 | `2026-11-18a` | 进度确认规则版本；旧版本确认的字幕不继承（见 18.6） |
| `STANCE_PROMPT_VERSION`（`ai.js:226`） | `v6` | `v9`（C01/C02：淘汰旧对象/标题/年份规则立场缓存） | 立场缓存键含版本，旧立场结果不再命中 |
| `CLAIM_PROMPT_VERSION`（`ai.js:153`） | `v7` | `v8` | 抽取缓存键含版本；不升级则旧 claims 绕过新的语义与候选校验（F03） |
| `PLAN_PROMPT_VERSION`（`ai.js:157`） | `v4` | `v5` | 规划缓存键含版本，同上 |
| `SELECT_PROMPT_VERSION`（`ai.js:93`） | `v2` | `v3` | 选择缓存键含版本，并并入候选的 `qualifiers`/`expression`/`attitude`/`object_state` |
| `DEFERRED_REASONS`（`src/core/verify-plan.js:13`） | `ambiguous_entity, missing_condition, common_knowledge` | 追加 `pending_budget`、`not_assertion` | 新原因都能进 `deferred[]`：问句/猜测现在在面板上可见（`reason=not_assertion`） |

- 缓存键新增可测的 `version` 参数：`claimCacheKey(sources, version = CLAIM_PROMPT_VERSION)`（`ai.js:754`）、`planCacheKey(sources, version = PLAN_PROMPT_VERSION)`（`ai.js:999`）。默认取当前版本；传旧版本可离线构造「旧缓存」做升级回归（`tests/server/verify-review-fixes.test.js` 的 F03 用例）。
- 窗口预算常量本轮未变，但此前文档写错过（`VERIFY-SPEC.md` §14 已修正）：`WINDOW_LIMITS.newChars = 3300`（新字幕），`VERIFY.maxTranscriptChars = 12000`（字幕总长，编排层用它覆盖 `WINDOW_LIMITS.maxChars`）。

### 18.2 `claim.semantic`（只增，可缺省）

```js
claim.semantic = {
  expression:   "assertion" | "question" | "speculation" | "reported" | null,
  attitude:     "endorsed" | "rejected" | "unknown" | null,
  object_state: "resolved" | "ambiguous" | "missing" | null,
}
```

- 由模型标注、服务端逐字段校验（`ai.js:806`）；非法值置 `null`，缺失字段不填成 `endorsed`。三个都为 `null` 时整个 `semantic` 字段不落库。
- 随结论落库（`src/core/verify.js` 的 `aggregateVerdict`），并参与结论身份与选择缓存键。
- 缺 `semantic` 的旧结论按旧身份读：`claimIdentity` 以 `null` 代入，不会与新版结论互相认领。

### 18.3 轮次 `verify_round` 新增字段（只增）

| 字段 | 形状 | 说明 |
| --- | --- | --- |
| `input_policy_version` | `string` | 本轮进度规则版本 |
| `sent_input_keys` | `string[]` | 实际送模型的分段键（新字幕 + 上下文） |
| `fresh_input_keys` | `string[]` | 本轮真正送出去的新字幕键；`input_keys` 与它同值 |
| `processed_input_keys` | `string[]` | 本轮确认处理的键，恒为 `fresh_input_keys` 的子集。字段**恒存在**：轮次初始化即写 `[]`，失败/降级轮次就是空数组而不是字段缺失（`verifier.js:589`） |
| `pending_total_chars` | `number` | 全部剩余字幕字符数（含本批） |
| `omitted_context_chars` | `number` | 因总长上限被省略的上下文字符数 |
| `truncation_reason` | `"new_over_budget"\|"transcript_budget"\|null` | 两种截断分开披露 |
| `input_retry` | `boolean` | 本轮是否按上一轮 `sent_input_keys` 做强制重核 |
| `extract_dropped` | `object\|null` | 按原因分桶的丢弃计数：`not_in_source`/`too_short`/`not_assertion`/`author_rejected`/`ambiguous_object`/`generic_object`/`pronoun_unresolved`/`not_public_checkable`/`over_candidate_limit`/`over_raw_limit`/`duplicate`/`unknown_kind`/`opinion`/`boilerplate`，以及规划侧的 `ambiguous_conflict`（claim 与未解歧义同跨度被暂缓的条数） |
| `extract_raw_count` | `number\|null` | 模型本轮返回的候选条数；抽取命中缓存时为 `null` |
| `selection.known_skipped` / `selection.pending_budget` / `selection.unselected` | `number[]` | 候选去向，三者互不重叠 |
| `selection.extracted` / `selection.restored` / `selection.sent_to_selector` / `selection.overflow` / `selection.skipped_verified` | `number` | 本轮抽出数、从待办恢复数、实际送选择器数（≤`candidateClaims`）、溢出数、已核过跳过数；`skipped_verified` 恒非负（`verifier.js:230`） |

- `selection` 原有 `degraded / candidate_count / skipped_verified / picked / reasons / cached` 保留。
- `extract_dropped` 与 `extract_raw_count` 只在真正调用模型的那一轮有值（`ai.js` 的 `extractClaims` 返回值新增 `dropped`、`raw_count`；缓存命中分支不返回这两个字段）。`accepted_keys` 则在所有分支都返回（含缓存命中、空输入与降级，`ai.js:430-462`、`535-538`；规划缓存命中同样回传当前准备结果的 `accepted_keys`，`ai.js:516`，F08），`verify()` 把它与 `dropped`、`raw_count` 一并交给编排层（`verifier.js:322-324`），编排层据此确认 `processed_input_keys`（只认真正送出去的新字幕，`verifier.js:700-702`）。
- `GET /api/verify`（非 peek）把 `verify()` 的返回整体展开，因此 `dropped`、`raw_count`、`accepted_keys` 也出现在响应顶层；`accepted_keys` 是内部分段键，客户端不必消费，保留只作诊断。

### 18.4 `GET /api/verify?peek=1` 新增字段（只增）

- `pending_total_chars: number`：全部剩余量。
- `input_truncated: "new_over_budget" | "transcript_budget" | null`：与轮次同名字段同源（`verifier.js:365`）。
- `input_policy_version: string`（`verifier.js:366`）。
- `pending_total_chars` 只统计真正未确认的字幕：重试/强制重核回放的是已确认内容，不计入待处理（`transcript-window.js:33-34`）。
- **`pending_chars` 语义澄清**：它一直是「下一批新字幕多大」（= `batch_new_chars`），不是待处理总量；旧读取方不受影响，界面要显示「还剩多少」时改用 `pending_total_chars`。

### 18.5 结论 `sources[]` 的 `downgraded` 与 `scope`（只增）

- `sources[].downgraded` 取值集合（`claim-context.js` 的 `bindQuote` 返回的 `reason`，2026-11-18 生效）：`quote_subject_mismatch` | `subject_mismatch` | `ambiguous_subject` | `value_mismatch` | `condition_mismatch`（原有 `subject_mismatch` 保持不变）。
  - `ambiguous_subject`：引文里出现别的对象——同族另一款型号，或身份锚点里的另一个对象（`competingMentions`）；多对象整段不因为「里面提到 subject」就采信。
  - `value_mismatch`：被采信的指标不在对象所在的分句里。
  - `condition_mismatch`：条件明确冲突（来源写了另一个年份），不计票。
- `sources[].basis`（可缺省）：`"title"` 表示对象由**这条来源自己的标题**提供（不是待核视频的标题、更不是 `claim.context.title`）、引文提供该指标且引文里没有竞争对象；不带该字段表示对象在来源引文里直接出现（N01）。
- `sources[].subject` 只在 `subject` 逐字出自来源标题/摘要时回传；标题辅助成立的 `basis=title` 情形不回传 `subject`。
- `sources[].scope`（可缺省）：`{ matched: string[], mismatched: string[], unknown: string[] }`。条件是三分而不是两分：出现 = `matched`；来源明确写了另一个年份 = `mismatched`（该立场降级为 `condition_mismatch`、不计票）；没写 = `unknown`（不自动认定一致）。只有年份有可靠的「明确冲突」判据，地区/单位/口径目前只会落 `matched` 或 `unknown`（`claim-context.js:156-172`）。
- `validateStances(raw, sources, options)` 只新增可选 `claimText`（`ai.js:1023-1077`），用于「指标是否落在对象所在分句」的 `value_mismatch` 判定；**没有** `claimTitle`——标题辅助统一用来源自己的 `source.title`（`ai.js:1061`）。`anchors` 仍接受类型化锚点 `[{kind, quote, from, t}]`，旧的字符串数组按「无 kind、按形状推断」兼容（`normaliseAnchors`）。
- 身份判定是严格的（N02）：`sameObjectStrict` = 逐字相同 或唯一允许的 `omittedBrandAlias`（短名是长名后缀 + 前缀纯中文品牌名 + 短名含字母/数字）。`AX2`、`青岚X2青春版`、`X2 Pro`、`X20` 都是不同对象；同名不同产品按同一对象处理，是已知限制（`claim-context.js:114-127`）。
- 年份识别分两层（N03）：来源文本必须有「年」或区间分隔才认年份（`claim-context.js:154`），锚点可以是裸四位年份（`:161-170`），因此 `2000mAh`/`1999元`/`X2000` 只会落 `unknown`。
- 编排层 `verifier.anchorsOf`（`verifier.js:68-87`）现在把 legacy 的 `claim.context.qualifiers` 一并纳入比对：四位年份 → `year` 锚点，其余 → `condition` 锚点；只保留硬锚点会让「来源写了另一个年份」完全看不见（F05）。

### 18.6 存储：`verify_progress` 表（只增）

```sql
CREATE TABLE IF NOT EXISTS verify_progress (
  content_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER
);
```

- 启动时兼容建表，无迁移。`payload = { processed_keys: string[], pending: [{key,quote,reason,at,policy_version,claim,claim_state}], policy_version: string|null }`。待办条目里的 `claim` 是候选快照：`text/kind/query/t/source/context{entity,qualifiers,title}`，可选 `semantic` 与 `plan`（`verifier.js:103-112`，只存恢复与检索必需的有界字段，不存整段字幕）。
- **快照容量与三态**（N07，`store.js:761-791`）：单条快照上限 `PENDING_CLAIM_MAX_CHARS = 4000`（实测合法 agent 候选约 1KB）。装不下先退到最小集 `text/kind/query/t/context` 并记 `claim_state:"minimal"`；仍装不下记 `claim_state:"unsaved"`，条目保留但**不无声丢字段**。`claim_state` 缺省视为 `"full"`；`verifier` 只恢复带 `claim` 的条目（`claim_state:"unsaved"` 的条目可诊断、不可自动补核）。
- 接口（`src/server/store.js:397-426`）：`putVerifyProgress(contentId, patch)`（合并 + 截断，返回整条记录）、`getVerifyProgress(contentId)`（坏 JSON 按「无记录」返回 `null`，不抛异常）、`clearVerifyProgress()`。合并逻辑是同文件末尾的纯函数 `mergeProcessedKeys` / `mergePending`（`store.js:737-755`）。
- **`pending_replace` 语义**（`store.js:406`）：`putVerifyProgress(contentId, { pending, pending_replace: true })` 表示「这份清单就是全部待办」，整份替换而不是并集追加；缺省仍是并集。编排层的 `syncPending`（`verifier.js:172-181`）在单候选、选择器降级、正常选择三条路径都以 `pending_replace: true` 写入；但**进入选择结果不算完成**——真正释放发生在核出结论之后（`releasePending`，见 18.9）。无待办且库中无记录时不写空行。
- **版本切换不继承旧确认**（F10，`store.js:402-404`）：`patch.policy_version` 与库中 `policy_version` 不同时，`processed_keys` 从空集合开始并与本次新键合并，旧版本的确认键不会被打上新版本标签；同版本内仍取并集。待办按条目自己的 `policy_version` 逐条判断（`store.js:772`），读侧只认当前版本（`verifier.pendingFor`，`verifier.js:113-120`）。
- `at`/`updated_at` 只用调用方传入值（缺省 0），存储层不读时钟。
- 上限：`processed_keys` ≤ **4000**（并集保序，超限保留末尾）、`pending` ≤ **20**（同 `key` 覆盖内容、保留首次位置）。4000 是硬要求不是估值：每条内容最多保留 2000 段字幕（`store.js:285`），确认集合必须大于字幕存量，否则长期使用会确定性遗忘已确认字幕（F09，`store.js:8-11`）。`pending` 的 7 天追溯期由编排层执行（`verifier.js:92`），不在存储层。
- `/api/export` 新增行 `{type:"verify_progress", content_id, processed_keys, pending, policy_version, updated_at}`（`store.js:496`）；`/api/reset` 一并清空；`--replay` 分出 `verifyProgress` 桶并回灌（`src/server/main.js:297` 建桶、`323` 入桶、`335` 回灌）。
- **兼容规则**：旧版本确认的进度不继承。`verifier.processedKeysFor` 只接受 `policy_version === VERIFY.inputPolicyVersion` 的进度记录，以及 `input_policy_version` 相同的轮次（`verifier.js:123-132`）；旧轮次数据保留可查，但那份字幕会重新变成待处理。这是「进度待重核」的实现方式，**没有**单独的「待重核」状态字段。
- **去重等价键**（F07，`ai.js:681-690`、`710`）：`prepareClaimSources` 去掉 1 秒内同文本重复帧时记录「原始键 → 代表帧键」映射；代表帧被接受时，重复帧的原始键也计入 `accepted_keys`（等价处理），不会永久留在待处理集合里。被去重的新帧会把 `is_new` 让给代表帧。

### 18.7 兼容与实现说明

- `input_keys` 保留旧语义（本轮新字幕），历史轮次照旧可读；新增的 `sent_input_keys` 才是「模型实际看到的清单」。
- `not_assertion` 已是 `deferred` 原因（`DEFERRED_REASONS`，`verify-plan.js:13`），因此问句/猜测同时出现在 `deferred[]`（`missing` 写明「原句是提问，不是作者主张」/「原句是猜测或假设」）与 `extract_dropped.not_assertion` 计数里；`deferred` 仍按每条内容 ≤10 条、单轮 ≤3 条截断（`verify-plan.js:92` 的过滤只保留枚举内原因）。
- 进度确认现在走两层交集：`accepted_keys` 与 `fresh_input_keys` 的交集（`verifier.js:700-702`），AI 层没有再裁掉新字幕时两者相同；`accepted_keys` 缺失（例如注入了自定义 AI 实现）才退回 `fresh_input_keys`。回归见 `tests/server/verify-round-fields.test.js`、`tests/server/verify-progress.test.js` 与 `tests/server/verify-review-fixes.test.js`。
- 本轮没有新增环境变量、没有新增外部出口，模型输入白名单未扩大。
- **待校准**（参数本身，不是缺口）：`pending` 上限 20、7 天追溯期、3300/12000 预算切分、`claimIdentity` 的成分选择，都没有真实使用数据支撑；改动它们要同步本节与 `VERIFY-SPEC.md` §17。
### 18.8 审核后修复的契约可见变化（F01–F10、N01–N07，2026-11-18 生效）

| 编号 | 契约可见变化 | 代码位置 |
| --- | --- | --- |
| F01 | `bindQuote` 改用完整分句范围；新增竞争对象 `competingMentions`；降级原因新增 `ambiguous_subject`、`value_mismatch`；标题辅助归属返回 `basis:"title"`（N01：标题只用来源自己的标题） | `claim-context.js:129-140`、`186-206`、`208-236` |
| F02 | 规划把「同一依据跨度有未解歧义」的 claim 暂缓，计数进 `extract_dropped.ambiguous_conflict`；泛指实体（这款设备/它）即使自称 resolved 也丢弃，`generic_object` 计数并进 `deferred(ambiguous_entity)` | `ai.js:147`、`832-836`、`961-963` |
| F03 | `CLAIM_PROMPT_VERSION v8`、`PLAN_PROMPT_VERSION v5`、`STANCE_PROMPT_VERSION v8`；`claimCacheKey` / `planCacheKey` 增加可测 `version` 参数 | `ai.js:153`、`157`、`226`、`754`、`999` |
| F04 | `popup` 只为 `source_policy_version === VERIFY.sourcePolicyVersion` 的结论挑选；下标在完整数组上计算（不合格项置 `null`），与返回数组一一对应 | `verifier.js:52-53`、`327`、`356` |
| F05 | `scope` 改三分 `matched/mismatched/unknown`；年份明确冲突 → `condition_mismatch` 且不计票；`anchorsOf` 纳入 legacy `context.qualifiers`（年份→`year`，其余→`condition`） | `claim-context.js:156-172`；`ai.js:1054-1057`；`verifier.js:68-87` |
| F06 | 待办保存候选快照与 `policy_version`；`narrowClaim` 把待办并回候选集；只有核出结论或按常识明确处置后才释放 | `verifier.js:103-113`、`164-172`、`217-223`、`265`、`708` |
| F07 | 去重帧的原始键按「等价处理」计入 `accepted_keys`；`pending_total_chars` 只统计真正未确认的字幕 | `ai.js:681-690`、`710`；`transcript-window.js:33-34` |
| F08 | 规划缓存命中分支回传当前准备结果的 `accepted_keys` | `ai.js:516` |
| F09 | `processed_keys` 上限 1500 → **4000**（必须大于每内容 2000 段字幕上限） | `store.js:8-11` |
| F10 | `policy_version` 变化时不把旧版本确认键并入新版本；待办按条目自己的 `policy_version` 判断 | `store.js:402-404`、`772` |
| N01 | 取消 `claimTitle` / 待核视频标题路径：标题辅助归属只用**这条来源自己的标题**；先验对象身份（identity 锚点）再验参数归属；`basis:"title"` 的成立条件 = 来源标题含对象 + 引文含该指标 + 引文无竞争对象 | `ai.js:1048-1065`；`claim-context.js:208-236` |
| N02 | 删除「宽松包含」同指，改 `sameObjectStrict` = 逐字相同 或 `omittedBrandAlias`（短名是长名后缀 + 前缀纯中文品牌名 + 短名含字母/数字）；`AX2`/`青岚X2青春版`/`X2 Pro`/`X20` 均判为不同对象；同名不同产品按同一对象处理（已知限制） | `claim-context.js:114-127` |
| N03 | 年份两层识别：来源文本必须带「年」或区间分隔，锚点可为裸四位年份；`2000mAh`/`1999元`/`X2000` 记 `unknown` | `claim-context.js:154-183` |
| N04 | `TRANSIENT`（`search_unavailable`/`judge_unavailable`）结论不释放待办，也不计入「已核过」集合 | `verifier.js:164-172`、`207-211`、`624` |
| N05 | 送选择器上限 `candidateClaims`(8)；合并溢出进 `selection.overflow` + `deferred(pending_budget, missing="本轮候选上限已满，未送选择器")` 并留在待办；`selection` 新增 `extracted/restored/sent_to_selector/overflow/skipped_verified` 计数 | `verifier.js:228-230`、`263-265` |
| N06 | `sourcePolicyVersion` `2026-11-18a` → **`2026-11-18b`**：上一版（a）结论不再 fresh、不参与自动提示，重新核验后才恢复资格 | `constants.js:112` |
| N07 | 待办快照上限 800 → **4000**；新增 `claim_state`，取值 `full` / `minimal` / `unsaved`，装不下先退最小集（`minimal`）、再标 `unsaved` 但保留条目 | `store.js:761-791` |

### 18.9 待办恢复与释放（F06）

- 登记：`syncPending(contentId, { handled, pending })`（`verifier.js:172-181`）以 `pending_replace: true` 写入，每条待办 `{key, quote, reason:"pending_budget", at, policy_version, claim:<快照>}`。
- 恢复：`narrowClaim`（`verifier.js:203-282`）把待办里的候选快照并进本轮候选集（`verifier.js:217-223`），因此新字幕轮次也能补核——上一轮的候选确认后变成旧上下文、`validateClaims` 不会再抽到它，但仍能从待办恢复。只恢复带 `claim` 的条目，`claim_state:"unsaved"` 的待办跳过。
- 释放：只有真的核出结论（`releasePending(contentId, round.results)`，`verifier.js:164-172`、`708`）或按常识明确处置（`common_knowledge`）才移除；「进入选择结果」「选择器降级」「模型失败」都不释放，下一轮还能补。`search_unavailable` / `judge_unavailable` 这类临时故障（`TRANSIENT`，`verifier.js:624`）**同样不释放**（N04），并且不计入「已核过」集合（`verifier.js:207-211`），否则一次检索失败会把断言永久排除。
- 溢出：合并（含待办恢复）后超过 `VERIFY.candidateClaims`(8) 的尾部，进入 `selection.overflow`、`deferred(reason=pending_budget, missing="本轮候选上限已满，未送选择器")`，并继续留在待办（`verifier.js:228-230`、`263-265`，N05）。
- 键：统一 `claimKey(claim)` = sha1(文本 + 对象 + 限定 + 语用语义)（`verifier.js:94-102`），登记与恢复用同一套键；此前一处按缺 entity 的键计算、一处按真实 entity 计算，非空对象候选的优先级匹配会失效。

### 18.10 自动提示资格（F04）

- `openable(value)` 现在要求：非 `gate_override`、非 `user_disputed`，且 `source_policy_version === VERIFY.sourcePolicyVersion`（`verifier.js:52`）。
- `popupIndexOf` 先把不合格项置 `null`，再在等长数组上调用 `pickPopup`（核心实现跳过 `null` 并返回原下标），所以 `popup` 与最终 `claims[]` / `verifications[]` 一一对应（`verifier.js:53`、`327`、`356`）。
- 旧版本与缺版本的结论仍可查看、仍出现在 `verifications[]`，但不会被自动展开；重核产出新版本结论后才恢复资格。每日三次与同视频去重规则不变。
- 版本值本身也参与资格（N06）：`VERIFY.sourcePolicyVersion` 由 `2026-11-18a` 升到 `2026-11-18b` 后，上一轮（a）落库的结论全部退出自动提示资格——「紧邻的上一版」也必须失效，不是只拦更早的版本。




### 18.11 第三轮审核修复（C01–C03）

- 第三轮审核时 `STANCE_PROMPT_VERSION=v9`、`sourcePolicyVersion=2026-11-18c`；两层同时失效，旧 v8 立场缓存不能被重新标成 c 结论。旧 b 结论可查看，重新核验前不复用、不自动提示。输入进度版本仍为 a，缺少该输入版本的旧轮次确认记录不继承。
- 中文版本边界：对象名后紧跟可选分隔符及 1–4 个汉字加「版」（如青春版、标准版、增强版）按另一版本处理。引文、来源标题和竞争对象均使用此边界；模型省略版本后缀也不能采信。普通谓语（容量、配备、内置、支持）不触发此规则。它仍是文字护栏，不解决同名产品消歧或任意自然语言别名。
- 选择器异常、降级或未提供时，按候选顺序核前 3 条，其余第 4–8 条和合并溢出全部进入待办，并输出 `deferred(reason=pending_budget)`。`selection.picked/pending_budget` 记录候选序号，`overflow` 另记合并溢出数量；待办仍受 20 条/7 天限制，暂时检索失败不释放。
- 回归：`tests/server/verify-final-fixes.test.js` 覆盖旧持久缓存升级、中文版本全链路聚合、选择器非法输出/抛错/缺失与后续恢复。

### 18.12 数量修饰对象与字幕补采（2026-11-18，首轮修复）

- 首轮版本：`STANCE_PROMPT_VERSION=v10`、`VERIFY.sourcePolicyVersion=2026-11-18d`；旧 v9 立场缓存与旧 c 结论不再复用。`VERIFY.inputPolicyVersion` 保持 a，已确认的字幕输入无需全部重送。
- 对象身份允许剥离句首数量 + 明确量词 + 纯中文名词的数量前缀（如「42余万条设备记录」→「设备记录」），只用于对象匹配；原文、引文、数量比较和模型立场保留。型号、尺寸、年份、版本及地域不能用此规则省略。
- 聚合后的 `sources[]` 透传既有可选诊断字段 `subject/downgraded/basis/scope`，供存储、导出和排查使用；没有这些字段的历史结果仍兼容。
- `capture.capture_version=2026-11-18.1`：每秒采样外，DOM 子节点和文本更新时立即读取当前字幕；补采遵守可见、暂停采集与路由限制，不改变观看时长、上报节拍或 transcript 字段。

### 18.13 案件名漏字、旧结论重核与字幕去重统计（2026-11-18，追加反馈）

- 当前 `STANCE_PROMPT_VERSION=v11`、`VERIFY.sourcePolicyVersion=2026-11-18e`、`CLAIM_PROMPT_VERSION=v9`、`PLAN_PROMPT_VERSION=v6`；输入进度版本仍为 a。
- 仅对中文 2–4 字人名 +「案」，允许来源 subject 省略「案」或比字幕多/少一个相邻叠字；引文必须含断言中的同一金额（数字 ≥3 位且带元/块），且该来源标题/摘要至少有两项与断言共有的事件词。年份明确冲突仍拒绝，不做任意编辑距离或拼音纠错；不改写原始断言、对象、来源或引文。成立时 `sources[].basis="corroborated_case_name"`，UI 展示识别依据和来源人名。这是有界启发式，未验证真实误匹配率。
- `peek.verifications[].needs_reverification` 标记旧策略结论；面板显示「旧结果 · 待重新核验」。下次获准轮次直接恢复旧结论为候选，优先核前三条，剩余候选进入待办，避免新字幕进度已确认或选择器落选使旧结论一直残留。轮次 `selection.revalidation` 记录恢复数量；自动轮次的门槛、冷却和每日限额保持原有规则。
- `transcript.chars/segments` 保留原始接收总量，新增 `deduplicated_chars/deduplicated_segments/duplicate_chars`；按同文且起点距代表段 ≤3 媒体秒合并，隔有其它字幕仍可合并，不同时间的重复台词保留。AI 准备层使用同一规则，合并帧的原始键一并确认；不删除或迁移数据库原始字幕。窗口/待处理字数仍按原始段计算，不能与去重字数相减推算进度。
- `captureSummary` 接受已有版本 `2026-11-16.1` 与 `2026-11-18.1`，不再把新版采集标识写成 null。

## 19. 多视角首版（2026-11-19，兼容增补）

当前策略为 `perspectives-2026-11-19.3-auto`，自动和界面规则见 `PERSPECTIVES-AUTO-DESIGN.md`。事件识别/资料字段沿用下述事件版，不再要求用户按钮或展开专业区才运行。

默认装配服务并支持手动分析。`GET /api/perspectives` 返回布尔字段 `auto_enabled`。`POST /api/perspectives/settings` 接受布尔字段 `auto_enabled`，将选择保存在当前本地数据库。已有选择优先，否则以 `PERSPECTIVES_ENABLED=1` 判定初始自动状态。关闭自动后，自动入口返回当前结果与 `auto_enabled:false`，在途任务可完成。`PERSPECTIVES_ENABLED=0` 时不装配，路由返回 `{ok:true,enabled:false}`。实现说明见 `src/features/perspectives/README.md`。

- `POST /api/perspectives {content_id|url, scope?:"core"|"experts", run_id?, role_ids?, event_id?, claim_id?, with_expert?, force?, consumer_id?}`：显式启动，立即返回本轮快照。默认 core；with_expert=true 时核心完成后衔接一位专家，专家失败保留核心。experts 必须给匹配且有效、已有对应事件资料的核心 run_id，只扩展专业卡，不重新搜索；新字幕不妨碍对这份仍有效事件资料的评价。角色最多一类且必须来自固定注册表。event_id 选择事件，claim_id 仅作附加观点选择。未采集内容 404，角色/范围非法 400，核心资料不适用或过期 409，全局任务忙 429。采集暂停时不新建任务。
- `POST /api/perspectives/auto {content_id|url,foreground,watched_s,role_id?,consumer_id?}`：独立自动门控。使用本次前端观看秒数与入库区间并集的较小值；默认12秒+60字，或20秒且明确标题的尝试门槛。后续100新字+60秒冷却；上下文不足新线索20秒可重试，故障至少退避120秒；每内容24小时最多6次，故障占次数。返回 automatic（state/scheduled/remaining/next_at/watched_s/chars）。预算和输入指纹在现有 config.perspectives_auto 中保存，最多最近200内容，reset一并清除。重复文字/重看不计新线索。
- `GET /api/perspectives?content_id=...`（也支持 url）：严格只读；无轮次返回 idle，不抽观点、不检索。运行轮次给 stage/result_version；重启后孤立 running 显示 interrupted。附固定角色列表和 stale；旧结果有片段范围，不冒充新材料分析。
- `POST /api/perspectives/cancel {content_id|url,run_id?,consumer_id?}`：幂等释放本消费者，最后消费者离开才取消共享任务；不取消核验在途请求。未指定 consumer_id 的直接调用视为 manual。
- `POST /api/perspectives/feedback {content_id|url,run_id,kind,role_id?}`：校验轮次归属和角色，kind 为 wrong_quote / already_explained / irrelevant / unsupported / less_role；不自动修改全局判断门槛。

只读快照增补 fallback（视频标题、最新片段、进度、固定阅读问题、视频材料说明）、recommended_role、必要时 previous_result（仅作旧资料保留），角色列表带 version/questions；GET 返回 paused。轮次增补 trigger、core_elapsed_ms 和有界 expert_cache。expert_cards 一次最多一张，切回已生成角色复用同轮次同版本缓存；前端只展示所选一位。没有事件时的框架问题不叫专家评价，不添加未知事实。

结果字段包括 run_id、content_id、input_hash、policy_version、status、stage、core_status、expert_status、eligibility、assessment、summary、claim/claims、angles、evidence、expert_cards、related_picks、observed、checked_at、reason_codes、thresholds_used、role_ids、model、requests、result_version、created_at/updated_at；模型请求的逻辑次数为 requests.model_calls，实际发起次数为 requests.model。

事件版策略 `perspectives-2026-11-19.2-event` 增补 `event/events`（主体、原文定位、查询、限定、input_basis）、`context`（kind/status/text/evidence/at）、`coverage`（covered/missing/search_complete）、`open_questions`、`requested_event_id` 和可选 `claim_assessment`。`assessment=event_context` 表示已有对应事件的补充资料；不是完整性或真假判断。context.kind=background/timeline/stakeholders/response/impact；status=reported/party_statement/disputed/general_context，text 为来源逐字引文；at 仅取引文中的明确发生日期。标题/简介只定位主题，metadata_only 会向用户披露；通用背景不算已覆盖事件维度。专业卡增补 evaluation（text/basis_fact_indices/value_premises/assumptions），有效评价必须绑定本卡事实并通过整卡复核。原 limited_scope 只在 claim_assessment 表示对具体原句的附加提示，不与 verify 档位混用。只有背景或检索失败时降级，有可用事件资料则可部分完成。事件版完整口径见 `docs/PERSPECTIVES-EVENT-DESIGN.md`。

新增 `perspective_runs(run_id,content_id,updated_at,record)` 与 `perspective_feedback(id,content_id,run_id,at,record)`，主库同连接。轮次每视频最多 12、全局最多 1000，反馈最多 1000；reset 清空，export/replay 支持 perspective_run / perspective_feedback 行。证据快照随轮次保存，底层检索缓存复用而非另开数据库。

启用时模型网络共享并发为 2，多视角最多占 1；关闭时原 AI 调度不变。核心 20 秒、专业 25 秒期限含等待；检索最多三个实际请求（含备用）。search 增补可选 maxCacheAgeMs / isolationKey，原调用默认规则保持；读取缓存真实 fetched_at，不把旧来源改标为本轮新检索。

本次模块及直接请求分派测试不代表真实 HTTP/浏览器验收。当前环境端口权限阻断了完整测试，真实模型的准确性与延迟仍待评测。

## 20. 增补（2026-11-25）：凭据库、配对会话与自选模型端点

**凭据库。** 每个服务数据目录内单设 `credentials.sqlite`（WAL），与浏览数据、导出与回放库隔离。三张表：`credentials(user_id, service, base_url, model, key_cipher, key_nonce, key_tag, encryption_version, version, updated_at)`、`migration(name, version, applied_at)`、`sessions(user_id, token_hash, extension_id, created_at, expires_at, revoked_at)`。`service` 取 `model` 或 `search`；`search` 地址固定为博查，只存 Key。

**加密。** Key 以 AES-256-GCM 存储，每次写入独立 12 字节 nonce，认证数据为 `{user_id, service, base_url, encryption_version}`——换地址的密文在新地址下解不开。32 字节数据密钥只交当前 OS 用户保护：Windows DPAPI、macOS Keychain（命令走标准输入，不进 argv）、Linux Secret Service。保护机制不可用时返回可恢复错误，**禁止落盘明文**；库、WAL 与导出里都不出现 Key。

**迁移。** 旧版 Windows 注册表凭据只在首次迁移时读一次，事务写入并解密核对后才记 `migration(legacy-credentials, 1)`；失败不写记录、可重试；已有新值优先。

**配对与会话。** 服务启动后首次读取设置页状态时，在服务终端打印一次性配对码（`[凭据] 配对码：XXXX-XXXX`，10 分钟有效）。扩展设置页用 `action:"pair"` 提交配对码换取会话凭证：32 字节随机值，库里只存 sha256 摘要，绑定用户与扩展身份（取自请求 Origin），可过期、可撤销。用户标识本身不能授权读写凭据。

**接口。**

| action | 请求 | 响应 |
| --- | --- | --- |
| `status` | – （不需要会话）。会话库暂时查不了 → 503 `credentials_unavailable`（页面提示重试，**不能**报成未配对，否则会把用户引去终端重新配对而会话其实有效） | `{ available, paired, session:{expires_at}|null, pairing:{required, expires_at}|null, providers:{model:{configured, saved, locked, version, base_url, model, available, editable, deletable}, search:{…同构但不含 base_url/model}} }`。`editable` 需要钥匙串可写；`deletable` 只需要有效会话与可写的库，因此钥匙串不可用时仍能删除旧配置 |
| `pair` | `{ code }` | 200 `{ token, expires_at, …status }`；码错或过期 → 401 `invalid_pairing_code` |
| `clear` | `{ provider:"model"|"search" }`（需 `X-AI-Watcher-Session`） | 200 与 `status` 同构（该服务变 `configured:false`）；`provider` 非法 → 400 `invalid_provider`；无会话 → 401 `session_invalid`；库不可用 → 503 `credentials_unavailable`。只删除该服务的 Key 与基址/模型名，不动另一项服务、不轮换数据密钥；不需要解密，因此 `locked` 时也能删（坏状态的出口） |
| `unpair` | 需 `X-AI-Watcher-Session` | 200 与 `status` 同构（`paired:false` + 新的 `pairing`）；**确认会话无效** → 401 `session_invalid`（页面据此清本地凭证）；会话库暂时查不了 → 503 `credentials_unavailable`（页面保留本地凭证供重试，不撤销）。只作废这次会话，**不删除已保存的 Key** |
| `test` | 需 `X-AI-Watcher-Session`（无请求体） | 200 `{ ok:true, model, endpoint, latency_ms }` 或 `{ ok:false, reason, model, endpoint, latency_ms?, status? }`；`reason` ∈ `not_configured|credentials_locked|credentials_unavailable|auth_failed|endpoint_not_found|request_rejected|upstream_error|timeout|network|unexpected_output`（配置存在但解不开时报中间两个，不报成「还没配置」）。服务端对整次自检设总期限：**从进入自检算起**（读取凭据 + 排队 + 发送）共 20 秒，短于扩展侧 32 秒等待；超时收敛为 `timeout` 并真的打断在途请求与排队任务。5 秒内重复请求 → 429 `too_many_tests`；无会话 → 401 `session_invalid`。测的是**已保存**的配置：用一次极短请求要求模型严格返回 `{"ok":"OK"}`，诊断结果用 200 + `ok:false` 表达，不当作接口错误 |
| `save` | `{ provider:"model", key?, base_url, model }` 或 `{ provider:"search", key }`（需 `X-AI-Watcher-Session`） | 200 status；无会话 → 401 `session_invalid`；参数非法 → 400 `invalid_key|invalid_model|invalid_url|insecure_scheme|embedded_credentials|query_not_allowed|fragment_not_allowed|invalid_provider|invalid_config`；换地址但未给新 Key → 400 `key_required_for_new_endpoint`；旧密文解不开、需重新录入 → 409 `credentials_locked`；凭据库/钥匙串暂不可用（可重试）→ 503 `credentials_unavailable` |

`locked` 表示「库里这一行还在，但本机解不开」：数据密钥被删除（换机器、重装、清钥匙串）或认证数据不符时如实回报，界面据此提示重新录入 Key。探测只回状态，不回传明文。

恢复语义：数据密钥确实丢失（读钥匙串**成功但为空**）时，重新录入 Key 会生成新的数据密钥并只重写这一行，其它服务行继续如实报 `locked`，直到各自重新录入；读钥匙串**报错**（临时故障）不生成新密钥，仍回 `credentials_unavailable`。数据密钥丢失时「沿用已保存的 Key」的保存不再成功，而是报 `credentials_locked`，避免空转成功。

**端点策略。** 只接受绝对 http(s)；远程必须 HTTPS，回环地址（`127.0.0.1`、`::1`、`localhost`、`*.localhost`）可显式用 HTTP；拒绝 URL 中的用户名、密码、查询串与片段；保留用户填写的路径前缀（含 `/v1`），后端统一拼接一次 `/chat/completions`；Bearer 认证；**不跟随重定向**，避免把 Key 带去别处。更换服务地址必须在同一次保存里录入该目的地的 Key。

**生效与归属。** 服务和检索都在**每次实际发请求前**按用户与服务读库并按需解密，不缓存 Key；更新时地址、模型、Key、版本在同一事务提交，失败保留旧配置；已发出的请求用原配置完成，之后的重试按最新版本重建请求。模型相关缓存键并入规范化端点与模型名（`chat-completions|<base_url>|<model>`）及各自规则版本，缓存标识不含明文 Key；缺少端点身份的旧缓存只在默认真实端点与默认模型下复用。兼容服务只提供标准 token 用量时如实记录；没有对应定价时费用按未知处理。

