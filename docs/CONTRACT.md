# 接口与数据契约

当前契约整理自已发布接口和 `215c7fe` 的源码。规则定义见[文档索引](README.md)。历史契约、旧字段引入记录和完整迁移依据见[历史索引](archive/README.md)。时间点使用 Unix 毫秒，视频内播放位置使用媒体秒，个别字段以字段名或说明为准。

## HTTP 约定

主服务绑定本机回环地址。普通 API 返回 JSON，错误采用 `{ok:false,error:{code,message}}`。导出响应为文本 JSONL。主路由处理普通 OPTIONS，凭据路由独立检查扩展来源并限制请求头。正式入口见[主路由](../src/server/app.js)、[服务组装](../src/server/main.js)及[浏览分析路由](../src/server/stream-analysis/index.js)。

## 记录与采集


```js
ContentItem = {
  content_id,            // 主键，按平台和规范化内容键计算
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


内容脚本上报当前页面观测，不做归类、不生成 id：

```js
POST /api/ingest
{
  session_id,                 // 扩展生成的 UUID，一次页面会话一个
  page_context: "home" | "video_related" | "search",
  visit_seq?, url, observed_at, // observed_at 单位为毫秒
  cards: [{ title, url, author, author_id?, duration_s?, view_count?, danmaku_count?, rank }],
  actions: [{ action_type, url?, title?, at, watch_seconds? }],
  page: {        // 仅视频页/需要时
    title?, url, author?, author_id?, desc?, comments?: string[],
    duration_s?, view_count?, danmaku_count?, published_at?
  } | null
}
```
服务端负责：`content_id = sha1(platform + canonical_key)`、曝光去重（`exposure_id = sha1(session_id|content_id|page_context|visit_seq)`，同一页面会话内同一内容只计一次曝光；新会话/新加载再增加 → 这样重复曝光率才有意义）。

### 字幕与观看区间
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

### 字幕存储
`transcript_segments(content_id, t_ms, t_end_ms, text, observed_at, origin)`，主键 `(content_id, t_ms)`；`watch_coverage(content_id, intervals JSON, duration_s, subtitle_seen, updated_at)`。`/api/reset` 一并清空；`/api/export` 多两种行 `type:"transcript"` / `type:"coverage"`（`--replay` 加载器能读回）。

### 按访问统计观看时长
`watch_visits(session_id, content_id, watched_s, duration_s, first_at, last_at, origin)`，主键 `(session_id, content_id)`。服务端在处理带 `transcript` 的 ingest 时，用这次上报的 `watched`（扩展上报的是本次访问的累计区间）合并后求播放秒数，按主键取最大值写入。`/api/reset` 清空；`/api/export` 多 `type:"visit"` 行（`--replay` 加载器能读回）。`buildSnapshot` 新增可选输入 `visits` 与输出块 `dwell`（口径见 [推荐观察](RECOMMENDATION-SPEC.md)；没有访问记录时为 `null`）：
```js
dwell: null | {
  available: bool, reason?: string,                       // 窗口内视频数不足 DWELL.minVideos 时 available=false 并写明差多少
  window: DwellStats, recent: DwellStats & { start, end },   // recent = 最近一段连续浏览
  thresholds_used: { shortSeconds, gapMinutes, minVideos }
}
DwellStats = { videos, short_count, median_watched_s, median_completion /* 时长都未知时为 null */ }
```

## 画像、目标与数据管理

| 方法和路径 | 输入与响应 |
| --- | --- |
| GET `/api/status` | 服务、统计窗口、数据来源、采集暂停、标注进度及模型/检索健康状态。凭据只返回 `missing`、`locked`、`configured` 或 `disabled` 等状态 |
| GET `/api/profile` | `days` 限 1–30。扩展显式请求 7 天。当前直接省略参数时夹到 1 天。返回 Snapshot、建议叙述及推荐候选 |
| POST `/api/goal` | `goal_text`、`intent_mode`，可附 `exclusions`、`defer_analysis`。返回 GoalProfile。异步模式通过 `analysis_pending` 表示后台处理 |
| POST `/api/feedback` | `content_id`、`correction`、可选 `topics`，用于主题更正。人工更正标为 `manual` |
| POST `/api/pause` | 传布尔 `paused`，返回采集开关状态。浏览分析遵守全局暂停 |
| GET `/api/export` | 主库 JSONL，每行用 `type` 区分。含记录、目标、核验和诊断等支持的类型 |
| POST `/api/reset` | 要求 `confirm:true`。清除主库记录与浏览分析数据，返回 `cleared` |
| POST `/api/issues`、GET `/api/diagnostics` | 提交问题记录、读取本机诊断汇总 |

算法与样本门槛见[推荐观察](RECOMMENDATION-SPEC.md)。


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

### 近期记录

每组最多三个不同内容，按各内容最近记录时间降序。两组使用[推荐观察](RECOMMENDATION-SPEC.md)的窗口。

```js
recent: {
  activity: [{ content_id, title, url, at, action_type: "open"|"watch", origin }],
  recommendations: [{ content_id, title, url, at, page_context: "home"|"video_related", origin }]
}
```

`recommendations` 取计入 P 的推荐曝光卡片。各条 `origin` 供界面标识演示或参考数据。`recent.recommendations` 是已记录的推荐卡片，顶层 `recommendations` 是本工具给出的候选。近期记录只用于本地展示。

顶层 `recommendations` 是本工具推荐的候选，含 `content_id/title/url/source_name/page_context/score/basis/why`。其中 `basis` 字段为 `goal_match/fills_gap/source_diversity/novelty`，模型无可用理由时 `why` 为 null。

## 事实核验

| 方法和路径 | 输入与响应 |
| --- | --- |
| GET `/api/verify` | `content_id` 或 `url` 定位。默认 GET 可能抽取断言；`peek=1` 只读已有结果和进度，返回 `gate/coverage/transcript/status/verifications/popup` 及诊断 |
| POST `/api/verify` | 可传 `force` 重核。手动请求可传 `override_gate`，自动请求遵守门槛。返回任务状态，在途同内容复用 |
| POST `/api/verify/feedback` | `claim_text` 和 `kind`（`wrong` 或 `mute`）；内容或断言不存在返回 404 |
| POST `/api/verify/source-link` | 检查来源链接的可访问状态。访问状态与事实结论分开 |

### 新旧结果字段

新客户端优先读 `assessment`。规则见[现行判定](VERIFY-SPEC.md#结论与提醒)。当前 `source_policy_version` 由[核验常量](../src/core/constants.js)标识，不符合当前策略的记录可读取，`peek` 披露待重核状态。聚合资格和扩展端实际展开是两层检查。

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
| `search_notes.search_runs` | 按实际执行顺序记录 `{step, query, provider, ok, results, fetched_at}`。包含首查及实际调用的补查；历史记录可包含旧备用检索，`provider` 为该次返回方，`results` 为返回条数，`fetched_at` 可定位对应缓存。旧记录可缺省 |

`verdict`、`reason`、`counts`、`sources`、`related` 和 `text` 仍提供旧四档兼容视图。只使用同批实际送判的材料，且只有满足旧来源档位和原计票门槛的材料能贡献兼容结论。新档位始终使用 `fact_source.tier`，兼容行继续用 `tier` 表示旧档位。两条检索路径按 `assessment` 和 `assessment_reason` 决定补查，避免兼容字段带来的额外请求。

### 断言语义字段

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

### 核验轮次与进度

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

### 核验进度存储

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

结论、反馈使用 `verifications`、`verify_feedback` 表，导出类型为 `verification`、`verify_feedback`。来源卡可含 `subject`、`scope`、`gap`、`downgraded` 及逐字引文。正文引文可带段落定位，旧行缺省可读。旧版逐字段定义见[接口历史](archive/README.md)。

## 浏览分析

| 方法和路径 | 输入与响应 |
| --- | --- |
| POST `/api/mine/ingest` | `items` 与 `events`，各事件可带访问标识；错误和失败保留在本模块 |
| GET `/api/mine/profile` | 当前生成器为 `stream-analysis/v5`；返回 `run`、`samples`、`situation`、`conclusion`、`display`、`events`、`notes`、`blockers` 和诊断 |
| GET `/api/mine/status` | 计数、AI 状态、分类信息 |
| POST `/api/mine/walkthrough` | 写入界面走查资料 |
| POST `/api/mine/ai` | 设置是否启用结论改写 |
| POST `/api/mine/reset`、GET `/api/mine/export` | 确认后重置本次运行或读取 JSONL。全局清空与单模块重置范围不同 |

可见性、分母与事件判定见[浏览分析](STREAM-ANALYSIS-SPEC.md)。

## 专业视角

GET `/api/perspectives` 只读轮次与缓存。POST 同路径发起手动分析，可按 `event_id`、所选角色或消费者定位任务；兼容 `claim_id` 只用于附加观点选择。POST 子路径 `/auto`、`/settings`、`/cancel`、`/feedback` 分别处理自动运行、开关、取消和反馈。自动请求提供 `foreground`、`watched_s`，有效播放范围仍由服务端校验。快照包含事件资料、当前专业卡、状态、可用线索及适用时的上一份结果。缓存、触发与来源规则见[专业视角](PERSPECTIVES.md)。

## 凭据与会话

`POST /api/local-credentials` 经扩展后台发送，带 `X-AI-Watcher-Settings: 1`，检查扩展来源。需要授权的动作带 `X-AI-Watcher-Session`。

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
