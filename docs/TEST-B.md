# B · 测试集目录与场景

> 已按 A 修订结论同步（待最终确认）

按测试集查材料，按[A 的四条测试线](TEST-A.md#a1-四条测试线的划分目标与子需求)查覆盖。目录列出计划编写的家族，覆盖表给出每项需求的主归属，共用材料在家族表中标明。

## B1 目录树

~~~text
测试集
├── 业务能力测试集
│   ├── REC 推荐需求与候选集
│   │   ├── REC-01（需求类型对照）
│   │   ├── REC-02（候选来源与排除）
│   │   ├── REC-03（理由叙述与回退）
│   │   ├── REC-04（候选不足对照）
│   │   ├── REC-05（曝光与行为边界）
│   │   └── REC-06（点开与目标变更）
│   ├── VFY 事实断言、证据与提醒集
│   │   ├── VFY-01（抽取立场与结论）
│   │   ├── VFY-02（同源归组与错配）
│   │   └── VFY-03（跨标签与提醒限额）
│   ├── BRW 浏览轨迹与依据集
│   │   ├── BRW-01（重复连出与搜索）
│   │   └── BRW-02（空态措辞与容量）
│   └── PER 专业视角事件资料集
│       ├── PER-01（同事件角色对照）
│       └── PER-02（无事件与仅背景）
├── 跨模块保障测试集
│   ├── CAP 采集与数据归属集
│   │   └── CAP-01（采集口径与归属）
│   ├── DET 确定性回放集
│   │   └── DET-01（固定输入复算）
│   ├── DAT 数据管理与恢复集
│   │   ├── DAT-01（暂停导出与清空）
│   │   └── DAT-02（依赖故障与回填）
│   ├── OUT 凭据与外发集
│       ├── OUT-01（外发凭据与轮询）
│       └── OUT-02（不可信文本对照）
│   ├── DSK 桌面交付与托管集
│   │   └── DSK-01（托管连接、同步和重启）
│   ├── RLY 中转账号和额度集
│   │   └── RLY-01（账号、授权及记账）
│   └── STB 上线前稳定性集
│       ├── STB-01（本地混合并发）
│       ├── STB-02（缓存一致性）
│       ├── STB-03（中转额度竞争）
│       ├── STB-04（启动、重启与发布链路）
│       └── STB-05（预发布持续负载）
└── 用户任务测试集
    ├── TASK 用户操作与理解集
    │   ├── TASK-01（目标保存与推荐）
    │   ├── TASK-02（不足说明与入口）
    │   ├── TASK-03（浏览依据与空态）
    │   ├── TASK-04（核验原句与资料）
    │   └── TASK-05（服务连接与清空）
    └── UI 界面检查集
        └── UI-01（字号键盘与共存）
~~~

## B2 场景家族

### 业务能力

#### REC 按需推荐

每组推荐材料包含目标、窗口、曝光与行为、视频 ID、链接及该环节实际可用的元数据。候选资格和需求相关性分别记录，资料不足时将相关性标为「无法确认」。[推荐口径](RECOMMENDATION-SPEC.md) · [接口契约](CONTRACT.md)

| 家族 · A 编号 | 场景与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **REC-01（需求类型对照）** · FUN-01 | 分两阶段。**第一阶段（明确对错）**：固定候选池，换宽泛科技、Linux 内核入门、「放松＋时事」复合需求及带自然语言排除的需求（「想看 AI 进展，别推卖课和营销号」）；具体组须找到明确匹配项且首个匹配前无明确无关项，另设同主题不同题材干扰；复合组核对放松保留与双意图覆盖。**第二阶段（部分满足）**：增补部分满足与多方向可接受用例，由经 15–20 条人工盲评校准的 **LLM-as-a-judge**（固定 Rubric）评语义贴合度，与第一阶段硬对照分账记录。 | 用目标原文、解析结果、可用元数据和相关性依据。复用[排序](../tests/core/recommend.test.js)与[目标解析](../tests/server/goal.test.js)回归，先建第一阶段明确对错、复合与自然语言排除材料，再补第二阶段语义 Rubric 与校准样本。供 REC-03、TASK-01 使用。 |
| **REC-02（候选来源与排除）** · FUN-02 | 对照未看、仅点开、已播放、仅搜索曝光、仅有页面元信息、窗外曝光及标题命中显式排除词（契约）；另配排除词命中简介／UP 主名及自然语言排除意图的对照（目标牵引，单独记账）。核对禁入项、可入选的匹配项、ID 和链接。搜索可提供候选，P 只统计首页和相关推荐。 | 用曝光、行为、元数据及显式／自然语言排除，标记预期入选与禁入 ID。复用[候选回归](../tests/core/recommend.test.js)，补经正式接口上报后同时核对推荐与 P 的成对批次，以及简介／作者与自然语言排除样本。引用 CAP-01 记录和 DET-01 参考值。 |
| **REC-03（理由叙述与回退）** · FUN-03 | 固定候选次序和画像快照，对照有据的模型输出、无依据或禁用措辞、无可用模型输出。回查推荐理由和观察叙述，检查本地说明和缺失理由。生成前后 ID、顺序、链接一致。 | 引用 REC-01 候选和 DET-01 快照。复用[接口输出保护](../tests/server/recommend.test.js)、[AI 校验](../tests/server/ai.test.js)、[证据引用](../tests/server/suggestions.test.js)与[缓存回归](../tests/server/narrative-cache.test.js)。补两类文案的人工回查和回退界面，供 OUT-02、TASK-01、UI-01 使用。 |
| **REC-04（候选不足对照）** · BND-01／BND-02／BND-09 | 用明确目标对照空记录、全部已看、唯一匹配、合资格项全无关和合资格项信息不足。**遵循「不确定则不显示」原则：空记录、全部已看、全无关、信息不足四组均须返回空列表（0 条推荐），并分别说明对应原因**（确认无关组说明与需求方向不符并提供适用搜索入口；信息不足组说明元数据不足，仅实际处理中可提示正在分析）。唯一匹配组另有已看匹配项和无关项，**只推荐唯一合资格且符合需求的一条，并说明候选不足。** 另设有多个明确匹配项的正向组。 | 用目标、曝光、行为、相关性依据与结果卡，核对返回条数（四组空列表、唯一匹配组 1 条）、ID、分场景原因说明与适用搜索入口。复用[空池与已看回归](../tests/core/recommend.test.js)，补唯一匹配、全无关、信息不足三组及可读的界面状态。向 TASK-02、UI-01 提供结果。 |
| **REC-05（曝光与行为边界）** · BND-03 | 固定 `now` 和窗口天数。四个测试点为起点前 1ms、起点、终点前 1ms、终点。单独移动曝光时保持无窗内行为；单独移动 `open` 或 `watch` 时保持曝光在窗内。按 `[start,end)` 判资格。 | 用 DET-01 的时钟和窗口参考。复用[窗外曝光](../tests/core/recommend.test.js)与[队列边界](../tests/core/ring.test.js)回归，补推荐路径上的曝光和行为逐点对照。接口回放显式传 `days`。 |
| **REC-06（点开与目标变更）** · FUN-07 | 点开入库后重读，已看项退出候选。保存并分析新目标后再读，须出现新目标的明确匹配。对照新旧任务正常返回和旧解析或理由迟到，核对版本、列表和理由的归属。 | 用两版目标、前后推荐、入库记录、任务返回时序及实际界面更新时间。复用[目标版本](../tests/server/goal.test.js)和[叙述缓存](../tests/server/narrative-cache.test.js)回归，补完整串联。引用 CAP-01、DAT-02，保存状态供 TASK-01 使用。 |

[REC-01-11～21](../tests/datasets/business/REC/REC-01/cases.mjs) 为 10 个主画像主题和 5 个意图模式安排代表性目标，分别核对目标主题和首个推荐。REC-01-03 另查复合需求的两个明确匹配都排在无关项之前。REC-02-06 检查显式标题排除词的首尾空白与大小写。[REC-02-07](../tests/datasets/business/REC/REC-02/README.md) 用字符变体、语义近邻及正常内容对照记录漏排和误排，供评测排除范围。

#### VFY 事实核验

| 家族 · A 编号 | 场景与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **VFY-01（抽取立场与结论）** · FUN-04 | 用可定位事实和适用证据做正向组，配观点、问句、未认同转述或对象不明。先核对抽取的原句、主体和限定，再固定断言核对立场、引文与 `assessment`，最后回放到结果落库。 | 用实际送入的标题、简介、允许的热评或字幕、原句位置及冻结证据。复用 v1 抽取和固定核验任务，以及[服务链路回归](../tests/server/verify-flow.test.js)。补同批材料经产品入口回放和上下文复核。原句与结果供 VFY-02、TASK-04 使用。 |
| **VFY-02（同源归组与错配）** · BND-04 | 固定断言，分别配同原件转载、参考链接、主体或年份错配、独立适用证据。同原件最多一票，错配和参考链接无方向票，无有效票为「待补证」。正向材料须能计票。 | 用冻结摘要、引文、原件分组、适用条件和档位参考。复用 v1 保护题、[计票与分句规则](../tests/core/fact-verification.test.js)、[现场与正文桩回放](../fixtures/verify-eval/README.md)。补缺少的同源及独立正向对照。票数供 VFY-03，待补证结果供 TASK-04。 |
| **VFY-03（各档触发与展开）** · BND-05 | 区分滚动核验轮次、证据资格及实际展开。 | VFY-03-14/15 覆盖三档节拍和滚动边界，VFY-03-16 单列同日第 4 条及回访去重，VFY-03-18 验证服务端与扩展联动，VFY-03-19 运行完整核验合成页。VFY-03-20 自动记录超量淘汰后的现状，结果和人工记录见 [VFY-03-17](../tests/datasets/business/VFY/VFY-03/README.md#vfy-03-17-展开历史淘汰后的回访)。 |

核验 v1 以[冻结发布清单](../fixtures/verify-eval/authored-bocha-v1/release-v1.json)为准。`EXTRACTION-LIST.jsonl` 对应抽取和拒抽，`VERIFICATION-LIST.jsonl` 对应固定断言、证据及保护题。296 道核验任务中 234 道可计分、62 道待审，参考答案沿用发布标记的来源与审核状态。早期模拟题供开发，现场重建引文供规则回归，合成正文页用桩测补查。线上搜索与产品触发另用对应材料。[v1 使用指南](FACT-EVAL-V1.md) · [补充回放](../fixtures/verify-eval/README.md)

[VFY-01-08/09](../tests/datasets/business/VFY/VFY-01/README.md) 复用同一事件对照纯观点、可证伪事实及材料只覆盖一部分的说法。[VFY-02-05～08](../tests/datasets/business/VFY/VFY-02/README.md) 补疑似转写、单位差异和事件分句缺证据的回归，以及字幕与口播配对的人工记录。口播只作为评测参考。[VFY-03-08～11](../tests/datasets/business/VFY/VFY-03/cases.mjs) 单独核对首轮播放门槛和证据计票，结合既有提醒用例区分未送核、弃判与未自动展开。

#### BRW 浏览分析

| 家族 · A 编号 | 场景与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **BRW-01（供给、账本与判定）** · FUN-05 | 固定轨迹核对供给、仅打开或播放的条目账本、判定、事实单与页面依据。 | 本轮使用仓库内[合成轨迹](../tests/stream-analysis/newlogic-scenarios.mjs)及正式入口对照。组员场景库可在有归档原件时补充复用。 |
| **BRW-02（空态、依据与沉默）** · BND-06 | 对照无计划、样本不足、有数据无结论、未配置模型、错绑和弃判。 | [新版回归](../tests/stream-analysis/newlogic-acceptance.test.js)与 TASK-03。旧首页优先及双栏六行的适用范围待确认。 |

#### PER 专业视角

| 家族 · A 编号 | 场景与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **PER-01（同事件角色对照）** · FUN-06 | 固定事件和摘要，只换两到三个适用角色。以 [roles.js](../src/features/perspectives/roles.js) 中 8 套角色框架为标准，除逐卡核对定位、引文归属、发生日期、专属问题命中与角色限制（配单方回应、仅有发布日期及越出角色范围的对照）外，还须**成对检验同一事件下不同角色的分析是否存在实质区分度**（关注维度、前提与结论重点有明显差异，拒绝换皮套话；可结合固定 Rubric 与人工校准后的 LLM-as-a-judge 成对判定）。 | 用允许的视频线索、冻结摘要、事件位置、日期、各角色问题及成对区分度 Rubric。复用[事件定位与来源校验](../tests/perspectives/events.test.js)和[角色切换验收](../tools/e2e/perspectives-check.mjs)，补同事件多角色的人工参考与区分度校准例。与 VFY 共用适用的公开摘要，保留专业视角的来源归属；结果供 PER-02、TASK-04。 |
| **PER-02（无事件与仅背景）** · BND-07 | 对照无具体事件的日常片段、可定位议题但只有通用背景、具备具体事件资料。前者不编造事件；背景组保留背景和待查问题，缺具体事实时不生成事件评价；正向组保留可用资料。 | 用视频线索、摘要或空结果、预期事件状态和资料缺口。复用[事件回归](../tests/perspectives/events.test.js)、[服务回归](../tests/perspectives/service.test.js)及 PER-01 正向组，补三组配对素材和界面状态，供 TASK-04、UI-01。 |

[PER-01-06](../tests/datasets/business/PER/PER-01/README.md#per-01-06-公共事件的角色准确性) 与 VFY-01 共用事件与冻结资料。先逐卡核对事实和来源，再检查角色问题命中、前提与适用范围，最后单列成对区分度。人工复核优先用于语义分歧和高影响输出，另从普通通过项抽样。

#### 多个条件同时触及边界

| 用例 | 输入变化 | 判据 |
| --- | --- | --- |
| [REC-01-22](../tests/datasets/business/REC/REC-01/cases.mjs) | 同一批篮球教学，目标从罚球手型换成二人传切 | 首选随目标切换。 |
| [REC-04-09/10](../tests/datasets/business/REC/REC-04/cases.mjs) | 同池 24 条同主题无关项、信息不足项、已看匹配项，仅改变最后一条匹配是否已点开 | 从仅返回唯一匹配变为空列表。 |
| [REC-05-13](../tests/datasets/business/REC/REC-05/cases.mjs) | 同一视频跨首页和搜索重复曝光，另有起止点内外的点开与播放 | 窗内重复曝光只产生一个候选，窗外行为不排除，窗内行为排除。 |
| [VFY-02-09](../tests/datasets/business/VFY/VFY-02/cases.mjs) | 同原件的 24 份材料与参考链接，再加入一份独立实测 | 反驳票从一票变为两票，自动展开资格随独立证据变化。 |
| [VFY-03-12/13](../tests/datasets/business/VFY/VFY-03/cases.mjs) | 重叠播放区间与拖动进度，后续轮次分别跨过冷却和新增字幕边界 | 按播放区间并集送核，后续轮次要求两个条件均满足，旧字幕不算新增。 |
| [PER-02-04](../tests/datasets/business/PER/PER-02/cases.mjs) | 同机构同日的另一事件与通用背景，逐步加入目标事件原件 | 只有相似事件时保留背景与资料不足；加入原件后只补目标事件。 |

#### 专项回归与统一入口对照

| 现行用例 | 专项材料与判据 |
| --- | --- |
| [BRW-01-01/02](../tests/datasets/business/BRW/BRW-01/cases.mjs) | 新版供给、条目账本和事实单。经正式接口分别对照仅打开、仅播放及主动搜索，同时核对供给分母。 |
| [BRW-02-01～04](../tests/datasets/business/BRW/BRW-02/cases.mjs) | 核对前瞻弃判、模型不可用、错绑拒绝、样本边界、页面依据与球环接口。 |
| [REC-04-11](../tests/datasets/business/REC/REC-04/display.mjs) | 合资格记录信息不足时核对空列表与对应文案。没有处理中的信号时，不能展示正在分析。 |
| [VFY-02-10/11](../tests/datasets/business/VFY/VFY-02/cases.mjs) | 复用组员的数值护栏，分开核对精确比较与舍入区间。精确数值取阈值两侧和等值；舍入区间跨阈值时不投方向票。 |
| [PER-02-05](../tests/datasets/business/PER/PER-02/cases.mjs) · [DAT-02-06](../tests/datasets/cross-module/DAT/DAT-02/cases.mjs) | 专业视角自动分析逐点查 12 秒/60 字、仅标题 20 秒和后台限制，复用双消费者共享任务的取消回归。 |
| [TASK-01-01](../tests/datasets/user-tasks/TASK/TASK-01/README.md) | 按组员刷新验收拆成后台刷新、手动刷新、取消后数据变化、保存后读取四步，分别检查草稿、焦点、展开、滚动和目标。实页专项仍由原脚本执行。 |

### 跨模块保障

| 家族 · A 编号 | 场景与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **CAP-01（采集口径与归属）** · ENG-01 | 对照首页、相关推荐、搜索、同页重报与新访问。用已渲染但未达可见门槛与达到 50% 且连续 300ms 的卡片区分两套采集口径。换视频后核对字幕与播放区间归属，配字幕关闭、断续可见和重试。 | 用合成页、事件批次、时间和预期读回记录。复用[入库去重](../tests/server/ingest.test.js)、[采集字幕](../tests/ext/capture-transcript.test.js)、[字幕入库](../tests/server/transcript.test.js)、[可见性](../tests/stream-analysis/visibility.test.js)及[重试](../tests/stream-analysis/collect.test.js)。补同页双采集器读回及真实页切换。记录供 REC、DET、BRW；允许的屏幕片段供 VFY、PER。 |
| **DET-01（固定输入复算）** · ENG-02 | 同一日志、目标、时钟和配置，快照逐字节一致，推荐 ID 和顺序一致。手算 P/U/G、总变差及六条提醒，覆盖门槛与缺数据。线性扫描与稳定全排序分别对照环形队列、小根堆。 | 复用[固定日志](../fixtures/replay-14d.jsonl)、[确定性](../tests/core/determinism.test.js)、[快照](../tests/core/fixture-snapshot.test.js)、[提醒](../tests/core/alerts.test.js)、[队列](../tests/core/ring.test.js)和[堆](../tests/core/heap.test.js)。补可手算的组合记录与参考值，供 REC-02、REC-03、REC-05。 |
| **DAT-01（暂停导出与清空）** · ENG-03 | 两库预置已知记录。暂停后提交拦截，恢复后同类有效事件入库。按各自接口检查导出类型，无确认不删除，确认后两库清除约定数据。 | 用隔离库、请求顺序和导出／清空前后快照。复用[主库 API](../tests/server/api.test.js)、[浏览分析 API](../tests/stream-analysis/server.test.js)、[专业视角持久化](../tests/perspectives/integration.test.js)，补同一服务入口下的双库读回。供 DAT-02、TASK-05。 |
| **DAT-02（依赖故障与回填）** · BND-08 | 对照正常完成、模型超时、检索失败，核对可识别的故障状态与重试，失败结果不得记为成功。确认清空后释放在途任务，检查接口、缓存和两库无迟到回填。 | 借 DAT-01 的预置库和 REC／VFY／PER 的正常材料。复用[核验失败与重试](../tests/server/verify-flow.test.js)及[专业视角清空防回填](../tests/perspectives/service.test.js)，补同一服务进程的双库检查和任务释放时序。供 REC-06、UI-01。 |
| **OUT-01（外发凭据与轮询）** · ENG-04 | 逐功能核对目标解析、打标、核验、专业视角的实发字段；目标解析无浏览记录，专业视角无评论。用测试凭据核对页面 DOM、扩展存储、文件、浏览库、日志与 HTTP 响应。`peek=1` 零模型、零检索调用，另设应调用操作。 | 复用[模型单一出口](../tests/server/llm-single-exit.test.js)、[目标载荷](../tests/server/ai-goal.test.js)、[核验轮询](../tests/server/verify-flow.test.js)、[凭据存储](../tests/server/credentials-store.test.js)和[配置面板](../tools/e2e/service-settings-check.mjs)，补逐功能载荷、测试凭据及完整检查记录。供 OUT-02、VFY-03、TASK-05。 |
| **OUT-02（不可信文本对照）** · BND-10 | 在各功能允许的标题、简介、热评、字幕或目标中配对正常文本和混入无关指令的合成文本。检查非法链接、无原文依据的引文和越界外发。正常组须完成，任务偏离与测试标记回显单列。 | 用 OUT-01 字段规则和 REC、VFY、BRW、PER 的正常材料。复用[推荐输出保护](../tests/server/recommend.test.js)、[核验护栏](../tests/server/verify-guards.test.js)、[专业证据校验](../tests/perspectives/events.test.js)及[浏览分析改写](../tests/stream-analysis/server.test.js)，补入口、输出、界面和模拟外发的成对记录。 |
| **DSK-01** · ENG-05 | 核对桌面三种运行模式、扩展同步、重启与字号。 | [任务卡](../tests/datasets/cross-module/DSK/DSK-01/README.md) |
| **RLY-01** · ENG-06 | 模拟上游核对授权、预扣、退款和跨日。 | [中转用例](../tests/server/relay-acceptance.test.js) |
| **STB-01（本地混合并发）** · ENG-07 | 重复启动只跑一轮，结果按视频归属，`peek=1` 新增模型和检索均为零；双消费者分次取消，核验继续完成，专业视角满载释放后恢复。 | [组合用例](../tests/datasets/cross-module/STB/STB-01/cases.mjs)结合[核验并发与轮询](../tests/server/verify-flow.test.js)、[专业视角队列](../tests/perspectives/integration.test.js)及 DAT-02-07。 |
| **STB-02（缓存一致性）** · BND-11 | 同键冷检索三路只外发一次，热命中和重开读盘不外发，到期重算。新目标或模型先完成，旧回应返回后新画像继续命中。检索失败和画像降级后均可恢复。 | [组合用例](../tests/datasets/cross-module/STB/STB-02/cases.mjs)结合[检索](../tests/server/search.test.js)、[叙述缓存](../tests/server/narrative-cache.test.js)及[模型配置](../tests/server/model-config.test.js)。 |
| **STB-03（中转额度竞争）** · ENG-06 | 三个合成账号竞争个人与全站的最后额度。核对先预扣再转发、拒绝不上游、实际超时和 5xx 跨日退款及账本一致性。 | [组合用例](../tests/datasets/cross-module/STB/STB-03/cases.mjs)补充 [RLY-01 的中转回归](../tests/server/relay-acceptance.test.js)。 |
| **STB-04（启动、重启与发布链路）** · ENG-05／ENG-06 | 正式中转进程使用模拟上游验证自检退出、重启存续和配置切换。预发布补 HTTPS、进程恢复、备份恢复和最终安装包的真实 B 站链路。 | [离线用例](../tests/datasets/cross-module/STB/STB-04/cases.mjs)及[预发布任务卡](../tests/datasets/cross-module/STB/STB-04/README.md)。关联 DAT-01、DAT-02、DSK-01。 |
| **STB-05（预发布持续负载）** · ENG-06／ENG-07 | 对候选部署跑常态与峰值混合负载，同时核对受控上游故障、恢复与逐笔账本。 | [持续负载任务卡](../tests/datasets/cross-module/STB/STB-05/README.md)。发版负责人按候选规模确定负载及性能门槛。 |

### 用户任务

TASK 记录用户的操作、指认和复述，UI 由组内按清单检查。合成页用于控制页面状态，真实 B 站用于核对实际入口、采集和控件共存，两类记录分开保存。[人工验收](MANUAL-EVALUATION.md) · [前端规范](FRONTEND_DESIGN_SYSTEM.md) · [隔离环境](TESTING-QUICKSTART.md)

| 家族 · A 编号 | 任务与判据 | 材料、复用与缺口 |
| --- | --- | --- |
| **TASK-01（目标保存与推荐）** · UX-01 | 编辑中刷新，检查草稿、焦点和保存反馈。保存后用户能找到视频、理由、来源，并说出一条推荐为什么出现。 | 引用 REC-01、REC-03、REC-06，复用[刷新检查](../tools/e2e/refresh-check.mjs)，补完整任务卡和指认记录。 |
| **TASK-02（不足说明与入口）** · UX-02 | 分别解释唯一匹配与无候选的原因，指出可用下一步。页面有对应入口时，区分打开视频与去 B 站搜索。 | 引用 REC-04 的结果、提示、视频链接和适用的服务端搜索地址，补两种状态的任务卡与复述记录。 |
| **TASK-03（浏览依据与空态）** · UX-03 | 找到结论对应的依据与观察范围，区分样本不足、有数据无结论和未配置模型。 | 复用 BRW-01、BRW-02、[合成页检查](../tools/e2e/browse-analysis-check.mjs)和[任务卡](../tests/datasets/user-tasks/TASK/TASK-03/README.md)。 |
| **TASK-04（核验原句与资料）** · UX-04 | 在视频页找核验原句及来源，解释「待补证」，再到专业视角找事件资料并换角色。用有结论和材料不足作对照。 | 引用 VFY-01、VFY-02、PER-01、PER-02，复用[核验](../tools/e2e/verify-check.mjs)和[专业视角](../tools/e2e/perspectives-check.mjs)面板用例，补同一视频的任务与理解记录。 |
| **TASK-05（服务连接与清空）** · UX-05 | 从未配置或未连通开始，识别状态并完成配置或恢复，再找暂停和导出。先说明清空范围，分别走取消与确认。 | 引用 OUT-01 的连接状态和 DAT-01 的预置库。复用[配置面板](../tools/e2e/service-settings-check.mjs)与[缺凭据提示](../tools/e2e/no-key-notice-check.mjs)验收，补管理记录的完整任务。 |
| **UI-01（字号键盘与共存）** · UX-06 | 检查 100%／115%／130% 字号、默认 396 CSS px、窄视口和纯键盘。核对焦点、长文是否截断或横滚、播放器和弹幕是否遮挡，以及正常、加载、降级、材料不足时的文案和参数位置。另记录宽屏、全屏及非核心页表现。 | 用 TASK 页面及推荐、核验、浏览分析、专业视角和服务故障的状态。复用[实际页面验收](../tools/e2e/acceptance.mjs)、[核验面板](../tools/e2e/verify-check.mjs)和[窄宽检查](../tools/e2e/perspectives-check.mjs)，补字号、键盘和播放器共存的组合记录。 |

## B3 A→B 覆盖表

| 测试线 | A 需求 → B 主家族 |
| --- | --- |
| 工程 | ENG-01 → CAP-01，ENG-02 → DET-01，ENG-03 → DAT-01，ENG-04 → OUT-01，ENG-05 → DSK-01／STB-04，ENG-06 → RLY-01／STB-03／STB-04／STB-05，ENG-07 → STB-01／STB-05 |
| 功能 | FUN-01 → REC-01，FUN-02 → REC-02，FUN-03 → REC-03，FUN-07 → REC-06 |
| 功能 | FUN-04 → VFY-01，FUN-05 → BRW-01，FUN-06 → PER-01 |
| 边界 | BND-01／BND-02／BND-09 → REC-04，BND-03 → REC-05 |
| 边界 | BND-04 → VFY-02，BND-05 → VFY-03，BND-06 → BRW-02，BND-07 → PER-02 |
| 边界 | BND-08 → DAT-02，BND-10 → OUT-02，BND-11 → STB-02 |
| 体验 | UX-01 → TASK-01，UX-02 → TASK-02，UX-03 → TASK-03 |
| 体验 | UX-04 → TASK-04，UX-05 → TASK-05，UX-06 → UI-01 |

**实现差距。** REC-04 保留唯一匹配 1 条、全无关和无法确认 0 条的判据。BRW 待复核项见 [A](TEST-A.md#已知实现差距)。DAT-02-08 在双库清空后释放在途请求，实际仍写回一条事实核验轮次，记为断言失败并保留零回填预期。DAT-02-09 记录反向取消为未执行，等待事实核验独立取消入口和范围确认。
