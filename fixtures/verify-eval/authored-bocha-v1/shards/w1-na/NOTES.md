# w1-na 写作说明（natural 层 · 12 段）

分片：`shards/w1-na` · 层 `natural` · 8 段方向样本（4 对 / 4 错）+ 4 段保护例 · 全部 `phase=main`。
写作依据：本目录 README「四条写作硬规则」+ `DIAGNOSIS-dual-tier.md`（计票看新名单 `factSourceFor` 的 host+path+title+claim 四类正则，展示档位是旧表）。

## 一、逐例清单

| case_id | 方向 | 家族 | 维度 | 行数 | 主断言原句 | 主查询 | 事实出处（HTTP 200 实测） | 出处计票档位 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3QYWT4MS | true | FAM-ECON-GDP2024 | 多指标绑定 | 47 | 所以 2024 年国内生产总值是 1349084 亿元按不变价同比增长 5.0% | Q-01 | https://www.stats.gov.cn/sj/zxfb/202501/t20250117_1958332.html | tier-1（/sj/zxfb + claim 命中「生产总值」） |
| C5RYPJHJ | false | FAM-ECON-GDP-Q3-2024 | 统计期 | 30 | 所以 2024 年全年国内生产总值同比增长 4.8% | Q-02 | https://jingji.cctv.com/2024/10/18/ARTIEqYIVqDWFLGzen5gcJ3b241018.shtml | tier-2（cctv.com suffix；标题逐字含 4.8%） |
| G4HVNACA | true | FAM-PUB-PENSION-2024 | 百分比与百分点 | 30 | 所以 2024 年退休人员基本养老金全国调整比例是 3% | Q-03 | https://www.gov.cn/zhengce/zhengceku/202406/content_6957845.htm | tier-3（/zhengce/zhengceku 不在 path 名单）→ 依赖 tier-2 媒体报道 |
| CZSQGQPQ | false | FAM-PUB-MINWAGE-SH | 约数与上下限 | 30 | 所以从 2023 年 7 月起上海月最低工资标准超过 3000 元 | Q-04 | https://m.gmw.cn/2023-06/30/content_1303423150.htm | tier-2（gmw.cn suffix；摘要首句带 2590/2690） |
| XZVTVTHE | false | FAM-TECH-IPHONE16-DISPLAY | 型号与尺寸 | 28 | 所以 iPhone 16 标准版屏幕是 6.3 英寸 | Q-05 | https://support.apple.com/en-us/121029 | tier-1（/121029 命中 \\d{5,} + claim 含 iPhone） |
| Y8WPD45U | true | FAM-TECH-APPLE-FY25Q4 | 自然年与财年 | 30 | 所以 2025 财年第四财季苹果营收 1024.7 亿美元 | Q-06 | https://www.jiemian.com/article/13573889.html | tier-2（jiemian.com suffix；标题逐字含 1024.7） |
| KYWN7UKA | false | FAM-SCI-EVEREST-2020 | 修订版 | 27 | 所以珠峰的现行高程是 8844.43 米 | Q-07 | http://www.xinhuanet.com/politics/leaders/2020-12/08/c_1126836334.htm | tier-2（xinhuanet.com suffix；标题「珠峰新身高8848.86米」） |
| QRYGDMUT | true | FAM-SCI-SI-REDEF-2019 | 逻辑量词 | 29 | 所以 2019 年改定义的是千克 安培 开尔文 摩尔一共 4 个 SI 基本单位 | Q-08 | https://www.nim.ac.cn/node/479 | tier-3（计量院页面不在名单）→ 依赖「4 个基本单位」类报道 |
| 5HVV4HRA | 保护·zero_results | FAM-ECON-INDUSTRIAL-COST-2024 | — | 29 | 2024 年规模以上工业企业每百元营业收入中的成本是 85.16 元 | Q-09 | https://www.gov.cn/lianbo/bumen/202501/content_7001385.htm | tier-3（/lianbo 栏目页，README 点名的陷阱） |
| 4SQDJ3AQ | 保护·wrong_subject | FAM-ECON-NEV-SALES-2024 | — | 29 | 所以 2024 年全球新能源汽车销量是 1287 万辆 | Q-10 | https://m.gmw.cn/toutiao/2025-01/14/content_1303947194.htm | tier-2（gmw.cn suffix；正文含 1286.6 万辆） |
| ZVT7AM4V | 保护·partial | FAM-PUB-PENSION-INCREMENT-2024 | — | 29 | 所以 2024 年养老金调整后企业退休人员月人均比上一年多了大约 100 元 | Q-11 | https://www.gov.cn/zhengce/zhengceku/202406/content_6957845.htm | tier-3（同上） |
| ZWPDQHL3 | 保护·scope_unknown | FAM-TECH-IPHONE16-BATTERY | — | 28 | 所以 iPhone 16 的电池能用 22 小时 | Q-12 | https://support.apple.com/en-us/121029 | tier-1（同上） |

- 12 条主查询全部 `purpose=main_claim`，一 claim 一条；`snapshot_id` 留空，绑定由录制阶段写 `snapshots/index.json`。
- 多候选段（≥2 个可独立核查事实）：3QYWT4MS（C1 GDP／C2 粮食产量／C3 失业率）、C5RYPJHJ（C1 全年误标／C2 前三季度 949746 亿元）、CZSQGQPQ（C1 误标／C2 2590→2690）、Y8WPD45U（C1 单季／C2 全财年）。3QYWT4MS 的三条 extract 共用 Q-01 一份快照，`claim_ids` 写三条。
- 长段：3QYWT4MS 47 行（要求 40–56），其余 27–30 行；行中位 9–10 字，相邻起点中位 1.8–1.9 秒、最大 2.6 秒，全部无句末标点、无 Markdown。

## 二、保护例的缺口说明（原句要求什么 / 材料少什么 / 为何也不能反驳）

1. **5HVV4HRA（zero_results）** 原句要「2024 年规上工业每百元营业收入中的成本 85.16 元」。这个小数只出现在统计局利润稿正文「效益指标」段，同稿标题与摘要清一色是「利润下降 3.3%」「营业收入 137.77 万亿元」。零候选时没有任何条目陈述或否定该小数，利润降幅与营业收入总额都不是同一指标，两个方向都不成立。
2. **4SQDJ3AQ（wrong_subject）** 原句要「2024 年全球新能源汽车销量」。材料只有中汽协的中国大陆口径 1286.6 万辆（产量 1288.8 万辆、出口 128.4 万辆），全球口径需另取统计机构原件。国内销量是全球销量的子集，既不能证实也不能反驳全球数；出口数只说明国内产量的一部分流向境外。
3. **ZVT7AM4V（partial）** 原句要「调后企业退休人员月人均比上一年多约 100 元」这个绝对增额。材料只有全国调整比例 3% 和「2023 年退休人员月人均基本养老金」这个基数名，没有基数的绝对值，也没有人均增额。3% 只定相对幅度，各省定额/挂钩/倾斜细则又让实际增额分布很宽，材料落不到一个金额上，也不能排除 100 元。
4. **ZWPDQHL3（scope_unknown）** 原句要「电池能用 22 小时」这一日常续航。材料只有苹果官网三个实验室标称：视频播放最长 22 小时、流媒体 18 小时、音频 80 小时，没有混合使用工况。22 小时只对应连续视频播放这一场景，日常混用必然低于它，材料里也没有混用实测，正反都不能由这三条决定。

## 三、录制后必须复核的四点（写作阶段的判断，不是结论）

1. **XZVTVTHE / Y8WPD45U / KYWN7UKA / CZSQGQPQ 的决定性数字靠媒体标题承载**：已实测 cctv（4.8%）、界面（1024.7）、新华网（8848.86）、光明网（2590/2690）标题或首句逐字带数；G4HVNACA（3%）、QRYGDMUT（4 个）只有官方页原件，媒体标题是否带数未逐条实测，录制后按 `tools/source-coverage.mjs` 逐题确认。
2. **4SQDJ3AQ 有被反驳的风险**：只要博查返回任何「2024 年全球新能源汽车销量 X 万辆」的条目，就不再是 wrong_subject，需换题或改判，不能保留原金标。
3. **5HVV4HRA 的三态要分开记**：博查原生零结果与「非空但正式过滤至零」都记 zero_results，但按计划 §四必须分别报数；若确有条目的摘要里带 85.16 元，该例应改判为可定向而非保护例。
4. **3QYWT4MS 的 C2/C3 与 C1 共用一份快照**：若 Q-01 的候选只覆盖 GDP、不覆盖粮食与失业率，这两条附加事实在回放里无法判向，只能作为抽取候选计分，不计入方向分母。

## 四、因为会落在不计票来源而主动放弃的事实

- `www.python.org/downloads/release/…`（Python 秒定义/发布日家族）——不在新名单任何规则内，试采已整族作废，本分片未再使用。
- 「1 节 = 1 海里/小时」「1 海里 = 1852 米」——只有百科与问答页（tier-3），试采已作废。
- 光速 299792458 m/s、绝对零度 −273.15 ℃——中文侧材料集中在百科/知乎/科普号，标题不带数，判为不可计票，放弃。
- 「珠峰 8844.43 米是岩面高程、8848.86 米是雪面高程」的口径细节——只有人民号、头条号一类 tier-3 页面，因此主断言只保留 8848.86 这一个决定性数字，口径差异写进 facts 的 conditions/notes。
- 2024 年单位 GDP 能耗下降 3.0%——媒体标题多为「规模以上工业单位增加值能耗」下降，分母不同，判为口径不可定，放弃。
- 北京住房公积金 2024 年度缴存基数上限 35283 元（年度为 7 月—次年 6 月，本是很好的自然年/财年素材）——官方页路径不进计票规则，媒体侧多为转载聚合，放弃，改用苹果财年（界面新闻标题带 1024.7）。
- 2024 年全国一般公共预算收入 219702 亿元——试采已用，且中国政府网 /yaowen 栏目属 tier-3，本分片不再重复。
- 居民医保住院费用基金支付比例「70% 左右」——只有公报正文，标题集中在医保目录与参保人数，放弃。
- 小米手环 9 Pro 屏幕亮度、Redmi 系列续航——官方规格页不标、媒体只在电商与短评里出现（tier-3），放弃，改用苹果官网可逐字回指的 22/18/80 小时。
- 微软 2025 财年营收 2817 亿美元、阿里巴巴 2025 财年营收 9963.47 亿元——中文标题普遍写成「突破 2800 亿美元」「近万亿元」，决定性数字进不了标题，放弃，改用界面新闻带 1024.7 的苹果财报题。
- 2024 年全球新能源汽车销量的真实值——只找到英文统计机构口径，未取到可复核原件，因此 FAM-ECON-NEV-SALES-2024 的 `truth` 留空（只核对到中国口径），gap 因此成立。

## 五、契约自检

`node tools/check-authored-dataset.mjs fixtures/verify-eval/authored-bocha-v1/shards/w1-na --sources` 结果：**校验通过**，0 项错误、18 项提醒。提醒全部是「可定向候选没有可解析的快照：待录制回填」（17 条，gold 里 `snapshot_id` 统一留空，按 README 由录制阶段写 `snapshots/index.json` 解析）与「当前 12 段（目标 162）」。12 条 facts 的 `source.quote` 全部逐字回指到线上页面（联网复核，未调博查）。
