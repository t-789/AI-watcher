# AGENTS.md — AI Watcher

本文件供 Codex 及后续开发代理使用。沟通、文档、注释和提交说明使用中文；代码标识符与 API 名保持英文。

## 项目定位与资料使用

AI Watcher 是数据结构课程项目，使用 **B 站网页版 Chrome MV3 扩展 + 本地 Node.js 服务**，面向单平台、单用户。中期检查后确认以**根据用户需求推荐视频**为核心方向。用户可以写下自己想看的内容，助手从观察窗口内出现过、且没有点开或播放记录的视频中选出候选，并解释推荐理由。候选不足时如实说明。

- 推荐观察保留曝光 P、行为 U、用户目标 G 的对照与六条提醒。P 描述已记录的推荐内容，U 描述已记录的用户行为，G 来自用户表达的需求。浏览分析可以描述“最近多次出现同一来源”等可观察现象。不得由这些样本推断 B 站给用户的画像、标签或推荐意图，加上“可能”也不例外。
- **现有实现与新方向的差距**：浏览分析事件 E19 的“平台可能把你归进某一类”与上述边界冲突，仍待调整。E9 中“像在试哪一种能留住你”等解释平台意图的文案也待复核。相关事件定义见 `src/core/stream-analysis/events.js`。
- 视频页的「内容核验」核对具体事实断言。「专业视角」补充事件资料，在证据支持时提示具体说法的适用局限。帮助用户判断、提供可选建议，不代替用户操作平台，不评价平台或用户，不给用户做心理诊断。
- 默认安静、误报优先控制；样本或证据不足时明确说明，不补编结论。
- 对视频整体作偏激、片面判定尚未纳入已确认范围。

开始相关工作前按需阅读：

**涉及前端设计、页面改造或交互优化，必须先读 [前端设计规范](docs/FRONTEND_DESIGN_SYSTEM.md)。** 如涉及已有专属 `AGENTS.md` 的目录，同时读取并遵循对应目录的规则。

1. `README.md`：运行方式与已知限制。
2. `docs/DECISIONS.md`、`docs/OPEN-QUESTIONS.md`：已确认立场与未决事项。
3. `docs/HANDOVER.md`：统计口径和开发历史。修改 `src/core/` 前先读 §4。
4. `docs/CONTRACT.md`、`docs/ARCHITECTURE.md`：数据契约和实现架构。
5. 核验接口见 `docs/CONTRACT.md`，当前判定规则见 [事实核验规范](docs/VERIFY-SPEC.md) 与下文「AI 与核验」。历史依据可查[中期核验规范](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-SPEC.md)和[阶段计划](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY.md)。陪看思路见 `docs/BRAINSTORM-WATCH-TOGETHER.md`。动态核验门槛仍在讨论，尚未实施或校准。[讨论稿](docs/BRAINSTORM-VERIFY-THRESHOLDS.md)
6. 采集和浏览器相关：`docs/COMPLIANCE.md`、`docs/TEST-SUBTITLE.md`。
7. 11 月 16 日接手快照见 `docs/PROJECT-REVIEW-2026-11-16.md`，人工评测流程见 `docs/MANUAL-EVALUATION.md`。
8. 使用冻结的事实核验测试集 v1 做回归、对照和汇报时，先读 [Agent 测评指南](docs/FACT-EVAL-V1-AGENT.md)。首次配置及结果解读见 [人工使用指南](docs/FACT-EVAL-V1.md)。
9. （人工编写）在进行修改前先运行git pull拉取最新代码。如果你是子智能体则忽略。

中期检查已结束。最终汇报、演示页面、API 成本和扩展开销测量材料归档在 `midterm-pre/`。[最终 PPT](midterm-pre/AI-Watcher-Midterm-final.pptx) · [投屏入口](midterm-pre/投屏入口.html)

资料存在版本差异：

- `midterm-docs/` 是另一套中期需求、研究建模与实验方案，**不是当前代码的实现说明**。其中的“已完成”“已修复”可能只指文档建模完成，不能据此宣称功能或实验完成。
- 中期方案的 12 类主题、JS 散度、六维评估、Python 接口示例和 YAML 参数均不能直接替换现有契约。主画像和浏览分析各自的分类与分母见下文「分析口径与确定性」。浏览分析实际加载 `config/stream-analysis/` 下的 JSON。
- 文档冲突时，先区分现有实现、已确认决定、待定方案；遵循用户当前指示。未经范围确认，不因为较新的方案出现“必须”就扩展产品或改变原有边界。普通修复、阅读和已授权工作不需要反复申请确认。
- `ignore/`、`雏雁2026/` 是本地历史与申报资料，不随仓库提交；不能成为运行必需依赖。旧任务分工表是历史记录，不代表当前必须启动并行代理。

**开题背景（2026 年 10 月）**。四人组以“用 AI 对抗 AI，也用 AI 帮用户重新理解 AI”为出发点。开题材料 `ignore/initial_plan.md`、`ignore/AI_Watcher_开题汇报(1).pptx` 中的“平台输出反向画像”及滞后、放大、范围收窄、相互强化四种关系属于早期研究设想。中期检查采纳了老师的建议，转向依据用户需求推荐视频。`ignore/advice.txt` 记录了开题阶段对多方报道、内容“营养价值”、用户与平台博弈和避免以偏概全的建议。开题分工为秦子宸（需求与验收）、吴秉宸（界面与体验）、曾弘远（分析与集成）、刘正扬（实验验证与交付，仓库主要使用者）。早期开发由 DeepSeek 的 harness 辅助，2026-11-03 起交接给 Claude Code。

## 技术栈与代码地图

前端是 Chrome MV3 扩展，使用原生 JavaScript、DOM、内嵌 CSS 和 Shadow DOM。后端使用 Node.js ≥22.5、ES modules、`node:http` 和 `node:sqlite`（WAL）。无编译步骤、无生产 npm 依赖。`npm run prepare-extension` 复制生成可加载的 `dist/extension/`，生成目录中的抽取模块来自唯一源码。

内容脚本从 B 站页面采集已渲染信息，通过 `chrome.runtime` 消息交给 `background.js`，由后台转发到绑定在 `127.0.0.1` 的本地服务。服务端校验、存储并计算结果，扩展按返回数据渲染。浏览分析使用独立的 `/api/mine/*` 和 `mine.db`，从主模块读取用户目标，遵守全局暂停，全局清空同时清理其数据。

| 路径 | 职责与约束 |
| --- | --- |
| `src/adapters/bilibili/extract.js` | B 站 DOM 抽取规则，模块顶层不能访问 document |
| `extension/extract.js` | 指向上述文件的符号链接；不要维护第二份抽取逻辑 |
| `extension/content/capture.js` | 曝光、open/watch/search、屏幕字幕及播放区间采集 |
| `extension/manifest.json` | MV3 权限、模块型 service worker、内容脚本注册和抽取模块资源声明 |
| `extension/content/overlay.js` | Shadow DOM 悬浮球和抽屉，管理「推荐观察」「内容核验」「用户设置」及推荐观察的子视图 |
| `extension/content/verify-panel.js` | 抽屉内的内容核验页、自动展开限额、反馈 |
| `extension/content/stream-analysis-panel.js`、`extension/content/stream-analysis-collect.js`、`extension/content/stream-analysis-visibility.js` | 「浏览分析」呈现、独立采集与可见性计时 |
| `extension/content/perspectives-panel.js`、`src/features/perspectives/` | 视频页「内容核验 → 专业视角」默认支持手动分析。自动分析沿用用户已保存的开关，首次选择前可用 `PERSPECTIVES_ENABLED=1` 默认开启。`PERSPECTIVES_ENABLED=0` 停用整个模块 |
| `extension/background.js` | 扩展唯一 fetch 出口，转发到本地服务，必须保留超时 |
| `src/server/main.js` | CLI、依赖组装、回放与服务启动 |
| `src/server/app.js` | HTTP、归一化、参数校验；依赖通过 createApp(deps) 注入 |
| `src/server/store.js` | SQLite、增补表、JSONL 导出与清空 |
| `src/server/stream-analysis/`、`src/core/stream-analysis/` | 浏览分析从指标和情形出发，对 20 个事件作三值判定，输出主结论及“这次我看了什么 / 平台正在推荐什么”两栏依据。见[统计口径](docs/STREAM-ANALYSIS-SPEC.md)、[事件定义](docs/EVENT-LAYER-SPEC.md)和[展示规范](docs/DATA-DISPLAY-SPEC.md) |
| `src/server/ai.js` | 唯一 LLM 出口，DeepSeek；输出校验、缓存、降级 |
| `src/server/search.js` | 唯一检索出口，在线服务只用博查，含限流、预算、缓存、熔断与正文读取 |
| `src/server/labeler.js` | 打标队列、叙述缓存、建议证据清洗 |
| `src/server/verifier.js` | 门控→抽断言→检索→来源选择→立场→聚合→落库 |
| `src/core/` | 纯函数分析；ring 环形队列、heap 小根堆、画像、推荐、覆盖、来源与核验 |
| `src/adapters/replay/generate.js` | 固定种子合成数据生成器，与目标解析解耦 |
| `fixtures/` | 含合成回放数据。`verify-eval/` 有固定开发用例和脱敏现场回归样本，人工标注状态及用途见[样本说明](fixtures/verify-eval/README.md) |
| `tests/`、`tools/` | 单测、静态检查与浏览器验收工具 |

主服务常用接口包括读取 `/api/status`、`/api/profile`、`/api/export`，以及写入 `/api/ingest`、`/api/goal`、`/api/feedback`、`/api/pause`、`/api/reset`。核验结果及反馈使用 `/api/verify`、`/api/verify/feedback`。完整字段见 `docs/CONTRACT.md`。

## 产品设计与前端体验

- 从真实用户进入悬浮球和抽屉时想完成的操作出发，优先解决读懂结论、查找依据和执行下一步的困难。视觉层级服务于理解与操作，保持统一、克制、成熟，避免通用 AI 仪表盘式的卡片堆叠和无助于使用的装饰。
- 提供用户可自主调整的界面字号。清楚区分标题、正文与辅助信息，避免没有独立信息价值的嵌套小标题。具体字阶、配色与组件参数以已审核的前端设计规范为准。
- 视频与核验来源链接带标题。建议中的搜索链接使用服务端提供的地址，并与打开视频的入口区分。
- 先给用户能读懂的结论和解释，再提供可展开的详细数据、分析依据与适用范围。保留样本、窗口、阈值、数据来源和证据限制，简化措辞时保持原有统计与核验含义。
- 使用简洁的产品文案，避免聊天式措辞、AI 自我描述和开发内部术语。让操作入口、结果和恢复路径符合预期，覆盖正常、空、加载和错误状态，兼顾样本不足和离线降级。

## 前端 Skill 协作

调用前根据当前环境的技能列表和对应 `SKILL.md` 核对名称与可用性。已核对的本机调用名如下，其他环境以实际登记为准。

| Skill | 调用名 | 分工 |
| --- | --- | --- |
| OpenAI Frontend | `$frontend-skill` | 统筹视觉方向、页面构图、前端实现与视觉质量 |
| UI UX Pro Max | `$ui-ux-pro-max` | 提供设计系统、设计模式、配色、字体与 UX 建议，沿用已确认的项目设计决策 |
| Vercel Web Design Guidelines | `$web-design-guidelines` | 实现后独立审查改动范围内的可访问性、交互、响应式与前端质量 |

- 复杂改造先分析现状并比较方案，再由 OpenAI Frontend 统筹获批方案的实现，完成后由 Vercel 指南做独立检查。UI UX Pro Max 的建议作为设计输入，调整已确认规则须先取得用户确认。
- 建议有冲突时，以用户确认的产品要求和已审核的项目设计系统为准。按任务复杂度选用，局部修改按需调用。当前环境未暴露相应 Skill 时，说明可用性并按项目规范继续完成已授权工作。

## 必须保持的工程与产品约束

### 变更范围与工作区

- 开始改动前检查 `git status --short` 和相关 diff，识别并保护已有的未提交改动。提交、推送或回滚须有用户明确授权。
- 优先复用现有组件、交互和技术栈。引入大型依赖须先确认。前端任务保持采集范围、统计口径、算法、API 和后端行为，确需联动时先确认范围并遵循对应契约。

### 数据与运行隔离

- **3789 + `data/` 是用户真实使用环境。自验服务用 3790 以上端口及独立临时 `--data-dir`；单测可用端口 0 让系统分配。** 不接管、停止或重置真实服务。
- `--replay --seed` 默认清空目标库，`--append` 才保留。使用前核对目录，不对 `data/` 执行 seed/reset。
- 演示数据标 `origin="synthetic"`，界面披露 `data_mode`。真实库、合成库和测试库分开。
- E2E 统一走 `tools/e2e/harness.mjs`。默认端口以各脚本为准，可用 `E2E_PORT` 覆盖；使用 CDP 端口的脚本支持 `E2E_CDP_PORT`。每次创建全新数据、未登录 profile 和扩展副本，副本 background 与 manifest 同步改端口；端口已占用直接退出，不轮询并接管其它服务。不要绕过这层使用原扩展做自动验收。
- 默认 `--clock real` 使用系统时间；演示显式 `--clock dataset`，冻结在启动时数据末尾 +1ms。冻结模式不用于真实采集，空库会拒绝启用。不要恢复依据日期自动切换时钟。
- 浏览器自动化只用独立、未登录的临时 profile；真实账号只人工浏览。不要因为目录名像测试 profile 就假设里面一定没有登录状态。
- 不公开真实浏览数据库、导出记录、评论、账号状态和私人截图；不把它们放入 fixtures。

### 采集与外部请求

- 在 B 站仅采集已渲染页面文字及用户打开字幕后显示的句子；不取完整字幕文件、不读音视频流、不拦截网络、不调平台内部接口、不进行账号写操作。
- “DOM 已加载”只说明卡片已渲染。主画像的推荐卡片抽取没有视口可见比例或持续时间门槛。浏览分析采集器单独使用可见比例和持续时间门槛。涉及曝光精度时核对各自口径，避免把任一口径说成用户确实看见。
- LLM 请求只能在 `ai.js`，检索请求只能在 `search.js`；保留可注入 fetch、超时、缓存与降级。
- 外部能力沿用单一出口、可注入 fetch、超时和降级机制。LLM 出口有 `tests/server/llm-single-exit.test.js` 回归。检索保留串行请求、最小间隔、每日额度、熔断和相关性过滤。在线检索只走博查 API，不启动或请求 SearXNG。
- `SEARCH_PROVIDER=auto|bocha|none` 控制在线检索。默认 auto 与 bocha 都只用博查。配置见 README，博查接口见 `docs/Bocha.md`。底层 SearXNG 适配器及旧缓存仅供历史兼容测试和离线复盘，不属于产品运行路径。
- API key 可由环境变量提供，或通过抽屉内的扩展来源隔离表单写入当前 Windows 用户的本机加密凭据。密钥字段仅允许在扩展表单与凭据保存链路处理，不进入 B 站页面 DOM、项目文件、浏览数据库、扩展存储、日志或 HTTP 响应。不得读取或打印用户 shell 配置中的密钥。
- 发给模型的内容按功能白名单组织。打标使用标题、简介前 300 字、UP 主、时长和至多 3 条热评（每条至多 100 字）。目标文本、画像统计与候选摘要仅用于对应功能。抽断言时可增加已显示字幕，事实核验可使用公开检索标题与摘要。仅在显式启用正文补查时，才可增加所选第三方公开来源中与断言相关的段落。不得扩大为整页、音视频或账号信息。

### 分析口径与确定性

- `src/core` 不做 I/O、不读系统时钟、不联网、不写 console；`now` 从参数传入。相同输入、目标与时间应给出确定性结果。
- 保留手写环形队列和小根堆；这是课程的数据结构实现。不要把所有功能描述成增量 O(1)：快照还有排序、全量遍历，推荐还有贪心排序。
- 主画像固定 10 个主题：`tech science game anime film_tv music study life sports news`。分布差异采用总变差距离 `0.5 * Σ|a-b|`。推荐曝光 P 合计 `home` 与 `video_related`，搜索曝光另计。视频页 page 只补元信息，不算推荐曝光。
- 浏览分析使用 `config/stream-analysis/category.json` 中的 12 个类目。计算平台侧分布时每次只取一个推荐上下文，默认优先首页，没有首页样本时可取视频页相关推荐。搜索结果单列计数。
- 曝光按会话、内容、页面上下文和访问序号去重；同会话同内容的正向行为取最大权重，open/watch 不重复计样本。
- `minBehavior=10`；不足时保留不可用状态与原因，不强行产生 D(U,P)。接口通过 `thresholds_used` 保留演示校准值，推荐观察的提醒依据按前端设计规范呈现。
- `src/core/recommend.js` 从观察窗口内已记录的曝光视频中选候选，排除同一窗口内已有 open/watch 记录的内容。排序综合目标匹配、主题覆盖缺口、来源多样性和新颖度。目标缺失时目标匹配项为零，不声称符合用户需求。候选和顺序由代码确定，模型只写理由，不能新增链接。
- 固定种子 fixture 不得随目标解析变化而漂移。修时钟相关测试应注入/控制时间或使用测试专用数据，不滚动改写仓库 fixture 来掩盖失败。
- 主画像主题、权重与阈值见 `src/core/constants.js`。相同的 JSONL、目标与 `now` 应得到逐字节相同的 `buildSnapshot` JSON，回归见 `tests/core/determinism.test.js` 和固定样本 `fixtures/replay-14d.jsonl`。行为样本不足时说明距离可用样本数还差多少。
- 契约与数据库采用兼容增补；破坏性变更必须明确迁移方案并更新契约。

### AI 与核验

- AI 负责标注、抽取、逐来源立场识别和表达；最终统计、排序、核验档位与打扰策略由代码决定。确定性聚合不意味着上游模型判断已经准确。
- 模型输出逐字段校验；断言和引文必须来自输入原文，只能引用给定 id。非法内容丢弃或按既定规则降级，不替模型补编。
- 无 key / 断网 / 失败如实降级；降级输出不作为成功模型结果写缓存。
- 打标按内容哈希缓存，画像叙述、建议与推荐理由合并请求并按数据指纹缓存。打标可降级为关键词规则，叙述使用本地模板。
- 事实核验使用结构化的新 `assessment`，界面显示「错误／倾向错误／来源矛盾／倾向正确／正确」，资料不足保留「待补证」。旧 `verdict` 是同批材料按原档位和计票规则计算的四档兼容投影。门控另有 `not_applicable / pending`。
- 核验默认使用 `legacy` 检索策略。`VERIFY_SEARCH_STRATEGY=agent` 启用有预算上限的规划与补查。`VERIFY_FETCH_BODY=1` 单独控制第三方公开网页正文补查，默认关闭。
- 事实核验来源按一手原件、可追溯报道或实测、参考链接三档处理。名单分文件维护于 `config/fact-verification/`。按原件归组，参考链接不计票，保留主体、时间、指标与引文校验。新入口见 `src/core/fact-sources.js`，聚合见 `src/core/verify.js`。
- 只有至少两份独立反驳形成的「错误」及双方均有票的「来源矛盾」可自动展开。手动越过门控、旧策略或用户已标记判错的结论排除在外。用户设置保留按断言类别的静音偏好，前端检查同视频去重及每日限额（最多 3 次）。未完成校准不得宣称低误报率已获验证。
- 增量核验默认首轮 20%（30–180 媒体秒）、后续 60 秒+120 新字、每内容滚动 24 小时最多 6 次自动轮次；轮次诊断有界存储，人工环境可复用并用 `tools/update-test.mjs` 升级扩展。
- 核验轮询用 `GET /api/verify?peek=1`，它不调模型；普通 GET 可能重新抽断言；POST 启动完整核验。
- 核验与窗口级六条 alerts 分开；不承诺知道用户跳过部分的内容。
- 保留画像禁用短语及核验定性词检查。事实核验的固定结论标签以 `ASSESSMENT_LABELS` 为准，模型及其他文案仍受禁用词约束。阈值和口径修改同步更新代码、规范和展示字段。
- 观察结论和浏览分析主结论使用自然语言描述有数据支持的现象和限制。浏览分析的 AI 改写默认关闭，开启后只改措辞，事件判定和依据由代码生成。生成提示、输出校验和本地模板都遵循上述产品边界。指标、数值、阈值和口径在相应依据中查阅。

## 开发、验证与交付

复杂 UI 改造包括多个界面的结构重排、关键交互流程调整，以及全局视觉体系改动。按以下顺序推进：

1. **需求分析**。明确用户当前任务、阻碍、影响范围与验收目标，核对代码和已确认决策。
2. **设计方案**。先交代信息结构、关键状态、交互变化与证据展示方式，必要时提供草图。
3. **用户审核**。复杂改造须在方案获得用户确认后再进入大规模编码。已授权的小范围修改按明确目标推进。
4. **前端实施**。按确认范围复用现有机制，补齐交互、状态和文案。
5. **质量检查**。检查变更，执行与范围相匹配的测试及扩展静态检查，如实记录通过、失败和未执行项。
6. **实际页面验收**。在隔离 Chrome 验证改动涉及的页面和交互，分别记录合成页与真实 B 站结果。

```bash
npm test
node tools/check-extension.mjs
npm run check
node tools/eval-claims.mjs --check
node tools/eval-verify.mjs --check        # 校验固定核验用例
node tools/eval-evidence.mjs --check      # 校验冻结证据样本
node tools/benchmark-verify.mjs --check   # 校验成本测试口播；--live 才调用真实模型与检索
node tools/prepare-test.mjs
node --check extension/content/overlay.js  # 修改悬浮球或抽屉后先查脚本语法
node tools/e2e/acceptance.mjs             # 隔离 Chrome，在真实 B 站验收
node tools/e2e/verify-check.mjs           # 本地静态页与服务桩，核验抽屉交互
node tools/relabel.mjs --data-dir <临时数据目录>   # 打标规则改版后查旧标注条数；加 --yes 才真正重标
node src/server/main.js --port 3790 --data-dir /private/tmp/ai-watcher-dev
node src/server/main.js --replay --data-dir /private/tmp/ai-watcher-replay
```

- 正常使用由用户启动 `npm start`；默认真实库。演示命令 `npm run demo` 会 seed `data-demo/` 并使用默认端口、dataset 时钟，不作为无人检查的自验命令。人工测试使用 prepare-test 输出的服务命令和扩展路径。
- E2E 的可选依赖 `puppeteer-core` 放在 `ignore/temp/e2e-deps`，不要为单次验收给生产项目引入依赖。
- 功能修改跑相关单测及项目检查；采集/UI 修改额外语法检查和适当浏览器验收，先检查端口、数据目录和 profile。
- 测试失败须区分实现缺陷、环境权限与测试前提失效。不要把历史测试数字当作当前结果；不要把 mock/静态验收说成真实 B 站验收。
- 新功能先在 `docs/` 单列方案。实现后同步契约和功能说明，限制记入 README「已知限制」和架构文档，进度写入交接文档。区分已实现、已验证、待校准、待决定，本文件主要保留长期规则。
- 只有用户要求时才提交；提交格式 `type(scope): 中文说明`。不要覆盖无关改动。

## 根据用户反馈维护项目指令

收到用户对设计、代码或交互的纠正后，先判断适用范围，再决定是否更新规范。以用户已确认、能指导后续同类任务的要求为准。

| 反馈性质 | 处理方式 |
| --- | --- |
| 一次性任务要求 | 只用于当前任务。临时需求、单次修改决定和未经确认的设计猜测留在任务上下文。 |
| AI Watcher 特有的产品设计原则 | 全项目原则写入根 `AGENTS.md`，具体视觉、交互和文案规范写入 `docs/FRONTEND_DESIGN_SYSTEM.md`。 |
| 长期工程规范 | 全项目通用规则写入根 `AGENTS.md`。仅对前端源码目录适用且确有独立维护需要的规则，写入该目录的 `AGENTS.md`。 |
| 三个 Skill 的协作流程 | 在根 `AGENTS.md` 的「前端 Skill 协作」中维护分工、使用时机与冲突处理。 |

- 修改前检查对应规范。已有同义规则时直接遵循，确需修正时就地更新。对适用范围或是否已经确认有疑义的反馈，先按当前任务处理，待确认后再纳入规范。
- 修改前向用户说明反馈属于哪一类、拟调整哪份文档及其适用范围。修改后展示本次对应差异。
- 维护规范时仅改相关指令或设计文档。业务代码的改动须由当前任务另行授权。
