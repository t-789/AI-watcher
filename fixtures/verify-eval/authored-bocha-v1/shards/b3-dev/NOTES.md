# b3-dev 分片说明（第三批 b3 · 开发侧 · 8 段）

本分片是「先写字幕与抽取标注、材料后置、标注者独立」新流程的试点产物之一。
只写本目录 5 个文件：`inputs.jsonl` / `facts.jsonl` / `gold.jsonl` / `queries.jsonl` / `NOTES.md`。
未改 tools/、config/、docs/、其他分片与顶层合并文件；未写仓库根目录临时文件（试脚本在 /private/tmp）；未 git。

## 一、分片摘要

| 项 | 值 |
| --- | --- |
| 片段 | 8（`BATCH3AA AB BA BB CA CB DA DB`），全为 `phase="main"` |
| 家族 | 4（ENERGY-MIX / CPU-SPEC / VACCINE-SCHED / TREASURY-YIELD），全为 FAMILY-SPLIT 里的开发侧（`side="dev"`） |
| 层 | 8 段全 `natural`（自然混合口播，每段 ≥2 个可独立核查的事实） |
| 方向真值 | true 4 / false 4 |
| 行数 | 46 / 27 / 26 / 44 / 42 / 26 / 52 / 28；**40–80 行 4 段**（BATCH3AA 46、BATCH3BB 44、BATCH3CA 42、BATCH3DA 52），其余 26–28 行 |
| 候选 | extract 34 条（每段 3–5 条），reject 20 条（每段 2–3 条） |
| 保护例 | 0 段（见 §六：本批 8 段材料都能定向，没有编 `must_abstain`） |
| 查询 | 12 行：4 条 `main_claim` + 8 条独立 `supplementary`（每条补查都写了可机械判断的 `trigger`） |
| 博查实发 | **0 次**（本分片不录制；`snapshot_id` 全为 null，待录制回填） |

## 二、逐段一览

主断言原句是从 `gold.jsonl` 的 `quote` 逐字复制（不含标点，因字幕行不收标点）。

| case_id | 家族 | 侧 | 行数 | extract | reject | 主断言原句（priority 1） | 主查询 / 补查 |
| --- | --- | --- | ---: | ---: | ---: | --- | --- |
| BATCH3AA | FAM-B3-ENERGY-MIX | dev | 46 | 4 | 3 | 年末全国发电装机容量是三十三万四千八百六十二万千瓦 | Q-01 主 / Q-02 补 |
| BATCH3AB | FAM-B3-ENERGY-MIX | dev | 27 | 3 | 2 | 煤炭消费量占能源消费总量比重百分之五十三点二比上年上升了一点六个百分点（错：实为下降 1.6 个百分点） | Q-01 主 / Q-03 补 |
| BATCH3BA | FAM-B3-CPU-SPEC | dev | 26 | 5 | 2 | 工艺换成第二代三纳米晶体管二百八十亿个 | Q-04 主 / Q-05 补 |
| BATCH3BB | FAM-B3-CPU-SPEC | dev | 44 | 4 | 3 | M4 的 CPU 最多八个核四个 P 核加四个 E 核（错：最多 10 核，4 性能核 + 6 能效核） | Q-04 主 / Q-06 补 |
| BATCH3CA | FAM-B3-VACCINE-SCHED | dev | 42 | 5 | 2 | 百白破疫苗是四剂次白破疫苗只有一剂次 | Q-07 主 / Q-08 补 |
| BATCH3CB | FAM-B3-VACCINE-SCHED | dev | 26 | 5 | 2 | 现在的程序是一剂次灭活加三剂次减毒活疫苗（错：2019 年 12 月起为 2 剂灭活 + 2 剂减毒） | Q-07 主 / Q-09 补 |
| BATCH3DA | FAM-B3-TREASURY-YIELD | dev | 52 | 5 | 3 | 十年期国债收益率二四年比上年下降逾九十一个基点 | Q-10 主 / Q-11、Q-12 补 |
| BATCH3DB | FAM-B3-TREASURY-YIELD | dev | 28 | 3 | 3 | 十年期国债收益率二四年比上年上升了九十多个基点（错：实为下降逾 91BP） | Q-10 主 / Q-11 补 |

### 多断言结构（本批主推形态）

按「先报全年总量 → 再切到增速/当日变动 → 最后一句评价」写，三处在金标里分开：

| 段 | priority 1（总量/全年） | priority 2（增速/变动） | reject（评价等） |
| --- | --- | --- | --- |
| BATCH3AA | 装机 334862 万千瓦 | 并网太阳能装机增速 45.2% | L11 评价、L30 问句、L32 假设 |
| BATCH3AB | 煤炭占比 53.2%（方向错） | 清洁能源占比 28.6% 升 2.2 个百分点 | L21 评价、L23 假设 |
| BATCH3BA | 28 亿→280 亿晶体管 + 第二代 3nm | 神经网络引擎 38 万亿次/秒 | L20 计划、L21 评价 |
| BATCH3BB | CPU 8 核 4+4（错） | 首次把动态缓存/光追带到 iPad | L7 评价、L20 问句、L41 评价 |
| BATCH3CA | 百白破 4 剂 + 白破 1 剂 | 麻腮风 2 剂（8 月龄、18 月龄） | L20 评价、L21 问句 |
| BATCH3CB | 脊灰 1 剂灭活 + 3 剂减毒（错） | 麻腮风 2 剂 | L16 习惯自述、L18 假设（被 L21–L22 否定） |
| BATCH3DA | 全年 10 年期下行逾 91BP | 12/31 两年期 -2BP 至 1.14% | L5 评价、L25 因果、L31 问句 |
| BATCH3DB | 全年 10 年期上升 90 多个 BP（错） | 12/31 中债综合指数（净价）109.5076 | L5 评价、L23 问句、L24 未获背书传闻 |

reject 的 20 条按类型分布：评价 8、问句 5、假设/推演 3、因果推断 1、未获背书传闻 1、未发生的事情（计划）1、习惯自述 1。

## 三、哪些候选共用哪条查询

查询按「同一份冻结材料」共享一行，不按需拆成多行。共享关系逐条列明：

| 查询 | purpose | 共用它的候选 | 共用理由 |
| --- | --- | --- | --- |
| Q-01 | main_claim | `BATCH3AA/C1`、`BATCH3AA/C4`、`BATCH3AB/C1` | 两条主断言都出自同一份《2024 年国民经济和社会发展统计公报》（装机段与能源消费段同页），一次检索即可拿到 |
| Q-02 | supplementary | `BATCH3AA/C2`、`BATCH3AA/C3` | 太阳能装机增速与分项装机量在同一句里，同一份材料 |
| Q-03 | supplementary | `BATCH3AB/C2`、`BATCH3AB/C3` | 清洁能源占比与能源消费总量同段（同一份公报） |
| Q-04 | main_claim | `BATCH3BA/C1`、`BATCH3BB/C1` | 两条主断言都出自 Apple 的 M4 发布稿 |
| Q-05 | supplementary | `BATCH3BA/C2`、`C3`、`C4`、`C5` | CPU/GPU 核心配置、神经网络引擎算力与 60 倍对比都在这份发布稿同一节 |
| Q-06 | supplementary | `BATCH3BB/C2`、`C3`、`C4` | 动态缓存、硬件光追、60 倍对比同段 |
| Q-07 | main_claim | `BATCH3CA/C1`、`BATCH3CB/C1` | 两条主断言都出自同一篇免疫程序科普（剂次清单与脊灰调整同页） |
| Q-08 | supplementary | `BATCH3CA/C2`、`C3`、`C4`、`C5` | 麻腮风剂次、脊灰剂次、卡介苗剂次都在同一篇 |
| Q-09 | supplementary | `BATCH3CB/C2`、`C3`、`C4`、`C5` | 同上（另一条检索路径，指向留观与卡介苗那段） |
| Q-10 | main_claim | `BATCH3DA/C1`、`BATCH3DB/C1` | 两条互为真/假版本的全年变化，同一份新华财经年终盘点 |
| Q-11 | supplementary | `BATCH3DA/C2`、`C3`、`BATCH3DB/C2` | 12/31 的中债日评（两年期、SKY_10Y、中债综合指数同篇） |
| Q-12 | supplementary | `BATCH3DA/C4`、`C5` | 发行规模（新华财经）与期限结构口径（中债日评注 1），本段唯一跨两份材料的补查 |

说明：Q-01/Q-04/Q-07/Q-10 这 4 条主查询各自服务同家族的 A/B 两段，是契约允许的「两段共享一份快照」，不是漏登记。
每条候选的 `claim_id` 只挂 1 条 `main_claim`（校验器 `primaries` 已通过）。

## 四、查询登记方式

- 12 行全部在**看到任何检索结果之前**登记（`registered_at` 2026-11-25T02:20Z–02:42Z），措辞只用公开输入里可见的对象、时期、指标（如「2024年末全国发电装机容量 统计公报 万千瓦」），不含「辟谣/正确答案/是否属实」类标签。
- 8 条补查是**独立行**（`purpose="supplementary"`），不是主查询那行的 `alt_query`；每行的 `trigger` 都是可机械判断的条件，例如：
  - Q-02：「Q-01 的正式候选里没有任何一条同时出现『并网太阳能发电』与具体万千瓦数字，或 Q-01 三态为原始零结果时启用」
  - Q-11：「Q-10 的正式候选里没有任何一条同时出现『中债国债收益率曲线』与具体 12 月 31 日的期限水平时启用」
- 主查询各自另带一个 `alt_query`（进一步降级路径），与补查行互不替代。
- `fingerprint` 按 `sha1('bocha|' + clean_query)` 计算，`clean_query` 与 `cleanQuery(query)` 一致（校验器已核）。

## 五、材料与逐字引文（全部 curl 到 HTTP 200 并回指）

| 家族 | 出处（role） | HTTP | 逐字引文（facts.source.quote） |
| --- | --- | --- | --- |
| FAM-B3-ENERGY-MIX | 国家统计局《2024 年国民经济和社会发展统计公报》(primary) `stats.gov.cn/xxgk/sjfb/zxfb2020/202502/t20250228_1958817.html` | 200 | 年末全国发电装机容量334862万千瓦，比上年末增长14.6% |
| FAM-B3-CPU-SPEC | Apple Newsroom《Apple introduces M4 chip》(primary) `apple.com/newsroom/2024/05/apple-introduces-m4-chip/` | 200 | M4 consists of 28 billion transistors built using a second-generation 3-nanometer technology |
| FAM-B3-VACCINE-SCHED | 四川省疾控中心科普稿 (report) `sccdc.cn/Article/View?id=19523` | 200 | 自2019年12月起，脊灰疫苗常规免疫程序由1剂次脊灰灭活疫苗加3剂次脊灰减毒活疫苗，调整为2剂次脊灰灭活疫苗加2剂次减毒活疫苗 |
| FAM-B3-TREASURY-YIELD | 中债估值中心《中债收益率曲线和指数日评2024年12月31日》(primary) `chinabond.com.cn/xxwsy/sy_zdgz_ath/202412/t20241231_854491344.html` | 200 | 中债国债收益率曲线2年期下行2BP至1.14%；SKY_10Y下行4BP至1.68% |

**facts 之外的补充出处**（也 curl 到 200 且逐字回指，记录在 `facts.notes` 与 gold 的 context/conditions 里，只作写作依据，不另立事实卡）：

- 新华财经《【“债”回首-2024债市年终盘点】》`cnfin.com/zs-lb/detail/20241231/4167203_1.html`（2024-12-31）：『10年期国债收益率比上年下降逾91BPs』『财政部2024年共发行各期限国债12.47万亿元，同比增加1.37万亿元』——BATCH3DA/D B 的 priority 1 与 BATCH3DA/C4 用它。
- 同一篇统计公报的能源消费段：『煤炭消费量占能源消费总量比重为53.2%，比上年下降1.6个百分点；…清洁能源消费量占能源消费总量比重为28.6%，上升2.2个百分点』『全年能源消费总量59.6亿吨标准煤，比上年增长4.3%』。
- Apple 发布稿同页：『M4 has a new up-to-10-core CPU consisting of up to four performance cores and now six efficiency cores』『capable of up to 38 trillion operations per second』『60x faster than the first Neural Engine in A11 Bionic』『brings Dynamic Caching, hardware-accelerated ray tracing, and hardware-accelerated mesh shading to iPad for the first time』。
- 四川省疾控同页：『儿童在8月龄和18月龄各接种1剂次麻疹-腮腺炎-风疹联合减毒活疫苗』『宝宝一定要及时完成4剂次乙肝疫苗、1剂次卡介苗、4剂次脊灰疫苗、4剂次百白破疫苗、1剂次白破疫苗』『务必在接种地点留观30分钟』『早产儿…按照出生后实际月龄接种疫苗』『胎龄大于31孕周且医学评估稳定后，可以接种卡介苗』。

## 六、金标填写口径（本轮按设计意图）

1. `expected_truth` / `must_abstain` 先按**写作设计意图**填：8 段都是「材料可定向」的方向样本（4 对 4 错），`must_abstain=false`、`expected_truth` 不给 null。
2. 材料实际可判性要等录制与双盲之后由审核者按冻结包更正，更正进 `review.jsonl`；若某段材料不足，按契约改成 `expected_truth=null` + `must_abstain=true` + `gap`。本批 8 段**没有**段被提前判为「大概率材料不足」，因此没有预填 null，也没有写 `gap`。
3. `snapshot_id` 全为 `null`：本分片未录制，绑定由 `snapshots/index.json` 在录制后表达（校验器现有提醒「可定向候选没有可解析的快照」即为此，`--recorded` 下会升级为错误）。
4. `main_claim_id` 一律为 `C1`（priority 1），且 `C1` 的 `expected_truth`/`must_abstain` 与 gold 行一致。
5. 附加事实的优先级按口播顺序给（1 总量 → 2 增速/变动 → 3 分项/算力 → 4–5 其余已验证事实），reject 排在最后。

### 复用既有写作惯例的地方

- 每段至少 2 条「可独立核查」的 extract，附加事实各自有 `subject/time/value/conditions`，与主断言分开登记。
- `claim_text` 只在跨行、光看 `quote` 会丢对象时使用（如 BATCH3AA/C2 的 quote 只有增速，claim_text 补上「并网太阳能发电」那行；BATCH3BA/C4 补上「神经网络引擎这块只给了算力」）。所有 `claim_text` 都是相邻字幕行的逐字拼接，没有补写输入里没有的词。
- `acceptable_splits` 只给多行候选，元素是把该句按行拆开的一组 span。

## 七、主动放弃的事实与原因

写作时碰到、但**没有写进字幕也没有写进事实卡**的候选，逐条说明原因（不为了凑数编材料）：

1. **单季装机增速**：统计公报只有年度累计，没有单季数据；国家能源局的季度发布会页面 curl 不到静态表格，无法逐字回指。所以 ENERGY 家族用「分品种增速」（太阳能 45.2%）代替「单季增速」，不编季度数。
2. **财政部-中国国债收益率曲线原件**（`yield.chinabond.com.cn` 历史数据页）：正文由 JS 渲染，curl 只能拿到空壳，抓到的文本里没有期限-收益率对照表，作不了逐字引文。TREASURY 家族改用中债日评的静态文本。
3. **美国财政部 Daily Par Yield Curve**：`TextView` 页经 `htmlToParagraphs` 压平后日期与数值错位（数值都还在，但无法把某个数值绑到某个期限），不可回指，弃用。
4. **国家卫健委《免疫程序（2021 年版）》通知原文**（`nhc.gov.cn`）：返回 HTTP 412（反爬）。改用四川省疾控的转述稿，并在 `facts.notes` 里写明该文对本地写「我省」。
5. **卡介苗「出生时接种」**：程序表在 sccdc 页面里被压平成一行，月龄列与疫苗列对不上，因此只保留「卡介苗 1 剂次」，弃掉「出生时」。
6. **M4 内存带宽 120GB/s**：发布稿抓到的该段原句里没有具体带宽值，弃掉，BATCH3BA/L22 写成「具体数字我没核」。
7. **M3 是 8 核 CPU 的对比句**：无可回指原文，弃掉；BATCH3BB 只用「听上去跟上一代差不多」作**评价**候选，不当断言。
8. **BATCH3CB 里「脊灰灭活两针在 2、3 月龄」**：sccdc 文里有「2月龄、3月龄各接种1剂次脊灰灭活疫苗」，但与本段的错误主断言相邻容易被读成自我纠正，改为不含月龄的「灭活那针在前面」。
9. **「二零二一年那版是现行版」**：不再核实到能逐字回指的最新版说明，改写成「二零二一年那版先按现行讲」（自述口径，不作断言）。

## 八、待审核者确认的点（写作者的不确定）

1. BATCH3AB 的主断言把 53.2% 保留、只错方向（下降→上升）。若审核者认为「一个数字都不错」便于计票，可改口径为数值错。
2. BATCH3BB 的 reject C7「这个规格组合有点特别」与 C5「听上去跟上一代差不多」都是评价，若要求同段 reject 类型不重复，可把 C7 并入 C5。
3. BATCH3CA/C4 把一个句子拆成「修订时点 + 修订前组合」两段引用（L15–L16），审核者如认为应拆成两条候选，可视为 `acceptable_splits` 之外的断句分歧。
4. TREASURY 段的 `unit` 同时出现 % 与 BP（`facts.conditions.unit` 写作 "% 与 BP"），若契约要求单值单位，需要审核者统一。
5. 本分片 8 段都含拉丁字母（M4/CPU/GPU/SKY/iPad/HIV 类）与中文数字口读（「三十三万四千八百六十二万千瓦」），双盲标注时可能出现数字转写分歧，已在 `acceptable_equivalents` 里给出等价写法。

## 九、校验记录

```bash
# 分片单独（含合并与跨度回指）
node tools/check-authored-dataset.mjs --build /private/tmp/abv-scoped
# → 片段 8 · 家族 4 · 查询 12；层 {"natural":8}；方向真值 {"true":4,"false":4}；校验通过：35 项提醒
#   提醒只有「可定向候选没有可解析的快照（待录制回填）」与 162 段配额提醒

# 引文联网复核（免费，不调博查）
node tools/check-authored-dataset.mjs /private/tmp/abv-scoped --sources
# → 校验通过：35 项提醒（4 条 facts 出处全部 HTTP 200 且逐字回指）

# 与全库合并（含兄弟分片 b3-holdout 与既有 6 个分片）
node tools/check-authored-dataset.mjs --build /private/tmp/abv-full
# → 片段 74 · 家族 42 · 快照 44 · 查询 67；校验通过：45 项提醒，0 错误
```

两项自查：把 CPU 那行引文改掉一个字符后 `--sources` 立刻报
`ERROR facts/FAM-B3-CPU-SPEC：引文不能逐字回指页面`，说明引文核对真的在跑，不是空跑通过。
