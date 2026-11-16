# 多视角发现 · 实施规划书（PERSPECTIVES-SPEC）

> 版本：v1（2026-11-16）。本文是**可直接交给编程模型实施**的规格说明，
> 设计依据 `docs/PLAN-PERSPECTIVES.md`（v2，组内决定已并入）。
> 目标读者：实施本功能的编程模型/开发者。**先读本文"§0 铁律"，再按 §6 任务清单顺序实施。**

## 0. 铁律（违反任何一条即为不合格）

1. `src/core/**` 只写**纯函数**：无 I/O、不读系统时钟（`now` 一律是参数）、无 console、无网络。输入顺序打乱输出必须逐字节一致（排序要有确定性的 tie-break）。
2. **LLM 调用只能加在 `src/server/ai.js` 的 `createAI` 内部**（现有 `extractClaims` / `judgeStances` 同款模式），并纳入 `tests/server/llm-single-exit.test.js` 的单一出口断言。
3. **联网检索只能走 `src/server/search.js`**（已实现：`search(query)`，自带限速/缓存/额度/熔断/两家互备），不得新起 HTTP 客户端。新增 npm 依赖。
4. 扩展侧规则不变：**fetch 只能在 `extension/background.js`**；卡片/视频链接必须由服务端给出且带标题；扩展不得硬编码任何搜索地址。
5. 契约**只增不改**：不改任何现有表结构/字段语义；`SCHEMA_VERSION` 不变；现有全部测试**一条不红**。
6. 文案红线：`PERSPECTIVES.bannedWords` 里的词不得出现在我们生成的任何文案中（来源引述原文除外），单测遍历所有模板断言。
7. 无 key / 断网 / 检索不可用 / 模型降级时：**静默降级**——related 模式照常工作（它不联网），stance 模式落 `insufficient` 并写原因码，**界面永不显示报错或"暂无结果"占位**；降级结果**不写缓存**。
8. 不输出任何对视频的评价档位（无"片面/不完整"档）；不主动弹窗；不打开/浏览/播放其他视频；不抓网页正文。
9. 所有阈值集中在 `constants.js` 的 `PERSPECTIVES`，输出必须带 `thresholds_used` 原样披露。
10. 每个任务完成后跑 `node --test tests/` 确认零回归，再进下一个任务。

## 1. 功能概述

视频页（B 站）上，对资讯/观点/评测类内容：

- **stance 模式**（视频有明确立场）：事件框定（LLM）→ 最多 3 个"其他视角"假设 → 每假设 1 次网页检索 → 来源去重分级（复用）→ 逐来源立场判断（LLM）→ 纯函数判定 → 角度卡片 + 全貌说明 + 关联视频推荐。
- **related 模式**（无立场/框定失败/无 key）：纯本地，从窗口内 `page_context="video_related"` 且未被 `open`/`watch` 的内容中，按"与当前视频主题相近、但来源/角度不同"排序取 Top-N。

悬浮层放精华（一条最值得看的 + 一句全貌），抽屉放全部（卡片 + 说明 + 推荐列表）。

## 2. 现有代码复用清单（不得重写）

| 已有 | 位置 | 用途 |
| --- | --- | --- |
| `gateVerification` 模式 | `src/core/verify.js` | `gatePerspectives` 照抄结构（门控语义不同，见 §3.2） |
| `selectForJudgement(results, claim, options)` | `src/core/sources.js` | 来源去重+分级；传入 `{text, query}` 形对象即可复用 `tierFor` |
| `hostOf / tierOfHost / similarity` | `src/core/sources.js` | 卡片/链接处理 |
| `findBannedWord` | `src/core/verify-text.js` | 文案禁用词检查（已导出） |
| `createAI(options)` 内部模式：`xxxCacheKey / validateXxx / degraded 不写缓存` | `src/server/ai.js`（参考 `extractClaims` L327、`judgeStances` L362、`validateStances` L494） | 新增三个 LLM 函数照抄 |
| `createVerifier(deps)` 编排模式 | `src/server/verifier.js` | `createPerspectiver` 照抄：running Map 去重、`start/run/peek` 三态、幂等、单步失败不拖垮整体 |
| `search.search(query)` | `src/server/search.js` | 唯一检索出口 |
| store 模式（prepare 语句 + rowToXxx + reset 清理） | `src/server/store.js`（参考 verifications 表 L48/L107/L110/L114/L330/L347） | 新表照抄 |
| 路由注册 `add("GET", path, handler)` + `deps.xxx ?? {ok:true, enabled:false}` 降级 | `src/server/app.js` L479-489、L257-267 | 三个新路由照抄 |
| `renderVerdict` 固定文案模式 | `src/core/verify-text.js` | `renderCard/renderSummary` 照抄 |

## 3. 数据结构与常量

### 3.1 `constants.js` 追加（文件头部注释风格照抄现有段）

```js
// ---- 多视角发现（docs/PERSPECTIVES-SPEC.md；阈值待阶段 5 校准）----
export const PERSPECTIVES = Object.freeze({
  eligibleTypes: ["资讯", "观点", "评测"],   // 与 VERIFY 互补：观点类在此纳入
  eligibleTopics: ["news", "science", "tech", "study"],
  maxHypotheses: 3,
  maxQueryChars: 30,
  maxSubjectChars: 20,
  maxEventChars: 40,
  maxPositions: 3,
  whyMaxChars: 40,
  summaryMaxChars: 150,      // 抽屉全貌说明
  summaryLineChars: 40,      // 悬浮层截断
  maxVideoLinks: 3,
  feedbackMisrateLimit: 0.15,
  thresholds: Object.freeze({
    minIndependentSupport: 2,  // alternate_found：独立有效支持来源数
    minHighTier: 1,            // 且其中档位 ≤2 的来源至少这么多个
    maxJudgedSources: 6,       // 每个假设最多送去判断的来源数
    maxCardSources: 3,         // 卡片里展示的证据来源数
    maxRelatedLinks: 2,        // 卡片里档位 4 相关链接数
    staleDays: 365,
    cacheTtlMs: 7 * 86400000,  // 事件级缓存固定 TTL，不做热点检测
  }),
  relatedWeights: Object.freeze({ topic: 0.5, sourceDiversity: 0.3, novelty: 0.2 }),
  bannedWords: Object.freeze([
    "片面", "不全面", "不完整", "漏了", "真相", "你被误导", "其实",
    "虚假", "谣言", "错误", "造谣", "不实", "假的", "假新闻", "骗局", "欺骗",
  ]),
});
```

### 3.2 门控（`gatePerspectives`，`src/core/perspectives.js`）

返回 `{status, reason}`：`pending`（annotation.status === "pending"，照 VERIFY）/
`not_applicable`（content_type 是娱乐/vlog 或主题都不在 `eligibleTopics`；content_type 缺失时只按主题放行并在 reason 写明，照 VERIFY L26）/
`eligible`。

### 3.3 记录结构（`store` 新表 + `ContentItem.value_notes.perspectives`）

SQLite（照 verifications 表写法）：

```sql
CREATE TABLE IF NOT EXISTS perspectives (
  content_id TEXT PRIMARY KEY, mode TEXT, status TEXT,
  record TEXT, checked_at INTEGER, model TEXT);
CREATE TABLE IF NOT EXISTS perspective_events (
  frame_key TEXT PRIMARY KEY, record TEXT, checked_at INTEGER);
CREATE TABLE IF NOT EXISTS perspectives_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id TEXT, card_key TEXT, kind TEXT, at INTEGER);
```

`record`（JSON，结构即 `GET /api/perspectives` 的 body 主体）：

```json
{
  "mode": "stance|related",
  "status": "pending|running|done|not_applicable",
  "frame": {"subject":"","event":"","video_positions":[],"stance_clear":true},
  "summary": "string|null",
  "cards": [{"key":"h0","hypothesis":"","kind":"opposite|scope|stakeholder",
             "title":"代码模板改写","sources":[{"title","url","site","tier","quote","published_at"}],
             "related":[{"title","url","site"}],
             "counts":{"K":2,"independent":3},"checked_at":0}],
  "related_picks": [{"content_id":"","title":"","url":"","why":""}],
  "verdict_counts": {"alternate_found":1,"insufficient":2},
  "reason": "string|null",
  "thresholds_used": {},
  "degraded": false
}
```

## 4. 新增函数签名

### 4.1 `src/core/perspectives.js`（纯函数）

```js
export function gatePerspectives(item)
export function frameKey(frame)            // 规范化 subject|event（去空白、统一大小写），事件缓存键
export function isFreshEvent(entry, now, ttlMs)  // checked_at 在 TTL 内；降级结果不落库故无需排除
// hypotheses 校验：query 非空、≤maxQueryChars、无 URL、与 subject 或 event 有公共子串（≥2 字），
// 整条不满足即丢弃；video_positions 必须是来源文本的逐字子串（来源文本由调用方拼接传入）
export function validateFrame(raw, sourceText)
// 判定（镜像 aggregateVerdict 的接口与严格度）：
export function judgePerspectives({ hypotheses = [], judged = [], related = [],
  search = { ok: true }, judgeOk = true, now, checkedAt = null, thresholds } = {})
//  judged: 已去重、档位≤3、带 stance/quote 的来源（含 hypothesis_index）
//  每个假设输出 {key, verdict: "alternate_found"|"insufficient", reason, sources, related, counts, stale, checked_at}
//  reason 码：single_source / only_low_tier / no_relevant / no_sources / search_unavailable / judge_unavailable
//  alternate_found 条件（按序）：K ≥ minIndependentSupport 且档位≤2来源 ≥ minHighTier
export function pickCards(verdicts)        // 只取 alternate_found；排序：K 降序 → hypothesis 文本升序（确定性）
```

### 4.2 `src/core/related.js`（纯函数）

```js
// candidates: [{content_id,title,topics:[{t,w}],source_name,exposure_count}]
// 返回前 maxPicks 个（不足全取），排序确定性（score 相同 content_id 升序）：
// score = relatedWeights.topic * topicSim + relatedWeights.sourceDiversity * (source_name≠anchor?1:0)
//       + relatedWeights.novelty * 1/(1+exposure_count)
// topicSim：anchor 与候选主题集合的加权重合度 ∈[0,1]；候选 topics 为空 → 该项记 0（不剔除）
export function rankRelatedFor(anchor, candidates, options = {})
```

### 4.3 `src/core/perspectives-text.js`（纯函数，照 verify-text.js）

```js
export function renderCardTitle(frame)      // 代码模板："关于 {subject}，还有这些讨论"
export function renderCardBasis(counts)     // "仅基于检索到的 N 个来源的标题与摘要"
export function renderRelatedWhy(anchor, pick) // v1 模板句："和你刚看的同属「{topic label}」，但角度不同"（≤whyMaxChars）
```

### 4.4 `src/server/ai.js`（`createAI` 内部新增，均带 cacheKey + 校验 + degraded 不缓存）

```js
async function frameEvent({ title, desc, comments, segments })
//  → { frame, model, cached, degraded }；frame 结构见 §3.3 frame 字段 + hypotheses:[{query,kind}]
// 校验：kind ∈ opposite|scope|stakeholder；subject/event 长度上限；video_positions 与 hypotheses.query
// 逐字子串校验（对拼接的来源文本）→ 校验失败项丢弃，不补编。degraded → frame=null。
async function judgeHypotheses({ groups })
//  groups: [{hypothesis_index, sources:[{source_id,title,snippet,site,published_at}]}]（sources ≤6/组）
//  → { judgements:[{hypothesis_index, source_id, stance:"supports"|"irrelevant", quote}], model, cached, degraded }
// 校验照 validateStances：source_id 必须在输入内；supports 必须带 quote 且是该来源 title/snippet 逐字子串，否则降级 irrelevant。
async function summarizePerspectives({ subject, event, cards })
//  cards 为 pickCards 的输出；→ { summary, model, cached, degraded }
// 校验：非空、≤summaryMaxChars、不含 PERSPECTIVES.bannedWords（命中 → degraded=true 且 summary=null，调用方丢弃）
```

### 4.5 `src/server/perspectiver.js`（新文件，照 verifier.js 骨架）

```js
export function createPerspectiver(deps = {}) // deps: { store, ai, search?, now?, log?, ttlMs? }
// 必做：{ start(contentId, {force}), peek(contentId), run(contentId), isRunning(contentId) }
```

`run` 的流水线（每步失败 try/catch 单步隔离，照 verifier L200 注释的纪律）：

1. `item = store.getItem(contentId)`；`gate = gatePerspectives(item)`，非 eligible → 落库 `{status: gate.status, reason}`，结束。
2. `frameEvent` → `validateFrame`。`frame=null / stance_clear=false / 有效 hypotheses=0` → **转 related 模式**（§4.6-2），不消耗检索额度。
3. stance 模式逐假设：`key = frameKey(frame)`；事件缓存命中（`store.getPerspectiveEvent(key)` 且 `isFreshEvent`）→ 复用其 verdicts 数组（仍需按当前 `now` 重算 stale）；未命中 → `search.search(h.query)` → 0 结果/不可用 → 该假设 `insufficient`（原因码照 §4.1）→ `selectForJudgement(results, {text: h.query, query: h.query})` → `ai.judgeHypotheses` → `judgePerspectives` → 全部假设完成后**整条流水线结果写入事件缓存**（`store.upsertPerspectiveEvent`，降级/检索不可用时不写）。
4. `cards = pickCards(verdicts)`；`cards.length > 0` 时 `summarizePerspectives`（summary 为 null 时界面只显示卡片，照常落库）。
5. **关联视频推荐（两种模式都要算）**：候选 = `store.getRelatedCandidates(contentId, { now, windowMs })`（窗口 = 近 `WINDOW_DAYS`）→ `rankRelatedFor`；再并入检索结果中 `tierOfHost===4 且主机为视频站`（bilibili.com 等已在 `SOURCE_TIERS[4]`）的链接，去重后取前 `maxVideoLinks`，`why` 用 `renderRelatedWhy` 模板句。
6. 落库 `store.upsertPerspectives`，`status: "done"`，`checked_at = now()`。

`peek`：只读已存 record，返回 `{...record, peek: true}`，不调模型不检索（照 verifier L72）。
`start`：running 中 → `{status:"running"}`；已有 done 且未过期（`now - checked_at < ttlMs`）且非 force → `{status:"done"}`；否则后台 `run` 并立即返回 `{status:"running"}`。

### 4.6 `src/server/store.js` 新增方法

```js
upsertPerspectives(entry) / getPerspectives(contentId)
upsertPerspectiveEvent(frameKey, record, checkedAt) / getPerspectiveEvent(frameKey)
addPerspectiveFeedback({ content_id, card_key, kind }) / perspectiveMisrate(contentId?) // kind="not_relevant" 占比
// 窗口内 page_context='video_related'、同 profile、未被 open/watch 的内容，按 exposure 次数聚合：
getRelatedCandidates(anchorContentId, { now, windowMs, limit })
// reset() 同步清理三张新表（照 clearVerifications）
```

注意：曝光记录不含"出现在哪个视频页下"，故候选池是全窗口的相关流未点开内容，相似度由 `rankRelatedFor` 计算（此口径写进 record.reason 无需，但要在代码注释和本文保持一致）。

### 4.7 `src/server/app.js` 路由（L479-489 注册区追加）

```js
add("POST", "/api/perspectives", handlePerspectivesStart);   // body {content_id, force?}
add("GET", "/api/perspectives", handlePerspectives);          // ?content_id=&peek=1（默认 peek）
add("POST", "/api/perspectives/feedback", handlePerspectivesFeedback);
```

`deps.perspectiver` 未注入时一律 `{ok:true, enabled:false, reason:"多视角模块未启用"}`（照 verifier L261）。`main.js` 照 verifier 的装配方式注入 `createPerspectiver({store, ai, search, log})`。

### 4.8 `src/core/index.js` 追加导出

```js
export { gatePerspectives, frameKey, validateFrame, judgePerspectives, pickCards } from "./perspectives.js";
export { rankRelatedFor } from "./related.js";
export { renderCardTitle, renderCardBasis, renderRelatedWhy } from "./perspectives-text.js";
```

## 5. 文案模板（全部代码拼装，模型只写 summary）

- 卡片标题：`renderCardTitle`（"关于 {subject}，还有这些讨论"）。
- 卡片依据行：`来源：{site} · {title}（链接）· {published_at} ·「{quote}」`，后接 `renderCardBasis`（"仅基于检索到的 N 个来源的标题与摘要；检索时间 {checked_at}"）。
- 时效：来源全部早于 `staleDays` → 追加"来源较旧，情况可能已变化"。
- 悬浮层：`summary` 截断到 `summaryLineChars` + "展开看全部"；推荐条 = `title` + `why`。
- 静默规则：`insufficient` 不出卡片不出占位；related 模式无候选时整个分区不渲染。

## 6. 任务清单（按序实施，每步跑 `node --test tests/`）

| # | 任务 | 交付 | 新增测试 |
| --- | --- | --- | --- |
| T1 | `constants.js` 加 `PERSPECTIVES`；`core/index.js` 导出 | — | 常量完整性（引用即存在） |
| T2 | `core/perspectives.js`：`gatePerspectives / frameKey / validateFrame / judgePerspectives / pickCards` + `core/perspectives-text.js` 三模板 | 纯函数 | `tests/core/perspectives.test.js`：门控正反例；子串校验（发明立场被拒）；判定正反例（K≥2+高档→found；K=1→single_source；全档 3→only_low_tier；search 不可用→search_unavailable；judgeOk=false→judge_unavailable）；模板零禁用词（遍历断言）；**打乱输入顺序输出一致** |
| T3 | `core/related.js`：`rankRelatedFor` | 纯函数 | `tests/core/related.test.js`：主题相近优先、同来源降权、exposure_count 新颖度、同分按 content_id、空 topics 不剔除 |
| T4 | `store.js` 三表五法 + `reset()` 清理；`getRelatedCandidates` SQL | 落库 | `tests/server/perspectives-store.test.js`：写入读出、重启不丢、reset 清空、候选 SQL 正确（造曝光+行为数据） |
| T5 | `ai.js`：`frameEvent / judgeHypotheses / summarizePerspectives` + 各自 cacheKey/校验；**扩展 `llm-single-exit` 测试纳入新函数** | LLM 层 | `tests/server/ai-perspectives.test.js`：degraded 不发请求不写缓存；校验非法字段丢弃；quote 非子串降级；summary 命中禁用词 → null；缓存命中零请求 |
| T6 | `perspectiver.js` 编排 + `main.js` 装配 | 服务层 | `tests/server/perspectives.test.js`：fake deps 全链路（gate→frame→检索→判断→聚合→落库）；无 key 走 related 降级；事件缓存命中 0 检索；并发 start 只跑一次；单假设失败不拖垮其余 |
| T7 | `app.js` 三路由 | HTTP | 路由契约（未注入→enabled:false；幂等；feedback 落库） |
| T8 | 扩展 UI：抽屉新增「这件事的其他角度」分区 + 悬浮层精华（一条推荐 + 截断 summary），数据来自 `GET /api/perspectives`（默认 peek）；`node --check` 所有改过的扩展文件 | 前端 | 扩展静态检查 `tools/check-extension.mjs` 不回归；手动验收走 `npm run chrome` + `npm run demo` |
| T9 | 文档收口：`docs/CONTRACT.md` 末尾加 v1.2 节（新路由+新表+口径）；`README.md` 命令表不动（无新命令） | 文档 | — |

T8 之前的所有任务**不依赖浏览器**，可离线完成与验证。

## 7. 验收标准

1. `node --test tests/` 全绿且**零回归**（含既有 364 条）。
2. `node tools/check-extension.mjs` 通过。
3. `npm run demo` 下：related 模式可用（合成库有相关流曝光）；无 key 时 stance 请求不出现、界面无报错。
4. `npm start` + 真机（有 key）：看一条观点类视频 30 秒后，`GET /api/perspectives?content_id=...` 返回 `done`；卡片每条来源可点开、带标题；文案不含禁用词。
5. 成本抽测：同一事件第二个视频触发时，检索请求数 = 0（事件缓存命中）；重复 `start` 不重复跑。

## 8. 明确不做（本期）

跨家补问第二引擎（`insufficient` 直接落原因码，留作后续）；
AI 为关联视频写 `why`（v1 用模板句）；抓网页正文；主动弹窗；
"片面/不完整"评价档位；热点检测；多平台。勿超范围实现。
