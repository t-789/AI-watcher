# AI Watcher 测试集设计

适用基线为 `215c7fe`。本文记录功能覆盖、编写缺口和文件职责。安装与隔离环境见[人工测试指南](TESTING-QUICKSTART.md)，现行规则从[文档索引](README.md)进入。表中的「已有」表示静态定位到相关用例，执行结论由各次报告记录。

## 1. 文件结构

```text
docs/
  TEST-SET-DESIGN.md            功能覆盖矩阵、用例职责与验证顺序
  TESTING-QUICKSTART.md         环境、安装和隔离验收入口
  MANUAL-EVALUATION.md          人工试用、标注与问题反馈
  FACT-EVAL-V1.md               v1 评测运行与结果解读
  FACT-EVAL-V1-AGENT.md         旧评测入口，指向合并后的指南
tests/
  core/                       算法、纯函数及核验计票
  server/                     HTTP、SQLite、降级和任务状态
  ext/                        DOM、消息、字幕与设置
  stream-analysis/            可见性、事件、历史和双栏证据
  perspectives/               门控、证据、角色、并发与取消
  evaluation/                 评分、回放和发布数据结构
fixtures/
  replay-14d.jsonl             固定种子合成回放
  verify-eval/                 旧模拟开发用例、规则和现场回放
    authored-bocha-v1/         已发布的数据、标签、证据与运行记录
fact-test/                    早期事实卡及 A/B 口播
tools/
  e2e/                        Chrome 隔离工具和端到端验收
  check-fact-eval-release.mjs  核验发布文件和指纹
  replay-authored-dataset.mjs  v1 抽取与固定资料核验回放
  score-authored-dataset.mjs   按发布清单离线评分
ignore/temp/                  本地临时数据库、报告、日志和截图
```

仓库在该基线有 94 个 `.test.js` 文件。复用现有文件按职责补缺。每条执行记录填写用例编号、对应规范、环境、前置条件、输入、预期、实际结果、证据和状态。编号沿用下表，例如 `CAP-02-01`。评测数据沿用发布清单中的家族分组和任务 ID，后续样本改变输入或标签时发布新版本。

## 2. 功能与边界

P0 优先处理数据错误、误提醒、隐私或数据丢失。P1 覆盖主要流程和恢复。P2 关注稳定性、兼容环境与性能。现行演示阈值和待校准的发布目标分别记录。

### 2.1 数据结构、采集与本地服务

| 编号与功能 | 需求依据 | 场景与边界 | 可检查的预期行为 | 方式、文件与覆盖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| ALG-01 环形队列和小根堆 | [数据结构](ARCHITECTURE.md#分析核心与复杂度) | 空、满、绕回后扩容、批量过期、同时间戳和小数权重。`k=0/1/N/N+1`、同分、乱序和无效分值 | 队列顺序和逐键计数与朴素窗口扫描吻合。Top-K 与用同一稳定排序规则的全排序结果一致 | 已有，单测 `tests/core/{ring,heap}.test.js` | P0 |
| ALG-02 窗口、P/U/G 与重放 | [常量](../src/core/constants.js)、[分析核心](../src/core/analyze.js) | 默认 7 天。固定时钟测 `start−1ms/start/end−1ms/end`。推荐 19/20/21 条、已知主题比例低于/等于/高于 0.60、正向行为 9/10/11 个及未知主题。搜索曝光、视频页元信息、同会话同内容的 open/watch | 半开区间 `[start,end)`。P 只取首页和视频相关推荐。搜索曝光单列。U 同会话同内容取最大正向权重。比较要求相应数据可用，距离为总变差。同输入、时钟和目标下回放确定 | 已有，单测 `tests/core/{analyze,metrics,determinism,fixture-snapshot}.test.js` | P0 |
| ALG-03 六条提醒与观看描述 | [常量](../src/core/constants.js)、[分析核心](../src/core/analyze.js) | 逐项测试等于及跨过阈值。熵 `<0.45`，目标差距 `>0.30`，行为差距 `>0.30` 且有主题 `P−U>0.20`，重复率 `>0.35`，单来源份额 `>0.40`，前后窗口熵差 `<−0.10`。播放记录 4/5/6 个、时长 9/10/11 秒、相邻访问间隔 30 分钟前后 | 只有相应门槛齐备才生成提醒。重复和来源集中按各自条件判断。缺前窗时范围收窄不可用。时长按实际记录客观描述，短时为 `<10 秒`，间隔 `≤30 分钟` 可归同段 | 已有，单测 `tests/core/{alerts,analyze,dwell}.test.js` | P0 |
| CAP-01 DOM、曝光与访问身份 | [采集契约](CONTRACT.md#记录与采集)、[采集器](../extension/content/capture.js) | 三种页面，渲染但未进视口的卡片、广告、缺标题、不同 URL 写法、同页重扫、换页/重载、新会话、同标题下简介或评论延迟渲染 | 主曝光按渲染卡片和访问身份去重。视频页 `page` 只补元信息。广告与无效条目筛除。核对延迟字段能否补齐，记录登录和 DOM 条件 | 部分，DOM/HTTP `tests/ext/extract.test.js`、`tests/server/ingest.test.js`。延迟补齐待 Chrome/B 站复测 | P0 |
| CAP-02 行为、字幕与播放区间 | [字幕契约](CONTRACT.md#字幕与观看区间)、[采集器](../extension/content/capture.js)、[字幕常量](../src/core/constants.js) | `watch` 播放门槛 5 秒前后，拖动、倍速、前后台、暂停、换视频、字幕关闭、短句瞬时替换、离线发送重试。边界为单句 200 字、每批 120 句、每内容 2000 句、合并后 200 区间、合并间隔 1.5 秒 | 视频身份和字幕文本保持对应。核验覆盖只记实际播放区间，跳过及后台区间不进入该口径。失败批次未被确认时可重发，重报不重复入库。实际页面只采已渲染字幕 | 部分，`tests/ext/capture-transcript.test.js`、`tests/server/transcript.test.js`、`tests/core/coverage.test.js`、`tools/e2e/capture-subtitle-check.mjs`。真实字幕覆盖待人工 | P0 |
| SVC-01 HTTP 校验与持久化 | [HTTP 约定](CONTRACT.md#http-约定)、[HTTP 实现](../src/server/app.js) | 缺字段、错误类型、非法 JSON、超 1 MiB、未知资源、连接中断后重发，`days` 低于 1 或高于 30，重复写入和重启 | 错误请求不落库。能返回 HTTP 错误时检查状态码及错误结构，超限连接被关闭时检查仍无数据写入。重复请求幂等，重启后数据与设置保留 | 部分，HTTP/临时 SQLite `tests/server/{api,ingest,normalize,profile,store,clock,seed}.test.js`。补临界体积与响应丢失组合 | P0 |
| SVC-02 暂停、导出、反馈与清空 | [主路由](../src/server/app.js)、[双库分派](../src/server/main.js) | 两标签同时采集、暂停中批次迟到、恢复、离线反馈队列、缺 `confirm:true`、清空前后导出、清空时目标分析/核验/专业视角在途 | 暂停拦截新增采集，恢复后新事件正常。清空确认成功后主库和 `mine.db` 清空，旧异步任务不得回填已清空记录。导出与存储范围一致，反馈恢复后按 ID 去重 | 部分，`tests/server/{api,store,daily-verify}.test.js`、`tests/ext/background-issues.test.js`、`tests/stream-analysis/server.test.js`、`tests/perspectives/integration.test.js`。补真实 HTTP 双库清空与核验迟到组合，异常据实立缺陷 | P0 |
| SVC-03 配对和密钥 | [使用说明](../README.md#服务连接)、[凭据实现](../src/server/local-credentials.js) | 配对码复用或过期、退出配对、换基址未给新 Key、保存失败、删除 Key、自检在 5 秒边界内外、本机钥匙串不可用及重启 | 退出配对只撤销会话。删除 Key 后，对应服务回到未配置状态。保存失败保留有效配置，无明文落盘或 Key 回显。成功后下一次请求使用新配置 | `tests/server/{local-credentials,credential-config,credential-status,credentials-hot-swap,credentials-store}.test.js`、`tools/e2e/{service-settings-check,no-key-notice-check}.mjs`。系统钥匙串按实际环境走查 | P0 |
| REC-01 目标、建议与候选 | [推荐观察](RECOMMENDATION-SPEC.md)、[推荐排序](../src/core/recommend.js) | 空目标、非法权重、模型失败、放松意图、快速连续保存、清空后旧解析迟到。候选空、同分、已点开或播放、搜索结果候选、跨主题引用及模型伪造链接 | 保存与分析状态各自可辨认。新目标不被旧任务覆盖。无模型时按本地规则解析。候选只来自已记录且未 open/watch 的内容，按代码顺序返回，模型生成理由与建议引用可追溯 | 已有基础，`tests/core/{goal,goal-intent,relax-intent,recommend}.test.js`、`tests/server/{goal,ai-goal,recommend,suggestions,narrative-cache}.test.js`。刷新保留输入见 UI-01 | P1 |

当前 `narrowing` 代码检查两个窗口达标及熵下降，早期架构文档另写了来源更集中。ALG-03 按现行实现记录，差异提交产品确认。上述画像阈值均为现行演示参数，阈值质量单独校准。SVC-01 另测省略 `days`、空字符串和非数字。扩展显式请求 7 天，直接调用接口省略参数时当前会因 `Number(null)` 被夹到 1 天。两种入口分别记账，接口默认语义待确认。

### 2.2 事实核验、浏览分析与专业视角

| 编号与功能 | 需求依据 | 场景与边界 | 可检查的预期行为 | 方式、文件与覆盖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| VFY-01 核验门控与轮次 | [核验规范](VERIFY-SPEC.md)、[轮次编排](../src/server/verifier.js) | 可核验类型和主题、娱乐/观点、待打标、手动越过。首轮前台媒体时间 `20%`（下限 30 秒、上限 180 秒）。后续 59/60/61 秒与 119/120/121 新字，滚动 24 小时第 6/7 次及过窗。并发 POST、重启、只读 `peek=1` | 门槛与拒绝原因按配置返回。手动越过的结果只供查看。同条内容在途任务合并，失败可重试，重启如实标记中断。`peek=1` 零模型与检索请求 | 已有基础，`tests/core/verify-gate.test.js`、`tests/server/{daily-verify,gate-override,verify-flow,verify-progress}.test.js`，真实触发待人工 | P0 |
| VFY-02 断言抽取与上下文 | [核验规范](VERIFY-SPEC.md)、[字幕窗口](../src/core/transcript-window.js) | 短句、跳转、旧句作上下文、否定、转述、歧义、39/40/41 字样本、12000 字总预算及每轮最多 3 条 | 核对原句、对象、条件及说话人。未实际送入的片段不推进核验进度。评测区分严格原句命中与语义命中 | `tests/core/{transcript-window,claim-context}.test.js`、`tests/server/{claims,claim-selection,verify-guards}.test.js`。模型质量用 v1 抽取评测 | P0 |
| VFY-03 检索、来源与计票 | [现行核验规范](VERIFY-SPEC.md)、[来源配置](../config/fact-verification/README.md) | 同一原件转载、三档参考材料、主体错配、跨分句数值或日期、比较基期、统计口径、同组矛盾、博查无结果、限流和超时。Agent 验证单断言 2 次、整轮 6 次检索和 120 秒期限 | 引文能定位且绑定到正确分句。来源按原件归组，适用条件不符时不计方向票，在线只走博查。故障、无相关材料和预算耗尽分别披露 | `tests/core/{fact-verification,sources,evidence-match}.test.js`、`tests/server/{search,stance-subject,verify-agent}.test.js`。固定证据用 v1 核验回放 | P0 |
| VFY-04 V2 档位与提醒 | [计票与提醒规则](VERIFY-SPEC.md#结论与提醒) | 各档位 0/1/2 份独立来源，单一一档反驳，双向各一票，旧结果，手动越过，判错与静音，跨标签与跨日，第 3/4 次提示 | 核对新版六种 `assessment` 与旧四档兼容字段。一档或两份独立二档单向材料产生强结论，一份二档为倾向，双方有票为来源矛盾。单一一档反驳可显示错误但不自动展开。自动展开限两份独立反驳形成的错误或来源矛盾，并受排除条件、同视频去重与每日 3 次限额约束 | `tests/core/{fact-verification,verdict}.test.js`、`tests/server/verify-flow.test.js`、`tools/e2e/verify-check.mjs`。跨标签和日界线待实测 | P0 |
| VFY-05 可选正文补查与来源链接 | [现行核验规范](VERIFY-SPEC.md)、[正文限制](../src/core/constants.js) | 默认关闭。开启后测合成摘要缺证、正文补齐/仍缺/不同年份/相冲突、受限、转载、失效链接。每断言 1 来源、每轮 2 页，8 秒、512 KiB、最多 3 次跳转 | 只有符合条件才补查。按允许的访问边界读取，超限正确中止。所用引文可定位到具体段落，同源仍只算一票。正文和摘要冲突保留不确定，链接故障单独记录 | 已有桩测，`tests/server/{body-fetch,page-fetch,source-links}.test.js`、`tools/eval-evidence.mjs --stage C`。真实取文成功率待测 | P1 |
| BRW-01 可见性与推荐上下文 | [浏览分析口径](STREAM-ANALYSIS-SPEC.md#采集与统计)、[可见性状态机](../extension/content/stream-analysis-visibility.js) | 49%/50%/51%，连续达标 299/300/301 ms，指针停留代理 999/1000/1001 ms。离开后回到页面、后台、上下文切换、上报重试。首页/相关推荐/搜索混合 | 曝光要求 `≥50%` 且连续 `≥300 ms`。更深观察代理还要求连续 `≥1000 ms` 与前台指针等条件。断开的时段不能凑连续门槛。平台统计使用主上下文，搜索独立计数，数据进入 `mine.db` | 已有基础，`tests/stream-analysis/{visibility,collect,core,server}.test.js`。真实滚动和导航待验收 | P0 |
| BRW-02 事件、跨天与双栏依据 | [事件与依据](STREAM-ANALYSIS-SPEC.md#事件与依据)、[现行事件配置](../config/stream-analysis/events.json) | E1–E19 逐个覆盖成立、迹象、不成立，以及缺数和适用的显式反例，E20 兜底。具体取样见事件规范。另测蕴含、互斥、结论截断和同上下文分母 | 缺少前置数据的事件保持 `off`，界面按适用分组说明数据不足。主结论由成立事件合成，正文容量不丢依据。中性样本保留空态，证据依槽位对齐。AI 改写失败或不合规回退到规则文本，不改事件判定 | 已有基础，`tests/stream-analysis/{events,history,conclusion,display,core,server}.test.js`、`tests/stream-analysis/events-matrix.mjs`。补经过证据对照的页面验收 | P1 |
| PER-01 专业视角开关与自动门槛 | [模块说明](../src/features/perspectives/README.md)、[自动判定](../src/features/perspectives/automatic.js) | 默认可手动，启动默认开关、已保存设置、模块完全停用。11/12 媒体秒、59/60 字、仅标题 19/20 秒；后续 99/100 新字、常规 60 秒冷却、上下文不足 20 秒、失败 120 秒退避；滚动 24 小时第 6/7 次、暂停与后台 | 自动分析只在允许且满足实际线索时启动。保存选择覆盖启动默认，关闭模块零新推理。材料不足展示已有线索和阅读提示，自动分析无弹窗 | 已有基础，`tests/perspectives/{automatic,integration,panel}.test.js`、`tools/e2e/perspectives-check.mjs` | P1 |
| PER-02 事件材料、角色、缓存和取消 | [模块说明](../src/features/perspectives/README.md)、[策略常量](../src/features/perspectives/config.js) | 来源不足、同稿重复、错误引文、角色 A→B→A、选中项变化、共用任务取消、与核验并行。核心 20 秒、专家 25 秒、成功缓存 24 小时，输入哈希和策略版本变化 | 事件事实和专业评价可追溯到原句或有效资料。每次只渲染所选专业卡，缓存切回可复用。取消、重启和清空后的旧结果不会重新占据当前界面。超时保留可用核心资料，核验请求不受该任务取消波及 | 部分，`tests/perspectives/{core,events,service,integration,panel}.test.js`。真实来源与模型质量待人工评分 | P1 |

VFY-02 的 12000 字是当前总输入上限。增量窗口另有新字幕预算，生成用例时用 `transcript-window.js` 的调用参数验证实际送出范围。

浏览分析逐事件的阈值、反例和表达见[事件规范](STREAM-ANALYSIS-SPEC.md#事件与依据)。为每个事件从全满足开始，每次改变一个输入，在适用阈值两侧取样。另核对事件数值与用户文案。E19 推断平台画像与已确认边界冲突，E9 的平台意图解释待复核。它们作为已知差距记录。

### 2.3 用户界面、环境和恢复

| 编号与功能 | 需求依据 | 场景与边界 | 可检查的预期行为 | 方式、文件与覆盖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| UI-01 导航、刷新与设置 | [前端设计规范](FRONTEND_DESIGN_SYSTEM.md) | 目标填写中遇到定时/手动刷新，保存失败后重试，打开统计依据并返回，轮询中阅读来源，自动展开切页，等待结果时换视频 | 草稿、展开、滚动与焦点按交互规范保留。结论能跳回对应依据。响应只更新正确的视频和页面，加载、空、离线、失败和旧数据状态可辨认 | 部分，`tools/e2e/{refresh-check,verify-check}.mjs`、`tests/ext/verify-panel-criteria.test.js`。新增人工任务卡 | P1 |
| UI-02 布局与键盘 | [前端设计规范 §2、§4–6、§9](FRONTEND_DESIGN_SYSTEM.md) | 标准/大/特大字分别为 100%/115%/130%。396 CSS px 默认抽屉、窄视口、浏览器缩放、长标题、拖拽后重开、仅键盘与减少动态效果 | 焦点可见，重要控件可键盘使用。选中项、展开态与状态不只靠颜色。长文本和来源仍可读，主体可用且基本交互无需横向滚动。字号、位置和宽度按规则复用 | 部分，`tools/e2e/{verify-check,perspectives-check}.mjs`。新 Chrome 人工走查核对真实 B 站控件共存 | P1 |
| OPS-01 安装、升级、离线与恢复 | [人工测试指南](TESTING-QUICKSTART.md)、[隔离工具](../tools/e2e/harness.mjs) | `dist/extension/` 生成、Windows 文本占位符、已经占用的测试端口、安装失败、旧副本更新、缺 key、服务停止/重启、断网恢复、冻结数据和真实时钟 | 服务和扩展连接指向本轮测试目录与端口。测试副本更新失败时保留可用版本。无 key 时按功能降级且状态可见，合成/真实/混合来源可辨认 | 已有基础，`tests/server/{e2e-harness,seed,clock}.test.js`、`tools/e2e/{isolation-check,acceptance}.mjs`、`tools/check-extension.mjs`。Windows 实机待测 | P1 |
| OPS-02 长会话与性能 | [窗口配置](../config/stream-analysis/window.json)、[核验](VERIFY-SPEC.md)、[专业视角配置](../src/features/perspectives/config.js) | 长会话多标签重复采集、历史留存边界、缓存到期、队列拥挤、极端候选量、诊断容量 | 样本和请求受现行边界约束，刷新与轮询能恢复。同条件记录内存、持久化体积、请求量、耗时中位数和 P95 | 待补，复用 `tests/core/{ring,heap}.test.js` 与 `tests/stream-analysis/simulate.mjs` 作可重复输入。性能验收线待测量与校准 | P2 |


## 3. 文件职责及评分边界

| 文件或入口 | 职责 | 判据和限制 |
| --- | --- | --- |
| `tests/core/*.test.js` | 手写结构和纯函数，使用固定时钟、独立手算值或参考实现 | 断言业务结果与明确边界。旧四档兼容断言保留，新界面以 V2 档位为准 |
| `tests/server/*.test.js` | 临时 SQLite、HTTP 请求、迟到响应、状态恢复和网络桩 | 分别核查响应形状、落盘和外部副作用 |
| `tests/ext/*.test.js` | DOM 抽取和 Chrome 消息的受控输入 | 真实站点 DOM、字幕和焦点另在 Chrome 执行 |
| `tests/stream-analysis/*.test.js`、`tests/perspectives/*.test.js` | 各模块统计、证据、状态与降级 | 浏览分析独立核对采集口径。专业视角语义质量以可追溯来源评分 |
| `tests/evaluation/*.test.js` | 校验格式、任务选择、可追溯性和评分 | 零请求的离线桩用于检查流程，模型质量使用固定资料单独测量 |
| `fixtures/replay-14d.jsonl`、`fact-test/` | 固定合成日志及早期事实卡、配对口播 | 固定日志不滚动改写。口播只送标题和字幕，事实卡留在评分侧 |
| `fixtures/verify-eval/claims.jsonl`、`stances/cases.jsonl`、`rules/cases.jsonl` | 开发用模拟抽取、来源立场与规则数据 | 遵守原有校验和草稿标记。历史回放的重建引文保留重建来源 |
| `authored-bocha-v1/release-v1.json`、`EXTRACTION-LIST.jsonl`、`VERIFICATION-LIST.jsonl` | 发布指纹、抽取及核验任务清单 | 按发布版本和 dev/holdout 选择；检查指纹与 ID。冻结版 234 道可计分、62 道待审 |
| v1 输入、固定证据、金标及复核记录 | 按发布清单读取标题字幕及证据快照，按任务 ID 连接金标。AI 初标、人工复核和待审分开记录 | 固定资料评测按白名单送出输入和该任务的证据。正确答案、期望立场、评分档位和复核意见只供评分。在线检索自行找证据 |
| `tools/replay-authored-dataset.mjs`、`score-authored-dataset.mjs` | 分别承担运行与评分 | 先做离线冒烟。按派发任务统计实际、预期、错误、弃判、失败和跳过 |
| `tools/e2e/harness.mjs`、`tools/e2e/*-check.mjs` | 生成隔离端口、数据和未登录 profile，执行合成与真实页验收 | 记录浏览器、页面和供应商是否为桩，分别报告合成页和真实站点 |
| 人工验收记录 | 记录用例、任务步序、可复现环境、现象和证据 | 日志和截图放独立测试目录。真实账号仅人工使用，私有浏览记录留在本机 |

核验分别评分事实本身、给定证据的立场、系统档位和自动提示资格。一份反驳材料能否产出结论取决于其当前档位和适用性。运行报告记录版本、分组、命中/分母、错误提醒、漏提醒、未定、运行失败及待审跳过。实时检索的证据与固定快照分开汇报。补充变体时同一事实家族及直接相关证据留在同一集合。

## 4. 工作顺序

1. 先补跨模块用例，核对双库清空、在途核验、跨标签提示限额和恢复。每个关键边界检查前一值、等值及后一值。
2. 复用发布 v1 做离线冒烟、定点回放和分组评分。待审样本和新补样本进入后续数据版本。真实检索从证据覆盖与失败原因单独验收。
3. 用 `npm run check` 跑工程基线。浏览器走共用 harness，隔离数据目录与端口使用 3790 以上，单测监听可用端口 0。按用例编号记录通过、失败、阻塞和未运行。

偏激或片面判定、平台动作实验、移动端属于历史研究或未来方案，单独记录范围。当前 E9/E19 的平台意图和画像措辞按项目指令记录为待调整差距。
