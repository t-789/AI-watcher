# 架构说明（AI Watcher 功能 demo）

> 本文描述**已实现**的东西。规划书 `ignore/initial_plan.md` 描述的是完整课程项目；本 demo 只做其中一条可跑通的技术路线：**在用户刷 B 站时采集"看得见的推荐内容" → 归一化落库 → 确定性统计 + AI 打标 → 悬浮窗里给出兴趣画像与可执行建议**。

## 1. 一句话边界

只读用户屏幕上本来就看得见的文字（标题、UP 主、时长、播放量、简介、热评，以及用户自己打开字幕后播放器此刻显示的那一句），**不取字幕文件、不读音视频流、不拦截网络、不调平台内部接口、不做任何账号操作**；平台协议与风险见 `COMPLIANCE.md`；输出反推不等于平台内部画像，界面全程标注 `data_mode` 与样本量。

## 2. 五层，只有第一层与平台绑定

```
extension/content/capture.js  ─┐  ① 采集适配器（唯一平台相关）
src/adapters/bilibili/extract.js ┘     可见 DOM → 归一化观测
        │ chrome.runtime.sendMessage → background.js → fetch
        ▼
src/server/app.js  /api/ingest      ② 归一化契约（ContentItem / Exposure / Action，SCHEMA_VERSION=1）
        │
        ├── src/server/store.js      node:sqlite（WAL）+ JSONL 导出
        │
        ▼
src/core/**                       ③ 分析核心：纯函数，无 I/O、无网络、不读时钟
        │   ring.js 手写环形队列 · heap.js 手写小根堆 · metrics.js 熵/重复率/距离 · analyze.js 六条规则
        ▼
src/server/ai.js + labeler.js     ④ AI 层：DeepSeek 打标与叙述，内容哈希缓存，无 key 自动降级
        │
        ▼
extension/content/overlay.js      ⑤ 呈现层：Shadow DOM 可拖动悬浮球 + 侧边抽屉；verify-panel.js 挂载内容核验页
```

关键点：③ 只接受"记录 + goal + now"，**换设备/换平台不用改一行**；⑤ 只吃 JSON，换一个前端（手机 App、小程序、桌面端）不需要改分析逻辑。`extension/extract.js` 是指向 `src/adapters/bilibili/extract.js` 的符号链接，所以扩展与 node 测试用的是同一份抽取规则，不存在两份会漂移的实现。

## 3. 数据流与口径

1. **采集**：`capture.js` 用 MutationObserver + 1.5s 节流扫描，把当前页面的卡片（含 `rank`、`observed_at`）与用户行为（打开视频页 = `open`）打包成一次 `POST /api/ingest`。内容脚本不做归类、不生成 id。
2. **归一化**（服务端）：`content_id = sha1(platform + canonical_key)`；`canonicalizeUrl` 抹掉 `spm_id_from`/`vd_source`/`#reply` 等追踪参数，同一视频不同入口归并。曝光去重口径：同一 `(session_id, page_context)` + 同一 canonical url = 同一次访问（滚动重复上报自动去重）；url 变化或新会话才算新曝光 —— 这样"重复曝光率"才真的在数重复。
3. **视频页的 `page` 字段只补全元信息**（简介、热评，作为打标素材），不计曝光；用户点进视频这件事通过 `action: open` 记到行为侧。曝光 = 推荐流里刷到，行为 = 用户主动点开，两者分开正是三画像的前提。
4. **打标**：只把 `title / desc 前 300 字 / author / 前 3 条评论 / duration` 发给 DeepSeek，返回主题（必须落在固定的 10 个主题里）、内容类型、标题党/情绪/信息密度、证据与时效评价、一句话摘要。逐字段校验，非法字段丢弃，绝不补编。
5. **统计**：`buildSnapshot` 分窗口（默认近 7 天，半开区间）计算曝光画像 `P`、行为画像 `U`、目标画像 `G`，以及 `D(U,P)`、`D(G,P)`、归一化熵、重复曝光率、单一来源占比、与前窗口的趋势差。
6. **呈现**：悬浮球显示采集条数和当前最集中主题，状态条悬停可见。统一抽屉包含「推荐观察」「内容核验」「用户设置」。近期记录与展开后的统计均来自画像快照；核验页使用核验接口；API 状态使用服务状态接口。

## 4. 分析核心：数据结构与复杂度

| 结构 | 用途 | 复杂度 | 对照验证 |
| --- | --- | --- | --- |
| `RingWindow`（手写环形队列 + 计数表） | 时间窗口内的曝光/行为，出窗逐键扣减，计数夹到非负 | 每条记录进出各一次，均摊 O(主题数)；空间 O(窗口内记录数) | 与"每次全量重扫窗口"逐步比对，10⁴ 条随机操作一致 |
| `topK`（手写小根堆） | 候选内容取 Top-K | 选择 O(C log k)，仅对最终 k 个结果排序 | 与全排序前 k 比对，10³ 组随机用例（含 k=0 / k>C / 同分）一致 |
| 倒排式主题索引（基于 Map 集合） | 主题 → 内容集合的检索 | 构建/查询 O(命中集合总长) | 由 metrics 的按主题聚合覆盖 |

差分测试抓出过两个真实 bug（`_grow()` 绕回后扩容打乱时序、`siftUp`/`siftDown` 比较方向反了建成大根堆），两者现在都有回归用例。

## 5. 六条提醒规则与阈值

规则（全部在 `src/core/analyze.js`，阈值在 `src/core/constants.js`）：

| rule_id | 触发条件 | 门槛（演示校准值） |
| --- | --- | --- |
| `output_concentration` | 曝光主题归一化熵 < 0.45 | 曝光 ≥ 20 且已知主题占比 ≥ 0.6 |
| `goal_gap` | `D(G,P)` > 0.30 | 同上 + 用户已设置目标 |
| `behavior_gap` | `D(U,P)` > 0.30 **且** 某主题 `P-U` > 0.20 | 行为样本 ≥ 10 |
| `repeat_heavy` | 重复曝光率 > 0.35 | 曝光 ≥ 20 |
| `source_concentration` | 最大单一来源占比 > 0.40 | 曝光 ≥ 20 |
| `narrowing` | 熵较前窗口下降 > 0.10 且来源更集中 | 前窗口同样达标 |

门槛不满足时不触发，并在 `notes` 里写清缺什么（曝光数、已知主题比例、行为条数、有无目标、前窗是否达标）。**没有证据就不下结论**，这是整个项目的口径底线。接口通过 `alerts[].thresholds_used` 提供原始规则参数，界面展示提醒结论及其依据。

这些阈值按演示会话的样本量校准。具体值见上表与 `alerts[].thresholds_used`，用户可在统计依据里查看实际样本、结果及适用范围。

## 5.1 用户目标 G 怎么来的

自然语言 + 意图模式 → **AI 结构化**（`structureGoal`，只发目标原文/意图/10 个主题标签，不发浏览数据）→ 严格校验（主题必须在表内、权重 ∈(0,1]、≤4 个、归一化）→ 失败退回**关键词兜底** → 最后统一过一遍 `applyRelaxIntent` 确定性兜底。

`applyRelaxIntent` 解决的是一个真实缺陷：用户写"在课余时间放松身心，顺便学点小知识、了解时事"，只靠关键词会把目标压成 `{news:1}`，"放松"被判为 0，于是 `D(G,P)` 把"你其实就在放松"算成偏差。现在命中 relax 意图或放松类词时，给 game/anime/film_tv 注入合计 **0.4**（组内 5:3:2），其余主题整体缩放到 0.6 并保留，再归一化。两种来源（AI / 关键词）之后都要过这一步，不依赖模型是否听话。

## 5.2 "可以点开看看"的推荐是怎么排的

候选池只来自**已经在库里的数据**，不发起任何新请求：窗口内出现过、但从未被 `open`/`watch` 的内容（含搜索页结果）。排序是纯函数 `rankRecommendations`：

```
score = 0.40·目标匹配(goal_topics ∩ 该视频主题)
      + 0.25·补空白(该主题在曝光 P 里占比越低越高)
      + 0.20·来源多样性(该 UP 主在 P 里占比越低越高)
      + 0.15·新颖度(曝光次数越少越高)
每选一条，同主题候选 ×0.6、同来源 ×0.7 后继续贪心；同分按 content_id 升序。
```

AI **只**为已定序的候选写一句 `why`（≤40 字），不得增删条目、不得改顺序、不得编造 URL；无 key 时 `why` 为 null，界面用 basis 生成模板句。

## 5.3 画像文案口径（2026-11-09 组内决定）

三画像与六条提醒保留，作**客观描述**："不评价用户"指不评价用户行为的好坏，分布与数字照常描述（`docs/DECISIONS.md` §2.1）。

- 只陈述分布与数字；`suggestion` 写成可选项（"如果想……，可以……"），不用命令式。
- 禁用短语表 `PROFILE_TONE.bannedPhrases`（`constants.js`）：如"沉迷""失控""浪费时间""信息茧房""你应该""别再""刻意"等。
- 我们自己写的六条提醒文案由单测锁住（`tests/core/alerts.test.js`）。
- 模型写的叙述 / 建议 / 推荐理由在 `ai.js` 校验：命中禁用短语的**整段丢弃、不改写**（规则 3）；叙述被丢弃时 labeler 用模板句并标 `degraded`，不写缓存。

## 5.4 观看时长的客观描述（2026-11-09，对应 DECISIONS Q5.5）

停留时长的阈值仍待真实数据校准（OPEN-QUESTIONS A3）。目前在「统计依据 → 观看」展示时长和口径，指标用于描述已记录的播放情况。

- **数据**：每次视频页访问（同一 `session_id` + `content_id`）一行 `watch_visits`，记**真的播放过的秒数**（与观看覆盖同一口径：拖动、暂停不计）和视频时长。来自字幕 / 覆盖上报（契约 §11），由服务端在入库时顺手写入。**打开后完全没有播放的访问不计入**。
- **"一段连续浏览"**：按访问开始时间排序，相邻两次间隔不超过 `DWELL.gapMs`（30 分钟，演示值）的算同一段；取最近一段。
- **描述的量**（窗口内与最近一段各一份）：视频数、播放不足 `DWELL.shortSeconds`（10 秒，演示值）的个数、播放秒数中位数、完播率中位数（时长未知的视频不参与）。用**中位数**而不是平均数：一个看完的长视频会把平均数拉高。
- **门槛**：窗口内少于 `DWELL.minVideos`（5）个视频时不描述，写明还差多少。
- **纯函数**：`src/core/dwell.js` 的 `describeDwell`，输入顺序打乱结果不变；没有任何访问记录时 `snapshot.dwell = null`（合成回放数据就是这种情况）。
- **已知局限**：后台标签页里继续播放也会计入；B 站的另一种"刷"——只在首页滚动、几乎不点开——没有播放记录，本节看不到。

## 6. AI 使用边界

- Key 从本机凭据库按次读取（§13）；启动日志只打端口/数据目录/`ai.mode`/模型名与最新端点，任何日志、响应、文件都不含 key。产品运行时不读环境变量取 Key。
- 无 key → `ai.mode="degraded"`：打标退化为关键词词典，叙述退化为模板句，标注状态写 `annotation.status="unknown", model="keywords"`，**不冒充 AI 结果**，也不写入 AI 缓存（等 key 补齐后应重打）。
- 缓存键 = `sha1(title|desc|comments[0..2])`，落 `data/ai-cache.jsonl`；命中零请求。成本随**唯一内容数**增长，而不是曝光数。
- 叙述只允许引用传入的证据 id，`evidence_ids` 不在证据集内的建议整条丢弃，最多 3 条。
- 画像统计、窗口更新、覆盖计算、排序全部由确定性代码完成；AI 只做标注草稿与文字表达。断网、无 key、模型报错时全流程仍可演示。

## 7. 确定性与回放

- `buildSnapshot` 不读系统时钟（`now` 是参数）、不读文件、不联网、无 console。同一份 JSONL + 同一 goal + 同一 now → 输出**逐字节一致**（`tests/core/determinism.test.js`，打乱输入顺序结果不变）。
- `fixtures/replay-14d.jsonl` 由固定种子 PRNG 生成（680 条曝光、1207 行、4 类行），重跑生成器与仓库文件逐字节相同。
- `npm run replay` 把合成日志灌进独立 db 并打印文本报告（窗口、主题分布、熵、重复率、来源集中度、alerts 清单），断网也能演示。

## 8. 与规划书的偏离（如实记录）

| 规划书 | 本 demo | 原因 |
| --- | --- | --- |
| 提醒门槛 50 曝光 / 80% 已知 / 10 条行为 | 20 / 60% / 10 | 单次会话规模小，否则永远不触发；标注为演示校准值 |
| 8—10 个一级主题（首周用样本确定） | 固定 10 个 + 词典 | demo 阶段先固定，避免每次演示口径漂移 |
| Web 界面四页 | 页面内悬浮球 + 侧边抽屉 | 用户明确要"刷视频时的悬浮窗"，抽屉按推荐观察、内容核验和用户设置组织 |
| P1 才做浏览器采集 | 采集是本 demo 的主线 | 用户要求的正是真实采集链路 |
| 事件维度覆盖 / 互补参考推荐 / 平台评测 | **未实现** | 需要人工维护参考池，不在本次范围；`facets` 字段留空占位 |

## 9. 测试与验证证据

- `node --test tests/core` → 103 pass（环形队列/堆/指标/六条规则正反例/目标解析/推荐排序/确定性/回放）。
- `node --test tests/server` → 88 pass（归一化与曝光去重、goal、profile、`CORE_UNAVAILABLE` 降级、无 key 降级、缓存命中、pause/export/reset、sqlite 重启不丢）。
- `npm test` → 196 pass / 0 fail（core 103 + server 88 + ext 5）。
- `node tools/check-extension.mjs` → 11/11 通过（manifest、单一事实来源、顶层不碰 document、fetch 只在 background 且带超时）。
- 刷新策略验收 `node tools/e2e/refresh-check.mjs` → 11/12（唯一未过：手动刷新后焦点不回输入框，内容不丢；已知瑕疵）。
- 真机验收 `node tools/e2e/acceptance.mjs` → **21/21 通过**：CDP 装载扩展（Chrome 156 已忽略 `--load-extension`）→ 真实 B 站 → 悬浮球渲染 / 曝光入库 / **真点击**后行为入库 / 抽屉六分区 / 目标结构化 / 快照可用 / 标注队列落定 / 叙述缓存命中 / 页面零未捕获错误 / 服务停机后悬浮球降级。截图与报告在 `ignore/temp/shots/`、`ignore/temp/e2e-report.json`。
- 行为样本门槛的独立补证 `node tools/e2e/behavior-session.mjs`：真实会话连续点开 10 个视频 → `behavior.available=true, sample_n=10, D(U,P)=0.2427, exposures=357, actions=19`。这条存在的原因见下。

## 9.1 一个必须讲清的口径：U 需要 10 个样本

`open` 与 `watch` 对"同一会话同一视频"合并成 1 个行为样本（避免一次观看被多个埋点累加成强兴趣），而 `THRESHOLDS.minBehavior = 10`。所以：

- 点 1—3 个视频、刷几分钟 → `behavior.available=false`，`D(U,P)=null`，界面显示"有效正向行为 N 条，低于门槛 10"。**这是刻意的"证据不足不下结论"，不是采集失败。**
- 连续点开 10 个不同视频 → 样本够，`D(U,P)` 正常给出（实测 10 个样本时 D=0.2427）。
- 合成回放（138 个行为样本）→ `D(U,P)=0.0877`，用于演示与对照。

验收时不要把"单会话 U 不可用"当成缺陷；判定标准是：**要么给出 D，要么显式说明还缺多少证据**。

## 10. 核验策略开关：legacy 与 agent（2026-11-16 已实现，未评测）

核验默认走 `legacy`（抽断言 → 每条断言一次检索 → 不确定时补问另一家服务商）。设置 `VERIFY_SEARCH_STRATEGY=agent` 才切到"先规划、再检索、按缺口有界补查一次"的链路，口径见 `VERIFY-SPEC.md` §16。

| 位置 | 职责 |
| --- | --- |
| `src/core/verify-plan.js`（新增） | 纯函数：计划结构、锚点与查询校验、缺口码、预算/期限、补查动作校验。无 I/O、不读时钟（`nowMs` 是参数）、无 console |
| `src/core/constants.js` 的 `VERIFY_PLAN` | 全部预算上限与期限集中在此，改这里要同步 VERIFY-SPEC §16 与诊断里的实际值 |
| `src/server/ai.js` | `planVerification`（抽取+问题+锚点+首个查询，一次逻辑调用）与 `refineSearchPlan`（补查动作）；仍是唯一 LLM 出口，提示词版本 `v1`，逐字段校验后按内容哈希缓存 |
| `src/server/search.js` | `search(query, {signal, maxRequests})`：调用方额度与取消信号；`notes.requests` 如实报告真正发出的外部请求数（备用链的兜底也算） |
| `src/server/verifier.js` | 编排：策略开关、轮次预算与总期限（到点 `AbortController` 取消在途请求）、合并去重、降级、`deferred` 有界累计、轮次诊断 |

三条边界：**模型只提问题与动作，能不能做由代码判**（越界动作落 `model_stop`）；**预算与期限在代码里执行**（兜底与改写共用同一份额度）；**两条策略的结论互不复用**（结论带 `strategy`，切回只影响新轮次，不删历史结论）。

## 11. 核验输入与候选去向的数据流（2026-11-18 已实现，未评测）

核验链路上新增两个**纯函数**模块，都放在 `src/core/`：无 I/O、不读系统时钟、无 console。`transcript-window.js` 只额外用了 `node:crypto` 的 `sha1` 做分段摘要，不碰网络、文件与时钟。

| 模块 | 职责 | 关键导出 |
| --- | --- | --- |
| `src/core/transcript-window.js`（新增） | 决定一轮送模型的分段清单，以及哪些新字幕真的被送出去 | `WINDOW_LIMITS`（`newChars: 3300`、`maxChars: 12000`）、`segmentKey(seg)`、`windowSegments({segments, processedKeys, retryKeys, limits})` |
| `src/core/claim-context.js`（新增） | 判断「这段引文讲的是不是同一个对象」，只看原文里能定位到的文字证据 | `ANCHOR_ROLES`、`normaliseAnchors`、`identityAnchors`、`scopeAnchors`、`sameIdentity`、`omittedBrandAlias`/`sameObjectStrict`、`hasMention`/`findMentions`/`siblingMentions`、`competingMentions`、`clauseBounds`/`clauseOf`、`scopeMatch`、`bindQuote` |

两处口径上的分界：`transcript-window.js` 只做「装得下多少」与「装了哪些」，不做业务判断；`claim-context.js` 只做「能不能证明是同一个对象」，证明不了就按不是同一对象处理（误报比漏报伤人）。

### 11.1 一轮核验的数据流

```
store.getSegments(contentId)                    已有字幕（含 t 与原文）
  + store.getVerifyProgress(contentId)          processed_keys / pending / policy_version
  + 最近轮次 processed_input_keys              版本一致才算数
        |
        v
windowSegments()                               新字幕 3300 字优先，总长 12000 字封顶，
        |                                      剩余预算补新字幕附近上下文
        v  segments(带 is_new/key) + sent_keys + fresh_keys + pending_total_chars
verifier.inputSnapshot()                       轮次与 peek 走同一个函数（retry 参数不同）
        |
        v
ai.prepareClaimSources()                       规范化、1 秒内重复合并，再用同一套
        |                                      windowSegments 裁一次（accepted_keys）
        v  passages（≤12 秒拼段）
ai.extractClaims / ai.planVerification()        宽召回 ≤8 条（candidateClaims）
        |  validateClaims 丢弃并分桶计数：原文不匹配、非陈述（问句/猜测进
        |  deferred(not_assertion)）、作者否定、对象泛指（generic_object）、对象未解析、
        |  私人陈述、超候选上限……（dropped）；规划侧 claim/deferred 冲突计数 ambiguous_conflict
        v  返回 claims + deferred + dropped + raw_count + accepted_keys（所有分支）
verifier.narrowClaim()                         摘掉已存结论（按 claimIdentity）；待办里的
        |                                      候选快照并回候选集（claimKey 统一键）
        v
合并抽出候选 + 待办恢复 → 只送前 candidateClaims(8) 条；尾部进 selection.overflow
        |  （同时进 deferred(pending_budget) 并留在待办）
        v
ai.selectClaims()  →  picked / skipped_known / pending_budget / unselected / overflow
        |
        v
verifier.syncPending()  pending_replace 写入：pending_budget 登记；进入选择不算完成
        |
        v
检索 → 立场（validateStances → bindQuote：clauseOf + competingMentions + scopeMatch 三分）
        |  → 聚合 → 落库
        v
verifier.releasePending()                      只有真的核出结论才从待办移除；
                                               search/judge 不可用等临时故障不释放
        |
        v
store.putVerifyProgress()                      processed_input_keys = accepted_keys ∩ fresh_keys
popup 资格：source_policy_version === 当前版本，且非 gate_override / 判错了；
             下标在完整数组上算（不合格置 null），与返回数组一一对应
```

- 进度语义：**「输入已抽取」与「候选已核验」分开计数**。抽取成功（含空断言）即确认这一批新字幕已处理；模型失败、降级、被截断而未送出的片段不推进。本轮三条是抽样上限，不表示该输入里的每个事实都查过。
- 结论身份 `claimIdentity = sha1(text, context.entity, context.qualifiers, semantic.*)`：认领旧结论、判重都按它，不按裸 `text`。因此「句子抽对、对象换了」不会被当成已核过。
- 待办有界：`verify_progress.pending` 存储层上限 20 条，编排层 7 天后不再追溯；待办只影响同等条件下的排序，不额外突破自动轮次限额。
- 待办是「真同步」而不是只追加：`syncPending` 在单候选、选择器降级、正常选择三条路径都以 `pending_replace: true` 写入（`store.js:406`）；登记的是**候选快照**加 `policy_version`（`verifier.js:103-112`，快照上限 `PENDING_CLAIM_MAX_CHARS = 4000`，三态 `full/minimal/unsaved`，`store.js:761-791`），`narrowClaim` 会把它们并回候选集，所以新字幕轮次也能补核。释放条件更严：进入选择结果不算完成，只有真的核出结论（`releasePending`，`verifier.js:164-172`、`708`）或按常识明确处置才移除；`search_unavailable` / `judge_unavailable` 这类临时故障不释放，也不计入「已核过」（N04）。合并后超过 `candidateClaims`(8) 的尾部进 `selection.overflow` 与 `deferred(pending_budget)` 并留在待办（N05）。没有待办且库中无记录时不写空行，模型失败的一轮不留进度痕迹。
- 归属判定全在 `claim-context.js`：`clauseOf` 覆盖对象**之前**的分句（竞争对象写在前面的句子也参与校验）；身份是**严格**判定 `sameObjectStrict`（逐字相同，或唯一的 `omittedBrandAlias`：短名是长名后缀 + 前缀纯中文品牌名 + 短名含字母/数字），不做「任意包含」；`competingMentions` 发现别的对象就整段不采信（`ambiguous_subject`）；指标不在对象分句记 `value_mismatch`；年份明确冲突记 `condition_mismatch`——年份在**来源文本**里必须带「年」或区间分隔，容量/价格里的四位数字不算（N03）。标题辅助只用**来源自己的标题**，成立时返回 `basis:"title"`（N01）。
- 自动提示只看当前规则版本的结论：`openable` 要求 `source_policy_version === VERIFY.sourcePolicyVersion`（且非 `gate_override`、非判错了），`popup` 下标在完整数组上计算，因此与返回的 `claims[]` 一一对应（`verifier.js:52-53`、`327`、`356`）。
- 两层裁剪的结果要对得上：`accepted_keys` 由 AI 层在**所有返回分支**带回（含抽取与规划缓存命中、空输入与降级，`ai.js:430-462`、`516`、`535-538`），编排层用它和 `fresh_keys` 求交集确认 `processed_input_keys`（`verifier.js:700-702`）；`verify_round` 的 `processed_input_keys` 字段恒存在，失败/降级轮次写 `[]`（`verifier.js:632`）。1 秒内被去重的重复帧按「等价处理」把原始键并进 `accepted_keys`，不会永久挂在待处理里（`ai.js:681-690`、`710`）。
- 进度容量与版本：`processed_keys` 上限 4000（大于每内容 2000 段字幕，`store.js:8-11`）；`policy_version` 变化时旧确认键不并入新版本（`store.js:402-404`）。
- 端到端仍然只有一个 LLM 出口（`ai.js`）与一个检索出口（`search.js`），两个新模块都不发请求；`src/core` 的确定性约束不变。

### 11.2 与旧实现的两处差别

| 旧行为 | 现在 |
| --- | --- |
| 送模型的字幕从全文开头截，新字幕超预算时永远轮不到 | 新字幕先占预算，上下文只从新字幕附近向两侧扩散 |
| 进度按所有 `done`/`no_claims` 轮次的 `input_keys` 并集推进，调试记录淘汰或截断会造成「没送也算处理」 | 进度落在独立 `verify_progress` 表，按 `inputPolicyVersion` 隔离，只认真正送出去的新字幕；版本切换从空集合重建、上限 4000 |
| 只读轮询 `peek` 会把任意已存结论选成自动提示 | `popup` 只认当前 `source_policy_version` 的结论，且下标与返回数组一一对应 |

- 未做：整轮统一期限与全链路取消、独立 `verification_policy_version`、与模型所见一致的来源快照诊断（计划 T6），以及人工评测（T7）。

### 11.3 字段与版本速查（本轮新增）

| 类别 | 名字 | 位置 |
| --- | --- | --- |
| 轮次字段 | `input_policy_version`、`sent_input_keys`、`fresh_input_keys`、`processed_input_keys`（恒为数组，失败轮次 `[]`）、`pending_total_chars`、`omitted_context_chars`、`truncation_reason`、`extract_dropped`、`extract_raw_count`、`input_retry` | `verifier.js:620-631`、`632`、`651-652` |
| peek 字段 | `pending_total_chars`、`input_truncated`、`input_policy_version` | `verifier.js:363-366` |
| 选择字段 | `pending_budget`、`unselected`、`known_skipped` | `ai.js:588-648`、`verifier.js:203-282` |
| 降级原因 | `quote_subject_mismatch`、`subject_mismatch`、`ambiguous_subject`、`value_mismatch`、`condition_mismatch`；`basis:"title"`（来源标题辅助） | `claim-context.js:208-236`、`ai.js:1048-1065` |
| 候选上限与溢出 | `selection.overflow`、`extracted/restored/sent_to_selector/overflow/skipped_verified` | `verifier.js:228-230`、`263` |
| 待办 | `claimKey`（统一键）、候选快照、`claim_state: full/minimal/unsaved`、`pending_replace`、`releasePending`（排除 TRANSIENT） | `verifier.js:94-112`、`164-181`、`708`；`store.js:761-791` |
| 自动提示 | `openable`（含 `source_policy_version` 检查）、`popupIndexOf` | `verifier.js:52-53`、`327`、`356` |
| 结论身份 | `claimIdentity`（文本 + 对象 + 限定 + 语用语义） | `verifier.js:56` |
| 语义字段 | `claim.semantic = {expression, attitude, object_state}` | `ai.js:820` |
| 存储 | `verify_progress` 表、`putVerifyProgress`（含 `pending_replace`、版本切换）/ `getVerifyProgress` / `clearVerifyProgress` | `store.js:62`、`397-426` |
| 版本 | `STANCE_PROMPT_VERSION v9`、`CLAIM_PROMPT_VERSION v8`、`PLAN_PROMPT_VERSION v5`、`SELECT_PROMPT_VERSION v3`、`sourcePolicyVersion 2026-11-18c`、`inputPolicyVersion 2026-11-18a` | `ai.js:93`、`153`、`157`、`226`；`constants.js:112`、`117` |
| 回归 | 抽取统计进轮次、待办核完即移除、进度只认真正送出的字幕；审核 F01–F10 各有对应用例 | `tests/server/verify-round-fields.test.js`、`tests/server/verify-progress.test.js`、`tests/server/verify-review-fixes.test.js`、`tests/core/claim-context.test.js`、`tests/core/transcript-window.test.js` |
| 窗口预算 | 新字幕 3300 字、字幕总长 12000 字 | `transcript-window.js:8`；`constants.js:119` |



第三轮修复（C01–C03）：立场缓存 v9 与结论策略 c 同步失效；中文短版本后缀在引文/来源标题/竞争对象中共用边界。`narrowClaim` 的无选择器与失败分支共用 `fallbackSelection`，一次生成前三条、其余候选待办和 deferred 诊断，避免已确认字幕中的新候选永久丢失。回归见 `tests/server/verify-final-fixes.test.js`。


## 12. 事实核验三档来源与五种结论

服务启动加载 `config/fact-verification/tier-*.json`，注入无网络访问的 `fact-sources.js`。legacy 与 agent 在检索后共用候选排序、原件归组和三档聚合。一、二档可送立场判断，三档作为参考。模型只读取既有允许的材料，切换档位不增加模型接口。新口径计票和旧四档兼容投影使用同一批立场数据，分别序列化到 `result` JSON，无需数据库迁移。

页面使用已存的新版本结论和提醒资格。旧结果重核及 `peek` 沿用同一服务，历史争议继续影响打扰。名单和转载判据以留存资料为基础，隐去出处的转载、出版方识别和未覆盖栏目仍需人工复审。[事实核验规范](VERIFY-SPEC.md)

## 13. 凭据与模型端点（2026-11-25 已实现，浏览器验收待做）

- **两个新模块。** `src/server/credentials-store.js` 负责 `credentials.sqlite`（WAL，与主库分开）与系统密钥保护；`src/server/model-endpoint.js` 是纯函数端点策略（规范化、路径前缀、`/chat/completions` 拼接、缓存身份），被设置页转发、凭据库与 `ai.js` 共用同一套规则。
- **Key 不进内存常驻。** `main.js` 只把 `read({service})` 作为 `resolveConfig` 注入 `ai.js` 与 `search.js`；每次真实发请求前读库并按需解密，重试按最新版本重建请求。`ai.mode`/`ai.model` 只依据最近一次读取用于显示，另提供 `refresh()` 在启动与保存后刷新显示，不缓存 Key。
- **保护机制分层。** 数据密钥（32 字节随机）交 OS：Windows DPAPI 注册表、macOS Keychain（`security -i` 标准输入，避免出现在 argv）、Linux `secret-tool`。都不可用时返回可恢复错误（`credentials_unavailable`），不落盘明文。旧 Windows 注册表凭据只在首次迁移读取一次。
- **会话。** 一次性配对码在服务终端打印，扩展设置页用它换取 30 天会话（库里只存 sha256 摘要，绑定扩展身份，可撤销）。会话只授权保存凭据，不授权读 Key：接口从不回传明文。
- **缓存归属。** 模型相关缓存键追加 `chat-completions|<base_url>|<model>`；缺少该身份的旧行只在默认真实端点+默认模型且规则版本一致时复用。
- **缺失与失败分开。** 钥匙串适配器按退出码与诊断输出区分「条目确实不存在」（macOS `security` 退出 44；`secret-tool` 退出 1 **且 stderr 没有诊断**，因为 libsecret 查询失败与查无条目都会退出 1）与「读取失败」（其它非零，或退出 1 但 stderr 有诊断 → 抛错 → `credentials_unavailable`）。这条区分是必需的：把临时失败当成条目没了，随后的写入会生成新数据密钥，把共用同一把密钥的另一项服务也拖成解不开。
- **密钥丢失可恢复。** 数据密钥分成两种情形：「读钥匙串报错」→ `credentials_unavailable`，不生成新密钥；「读成功但为空」→ 条目确实没了，重新录入 Key 时生成新数据密钥并只重写该行，其它行继续报 `locked` 等各自录入。状态接口的 `locked` 由一次解密探测得出，因此不会出现「显示已配置、调用静默降级」。
- **已知局限。** 首次建数据密钥的跨进程竞态在单用户本机场景下不做互斥；自选端点没有定价信息时费用按未知记录；在写不了系统钥匙串的机器上无法完成「保存成功」这一段（如实返回 503），该场景的浏览器验收需在 Windows 或允许写钥匙串的终端补做。

