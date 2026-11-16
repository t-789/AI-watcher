# AI Watcher 交接说明

> 交接日期：2026-11-02。本文只写**已经跑起来的东西**与**下一步想做什么**（下一步只叙述，不做排期与实现规划）。
> 相关文档：`README.md`（怎么跑）、`docs/ARCHITECTURE.md`（架构与算法）、`docs/MOBILE-PATH.md`（移动端迁移）、`docs/CONTRACT.md`（集成契约）。
## 2026-11-16 类型误判修正与「手动核验」入口

- 用户反馈：一条时事评论视频被标成「观点」→ 门控 `not_applicable` → 浮层整块隐藏，找不到核验入口，且认为该视频确需核验。查库确认属实（`topics=news`、`content_type=观点`、note=「标题党社会评论，情绪化强」）。
- 根因：`LABEL_SYSTEM_PROMPT` v1 只给了 `评测|教程|资讯|vlog|娱乐|观点` 六个枚举名，**没有一条判定定义**，模型看到"情绪化社会评论"就自由发挥。影响面：主题落在可核验范围（news/tech/science/study）的 218 条里 **61 条（28%）** 被判成观点。
- 用户选择：改打标提示词 **+** 加手动核验入口；旧标注作废重标。已实现：
  - 提示词 v2 补六类判定（转述/报道/评论已发生的新闻政策数据事件=资讯；只有主体是作者主张、预测、价值判断且无可核对事实才算观点；语气与标题党程度不参与判定）。
  - 提示词版本进 `labelCacheKey`，`annotation.prompt_version` 落库；版本不一致的条目在 `labeler.enqueue` 里视为待标并重新入队；`store.labelCounts(version)` 把它们计入 `pending/stale`；新增 `tools/relabel.mjs`（默认只统计，`--yes` 才重标，模型不可用时拒绝用关键词兜底覆盖）。
  - 手动越过门控：`POST /api/verify {override_gate:true}` 只在 `trigger=manual` 时生效，自动轮次服务端忽略；结论与轮次打 `gate_override`，`pickPopup` 先过滤它们 → **永不自动弹窗**，自动展开限额不变；`peek` 的 `gate.status` 仍是真实判定。
  - 浮层在 `not_applicable` 页面给安静的「手动核验」入口（不自动启动、不自动展开、不加徽标）；`pending` 仍走原有重试后隐藏，`not_found`（内容还没入库）继续隐藏——那是死按钮。子代理实现时发现 `extension/background.js` 的 `verifyStart` relay 会把 `override_gate` 丢掉（hand_back 出来，由我补上，只转发手动触发，15 秒超时保留）。
  - 浮层验收（本人独立重跑）：`E2E_NO_SANDBOX=1 node tools/e2e/verify-check.mjs` → **64/64**；同一脚本用改动前浮层 → **54/64**，失败的 10 条正是手动核验的新断言。Before/After 截图同场景（`not_applicable`、1280×800）、逐张核对，且收窄前后三张 After 的 sha256 完全一致（说明收窄对 `not_applicable` 渲染零影响）。
- 证据：数据库**副本**上单条对照（同一模型 deepseek-chat，只换提示词）——「11.16全网炸锅！央M怒批…年轻人开始摆烂…」改前 `观点/not_applicable`，改后 `资讯/eligible`；`node tools/relabel.mjs --data-dir ignore/temp/e2e-manual-MqGrnv/data` 报 **417 条**旧版本标注。这是单条对照，不是准确率评测。
- **未做**：417 条没有实际重标（要花 417 次模型调用，等用户定时机），所以重标前旧视频仍按旧类型决定门控；类型判定准确率、`观点/资讯` 边界整体质量都没有评测数字。

## 2026-11-16 单 Agent 核验：搜索计划与有界补查（P1–P3 已实现，质量未评测）

- 用户要求按 [实施计划](PLAN-AGENT-SEARCH.md) 开发，并强调这次动的是事实核对逻辑、注意版本控制。已把文档基线提交到 `main`，新工作全部在 `feat/agent-search` 分支按三个提交推进（计划契约与模型出口 → agent 编排 → 检索预算/取消/请求计数）。
- **默认仍是 legacy**，只有 `VERIFY_SEARCH_STRATEGY=agent` 才走新链路。两类结论的复用身份带 `strategy`，互不冒充；不删历史结论、不清真实库、不改旧字段。
- 新增 `src/core/verify-plan.js`（纯函数：计划结构、锚点/查询校验、缺口码、预算/期限、补查动作校验）；`ai.planVerification`（一次调用给出断言+问题+锚点+首个查询）与 `ai.refineSearchPlan`（只允许 search|stop）；`search.js` 支持调用方额度、取消信号与真实请求计数；`verifier.js` 负责编排、合并去重、降级与 `deferred` 有界累计；诊断报告新增「检索计划与缺口」；浮层展示进度、待核验问题、停止原因与待解析提示。
- 口径与契约同步：`VERIFY-SPEC.md` §16、`CONTRACT.md` §14、`ARCHITECTURE.md` §10、README（环境变量与已知限制）。策略版本 `sourcePolicyVersion` 未改（默认策略没换，不无故让用户现有结论失效）。
- 回归：`npm run check` 全绿（单测 446 项 + 静态 18/18，agent 链路 13 项流程测试覆盖指代放弃、每轮 6 次外部请求上限、120 秒期限、重复查询与锚点丢失拒绝、越界动作不执行、规划失败不冒充 `no_claims`、两策略不复用、peek 只读）。
- 真实链路小规模冒烟（用户授权的 key，`zsh -c 'source ~/.zshrc'` 注入；数据在系统临时目录、`origin=synthetic`、不碰 3789 与 `data/`）：DeepSeek 与博查均为 live，一轮 3 条断言、外部检索 5 次、模型逻辑调用 7 次、耗时 9.8 秒、状态 `done`；两条断言各补查一次后合并重判，`deferred` 为空。**同一批输入两次运行结论不同**（一条 `consistent` / 一条 `undetermined·single_source`），因为真实检索结果本身会变——这不是评测数字。
- 浮层（P3 展示层，由子代理实现、本人复核）：运行中按 `last_round.steps` 说「正在分析待核验内容…／正在查找资料…／正在补充查证…」（legacy 文案一字不动）；结论折叠区补「待核验的问题／补充查证补到 N 条来源／证据缺口／停止原因」；结果区新增一行安静的待解析提示（不是结论、不带标签、不占自动展开名额）；预算与期限写进原有「采集与核验进度」。服务端配套修了一处：轮次原先只在开跑前与收尾各落库一次，运行中 peek 看不到步骤——改为步骤生成/更新时即落库（同一条步骤按对象身份就地更新，不重复记），`deferred` 也在规划后先落一次。
- 验收证据（本人独立重跑，不采信子代理自报）：`npm run check` → 单测 **448 项**、静态 **18/18**；`node tools/e2e/verify-check.mjs` → **48/48**（`verify-check-report.json`）；同一脚本用 `PANEL_PATH` 指向改动前的浮层 → **37/48**，失败的正是 11 条新增 agent 断言，原有 37 条全 PASS（说明新断言不是空转、老行为没退化）。Before/After 截图同场景、1280×800、同主题，已逐张对照（`ignore/temp/e2e-verify-mdswgs/agent-before-*.png` 与 `ignore/temp/e2e-verify-p0cst9/agent-after-*.png`）。
- 验收中发现的环境问题：本容器里 Chrome 自带沙箱起不来（`Requesting main frame too early!`），`verify-check.mjs` 的 `--no-sandbox` 改为只在 `E2E_NO_SANDBOX=1` 时加（默认行为不变，机器上本来不需要）；`acceptance.mjs` / `isolation-check.mjs` 同样问题**未改**，等真机验收时按需处理。`verify-check.mjs` 另加 `PANEL_PATH`，用来复现「改动前浮层」的对照；两处既有竞态（固定 sleep → 条件等待）一并修掉，断言未放宽。
- **未做**：P0（人工复核样本与 legacy 基线冻结）与 P4（A/B/C 对照评测）都需要人工标注；指代解析准确率、有效证据覆盖、错误提醒比例、请求费用**全部没有数字**，不能据本轮改动宣称核验率或准确率提高。冒烟用的是自编字幕文本，不代表 B 站采集与真实视频验收。


---

## 2026-11-16 单 Agent＋博查与 AI 测试数据规划

- 用户要求先记录实施计划：将现有按断言 query 检索的流程升级为“理解上下文、制定搜索计划、调用博查、按证据缺口有界补查”的单 Agent 核验流程。详见 [实施计划](PLAN-AGENT-SEARCH.md)。
- 配套 [AI 测试数据计划](PLAN-AI-VERIFY-DATA.md) 记录人工事实种子、AIGC 变体、人工复核、固定资料/真实检索两层评测及 A/B/C 对照。建议首批 30 个种子、约 120 条候选，数量尚未落实。
- 本次仅新增规划文档与交接入口，未修改运行代码、生成样本或调用模型/检索；未改变现有契约、阈值及用户测试环境。接口名、预算参数和排期均为拟议设计，后续实施和验证另记。多立场/多学科 Agent 由其他同学负责。

## 2026-11-16 核验阅读与来源体验修复

- 用户报告轮询回顶、403/404、核验成功率低与界面混乱。本轮已实现修复，尚未提交；没有重启用户服务或自动操作其浏览器。
- 面板采用稳定 DOM：按原句 keyed 更新，未变化轮询不重建条目；变化条目保留来源展开、焦点及滚动锚点。顶部结论计数/筛选、独立滚动结果区、底部操作栏；原句与原因在前，来源/上下文/诊断折叠。打开面板只查看，主动提前核验点按钮。
- 来源提供原文、按标题查找（Bing 搜索页）、HEAD 检查和“打不开”问题反馈；不拼造替代原文 URL。检查只允许当前内容已存来源，唯一外部出口仍 search.js；固定 DNS 地址、逐跳重定向检查、6 秒超时、每日 100 次缓存限额，区别 restricted/missing/unconfirmed。状态不参与事实结论，HEAD 200 不保证浏览器能打开。
- readOnly 读取原人工库：21 条结论中 consistent 1、no_relevant 10、only_low_tier 7、single_source 1、conflict_unclear 1、no_sources 1。仅降低支持数量阈值解释不了多数未定结果；样本少且非独立标注，不作为准确率。
- 对查询先去重复词再按完整词限长，避免对象/条件重复挤掉检索词；提示词强调单一事实。补充 Notebookcheck/中文站、Macworld、CNET 为行业媒体档位 3；中文/英文 Notebookcheck 同出版方去重，论坛与未知医疗站不升级。策略版本写入结论，手动核验不复用旧分级结论。独立支持/反驳数量和自动弹窗门槛未下降。
- 检索不足文案更准确区分“摘要缺信息”和“单一支持待补证”。可用来源增加不代表准确率已验证，需要继续真实使用校准。
- 验证：完整 npm run check **406/406** 单测与 **18/18** 静态通过（`/private/tmp/aw-panel-full-final.log`）。隔离 Chrome 本地桩 **31/31** 浏览器验收通过（`ignore/temp/e2e-verify-JMh3QO/verify-check-report.json`），含连续两次轮询、单条及其他条更新、焦点/滚动/展开保留、403 入口与 390px 窄屏；截图已检查。末次仅修正浏览器桩中单一支持标签与模拟文案矛盾，未改产品代码。
- 对原库三个公开来源作 HEAD 抽查，当时均 200，未复现用户浏览器 403/404；不宣称所有失效链接已修复。未读取网页正文，未调用真实 AI/付费检索，未把私人浏览内容加入 fixtures。
- 原人工测试副本用 update-test 升级，保留数据和 profile；用户重载扩展、刷新 B 站并用原命令重启 3790 服务后生效。

## 2026-11-16 人工体验反馈修复与日常测试

用户授权实施 `record.md` 反馈的全部修复；计划见 `docs/PLAN-DAILY-VERIFY.md`。以下为本轮新增实现，下面旧日期的测试数字保留为历史记录。

- 广告：扩展限定完整 BV/av 视频地址和明确 bvid 入口，过滤广告标记；服务端观测入口同样拒绝畸形或外部地址。首页/搜索/相关推荐均有回归，旧测试库中的历史广告不删除。
- 采集：只选主播放器读取时长，元信息变化可补报；前台连续媒体区间统计，跳转/后台不计，重复区间去重；发送串行，成功后才确认卡片/元信息去重，离线跨路由尾包内存重试；核验前等待字幕冲洗确认。
- 核验：首次 20%（30–180 秒），后续默认 60 秒+120 新字，每视频滚动 24 小时最多 6 个自动轮次。持久输入快照/轮次，3300 新字+700 邻近上下文字预算，失败/中断/无断言分开，不在收尾额外抽取；保留已有结论，历史版本随轮次导出。手动重核及失败重试可用，自动弹窗仍一次/视频、3 次/日。
- AI：原文与原文依据的对象/条件上下文分开；查询和立场同时使用限定。禁止无依据指代、画面实物身份、跨跳转字幕拼句与纯旧上下文重复抽取。去掉数字优先，不凑类型。来源信任和相关性阈值未放宽。
- UI：浮层宽度约束与长文案单行、状态条间距、抽屉避让；所有档位可反馈，任何页面可一键记录问题；可选分类/说明。离线问题队列上限 100，恢复后补交。暂停采集不影响用户主动提交问题。
- 本地诊断：兼容新增 debug_records 表；capture/verify_round 各最多 2000 条、issue 500 条；导出/回放/清空支持。新接口 `/api/issues`、`/api/diagnostics`；抽屉导出 Markdown 摘要，CLI `tools/diagnostic-report.mjs` 可整理 JSONL。诊断白名单不收密钥、请求头或整页。
- 人工环境：`tools/update-test.mjs` 升级现有副本，保留端口、库和 profile；已升级用户 `ignore/temp/e2e-manual-MqGrnv/extension`，端口仍 3790。未停止或重启用户服务、未自动操作其浏览器；用户需用原命令重启服务，在扩展管理页重新加载并刷新 B 站页。
- 验证：完整 `npm run check` 398/398 单测、18/18 静态通过（`/private/tmp/ai-watcher-check-20261116-final.log`）；最后增加新旧字幕边界校验后，相关 21/21 测试与 18/18 静态通过（`/private/tmp/aw-incremental-final.log`、`/private/tmp/aw-static-final.log`）。当前源码共有 399 条单测，最后一条在相关测试中运行。
- 浏览器：`verify-check` 24/24 通过，独立未登录 profile、本地桩页面，同时加载真实 overlay/verify-panel，涵盖长文案、1365/390/683 CSS px、DPR 2、抽屉避让、无断言续核、失败冲洗和弹窗限额。报告 `ignore/temp/e2e-verify-8IpQZZ/verify-check-report.json`；布局截图已人工检查。这里的窄 CSS 视口+DPR 2 是缩放等效布局检查，不冒充真实浏览器缩放手势或 B 站验收。
- `node tools/eval-claims.mjs --check` 报告没有评测样本；不代表核验准确率通过。未联网调用真实模型/检索，本轮未自动访问 B 站；新的提示词效果、广告 DOM 变体、播放采样仍需日常真实使用观察。fixtures 未改动；本轮未提交。

## 2026-11-16 接手修复与继续点

- 时钟：默认 `--clock real` 使用系统时间；新增 `--clock dataset` 冻结于启动时数据末尾 +1ms，`npm run demo` 已接入。不再按数据是否晚于今天自动切换。CLI 与回放边界的回归测试已补，fixture 未改动。
- 验收隔离：`tools/e2e/harness.mjs` 统一新建数据库、profile 和扩展副本，后台地址和 manifest 权限同步替换到 3790+；拒绝真实端口和已占用端口，只等待本次子进程就绪。acceptance、behavior-session、refresh-check、behavior-e2e、verify-check 已接入。AI key 只读环境变量。
- 人工评测：`docs/MANUAL-EVALUATION.md` 已写，`node tools/prepare-test.mjs` 可准备人工测试扩展和空目录。
- 已运行完整 `npm run check`：**382/382 单测、18/18 静态检查通过**；首次沙箱内监听 EPERM 后，获准在沙箱外完成检查。日志 `/private/tmp/ai-watcher-fixes-check.log`。
- 仅本机 Chrome 隔离验收 **已通过**：`node tools/e2e/isolation-check.mjs` 实际加载 MV3 扩展，通过 runtime 消息访问真实 background，确认只连 3792、空测试库、AI 降级；未访问 B 站或调用 AI/检索。报告 `ignore/temp/e2e-isolation-lvF8ZE/isolation-report.json`。此前 `ERR_BLOCKED_BY_CLIENT` 的原因是 Puppeteer 默认加入 `--disable-extensions`，已用 `enableExtensions: true` 修正测试启动选项。测试完成已关闭临时浏览器与服务。真实 B 站采集链路仍需人工评测。
- 原接手报告保留初次审阅的历史失败结果；本节为修复后的进度。

## 1. 一句话现状

一个能在**真实 B 站**上跑通的功能 demo：用户刷视频时，扩展采集"屏幕上看得见的内容"，本地服务做确定性统计 + DeepSeek 打标，右下角悬浮球点开就是**三画像对照**（平台给的 / 你点的 / 你写的目标）＋六条证据式提醒 ＋ 一组"可以点开看看"的推荐。

- 代码：62 个文件，10 次提交，工作区干净。
- 测试：`npm test` **364 / 364**；扩展静态检查 **17/17**。
- 真机验收：`tools/e2e/acceptance.mjs` **21/21**；刷新策略 `refresh-check.mjs` **11/12**；行为门槛补证 `behavior-session.mjs`（10 个视频 → `sample_n=10`、`D(U,P)=0.2427`）。
- 线上库（用户真实浏览）：243 条内容 / 307 次曝光 / 7 次行为；AI 缓存 217 条（打标按内容哈希复用）。

## 2. 现在能做什么

| 能力 | 用户看到的 | 说明 |
| --- | --- | --- |
| 采集 | 悬浮球上的"已采集 N 条 + 当前集中主题" | 只读 DOM：标题 / UP 主 / 时长 / 播放量 / 简介 / 热评 / 已显示的字幕句；不取字幕文件、不读音视频流、不拦截网络 |
| 行为记录 | 抽屉「行为 vs 曝光」 | 只在用户**真的点开**视频时记 `open`，播放 ≥5s 才补 `watch`，搜索页记 `search`；同会话去重 |
| 目标 | 抽屉「我的目标」 | 一句话 + 意图模式 → AI 结构化成主题权重；关键词兜底；「放松」类诉求有确定性兜底（`applyRelaxIntent`，游戏/动漫/影视合计 0.4） |
| 画像 | 「主题分布」百分比条 + 折叠区里的熵 / 重复率 / 来源集中度 / `D(U,P)` / `D(G,P)` | 首屏只留结论、分布、建议、推荐、目标；其余收进「展开细节」 |
| 提醒 | 「结论」区 | 六条规则（输出集中 / 目标差距 / 行为差距 / 重复偏高 / 来源集中 / 范围收窄），门槛不满足时写明缺什么 |
| 建议 | 「建议」区 | 每条带 `topic`，证据必须同主题；库里没有同主题内容时给「去搜索：xxx」 |
| 推荐 | 「可以点开看看」 | 候选 = 刷到但没点开的内容（含搜索页结果），确定性贪心排序，AI 只写一句理由 |

## 3. 代码地图

| 目录 | 职责 | 关键文件 |
| --- | --- | --- |
| `extension/` | Chrome MV3：采集 + 悬浮窗 | `content/capture.js`（扫描与上报）、`content/overlay.js`（悬浮球与抽屉）、`background.js`（**唯一** fetch 出口）、`extract.js` → 软链接到 `src/adapters/bilibili/extract.js` |
| `src/adapters/` | 平台适配器（唯一与平台绑定的一层） | `bilibili/extract.js`（纯函数：`extractHomeFeed/extractSearch/extractVideoPage/canonicalizeUrl/parseCount/parseDuration`）、`replay/generate.js`（固定种子合成日志） |
| `src/core/` | 分析核心：纯函数、无 I/O、不读时钟 | `ring.js`（手写环形队列+计数表）、`heap.js`（手写小根堆）、`metrics.js`（熵/重复率/距离）、`analyze.js`（`buildSnapshot` 六条规则 + `parseGoalText` + `applyRelaxIntent`）、`recommend.js`（`rankRecommendations`）、`constants.js`（主题表/阈值/权重集中在此） |
| `src/server/` | 本地服务（零依赖） | `app.js`（`createApp(deps)`，全注入）、`store.js`（`node:sqlite` WAL）、`ai.js`（**唯一** LLM 出口）、`labeler.js`（标注队列 + 叙述缓存 + 建议清洗）、`main.js`（CLI） |
| `tests/` | 364 条单测 | `core/` 141、`server/` 204、`ext/` 19 |
| `tools/` | 验收工具 | `check-extension.mjs`（静态检查）、`e2e/acceptance.mjs`、`e2e/refresh-check.mjs`、`e2e/behavior-session.mjs` |
| `fixtures/` | 合成回放数据 | `replay-14d.jsonl`（680 曝光，逐字节可复现） |

## 4. 必须知道的口径（改代码前先读这段）

1. **曝光 P 只统计 `home` / `video_related`**。搜索页结果是你主动拉的，另计 `window.search_pull_count`，不进 P、不进熵/重复率/来源集中度。
2. **曝光去重按"访问"**：同一 `(session, page_context, canonical url)` 只算一次；换页或新会话才算新曝光——这样"重复曝光率"才真的在数重复。
3. **视频页的 `page` 只补全元信息**（简介/热评），不算曝光；用户点进去这件事记在行为侧（`open`）。
4. **`open` + `watch` 对同一内容合并成 1 个行为样本**，门槛 `minBehavior = 10`。所以短会话里 `U` 不可用是**设计**，不是 bug；界面必须写"有效正向行为 N 条，低于门槛 10"而不是硬给数字。
5. **阈值是演示校准值**（曝光 ≥20 / 已知主题 ≥60% / 熵 <0.45 / `D` >0.30 / 重复率 >0.35 / 单一来源 >0.40），比规划书的 50/80% 低，否则一次会话永远看不到提醒。界面与 `alerts[].thresholds_used` 原样披露，不冒充学术标准。
6. **合成数据必须标 `origin="synthetic"`**，界面常显 `data_mode`。演示库（`data-demo/`）与真实库（`data/`）分开，混用会得到 `mixed`。

## 5. 运行与运维

```bash
# 服务（3789，真实库 data/）
zsh -c 'source ~/.zshrc; npm start'

# 装扩展：手动（持久，推荐）：chrome://extensions → 开发者模式 → 加载已解压 → 选 extension/
#           或一次性：npm run chrome（CDP 装载，不跨浏览器重启）

# 断网/无 key 演示（合成数据，data_mode=synthetic）
npm run demo

# 质量
npm test && node tools/check-extension.mjs
zsh -c 'source ~/.zshrc; node tools/e2e/acceptance.mjs'
```

**端口纪律（踩过的坑）**：3789 是用户真实使用的端口，任何自验/子任务一律用 3790 以上。曾有一次测试服务占用 3789，把用户真实浏览数据写进了临时库。

**数据在哪**：`data/aiwatcher.db`（SQLite）、`data/ai-cache.jsonl`（AI 打标缓存）。清空：抽屉「清空」或 `POST /api/reset`；搬走：`GET /api/export`（JSONL）。两者都在 `.gitignore` 里。

## 6. LLM 调用清单（全部集中在一处）

只有 `src/server/ai.js` 会发 LLM 请求（有静态断言锁住）。四个功能点：

| 功能 | 触发 | 每次量 | 缓存 |
| --- | --- | --- | --- |
| 内容打标 | 新内容入库 | ≤8 条/请求，并发 2 | 按 `sha1(title\|desc\|comments)`，重复曝光 0 请求 |
| 目标结构化 | 用户点「保存目标」 | 1 次 | 无（用户手动触发） |
| 叙述 + 建议 + 推荐理由 | 数据指纹变化时 | **1 次**（三者合并） | 按指纹；重复打开抽屉 0 请求 |
| — | 无 key / 报错 | 不发请求，走关键词与模板句，`why` 为 null | 降级结果**不写缓存** |

实测特征：数据不变连点两次抽屉 `requests` 不增；只有曝光变化 +1；全新内容 +2（1 打标 + 1 合并）。打标文本量很小（首页卡片只有标题），成本随**唯一内容数**增长，与曝光次数无关。

## 7. 已知限制与技术债

**影响用户**

1. **评论需登录态**：未登录时 B 站评论区只有"登录后查看"，`comments` 为空。抽取逻辑已用本地 DOM 复刻验证（8 条上限、穿透 `bili-comments` shadow root），未登录不绕过。
2. **未登录首页是大众热门流**，不是个性化推荐；画像要准必须登录。
3. **CDP 装载的扩展不跨浏览器重启**（Chrome 156 已忽略 `--load-extension`），长期用走 `chrome://extensions` 手动加载。
4. **手动刷新会丢焦点**（内容不丢）：refresh-check 11/12 的那 1 项。
5. **`minBehavior=10`** 意味着点 1—3 个视频算不出 `D(U,P)`，界面会说明缺多少证据。

**影响维护**

1. **`extension/extract.js` 是软链接**指向 `src/adapters/bilibili/extract.js`（DOM 规则只有一份）。macOS/Linux 正常，Windows clone 会断链。
2. **合成日志生成器已与目标解析解耦**：`generate.js` 自带冻结的目标向量。以后可以放心改目标算法，不会带偏 `fixtures/`（这个坑踩过一次，两个 determinism 测试红）。
3. **`--seed` 会清空服务同款库**（默认行为，会打印清了多少条）；`--append` 才追加。演示库务必独立 `--data-dir`。
4. **时钟（2026-11-16 更新）**：默认 `--clock real` 使用系统时间。演示显式指定 `--clock dataset`，冻结在启动时数据末尾 +1ms，包含半开窗口的最后一条记录；启动日志标 `(dataset, frozen)`。空库不能启用 dataset，需先在独立目录灌数据。冻结模式不适合持续采集。
5. **建议 schema 在演进**：`topic / basis / evidence[{content_id,title,url,count}] / search{keyword,url}` 是后来加的（只增），扩展里不得硬编码搜索地址（地址一律由服务端给）。

## 8. 下一步：内容可信度核验（只叙述）

### 8.1 用户设定的目标

当用户点击一个内容时，帮助他判断这条内容**是否全面、客观**。具体设想：先判断当前观看的是哪类内容 → 如果是资讯/知识这类"事关对错"的内容，就上网搜索相关关键词求证 → 如果与事实不符/偏离/不完全正确，弹窗提醒并给出求证链接；如果是正确的，则只在用户点开弹窗时显示"内容无误"，并可推荐几个相关链接。

### 8.2 这件事在项目里的位置

它不是我新加的一块功能，而是把已有的"**内容价值**"维度从"这条内容对我有没有用"扩展到"这条内容说的对不对"。现在的画像是**横向的**（你看的是什么、和你的目标差多远、有没有变窄），这一步是**纵向的**（单条内容本身站不站得住）。前者的结论永远只对"样本分布"负责，后者必须对"这条内容的具体断言"负责——两者的证据标准和免责口径完全不同，实现时要分开写、分开显示。

它也天然接住了老师建议里的两条：完整推荐一个事件的多方位报道、分析内容的营养价值。区别在于：那时靠人工维护的参考池，这里是靠外部检索自动化——**能力更强，风险也更高**。

### 8.3 它大概怎么跑（叙述，不是实现方案）

1. **门控**：先判断这条内容该不该被核验。娱乐、vlog、纯观点、玩梗类的"对错"没有意义，核验它们只会制造噪音和误报。判断依据可以来自已有的 `topics` 与打标得到的 `content_type`，而不是再引入一个新模型。
2. **抽断言**：从标题、简介、热评里抽出**可被外部核验的具体陈述**（数字、时间、事件、因果、引用），而不是对整条内容给一个笼统的"真/假"。一条视频里可能只有一两句话是可核验的，其余是作者观点——这个区分必须在输出里体现。
3. **求证**：拿这些断言去检索，找**多个独立来源**，看它们是否一致。关键不是"搜到了什么"，而是"**是否互相矛盾**、是否只有单一来源、是否明显偏离常识或官方口径"。
4. **分档输出**：与事实不符 / 部分偏离 / **无法判定** / 未发现问题。前两档才主动打扰用户，后两档静默，用户点开才看得到。（原设想的"信息不完整"档位已于 2026-11-06 去掉，理由见 `docs/VERIFY-SPEC.md` §2.1。）

### 8.4 必须提前想清楚的边界（不排期，但会影响设计）

- **"搜不到"不等于"错"**。绝大多数真实内容你搜不到反证，这不是错误证据。没有证据时唯一诚实的输出是"无法判定"。
- **观点与事实必须分开**。视频里"我认为 X 会崩"不是可核验断言；"X 在 2024 年涨了 30%"才是。把观点当事实核验，是这个功能最容易出的丑。
- **单一来源不能算"一致"**。两个媒体转同一篇通稿不算两个来源。
- **时效**：去年的数据今年可能已经变了，结论要带时间戳与适用范围。
- **打扰成本不对称**：误报"这条是错的"比漏报一次更伤——用户一旦被冤枉两次，就会关掉弹窗，功能等于废掉。阈值应当明显偏向"不打扰"。
- **和现有免责口径一致**：不能说"这条内容虚假"，只能说"在检索到的来源里存在矛盾/未找到支持"；每条结论必须能点到具体链接。
- **成本与延迟**：每次点击至少一次检索 + 一次判定，比现在的打标贵一个量级。可能需要"只对用户停留超过 N 秒或主动点开核验按钮的内容做"，而不是每条都跑。

### 8.5 与现有代码的衔接点（只点到位置，不展开设计）

- 记录层：`ContentItem` 已有 `topics`、`value_notes`、`facets`，核验结果适合挂在 `value_notes`（扩展）或新开一个平行字段，而不是塞进现有的打标结果里混用。
- 分析层：现有六条规则都是**窗口级统计**，核验是**单条内容级**判断，不要写成第七条 alert——它会污染提醒的语义。
- 交互层：抽屉现在有「结论 / 主题分布 / 建议 / 可以点开看看 / 我的目标」，核验提示适合作为视频页上的**独立浮层**（用户在视频页时才有意义），而不是塞进抽屉。
- AI 出口：新增检索与判定仍然只能走 `ai.js`（外加一个新的"外部检索"工具），保持单一出口与账号级成本可控。

### 8.6 建议先把这三件事定下来再动手

1. 判定结果的档位与文案（尤其"无法判定"这一档要不要给用户看）；
2. 打扰策略（什么情况下主动弹、什么情况下静默）；
3. 检索源范围与来源可信度分级（否则"多来源一致"这句话站不住）。

---

### 8.7 进度（2026-11-05）

已实现（未做真机验证，待 `docs/TEST-SUBTITLE.md` 的结果）：**屏幕字幕与观看覆盖采集**（契约 §11；字幕只读屏幕上显示的那一句，并记录用户真的看过的区间。注意：因为只拿得到显示过的字幕，**无法**告诉用户"跳过的部分说了什么"，只能说"你只看了 X%"，见 `docs/VERIFY-SPEC.md` §3）、**核验阶段 1**（门控 + 断言抽取，`GET /api/verify`，不联网检索）。
已实现：**检索适配器** `src/server/search.js`（SearXNG / 博查可切换；串行+最小间隔、缓存、每日额度、引擎熔断、相关度过滤、摘要清洗；不用 Google 系，见 `docs/IDEAS.md` §3.1 与 `docs/PLAN-VERIFY.md`）。
已实现（2026-11-06）：**立场判断、档位聚合、落库与接口**（`POST /api/verify` 启动、`GET /api/verify` 读取、`POST /api/verify/feedback`；口径 `docs/VERIFY-SPEC.md`，契约 §12）。真机首批结果与发现见 `docs/PLAN-VERIFY.md`「阶段 3 + 4 已实现」。
已实现（2026-11-09）：视频页核验浮层（阶段 5，`extension/content/verify-panel.js`，见 `docs/PLAN-VERIFY.md`）。未做：评测集与阈值校准（阶段 6）。口径草案见 `docs/VERIFY-SPEC.md`；平台协议核查与使用纪律见 `docs/COMPLIANCE.md`。
一个修正：本文 §8.3 说门控可用"打标得到的 `content_type`"，但此前 `content_type` 并没有落库；现已并入 `items.value_notes.content_type`（旧数据没有，门控退回只按主题）。

## 9. 接手清单

**第一天上手**：`npm test` → `npm run demo` 看合成画像 → `npm start` + 手动装扩展 → 真实刷 2 分钟 → 打开抽屉对照 `docs/ARCHITECTURE.md` 里的口径表和代码。

**最容易踩的三个坑**：① 3789 端口（用户真实库）；② 改目标解析前先看 `generate.js` 是否还在 import（现已解耦，但别把它接回去）；③ 改 `overlay.js` 后必须 `node --check` + 刷新扩展，CSS 插错会让整个悬浮球不渲染（踩过一次）。

**判断"能不能改"的三个测试**：`tests/core/determinism.test.js`（确定性）、`tests/server/llm-single-exit.test.js`（LLM 出口唯一）、`tools/check-extension.mjs`（扩展不越权：fetch 只在 background、链接必须带标题、首屏不显示指标数字）。
