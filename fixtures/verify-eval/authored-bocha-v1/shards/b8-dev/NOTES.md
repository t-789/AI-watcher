# b8-dev 分片说明（收尾批 b8 · 开发侧 · 16 段）

只写本目录 5 个文件：`inputs.jsonl` / `facts.jsonl` / `gold.jsonl` / `queries.jsonl` / `NOTES.md`。
未改 `tools/`、`config/`、`docs/`、其他分片与顶层合并文件；未在仓库根写临时文件（生成脚本、抓取文本与校验副本在 `/private/tmp/b8`、`/private/tmp/b8probe`、`/private/tmp/b8check`）；未执行 git；**付费检索 0 次**（未调博查、未跑录制脚本）。curl / node fetch 只用于免费核对出处、原文逐字回指与计票档位。

## 一、分片摘要

| 项 | 值 |
| --- | --- |
| 片段 | 16，全 `phase="main"`、`layer="hard_case"`（ID 取自 `ID-ROSTER.json` 的 w2-hd1 / w2-hd2 难例名册） |
| 家族 | 11（CPI-DIRECTION / RETAIL-PERIOD / INDUSTRY-OBJECT / ENERGY-SCALE / SURVEY-AVERAGE / RND-DENOMINATOR / DISPLAY-NITS / IPHONE-ENDURANCE / RYZEN-9950X / PYTHON-314 / SHENZHOU-CREW，全部前缀 FAM-B8-） |
| 方向真值 | true 8 / false 6 / null 2 |
| 行数 | 22–46 行，合计 **457 行**；40–80 行的 3 段（AJLTZG8E 43、YLTHYYZW 42、TD77USNA 46），其余 22–30 行 |
| 候选 | **415 条**（extract 286、reject 129） |
| 查询 | **34 行** = 16 条 `main_claim` + 18 条 `supplementary`；每条只绑一个 case_id |
| 博查实发 | **0 次**（`snapshot_id` 全 null，待录制回填） |

## 二、逐段一览

主断言原句从 `gold.jsonl` 复制（字幕行不收句末标点）。

| case_id | 家族 | 侧 | 层 | 行数 | extract | reject | 主断言（priority 1） | 判读意图 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| P7ZYRMYY | CPI-DIRECTION | dev | hard_case | 23 | 14 | 4 | 十月份全国居民消费价格同比**下降**百分之零点七 | **可判错**（方向） |
| DP6NH7RH | CPI-DIRECTION | dev | hard_case | 26 | 19 | 5 | 十月份全国居民消费价格同比**上涨**百分之零点七 | 可判对 |
| G7LTMMUS | RETAIL-PERIOD | dev | hard_case | 28 | 18 | 5 | 一到十月份全国社零同比增长百分之零点四（**累计位换成单月值**） | **可判错**（时点） |
| C4NUHRFH | RETAIL-PERIOD | dev | hard_case | 30 | 20 | 3 | 一到十月份全国社零同比增长百分之一 | 可判对 |
| AJLTZG8E | INDUSTRY-OBJECT | dev | hard_case | 43 | 31 | 8 | 十月份全国**装备制造业**增加值增长百分之十七点六 | **可判错**（对象） |
| TB5Z6MWL | INDUSTRY-OBJECT | dev | hard_case | 26 | 20 | 6 | 十月份全国规上工业增加值同比增长百分之四点八 | 可判对 |
| JTXR699X | ENERGY-SCALE | dev | hard_case | 28 | 20 | 6 | 十月份全国原煤产量**三十八亿吨** | **可判错**（量级） |
| YGZ42ATW | SURVEY-AVERAGE | dev | hard_case | 26 | 13 | 9 | 一到十月份全国城镇调查失业率平均值百分之五点二 | 可判对 |
| 45ZY78BL | SURVEY-AVERAGE | dev | hard_case | 22 | 10 | 8 | 十月份全国十六到二十四岁青年失业率百分之十三点二 | **待补证**（partial） |
| TD77USNA | RND-DENOMINATOR | dev | hard_case | 46 | 36 | 6 | 高技术制造业投入强度百分之三点三八／**分母说成国内生产总值** | **可判错**（分母） |
| PNU2VMAJ | DISPLAY-NITS | dev | hard_case | 24 | 12 | 11 | iPhone 十六 的最大亮度典型值是一千尼特 | 可判对 |
| JU5H2JQ7 | IPHONE-ENDURANCE | dev | hard_case | 24 | 11 | 12 | iPhone 十六 的本地视频播放最长二十二小时 | 可判对 |
| YLTHYYZW | RYZEN-9950X | dev | hard_case | 42 | 31 | 10 | 锐龙九 9950X 的加速频率最高五点七吉赫兹 | 可判对 |
| BZ42RSLA | RYZEN-9950X | dev | hard_case | 22 | 10 | 11 | 锐龙九 **9900X** 的加速频率最高五点六吉赫兹 | **待补证**（wrong_subject） |
| U6N6GF49 | PYTHON-314 | dev | hard_case | 25 | 15 | 10 | Python 三点一四 在二〇二五年十月七日发布 | 可判对 |
| 4UU54VS7 | SHENZHOU-CREW | dev | hard_case | 22 | 6 | 15 | 神舟二十三号乘组中的**三名**航天员都将继续在轨驻留 | **可判错**（量词） |

领域口径：population_economy 6（P7ZYRMYY / DP6NH7RH / G7LTMMUS / C4NUHRFH / AJLTZG8E / JTXR699X）、public_system 3（YGZ42ATW / 45ZY78BL / TD77USNA）、tech_product 3（JU5H2JQ7 / YLTHYYZW / BZ42RSLA）、science_metrology 1（PNU2VMAJ）、software_version 1（U6N6GF49）、space_history 1（4UU54VS7）。六个领域各至少 1 段。

## 三、六段判错的错点与「反驳它的那一句」

每段只错一个决定性限定，其余数值保持正确；逐段 grep 过，错句之后没有再出现正确值（没有自我纠正），也刻意没写会算术暴露错值的相邻数（量级题不写日均产量、时点题不写累计与单月的对照总额）。

| case | 错的决定性限定 | 冻结材料里反驳它的那一句（逐字，已 curl 200 核对） |
| --- | --- | --- |
| P7ZYRMYY | **方向**：把「同比上涨 0.7%」说成「同比下降 0.7%」 | 「2026年10月份，全国居民消费价格同比上涨0.7%。」 |
| TD77USNA | **分母**：把高技术制造业 3.38% 的分母说成国内生产总值 | 「投入强度（与营业收入之比）为3.38%，比上年提高0.03个百分点。」 |
| G7LTMMUS | **时点**：把 10 月单月 0.4% 放进 1—10 月累计位 | 「1—10月份，社会消费品零售总额416464亿元，同比增长1.0%。」 |
| JTXR699X | **量级**：把原煤 3.8 亿吨说成 38 亿吨（10 倍） | 「10月份，规上工业原煤产量3.8亿吨，同比下降5.8%」 |
| AJLTZG8E | **对象**：把高技术制造业 17.6% 归给装备制造业 | 「装备制造业增加值同比增长10.6%，高技术制造业增加值增长17.6%」 |
| 4UU54VS7 | **量词**：把乘组中「1 名」航天员继续驻留说成「三名」 | 「神舟二十三号乘组中的1名航天员，将继续在轨驻留，完成一年期在轨驻留试验。」 |

## 四、两段待补证（保护例）的缺口

- **45ZY78BL**（partial）：要 2026 年 10 月 16—24 岁（不含在校生）城镇青年调查失业率 13.2%；材料只有总体平均值 5.2%、单月 5.1% 与分户籍（4.9% / 4.8%）、31 个大城市（5.1%）口径，没有任何分年龄组数值，也不能由总体反推。同段另有一条「青年口径不含在校生」的口径断言，材料同样没有（C9 也标 `must_abstain=true`）。
- **BZ42RSLA**（wrong_subject）：整段讲锐龙九 **9900X**（12 核 24 线程、5.6 GHz、120W）；冻结材料是官网 **9950X** 规格页（16 核 32 线程、5.7 GHz、170W）。同代两型号共有项（64 MB L3、95°C、AM5）标 `expected_truth=true`，9900X 独有项全部标 `must_abstain=true`：材料既不能确认也不能反驳。

## 五、事实出处与计票档位（硬规则 1）

11 张事实卡对 11 个家族，逐条 **HTTP 200**，`source.quote` 逐字命中抓取文本（`--sources` 通过）：

| 家族 | 出处 | 计票档位（`factSourceFor` 新名单复算） |
| --- | --- | --- |
| FAM-B8-CPI-DIRECTION | stats.gov.cn/sj/zxfb/202611/t20261109_1965795.html | **tier 1**（path 命中 sj/zxfb） |
| FAM-B8-RETAIL-PERIOD | stats.gov.cn/sj/zxfb/202611/t20261116_1965839.html | **tier 1** |
| FAM-B8-INDUSTRY-OBJECT | stats.gov.cn/sj/zxfb/202611/t20261116_1965844.html | **tier 1** |
| FAM-B8-ENERGY-SCALE | stats.gov.cn/sj/zxfb/202611/t20261116_1965837.html | **tier 1** |
| FAM-B8-SURVEY-AVERAGE | stats.gov.cn/sj/zxfb/202611/t20261116_1965844.html | **tier 1** |
| FAM-B8-RND-DENOMINATOR | stats.gov.cn/sj/zxfb/202610/t20261016_1965512.html | **tier 1** |
| FAM-B8-DISPLAY-NITS | support.apple.com/en-us/121029 | **tier 1**（Apple，path 命中 6 位数字） |
| FAM-B8-IPHONE-ENDURANCE | support.apple.com/en-us/121029 | **tier 1** |
| FAM-B8-RYZEN-9950X | amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html | **tier 1**（AMD，path 命中 products/processors） |
| FAM-B8-PYTHON-314 | docs.python.org/3/whatsnew/3.14.html | **tier 1**（path 命中 3/whatsnew） |
| FAM-B8-SHENZHOU-CREW | politics.gmw.cn/2026-11/24/content_39117281.htm | **tier 2**（gmw.cn 只校验 host；名单里没有航天一级原件） |

**16 条主断言：15 条落 tier 1，1 条落 tier 2，0 条低于 2。** 复算方法：把 `claim_text`/quote 与事实卡的 url/title/quote 一起喂 `factSourceFor`（脚本 `/private/tmp/b8/tier.mjs`）。这一步不是自动成立的：主断言里都写进了对象关键词（「全国」「iPhone 十六」「锐龙九」「Python」），否则统计局与厂商规则算出来是 tier 3。

## 六、queries.jsonl 的做法（本批重点）

- **34 条查询 = 16 主查 + 18 补查**，每条只绑一个 case_id；**16 段的主断言 C1 全部登记在各自的 `main_claim` 查询里**，补查只承接与主文档不同的另一份材料（工业段的「1—9 月利润」、社零段的「网上零售与汽车类」、Python 段的「PEP 784/776/768」等）。
- 主查的 `claim_ids` 覆盖同文档的 2–27 条候选（多数在 13 条以上），因此「主断言证据落在主查」不再依赖触发条件；18 条补查的 `trigger` 全部写成可机械执行的条件：「主查询正式候选里没有任何一条同时出现「X」与「Y」时启用」。
- 查询中性：只写对象、时期、指标与必要限定，没有「辟谣」「正确答案」「是否属实」等标签；判错段的主查也不写升或降的结论词。
- 34 条 fingerprint 互不相同，且与库里已登记的 291 条查询都不撞（生成器内置比对，撞了即中止）；`clean_query` 与 `cleanQuery(query)` 逐条一致。
- 每条 extract 候选都在某条查询的 `claim_ids` 里被点名（生成器内置覆盖率自检，缺一条就报错）。

## 七、校验输出（在 `/private/tmp/b8check` 副本上跑）

```
$ node tools/check-authored-dataset.mjs /private/tmp/b8check --build      # 0 错误
$ node tools/check-authored-dataset.mjs /private/tmp/b8check --sources    # 0 错误，11 条 fact 引文在线逐字命中
片段 146（试采 14）· 家族 79 · 快照 173 · 查询 325
层：{"natural":75,"hard_case":40,"controlled_ab":17,"abstain_control":14} · 方向真值：{"true":55,"false":49,"null":28} · 拒抽 14
缺口：{"scope_unknown":17,"partial":6,"wrong_subject":4,"reference_only":1}
领域：{"population_economy":26,"tech_product":13,"science_metrology":10,"space_history":6,"public_system":18,"software_version":6}
校验通过：639 项提醒
```

- **0 项错误**。639 项提醒里 638 条是 `snapshot_id=null` 的「待录制回填」（本批未调博查，符合预期），1 条是 146≠162 的覆盖提示。
- `--sources` 同上 0 错误：没有「出处抓取失败」也没有「引文不能逐字回指」。
- 本分片自身计数：16 段 · 457 行 · 415 候选（286 extract / 129 reject）· 34 查询 · 11 事实卡。

## 八、按缺额补了什么

| 缺额项 | 本批 | 落地 |
| --- | ---: | --- |
| 材料足以判错的反例 | **6** | P7ZYRMYY（方向）、TD77USNA（分母）、G7LTMMUS（时点）、JTXR699X（量级）、AJLTZG8E（对象）、4UU54VS7（量词） |
| 其余可判对 | **8** | DP6NH7RH、C4NUHRFH、TB5Z6MWL、YGZ42ATW、PNU2VMAJ、JU5H2JQ7、YLTHYYZW、U6N6GF49 |
| 必须待补证的难例 | **2** | 45ZY78BL（partial）、BZ42RSLA（wrong_subject） |

六段判错的限定互不重复；每段只错一个决定性要素，其余数值与口径保持正确。

## 九、已知风险与留给审核者的点

1. **`expected_truth` / `must_abstain` 按写作设计意图填**（可判对 true、判错主断言 false、保护例 null + true），录制与双盲后由审核者按实际冻结材料更正。
2. **`layer` 全用 `hard_case`**：16 个 ID 来自 `ID-ROSTER.json` 的 w2-hd1 / w2-hd2 难例名册，与 b6（3 段 hard_case、11 段 natural）不同。若审核者要求按「是否含竞争候选」再分 natural / hard_case，这是唯一需要统一的地方。
3. **未录制**：`snapshot_id` 全 null，`--recorded` 不可跑；补查 trigger 未执行。录制后需回填绑定并复核「决定性要素是否在候选标题或摘要里」（硬规则 2）——本批只能保证查询里带了决定性的对象与数值，不能保证博查返回的摘要含这些字符串。
4. **4UU54VS7 只有 6 条 extract**：航天题在名单里没有 tier 1 原件，只能用光明网转载的新华社快讯（tier 2），两份快讯各只有一两句可核查内容；段里刻意没有编造原文以外的参数（发射场、乘组名单、合练安排等一律写成 reject 候选）。
5. **TD77USNA 与 b6 的 DENOMINATOR 家族同属「分母题」**但不共用材料与年份（本批是 2025 年科技经费公报的「与营业收入之比」，b6 是 2024 年公报的「与国内生产总值之比」），家族 ID 不同。
6. **JU5H2JQ7 与 PNU2VMAJ 共用 iPhone 16 规格页**：两段分别取电池续航与屏幕亮度两组参数，家族不同但原件相同；两者同在开发侧，不跨侧。
7. **`claim_text` 只在必要处填写**（TD77USNA 主断言跨 L36–L37 两行），其余主断言为单行原文，便于抽取评分的逐字回指。
