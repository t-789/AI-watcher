# 浏览分析新逻辑（N1–N20 / D1–D14）

> 这份文档说明**现在真正在跑**的那套判断逻辑：它回答“你的计划与这段浏览差在哪、此刻该不该继续”，
> 与老的 `facts → features → M1–M11` 管线并存，但界面上的「判定」与「概览」已经改成读这套输出。
> 逻辑骨架的唯一出处是 `数据结构大作业/counter/建模/17_逻辑链定稿.md`，模型卡是 `counter/建模/纯模型/D1–D14`。
> 本文只写“已经落到代码里的部分”和“哪里还没落”，不重复卡片里的推导。

---

## 1. 为什么另起一条链

老管线描述的是“平台推了什么、我看了什么”，能说的最多是“最近这类内容多”。
交互功能要回答的是“**你说想这样，实际是这样**”和“**这条要不要继续**”——这需要三个新东西：

| 缺的东西 | 新链里补在哪 |
| --- | --- |
| 条目级账本（同一条被推几次、点没点、看多久、回来没） | N3，`02_ledger.mjs` |
| 用户声明作为独立输入（方向 / 预算 / 期限 / 排除项 / 完成判据） | N5，`03_plan.mjs` |
| 前瞻（当下该不该继续），且不能由回顾结论推出来 | N14，`06_advise.mjs` |

三条原始输入（I1 平台呈现 / I2 用户回应 / I3 用户声明）**互不推出**。所有结论都能沿边回溯到其中一个；
回溯不到的结论不允许出现在响应里。

---

## 2. 节点与代码

| 节点 | 名称 | 实现 | 关键约束 |
| --- | --- | --- | --- |
| N1 | 呈现事件 | `01_events.mjs` `qualify()` | 只采已渲染信息；可见比例与时长门槛在这里 |
| N2 | 回应事件 | `01_events.mjs` `classifyItem()` | 接受 / 强拒绝 / 弱拒绝 / 延迟，四种都有定义；视频页自己的元信息由采集器一起报（`queuePageItem`），否则直接打开的视频没有类目 |
| N3 | 条目账本 | `02_ledger.mjs` `buildLedgers()` | 配对键按 **bvid**（不是"有过曝光"）：只有 `open/play`、没有曝光的条目也进账本，记 `unobserved:["not_rendered"]`；缺失不补 0 |
| N4 | 会话账本 | `01_events.mjs` `segmentSessions()` + `02_ledger.mjs` `buildSessions()` | 会话也能只由 `open` 建起来（视频页那次访问通常没有曝光）；`accepts` 按"open 落在哪个会话"计 |
| N5 | 计划 | `03_plan.mjs` `normalizePlan()` | **只来自用户声明**；缺失成分一律 `null` |
| N6 | 供给序列 | `04_shape.mjs` `supplyOf()` 前半 | 按时间排，含 entry 与上下文 |
| N7 | 预算消耗 | `03_plan.mjs` `progressOf()` | 预算存在才算；只算本日 |
| N8 | 供给形态 | `04_shape.mjs` `supplyOf()` | 只描述：构成 / 重复 / 节奏 / 层级 / 覆盖 |
| N9 | 覆盖缺口 | `04_shape.mjs` `supplyOf().coverage` | 计划存在才算 |
| N10 | 差距（八种） | `05_judge.mjs` `gapsOf()` | **无 N5 则八条全 unknown** |
| N11 | 会话形态 | `04_shape.mjs` `formsOf()` | 只出形态词（快切/深看/集中/分散/加速/跟随供给/回访）；取**最近一次有合格曝光的会话**（视频页那次访问可能没有曝光） |
| N12 | 规范三态 | `05_judge.mjs` `normativeOf()` | 只有达成 / 偏离 / 判不了；判据只能来自用户（`done_text`），达成按判据本身的三种口径算，不用"某条差距不成立"顶替 |
| N13 | 派生结论 | `06_advise.mjs` `deriveClaims()` | 每条带 `inputs / rule / limits / counter`，缺一栏就不输出；编号与 D7 §2 的 C01–C14 一一对应 |
| N14 | 条目级前瞻 | `06_advise.mjs` `prospectiveOf()` | **不得由 N11/N12 映射**；必须自己拿 N3 证据 |
| N15 | 动作与策略 | `06_advise.mjs` `strategyOf()` + `adviceOf()` | 动作只在 继续 / 换方向 / 搜一下 / 关掉 + 沉默 之内 |
| N16 | 表达 | `src/server/stream-analysis/speech.js` | 只改措辞；不引入新事实、无数字、无禁语。**本轮没动** |
| N17 | 界面 | `extension/content/stream-analysis-panel.js`、`overlay.js` | 只摆字段，不自行推断 |
| N18 | 结论标注 | `07_learn.mjs` `validateClaim()` | 时态 / 范围 / 证据等级 / 可反驳，四栏填不满就丢掉 |
| N19 | 采纳记录 | `07_learn.mjs` `logAdvice / adoptionOf / adoptionRate` | `unobserved` 不进分母；只报差值不报因果 |
| N20 | 场景状态 | `01_events.mjs` `scenarioOf()` | 任一 `unknown` 则依赖它的结论降级为判不了 |

组装在 `index.mjs` 的 `runModels()`：一次调用按 N1→N20 跑完，返回
`plan / progress / scenario / supply / forms / gaps / normative / claims / prospective / match / strategy / advice`。
它是纯函数：不读时钟（`now` 传入）、不碰库、不联网、不写 console。

说明：`strategy` **不需要**“当前是哪一条”也会算（换方向 / 搜一下 / 关掉都是方向或会话级）；
`prospective` 只在给了 `currentBvid` 且该条目在账本里时才有值。

---

## 3. 十四张卡落在哪

| 卡 | 主题 | 代码 |
| --- | --- | --- |
| D1 | 事件语义 | `01_events.mjs` |
| D2 | 条目账本 | `02_ledger.mjs` |
| D3 | 计划模型 | `03_plan.mjs` `normalizePlan / conflictOf / progressOf` |
| D4 | 差距八种 | `05_judge.mjs` `gapsOf` |
| D5 | 供给形态 | `04_shape.mjs` `supplyOf` |
| D6 | 规范三态 | `05_judge.mjs` `normativeOf` |
| D7 | 派生与表达 | `06_advise.mjs` `deriveClaims`（C01–C14） |
| D8 | 条目级前瞻 | `06_advise.mjs` `prospectiveOf` |
| D9 | 动作与策略 | `06_advise.mjs` `strategyOf` |
| D10 | 结论治理 | `07_learn.mjs` `validateClaim` + `REVIEW_CHECKS` |
| D11 | 行为形态 | `04_shape.mjs` `formsOf`（F1–F7） |
| D12 | 条目匹配与内容属性 | `03_plan.mjs` `matchItem` |
| D13 | 采纳与有效性 | `07_learn.mjs` `logAdvice / adoptionOf / adoptionRate` |
| D14 | 场景与时段 | `01_events.mjs` `scenarioOf / daypartOf` |

规格副本在 `数据结构大作业/counter/建模/代码级/`，与仓库里的 10 个 `.mjs` **逐字节一致**（改一处必须两边一起改）。

---

## 4. 输出契约

`GET /api/mine/profile` 在 `models_version = "newlogic/v1"` 下多出
`gaps / forms / supply / normative / claims / strategy / advice / plan / progress`；
`GET /api/mine/ball?bvid=` 返回 `prospective / strategy / match`，`ball` 只是外观映射。
字段逐项定义见[接口契约](CONTRACT.md#新逻辑模型层-models_version--newlogicv1)。

---

## 5. 界面怎么用

| 界面 | 读什么 | 怎么显示 |
| --- | --- | --- |
| 浏览分析 →「判定」 | `gaps` / `forms` / `claims` | 八条差距逐行（名称 · 三态 · 依据）、形态标签（含证据字段）、派生结论（结论句 + 依据 + 范围 + 撤回条件）。**只摆字段，不生成句子** |
| 抽屉「概览」→ 现在这一步 | `advice` | 四个动作各一句固定文案 + 依据短句；`search` 时给服务端拼好的搜索链接 |
| 抽屉「概览」→ 你想看的方向 | `supply.coverage` | 计划权重大、供给里没出现的方向，两个百分比并排 |
| 抽屉「概览」→ 按你写的判据 | `normative` | 达成 / 不一致 / 判不了 + 原因；没写判据就不出现 |
| 悬浮球 | `prospective` | `continue → 蓝环`、`switch → 灰虚线环`、其余不戴环（沉默是默认态） |
| 说话层（解读句） | `discourse`（旧） | **本轮没改**：仍由老管线的语义单元喂模型成句，见第 7 节 |

「可以点开看看」候选块已取消。概览不再读旧的 `overview.candidates`——它和“延伸浏览”重复，且候选的排序依据不在新逻辑里。

---

## 6. 硬约束（写进代码，不只是文档）

1. **不做体验结论**：不产出情绪、满足感、后悔一类的判断，也不为此新增自评采集。
2. **倾向只说“这段时间的偏向”**：不推断长期爱好、习惯、自控倾向。
3. **平台机制假设只进设计**：界面只出现可观察的替代（供给构成、重复、节奏、层级）。
4. **前瞻自产**：`prospectiveOf` 只收账本 / 会话 / 计划 / 匹配 / 预算，签名里没有会话形态与规范三态。
5. **没有计划就没有差距**：`gapsOf` 第一段就返回八条 `unknown(no_plan)`。
6. **未观测不进分母**：`adoptionRate` 的分母只算 `adopted + not_adopted`；账本里 `unobserved` 显式存在。
7. **判不了是合法输出**：三态里的 `unknown` 与六种原因码都是正常结果，不补默认值、不硬凑结论。
8. **动作空间只有四个 + 沉默**：没有“改计划”，计划只被读取。

---

## 7. 已知差距（按优先级）

| 差距 | 现状 | 影响 |
| --- | --- | --- |
| 表述层已改为「事实单 → 三块」 | `profile.expression`（解读 / 依据 / 概览）由 `expression/facts.js` + `server/stream-analysis/express.js` 生成；旧 `speech.js` 已删除 | 无 Key 时不工作，只提示连接；旧 `discourse` 不再上屏 |
| 计划解析依赖模型 | 目标文本的类别/关键词由 `text-llm.js` 解析；没有 Key 时不产出文本画像 | 没有 Key 时 `plan.topics=null` → 八条差距大多“判不了（计划里没有可对照的方向）”；球的 `on_dir` 只能靠会话方向，所以多数沉默 |
| 播放层回看不可观测 | `mine_plays` 主键 `(run, session, bvid)`，同会话二次播放互相覆盖 | `revisit` 只看曝光 entry，不看第二遍播放 |
| D3 期限 / D8 执行不可判 | 需要跨天进度序列，一期没有 | 两条固定输出 `unknown(no_pace_series)`；C03/C08 因此暂时不会出现 |
| 阈值全部 T0 | 设计决定 / 沿用冻结值，未用真实数据校准 | 真实数据上会出现偏差；`uncalibrated` 列出全部未校准项 |
| `ballOf` 已无人调用 | 旧球判定保留在 `src/core/stream-analysis/`，`/api/mine/ball` 已不走它（`profile.ball` 仍由它算，供旧字段兼容） | 正式退役要连同旧事件层一起做，安排在语言那一步 |
| 采纳记录未落库 | `logAdvice / adoptionOf` 是纯函数，还没有 `advice_log` 表 | 采纳率暂不出现在界面 |

---

## 8. 自检怎么跑

模型层是纯函数（不读库、不联网、不读时钟），仓库里只放运行需要的 10 个文件；**自检脚本与场景库随规格副本保存在工作区本地**（`counter/建模/`，不随仓库提交），因此仓库里没有测试脚本：

```bash
# 工作区本地（不在仓库里）
node counter/建模/代码级/selfcheck.mjs              # 47 项，模型层自检
node ignore/temp/newlogic-wire-check.mjs             # 18 项，隔离端口 + 临时库，真实 HTTP
node ignore/temp/newlogic-ui-check.mjs               # 18 项，真实 Chrome 渲染
node ignore/temp/newlogic-ball-e2e.mjs               # 19 项，隔离 Chrome + 真实 B 站，验球的亮/不亮
```

前两个不碰用户环境（端口 ≥3790、临时 `--data-dir`，用完即删）；第三个只打开本地静态页；第四个用独立未登录 profile 打开真实视频页。

还有一套**判定层场景库**（53 个伪造场景 + 手写期望 + 变异测试 + 表述隔离门），放在工作区本地
`counter/建模/_验收/本阶段/`：`run-corpus.mjs` / `mutate.mjs` / `wording-gate.mjs`。
它用"每个可达判定都有见证 + 25 个注入 bug 全部被抓 + 结构化输出冻结"来回答"这一层能不能信"，
并给表述层留好了定位口径（结构变了是判定层，结构没变但句子不对是表述层）。见该目录的 `报告.md`。

## 9. 表述层（`expression`）

用户读到的**说明**由表述层生成，输入是**事实单**（`buildFactSheet(models)`，纯函数）：

- `claims`：判定层保留的每条结论 → 一句完整命题 + 若干 `stat`（动作 + 精确数字，如「同一类连着出现 6 条」）；
- `gaps_unknown`：判不了的原因（一句人话，不逐条展开）；
- `coverage` / `normative` / `advice`：方向覆盖、判据达成、方向建议。

输出三块：`readout`（说明，无数字）、`evidence`（依据，必须用该结论自己的 stat）、`overview`（方向建议 + 为什么 + 方向覆盖 + 判据）。2026-12-18 起 `readout` 在界面上标题为“说明”，不再叫“结论”；“结论”由本地模型事件对象 `profile.conclusion` 承担。

约束（`expression/validate.js`）：说明不许数字/内部词/因果/替用户下判断；依据数字必须来自对应 stat；`strength=on` 不许被说成「可能」；概览动作只能四选一、不许建议改计划、不许与说明矛盾。不合规整块丢弃并重试一次，仍不过就如实报 `noncompliant`。**没有 Key 就不工作**，只显示「需要连接模型」。

### 9.1 事件与记录分层（2026-12-18）

`buildFactSheet()` 除了表述层输入，还产出 `event_report`（纯本地投影，不进 `payloadOfReadout`）与 `event_conclusion`。P4（2026-12-19）起，生产事实单的 `event_conclusion` 进入 `payloadOfReadout`（剥离 `state`），成为第④段的唯一结论来源：

- `events` 只来自 `claims` / `forms` 里实际成立的事件；`core_event_id` 来自 `judgements.main`。
- `conditions` 来自 `stages.did` / `stages.platform`，每条 `is_event:false`；搜索为 0、完成数为 0、未点开类目、点开较少等记录都只能落在这里。
- `profile.conclusion` 来自 `event_conclusion`：`kind` 只能是 `event` / `no_event`；`core_event` / `other_events` 只含实际事件；`state` 仅作情况诊断（`role:"diagnostic"`）。没有事件时是 `no_event`，不用 `optional` / `skim` 补位。
- 面板先显示 `profile.conclusion`（标题“结论”），再显示完整的四段 `expression.readout`（标题“说明”）；④ 不再使用 optional / skim 状态句。P4 的④继续保留四段结构：第一句是实际事件（无核心时至少一件 other_events；无事件时明确说没有），可以只有一句，不强制单独的收口/总结句。P4.1 起不设字数下限；事件命题带“或者/或是”时，载荷只保留这次事实支持的一支；实测后 P4 不再把旧的情况类型机制送进模型，④只保留事件句，机制复制与事件定义照抄仍由校验器兜底。P4.2 起核心选择避免②/④重复：当前核心 C09 且 F5 为 main 时改选 F5，`event_report` 同步。P4.3 起，F5 核心的④首句由代码补“最近一次翻看里，”这一范围头，事件句原文不改；其它核心不变。旧 `conclusions.verdict` 与旧收口只保留给未迁移调用方。旧建议带 `basis:"main_type"`，概览明确标注按情况类型给出。
- P4 载荷带 `event_conclusion`（剥离 `state`）与 `mechanism: { ok:false, parts:null }`（旧情况类型机制暂不启用）；不带 `conclusions`、`stages.verdict`、`closing_focus`。`event_report` 仍不进模型载荷。旧路径的 `closing_focus` 只进入旧载荷，不进入界面；`validateReadout` 在 P4 下不再检查 `closing_missing`，而是检查事件首句、旧模板句、句内/跨段重复、条件复述、mixed 关系与评价式总结句；P4.1 再检查事件定义整条照抄与机制原句复制。`closing_focus` 仍由实际事件、搜索记录、意图 mode/reason 计算，供旧路径使用。
- 纠正一处字段语义：`med_dwell_s` 是卡片可见时长（F1/F5 用），不是点开后的播放时长；“点开就划走”和空点第二分支改用 `med_play_s`。这避免 F2「看得完整」与 `skim`「没有真正看进去」同时出现（2026-12-18，P3.5 附带）。
- 真实取数范围写在 `profile.scope`：本机最近 30 天、跨全部运行记录、不区分 B 站账号。

三条高基础率说法的归属：

| 说法 | 来源 | 归属 |
| --- | --- | --- |
| 没有看完 | `base.opens.completed` / `F2_deep_view` 未成立；`C29.low_completion` 还要 D9 成立 | 记录、正向事件的缺席；只有 `C29` 是事件 |
| 没有自己搜索 | `base.sources.searches`；同时是 `C22` 的条件 | 记录/条件；`C22` 成立时才是事件“顺流” |
| 别的类一条没点开 | `unopenedOf()`；`main_type` 的 `optional` | 记录/条件；没有独立事件 ID |

所以本层不把三者列为模型事件；它们仍会在 `conditions`、下方说明和依据中出现。

事件的完整判据、基础率和阈值校准仍按 [新逻辑事件定义](../../counter/建模/12_模型分类学与工作逻辑.md) 与 [契约](CONTRACT.md)；基础率校准未完成，本层不修改任何阈值。
