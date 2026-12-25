# 接口与数据契约

当前契约整理自已发布接口和 `215c7fe` 的源码。规则定义见[文档索引](README.md)。历史契约、旧字段引入记录和完整迁移依据见[历史索引](archive/README.md)。时间点使用 Unix 毫秒，视频内播放位置使用媒体秒，个别字段以字段名或说明为准。

## HTTP 约定

主服务绑定本机回环地址。普通 API 返回 JSON，错误采用 `{ok:false,error:{code,message}}`。导出响应为文本 JSONL，`GET /api/diagnostics` 返回 `text/markdown`。主路由处理普通 OPTIONS，凭据路由独立检查扩展来源并限制请求头。正式入口见[主路由](../src/server/app.js)、[服务组装](../src/server/main.js)及[浏览分析路由](../src/server/stream-analysis/index.js)。

## 记录与采集


```js
ContentItem = {
  content_id,            // 主键，按平台和规范化内容键计算
  platform: "bilibili",
  canonical_key,         // 去重键（同内容不同链接变体应一致）
  title, url, source_id, source_name,   // source_id = UP主 mid 或名字哈希
  duration_s, view_count, danmaku_count, published_at, fetched_at,
  desc, comments: string[], tags: string[], // 只存用户可见的简介/热评/视频页标签，截断（desc ≤ 800 字，comments ≤ 8 条，tags ≤ 12 个）
  topics: [{ t, w }],                   // 空数组 = 未知，不强行归类
  facets: [],                           // 事件信息维度，首版留空
  value_notes: null | Record,           // AI 的结构化价值线索；含 content_type（资讯/教程/评测/观点/vlog/课程等）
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
    title?, url, author?, author_id?, desc?, tags?: string[], comments?: string[],
    duration_s?, view_count?, danmaku_count?, published_at?  // tags：视频页已渲染的标签（只读 DOM；去重、单标签 ≤24 字、最多 12 个；取不到为 []）
  } | null
}
```
视频页标签写入 `ContentItem.tags`（`string[]`，不占 `facets`；旧库启动时由 `ALTER TABLE items ADD COLUMN tags` 兼容补列，旧行默认空数组）。`value_notes.content_type` 新增可选值 `课程`（系统课程/应试同步课）。首页卡片先入库为 `unknown` 的内容，在后续视频页补入 `desc` 或 `tags` 时会重新入队本地打标（`labeler.enqueue(items, { force: true })` 只强制重标 `unknown`，不动已标好的 `local`/`ai` 与人工更正）；核验前 `resolveItem` 也会对补入简介/标签或本地规则版本过期的条目同步重标。本地标注版本为 `LOCAL_LABEL_VERSION`（当前 `local-13-v3`）。本地分类顺序：分区号/分区名 → 标题+UP 名词表 → 静态字 n-gram 模型 → 视频页标签回退（`cat_source="inferred_tags"`）→ 简介回退（`cat_source="inferred_desc"`）；标题已能判时不拿补充信息改判，也不把长简介拼进标题 n-gram。
服务端负责：`content_id = sha1(platform + canonical_key)`、曝光去重（`exposure_id = sha1(session_id|content_id|page_context|visit_seq)`，同一页面会话内同一内容只计一次曝光；新会话/新加载再增加 → 这样重复曝光率才有意义）。对于 B 站多分 P 视频，曝光、推荐候选与 open/watch 行为继续按 BV 归并；字幕、观看覆盖、事实核验进度/结论与事件补充按 `canonicalizePartUrl` 隔离（无参数与 `p=1` 归并，`p>=2` 保留 `?p=<n>`，剔除追踪参数）。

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

### 原始字幕、相邻去重与核验进度

存储层按时间戳去重，与核验输入的相邻同文合并是两层机制。[`mergeSubtitleSamples`](../src/core/transcript-window.js)按媒体时间排序，仅合并**文本相同且起点距代表段 ≤3 媒体秒**的采样；中间夹有别的字幕不影响合并，距代表段超过 3 秒的重复台词保留，不做全文去重。模型准备层先规范化空白，再按同一规则合并；原始数据库不删除、不迁移。

`GET /api/verify` 和 `peek=1` 的 `transcript` 块均包含：

| 字段 | 含义 |
| --- | --- |
| `segments` / `chars` | 原始已接收句数与字数 |
| `deduplicated_segments` / `deduplicated_chars` | 相邻同文合并后的句数与字数 |
| `duplicate_chars` | 原始字数减去相邻去重字数 |
| `subtitle_seen` | 已存观看覆盖是否记录见过字幕 |

`peek.pending_chars` 表示下一批新字幕字数，`pending_total_chars` 表示全部尚未确认的原始字幕字数（含本批）；窗口与进度按原始段键计算，不能用去重字数减去已处理字数推算剩余进度。代表段实际被模型准备层接受后，其合并采样的原始键也计入 `accepted_keys`；编排层只确认实际送出的新键。未送出的字幕继续待处理，具体轮次字段见[核验轮次与进度](#核验轮次与进度)。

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
| GET `/api/status` | 服务、统计窗口、数据来源、采集暂停、标注进度及模型/检索健康状态。凭据只返回 `missing`、`locked`、`configured` 或 `disabled` 等状态。兼容增补只读字段 `extension_last_seen_at`（ISO 时间或 `null`）、`managed_by_app`（布尔）、`runtime_mode`（`relay \| byok \| offline \| local_credentials`）及 `ai.availability`（`{ state, since, resets_at, source }`，详见文末「模型可用性与额度同步」） |
| GET/POST `/api/display-settings` | 读写界面显示偏好，支持局部更新与原子校验（非法返回 `400`），持久化于 `config` 表并由桌面端与扩展联动：`text_size`（`standard \| large \| largest`，兼容写入 `xlarge` 归并为 `largest`）、`font_scale`（整数 `85`–`130`，默认 `100`，与 `text_size` 双向映射：`standard=100 / large=115 / largest=130`，反向 `<108 / 108–122 / >122`）、`orb_size`（悬浮球直径整数 `40`–`80` px，默认 `56`）、`theme`（`light \| dark \| system`，默认 `light`）、`browse_reminder_minutes`（连续浏览提醒整数 `0`–`240` 分钟，默认 `0` 表示关闭） |
| GET `/api/profile` | `days` 限 1–30。扩展显式请求 7 天。当前直接省略参数时夹到 1 天。返回 Snapshot、建议叙述及推荐候选 |
| POST `/api/goal` | **只有两个用户输入**：`goal_text`（必填，非空，最长 200 字）与 `intent_mode`（`relax / learn_event / skill / exam / cure`，非法值回落到 `relax`）。可附 `exclusions`（推荐线用来排候选）、`goal_topics`（推荐线的主题权重）、`exploration_level`、`defer_analysis`。返回 GoalProfile；异步模式通过 `analysis_pending` 表示后台处理。**2026-12-12（输入减法）起不再接受** `budget_min` / `horizon_days` / `done_kind` / `done_n` / `done_text` / `categories`：这些选项在界面上从来没有生产者，`goal_text` 也因此恢复为必填。`goal` 表的 `done_text` / `goal_opts` 两列同步停用（旧库不迁移，只停止引用）。清单见 `数据结构大作业/counter/建模/19_输入减法台账.md` |
| DELETE `/api/goal` | 单独清除当前已保存的目标记录（不删除浏览记录与浏览分析数据），返回 `{ok:true, cleared, present:false, goal:null}` |
| POST `/api/feedback` | `content_id`、`correction`、可选 `topics`，用于主题更正。人工更正标为 `manual` |
| POST `/api/pause` | 传布尔 `paused`，返回采集开关状态。浏览分析遵守全局暂停 |
| GET `/api/export` | 主库 JSONL，每行用 `type` 区分。含记录、目标、核验和诊断等支持的类型 |
| POST `/api/reset` | 要求 `confirm:true`。同步清除主库记录与浏览分析数据后再返回 200 及 `cleared`；若浏览分析数据清空失败返回 500（`PARTIAL_RESET_FAILED`，含 `partial:true` 与明确失败范围说明，允许重试）。保留显示偏好（`display_text_size`、`display_font_scale`、`display_orb_size`、`display_theme`、`display_browse_reminder_minutes`）、检索日限额与核验护航设置 |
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
  alerts: [{ rule_id, severity: "info"|"warn", title, brief, detail, evidence: [{exposure_id, content_id, title, url, at}], suggestion, thresholds_used }],
  notes: string[]   // 例如 "样本量不足，仅展示基础统计"；界面必须原样显示
}
```
规则（严格照实现，界面按 `alerts` 渲染）：
`output_concentration` / `goal_gap` / `behavior_gap` / `repeat_heavy` / `source_concentration` / `narrowing`。
门槛不满足 → 该规则不触发，并在 `notes` 里写明缺什么。**没有证据就不要出结论。**
`brief`（2026-12-13 新增，兼容增补）是一句人话，供建议卡的"为什么"使用；`detail` 是可展开的依据，保留数字、不用口径词（熵/门槛/D=/窗口），阈值看 `thresholds_used`。

### 近期记录

每组最多三个不同内容，按各内容最近记录时间降序。两组使用[推荐观察](RECOMMENDATION-SPEC.md)的窗口。

```js
recent: {
  activity: [{ content_id, title, url, at, action_type: "open"|"watch", origin }],
  recommendations: [{ content_id, title, url, at, page_context: "home"|"video_related", origin }]
}
```

`recommendations` 的候选池独立于主画像的 P 统计：使用观察窗口内全部已记录曝光中尚未被 `open`/`watch` 的内容（含首页第 7 条之后、视频页相关推荐与搜索曝光）。真实主画像 P 只统计首页顶部前 6 条，搜索单列，视频页相关推荐不计入。各条 `origin` 供界面标识演示或参考数据。`recent.recommendations` 是已记录的推荐卡片，顶层 `recommendations` 是本工具给出的候选。近期记录只用于本地展示。

顶层 `recommendations` 是本工具推荐的候选，含 `content_id/title/url/source_name/page_context/score/basis/why`，并兼容增补只读展示字段 `topic_ids`（英文主题 id 数组）、`topics`（中文主题标签数组）与 `duration_s`（时长秒数或 `null`），不改变 `src/core/recommend.js` 的排序逻辑。其中 `basis` 字段为 `goal_match/fills_gap/source_diversity/novelty`，模型无可用理由时 `why` 为 null。

顶层还带 `recommendation_state`（2026-12-15 增补，可选字段，老客户端忽略即可）：`{ state, eligible, irrelevant, insufficient, seen, search? }`。`state` 取 `no_goal | unique | ok | empty_all_seen | empty_unrelated | empty_insufficient | empty_no_samples`，用于界面分别说明"只推荐这一条 / 全看过了 / 方向不符 / 资料不足"。当有目标且候选稀缺或为空（`unique / empty_unrelated / empty_insufficient`）时，服务端可附带只读 `search: { keyword, url }` 供扩展渲染外部主动搜索入口（不硬编码搜索地址）。没有目标时保持原行为（不改排序与准入）。

## 事实核验

| 方法和路径 | 输入与响应 |
| --- | --- |
| GET `/api/verify` | `content_id` 或 `url` 定位。默认 GET 可能抽取断言；`peek=1` 只读已有结果和进度，返回 `gate/coverage/transcript/status/verifications/popup/policy/schedule` 及诊断 |
| POST `/api/verify` | 可传 `force` 重核；有已落库断言时只重跑这些断言，跳过抽取、筛选和新字幕确认，不再新增说法。普通请求与自动请求只复用已核验完毕的断言（见下「断言冻结」），不因 TTL、`source_policy_version` 或策略档位变化重跑/覆盖；无新字幕且已存断言均已冻结时直接返回上一轮 `status`。`retry_failed`（仅手动触发有效）仅重试临时故障或未完成的断言并放宽单轮条数、请求数与超时上限。手动请求可传 `override_gate`，自动请求遵守门槛。`ended`（可选布尔，2026-12-18 起；仅 `trigger="auto"` 时生效）表示视频播放结束收尾信号：绕过冷却、放宽新字数门槛至 25、覆盖率 ≥0.85 兜底 `need_watch`，同内容 24h 最多一次，无新字幕且无待办时直接返回上一轮 `status`。返回任务状态，在途同内容复用。检索未配置（`SEARCH_PROVIDER=none` 或无可用 provider）时直接返回 `{ status: "search_unavailable", search }` 并记一轮 `verify_round` 诊断，不调用模型 |
| POST `/api/verify/cancel` | `content_id` 或 `url` 定位（含多分 P 隔离）。仅取消当前在途事实核验轮次（不影响并行事件与视角），清掉运行态并记为 `cancelled`，已落库的历史结论保留 |
| GET `/api/verify/settings` | 读取核验护航模式（`light` / `standard` / `guardian`，默认 `standard`）及对应 `profile: { mode, schedule, popup, ui }` |
| POST `/api/verify/settings` | 传入 `{ mode: "light" \| "standard" \| "guardian" }` 持久化至 `config.verify_guard_mode`；非法值返回 `400` |
| POST `/api/verify/feedback` | `claim_text` 和 `kind`（`wrong` 或 `mute`）；内容或断言不存在返回 404。支持可选 `upload:true` 与 `note`（≤300 字）：仅当 `kind="wrong"` 且用户显式勾选上报并登录远程中转站时，向中转站 `POST /v1/feedback/verify` 发送单条脱敏白名单字段（`bvid`、`claim_text`、`claim_kind`、`assessment`、`assessment_label`、`note`、`app_version`，不含浏览记录与完整字幕），返回 `{ok:true, local_saved:true, uploaded, upload_reason?, upload_message?, upload_id?}`；管理员可通过中转站 `GET /v1/admin/feedback` 与 `/admin` 查看和导出 |
| POST `/api/verify/source-link` | 检查来源链接的可访问状态。访问状态与事实结论分开 |

### 新旧结果字段

手动启动只恢复尚未完成的旧策略记录（旧格式/临时故障），已核验完毕的旧策略结论默认冻结，需点击抽屉右上角刷新按钮（触发 `force` 重新核验）才按新策略重跑；默认按护航档位限额（`light` 2 条 / `standard` 3 条 / `guardian` 4 条），仅在显式配置正整数 `VERIFY.manualTestLimit` 时按该值覆盖。全局暂停时 `POST /api/verify` 直接返回 `{ status: "paused", paused: true }` 并取消在途核验。旧指代无法从已采集前文定位时保留 `ambiguous_entity`。新客户端优先读 `assessment`。规则见[现行判定](VERIFY-SPEC.md#结论与提醒)。当前 `source_policy_version` 由[核验常量](../src/core/constants.js)标识，不符合当前策略的记录可读取，`peek` 披露待重核状态。聚合资格和扩展端实际展开是两层检查。

自策略 `2026-12-15a` 起，来源可用 `basis="brand_model"` 记录组合型号绑定。正文证据可附 `summary_stance` 和 `summary_downgraded`，分别保留摘要原方向和降级原因。这两个历史字段不参与正文计票。当前判定使用本次的 `scope`、`downgraded` 和 `uncovered`，最终计票以 `fact_vote` 和适用时的 `fact_exclusion` 为准。抽取与立场缓存按新版本隔离，旧结论可查、可重核。

策略 `2026-12-18a`（Knowledge Track 与视频结束收尾）兼容增补可选字段，旧记录照常可读：

- `claim.track`: `"slot" | "knowledge"`（确定性分轨器 `src/core/verify-track.js` 决定，模型建议仅作参考）；`claim.proposition`: 可选规范化中文科学命题（≤80 字，仅用于检索与 Judge，不替换 `claim.text`）；`claim.plan.query_en`: 可选英文检索词（≤8 个英文实词，仅拉丁字母/数字/连字符/空格）。`POST /api/verify { trigger:"auto", ended:true }` 对应的 `verify_round` 增补 `ended?: true` 与 `tracks?: {slot, knowledge}`。
- `assessment_sources[]` 增补 `rationale?: string`（Knowledge Track 语义 Judge 的一句中文理由，≤60 字）与 `conflict_type?: "mechanism"|"magnitude"|"ranking"|"attribution"|"consensus"`；未确认反驳票降级时沿用 `downgraded="contradict_unconfirmed"` 与 `prior_stance="contradict"`。
- `GET /api/verify?peek=1` 增补 `auto_runs_24h: number`（近 24 小时真实自动轮次数，供扩展对齐本地计数）；`progress()` 增补 `ended` / `ended_at`。
- Knowledge Track 的立场缓存版本独立为 `KNOWLEDGE_STANCE_PROMPT_VERSION=kv1`，不改写 slot 的 `STANCE_PROMPT_VERSION=v39` 缓存；`VERIFY.sourcePolicyVersion=2026-12-18a`，旧结论进入待重核。

策略 `2026-12-18b`（错误召回优先、泛化分轨与辟谣补抽）兼容增补，不新增结构化字段：`CLAIM_PROMPT_VERSION=v22`、`PLAN_PROMPT_VERSION=v19`、`REFINE_PROMPT_VERSION=v7`、`KNOWLEDGE_STANCE_PROMPT_VERSION=kv2`、`VERIFY.sourcePolicyVersion=2026-12-18b`，旧结论进入待重核。辟谣语境下首轮 accepted=0 时，verifier 在纠偏线索窗口做至多一次定向补抽（复用规划预算与缓存，不改变普通视频调用数）。分轨器以断言文本的科学/学科证据决定 `knowledge`；视频主题、`isTimelessAcademicClaim` 与模型 `track` 建议不再单独推升，`content_type` 为 `评测` 仍强制 `slot`。Knowledge 支持票自报 `missing` 非空时降级为 `irrelevant`（`downgraded="scope_unknown"`、`prior_stance="support"`、`relevant=true`），不计票。抽取校验的最小断言长度为 7 字；正文段落定位在最高分段落之外优先补入同页含直接否定/辟谣结论的段落（仍最多 2 段）。

策略 `2026-12-18c` 兼容增补：`VERIFY.sourcePolicyVersion=2026-12-18c`，`PLAN_PROMPT_VERSION=v20`、`REFINE_PROMPT_VERSION=v8`、`FETCH.evidencePolicyVersion=3`，旧结论进入待重核。新增语义如下：

- `GET /api/verify?peek=1` 增补 `pending_count: number`（未处理待办候选数）；收尾调度据此与本地 `pending_segments` 判断尾部是否待处理。
- `verify_round.requests` 增补 `confirm: number` 与 `limits.maxConfirmCallsPerRound`（独立反驳复核余量，默认 8）；反驳二阶段复核不因常规模型预算耗尽而跳过。`assessment_sources[].confirm_skipped` 可选 `"over_budget"|"deadline"`，表示独立复核余量用尽/期限已到而未能复核；该票仍按 `downgraded="contradict_unconfirmed"`、`prior_stance="contradict"` 降级。
- `search_notes.refine.knowledge_query_en: true` 现在表示 REFINE 未给出可用改写后由规划器 `query_en` 兜底（或改写器不可用/预算不足时的兜底），该兜底占用每条断言唯一改写槽位；`requests.refines[claimIndex]` 如实计数。
- 检索查询的禁用词口径独立于界面文案：查询允许「谣言 / 辟谣 / 真相 / 真的假的 / 不实 / 错误」，仍拦截「造谣 / 虚假 / 骗局 / 欺骗 / 假新闻」；`search_notes` 与 `verify` 诊断不新增字段。
- 正文补查 `body_fetch` 以 `maxPerClaim=2` 放行同一断言跨首轮/二轮各 1 页（URL 去重）；`limit_attempts` 仍为每轮 8 次、每条 3 次。`scripts`/旧客户端无需解析新增字段。

策略 `2026-12-18d` 兼容增补：`VERIFY.sourcePolicyVersion=2026-12-18d`、`CLAIM_PROMPT_VERSION=v23`、`PLAN_PROMPT_VERSION=v22`、`REFINE_PROMPT_VERSION=v9`，旧结论进入待重核。新增语义如下：

- `gapOf` 新增缺口码 `single_contradict`：标准模式下 `weak_contradict` 或只有 1 票的 `strong_contradict` 进入二轮补查；guardian 已有单源自动展开门槛时不产生该缺口。
- `search_notes.gap` 可为 `single_contradict`；`search_notes.refine` 增补 `single_contradict?: true`（本轮是单源反驳补第二独立源）与 `mode: "refine_zh" | "refine_en" | "query_en_direct" | "query_en_fallback" | "fallback"`（本轮实际采用的中英文路由/兜底路径）。
- REFINE 输入可选 `query_en_candidate`（不进入 HTTP 契约，已纳入 `refineCacheKey`）；中文偏方/民俗语境下模型返回纯英文改写会被拒绝并回退中文原查询+学科后缀（内部停止原因 `local_remedy_zh_required`）。
- 来源目录扩容只改变 `fact_source` 匹配与 `sourceOnTopic` 相关性，不新增 API 字段；`tier-1.json` 为 NIH/CDC/FDA/NCI 启用子域并新增 NICE/ECDC/Health Canada/health.gov，`tier-2.json` 新增医学机构/学会/医院/省级卫健委与科学辟谣来源。
- `single_contradict` 二轮新来源在摘要只判 `irrelevant` 且 `relevant=true`/有 `missing` 时同样触发正文补查；常规模型预算已满时不再发起这次第二次外部检索。中文偏方/民俗下仅当模型英文改写被拒绝（`local_remedy_zh_required`）才回退中文原查询+学科后缀，且会过滤已在 `seen` 中的重复查询。

策略 `2026-12-17d` 兼容增补：三档门控的 `gate.excludedTypes`（默认 `["课程"]`）先于类型放行检查，命中时返回 `not_applicable`（`「课程」类系统教学内容默认不自动核验`），手动 `override_gate` 仍可核验；`claim.context.en_aliases` 是规划器给出的、经代码校验的纯中文科学对象英文写法（≤2 个，3–48 字符，仅拉丁字母/空格/连字符/撇号、无数字），仅用于英文学术/科研来源的选源覆盖与主体绑定，`basis="cross_lang_academic"` 标识该通道；中文非型号近义主体（如「克隆小鼠/克隆鼠」「物理奖/物理学奖」）可记 `basis="compound_award_subject"` 等受控依据，型号/尺寸/版本/年份仍严格拦截。正文补查的轮次字段 `body_fetch` 增补 `attempts` 与 `limit_attempts`（`ledger.pages` 只计有效非空页）。`policy_version` / `evidence_policy_version` 变化后的旧结论进入待重核。

策略补充（2026-12-19，Bocha Jev 语义兜底；不改变 `VERIFY.sourcePolicyVersion`，未启用 Jev 时判定与旧版本一致）兼容增补：

- `assessment_sources[].jev_rescue?: { kind: "subject" | "semantic", score: number }`：来源经 Jev 复核、并通过本地确定性硬校验恢复计票时出现；`score` 为本次 `noul` 概率（0–1，保留三位小数）。未恢复的来源不出现该字段。聚合 `factExclusion` 据此前向校验：`subject` 放行只忽略事件的 `subject_mismatch`；`semantic` 放行跳过 `compoundSubclauseGaps` / `causalCoverageGaps` / `targetAttainmentUnbacked` 等词面覆盖守卫；数值、年份、版本、统计口径与条件校验始终保留。
- 被降级来源的候选留痕（内部复核字段）：`prior_stance`、`rejected_quote`、`raw_subject` 可随降级记录保留；`raw_subject` 仅在 `validateStances` 返回及内部轮次诊断中使用，不进入 `assessment_sources`。
- 每断言每轮 Jev 调用上限 4 次；阈值 `noul >= 0.85`（可注入 `jevThreshold`）；`value_mismatch` / `condition_mismatch` / `base_period` / `release_mismatch` / 同族不同型号等硬冲突不送 Jev、不恢复计票。

**断言冻结（2026-12-19 起，不新增字段）**：`assessment_version=1` 且 `assessment_reason` 非 `search_unavailable` / `judge_unavailable` 的已存断言视为审核完毕；`POST /api/verify`（未带 `force:true`）与 `trigger=auto` 均复用该结论，不因 TTL 过期、`source_policy_version` 升级、策略档位切换或新字幕轮次重新检索/覆盖；只有 `force:true`（扩展「重新核验」）才重跑并更新。`peek` 的 `needs_reverification` 仍按 `isCurrent` 标记旧策略结论，仅作“可重新核验”提示。

策略 `2026-12-19a`（数值冲突反驳，`VERIFY.sourcePolicyVersion=2026-12-19a`、`STANCE_PROMPT_VERSION=v40`，不改模型提示词）兼容增补：

- `assessment_sources[].basis` 新增受控值 `"numeric_conflict"`，与 `diff:"number"` 同时出现，表示来源由确定性 `numericConflict` 判为同主体、同非空指标、同文本显式时间口径、同量纲下的明确数值冲突反驳票。该票 `stance="contradict"`、`relevant=true`，`quote` 为来源原文逐字子串（保留繁体/原字形，≤120 字且含冲突数值），不保留 `downgraded` / `prior_stance` / `rejected_quote`；仅 `fact_source.tier` 为 1 或 2 的来源可升级，`jev_rescue` 生效时不触发。
- 该票的 `evidence` 可为 `"search_snippet"`（标题/摘要）或 `"web_body"`（仅正文段落命中，供 `fetchBodyForClaim` 保留）；`scope` 基于最终 `quote + title + body` 重新生成，`scope.components.region` 对繁简与欧盟机构别名（欧洲议会/欧洲理事会/欧盟理事会/欧盟委员会）归一后按既有地域校验执行。
- `factExclusion` 对 `basis="numeric_conflict"`：事件同日数值冲突不被 `event_date_mismatch` 清票；年份覆盖可在 `title + quote + snippet + paragraph.clause` 中定位目标年份（仍不读取 `published_at`）。其余原件归组、Tier 1/2 资格、发布阶段/统计部门/统计口径/多项小幅差异保护（`release_mismatch`）与地域校验不变，不新增计票通道。
- `VERIFY.sourcePolicyVersion` 升至 `2026-12-19a`，旧结论按既有规则提示待重核（断言冻结仍生效，仅 `force:true` /「重新核验」重跑）；旧记录字段保持可读。


| 字段 | 含义 |
| --- | --- |
| `assessment_version` | 当前结构版本为 `1` |
| `assessment` / `assessment_label` | `strong_contradict` 错误、`weak_contradict` 倾向错误、`conflicting` 来源矛盾、`weak_support` 倾向正确、`strong_support` 正确、`undetermined` 待补证 |
| `assessment_reason` | `search_unavailable / judge_unavailable / no_sources / only_low_tier / no_relevant / year_uncertain`。有判定时为 null。检索故障详情沿用 `detail`。`year_uncertain` 表示统计断言的年份疑似缺位，保留原句并提示核对原音。原本可计票的来源标记 `fact_exclusion="transcription_uncertain"` |
| `assessment_counts` | `{support:{tier1,tier2},contradict:{tier1,tier2}}`，各格为独立原件票数 |
| `assessment_basis` / `assessment_scope` | 可读的判定依据或失败原因、检索与核验范围说明 |
| `assessment_sources` / `assessment_related` | 新口径的送判列表与三档参考链接。来源增补 `fact_source:{tier,publisher,group,rule,reason,scope,origin?,encyclopedia?,conditional_encyclopedia?,answer_bank?,textbook?,science_ref?,course_platform?}`；Knowledge Track 另可附 `rationale` 与 `conflict_type`（不参与计票），独立复核余量不足时附 `confirm_skipped`（仅诊断）；反驳来源另可附逐字校验通过的 `mismatch:{claim_span?,source_span?,summary?}`（不参与计票）。送判材料保留引文、证据类型、`evidence_group`、`fact_vote` 及适用时的 `fact_exclusion`。`assessment_related` 在界面作为「参考链接（未计入判定）」直接展示（最多 3 条） |
| `auto_open_eligible` | 证据层的资格。顶层 `popup` 还结合当前护航模式的 `policy` 排除旧版、越门控和历史判错。扩展按 `policy` 与同视频去重、分类静音决定是否自动展开（不设每日封顶） |
| `standard_popup_suppressed` | 可选布尔值。标准模式下条件百科参与成票或同音纠错通道得到的结论为 `true`，表示即使进入 `auto_open_eligible` 也不主动弹窗；强护航沿用既有策略 |
| `homophone_correction` | 可选 `{original, corrected}`。仅当 ASR/字幕同音纠错经静态拼音表四道硬门槛校验通过时出现，原句 `claim.text` 不改写；展示为「字幕写「原词」，按近音词「纠错词」核对」 |
| `policy` | 当前护航模式策略快照 `{ mode, auto_open_assessments, min_contradict_for_popup, ui }`；`schedule` 按同模式的观看门槛、冷却与新增字数阈值动态填充；`verifications[]` 可附带纯函数生成的 `guardian_summary` 与可疑项展示级 `highlight:{mode,diff_type,diff_label,claim_span?,source_span?,summary?,source_url,source_title,source_publisher,origin,conflict_pair?}`（供前端高亮原句冲突点与精简首屏对比槽，不参与计票） |
| `search_notes.source_selection` | 未入选页的 URL、命中依据、原因及代表页，用于本机复审 |
| `search_notes.additional_sources` | 当前轮评估中从补充候选送判的来源 URL，首查另存于 `first_pass.additional_sources`。仅记录候选，不代表有效票 |
| `search_notes.first_pass.lead_count` | 可供补查规划的参考线索数，最多 4 条 |
| `search_notes.first_pass` | agent 首查含按需正文的 `assessment / reason / judged / primary_sources / body_outcome`。后两项来源计数均指送判来源 |
| `search_notes.gap / missing` | 首查缺口码（含 `no_sources / no_relevant / low_tier_only / single_source / single_contradict / conflict_condition` 等）和逐来源缺失项去重列表 |
| `search_notes.refine / stop_reason` | 补查为 null 或 `{query, provider, ok, added, reason, before_reason}`，added 为新增 URL 数；适用时附 `mode`（`refine_zh / refine_en / query_en_direct / query_en_fallback / fallback`）、`single_contradict`、`knowledge_query_en`（`query_en` 兜底）、`aliases`（首轮百科抽出的英文学名）与 `homophone_correction`。停止原因可含 `refine_failed / no_added_evidence / model_unavailable / over_budget`，正常合并可为 null |
| `search_notes.search_runs` | 按实际执行顺序记录 `{step, query, provider, ok, results, alternatives, fetched_at, recovered, dropped, reason}`。包含首查及实际调用的补查；历史记录可包含旧备用检索，`provider` 为该次返回方，`results` 为常规条数，`alternatives` 为候选池中另外保留的条数，`dropped.irrelevant` 只描述字面筛选，`fetched_at` 可定位对应缓存。旧记录可缺省 |

`verdict`、`reason`、`counts`、`sources`、`related` 仍提供旧四档兼容视图：只使用同批实际送判的材料，且只有满足旧来源档位和原计票门槛的材料能贡献兼容结论。新档位始终使用 `fact_source.tier`，兼容行继续用 `tier` 表示旧档位。`text` 在存在 `assessment` 时按 assessment/assessment_sources 生成，旧记录缺 assessment 时才沿用旧四档文案，避免“正确但文案说资料不足”的自相矛盾。两条检索路径按 `assessment` 和 `assessment_reason` 决定补查，避免兼容字段带来的额外请求。

策略 `2026-12-16c` 兼容增补 `claim.plan`、`claim.source` 和 `claim.context.aliases / referent`。旧记录可从 `search_notes.plan` 恢复，预算待办保留至多七条邻行，每条至多 180 字。规划阶段和立场判断使用原句，按年核验时在上下文标出 `focus_year`。

策略 `2026-12-17a` 兼容增补非时效学科/科普来源策略与同音兜底字段：`fact_source.encyclopedia` 标识编审制百科条目，`fact_source.conditional_encyclopedia` 标识仅因非时效学科策略才临时升到二档的维基百科正文条目；`standard_popup_suppressed` 与 `homophone_correction` 只在适用时出现。`claim.context.aliases` 可包含由首轮百科原文逐字抽取并校验的英文学名，供二轮检索使用。`search_notes.refine` 可附带 `aliases` 与 `homophone_correction` 便于复核。旧记录缺少这些字段时按原规则处理。

策略 `2026-12-17b` 兼容增补首轮查询词替换、术语归一化、比例等价与来源分类字段：

- `claim.context.entity_aliases`：`{原对象: [代码生成的等价写法]}`，仅处理大小写、`的`、末尾`分子`、`状态下` 等窄归一化；只用于检索和对象绑定，不改写 `claim.text`。
- `claim.context.query_corrections` / `verdict.query_corrections`：`[{original, corrected, verified, kind, score}]`。`kind="homophone"` 表示同音替换；`kind="normalization"` 表示代码归一化。首轮和补查查询都记录；`verified=false` 表示未通过同音门槛，结论同样封顶。
- `search_notes.plan.query_corrections`：本轮实际首轮查询的替换诊断副本。
- `fact_source.answer_bank`：题库/问答答案来源。该方向的票全部来自 `answer_bank` 时结论封顶 `weak_*`；标准模式不自动弹窗。
- `fact_source.textbook`：官方教材/课程资料。评估依据中显示为「官方教材/课程资料」，不笼统称为「独立报道或实测」。
- `fact_source.science_ref`：官方科研机构、学会、博物馆、科普平台或官方卫生健康机构。按二档正常计票，评估依据显示为「官方科研/科普机构」。
- `fact_source.course_platform`：高校在线课程平台（如中国大学MOOC、学堂在线）。按二档正常计票，按平台归组，评估依据显示为「在线课程平台」。
- 支持票的 `basis="ratio_equivalent"`：来源用倍数/百分比/比例表述，在上下文明确两个组成部分和总量的条件下换算后与断言一致；只放宽支持方向。
- `assessment_basis` 的来源类别按实际票源显示为「一手记录」「独立报道或实测」「百科参考条目」「官方教材/课程资料」「题库解析」。

分年结果可带 `parts: [{year, query, assessment, assessment_label, assessment_reason, sources}]`。每项的 `sources` 沿用 `assessment_sources` 的逐来源结构，`fact_vote` 仅对该项生效。顶层字段始终指整句，两个首查按顺序写入 `search_notes.search_runs`。同起点重复续句在读取和调度时合并，保留原始库行。

策略 `2026-12-16d` 兼容增补以下可选字段，保留原文和原有反馈键。旧结果仍可读，下一轮重核时重新解析。

- `claim.context.event` 保存逐字 `subject`、`action`、`date` 和按原精度规范化的 `time`（年、年月或年月日）。同一事件的 `entity` 仅含主体。
- `assessment_sources[].rejected_quote` 仅保留通过原文定位后被事件匹配排除的有界引文。此时 `quote` 为空，`prior_stance` 记录原始方向，`downgraded` 记录排除原因。
- `last_downgrade.before / after` 是最近一次由已判定变成待补证、或同向强判定变弱的两份快照。含原句、对象、事件、锚点、策略、时间、结论、提供方及各至多六份来源的引文和计票信息。随本地结果读取和导出，后续重核保留最近一对，历史记录不参与投票、提醒和反馈上传。

### 断言语义字段

```js
claim.semantic = {
  expression:   "assertion" | "question" | "speculation" | "reported" | null,
  attitude:     "endorsed" | "rejected" | "unknown" | null,
  object_state: "resolved" | "ambiguous" | "missing" | null,
  role?:        "core_claim" | "debunk" | "evidence_data" | "background",
}
```

- 由模型标注、服务端逐字段校验（`ai.js` 的 `validateClaims` / `validatePlanClaims`）；非法值置 `null`，缺失字段不填成 `endorsed`。必填三项都为 `null` 且没有合法 `role` 时整个 `semantic` 字段不落库；`role` 为可选增补，非法或缺失时省略，不因此丢弃断言。
- `role` 是论证角色（核心论点 / 核心纠偏 / 具名证据数据 / 背景），只用于筛选排序透传（`selectClaims` 候选附带 `role` 与 ≤120 字邻句 `snippet`，并计入选择缓存键），不参与结论身份与聚合。
- `semantic` 的必填三项（`expression` / `attitude` / `object_state`）随结论落库（`src/core/verify.js` 的 `aggregateVerdict`），并参与结论身份与选择缓存键；`role` 不参与结论身份与聚合。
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
| `extract_dropped` | `object\|null` | 按原因分桶的丢弃计数：`not_in_source`/`too_short`/`not_assertion`/`author_rejected`/`ambiguous_object`/`generic_object`/`anonymous_entity`/`pronoun_unresolved`/`not_public_checkable`/`over_candidate_limit`/`over_raw_limit`/`duplicate`/`unknown_kind`/`opinion`/`boilerplate`，以及规划侧的 `ambiguous_conflict`（claim 与未解歧义同跨度被暂缓的条数） |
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
- **去重等价键**：`prepareClaimSources` 按[相邻去重规则](#原始字幕相邻去重与核验进度)合并起点距代表段 ≤3 媒体秒的同文采样，记录「原始键 → 代表段键」映射；代表段被接受时，重复采样的原始键也计入 `accepted_keys`（等价处理），不会永久留在待处理集合里。被去重的新采样会把 `is_new` 让给代表段。

结论、反馈使用 `verifications`、`verify_feedback` 表，导出类型为 `verification`、`verify_feedback`。来源卡可含 `subject`、`scope`、`gap`、`downgraded` 及逐字引文。正文引文可带段落定位，旧行缺省可读。旧版逐字段定义见[接口历史](archive/README.md)。

## 浏览分析

| 方法和路径 | 输入与响应 |
| --- | --- |
| POST `/api/mine/ingest` | `items` 与 `events`，各事件可带访问标识；错误和失败保留在本模块 |
| GET `/api/mine/profile` | 返回判定层字段（`models_version / gaps / forms / supply / claims / platform / combined / goal / facts / uncalibrated`）、事件投影 `event_report`、本地事件结论 `conclusion`、统计范围 `scope` 与表述层 `expression`（说明 / 依据 / 概览）；不含旧管线字段。`plan / progress / normative / strategy` 已于 2026-12-12 输入减法中删除；`advice` 同日以本地“方向建议”含义回归 |
| GET `/api/mine/profile?fresh=1` | 同上，但**作废这一份事实单已经算好的解读**并重新生成（2026-12-14 增补）。不带 `fresh` 时服务端可以复用上一次结果：同一批数据（结论集合没变，只是数字动了几条）不会重复调用模型。前端只在"用户主动要一次新结论"时带它——打开抽屉后第一次进「浏览分析」、以及面板上的「刷新」。**正在生成的那一个不作废**：fresh 只作废已完成的旧结论，在跑的任务继续等它的结果（2026-12-15，避免白烧一次调用） |
| — | **观察窗口（2026-12-14 改）**：读最近 **30 天、跨 run** 的观测（原来只读 `run_id` 当前那条；30 天是为了覆盖判定层的三个窗：now 7 + prev 7 + ref 7）。`POST /api/mine/reset` 相应清掉**全部**观测（items 与 goal_history 保留），否则清完还会看到别的 run 的数据 |
| GET `/api/mine/ball?bvid=<BV>` | 悬浮球专用：按新逻辑 D8 做条目级前瞻并给策略，不等表述层（见“悬浮球的快通道”） |
| GET `/api/mine/status` | 计数、AI 状态、分类信息 |
| POST `/api/mine/walkthrough` | 写入界面走查资料 |
| POST `/api/mine/ai` | 设置是否启用结论改写 |
| POST `/api/mine/reset`、GET `/api/mine/export` | 确认后重置本次运行或读取 JSONL。全局清空与单模块重置范围不同。重置/全局清空同时清掉内存里缓存的解读与在途任务的结果，避免清空后复用旧结论（2026-12-15） |

可见性、分母与事件判定见[浏览分析](STREAM-ANALYSIS-SPEC.md)。

### 内部判定层（生成器仍为 `stream-analysis/v5`，以下全部是 v5 增量）

`GET /api/mine/profile` 在**不改旧字段**的前提下多出七个字段。字段可选：旧面板读不到也不报错。`generator` **不升 v6**——升版会打破钉死 v5 的既有测试，须先由用户改测试。

| 字段 | 含义 |
| --- | --- |
| `expression` | 表述层结果：`{available, reason, readout[], evidence[], overview, model, cached, dropped[], coverage_missing[]}`，见下节 |

规则要点：

- 阈值只来自 `config/stream-analysis/baseline.json`（M0 冻结值）。缺文件、缺键或取值非法时 mine 模块**启动即不启用**，不静默补默认值、不带半套阈值运行。
- 单个模型抛错 → 只记一条日志，其余字段照常返回；整体组装失败时 `models_version=null`、`expression.reason="no_facts"`，**不返回 500**。
- 旧判定层（`verdict / discourse / overview / ball / internal`）已随旧表述策略一起删除；用户读到的文字只来自 `expression`。

### 新逻辑模型层（`models_version = "newlogic/v1"`）

代码在 `src/core/stream-analysis/newlogic/`（纯函数，**10 个 `.mjs`**；`03_plan.mjs` 已随 2026-12-12 输入减法删除；规格副本在 `数据结构大作业/counter/建模/代码级/`，两份逐字节一致），由 `src/server/stream-analysis/profile.js` 的 `modelsFor()` 装配。链路 N1–N20 与卡片 D1–D14 / D15 / S1–S7 / J 见[新逻辑说明](STREAM-ANALYSIS-NEW-LOGIC.md)。

| 字段 | 含义 |
| --- | --- |
| `models_version` | 固定字符串 `"newlogic/v1"`；为 `null` 说明判定层组装失败（界面只显示"这次没算出结论"） |
| `gaps` | **两条**：`D6_consistency`（**恒 `unknown(threshold_uncalibrated)`**，DR-N14：M6 §4.3 要求 `k` 由 P90 校准后才开）与 `D9_intent_form`（意图落差，见下）。每条 `{key, state:"on"\|"off"\|"unknown", value, evidence:string[], reason}`；`D9` 另有 `reason_text`（人话）与 `intent` |
| `intent_form` | **2026-12-12 新增**（M12/M13）：`{key:"D9_intent_form", state, reason, reason_text, value:null, evidence[], basis[], intent}`。`value` 恒 `null`——它是形态判定，不是分数。`on` 只表示"这条形态判据触发了"，**不表示"没达成目标"**（达成要判据，已删） |
| `attribution` | **2026-12-12 新增**（M14）：`{state:"on"\|"off"\|"unknown", platform:[{id,name}], user:[{id,kind}], reason}`。只在 `D9=on` 时给两侧事实，每侧 ≤2 条，**只并列不因果**；`state:"off"` 表示没有落差可归因 |
| `forms` | `{form, evidence:string[]}[]`，`form` 取 `F1_fast_switch / F2_deep_view / F3_concentrated / F4_spread / F5_accelerating / F6_follow_supply / F7_revisit`。可同时成立多条，也可以为空数组 |
| `supply` | 供给形态：`{n, unknown_rate, comp{类目:占比}, richness, rep_entropy, rep_run, rep_up, tempo_dur, tempo_gap, tier{}, wrap, flags{usable_comp, tempo_fast, tempo_slow, tier_single}}`。`coverage` / `alignment` / `exploration` / `flags.coverage_gap` 已删除 |
| `claims` | 派生结论（已过治理四栏）：`{id, kind:"discrepancy"\|"pattern"\|"trend", inputs:string[], rule:"threshold"\|"all", claim:{subject,relation,object}, strength:"on"\|"hint", limits:string[], counter:string[], temporality, scope, grade, value, visible}`。缺任何一栏的结论在服务端就被丢掉，不会出现在响应里。**现在还产得出的**：`C09`–`C11`、`C15`–`C21`（平台线，走 `platform` 字段）、`C22`、`C28`、**`C29 意图落差`**（`strength` 恒 `hint`） |
| `platform` | **平台线**：`{id:"C15"…"C21", name, state:"on"\|"off"\|"unknown", value, evidence:string[], reason, strength:"hint"}[]`。C15 供给收窄 / C16 来源单一 / C17 热度为主 / C18 出现新类目 / C19 模式持续 / C20 偏好贴合 / C21 自我强化（复合）。只描述可观测供给结构，不含平台意图或画像 |
| `combined` | **合成线**：`{id:"C22", name, state, value, evidence, reason, strength:"hint"}[]`。C22 顺流。C23 逆流（依赖用户关键词）与 C24/C25 已删除 |
| `goal` | 目标摘要 `{present:boolean, intent_mode:string\|null, versions:number}`。**这是"用户说了什么"在判定层的全部可见形态**：意图名 + 改过几次。计划 / 预算 / 期限 / 判据 / 排除项 / 关键词都不再存在 |
| `uncalibrated` | 还没用真实数据校准的阈值名数组（全部 `tier="T0"`，现在 44 条）。界面据此说明“阈值未校准”，避免读者以为这些数字已经验证过 |

**已停用字段（2026-12-12 输入减法）**：`plan`、`progress`、`normative`、`strategy` 不再返回。
它们分别依赖"用户会写下计划 / 会给预算 / 会给判据 / 会有可对照的方向"，而界面上从来只有
「文本框 + 意图下拉」两个控件。完整清单与误伤记录见 `数据结构大作业/counter/建模/19_输入减法台账.md`。

**`advice` 回来了，但含义变了（2026-12-12 表述层四步改造）**：
`/api/mine/profile` 的 `advice` 现在是**建议内容** —— `{action: "search"|null, text, basis: "main_type", search?: {query, url}}`，
由本地按事实单拼（`stages.advice`），**不经模型**，且 `action="search"` 时前端才渲染那条「搜一下「query」」的链接
（`extension/content/stream-analysis-panel.js:344–351`，查询词只能来自"用户面前出现过、他自己没点开/已经消失"的类目）。
注意**同名不同义**：球那条路径（`buildBallModels`）里的 `advice` 仍然是打断限流配置
（`ball_min_visible_ms / cooldown_h / per_session_max / min_gap_s`）。改这个键之前先确认是哪一条路径。

`gaps[].reason` 取值：`threshold_uncalibrated`（D6）、`no_goal` / `few_samples` / `low_known` / `goal_changed` /
`no_session` / `no_accept` / `few_accepts` / `intent_disabled` / `intent_unknown` / `missing_field:<名>` / `no_pubdate` /
`no_procedural_content` / `no_base` / `windows_not_comparable` / `intent_stale`（D9，人话在 `09_intent.mjs` 的 `INTENT_REASON_TEXT`）。
`D9` 的 `off` 也会带原因码（`no_repeat` / `attention_dropping` / `completion_ok` / `recency_ok` / `decreasing` / `directed_present`），
供审计用，**不上屏**。

> **`models_version` 仍是 `newlogic/v1`**：本次只新增字段与两个差距键，没有改既有字段含义。
> 升 v2 会打破 `tests/stream-analysis/server.test.js` 里写死的 `models_version === "newlogic/v1"`（测试由用户维护）。

- 阈值全部是 `T0`（设计决定 / 沿用冻结值），没有一条来自文献；真实数据未校准，出现“判不了”是预期输出，不是错误。
- 这一层失败只记日志、返回 `null`：`profile.models_version=null`，其余字段按缺失处理，**不返回 500**。
- 界面读法：浏览分析面板先渲染 `profile.conclusion`（模型事件结论），再渲染 `expression.readout`（界面标题为“说明”）与 `expression.evidence`；抽屉「概览」页渲染 `expression.overview`，并在模型还没完成时先显示同一事实单本地组装的方向建议（`profile.advice` / 待生成响应里的本地 overview）。`gaps` / `forms` / `claims` / `platform` / `combined` / `supply` 是判定层字段，除 `event_report` / `conclusion` 投影外只供表述层与诊断使用，不直接上屏。
- **当前概览（2026-12-15）**：`expression.overview` 不再恒为 null，由 `stages.advice` 本地组装成 `{headline, basis}`；概览不依赖模型。解读仍在生成时，`expression.reason="pending"` 也会携带这份本地 overview，前端先显示方向建议，等完整结果再替换。没有模型 Key 时，概览仍显示；解读/依据会明确提示需要连接模型。

### 分类口径（唯一真源，2026-12-12 统一）

分类只有一个真源：`src/core/taxonomy.js`。

| 层 | 内容 | 用在哪 |
|---|---|---|
| **规范类目**（13） | 动画 · 游戏 · 知识 · 科技 · 生活 · 美食 · 影视 · 音乐 · 舞蹈 · 时尚 · 资讯 · 体育 · 其他 | 浏览分析的 `cat_l1`（`config/stream-analysis/category.json`、`lexicon.json`、静态 `text-classifier.json`）；主画像本地分类的中间结果（`items.annotation.category`）。运行时**不调用模型做分类** |
| **主题**（10） | tech · science · game · anime · film_tv · music · study · life · sports · news | 主画像分布、悬浮球、推荐匹配——**是类目的投影**，不是第二套分类 |

投影规则：`CATEGORY_TO_THEME` + `THEME_SPLIT`（知识按 0.5/0.5 分给 science 与 study；"其他"不投影）。主画像本地分类得到 13 类后，由 `themeWeightsOf` / `projectToThemes` 投影成 `topics`；浏览分析直接使用 13 类。`probe-taxonomy` 脚本当前不存在，文档与实现不一致时以 `src/core/taxonomy.js` 和 `config/stream-analysis/category.json` 的 13 类为准。

### 悬浮球的快通道 `GET /api/mine/ball?bvid=`


球按秒级轮询，所以它有一条自己的路径：不跑旧管线、不读历史、不组装 `discourse`/`overview`、**不等表述层**，也不写 `run.summary`。字段：

| 字段 | 含义 |
| --- | --- |
| `ball` | 恒为 `null`（2026-12-12 输入减法：条目级前瞻已删除）。保留键名是为了让前端"读到 null 就不显示"，不至于读 `undefined` 抛错 |
| `prospective` | 恒为 `null`（同上）。D8 的判据是"这一条与用户写下的目标是否一致"，目标侧只剩一个意图名 |
| `strategy` | 恒为 `null`（同上）。四个动作（继续 / 换方向 / 搜一下 / 关掉）的依据全部依赖已删除的判据 |
| `match` | 恒为 `null`（D12 条目—计划匹配随计划一起删除） |
| `verdict` | 恒为 `null`（D8 的兼容投影） |
| `current` | 已不再返回（`bvid` 由扩展从页面地址取）。诊断信息看 `samples` |
| `advice` | 界面侧约束 `{ball_min_visible_ms, cooldown_h, per_session_max, min_gap_s}`，数值来自冻结基准，扩展只读不算。**这个 `advice` 是界面策略，与被删除的 `profile.advice`（建议动作）不是一回事** |
| `samples` / `ball_min_visible_ms` / `baseline_version` / `goal_present` / `reference` / `took_ms` / `internal` | 诊断：样本、门槛值、基准版本、有没有目标、查询用的 bvid、本次耗时（毫秒）、内部层是否启用。2026-12-15 起球路径不再读库，`samples` 里的数值恒为 `null` |

- **球现在是沉默的**：没有 `ball` 值，扩展不显示建议（`overlay.js` 的 `no_ball` 分支），悬浮球本身仍可点开抽屉。
  恢复条件与顺序见 `20_减法后剩余工作计划.md` W1/W3。
- 冷却与次数上限在扩展侧执行（同一条内容 24 小时一次、一轮最多 5 次、间隔 ≥60 秒）；服务端只给值，不管界面。
- 冷却与次数上限在扩展侧执行（同一条内容 24 小时一次、一轮最多 5 次、间隔 ≥60 秒）；服务端只给值，不管界面。

### 表述层 `expression`（一个出口，没有 API 就不工作）

判定层只产出结构化结论；用户读到的每个字都由表述层按「事实单」生成。
**2026-12-12（表述层四步改造，定稿见 `counter/调优/12_表述定稿_五步与示例.md`）**：

- 解读从"每条主结论一段、段首报名字"改成**固定四步**：① 你实际做的 → ② 平台那边 → ③ 对照 → ④ 结论（命名 + 机制 + 收口）。`readout` 仍是 `string[]`，**四段**。P4（2026-12-19）起，生产事实单的④改为事件结论，旧“命名 + 机制 + 收口”只保留给未迁移调用方。
- 概览改成 **⑤ 建议 + 一句理由**，**零数字**；`direction` / `criteria` 永不产出（前端标题写死为「你想看的方向」「按你写的判据」）。
- 建议走**本地**拼的 `profile.advice`（见下一节），不经模型。
- 事实单新增 `base`（基础事实，每份都在）、`stages`（四步事实组）、`main_type`（主类型：`mismatch/optional/skim/vanish/aligned/none`）、`unopened`（出现过但一条没点开的类目）、`advice`。`none` 是"无可说"：只有当行为确实满足空点条件（点开少、看到底少或划得快）时才选 `skim`，不会因为供给侧存在 C09/C10 就补判空点；`none` 不写机制，也不能说"记录太少"（已有成立结论时）。
- **停留字段用错位修复（2026-12-18，P3.5 附带）**：`med_dwell_s` 是卡片可见时长（用于 F1/F5），不能当“点开后播放很短”。空点第二分支、①的“多数是点开就划走”、机制动机里的同句，改用 `base.time.med_play_s`（阈值数值不变）。否则会出现 F2「看得完整」与 `skim`「没有真正看进去」同时成立的矛盾（场景库 A18/C09/F05 可复现）。本修复只纠正字段语义与状态自洽，不改 `claims` / `forms` 的成立与否。
- **事件与记录分层（2026-12-18）**：`profile.event_report` 是判定层事件的本地投影，不经过模型、不进入 `payloadOfReadout`：
  - `events`：`claims` / `forms` 里实际成立的事件，每条带 `{id, name, statement, fact, kind, strength, tier, is_core}`；`core_event_id` 是 `judgements.main` 中优先级最高的事件，没有事件时为 `null`。
  - `conditions`：`stages.did` / `stages.platform` 中的记录事实与条件，每条 `{text, from, is_event:false}`。**“没看完 / 没搜过 / 有类没点开”只能出现在这里**，不能因为条件成立就写进 `events`。
  - `condition_flags`：`{no_completion, no_search, unopened_categories}`，只用于界面说明这些是记录条件。它们不改变现有 98% 完成度、`N_MIN`、`ACC_MIN` 等任何阈值。
  - **结论对象**：`profile.conclusion` 由本地 `event_report` 生成，`kind: "event" | "no_event"`，带 `event_count / core_event / other_events / state`。`core_event` 与 `other_events` 只含实际事件；`state: {main_type, type_label, role:"diagnostic"}` 是情况诊断，不是结论；没有事件时为 `no_event`，不得拿 `optional` / `skim` 补位。
  - 面板在“说明”之上先渲染 `profile.conclusion`，没有事件时如实说“没有判出独立的模型事件”；四段说明全部保留（动作 / 平台 / 对照 / 事件结论），不隐藏第④段。P4（2026-12-19）已实施：生产事实单的第④段首句改为事件结论；旧 `conclusions.verdict` 与旧状态句只保留给未迁移调用方。
  - **机制/建议依据**：旧的机制生成仍按情况类型；实测发现它不是事件级机制，模型会反复照抄供给原句，因此 P4 当前不把这段旧机制送进模型，④只保留事件句。`mechanism_copy` / `event_definition_lead` 保留为校验兜底；以后接入事件级机制时再按事件开启。`profile.advice` 带 `basis:"main_type"`，概览明确标注“按情况类型给出，不是上方的模型事件结论”。本轮不改建议生成规则。
  - `profile.scope` 说明取数范围：`{window_days:30, runs:"all", account:"not_separated", account_note}`。当前不采集 B 站账号标识，同一数据目录下的多个账号会合并分析。
- 解读请求通过 `ai.js` 传 `reasoning_effort="none"` 要求不展开思考，避免长提示词在思考态下超过 45 秒单次超时；上游不支持该参数时由 `ai.js` 自动去掉并重试。LLM 出口统一固定 `temperature: 0`；表述层不再传会被忽略的温度参数，也不存在逐轮降温表。
- 结论契约（2026-12-15，仅生产事实单开启 `conclusion_contract: true`）：**这里的 `conclusions` 是 `expression` 内部旧结构**，不是对外的事件结论；对外结论是 `profile.conclusion`。P4（2026-12-19）起，P4 载荷不再带 `conclusions` / `stages.verdict`，只带 `event_conclusion`（`core_event` / `other_events`，不含 `state`）；第④段第一句必须是实际事件（无核心时至少一件 other_events，无事件时明确说没有）。旧 `conclusions.verdict` 仍由未迁移调用方和固定测试样本使用，生产不送回模型。四段仍用日常说法覆盖事件；不要求内部名称原样出现。
- **收口焦点（2026-12-18，P3.5；2026-12-19 P4 起仅保留给旧路径）**：`buildFactSheet()` 仍产出 `closing_focus`，由实际事件、少量记录上下文（是否搜过、意图 mode/reason）计算。P4 载荷不送 `closing_focus`，④不再强制单独的收口/总结句，`closing_missing` 只对未迁移调用方生效；旧路径保留 `closing_focus` 与最后一句校验。`event_report` 仍不进模型载荷；P4 的 `event_conclusion` 进入载荷（剥离 `state`）。`search_return` 由旧收口逻辑保留。P4 校验改为：④首句必须落到实际事件；旧模板/旧状态句、句内换词重复、条件复述、③→④小句搬运、`没对上` 误判、mixed 关系写成“在收”或“别的类没有出现”、评价式总结句均判废。P4.1 再增：载荷先剔除析取事件中未被本次事实支持的支；事件首句不得整条照抄带“或者”的事件定义；④不得整句照抄 `mechanism.parts`（短于 12 字或属于事件本身的短语除外）；P4 不设字数下限，④可以只有一句。P4.2 增核心选择：当前核心为 C09 且 F5 为 main 事件时改选 F5，并同步 `event_report` 核心标记。P4.3 增输出收尾：F5 核心的 `readout[3]` 在通过校验后由代码补固定范围头“最近一次翻看里，”；原事件句不改，模型已写范围时不重复加，其它核心和未迁移路径不变。
- 推荐主画像叙述在 `summary.exposure_available=false` 时不得把"样本不够算分布"写成"主题识别不出"（`known_topic_ratio` 可能仍为 1）；这种叙述整句作废，由本地模板兜底，建议与推荐理由不受影响。
- **名字覆盖已废**：解读不再要求出现结论名（那会逼出术语标题段）；完整性改由"每条主结论一条依据 + 四步结构齐全"保证。2026-12-15 起生产事实单额外启用**结论契约**：它检查的是主结论语义和 findings 语义，不是内部结论名，因此不会把术语标题段带回来。
- `models_version` **仍是 `newlogic/v1`**：只增字段与改表述，未改既有字段含义；升版会打破 `tests/stream-analysis/server.test.js` 里写死的断言，而测试由用户维护。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `available` | boolean | 这次是否真的生成了可用的**解读** |
| `reason` | string | `ok / pending / insufficient / no_key / no_exit / failed / noncompliant / no_facts / no_claims / internal_off` |
| `analysis_state` | string \| 缺省 | 新增（2026-12-18）：`ok / insufficient / no_claims / no_main`；由服务端根据现有样本门槛先判定，和 `reason` 分开。没有模型 Key 的路径不提供此字段，避免把“未连接模型”盖成“数据不足” |
| `blockers` | `{code, text, count?, need?}[]` | 新增；`insufficient` 时说明差多少曝光或点开（`few_samples` / `few_opens`），`no_claims` / `no_main` 说明缺什么结论；模型可给 `no_claims` 只有旧客户端兼容用 |
| `pending` | boolean | 只有 `reason="pending"` 时为 `true`：**当前这张事实单**确有模型任务在跑，下一次轮询再来取 |
| `readout` | `string[]` | 说明：**正好四段**（①你实际做的 ②平台那边 ③对照 ④事件结论），**不含数字、不含口径词**；③ 只讲关系不下判断；P4 的④**第一句是实际事件**（无核心时至少一件 other_events；无事件时明确说没有），不再使用 optional / skim 状态句，可以只有一句，也不设字数下限，不强制单独的收口/总结句；P4 当前不把旧的情况类型机制送进模型，④只保留事件句；带“或者/或是”的事件载荷只保留本次事实支持的一支；机制原句复制与整条事件定义照抄由校验器兜底；旧调用方仍按旧状态/机制/收口校验；类目最多三个且 ④ 里不出现 |
| `evidence` | `{claim_id, text}[]` | 依据：每**条主结论 1 句**（支撑结论最多 2 句），**含精确数字**，数字必须来自该结论的 stat |
| `overview` | `{headline?, basis?}` | 概览：**⑤ 建议 + 一句理由**，**零数字**，本地组装不经模型；`direction` / `criteria` 永不产出；建议本身另见 `profile.advice` |
| `model` | `string \| null` | 实际产出这份结果的模型名 |
| `cached` | boolean | 是否命中缓存（事实单哈希 + 端点×模型身份） |
| `partial` | boolean | `true` 表示**有一段没通过措辞规则被略去**，但主结论全部点名、每条主结论都有依据（`reason="ok_partial"`）；`available` 仍为 `true`。少的是措辞不合规的那一段，不是结论 |
| `dropped` | `{where, why}[]` | **只进诊断**：哪一块被哪条规则丢掉。结论契约的 `conclusion_missing` / `finding_missing:<id>` / `conclusion_contradiction` / `closing_missing` 也在其中；P4.1 的 `event_definition_lead` / `mechanism_copy:<part>` 同样在此列出 |
| `coverage_missing` | `string[]` | **兼容字段，当前恒为空**（旧名字覆盖校验已废；结论契约另走 `dropped`） |
| `judgement_missing` | `string[]` | **兼容字段，当前恒为空**（同上） |
| `overview_ok` | boolean | 概览是否组装出来了（与解读可用性独立） |

规则：

- **没有 Key 就不工作**：`available:false` + `reason:"no_key"`，不生成任何模板句、不显示结构化数据；面板只显示「需要连接模型」和入口。
- **事实单是唯一输入**（`buildFactSheet(models, { conclusionContract: true })` 用于生产；`buildFactSheet(models)` 保持旧结构）：每条结论带 `name / statement / judgement（结论名 + 一句断言）/ fact / tier(main|support)`，每个 stat 是「动作 + 精确数字」；模型只能整串使用，不许换算、不许新增。
- **结论优先**（2026-12-15）：生产事实单带 `conclusions.verdict`（主类型/`none` 的用户语言主结论）与 `conclusions.findings`（`judgements.main` 的模型发现）。第④段第一句必须表达 `verdict.statement` 的状态；`findings` 必须在四段里以日常说法出现；不要求内部结论名原样出现，不恢复“名字+冒号”的标题段。
- **收口不靠通用句**（2026-12-18）：第④段最后一句还必须表达 `closing_focus.points` 中的事件/条件关系；这是对旧口令式收口的补丁，不新增第五段。`points` 用短事实点，模型自己组织语言。
- **概览不经模型**：建议是"建议"，不是分析。动作短语、原因短语、缺口方向与判据都在本地拼，既不会和解读打架，也不额外花钱。
- **校验器逐块裁决**（`expression/validate.js`）：解读不许有数字（类目名里的除外）、内部词、因果、替用户下判断、口径词（占比/条数/集中度/重合度/阈值/中位数）；结论契约不通过时记录 `conclusion_missing`、`finding_missing:<id>`、`conclusion_contradiction` 或 `closing_missing` 并重试；依据必须引用该结论自己的 stat、数字不许越界、`strength=on` 不许被说成「可能」；概览动作必须四选一、不许建议改计划。不合规**带逐段反馈重试**（解读最多 6 次，反馈里写明第几段、错在哪、原句是什么），仍不过就如实报 `noncompliant`，**不补模板句**；唯一的例外是 `partial`，但结论契约不通过不能走 `partial`。

- **数据不足不生成**（2026-12-18）：有 Key 时先按现有 `N_MIN`（20 条曝光）和 `ACC_MIN`（5 次点开）判断样本，不足、没有 claim、或没有主结论都直接返回，不启动模型；`analysis_state=insufficient` 时 `reason=insufficient` 仅用于“有 claim 但样本不足”，空库仍返回 `no_claims` 兼容旧客户端。前端按 `analysis_state` 显示“数据还不够”和 `blockers`，不再显示“正在生成”。
- **pending 归属**：有 Key、数据足够且确有可解读主结论时才进后台；最多等 300ms。running 任务按**事实单实质签名**去重，不允许另一张事实单的 running job 把当前请求挡成 pending；失败 60 秒内不重试。
- 只走 `src/server/ai.js` 唯一出口（`ai.rawChat`）：代理、超时、重试、缓存身份、用户凭据都由那条链路负责；`temperature` 由该出口固定为 0。

存储兼容增补：`mine.db` 新增 `goal_history(profile_id, version, effective_from, goal_text, intent_mode, goal_topics, exclusions, exploration_level, reduce_time, override, content_hash, updated_at, source)`，`CREATE TABLE IF NOT EXISTS`、同 `content_hash` 不重复写。每个用户保存版本保留一行；同一保存版本下异步主题识别完成后只更新该行的 `goal_topics/source/content_hash`，不追加新的版本（避免 `defer_analysis` 制造伪目标变更）。`GET /api/mine/export` 多出 `"kind":"goal_history"` 行；`GET /api/mine/status` 多出 `baseline_version` 与 `internal_layer`。

## 专业视角

策略版本由 [`POLICY_VERSION`](../src/features/perspectives/config.js)标识，当前为 `perspectives-2026-12-14-progressive`。缓存、自动门槛、来源和取消规则见[专业视角](PERSPECTIVES.md)。旧 `claim_id` 仅用于附加观点选择，事件资料不以作者认同为前提。

### 请求与错误

除 `/settings` 外，下列请求均用 `content_id` 或 `url` 定位已采集内容，二者同时传入时 `content_id` 优先；缺少有效定位返回 400，内容未入库返回 404 `NOT_FOUND`。模块停用时统一返回 `{ok:true,enabled:false}`。

| 方法和路径 | 请求 | 行为与响应 |
| --- | --- | --- |
| GET `/api/perspectives` | 查询参数 `content_id` 或 `url` | 严格只读，不抽取、不检索。无轮次时 `status:"idle"`；返回 `roles`、`recommended_role`、`fallback`、`auto_enabled`、`paused` 及可用轮次 |
| POST `/api/perspectives` | `{content_id\|url, scope?:"core"\|"experts", run_id?, role_ids?, event_id?, claim_id?, with_expert?, force?, consumer_id?}` | 默认 `core`，立即返回快照。`with_expert:true` 在核心完成且资料足够时衔接一张专业卡。`experts` 需有效核心 `run_id`，只评价该轮事件资料，不重新搜索 |
| POST `/api/perspectives/auto` | `{content_id\|url, foreground, watched_s, role_id?, consumer_id?}` | 独立自动门控。观看秒数取前端值与已入库区间并集秒数的较小值；返回快照及 `automatic:{state,scheduled,remaining,next_at,watched_s,chars}`。关闭自动时返回当前快照与 `auto_enabled:false` |
| GET `/api/perspectives/settings` | 无需视频标识 | 返回 `enabled`，模块启用时另返回 `auto_enabled`，不触发检索或分析 |
| POST `/api/perspectives/settings` | `{auto_enabled:boolean}` | 桌面端与扩展共用 `config.perspectives_auto_enabled`，清空数据保留开关。已有选择优先于启动默认值；关闭后在途任务可完成 |
| POST `/api/perspectives/cancel` | `{content_id\|url, run_id?, consumer_id?}` | 返回 `{ok,cancelled}`。仅释放本消费者，最后一个消费者离开才取消共享任务，重复请求不重复取消 |
| POST `/api/perspectives/feedback` | `{content_id\|url, run_id, kind, role_id?}` | `kind` 为 `wrong_quote / already_explained / irrelevant / unsupported / less_role`；校验轮次归属及可选角色，成功返回 `{ok:true}`，不修改全局判断门槛 |

`role_ids` 必须是固定注册表中的角色数组，至多一项；自动请求使用单数 `role_id`。`consumer_id` 接受 1–100 个字母、数字、下划线或连字符，缺省或非法时按 `manual` 处理。同内容在途请求复用任务并登记消费者。

| HTTP 状态 / 错误码 | 条件 |
| --- | --- |
| 400 `BAD_REQUEST` | `scope`、角色、自动开关或反馈对象/类型非法 |
| 409 `CORE_REQUIRED` | 专业卡请求的核心轮次不属于当前内容、策略过期、超过缓存期限，或无可用事件事实资料 |
| 429 `BUSY` | 不同内容的在途分析已达服务上限（当前 2 个） |

全局暂停时不新建分析任务，返回当前快照与 `paused:true`；只读、取消、反馈和设置仍有各自处理路径。自动未达门槛通常返回 HTTP 200，由 `automatic.state` 区分 `background / waiting_playback / waiting_material / waiting_new_material / cooldown / daily_limit / running` 等状态；不能将其当作任务失败。

### 轮次与结果字段

| 字段 | 当前含义 |
| --- | --- |
| `run_id / content_id / input_hash / policy_version / source_policy_version` | 轮次身份、固定输入与策略版本 |
| `status` | 已存轮次通常为 `running / done / partial / degraded / cancelled`；重启后无对应在途任务的 `running/queued` 在读取时标为 `interrupted` |
| `stage / core_status / expert_status / result_version` | 阶段（含专业视角自动修正阶段 `revise`）与核心/专业卡各自状态；持久化更新递增结果版本 |
| `eligibility / assessment / summary / reason_codes` | 适用性、事件资料状态、说明与失败原因。`assessment:"event_context"` 仅表示有事件补充资料，不是事实核验档位 |
| `event / events / requested_event_id` | 本轮所选事件、合法候选与显式选择；事件含 `id/entity/action/kind/anchors/qualifiers/queries/input_basis`。新事件身份按主体、行动、类别和限定排序生成；`input_basis` 是 `observed_excerpt/metadata_only` |
| `context[]` | `{kind,label,text,status,evidence:[{source_id,quote}],at,novelty}`。`kind` 为 `background/timeline/stakeholders/response/impact`，`status` 为 `reported/party_statement/disputed/general_context`。`text` 是来源逐字引文；`at` 只取时间线引文中明确的发生日期，否则为 null。`novelty` 为 `new/covered/uncertain/uncompared`，旧记录无此字段，不标为新增 |
| `video_facts[]` | 同事件已观测字幕锚点，最多24条 `{quote,attitude,t_ms,end_ms}`。时间是原文所在片段的范围，不表示原句逐字对时。新一轮同事件可复用 |
| `viewpoints[] / viewpoint_status` | 真实公开观点的 `{speaker,quote,relation,source_id}`，关系为 `disagrees/conditional_support/different_priority`；查询状态为 `not_applicable/complete/unavailable`，`complete` 不表示找到了观点 |
| `coverage / open_questions` | `{covered,missing,search_complete}` 及缺失方面的待查问题。通用背景不算已覆盖的事件维度 |
| `claim / claims / claim_assessment / angles` | 兼容观点及可选的具体原句局限分析，与事件补充及事实核验档位分开 |
| `evidence / evidence_basis / observed` | 入选来源、当前 `search_snippet` 依据及实际输入快照。`observed.passages` 的定位用 `t_ms`（毫秒） |
| `references[]` | 每批检索后更新的相关搜索摘要，按相关度排序并去重。标题检索项标记 `from_title:true`。独立的 `source_id` 可用于引用材料范围内的专业解读 |
| `overview[]` | 事件综述段落 `{text,evidence:[{source_id,quote}]}`，只发布经逐字引文验证及独立段落复核的内容；同轮角色切换复用。无通过段落时仅显示初步资料。 |
| `expert_cards / expert_cache / role_ids / role_versions` | 一次最多展示一张专业卡，按角色和模板版本缓存。`reference_scope` 为 `matched_event` 或 `title_only` |
| `expert_available / expert_notes / note_source_id` | 可否启动专业解读、按角色提供的初步提示及其出处。优先使用已匹配事件的引文，其次使用 1–3 档相关摘要；无合格材料时不提供提示 |
| `expert_failure_kind / expert_notice` | 专业视角失败（`expert_status:"degraded"` 且无卡片）时的分类（`insufficient_evidence` 或 `model_error`）与可读说明；成功或进行中为 `null` |
| `requests / model / elapsed_ms / core_elapsed_ms` | `{model_calls,model,search}` 分别为逻辑模型调用数、实际模型请求数、实际外部检索数；耗时包括排队，核心耗时在衔接专业阶段时另存 |
| `trigger / checked_at / created_at / updated_at` | 自动或手动触发、资料检查与轮次存储时间 |
| `stale / cached / previous_result / cached_result` | 按需返回的过期标记、缓存命中、此前可用资料，以及持久化成功缓存（仅在后续对应模块/角色真正成功后替换，刷新页面或重启后仍可展示，全局清空时同步删除）。旧资料保留原范围，不冒充当前输入的结果 |

GET 的 `fallback` 为 `{title,topics,event_options,excerpt,excerpt_at,chars,watched_s,questions,basis,note}`；`topics` 最多三条来自标题的未核实线索。多条标题线索另提供最多六个 `event_options` 的 `{id,title}`，可把其 `id` 作为 `event_id` 提交；服务端用当前视频标题验证并独立分析所选标题，不将外部资料标为视频未提及。`auto_policy.first_watch_s` 是前端开始同步观看门槛用的最少媒体秒，是否分析仍由服务端判定。任务进入检索阶段即可读取初步 `event`，不必等核心完成。`roles[]` 含 `id/title/version/questions`。

专业卡保留 `role_id/focus/recognizes/facts/analysis/evaluation/tradeoff/conditions/uncertainty/question`。`facts[]` 每项有 `{text,evidence:[{source_id,quote}]}`；`analysis[]` 与 `evaluation` 的 `basis_fact_indices` 是**本卡事实数组从 0 开始的下标**。评价另有 `value_premises/assumptions`；没有有效事实引用的评价被丢弃，整卡还须通过复核，不能只凭专业角色名生成判断。

### 存储、导出与恢复

复用主 SQLite 连接，兼容新增 `perspective_runs(run_id,content_id,updated_at,record)` 与 `perspective_feedback(id,content_id,run_id,at,record)`。`record` 保存结果 JSON 和证据快照；轮次每视频最多 12 条、全局最多 1000 条，反馈最多 1000 条。`/api/export` 使用 `type:"perspective_run" / "perspective_feedback"`，`--replay` 支持读回，`/api/reset` 清空。

自动指纹与次数另存已有的 `config.perspectives_auto`，最多最近 200 个内容，重启保留、清空时删除；“自动进度不新增表”不代表整个模块没有轮次表。清空前取消任务并切换任务代次，防止迟到结果写回。检索持久缓存共享，在途请求使用轮次隔离键，取消专业视角不取消事实核验。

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

**桌面端托管运行态（可选，需环境变量 `APP_ADMIN_TOKEN` ≥16 字符）。**
- 未设置 `APP_ADMIN_TOKEN`（如命令行 `npm start`）时，完全走上述 `credentials.sqlite` 与配对流程，`/api/internal/*` 不注册。
- 设置 `APP_ADMIN_TOKEN` 时，`POST /api/local-credentials` 的 `status` 返回只读托管状态 `{ managed_by_app: true, runtime_mode, account, providers }` 且不生成配对码，其余写入动作返回 `403 managed_by_app`。
- 开放仅限本机回环、拒绝任何 `Origin` 请求头、并以 `timingSafeEqual` 校验 `X-AI-Watcher-Admin-Token` 的两个内部接口：
  - `POST /api/internal/runtime-config`：接收 `{ mode: "relay"|"byok"|"offline", model?, search?, account?, deepseekSearchEnabled?, jevEnabled? }` 写入进程内存覆盖层（不落盘、不回显、不进日志），立即触发 `ai.refresh()`、`search.refresh()` 与 `jev.refresh()`。`jevEnabled: true` 且 relay 的 `search.baseUrl` 以 `/v1/web-search` 结尾时，派生 `jev` 地址为同前缀 `/v1/jev/systemone` 并复用同一会话令牌；BYOK 且 search 有 key 时复用博查 Key 直连官方 Jev；offline 关闭 Jev。
  - `POST /api/internal/test-connection`：测试当前生效配置或请求体传入的草稿 `{ model?, search? }`，返回 `{ ok: true, model, search, supplement }`。`supplement` 在 BYOK 补查草稿、relay 登录配置（`deepseekSearchEnabled`）或当前生效配置能解出补查密钥时实测 DeepSeek 补查，否则为 `null`。模型测连对 401 返回 `auth_failed`、403 返回 `quota_exhausted`。

**生效与归属。** 服务和检索都在**每次实际发请求前**按用户与服务读库并按需解密，不缓存 Key；更新时地址、模型、Key、版本在同一事务提交，失败保留旧配置；已发出的请求用原配置完成，之后的重试按最新版本重建请求。模型相关缓存键并入规范化端点与模型名（`chat-completions|<base_url>|<model>`）及各自规则版本，缓存标识不含明文 Key；缺少端点身份的旧缓存只在默认真实端点与默认模型下复用。兼容服务只提供标准 token 用量时如实记录；没有对应定价时费用按未知处理。

## 本机用量与检索额度

**账本隔离与日切口径。** 本地服务在同数据目录下维护独立 SQLite 文件 `usage.db`（WAL），建表 `usage_daily(day, kind, feature, provider, model, requests, cache_hits, prompt_cache_hit_tokens, prompt_cache_miss_tokens, completion_tokens, updated_at)`，主键为 `(day, kind, feature, provider, model)`。`kind` 取 `llm | search`；`feature` 取 `label | verify | perspectives | narrative | stream_analysis | other`。仅存请求次数与 Token 数值聚合，不记录视频标题、URL、查询词或密钥。日切时区统一为北京时间 `Asia/Shanghai`（`search.js` 的每日计数与配额闸门同步使用北京时间日切）。`POST /api/reset` 不清空 `usage.db`，并保留 `config.search_daily_budget`。

**语义兜底（Bocha Jev）。** `createBochaJev` 与检索同属 `src/server/search.js` 唯一外部请求出口：BYOK 复用博查 Key 直连 `https://jev.bocha.cn/v1/systemone`，登录中转站经 `POST /v1/jev/systemone`（会话 Bearer 鉴权、独立 `RATE_LIMIT_JEV_RPM` 限流、`BOCHA_JEV_ENABLED=0` 可关闭；上游错误/超时/非法响应退款且不透传上游正文）。`GET /v1/me` 增补 `jev_enabled: boolean` 与 `jev_count_today: number`；旧中转站缺少字段时客户端关闭 Jev。客户端超时 2500ms、连续失败进入短冷却熔断、成功结果按内容指纹缓存到 `jev-cache.jsonl`，失败不缓存；环境变量 `BOCHA_JEV_ENABLED=0` 强制关闭。事实核验只在 Tier 1/2 来源的 `subject_mismatch` 或 `partial_coverage` 兜底点调用，参数与阈值见[核验规范](VERIFY-SPEC.md#bocha-jev-语义兜底2026-12-19阈值-085)，绝不传视频标题。

**检索与补查。** 本机 `/api/status` 中 `search.budget` 为两家共享额度，`search.supplement` 描述第二家的可用状态。受保护的桌面运行时配置在个人模式可传 `supplement.key`，在登录模式只传 `deepseekSearchEnabled` 和原有登录配置。个人搜索密钥通过桌面 safeStorage 保存，不扩展原配对表单服务种类。测试连接的返回值新增可空 `supplement`，各项均不返回密钥。服务商级熔断：`auth_failed` 1 小时、`rate_limited` 1 分钟；`quota_exhausted`（403/402 余额不足）不设熔断，充值或过 0 点后下一次调用即可重试。登录端契约见 [relay 说明](../relay/README.md)。

**共享每日检索上限。** 用户的每日上限设置持久化于主库 `config.search_daily_budget`（合法值：`0` 表示不设限制，或 `1 ~ 100000` 的整数；不能小于 `0`）。启动时优先级为：`config.search_daily_budget` > `SEARCH_DAILY_BUDGET` 环境变量 > 默认值 `1000`。通过 `search.setDailyBudget(limit)` 热更新，修改后即时生效且无需重启服务。

| 方法和路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /api/usage` | 查询参数 `days?`（`1 ~ 90` 整数，默认 `7`；非法返回 `400 BAD_REQUEST`） | `{ ok:true, timezone:"Asia/Shanghai", days, today, totals, daily, by_feature, by_feature_today, budget:{day, used, limit, unlimited, source, provider, mode, budget_blocked}, settings:{search_daily_budget} }` |
| `POST /api/usage/settings` | `{ search_daily_budget: number }`（`0 ~ 100000` 整数，负数/小数/字符串/超限返回 `400 BAD_REQUEST`） | 持久化并热更新检索上限，返回 `{ ok:true, settings:{search_daily_budget}, budget }` |

## 本地语音增强（可选）

**数据库兼容增补。** `transcript_segments` 新增 `source TEXT DEFAULT 'cc'`（旧库打开时自动 `ALTER TABLE` 迁移）。`upsertSegments` 按 `seg.source ?? meta.source` 写入 `"cc"` 或 `"asr"`；同 `(content_id, t_ms)` 发生冲突时，**官方 `"cc"` 永不被 `"asr"` 覆盖**，而 `"cc"` 可覆盖同时间戳 `"asr"`。`rowToSegment` 增补 `source: "cc" | "asr"`；`/api/ingest` 的 `transcript` 返回对象仍保持 `{ stored, segments, watched_s }`。`source: "asr"` 上报时带 `subtitle_seen: false`，不把 `watch_coverage.subtitle_seen` 置为 `true`。

**内存播放状态与状态同步（不落库）。**
- `POST /api/playback-state`：扩展仅在**前台可见的 B 站视频页**按 1s 心跳上报，或状态突变（切到后台/暂停/切视频/离开视频页）时上报一次 paused/不可见状态；隐藏标签页与首页/搜索页不持续上报。上报 `{ tab_id, tab_active, session_id, url, bvid, part_key, title, current_time, duration_s, playback_rate, paused, muted, visible, has_cc_subtitle, audible_tabs, at }`，服务端按 `tab_id` 分标签页仅保存在内存中（每项 TTL 6000ms，全局暂停或重置时清空），不写入 SQLite。`getPlaybackState()` 只在前台可见（`tab_active !== false`、`visible !== false`）且带 `bvid` 的视频状态里选择：播放中的优先，其次取最近一条（暂停时供门控停止 ASR）；隐藏标签页、非视频页的状态不参与，旧的无 `tab_id` 上报仍按单槽兼容。`part_key` 由服务端按 `url` 规范化计算（多分 P 标识），桌面端 ASR 会话与切分判断使用它。
- `POST /api/internal/asr-sync`（仅桌面端托管模式 `APP_ADMIN_TOKEN`，本机回环 + 拒绝 `Origin`）：桌面端上报 `{ installed, enabled, running, state, reason, bvid, segments_count }`，返回 `{ ok:true, paused, playback_state, asr }`。
- `GET /api/status`：桌面端托管模式下兼容增补 `asr: { installed, enabled, running, state, reason, bvid, segments_count, updated_at }`（非托管命令行模式下省略）。
- `GET /api/verify`（含 `?peek=1`）：`transcript` 对象兼容增补 `has_asr: boolean`、`asr_segments: number`、`cc_segments: number`。
- `GET /api/perspectives` 与 `POST /api/perspectives`（含 `/auto`）：兼容增补 `transcript: { segments, chars, has_asr, asr_segments, cc_segments }`、`observed.has_asr`（及 `asr_segments`、`cc_segments`），桌面端托管模式下并附带 `asr` 运行态。

**Relay 开源增强包静态分发（可选）。** 当服务端配置 `RELAY_ASR_DIR` 时，开放以下公开只读接口（未配置时返回 `404 asr_assets_disabled`）：
- `GET / HEAD /v1/assets/asr/manifest.json`：返回开源组件清单及各平台归档的 `version / filename / format / size_bytes / sha256`。
- `GET / HEAD /v1/assets/asr/<filename>`：支持 `Accept-Ranges: bytes` 与单段 `Range` `206 Partial Content` 断点续传（非法 Range 返回 `416`，越界/非法文件名返回 `400/403/404`）。

## 模型可用性与额度同步（兼容增补，2026-12-20）

- `GET /api/status` 的 `ai` 对象兼容增补 `availability`：
  `{ state: "ok" | "quota_exhausted" | "account_disabled", since: number | null, resets_at: number | null, source: "none" | "passive" | "desktop" }`。
  - `passive`：`src/server/ai.js` 在任意模型请求收到 HTTP `402`，或 HTTP `403` 且响应 JSON `error.code` 为 `quota_exhausted` / `user_disabled` 时置位；不记录或转发上游错误正文；后续模型请求返回 2xx、跨过北京时间 `00:00` 或调用 `clearAvailability()` 时清除。
  - `desktop`：桌面端通过受保护内部接口主动推送。
- `POST /api/internal/quota-sync`（仅桌面端托管模式 `APP_ADMIN_TOKEN`，本机回环 + 拒绝 `Origin`）：请求体 `{ state: "ok" | "quota_exhausted" | "account_disabled" }`（不传余额、令牌或账号信息），返回 `{ ok: true, availability }`。推送 `ok` 会同时清除此前被动记录的状态；`POST /api/internal/runtime-config` 切换运行模式或账号配置时自动重置为 `ok`。
