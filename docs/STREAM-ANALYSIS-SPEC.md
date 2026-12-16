> 历史文档：本文描述 2026-12-08 之前的旧管线（事件 → 模板结论 → 数据区）。当前界面只渲染表述层 `expression`（解读 / 依据 / 概览），见 [CONTRACT](CONTRACT.md#表述层-expression一个出口没有-api-就不工作) 与 [新逻辑](STREAM-ANALYSIS-NEW-LOGIC.md)。

# 浏览分析

「推荐观察 → 浏览分析」用独立的可见性采集回顾最近浏览。这里的曝光与观察代理只描述页面与指针状态。主画像 P/U/G 见[推荐观察](RECOMMENDATION-SPEC.md)，接口和字段见[契约](CONTRACT.md#浏览分析)。

> 本文描述的是**老管线**（事件 E1–E20、裁决、语义单元、两栏数据）。面板上的「判定」区、抽屉「概览」页和悬浮球已经改读[新逻辑](STREAM-ANALYSIS-NEW-LOGIC.md)（条目账本 / 八种差距 / 形态 / 规范三态 / 前瞻 / 策略）；两套并存，新逻辑的字段见契约的「新逻辑模型层」。

## 采集与统计

- 曝光要求卡片可见面积至少 50%，且连续达标至少 300 毫秒。更深观察代理还要求连续达标至少 1 秒、页面前台并符合指针条件。短暂离开不能拼成连续时长。
- 去重键包含运行、会话、页面上下文、访问序号、视频及进入视口的序号。刷新或重试使用各事件原访问。旧客户端可省略访问序号。
- 平台侧只取首页顶部前 6 条（rank 1–6）；视频页相关推荐不作为平台推荐曝光，搜索独立计数。首页样本不足时保留“记录不足”的不可用状态，不改用相关推荐。对照分布使用同一口径，观察侧按对应可见时长加权。主上下文、分母、推断和未知类别须可回查。
- [分类配置](../config/stream-analysis/category.json)、[窗口配置](../config/stream-analysis/window.json)与[阈值](../config/stream-analysis/thresholds.json)分别定义分类、窗口和演示门槛。运行跨度来自观测时间，默认决策窗口最多 30 条曝光、跨度最多 10 分钟。当前阈值为 T0 演示值。
- **观察窗口（2026-12-14 改）**：`GET /api/mine/profile` 读的是**最近 30 天、跨 run** 的观测，不再是"本次运行"。
  原因是 run 在**每次启动服务**时新建，真实库里 13 个 run 各自只有几十到一百多条曝光，按 run 算面板永远只能说"记录还太少"。
  取 30 天是为了让判定层的三个窗（now 7 天 / prev 7 天 / ref 7 天 = 21 天）都有数据，再留余量。`POST /api/mine/reset` 因此清掉**全部**观测（内容元数据与目标版本史保留），
  否则清完还能看到别的 run 的数据。回归见 `tests/stream-analysis/window.test.js`。


## 事件与依据

[事件实现](../src/core/stream-analysis/events.js)逐项计算 `off`、`hint` 或 `on`。先检查前置数据和核心条件，再处理反例与互斥。全条件满足为 `on`；部分条件满足时，只有达到迹象门槛且满足相应核心条件才可记为 `hint`。E20 是无信号兜底。具体取值以[事件配置](../config/stream-analysis/events.json)及实现中的比较符为准，缺少可用观测时说明证据缺口。

| 事件 | 看哪些记录 | 代表边界 |
| --- | --- | --- |
| E1–E5 浏览节奏 | 跳过、点开、完播、连续时长、间隔与窗口增量 | 先检查曝光下限。连续很短、主动打开或看完的反例按各事件独立处理 |
| E6–E10 供给分布 | 类别熵、头部份额、重复、作者集中、出现的新类目与热门内容 | E6 先查归类率和曝光门槛。E7 看重复占比和同作者连击。E9 有搜索记录时不成立 |
| E11–E14 目标与浏览变化 | 目标距离、观察代理的类目变化和浏览间隔变化 | E11/E12 需要已设目标。E13 需要足够的已归类观察样本。E14 区分节奏变化是负值、零或正值 |
| E15–E18 走查与历史 | 退出步骤、入口数量、反复出现的事件和历史时长 | 走查项缺数据保持无结论。E17 需要足够观察天数和连续重复，E18 比较本次跨度与历史时长基准 |
| E19–E20 产品差距与兜底 | 头部分类分布及信号是否足够 | E19 仅作为现有实现差距记录。E20 展示证据不足或暂无可描述信号 |

[主结论](../src/core/stream-analysis/conclusion.js)择取可表达的观测事件。同族合并只用成立成员的语义，主文省略的事件可以继续在依据中查看。[两栏证据](../src/core/stream-analysis/display.js)按固定槽位呈现浏览侧与平台侧，用同一上下文支持配对比较。无数据时保留空态原因。结论展示语言由[措辞规则](../src/core/stream-analysis/language.js)和[句式](../src/core/stream-analysis/phrasing.js)维护，可选模型改写默认关闭，失败或不合规时回到规则文字。

### 逐事件判据

以下记录 `d9e8661` 对应源码与配置的**现有行为**，用于维护与回归，不把事件名当成对用户或平台的评价。参数均为 T0 演示值，尚未完成真实数据校准。E9/E19 的解释存在产品差距，见[已知差距与验证](#已知差距与验证)。旧事件表中部分“或”条件与当前代码不同，本表以 `guards/clauses/core/unless` 和实际配置为准。

表内 `A` 为 `activity`，`P` 为当前单一推荐上下文的 `platform`，`T` 为 `attention`，`H` 为 `history`。每行的①②③是**按顺序分别计数**的证据条款，全部满足才是 `on`；不是任选一项即可成立。前置条件与阻断条件不计入条款命中率。

| 事件（观测用途） | 前置条件 | 全部证据条款（默认配置） | `core` 必须命中 | 阻断条件 |
| --- | --- | --- | --- | --- |
| E1 连续浏览与跳过 | `A.impCount ≥20` | ①`skipRate >0.6`；②`continuousMin ≥25`；③`window.growth ≥1` | ①② | `openRatio >0.3` 或 `completeRatio >0.5` |
| E2 打开与看完 | `A.impCount ≥20` | ①`completeRatio >0.5`；②`openRatio >0.3`；③`skipRate <0.5` | ①② | `continuousMin >60` |
| E3 快速挑选 | `A.impCount ≥20` | ①`skipRate >0.5`；②`openRatio >0.3` | ① | `completeRatio <0.2`（缺值按 0 处理，也会阻断） |
| E4 翻页多、打开少 | `A.impCount ≥20` | ①`skipRate >0.6`；②`openRatio <0.2` | ① | `runSpanMin <10` |
| E5 供给节奏与打开 | `A.impCount ≥20` | ①有效 `paceMedianSec <15`；②`openRatio <0.2` | ① | `skipRate <0.4` |
| E6 推荐类别集中 | `P.impCount ≥20` 且 `knownRate ≥0.6` | ①有效 `entropy <0.45`；②头部类别占比 `≥0.5`；③类别数 `≤4` | ①② | `P.ctx_counts.search / P.impCount >0.3` |
| E7 内容重复与作者连出 | `P.impCount ≥20` 且 `uniqueCount ≥5` | ①`repeatRate >0.35`；②`authorRunMax ≥3` | ① | 无独立反例，前置约束仍须满足 |
| E8 来源集中 | `P.impCount ≥20` | ①有效 `authorHhi >0.4`；②有效 `topAuthorShare >0.3` | ① | `authorCount ≥20` |
| E9 出现新类目（解释待复核） | `P.impCount ≥20` | ①`noveltyCount ≥2`；②新类目数 / 当前类别数 `≥0.2`，类别数须大于 0 | ① | `P.ctx_counts.search >0` |
| E10 热门内容占比 | `P.impCount ≥30` | ①有效 `headShare >0.5`；②`freshKnown ≥ P.impCount ×0.5` | ① | `A.openRatio >0.3` |
| E11 目标距离较大 | `goal.present` | ①有效 `goal.drift >0.3`；②`P.knownRate ≥0.6` | ① | 无额外阻断；未设目标在前置检查即退出 |
| E12 目标距离较小 | `goal.present` | ①有效 `goal.drift ≤0.2`；②`P.knownRate ≥0.6` | ① | 同上 |
| E13 观察类别变化 | `T.knownGaze ≥40` | ①有效 `attentionShift ≥0.15`；②`T.knownRate ≥0.6` | ① | 无额外阻断 |
| E14 浏览间隔变化 | `A.impCount ≥30` | ①有效 `rhythmShift <0` | ① | 无额外阻断；零或正值不满足条款 |
| E15 关闭步骤 | 存在走查且 `closeSteps` 为有效数字 | ①`closeSteps ≥3` | ① | 无走查数据在前置检查即退出 |
| E16 入口数量 | 存在走查且 `entryCount` 为有效数字 | ①`entryCount <3` | ① | 同上 |
| E17 跨天重复 | `H.daysActive ≥3` | ①`H.recurStreak ≥3` | ① | 历史天数不足在前置检查即退出 |
| E18 本次与历史时长比较 | `H.prevDurations` 数组长度 `≥3` | ①本次 `runSpanMin` 大于历史时长排序后中间值的 `1.5` 倍；该中间值须有效且大于 0 | ① | 无额外阻断；当前实现使用整个输入数组的 `sorted[floor(n/2)]` |
| E19 头部类别份额（画像解释待修复） | `P.impCount ≥100` 且 `knownRate ≥0.5` | ①有效头部类别占比 `≥0.3` | ① | 无额外阻断；不得把现有解释当作平台画像事实 |
| E20 无事件兜底 | 其他事件无可用信号时由结论层处理 | 不参与普通 `triState` | — | 样本足够时走 `clear` 分支，样本不足时走 `insufficient` |

`num()` 对缺值有逐条规定的默认值，不能把缺值统一改成 0 或统一视为 `off`；以事件实现为准。特别注意：当前 E2、E7 的 `on` 都要求表内条款**同时成立**；E9 看新类目数量和占比，不是旧表中的注意力变化；E5 虽在配置中保留 `supply_outpaces.imp_min=50`，当前事件代码未读取此项，实际前置曝光下限为 20。

三值计算顺序：

1. 任一 `guard` 不满足即 `off`；`unless` 命中也为 `off`。
2. 全部证据条款命中为 `on`。
3. 未全命中时，必须命中全部 `core`，且命中数达到 `max(core.length, round(clauses.length × hint_ratio))` 才为 `hint`，默认 `hint_ratio=0.6`。这里使用四舍五入，不能换成向上取整。
4. 其余为 `off`。例如 E1 命中①②但没有增长证据时可为 `hint`；E7 只有作者连出而没有高重复率时为 `off`。

### 互斥、蕴含与主结论容量

- 机制族成员为：G1=`E1/E2/E5/E14`，G2=`E6/E7/E8/E10/E19`，G3=`E9`，G4=`E11/E12`，G5=`E3/E4/E13`，G6=`E15/E16`，G7=`E17/E18`。同族不代表未成立事件也可参与叙述。
- 互斥只有 `E1↔E2`、`E11↔E12`。裁决按 `on` 优先、`strength` 高者、`prior` 小者，被移除者置 `off`，写入 `conflicts:{kept,dropped,reason:"exclusive"}`。这是防御性规则，不能靠自然场景一定触发来验收。
- 蕴含只有 `E1→E4`。上位已进入正文时，下位让位，记录到 `conclusion.implied`；上位没有选进正文时，不先行压制下位。E3/E4 没有互斥关系。
- 事件明细排序与正文选入排序不同。正文按证据等级、门面优先、`on` 优先、量级档位、`prior`、强度及 id 排序；先收 `on`，不足两项时才补 `hint`。C 级推断会让位于已经选中的 A/B 级事件，不与 E6 等直接观测重复占位。
- 默认正文最多 `max_states_in_main=3` 个事件，含收束最多 `max_sentences=4` 句。`hint` 用“大致上”等限制词；原有 C 级模板带“可能”仍不能豁免产品边界。保留 `used/implied/truncated/grades`，容量只影响主文，不删除事件记录。主文不列数字或内部指标名；精确参数在依据中查。
- 无事件时，曝光 `≥20` 且归类率 `≥0.6` 走 `clear`，否则走 `insufficient` 并解释缺口；“没有信号”不证明没有问题，也不等于所有记录都经过准确性验证。
- `conclusion.kind` 取值：`single / paired / triple / multi / insufficient / clear`，由正文事件数决定（`multi` 表示成立超过三件、正文只取前三）。
- 同一处境的语气由 `variety.js` 变体池决定：按运行标识哈希取一条，同一次运行内不重复、撞词时换一条；类目可填进句子（`{cat}`），没有类目信息时退回不带类目的说法。
- 开启 AI 改写时按句提交、按句校验、按句回落（`llm-join.js`）：模型多给的 id 忽略，缺的或不合规的那句沿用原句，句数不变。面板按「需配置 Key／关／开」三态显示。
- 语言纪律统一实现在 `language.js`，模板、单测、抽样工具、AI 改写共用同一套规则。**遇到绝对说法改措辞、不丢句**：合成时先 `soften`（完全→几乎、一定→多半、肯定→很可能），让步说法（不一定 / 不完全）保持原样；AI 改写被拒只退回模板，内容照样送达。

### 两栏依据、数字与空态

依据只来自成立或有迹象事件的 `evidence`；不能附加与结论无关的指标。同事件的两侧行共用 `idx`，每行携带 `eventId/slot/text/vars`。观察类别的配对行使用 `attentionMain`（缺省才回退 `attention`），与平台侧同一上下文。没有一侧数据时允许单侧行，不补编对照值。

当前槽位与表达由 `SLOT_SIDE/SLOT_VERBS` 和 `renderRow` 管理：

| 槽位 | 侧 | 数值来源与显示形式 |
| --- | --- | --- |
| `you.skip` | 浏览 | 事件传入条数，显示“划过 N 条” |
| `you.open` | 浏览 | 打开条数，显示“点开 N 条” |
| `you.depth` | 浏览 | 优先有效且大于 0 的完播比例，否则播放秒数中位数，再回退 0% 完播 |
| `you.dwell` | 浏览 | 事件传入毫秒转换为秒，显示“停得最久” |
| `you.attention` | 浏览 | 当前主上下文的头部观察类别与占比 |
| `it.supply` | 推荐 | 当前上下文推荐曝光条数，显示“给了 N 条” |
| `it.switch` | 推荐 | 新类目数，显示“换了 N 个新类目” |
| `it.narrow` | 推荐 | 窗口至少 6 行时优先取前后半段各自类别数，显示“类目 X 个 → Y 个”；样本不够时用事件提供的单值，不混用半段与整段作比较 |
| `it.repeat` / `it.run` | 推荐 | 重复条数须大于 0；同 UP 连出须至少 3 条，分别成行 |
| `it.bias` | 推荐 | 类别、作者或头部播放量占比；作者名缺失用中性名称，不显示内部 id |
| `ev.walkthrough` | 推荐 | 走查步骤或入口数量 |
| `ev.history` / `ev.goal` / `ev.shift` | 浏览 | 历史量、目标距离或前后段差异；距离固定两位小数 |

数字可从每行 `vars` 回算。[格式化器](../src/core/stream-analysis/format.js)统一百分比、秒数与计数，按槽位使用一个单位，不把字段名带入用户文案。缺值或非有限数不出行，不以“暂无/N/A”代替证据；`display.meta.known_rate` 缺失可显示“—”。

生成与诊断规则：

1. 遍历全部 `fired`（不只正文 `used`），渲染事件的 `evidence`；未知槽位、非法或不可用数据被过滤。
2. 按 `(side,slot,text)` 跨事件去重。同事件同侧最多贡献 2 行，每侧容量目标为 6 行。当前容量检查读取已提交行数，同事件一次加入两行时存在从 5 行增到 7 行的边界；这是实现差距，不能声称硬上限始终已满足。
3. 可渲染但与已有行完全重复的事件写入 `display.covered`，不算“未展开”；因容量完全未展示的事件计入 `display.more`。
4. 一条证据都无法渲染的事件进入 `display.missing`（旧稿称 `missing_evidence`）。行由事件生成，当前返回 `display.orphan=0`（旧稿称 `orphan_row`），不应把旧名称当成接口字段。
5. 观察条件是独立元信息：`meta:{impressions,span_min,known_rate,tier}`；时长取曝光数据跨度，非服务进程时长，校准为 T0。两侧均无行时 `isEmptyDisplay` 为真，不为凑行填数字。`clear` 可有观察条件而无事件证据行；验收应结合 `conclusion.kind` 区分无信号与样本不足。当前面板无行时统一说“记录还不够”，尚未区分这两个原因，属于展示差距。

回归时分别核对：事件单独出现与组合时不引入未成立事件语义；互斥/蕴含不丢记录；每行能追溯到 `eventId` 与 `vars`；同事件两侧 `idx` 一致；缺值不生成伪证据；重复覆盖和容量溢出计数不同；相同输入输出确定。现有用例见 [事件](../tests/stream-analysis/events.test.js)、[主结论](../tests/stream-analysis/conclusion.test.js)与[依据展示](../tests/stream-analysis/display.test.js)。这些是规则回归，不能代替真实场景的解释质量评测。

## 内部判定层

「浏览分析」的判定分两层：**内部判定层负责"想清楚"**（事实、特征、判断、该说什么），**表达层负责"说出来"**（措辞、句式、可选模型改写）。内部层只产出结构化数据，**不产出任何最终文案、不调用大模型**，因此它的输出可以直接回归、也可以原样交给下一阶段的表达层。

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 事实 | [`facts.js`](../src/core/stream-analysis/facts.js) | 行数据 → 窗口 / 会话 / 曝光 / 播放 / 目标 / 质量；字段名统一用 `cat_l1`（与指标层同一口径） |
| 特征 | [`features.js`](../src/core/stream-analysis/features.js) | 三份分布（G 目标 / P 平台按条数 / U 本人按时长加权）、会话、完成度、命中率；能复用的量一律取自 `metrics.js` |
| 模型 | `models/withdraw.js`(M2) `dwell.js`(M3) `align.js`(M1) `mismatch.js`(M5) `options.js`(M4) `glue.js`(M6) `text.js`(M10) | 一个模型一个文件，纯函数，只读事实与特征 |
| 裁决 | [`arbitrate.js`](../src/core/stream-analysis/arbitrate.js) | M7：唯一决策顺序 S0 目标闸门 → S1 内容可用性 → S2 划走 → S3 加长观看 → S4 目标对齐 → S5 选项裁决 |
| 话语 | [`discourse.js`](../src/core/stream-analysis/discourse.js) | M8：输出 `SemUnit[]`（结构化 claim / strength / evidence / limits / banned），**不是句子** |
| 概览 | [`overview.js`](../src/core/stream-analysis/overview.js) | M11：建议搜索 / 可以点开看看 / 目标完成度三块，各自可空 |
| 基准 | [`baseline.json`](../config/stream-analysis/baseline.json) + [`baseline.js`](../src/core/stream-analysis/baseline.js) | M0 冻结值，判定层唯一的阈值来源；缺键即启动失败 |
| 总装 | [`internal.js`](../src/core/stream-analysis/internal.js) | 按固定顺序调用各模块、逐模块 try/catch、切分正文/依据 |

口径与环境：

1. **阈值全部来自 `baseline.json`**（M0 冻结表）。运行时不计算、不校准；改值只能升 `VERSION` 并写明改了什么。代码里出现"因为阈值未定所以不判断"视为违反冻结声明。
2. **时间只来自 `run.now`**。`src/core/**` 不读时钟、不读文件、不联网、不写 console；同一输入两次调用逐字节相同（自验脚本跑两遍比对）。
3. **值不值得看永不输出"值/不值"**：`align` 只给"一致 / 不一致 / 判不了"，动机缺失必须写"判不了"，不许写成"那没事"。
4. **3–5 秒是冲突区**：两家工业口径（3 秒 / 5 秒）矛盾，冲突区只记事实、不判含义；视频本身短于 3 秒时 3 秒口径失效，M2 返回 `unknown(video_shorter_than_floor)`、M3 不判 `engaged`。
5. **三种不一致分开算**：目标 vs 平台（按条数）、目标 vs 自己（按时长）、时间 vs 投入；不合成总分，两个分母都输出。
6. **只在事后说**：`mismatch` 与 `align` 在 profile 组装时求值，输出标 `timing:"post_hoc"`；曝光回调里不出结论。
7. **失败不静默**：单模型抛错 → `abstain(module_error:<模块>)` + `internal.errors[]`；组装整体失败 → 200 + 旧字段 + `abstain`，不 500、不填默认结论。
8. **回退开关**：`STREAM_ANALYSIS_INTERNAL=0` 跳过整个内部层，响应与未加此层时逐字段一致。
9. **目标版本史只存不判**：`goal_history` 每个用户保存版本一行，用于窗口对齐与审计；同一保存版本下的异步主题识别只更新该行，不新增版本。不出"目标摇摆"结论（没有阈值依据）。

自验脚本放在工作区 `counter/建模/_自验/`（不进仓库测试）：

```
node counter/建模/_自验/replay-check.mjs      # fixtures 两遍逐字节一致 + 摘要
node counter/建模/_自验/edge-cases.mjs        # 无目标 / 刚设目标 / 归类低 / 3–5 秒 / 短片 / C6 空文本
node counter/建模/_自验/contract-shape.mjs    # 新字段齐全、旧字段未删、回退开关、speech 不可用时的形状
```

## 类目识别（`cat_l1` 怎么来）

浏览分析的每一句类目结论都建立在 `cat_l1` 上，所以这一层单独说明。完整方法与评测见[类目识别](CATEGORY-METHOD.md)。

判定顺序在 `src/server/stream-analysis/ingest.js`，四段依次尝试，**任何一段给不出结论就不往下编**：

| 顺序 | 依据 | `cat_source` |
| --- | --- | --- |
| 1 | 平台分区号 `tid / tid_v2` 命中 `category.json` 的 `by_tid` | `query` |
| 2 | 分区名 `tname` 命中 `by_tname` | `tag` |
| 3 | 关键词表 [`lexicon.json`](../config/stream-analysis/lexicon.json)：标题权重 1.0、UP 名 0.5、长词优先、两类打平不给结论 | `inferred` |
| 4 | 静态权重表 [`text-classifier.json`](../config/stream-analysis/text-classifier.json)：字 n-gram 线性打分，第一名领先不足门槛仍算未知 | `inferred` |

两条必须知道的边界：

1. **真机拿不到分区号。** 扩展不上报 `tid`，视频页也没有分区面包屑；页面 JS 变量里的 `tid` 不在"已渲染文字"范围内，不采。所以 1、2 两段在真机上是兼容保留，实际生效的是 3、4 两段。
2. **第 4 段是离线训练的静态表，运行时零模型。** 训练脚本是 `tools/category-text-train.mjs`，产物是一张权重表；阈值 `TEXT_MODEL_MARGIN_MIN / TEXT_MODEL_MIN_FEATURES / TEXT_MODEL_CONF` 冻结在 `baseline.json`。

改这两张表的唯一正确方式是重跑离线流水线（`tools/category-build.mjs`），不要在运行时做在线学习或按平台反馈调参。评测口径：按分区页标签算已知率与判对率，按两位独立标注者的多数意见算真实首页分布下的一致性。

## 表达层（说话层）

内部层只产出 `SemUnit[]`，**用户看到的句子只有一条来源**：`speech`。本轮取消了“不用大模型的说话模式”——没有 Key、调用失败或输出不合规时**不生成任何本地模板句**，面板如实显示“需要配置 API Key 才能生成解读”，并照常渲染结构化依据。旧 `conclusion.lines`（固定模板）仍留在响应里作为旧字段，但面板不再把它当作解读。

| 文件 | 职责 |
| --- | --- |
| [`speech.js`](../src/server/stream-analysis/speech.js) | `SemUnit[]` + 全局禁语表 + 篇幅上限（`NARRATIVE_MAX`）→ 一句一个单元。只经 `ai.rawChat`（`src/server/ai.js` 唯一出口）发请求，复用用户已保存的配置/凭据；有内存缓存（同一单元集合 + 同一端点×模型身份） |
| ~~`text-llm.js`~~ | **已删除（2026-12-12 输入减法）**：分析不再读文本框，`models/text.js` 与 `text-llm.js` 一并移除；目标只剩 `intent_mode` 一个名字。台账 `数据结构大作业/counter/建模/19_输入减法台账.md` |

成句的六条硬规则（`checkSpeechLine`，不合规**整句丢弃**，不改写、不补句）：

1. 单句、8–40 字，`id` 必须对应输入里的某个单元，模型多给的 `id` 一律忽略；
2. 禁语命中即丢：因果（导致/让你/把你/逼你/操控/上钩/成瘾/诱导/被操纵）、定性（浪费时间/你不自律/被控制/逃避/没有意义）、价值（值得/不值得/有价值/没营养）、医疗（焦虑/抑郁/改善心情/戒断反应）、红线（茧房/沉迷/上瘾），另叠加主模块 `toneViolation` 与语言纪律（`language.js`：数字、黑话、建议口吻、绝对断言、内部字段名）；
3. **数字不许进口语**：句子里出现的数字与中文数量词必须在该单元的 `claim/evidence/limits` 里出现过，否则是模型自己编的量 → 丢弃；
4. 实体必须在场：句子里出现的 13 类目名必须能在该单元的 `claim/evidence/limits` 里找到；
5. 语义必须在场：`claim.relation + claim.object` 的二字片段至少命中一个，防止把 A 事说成 B 事；
6. 强度不许被改软：`strength="on"` 的句子不许出现“可能/也许/似乎/大概/多半”。

失败语义（`speech.reason`，都不抛错、不 500）：

| 情形 | `reason` | 面板 |
| --- | --- | --- |
| 模型还在成句（后台任务没回来） | `pending` | 解读区显示骨架 + “判定与依据已就绪，解读正在生成…”，1 秒后自查一次 |
| 没有注入 LLM 出口 | `no_exit` | 提示“需要配置 API Key 才能生成解读” + 依据 |
| 有出口但没有 Key | `no_key` | 同上 |
| 请求失败 / 超时 | `failed` | “这次没能生成解读” + 重试 + 依据 |
| 输出全不合规 | `noncompliant` | “这次生成的解读没有通过校验，已丢弃” + 依据 |
| 没有可成句的单元 | `no_units` | “这次没有可解读的内容” |
| 内部判定层关闭 | 字段不出现 | 面板退回旧结构 |

**为什么会有 `pending`**：模型成句是本模块唯一慢的环节（一次请求可能数秒）。它现在是后台任务——本次请求最多等 `SPEECH_INLINE_WAIT_MS`（300ms）蹭一次已经快出结果的调用，没算好就先回 `pending`；同一批单元的所有轮询共用同一个任务，失败后 60 秒内不重试，避免每次轮询都烧一次额度。这样 `/api/mine/profile` 的响应时间不再由模型决定，面板可以先画框架和「依据」，只等「解读」那一块。

目标文本解析的失败语义：模型结果已在内存缓存里 → 直接用（`internal.text_source="llm"`）；**没有就先用纯规则结果，但把 `influence` 压到 `0`**（等于这段文字暂不产生作用，与“模型失败”同一档），同时把模型解析放后台，结果就绪后下一次请求自动切到 `llm`；模型不可用（无出口/无 Key）→ 不产出文本画像（旧的 `text: null` 路径）；只通过一部分字段 → 保留合法字段，`influence` 按通过比例折价。这几种情况都**不报错、不输出“没听懂”**，界面上没有任何关于这段文字的解释，`internal.text_source` 标明这一轮实际用了哪种来源。

## 建议外观（悬浮球的环）

球只有两种外观，不写文字、不加角标：`watch → 实心蓝环`、`skip → 灰虚线环`；`abstain` 什么都不显示。**证据不足就不表态是设计，不是失败。**

数据只有一条通道：`GET /api/mine/ball`。它只算判定与取值，不跑旧管线、不读历史、不碰说话层，也不写本次判定快照；命中记忆化时耗时是毫秒级（实测 1–16ms）。悬浮球按它轮询，所以模型延迟不会传导到球上。

界面侧的门槛（服务端算值，扩展只执行）：

| 条件 | 行为 |
| --- | --- |
| 不在 `/video/BV…` 页、抽屉开着、已暂停、本地服务没连上 | 不表态（`host.dataset.adviceDebug` 记原因） |
| 这一页停留不足 `BALL_MIN_VISIBLE_MS`（3000ms） | 不表态，前 3 秒每 400ms 自查 |
| 服务端判定不是 `watch`/`skip`，或**当前这条**曝光不足 3000ms | 不表态 |
| 同一条内容 24 小时内已给过、一次会话超过 5 次、两次间隔不足 60 秒 | 不表态 |

轮询节奏自己调度：还没表态时 1.2 秒一次；采集器每次上报成功会立刻插一次（数据刚落库，不用等下一拍）；已经戴上环时 5 秒复核一次，并且**保持外观不变**——不因为“当前这张卡换了”就摘环（摘了再戴会闪，用户会以为结论变了）。

已知的结构性问题（待改，记在 `counter/14_交互功能备忘录.md` D16）：`ballOf` 判的“当前这条”是**窗口内最后一条曝光**，而视频页上最后一条曝光通常是侧栏推荐卡，不是正在看的那个视频。于是 `skip`（需要当前这条有短播）在真实视频页上几乎不可能出现，`watch` 又要求整段会话与目标对齐（20 条打开 + 归类率 + 目标满一天）。这就是“球在真实使用里几乎不亮”的原因，不是链路故障。

## 本地怎么跑起来

```bash
cd 数据结构大作业/aiwatcher-repo
npm test                                   # 1058 通过 / 0 失败（本轮结果）
node tools/check-extension.mjs             # 18/18
npm run prepare-extension                  # 生成 dist/extension（扩展从这里加载）
node src/server/main.js --port 3790 --data-dir %TEMP%\ai-watcher-dev   # 自验用临时库（Windows）
# 另一台终端/浏览器：chrome://extensions → 加载已解压的 dist/extension（默认连 3789；
# 连 3790 要用 tools/e2e/harness.mjs 的隔离副本，它会把端口改写掉）
node counter/建模/_自验/contract-shape.mjs # 三个自验脚本（路径见上）
```

真实使用：`npm start`（3789 + `data/`），在「用户设置 → 服务连接」配对并填入模型 Key；没有 Key 时浏览分析只剩依据区，解读区显示配置提示。真机验收用 `tools/e2e/` 的隔离方式（新 profile、3790 以上端口、临时 data-dir），绝不连 3789 或写 `data/`。本轮的真机验收脚本是工作区临时脚本 `aiwatcher-repo/ignore/temp/speech-e2e.mjs`（不进仓库），截图与报告在 `counter/建模/_验收/`。

响应速度与骨架的两支验收：`node tools/e2e/advice-ball-check.mjs`（真实数据 → good/bad 两种环、抽屉/首页/冷却三个闸门、概览三块）与 `node tools/e2e/advice-speed-check.mjs`（记录型代理：球的追问节奏、`/api/mine/ball` 毫秒级、两个界面的骨架 → 真内容）。

## 已知差距与验证

E15/E16 需要走查数据，当前用户界面无采集入口。E17/E18 需要跨天或多段历史。E9 的推测平台意图和 E19 的推测平台画像与已确认的产品边界有差距。界面和后续方案遵循[项目约束](../AGENTS.md)，文本和规则的产品修复另立任务。

单元测试覆盖连续可见性、上下文、事件和展示。合成页与真实浏览器分别验收，见[浏览分析测试集](TEST-B.md#brw-浏览分析)。
