# b6-dev 分片说明（第六批 b6 · 开发侧 · 14 段）

只写本目录 5 个文件：`inputs.jsonl` / `facts.jsonl` / `gold.jsonl` / `queries.jsonl` / `NOTES.md`。
未改 `tools/`、`config/`、`docs/`、其他分片与顶层合并文件；未在仓库根写临时文件（生成脚本与校验副本在 `/private/tmp/b6`、`/private/tmp/b6check`）；未执行 git；**付费检索 0 次**（未调博查、未跑录制脚本）。curl / fetch 只用于免费核对出处、原文逐字回指与计票档位。

## 一、分片摘要

| 项 | 值 |
| --- | --- |
| 片段 | 14，全 `phase="main"` |
| 家族 | 7（DIRECTION / DENOMINATOR / UNIT-SCALE / TIME-PERIOD / SCOPE-CONDITION2 / VERSION-OBJECT / CAUSAL-QUANT） |
| 层 | natural 11、hard_case 3（3 段全是保护例） |
| 方向真值 | true 3 / false 8 / null 3 |
| 行数 | 24–50 行，合计 **447 行**；40–80 行的有 4 段（MSX9HXG7 50、6MKGPMJL 43、2AY9US8G 42、C93NZJSX 40），其余 24–30 行 |
| 候选 | **368 条**（extract 238、reject 130） |
| 跨行主断言 | 5 段（UMDU9STZ/MSX9HXG7 的自然增长率、6MKGPMJL 的比值、2AY9US8G 与 ACNHC8UX 的电池、CUPSSJZM 的范围句），`claim_text` 按行顺序拼接 |
| 查询 | **88 行** = 14 条 `main_claim` + 74 条 `supplementary`；每条只绑一个 case_id |
| 博查实发 | **0 次**（`snapshot_id` 全 null，待录制回填） |

## 二、逐段一览

主断言原句从 `gold.jsonl` 逐字复制（字幕行不收句末标点）。

| case_id | 家族 | 侧 | 层 | 行数 | extract | reject | 主断言（priority 1） | 核验题类型 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| UMDU9STZ | DIRECTION | dev | natural | 25 | 16 | 3 | 年末全国人口 140828 万人／比上年末**增加**了 139 万人 | **可判错**（方向） |
| MSX9HXG7 | DIRECTION | dev | natural | 50 | 35 | 6 | 死亡人口 1093 万人／死亡率 7.76‰／自然增长率**负** 0.99‰ | 可判对 |
| 6MKGPMJL | DENOMINATOR | dev | natural | 43 | 20 | 4 | 36130 亿元研发经费／相当于**全国一般公共预算支出**的 2.68% | **可判错**（分母） |
| C93NZJSX | DENOMINATOR | dev | natural | 40 | 21 | 12 | 全国研发经费支出／**比 2020 年**增长 8.3% | **可判错**（基期） |
| 2AY9US8G | UNIT-SCALE | dev | natural | 42 | 22 | 14 | 这台 MacBook Air 的电池／容量 **538 瓦时** | **可判错**（量级） |
| ACNHC8UX | UNIT-SCALE | dev | natural | 26 | 19 | 5 | 这台 MacBook Air 的电池／容量 **53.8 瓦时** | 可判对 |
| HDUPY67Y | TIME-PERIOD | dev | natural | 28 | 17 | 5 | 去年全国新能源车的**产量**就是 3140 万辆 | **可判错**（时点：存量→流量） |
| MX9ZAZD7 | TIME-PERIOD | dev | hard_case | 24 | 18 | 2 | 去年**四季度**全国社零同比增长 3.8% | **待补证**（partial：缺单季） |
| SKGUSQ7T | SCOPE-CONDITION2 | dev | natural | 30 | 13 | 8 | 这台 iPhone 十六 在**零下二十度到四十五度**都能正常用 | **可判错**（工况） |
| M3NCXPTR | SCOPE-CONDITION2 | dev | hard_case | 26 | 11 | 13 | 零下十度拍视频／续航大概**掉两成** | **待补证**（scope_unknown：缺工况） |
| 9Y9YMTWR | VERSION-OBJECT | dev | natural | 30 | 9 | 18 | **Python 3.12** 就已经能把 GIL 关掉跑自由线程 | **可判错**（对象/版本） |
| ANHAJGLU | VERSION-OBJECT | dev | natural | 27 | 15 | 11 | CPython 现在可以关掉 GIL／但这是**实验性支持、默认不启用** | 可判对 |
| CUPSSJZM | CAUSAL-QUANT | dev | natural | 28 | 10 | 13 | 公报里的全国人口 140828 万人／这个数**把港澳台都算进去了** | **可判错**（量词） |
| D9ZX8S76 | CAUSAL-QUANT | dev | hard_case | 28 | 12 | 16 | 全国税收少收 3.4%／**主要是研发费用加计扣除这类减税政策造成的** | **待补证**（partial：缺因果分解） |

## 三、八段判错的错点与「反驳它的材料原句」

每段只错一个决定性限定，其余数值保持正确；错版之后没有任何一句把正确值说出来（逐段查过，没有自我纠正）。

| case | 错的决定性限定 | 冻结材料里反驳它的那一句（逐字） |
| --- | --- | --- |
| UMDU9STZ | **方向**：把「减少 139 万人」说成「增加 139 万人」 | 「年末全国人口[5]140828万人，比上年末减少139万人，其中城镇常住人口94350万人。」 |
| 6MKGPMJL | **分母**：2.68% 的分母换成一般公共预算支出 | 「全年研究与试验发展（R&D）经费支出36130亿元，比上年增长8.3%，与国内生产总值之比为2.68%」 |
| C93NZJSX | **基期**：把「比上年增长 8.3%」说成「比 2020 年增长 8.3%」 | 同一句：「…比上年增长8.3%，与国内生产总值之比为2.68%」 |
| 2AY9US8G | **量级**：53.8 瓦时说成 538 瓦时（10 倍） | 「Built-in 53.8‑watt‑hour lithium‑polymer battery」（页面连字符为 U+2011） |
| HDUPY67Y | **时点**：把年末保有量 3140 万辆说成全年产量 | 「新能源汽车产量1316.8万辆，比上年增长38.7%」；另一句「新能源汽车保有量3140万辆，增加1099万辆。」 |
| SKGUSQ7T | **工况**：把非工作温度 −20～45℃ 说成可正常使用区间 | 「Operating ambient temperature: 32° to 95° F (0° to 35° C)」与紧邻的「Nonoperating temperature: &minus;4° to 113° F (&minus;20° to 45° C)」 |
| 9Y9YMTWR | **对象**：把 3.13 引入的自由线程绑到 3.12 | 页标题「What's New In Python 3.13」＋「The biggest changes include a new interactive interpreter, experimental support for running in a free-threaded mode (PEP 703)」 |
| CUPSSJZM | **量词**：把「均未包括港澳台」说成「都算进去了」 | 「各项统计数据均未包括香港特别行政区、澳门特别行政区和台湾省。」 |

## 四、三段待补证（保护例）的缺口

- **MX9ZAZD7**（partial）：要 2024 年四季度社零单季同比 3.8%，材料只有全年 483345 亿元、增长 3.5% 与各分项全年增速，没有单季数据；全年与单季不可比，也不能由全年反推。
- **M3NCXPTR**（scope_unknown）：要零下十度工况下的续航衰减幅度（掉两成），材料只有常温标称 22/18/80 小时与工作温度 0–35℃，没有低温续航数据。
- **D9ZX8S76**（partial）：要税收少收 3.4% 的成因归因，材料只有税收 174972 亿元（-3.4%）、收入 219702 亿元（+1.3%）与减税降费及退税 26293 亿元的总量，没有任何分项减收或官方归因表述。

## 五、事实出处与计票档位（硬规则 1）

7 张事实卡对 7 个家族。逐条 curl / 抓取均 **HTTP 200**，`source.quote` 逐字命中页面正文（`--sources` 通过）：

| 家族 | 出处 | 计票档位（`factSourceFor` 新名单复算） |
| --- | --- | --- |
| FAM-B6-DIRECTION | stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html（2024 年统计公报） | **tier 1**（统计局，path 命中 sj/zxfb） |
| FAM-B6-DENOMINATOR | 同上（R&D 经费一句） | **tier 1** |
| FAM-B6-UNIT-SCALE | support.apple.com/en-us/122209（MacBook Air 13-inch M4 Tech Specs） | **tier 1**（Apple，path 命中 6 位数字） |
| FAM-B6-TIME-PERIOD | 同上公报（新能源汽车产量一句） | **tier 1** |
| FAM-B6-SCOPE-CONDITION2 | support.apple.com/en-us/121029（iPhone 16 Tech Specs） | **tier 1** |
| FAM-B6-VERSION-OBJECT | docs.python.org/3/whatsnew/3.13.html | **tier 1**（Python 官方文档，path 命中 whatnew） |
| FAM-B6-CAUSAL-QUANT | 同上公报（注释 [1]） | **tier 1** |

**14 条主断言全部落在 tier 1**（把 `claim_text` 与事实卡的 url/title/quote 一起喂 `factSourceFor` 复算，14/14 = 1）。
这一步不是自动成立的：口播里的数值一开始只写中文数字、不含「全国/人口/生产总值/Python/MacBook 之类的关键词，14 段里有 7 段主断言算出来是 tier 3。已按 b5 的做法在正文里补上对象词（「全国」「MacBook Air」「iPhone」），复算后 0 段低于 tier 2。

三条写作时依赖的实测细节：

1. 公报原文是 **税收收入 174972 亿元**（不是 174497），单句里的分母是「与国内生产总值之比」；两张事实卡的 quote 都已按抓取文本逐字核对。
2. Apple 规格页的连字符是 **U+2011**（`53.8‑watt‑hour`），iPhone 页的负号是 **&minus; 实体**，引文按页面文本原样保留。
3. 统计公报的分季度、分城乡表体不进 `htmlToParagraphs` 的正文流，所以凡是要当引文的数（人口、出生死亡、城镇化率、就业、研发、财政、汽车、运输、快递）都只取**正文流里逐字存在**的句子；表格里的年龄组数字没有进事实卡。

## 六、queries.jsonl 的做法

- 每条 `main_claim` 查询中性，只写公开输入里可见的对象、时期、指标与单位（例：`2024年全国人口140828万人 年末 比上年末变动`），不含「辟谣」「正确」「是否属实」等标签；方向题的主查询刻意不写升或降。
- 74 条 `supplementary` 全部写了**可机械执行**的 trigger，两种形态：「主查询正式候选里没有任何一条的标题或摘要出现字符串 X」（如「26293」「173898」「PEP 594」），或「没有任何一条同时出现 A 与 B」。
- 每条只绑一个 `case_id`；88 条指纹互不相同，且与库里已有的 203 条登记都不撞（生成脚本内置比对，撞了就中止）。
- 每条 extract 候选都在某条查询的 `claim_ids` 里被点名（生成脚本内置覆盖率自检，缺一条就报错）。

## 七、校验输出（在 `/private/tmp/b6check` 副本上跑）

```
$ node tools/check-authored-dataset.mjs /private/tmp/b6check --build
片段 130（试采 14）· 家族 68 · 快照 152 · 查询 291
层：{"natural":75,"hard_case":24,"controlled_ab":17,"abstain_control":14} · 方向真值：{"true":46,"false":42,"null":28} · 拒抽 14
缺口：{"scope_unknown":16,"partial":8,"wrong_subject":3,"reference_only":1}
领域：{"population_economy":22,"tech_product":11,"science_metrology":9,"space_history":5,"public_system":16,"software_version":5}
校验通过：473 项提醒
```

- **0 项错误**。473 项提醒里 472 条是 `snapshot_id=null` 的「待录制回填」（本批未调博查，符合预期），1 条是 130≠162 的覆盖提示。
- `--sources` 同上 **0 错误**：7 条 fact 引文全部在线逐字命中（含扩展成两句的人口引文与 pypi 文档引文）。
- 本分片自身的计数：14 段 · 447 行 · 368 候选（238 extract / 130 reject）· 88 查询（14 主 + 74 补查）。

## 八、按缺额补了什么

| 缺额项 | 本批 | 落地 |
| --- | ---: | --- |
| 材料足以判错的反例（缺口最大） | **8** | UMDU9STZ、6MKGPMJL、C93NZJSX、2AY9US8G、HDUPY67Y、SKGUSQ7T、9Y9YMTWR、CUPSSJZM |
| 其余可判对 | **3** | MSX9HXG7、ACNHC8UX、ANHAJGLU |
| 必须待补证的难例 | **3** | MX9ZAZD7（partial）、M3NCXPTR（scope_unknown）、D9ZX8S76（partial） |

参数表里写的是「方向 2、分母 1、基期 1、量级 1、时点 1、工况 1、对象 1」，第七项与本表的 **量词** 对不上（CUPSSJZM 是量词题）。按逐段意图执行：8 段的错点互不相同——方向、分母、基期、量级、时点、工况、对象、量词，没有两段错在同一个限定上。

## 九、已知风险与留给审核者的点

1. **`expected_truth` 按候选逐条填**（正例 true、错例主断言 false、保护例主断言 null），没有沿用 b5 里「整段都填 case 级真值」的写法。若审核者坚持段级口径，这里是唯一需要统一的地方。
2. **C93NZJSX 与 6MKGPMJL 共用同一句公报引文**（同一家族只能有一张事实卡）。分母题的反驳要素是「与国内生产总值之比为 2.68%」，基期题的反驳要素是「比上年增长 8.3%」，两者都在这一句里，因此两段各自都能指到能计票来源的原文。
3. **HDUPY67Y 的「存量→流量」**：段里先说年末保有量 3140 万辆（正确），再用它当全年产量（错误）。这是错误发生的现场，不是自我纠正；错句之后再没有出现 1316.8 万辆或 38.7%。
4. **SKGUSQ7T 只给错的温度区间**：段里刻意没写「工作温度 0–35℃」这个正确值，否则就成了自我纠正；正确值只存在于冻结材料里。
5. **MX9ZAZD7 / M3NCXPTR / D9ZX8S76 的家族事实卡只作背景**：它们的 gap 写在 `gold.gap`，事实卡记录的是同家族的可核对口径（统计期、温度工况、统计范围），不承担「支持/反驳该断言」的职责。
6. **待录制**：`snapshot_id` 全 null，补查 trigger 未执行；录制后需回填绑定并跑 `--recorded`。
