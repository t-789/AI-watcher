# b7-dev 分片说明（第七批 b7 · 开发侧 · 14 段）

只写本目录 5 个文件：`inputs.jsonl` / `facts.jsonl` / `gold.jsonl` / `queries.jsonl` / `NOTES.md`。
未改 `tools/`、`config/`、`docs/`、其他分片与顶层合并文件；未在仓库根写临时文件（校验副本在 `/tmp/abv-check`，不落仓库）；未执行 git 写操作；**付费检索 0 次**（未调博查、未跑录制脚本）。curl / fetch 只用于免费核对出处与逐字回指。

## 一、分片摘要

| 项 | 值 |
| --- | --- |
| 片段 | 14，全 `phase="main"` |
| 家族 | 14（一题一卡：DIRECTION / DENOMINATOR / BASEPERIOD / TIMEPOINT / SCALE / UNIT / CONDITION / OBJECT / VERSION / OPERATION / TRUE-SPEC / TRUE-POP / PROTECT-PARTIAL / PROTECT-SCOPE） |
| 层 | natural 12、hard_case 2（两段都是保护例） |
| 方向真值 | true 2 / false 10 / null 2 |
| 行数 | 22–48 行，合计 **405 行**；40–80 行的 3 段（9UMQJWTM 48、SZST7RS9 45、A6J7ZTMU 44），其余 22–30 行 |
| 候选 | **219 条**（extract 142、reject 77） |
| 跨行主断言 | 7 段（9UMQJWTM / NYST8ZRA / PXZSDX6X / Y8GDL7HN / A6J7ZTMU / SZST7RS9 / XQ8WLRMG），`claim_text` 按行顺序拼接，逐字等于字幕 |
| 查询 | **15 行** = 14 条 `main_claim` + **1 条** `supplementary`（XQ8WLRMG 的分项，trigger 可机械执行）；每条只绑一个 case_id |
| 博查实发 | **0 次**（`snapshot_id` 全 null，待录制回填） |

## 二、逐段一览

主断言从 `gold.jsonl` 逐字复制（字幕行不收句末标点）。

| case_id | 家族 | 侧 | 层 | 行数 | extract | reject | 主断言（priority 1） | 核验题类型 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| 9UMQJWTM | FALSE-DIRECTION | dev | natural | 48 | 12 | 6 | 中国货物贸易的进口是十八万三千九百二十三亿元／比上年**下降**了百分之二点三 | **可判错**（方向） |
| GCJPSLR9 | FALSE-DENOMINATOR | dev | natural | 26 | 11 | 6 | 全国的研发经费投入强度／也就是研发经费占**一般公共预算支出**的比重／是百分之二点六八 | **可判错**（分母） |
| NYST8ZRA | FALSE-BASEPERIOD | dev | natural | 24 | 9 | 5 | 国内生产总值 1349084 亿元／**比二零一九年**增长百分之五点零 | **可判错**（基期） |
| 9A8GU7UC | FALSE-TIMEPOINT | dev | natural | 26 | 10 | 5 | **全年平均**的全国就业人员是七万三千四百三十九万人 | **可判错**（时点：年末→全年平均） |
| HS6J7LMD | FALSE-SCALE | dev | natural | 30 | 16 | 6 | iPhone 十六 Pro 的视频播放最长可达**二百七十**小时 | **可判错**（量级，10 倍） |
| PXZSDX6X | FALSE-UNIT | dev | natural | 24 | 8 | 5 | 换算一下的话／iPhone 十六 Pro 这个接口**就是每秒十吉字节** | **可判错**（单位：Gb/s→GB/s） |
| ZMQ87GCK | FALSE-CONDITION | dev | natural | 22 | 8 | 5 | 世卫组织建议成年人**每天**至少做 150 分钟中等强度身体活动 | **可判错**（工况：计量周期） |
| UJPUTX23 | FALSE-OBJECT | dev | natural | 22 | 5 | 5 | **世卫组织**的高血压**诊断标准**是 130/80 | **可判错**（对象：标准主体） |
| CST7WYAY | FALSE-VERSION | dev | natural | 23 | 7 | 5 | Windows 十一**二四H二**的内部版本号是**二二六三一** | **可判错**（版本分段） |
| Y8GDL7HN | FALSE-OPERATION | dev | natural | 22 | 8 | 6 | Python 三点一三按五年算／到**二零二八年十月**就结束维护了 | **可判错**（运算：少算一年） |
| A6J7ZTMU | TRUE-SPEC | dev | natural | 44 | 21 | 8 | iPhone 十六 Plus 的屏幕是六点七英寸／分辨率 2796×1290 | 可判对 |
| SZST7RS9 | TRUE-POP | dev | natural | 45 | 14 | 6 | 全国粮食产量七万零六百五十万吨／比上年增加一千一百零九万吨／增产百分之一点六 | 可判对 |
| XQ8WLRMG | PROTECT-PARTIAL | dev | hard_case | 26 | 5 | 5 | 城镇调查失业率平均值 5.1%／其中 16–24 岁不含在校生分项 16.1% | **待补证**（partial：缺分项） |
| MPULXU9N | PROTECT-SCOPE | dev | hard_case | 23 | 8 | 4 | 二零二四年**四季度**全国农村居民人均消费支出**环比**增长百分之二点八 | **待补证**（scope_unknown：缺工况/期间） |

## 三、十段判错的错点与「冻结材料里反驳它的那一句」

每段只错一个决定性限定，其余数值全对；错版之后没有任何一句把正确值说出来（逐段查过，不自我纠正）。

| case | 错的决定性限定 | 反驳它的材料原句（逐字） |
| --- | --- | --- |
| 9UMQJWTM | **方向**：进口 2.3% 增长说成下降 | 「全年货物进出口总额438468亿元，比上年增长5.0%。其中，出口254545亿元，增长7.1%；进口183923亿元，增长2.3%」 |
| GCJPSLR9 | **分母**：2.68% 的分母从 GDP 换成一般公共预算支出 | 「全年研究与试验发展（R&D）经费支出36130亿元，比上年增长8.3%，与国内生产总值之比为2.68%」 |
| NYST8ZRA | **基期**：「比上年增长 5.0%」说成「比 2019 年增长 5.0%」 | 「全年国内生产总值[2]1349084亿元，比上年增长5.0%」 |
| 9A8GU7UC | **时点**：年末存量说成全年平均数 | 「年末全国就业人员73439万人，其中城镇就业人员47345万人，占全国就业人员比重为64.5%」 |
| HS6J7LMD | **量级**：27 小时说成 270 小时 | 「视频播放: 最长可达 27 小时」（同页还有「流媒体视频播放: 最长可达 22 小时」「音频播放: 最长可达 85 小时」） |
| PXZSDX6X | **单位换算**：10Gb/s 当成 10GB/s | 「USB 3 (最高可达 10Gb/s)」（1 字节 = 8 比特，约合 1.25GB/s） |
| ZMQ87GCK | **工况**：按周累计说成每天 | 「每周至少150分钟中等强度身体活动的全球建议」 |
| UJPUTX23 | **对象**：130/80 是合并症人群目标（也是美国 ACC/AHA 界值），不是世卫组织的诊断界值 | 「高血压是指血管压力过高（140/90 mmHg或更高）」＋「如果你有以下情况，则血压目标应低于130/80：…糖尿病（高血糖）…」 |
| CST7WYAY | **版本分段**：22631 是 23H2 的构建号，24H2 是 26100 | 「Version 24H2 (OS build 26100)」＋「Version 23H2 (OS build 22631)」 |
| Y8GDL7HN | **运算**：五年从 2024-10-07 起算到 2029 年 10 月，说成 2028 年 10 月 | 「the 3.X series is maintained for five years」＋「final source-only release is made five years after 3.X.0」 |

## 四、两段判对与两段待补证

- **A6J7ZTMU**（判对）：iPhone 16 Plus 规格页 21 条分项（尺寸/重量/屏幕/亮度/芯片核数/摄像头光圈/续航/快充/防水/接口）全列，主断言取屏幕尺寸与分辨率。
- **SZST7RS9**（判对）：粮食口径 14 条分项（播种面积、分季、分品种、谷物）全列，主断言取总产＋增量＋增速。
- **XQ8WLRMG**（partial）：主断言 = 公报口径平均值 5.1% ＋「16–24 岁不含在校生」分项 16.1%。冻结材料（公报）只有总量，分项不在同一发布口径内；总量与该分项不矛盾，支持与反驳都不成立。第 4–12 条候选（口径说明、年末 5.1%）可核，标 `must_abstain=false`。
- **MPULXU9N**（scope_unknown）：主断言 = 2024 年四季度**单季环比** 2.8%。材料只有全年同比（农村居民人均消费支出 19280 元、增长 6.1%）与恩格尔系数，单季环比与全年同比不可比。

## 五、事实出处与计票档位（硬规则 1）

14 张事实卡对 14 个家族，出处逐条抓取均 **HTTP 200**，`source.quote` 逐字命中页面正文（`--sources` 通过）。下表档位用 `factSourceFor`（新名单）按「本段主断言 + 该出处」复算：

| 家族 | 出处 | 档位 |
| --- | --- | --- |
| FALSE-DIRECTION / DENOMINATOR / BASEPERIOD / TIMEPOINT / TRUE-POP / PROTECT-PARTIAL / PROTECT-SCOPE | `stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html`（2024 年统计公报） | **tier 1**（path 命中 sj/zxfb，断言含「中国/全国/生产总值/就业」关键词） |
| FALSE-SCALE / UNIT / TRUE-SPEC | `support.apple.com/zh-cn/121031`、`/121030`（iPhone 16 Pro / 16 Plus 技术规格） | **tier 1**（path 命中 6 位数字，断言含 iPhone） |
| FALSE-VERSION | `learn.microsoft.com/en-us/windows/release-health/windows11-release-information` | **tier 1**（path /windows，断言含 Windows） |
| FALSE-OPERATION | `peps.python.org/pep-0602/` | **tier 1**（path /pep-N，断言含 Python） |
| FALSE-CONDITION / OBJECT | `who.int/zh/news-room/fact-sheets/detail/{physical-activity,hypertension}` | **tier 3**（who.int 的一级规则只认 `/publications/i`、`/data/gho`；这两题的计票依赖中文媒体转载「每周至少150分钟中等强度」「140/90」） |

写作时按硬规则 1 把关键词写进了断言原句（如「中国货物贸易的进口…」「全国的研发经费投入强度…」「全国粮食产量…」「全国农村居民人均消费支出…」），否则统计局公报候选会因 claim 关键词缺失掉到 tier 3。

## 六、查询设计：主断言证据绑在主查上

b6 的 48 条触发补查里只有 1 条承载主断言证据，本批按此纠正：

- 每条主查询的 `claim_ids` 把该段**全部**可定向候选（含主断言）都列进去，主查询的 clean_query 直接嵌入决定性数值（如 `438468`、`36130`、`70650`、`27小时`、`10Gb/s`、`26100`、`19280`），使结果标题/摘要更容易命中同一数值。
- **只有 1 条补查**（Q-15），trigger 可机械执行：「Q-13 的正式候选里没有任何一条的标题或摘要出现字符串『16.1』时启用」；它只增加分项材料，主断言的绑定仍在 Q-13。
- 每条查询只绑一个 case_id；中性措辞，不含「辟谣/正确答案/是否属实」等标签。

## 七、与 FAMILY-SPLIT.json 的偏差（需审核确认）

`FAMILY-SPLIT.json` 的 b7 把两个域合在 `FAM-B7-TRUE-MIX`（A6J7ZTMU + SZST7RS9）、把两个缺口合在 `FAM-B7-PROTECT`（XQ8WLRMG + MPULXU9N）。按「一题一卡」拆成 4 个家族：

- `FAM-B7-TRUE-MIX` → `FAM-B7-TRUE-SPEC`（tech_product）+ `FAM-B7-TRUE-POP`（population_economy）
- `FAM-B7-PROTECT` → `FAM-B7-PROTECT-PARTIAL`（partial）+ `FAM-B7-PROTECT-SCOPE`（scope_unknown）

理由：一张事实卡的 `domain` 只有一个，两题不同域/不同缺口类型时合并会污染领域与缺口统计。若审核要求严格对齐 split，可在合并时按 split 名回填 `family_id`，但这会让 `domain` 与 `gap.type` 的一一对应失效。

## 八、未完成与风险（如实列出）

1. **快照全 null**：本批 0 次博查，`snapshot_id` 与 `snapshots/index.json` 绑定由录制阶段回填；`--recorded` 下当前的 219 条候选都会报「没有可解析的快照」。
2. **决定性要素覆盖率未复算**：`node tools/source-coverage.mjs` 需要真实快照，只能在录制后跑；本批按「主断言嵌决定性数值进查询」的方式提高命中率，但**未验证**。
3. **两段 WHO 题（ZMQ87GCK / UJPUTX23）的一级出处不入计票**：若录制后正式候选里没有 ≥2 条独立 tier-2 转载带「每周至少150分钟中等强度」或「140/90」，这两段会落到「待补证」，需要按计划 §五 换题或转保护例。
4. **expected_truth / must_abstain 是写作设计意图**（判错 10 → false、判对 2 → true、保护 2 → null/true），录制与双盲后由审核者按冻结材料更正。
5. **题干与事实的时间口径**：全部事实为已发生的历史口径（2024 公报、2024 机型规格、2025-02 前发布物），`checked_at` 统一写 2026-11-24。
