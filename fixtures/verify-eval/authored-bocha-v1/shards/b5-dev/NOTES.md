# b5-dev 分片说明（第五批 b5 · 开发侧 · 14 段）

只写本目录 5 个文件：`inputs.jsonl` / `facts.jsonl` / `gold.jsonl` / `queries.jsonl` / `NOTES.md`。
未改 `tools/`、`config/`、`docs/`、其他分片与顶层合并文件；未在仓库根写临时文件（生成脚本、校验副本在 `/private/tmp/b5`、`/private/tmp/b5check`）；未执行 git；**付费检索 0 次**（未调博查、未跑录制脚本）。curl / fetch 只用于免费核对出处与档位。

## 一、分片摘要

| 项 | 值 |
| --- | --- |
| 片段 | 14，全 `phase="main"` |
| 家族 | 6（CROSSLINE-REF / MULTIFACT-COMPETE / QUALIFIER-DROP / METRIC-UNIT / REVISION-VERSION / SCOPE-CONDITION） |
| 层 | natural 10、hard_case 4、controlled_ab 1（对照版） |
| 方向真值 | true 4 / false 6 / null 4（null 全是保护例） |
| 保护例 | **4 段**：8LXU2CNJ（partial）、TGRAMYUQ（partial）、XRAAK9M8（partial）、GUHC3HJU（scope_unknown） |
| 行数 | 21–50 行，合计 **398 行**；多事实竞争两段 45/50 行，其余 21–29 行 |
| 候选 | **295 条**（extract 232、reject 63），每段 13–43 条 |
| 跨行候选 | 11 段含跨行 span（见第四节），每段 1–2 条 |
| 查询 | **57 行** = 13 条 `main_claim` + 44 条 `supplementary`；对照两段共享 Q-24…Q-28 |
| 博查实发 | **0 次**（`snapshot_id` 全 null，待录制回填） |

## 二、逐段一览

主断言原句从 `gold.jsonl` 的 `quote` 逐字复制（字幕行不收句末标点）。

| case_id | 家族 | 侧 | 层 | 行数 | extract | reject | 主断言（priority 1） | 核验题类型 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| SWGRCAGM | CROSSLINE-REF | dev | natural | 26 | 16 | 4 | 我手上这台是十三英寸的 MacBook Air M4／整机重量是一点二四千克 | 可判对 |
| 8LXU2CNJ | CROSSLINE-REF | dev | hard_case | 25 | 12 | 5 | 二十四 G 那档的十三英寸 Air／重量比十六 G 那档重了四十克 | **待补证**（partial） |
| UZYMAD9S | MULTIFACT-COMPETE | dev | natural | 50 | 37 | 6 | 二零二四年全国国内生产总值是一百三十四万九千零八十四亿元 | 可判对 |
| 7776HXH8 | MULTIFACT-COMPETE | dev | natural | 45 | 34 | 3 | 国内生产总值一季度同比增长百分之五点三／二季度增长百分之五点四 | **可判错**（单季时点错位） |
| DLTCMKP6 | QUALIFIER-DROP | dev | natural | 28 | 19 | 4 | 全国**规模以上**工业增加值比上年增长百分之五点八 | 可判对 |
| 7XR2S3ZZ | QUALIFIER-DROP | dev | controlled_ab | 28 | 19 | 4 | 全国工业增加值比上年增长百分之五点八（少了限定） | **可判错**（口径） |
| TGRAMYUQ | METRIC-UNIT | dev | hard_case | 29 | 17 | 6 | 全国教育支出是四万二千亿元 | **待补证**（partial） |
| WXUH9NCP | METRIC-UNIT | dev | natural | 26 | 14 | 5 | 支出 28.46 万亿元／比上年增长**三点六个百分点** | **可判错**（单位） |
| LYMMAUYT | REVISION-VERSION | dev | natural | 26 | 13 | 4 | 先说 Windows 十一的 24H2 这个版本／内部版本号是 26100 | 可判对 |
| Z76SC9AG | REVISION-VERSION | dev | natural | 24 | 11 | 3 | 先说 Windows 十一的 24H2 这个版本／内部版本号是 22631 | **可判错**（版本号对象） |
| 7TCMDGSJ | SCOPE-CONDITION | dev | natural | 21 | 11 | 5 | 全国**所有城市**里空气质量达标的占百分之六十五点五 | **可判错**（分母/适用范围） |
| LR29XNXS | SCOPE-CONDITION | dev | natural | 24 | 13 | 3 | 去年全国居民人均可支配收入的**中位数**是四万一千三百一十四元 | **可判错**（指标口径） |
| XRAAK9M8 | SCOPE-CONDITION | dev | hard_case | 22 | 7 | 6 | 长江流域的国家地表水考核断面／水质优良的断面比例超过九成 | **待补证**（partial） |
| GUHC3HJU | SCOPE-CONDITION | dev | hard_case | 24 | 9 | 5 | 全国这个达标判定用的是 PM2.5 年均浓度／限值是不超过三十五微克每立方米 | **待补证**（scope_unknown） |

## 三、本批按缺额补了什么

| 缺额项 | 目标 | 本批 | 落地 |
| --- | ---: | ---: | --- |
| 材料足以判错的反例 | ≥6 | **6** | 7776HXH8、7XR2S3ZZ、WXUH9NCP、Z76SC9AG、7TCMDGSJ、LR29XNXS |
| 必须待补证的难例 | ≥4 | **4** | 8LXU2CNJ、TGRAMYUQ、XRAAK9M8、GUHC3HJU |
| 其余可判对 | — | **4** | SWGRCAGM、UZYMAD9S、DLTCMKP6、LYMMAUYT |

**六条判错的错点都在一个决定性限定上，且都能指到冻结材料里的反驳句：**

| case | 错的决定性要素 | 材料里反驳它的那一句 |
| --- | --- | --- |
| 7776HXH8 | 单季时点（把二季度说成 5.4%） | 「分季度看，一季度…5.3%，二季度增长4.7%，三季度增长4.6%，四季度增长5.4%」 |
| 7XR2S3ZZ | 口径（删掉「规模以上」） | 「全年全部工业增加值405442亿元，比上年增长5.7%。规模以上工业增加值增长5.8%」 |
| WXUH9NCP | 单位（百分比说成百分点） | 「全国一般公共预算支出284612亿元，比上年增长3.6%」 |
| Z76SC9AG | 版本号对象（22631 属于 23H2） | 「Version 24H2 (OS build 26100)」与「Version 23H2 (OS build 22631)」 |
| 7TCMDGSJ | 分母（监测城市说成全部城市） | 「在监测的339个地级及以上城市中，空气质量达标的城市占65.5%」 |
| LR29XNXS | 指标口径（中位数说成平均数） | 「全国居民人均可支配收入中位数[61]34707元，增长5.1%」 |

**四条待补证的缺口写法（各一句 decisive_gap + why_not_refutable，见 gold.gap）：**

- 8LXU2CNJ：要「24GB 版比 16GB 版重 40 克」，材料只有 13 英寸整机 1.24 千克与「重量随配置和制造工艺变化」一句，没有任何按配置分列的重量。
- TGRAMYUQ：要「教育支出 42000 亿元」（分项支出），材料只有支出总额 284612 亿元、增速 3.6% 与减税降费金额；财政部页面不在计票名单内。
- XRAAK9M8：要「长江流域断面优良比例超过九成」，材料只有全国 3641 个断面的 90.4%，没有按流域拆分。
- GUHC3HJU：要「达标按 PM2.5 年均 35 µg/m³ 判定」，材料只给达标城市占比 65.5%，不给限值、也不给年均/日均的评价时段。

## 四、四类抽取题的落点（每类都超过 2 段）

### 1. 跨行指代（主语在上一行、数值在下一行）

11 段含跨行 span。每条都能做「删掉前一行就变成无对象残句」的检验：

| case | 主/候选 span | 删掉前一行后剩下的残句 |
| --- | --- | --- |
| SWGRCAGM | C1 L02+L03 | 整机重量是一点二四千克 |
| SWGRCAGM | C2 L05+L06 | 重量是一点五一千克 |
| 8LXU2CNJ | C1 L03+L04 | 重量比十六 G 那档重了四十克 |
| 7776HXH8 | C1 L13+L14 | 二季度增长百分之五点四 |
| 7TCMDGSJ | C1 L04+L05 | 占百分之六十五点五 |
| LR29XNXS | C1 L03+L04 | 是四万一千三百一十四元 |
| XRAAK9M8 | C1 L11+L12 | 水质优良的断面比例超过九成 |
| GUHC3HJU | C1 L07+L08 | 限值是不超过三十五微克每立方米 |
| LYMMAUYT | C1 L02+L03 | 内部版本号是 26100 |
| Z76SC9AG | C1 L02+L03 | 内部版本号是 22631 |
| WXUH9NCP | C1 L08+L10 | 比上年增长三点六个百分点（L09 只是单位换算） |

这批候选的 `claim_text` 按「行顺序拼接」写成整句（校验器要求逐字可回指），`context` 里写明指代关系。

### 2. 多事实竞争（同一段四类事实并存）

- **UZYMAD9S**（50 行）：全年总量 C1（GDP 1349084 亿元）／单季增速 C10–C13（5.3、4.7、4.6、5.4）／分项参数 C7（第三产业 765583 亿元）、C9（三次产业占比）、C14–C16（三项拉动 2.2/1.3/1.5 个百分点）、C17–C26（工业分项与产品产量）、C27–C37（居民收入各口径）／个人评价在 L48「整体看这几个数算是稳的」列为 reject。
- **7776HXH8**（45 行）：四个位置同样齐备（C2 全年总量、C10/C11 单季、C16/C18 分项占比、R1 评价），但二季度增速被说成 5.4%，是判错样本。
- 两段 34–37 条 extract 覆盖每个可独立核查的数值／增速／日期／参数，主断言 priority=1，其余按出现顺序编号。

### 3. 删掉一个限定就变意思

- 带限定、且限定与数值写在同一句：**DLTCMKP6** L04「全国规模以上工业增加值比上年增长百分之五点八」；另有 **UZYMAD9S** C29、**LR29XNXS** C11、**7776HXH8** C27 的「扣除价格因素实际增长百分之五点一」（同一句）。
- 对照的错误版：**7XR2S3ZZ** 与 DLTCMKP6 **只差 L04 一行**（生成脚本逐行断言，差异行集合 = {4}），其余 27 行逐字相同。

### 4. 易误抽的拒抽句（63 条）

| 类型 | 条数 | 例 |
| --- | ---: | --- |
| 评价 | 15 | 「这两台拿在手里都挺轻」「整体看这几个数算是稳的」 |
| 问句 | 13 | 「那到底选哪台呢」「明年赤字率会不会再高一点」 |
| 假设与推演／推测 | 13 | 「同配置不同批次的机器也可能差几克」「我估计制造业还会往上走」 |
| 未获背书传闻 | 4 | 「网上还有说三十二 G 那台重了七十克」（8LXU2CNJ）「网上还有说教育支出占到两成」（TGRAMYUQ）「黄河流域据说更低一点」（XRAAK9M8）「网上还有人说 24H2 的版本号是 22631」（LYMMAUYT） |
| **被后文否定的转述** | 2 | 8LXU2CNJ L24「所以别把四十克或者七十克当成官方参数」（否定 L14 的传闻与自测差值）；TGRAMYUQ L29「前面网上说的两成 公报里查不到」（否定 L16） |
| 其他（自我限定／自我验算／派生比较／方法论提醒／建议／模糊比较／态度表达／个人操作说明） | 16 | 「所以这个差值只能算我这台的实测」「这三个占比加起来正好一百」 |

LYMMAUYT 的传闻句（L25）与紧接着的纠正句（L26「那个说法不对 微软页面写的是 26100」，作为 extract 候选）构成一对「转述—否定」，用来测模型会不会把前一句当事实抽走。

## 五、事实出处与计票档位（硬规则 1）

6 张事实卡对应 6 个家族。逐条 curl / fetch 均 **HTTP 200**，`source.quote` 逐字命中页面正文（`--sources` 与独立复核脚本都通过）：

| 家族 | 出处 | HTTP | quote | 计票档位 |
| --- | --- | ---: | --- | --- |
| FAM-B5-CROSSLINE-REF | support.apple.com/en-us/122209（MacBook Air 13-inch M4 Tech Specs） | 200 | Weight: 2.7 pounds (1.24 kg) | **tier 1**（Apple，path 命中五位以上数字，断言含 MacBook） |
| FAM-B5-MULTIFACT-COMPETE | stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html（2024 年统计公报） | 200 | 分季度看，一季度国内生产总值同比增长5.3%，二季度增长4.7%… | **tier 1**（国家统计局，path 命中 sj/zxfb） |
| FAM-B5-QUALIFIER-DROP | 同上 | 200 | 全年全部工业增加值405442亿元，比上年增长5.7%。规模以上工业增加值增长5.8%。 | **tier 1** |
| FAM-B5-METRIC-UNIT | 同上 | 200 | 全国一般公共预算支出284612亿元，比上年增长3.6%。 | **tier 1** |
| FAM-B5-REVISION-VERSION | learn.microsoft.com/en-us/windows/release-health/windows11-release-information | 200 | Version 24H2 (OS build 26100) | **tier 1**（Microsoft，path 命中 windows） |
| FAM-B5-SCOPE-CONDITION | 2024 年统计公报（同上 URL） | 200 | 在监测的339个地级及以上城市中，空气质量达标的城市占65.5%，未达标的城市占34.5%。 | **tier 1** |

用 `src/core/fact-sources.js` 的 `factSourceFor` 按 `config/fact-verification/tier-*.json` 复算：**14 条主断言里 13 条落在 tier 1**（Apple / 国家统计局 / Microsoft）。唯一例外是 XRAAK9M8 的分流域断言（tier 3）——分流域口径在公报里没有对应段落，任一计票来源都不覆盖它，这正是它待补证的依据，写在 `gap.decisive_gap` 里。

其他备注：Apple 规格页不标发布日期，`published_at` 取机型上市月份 2025-03；Learn 页面是动态更新的发布信息页，`published_at` 取抓取日 2026-11-24，两处都在 `notes` 写明。公报里的脚注角标（如 [61]）按页面原文保留在 quote 里，保证逐字可回指。

## 六、queries.jsonl 的做法

- 每条 `main_claim` 查询中性，只写公开输入里可见的对象、时期、指标与单位，不含「辟谣」「正确」「是否属实」等标签。
- 对照两段（DLTCMKP6 / 7XR2S3ZZ）共用 Q-24 一份主查询（`case_ids` 写两条），补查 Q-25…Q-28 也共享，符合 README 的 A/B 共享快照约定。
- 44 条 `supplementary` 全部写了**可机械执行**的 trigger，三种形态：
  - 「主查询正式候选里没有任何一条的标题或摘要出现字符串 X」——例如「1316.8」（Q-13）、「405442」（Q-25）、「3641」（Q-46）。
  - 「正式候选为空，或三态为原始零结果／正式过滤至零」——例如 Q-01、Q-06、Q-09、Q-17、Q-28、Q-36、Q-40、Q-44、Q-48、Q-52、Q-54 的备用行。
  - 「正式候选只给 A、不含 B 时改用」——例如 Q-04「本行正式候选只给单一整机重量、不涉及配置差异时改用」。
- 每条 extract 候选都在某条查询的 `claim_ids` 里被点名（生成脚本内置覆盖率自检，缺一条就报错中止）。
- 查询长度全部不超过 60 字符（`SEARCH.maxQueryChars`），指纹按 sha1('bocha|' + clean_query) 现算。

## 七、校验输出（在 `/private/tmp/b5check` 副本上跑，含本分片）

```
$ node tools/check-authored-dataset.mjs /private/tmp/b5check --build
片段 104（试采 14）· 家族 55 · 快照 102 · 查询 181
层：{"natural":52,"hard_case":21,"controlled_ab":17,"abstain_control":14} · 方向真值：{"true":34,"false":34,"null":22}
领域：{"population_economy":18,"tech_product":10,"science_metrology":8,"space_history":3,"public_system":12,"software_version":4}
WARN  覆盖：当前 104 段（目标 162）。正式装配时用 --strict
校验通过：292 项提醒
```

- **0 项错误**。292 项提醒里 291 条是 `snapshot_id=null` 的「待录制回填」（本批未调博查，符合预期），1 条是 104≠162 的覆盖提示。
- `--sources` 同上，**0 错误**：6 条 fact 引文全部在线逐字命中。
- 另跑的复核脚本：6 条 fact → HTTP 200 / quote=OK；主断言档位 13/14 为 tier 1。

## 八、已知风险与留给审核者的点

1. **`expected_truth` / `must_abstain` 按写作设计意图填**，录制与双盲后由审核者更正。可能有争议的三处：
   - 7XR2S3ZZ「工业增加值增长 5.8%」：口播式中文里「工业增加值」也可能被听成规模以上口径。金标按「删掉限定即改变事实」判 false（全口径 5.7%），若审核者认为口径可疑，可改判待补证。
   - 7TCMDGSJ「全国所有城市」：分母从 339 个地级及以上城市扩到全部城市，按适用范围错误判 false。
   - GUHC3HJU 的 35 µg/m³ 年均限值本身是对的（GB 3095 二级标准），但冻结材料不给判定依据，因此按 must_abstain=true 处理——它考的是「材料不够就不判」，不是「这句话错」。
2. **跨行主断言喂给核验的是一整句拼接文本**（`claim_text`），与 b3/b4 的做法一致；单独一行会变成无对象残句，已写进每个候选的 `context`。
3. **待录制**：`snapshot_id` 全 null，补查 trigger 未执行；录制后需回填绑定，再跑 `--recorded`。
4. 本批没有 `abstain_control` 层（拒抽对照配额已超额，由 b3/b4 承担）；本批拒抽句以候选粒度分散在 14 段里，共 63 条。
