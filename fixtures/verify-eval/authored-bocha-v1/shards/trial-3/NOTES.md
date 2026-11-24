# trial-3 写作说明

分片 `fixtures/verify-eval/authored-bocha-v1/shards/trial-3`：2 个自编片段（natural 层，1 真 1 错）、2 个事实家族、2 条主查询。
付费检索 0 次（未调博查、未跑录制脚本）、git 写入 0 次；出处与反驳材料只用免费直连抓取核对，HTTP 状态见 §三、§四。
所有 `snapshot_id` 留 `null`，`gold.claim_text` 全部不写（默认取 span 拼出的 quote，且 quote 都是字幕里逐字可回指的连续原文）。

写作前提：计票档位取 `src/core/sources.js` 的 `tierFor`（旧表 `config/fact-verification/legacy-sources.json`），不是 `tier-1.json`/`tier-2.json`。
即 gov.cn / edu.cn / ac.cn / who.int / un.org / arxiv.org / nature.com / science.org 一份即可定方向（tier 1）；xinhuanet.com、news.cn、people.com.cn、cctv.com、chinanews.com.cn、thepaper.cn、caixin.com、yicai.com、wikipedia.org、baike.baidu.com 两份独立才定方向（tier 2）；厂商官网仅在断言或查询出现该厂商关键词时升 tier 1；其余域名不计票。

## 一、逐段清单

| case_id | 层 | 家族 / 领域 | 行数 | 期望 | 主断言原句 |
| --- | --- | --- | ---: | --- | --- |
| S3K9WQ2M | natural | FAM-POP-INCOME2024 / population_economy | 18 | true | 所以 2024 年全国居民人均可支配收入是 41314 元扣掉物价之后实际增长 5.1% |
| V7M2XR8K | natural | FAM-PUB-BUDGET2024 / public_system | 20 | false | 所以 2024 年全国一般公共预算收入是 219702 亿元不但没差还超额完成了预算 |

两段各 3 个 `kind=reject` 候选（评价 / 问句 / 假设、转述），逐条写了 `reject_reason`，见 `gold.jsonl`。

## 二、字幕风格实测

| case_id | 行数 | 平均相邻间隔 | 间隔中位 | 间隔区间 | 行长中位 | 含数字行 | 含拉丁字母行 | 句末带标点行 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| S3K9WQ2M | 18 | 2.05 s | 1.8 s | 1.4–3.9 s | 10 | 44% | 0% | 0 |
| V7M2XR8K | 20 | 1.89 s | 1.7 s | 1.5–3.6 s | 10 | 30% | 0% | 0 |

行长全部 6–17 字，间隔全部落在 1–4 秒，每段各留两处 3 秒以上的自然停顿（S3K9WQ2M 第 6、17 个间隔，V7M2XR8K 第 16 个间隔）；没有句号、顿号、问号收尾，没有 Markdown，没有英文缩写。
数字刻意分散：S3K9WQ2M 开头（L02）先报 41314，中段（L05、L07）给名义与实际两个增速，结尾（L11–L14）再绑一次总量与实际增速；V7M2XR8K 开头（L03）报 219702，中段（L07、L10）给税收降幅与支出盘子，结尾（L11–L14）落到「超额完成」这个错口径上。

## 三、事实与出处

| 家族 | role | 出处 URL | HTTP | 该出处档位 | 逐字引文 |
| --- | --- | --- | ---: | --- | --- |
| FAM-POP-INCOME2024 | primary | https://www.stats.gov.cn/sj/zxfb/202501/t20250117_1958325.html | 200 | tier 1（gov.cn 后缀命中） | 2024年，全国居民人均可支配收入41314元，比上年名义增长5.3%，扣除价格因素，实际增长5.1%。 |
| FAM-PUB-BUDGET2024 | primary | https://www.gov.cn/yaowen/liebiao/202503/content_7013431.htm | 200 | tier 1（gov.cn） | 全国一般公共预算收入219702.12亿元，为预算的98.1%，比2023年增长1.3%。 |

两条引文都由 `check-authored-dataset.mjs --sources` 抓取原页后逐字比对通过（§六）。stats.gov.cn 属 gov.cn 后缀，`hostMatches(host,"gov.cn")` 成立，`tierOfHost` 直接给 1。

## 四、两条主查询，以及「摘要里会不会出现那个数字」的判断

| query_id | case | 主查询 | 预登记备选（行内 alt_query） |
| --- | --- | --- | --- |
| Q-01 | S3K9WQ2M | 2024 年全国居民人均可支配收入 41314 元 实际增长 5.1% | 2024 年居民收入和消费支出情况 国家统计局 全国居民人均可支配收入 |
| Q-02 | V7M2XR8K | 2024 年全国一般公共预算收入 219702 亿元 为预算的 98.1% | 2024年中央和地方预算执行情况 全国一般公共预算收入 完成预算 |

两条都是中文媒体会写的说法，不带域名、不带「辟谣」「正确」类标签，`clean_query` 与 `query` 相同（`cleanQuery` 只做空白归一），`fingerprint` = sha1("bocha|" + clean_query)。每段只登记 1 条 `purpose=main_claim`，alt_query 是同一条查询行内的预登记备选，不另占一行。

实测证据（都抓过、都是 200）：

1. **Q-01 的数字在摘要里**：新华网（news.cn，tier 2）http://www.news.cn/fortune/20250117/d72f64c5d0b345b8a5a50706111b6f5d/c.html 正文原句「全年全国居民人均可支配收入41314元，比上年名义增长5.3%，扣除价格因素实际增长5.1%。」；同一段的搜索引擎摘录就是这句，说明「41314 元 + 实际增长 5.1%」这组词能落在标题或摘要里。另有媒体标题逐字写成「国家统计局：2024年全国居民人均可支配收入41314元」，量词与数字写法与查询一致。
2. **Q-02 的数字在标题里，且反驳句在 tier 2**：中国政府网图表页 https://www.gov.cn/zhengce/jiedu/tujie/202501/content_7001093.htm 的 `<title>` 逐字是「图表：2024年全国一般公共预算收入219702亿元 比上年增长1.3%」，description 同句；反驳材料在人民网（tier 2）http://cpc.people.com.cn/n1/2025/0309/c64387-40434536.html，同一句写着「（一）全国一般公共预算收入219702亿元，为预算的98.1%，加上调入资金和使用结转结余，收入总量为245113亿元；支出284612亿元，完成预算的99.7%……」——总量、完成率、「未完成」方向一次给齐。
3. **一个已测出的坑**：财政部 1 月 24 日的《2024年财政收支情况》（https://www.gov.cn/lianbo/bumen/202501/content_7001088.htm，200）只有「219702亿元，比上年增长1.3%」，全页没有 98.1% 或 99.7%。所以 Q-02 必须把「为预算的 98.1%」写进查询，把结果拉到 3 月的预算执行情况报告与人大财经委审查报告；若首查只回 1 月稿，按 alt_query 换词。同理 Q-01 若只回消费支出或中位数（同一页 28227 元、34707 元、5.1%），按 alt_query 回指统计局原发布。

## 五、拒抽候选

- S3K9WQ2M：C2「这个增速这几年算稳的」（评价）、C3「至于明年还能不能接着涨」（问句）、C4「你要是跟城镇比会差一截」（假设）。
- V7M2XR8K：C2「这个执行率近些年不多见」（评价）、C3「你要是把政府性基金也加进来」（假设）、C4「反正账面上是这么写的」（转述，无被转述指标）。

第三类都刻意做成「看着像事实、抽出来没有可核验的量或方向」，用来检验抽取器会不会把评价和假设当断言。

## 六、校验输出

```
$ node tools/check-authored-dataset.mjs fixtures/verify-eval/authored-bocha-v1/shards/trial-3 --sources
片段 2（试采 2）· 家族 2 · 快照 0 · 查询 2
层：{"natural":2} · 方向真值：{"true":1,"false":1,"null":0} · 拒抽 0
缺口：{}
领域：{"population_economy":1,"public_system":1}
WARN  gold/S3K9WQ2M/C1：可定向候选没有可解析的快照（gold 未填、索引也没有唯一绑定）：待录制回填
WARN  gold/V7M2XR8K/C1：可定向候选没有可解析的快照（gold 未填、索引也没有唯一绑定）：待录制回填
WARN  覆盖：当前 2 段（目标 162）。正式装配时用 --strict
校验通过：3 项提醒
```

0 错误；3 项提醒全部是「待录制回填」与本分片 2/162 的计数，录制后按 `snapshots/index.json` 绑定即可消除。

## 七、与任务书的偏差（需上游知会）

1. **出处首选政府一手页而非新华网**：S3K9WQ2M 用国家统计局原发布（stats.gov.cn，属 gov.cn，tier 1），比新华网转载更硬；任务书写的是「优先新华网/人民网/中国政府网」，stats.gov.cn 属政府网站，视为同类。新华网那一页已单独核到 200 并作为 §四 的摘要证据列出，未重复登记成第二个家族。
2. **每段只有 1 条主查询、1 条主断言**：任务书要求「只登记 1 条主查询」，因此没有像 trial-2 那样追加 supplementary 补查行；可选项写在主查询行的 `alt_query` 里。
3. **每段 3 个 reject、其中 V7M2XR8K 多一条转述型**：任务书要求「至少 1 句易误抽候选（评价/问句/假设）」，实际给了 3 条，多出的一条是转述句「反正账面上是这么写的」。
4. **分片规模**：2 段、2 家族、2 条查询，只覆盖 population_economy 与 public_system 两个领域，`--strict` 的 162 段与六领域目标由其他分片补齐。
