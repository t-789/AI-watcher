# 开发计划：内容可信度核验（HANDOVER §8）

> 状态：计划稿（2026-11-03），尚未实现。目标与边界以 `docs/HANDOVER.md` §8 为准，本文只回答"按什么顺序做、每步交付什么、怎么验收"。
> 规模用 S / M / L 表示相对工作量（S ≈ 半天到一天，M ≈ 2—3 天，L ≈ 一周），不排具体日期。

---

## 0. 一个核心设计决定

**LLM 只做"读"，代码做"判"。** 这和项目已有的口径一脉相承（统计与排序由确定性代码完成，AI 只做标注和表达）。

```
内容 ──门控(代码)──▶ 抽断言(LLM) ──校验(代码)──▶ 检索(外部 API) ──▶ 逐条来源立场(LLM)
                                                                            │
         浮层 ◀── 文案(模板) ◀── 档位聚合(core 纯函数，可测、可复现) ◀───────┘
```

- LLM 负责：从文本里抽出可核验断言；判断"某个来源片段对某条断言是 支持 / 反驳 / 无关"。
- 代码负责：该不该核验、来源算不算独立、来源可信度分级、最终给哪一档、要不要打扰用户。
- 好处：最敏感的"判错"决定不在模型手里，阈值可以单测、可以调、可以原样披露（和 `thresholds_used` 一样）。

---

## 阶段 0 · 先定口径（S，必须先做，不写代码）

把 HANDOVER §8.6 的三件事落成 `docs/VERIFY-SPEC.md`，组内（需求/验收同学）确认后冻结。**以下是最初的建议，最终口径以 VERIFY-SPEC 为准**（已去掉 `incomplete` 档位，见其 §2.1）：

1. **档位与文案**（建议）：

   | 档位 id | 用户看到的 | 是否主动弹出 |
   | --- | --- | --- |
   | `contradicted` | "检索到的来源与视频中的这句说法不一致" | 是 |
   | `partially_off` | "这句说法与来源部分一致，但有出入（数字/时间/范围）" | 是（可被用户设置关掉） |
   | `undetermined` | "未检索到足够的独立来源，无法判断" | 否，点开才看到 |
   | `consistent` | "检索到的来源与视频说法一致" | 否，点开才看到 + 相关链接 |
   | `not_applicable` | "这类内容不做事实核验"（娱乐/vlog/观点） | 否 |

   不允许出现"虚假""谣言""错误"等定性词；所有档位必须附具体链接。

2. **打扰策略**（建议默认值，全部放 `constants.js`）：
   - 只对**用户正在看的视频**做：停留 ≥ 30 秒或播放进度 ≥ 20%，或用户主动点"核验"按钮；
   - 主动弹出只在 `contradicted` / `partially_off`，同一视频只弹一次，每天最多弹 N 次（初值 3）；
   - 用户对一次弹出点"判错了" → 记 feedback，用来算误报率。

3. **来源分级**：`src/core/constants.js` 里一张域名 → 档位表（官方/政府/学术 > 主流媒体/百科 > 行业媒体 > 自媒体/论坛），未知域名默认最低档。"独立来源"按**注册域名去重**，再加一道"标题/正文高度相似视为同一通稿"的去重。

**验收**：文档冻结；档位、阈值、来源表都有具体取值。

---

## 阶段 1 · 门控 + 断言抽取（M，不联网检索）

先把"该不该核、核什么"做扎实，这一步的错误会放大到后面所有环节。

- **门控**（`src/core/verify.js`，纯函数）：输入 `ContentItem` 的 `content_type` + `topics`（打标已有），输出 `{eligible, reason}`。初版规则：`content_type ∈ {资讯, 教程, 评测}` 且主题含 `news/science/tech/study` 之一才核；`观点/娱乐/vlog` 直接 `not_applicable`。
- **断言抽取**（`ai.js` 新增 `extractClaims`）：输入标题、简介、热评（以后可以加字幕，见陪看 brainstorm），输出：
  ```json
  {"claims":[{"text":"原文片段","kind":"number|time|event|causal|quote","is_opinion":false,"query":"建议检索词"}]}
  ```
  服务端校验：`text` 必须是输入原文的**子串**（防编造，和 `evidence_ids` 必须在证据集内同一思路）；`is_opinion=true` 的直接丢弃；每条内容最多 3 条断言。
- **缓存**：按 `sha1(title|desc|comments)` 缓存（复用打标缓存键的思路）。
- **评测集**：手工挑 30—50 条真实 B 站资讯/科普视频的元信息，标注"应抽出的断言"，放 `fixtures/verify-eval/`（只放元信息文本）。

**验收**：门控单测覆盖正反例；评测集上观点被误当事实的比例 ≤ 10%；抽取请求每条内容 ≤ 1 次。

---

## 阶段 2 · 外部检索出口（M）

- 新增 `src/server/search.js`，**唯一**检索出口，结构照抄 `ai.js`：key 只读环境变量、`fetchImpl` 可注入、超时、重试、计数器、无 key → `mode="degraded"`（功能显示"未启用"，**不**假装核过）。
- 扩展 `llm-single-exit.test.js` → "外部出口唯一"：LLM 只在 `ai.js`，检索只在 `search.js`。
- 检索结果缓存按 `sha1(query)`，带 TTL（资讯 3 天、知识类 30 天），缓存条目记 `fetched_at`，用于结论时间戳。
- **预算闸门**：每日检索次数上限（初值 50），超了就 `undetermined` + 原因"今日核验额度已用完"。
- 检索服务待选（见文末"待决问题"）。

**验收**：fake fetch 下的单测（降级、超时、缓存命中、预算耗尽）；真实 key 下手动跑 5 条。

---

## 阶段 3 · 立场判断 + 档位聚合（L，本功能的核心）

- **立场判断**（`ai.js` 新增 `judgeStances`）：一次请求输入 1 条断言 + ≤ 6 个检索片段（每个带 `source_id`），输出每个来源的 `stance: support|contradict|irrelevant` 和 `quote`（必须是该片段的子串）。不允许模型输出总体结论。
- **档位聚合**（`src/core/verify.js` 纯函数 `aggregateVerdict(stances, sourceTiers, now)`）：规则、来源去重与分级、`undetermined` 原因码、时效、输出结构**全部以 `docs/VERIFY-SPEC.md` §6–§8、§10 为准**（立场判断只给 support/contradict/irrelevant + 子串 quote；单一来源反驳不下结论；档位 4 不参与判定）。
- 阈值明显偏向"不打扰"：宁可多给 `undetermined`。

**验收**：`aggregateVerdict` 单测覆盖每一档的正反例、单一来源转载不算一致、确定性（输入顺序打乱结果不变）；评测集上 `contradicted/partially_off` 的误报 ≤ 1/20。

---

## 阶段 4 · 存储与接口（S）

- `store.js` 新表 `verifications`（只增）：`content_id, claim_text, claim_kind, verdict, sources(JSON), thresholds_used(JSON), checked_at, model, search_provider`。与打标结果分开存，不塞进 `value_notes`。
- `POST /api/verify {content_id}` → 异步排队，返回 `job_id`；`GET /api/verify?content_id=` → 当前状态/结果。
- 导出与清空把这张表一并带上。

**验收**：接口单测；`/api/reset` 后表为空；`/api/export` 含核验记录。

---

## 阶段 5 · 视频页浮层（M）

- 新内容脚本模块（或 `overlay.js` 内独立组件），只在 `/video/` 页出现，与抽屉**互不嵌套**。
- 状态：核验中 / 有提示（红点，自动展开一次）/ 无提示（灰色角标，点开看 `consistent / undetermined`）/ 不适用（不显示）。
- 每条结论显示：原句 → 档位文案 → 来源链接（带标题）→ 检索时间 → "判错了"按钮。
- 请求一律经 `background.js`；`check-extension.mjs` 新增断言：浮层不出现定性词表里的词。

**验收**：`check-extension.mjs` 全绿；新增 e2e `tools/e2e/verify-check.mjs`（**3790 端口**、临时库、fake 检索）。

**已实现（2026-11-09）**：`extension/content/verify-panel.js`。
- 位置：悬浮球上方一个小入口（Shadow DOM，宿主 `ai-watcher-verify-host`），只在视频页、且门控为 `eligible` 时出现；不适用 / 离线 / 暂停采集时不显示。
- 触发：播放满 30 秒（复用采集脚本的观看秒数，拖动与暂停不计）或用户点"核验"。
- 读取一律用 `GET /api/verify?peek=1&url=`（只读已存结论，不调模型、不检索）；启动用 `POST /api/verify {url}`（契约 §12.4）。
- 自动展开只限 `contradicted` / `partially_off`，同一视频一次、每天最多 3 次（记在 `chrome.storage.local`），用户点过"不再提示这类"的断言类型不再自动展开；其余档位只在入口上显示"已核验 N 条"，点开才看到。
- 每条：原句 → 档位文案 → 来源（立场标签 + 站点 + 带标题的链接 + 发布日期 + 原文引用）→ 相关链接 → 依据范围 / 检索时间；两档带"判错了""不再提示这类"。
- 没开字幕时，**点开后**显示"开启字幕后，我能帮你核对视频里的说法"（可永久关闭）。按"默认安静"的立场，不单独主动弹出这条提示。
- **验收方式的调整**：扩展的后台地址固定为 3789，按端口纪律不能拿真实链路做自验，所以 `tools/e2e/verify-check.mjs` 改为在本机 3791 起一个静态的 `/video/BVtest/` 页，用桩模拟 `chrome.runtime` / `chrome.storage` 与观看秒数，加载真实的 `verify-panel.js` 检查 13 项（不适用不显示、满 30 秒启动、两档自动展开一次、每日上限、反馈、字幕提示、链接带标题、无定性词）。真实 B 站上的效果需人工在自己浏览器里验一遍。

---

## 阶段 6 · 评测与交付（M）

- 跑评测集，出一页报告：每档数量、误报率、平均延迟、每次核验平均请求数与费用。
- 真实使用一周，统计"判错了"反馈率；> 10% 就回头调阈值。
- 更新 `README`（已知限制）、`ARCHITECTURE`（新增一节）、`HANDOVER`。

---

## 检索适配器 `src/server/search.js`（阶段 2）——**已实现（2026-11-06）**，以下为任务清单与验收记录

> 背景与实测见 `docs/IDEAS.md` §3、§3.1。决定：**不用 Google 系引擎**；开发先接本机 SearXNG（`127.0.0.1:8888`，已部署，引擎白名单：360/百度/必应/Brave/维基百科），再接博查；两者可切换。

**接口**：`createSearch({ provider, fetchImpl, now, sleep, cachePath, ... })` → `search(query)` 返回
`{ ok, mode: "live"|"disabled", results: [{ title, url, snippet, site, published_at, engine }], notes: { unresponsive_engines, from_cache, dropped } }`。结构照抄 `ai.js`：可注入 fetch、有超时（8s）、可降级；服务不可达时 `mode:"disabled"`，**绝不假装核验过**。

**必须实现（都因为实测踩过）**
1. **串行 + 最小间隔**：同一时间只发一个检索，相邻至少隔 3 秒（SearXNG）/ 1 秒（博查免费档限 1 QPS、30 QPM、1000 次/天）。`limiter` 配置只管入站，管不了出站，所以限速必须在这里做。
2. **缓存**：按 `sha1(provider|query)` 落 `jsonl`，带 TTL（先定 3 天）和 `fetched_at`，同一断言不重复搜。
3. **每日额度**：默认 50 次/天，超了返回 `{ok:false, reason:"budget_exhausted"}`，由上层落到 `undetermined`。
4. **引擎熔断**：读取响应里的 `unresponsive_engines`；验证码类本地停用该引擎 1 小时，429/403 类停用 3 分钟（与 SearXNG 自身的 `suspended_times` 一致），停用期间不再指望它出结果，并把状态写进 `notes`。
5. **确定性相关度过滤**：查询词与标题/摘要的词重合度低于阈值的丢弃（挡「骁龙865」查询里出现的百度百科「骁」字词条、汉典这类噪声；阈值放 `constants.js`，丢了多少记在 `notes.dropped`）。
6. **摘要清洗**：去掉样式代码（如 `mw-parser-output`）、折叠空白、截断到 200 字。
7. **site 字段**：取注册域名；来源分级表属于阶段 3（`VERIFY-SPEC.md` §5），这里只提供 `site`。
8. **隐私**：只发断言的 `query`，不带账号、URL、视频标题以外的任何标识。

**博查适配器**：端点 `https://api.bocha.cn/v1/web-search`（来自第三方文档，**实现前先对官方文档核对**），Bearer key 只读环境变量 `BOCHA_API_KEY`，没有 key 就 `disabled`；参数 `query / freshness / summary / count`。输出映射到同一结构。

**接线**：`main.js` 用环境变量选 provider（`SEARXNG_URL` 默认 `http://127.0.0.1:8888`，`SEARCH_PROVIDER=searxng|bocha`）；本阶段只让 `GET /api/verify` 的 `search.mode` 如实显示 live/disabled，**不**做立场判断（那是阶段 3）。

**测试**（假 fetch、可注入时钟与 sleep，全部离线）：字段映射、缓存命中与过期、额度耗尽、间隔确实被遵守、熔断与恢复、相关度过滤（含「骁」字噪声样例）、摘要清洗、服务不可达→`disabled`。并把 `tests/server/llm-single-exit.test.js` 扩展为"检索请求只出现在 `search.js`"。

**验收**：`npm test` 与 `node tools/check-extension.mjs` 全绿；用本机 SearXNG 把 5 条真实断言查询跑一遍，确认噪声被过滤、没有任何请求发往 Google 域名。

**验收结果（2026-11-06）**：`npm test` 288/288、静态检查 17/17。5 条真实查询：请求间隔 3.0–4.2 秒；请求只发往 `127.0.0.1:8888`，`engines` 参数恒为白名单（无 google）；百度第 1 次就弹验证码，之后 4 次请求自动不再带它（熔断生效），第 5 次 Brave 限流同样被剔除；「骁」字词条等噪声被相关度过滤挡掉；「3744 个控色分区」「乱序执行窗口 224」「2.84GHz」都有直接印证的来源。
**已知局限**：①熔断状态只在内存里，服务重启后第一次查询仍会去碰一次已被验证码的百度；百度近期持续要验证码，可考虑从白名单去掉（`src/core/constants.js` 的 `SEARCH.engines`）。②博查适配器已于 2026-11-06 用真 key 验证，响应字段与官方文档（`docs/Bocha.md`）一致，见下方「博查与备用链」。③相关度过滤的阈值（0.3）只在 5 条查询上看过，评测集建好后要再校准。

## 博查与备用链（2026-11-06）

用户充值 ¥10（累计充值 ¥10 起为 5 QPS / 200 QPM / 10000 次每天），`BOCHA_API_KEY` 在 `~/.zshrc`。官方接口文档存于 `docs/Bocha.md`。

**已实现**：`search.js` 的 `createSearchChain`——博查为主、本机 SearXNG 兜底；`main.js` 默认 `SEARCH_PROVIDER=auto`（有 key 即启用备用链）；两家的缓存文件与每日额度分开（博查默认 100 次/天 ≈ ¥3.6，SearXNG 50 次/天）。`npm test` 356/356。
- **触发兜底**：主服务商失败（余额不足 403 / 密钥无效 401 / 频率超限 429 / 500 / 不可达 / 超时 / 未配 key / 当日额度用完），或成功但过滤后 0 条。全部失败时报"最需要人处理"的原因（如博查余额不足优先）。
- **博查官方错误码已接入**（`docs/Bocha.md` §七）：401→`auth_failed`、403→`quota_exhausted`、429→`rate_limited`、400/500→`upstream_error`；密钥无效/余额不足熔断 1 小时，频率超限熔断 1 分钟，期间不再发请求。响应体 `code` 是字符串、HTTP 状态可能是 200，也按错误码处理。
- 日期用 `datePublished`（官方说明 `dateLastCrawled` 的 `Z` 有误导）。

**真机对比**（同 4 个视频、11 条断言）：博查 0.3–1.1 秒返回、没有验证码或限流（SearXNG 约 3 秒且会被封）。
- **发现 1（已修）**：博查 `snippet` 只有 100 字，`summary` 平均 **568 字**（28 条实测，最长 800）。原先截到 200 字会丢掉约 65% 的证据；摘要上限已提到 600 字，送给模型的同步。
- **发现 2（已修）**：立场判断出现过一次**误判**——「新款标称 3744 个控色分区」被判 `contradict`，引文是"2027 款 65 英寸升级至 2160 控色分区"（另一个尺寸）。幸好单一来源反驳不下结论，落在 `conflict_unclear`，没有弹窗。提示词升 v3：必须针对**同一对象、同一指标**，同系列的其它型号/尺寸/规格/版本不算反驳。
- **发现 3（已做，见下「结论不确定时补问另一家」）**：**两边覆盖互补**，而"主服务商非空就不兜底"会漏掉对方才有的页面。例：「3744 控色分区」SearXNG-only 那轮拿到 3 个来源印证 → `consistent`；博查先返回了 8 条（非空）就没再问 SearXNG，落成 `no_relevant`。「Cortex-X1」几条则相反，博查返回的是无关页面（被过滤成 0 条）才转到 SearXNG 拿到维基百科。样本太小不能说谁更好，但说明**合并两边结果**可能提升覆盖。可选做法：①结论是 `undetermined`（`no_relevant` / `only_low_tier` / `single_source` / `conflict_unclear`）时，再问兜底服务商，合并去重后重新判断（只多花这些断言的一次检索与一次 LLM）；②每次都问两家并合并（成本与被封风险都更高）。待决定。

## 结论不确定时补问另一家（2026-11-06）

**规则**：某条断言第一轮的结论是 `undetermined` 且原因是**证据不够**（`no_sources` / `only_low_tier` / `no_relevant` / `single_source` / `insufficient_support` / `conflict_unclear`），而备用链里还有**没问过**的服务商，就补问一次，把两边结果按 URL 合并去重，再选来源、再判断一次。服务故障（`search_unavailable` / `judge_unavailable`）不走补问——故障由备用链自己处理。已经 `consistent` / `contradicted` / `partially_off` 的不补问。成本：只有这些断言多一次检索加一次 LLM 判断。补问过程记在 `verification.search_notes.escalation`（`from / asked / added / before_reason`），`search_provider` 写成 `bocha+searxng`。补问失败或没有结果时保留原结论。

**真机对比**（同 4 个视频、11 条断言）：

| 档位 | 只用 SearXNG | 博查为主 + 兜底（不补问） | + 补问 |
| --- | --- | --- | --- |
| `consistent` | 2 | 1 | **2** |
| `single_source` | 0 | 1 | 1 |
| `contradicted` / `partially_off` | 0 | 0 | 0 |

补问救回了：「865 把 A77 超频到 2.84GHz」（`no_relevant` → `consistent`，搜狐 + 新浪逐字印证）、「ProArt 创16 搭载 RTX Spark」（`single_source` → `consistent`）、「3744 控色分区」（`no_relevant` → `single_source`，新浪"3744 个背光分区"）。
**再发现一个误判（已修）**：「平均 76 Tokens/秒」被判与"每秒**最高** 75 个词"矛盾（平均 vs 最高是不同统计口径）。单一来源反驳不下结论，没有弹窗——**"严"规则第二次挡住了误判**；提示词升 v4，补上"统计口径或测试条件不同不算反驳"。
**仍存在**：SearXNG 的引擎被封时补问会拿到 0 条（如本轮「阿米娅」那条落成 `engines_unresponsive`），是如实的"没搜成"，下次点核验会重试。

## 阶段 3 + 4 已实现（2026-11-06）：立场判断、档位聚合、落库与接口

实现：`src/core/sources.js`（来源分级/去重/选来源）、`src/core/verify.js`（`aggregateVerdict` / `pickPopup`）、`src/core/verify-text.js`（固定文案）、`ai.js` 的 `judgeStances` / `validateStances`、`verifier.js` 编排、`store.js` 的 `verifications` / `verify_feedback`、`POST/GET /api/verify` 与 `POST /api/verify/feedback`（契约 §12）。`npm test` 340/340，静态检查 17/17。

**真机端到端首批结果**（用 5 个真实视频的复制库，3791 端口，本机 SearXNG + 真实 DeepSeek；4 个视频可核验，共 11 条断言，11 次检索、8 次 LLM 请求）：
- 档位分布：`consistent` 2、`undetermined` 9（`no_relevant` 6、`no_sources` 3）；**`contradicted` / `partially_off` 0，没有弹窗，没有禁用词**——符合"严"的取向。娱乐视频被门控拦下，没检索。
- 正面样本：「新款标称 3744 个控色分区」→ 新浪 / 什么值得买 / 搜狐三个独立来源逐字印证；「小人儿叫阿米娅，是明日方舟的看板娘」→ 搜狐 / 17173 印证；同一篇通稿被多家转载的被去重成 1 个。
- **审阅时发现并已修复的 3 个问题**：
  1. **相关度过滤过严（阶段 2 缺陷）**：LLM 写的长查询下，真正相关的页面只有 0.25 分，被 0.3 阈值误杀。改为均值阈值 0.2 **且**至少 1 个查询词整词命中（继续挡「骁」字词条与 JFrog 这类 0 分页面）。
  2. **引擎失败被说成"没搜到"**：必应连接失败、Brave 限流时结果是 0 条，却落成 `no_sources`（"没有检索到相关来源"）。现在原始结果 0 条且有引擎无响应 → `search_unavailable / engines_unresponsive`，文案写"部分检索引擎暂时无响应，未能完成检索"，且下次会重试。
  3. **`consistent` 判得太宽**：「从 165Hz 提高到 180Hz」被只确认了 165Hz 的来源判成支持。立场提示词升 v2：必须印证断言里**全部**关键事实，只印证一部分判 `irrelevant`。
- **另一个 bug（单测抓到）**：`store.js` 里 `.map(rowToVerification)` 把数组下标当成了 `flat` 参数，第 2 条起返回导出用的扁平结构；多于一条断言时才暴露。已改成显式箭头函数。

**对后期调阈值有用的观察**
- **检索质量是主要瓶颈，不是聚合规则。** 本机在反复测试后，百度被验证码封、Brave 限流、必应偶尔连接失败，剩下的引擎常只返回无关页面，所以大量断言落在 `no_relevant` / `no_sources`。博查（有免费额度）可能显著改善，值得在演示前对比。
- **断言质量参差**：仍会抽出"我们六月份的时候就已经在理论层面解读了这颗处理器"这种自我引用句（提示词已禁止，模型仍偶尔选中）。品牌重名也会误导检索（"RTX Spark" 搜出 RTX Corporation）。
- **没有任何 `contradicted` 样本**，所以"严"的规则在真实数据上还没被检验；需要评测集里放一批已知有出入的断言才能校准。
- 「只用标题 + 摘要判断」目前看是合理的保守：摘要不含关键信息时判 `irrelevant`，最终 `undetermined`。

**阶段 5 已实现（2026-11-09）**：视频页浮层，见上文「阶段 5 · 视频页浮层」。

## 成本粗估（每次核验）

| 步骤 | 次数 | 备注 |
| --- | --- | --- |
| 断言抽取 | 1 次 LLM | 输入几百字，按内容哈希缓存 |
| 检索 | ≤ 3 次 | 每条断言 1 次，按 query 缓存 |
| 立场判断 | ≤ 3 次 LLM | 每条断言 1 次，输入 ≤ 6 个片段 |

最多 1 + 3 + 3 = 7 次外部调用，主要成本在**检索 API**（LLM 文本量很小）。门控 + 停留时长触发 + 每日预算三道闸门把调用量限制在"用户真的在看的资讯类视频"上。

---

## 已决定（2026-11-05，组内讨论）

1. 字幕：**只读屏幕上显示的字幕**（不取字幕文件），可以顺带发现用户跳过了哪些段落；不做语音转写。
2. 检索服务：用最便宜的；**待查网络与价格后定**，本阶段不接检索。
3. 平台协议核查结果见 `docs/COMPLIANCE.md`。
4. 阶段 0 口径草案见 `docs/VERIFY-SPEC.md`；阶段 1 已实现（见 `docs/HANDOVER.md` §8.7）。

## 原待决问题（保留作记录）

1. **检索服务选哪家**：B 站内容以中文为主，候选有博查（Bocha）Web Search API、Tavily、SerpAPI（走百度/Google）、智谱的 web search 工具等。价格与额度变化快，选型前需要现查。建议先选一家有免费额度、中文结果好的接一个适配器，接口抽象好以后能换。
2. **`undetermined` 要不要默认给用户看**：建议"点开才看到"，不主动显示。
3. **字幕要不要作为断言来源**：只靠标题/简介能抽到的断言很少（多数资讯视频的关键说法在口播里）。这和"陪看"是同一个问题，见 `docs/BRAINSTORM-WATCH-TOGETHER.md`；一旦读字幕，就要改 README 里"不读视频内容"这条承诺。
