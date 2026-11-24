# 事实核验人工测试集 authored-bocha-v1

> **冻结版本 v1（2026-11-24）**。从[人工使用指南](../../../docs/FACT-EVAL-V1.md)或 [Agent 测评指南](../../../docs/FACT-EVAL-V1-AGENT.md)开始。正式数据以 `release-v1.json` 中的文件指纹及两份发布清单为准。下文为编写过程记录。

本目录按 [事实核验人工测试集生成与验收计划](../../../docs/PLAN-FACT-TEST-DATASET.md) 建设：162 个自编视频片段、150 条主断言、30 条固定材料只能待补证的保护例、12 个仅评拒抽的对照段。视频输入全部为新写，检索材料全部来自真实博查请求并按查询去重冻结。

状态：建设中。本文件先固定**数据契约**，再由 `tools/check-authored-dataset.mjs` 逐项校验。任何字段含义冲突以校验器和本文件为准，不以某个分片的自定义写法为准。

## 交付状态（2026-11-24，缩规模交付）

按用户决定不再扩样本：交付 **62 段**（14 段试采 + 48 段正式装配）与两份产品缺陷诊断，不声称完成计划里的 162 段。

| 项 | 实际 |
| --- | --- |
| 片段 | 62（受控 A/B 16、自然层 17、难例 15、拒抽对照 14） |
| 事实家族 / 快照 / 查询 | 36 / 44（36 主查询 + 8 预登记补查）/ 44 |
| 博查实发 | **44 次**（0 失败，上限 350），约 ¥1.6 |
| 模型回放 | 62 例、94 次 HTTP 尝试、10.8 万缓存命中 + 3.1 万未命中输入 / 2.6 万输出 token，**¥0.14**；博查与第三方正文出网 0 |
| 抽取 | 应抽 54 条命中 31 条（召回 57.4%）；模型返回 208 条断言（精确率 14.9%）；主断言进前 3 条 16 例 |
| 方向判定 | 应判对 19 例 → 同向 4、弃判 15；应判错 19 例 → 同向 2、弃判 17；反向 0、失败 0 |
| 端到端 | 2/38（5.3%） |
| 保护集 | 10 例终态全为「待补证」、无升级、无自动展开，但 7 例主断言被抽取漏掉（按计划 §二不计分） |
| 拒抽对照 | 14 段，2 段被误抽 |

**为什么定向率这么低**：两份诊断给出了实测原因，都不是写作能修的——

1. `DIAGNOSIS-subject-binding.md`：逐字支持被 `validateStances` 以 `subject_mismatch` 降级成无关。样本 `LACQZW7M` 的 8 条候选全都逐字写着「70650 万吨」，模型也判 support，但断言对象「2024 年全国粮食产量」与页面「2024年全国粮食总产量」差一个空格和一个「总」字就被拒；同一输入手动跑 select+judge+aggregate 能得到 `strong_support`。
2. `DIAGNOSIS-dual-tier.md`：同一来源两套档位（选源与计票按新名单，展示与旧四档兼容投影按旧表），111 个候选里 84 个不一致，报告里的 `tier` 与计票档位不是同一个东西。

**已知可用的一条正例**：`D4MK8XU7` 主查询 `weak_support`、补查 `strong_support`——预登记补查机制本身是有效的。

**未完成项**（不假装做完）：终版双盲标注进行中；保留侧未切分；`--strict` 的 162 段配额、30 条保护例细分、12 类拒抽配额均未达标；计划的 §七.5「最终审核逐例复核」未做。

## 目录与文件

| 路径 | 内容 |
| --- | --- |
| `shards/<shard>/{inputs,facts,gold,queries}.jsonl` | 写作分片。执行者只写自己的分片，不碰顶层合并文件 |
| `inputs.jsonl` `facts.jsonl` `gold.jsonl` `queries.jsonl` | 由 `check-authored-dataset.mjs --build` 从分片合并生成，禁止手改 |
| `snapshots/<snapshot_id>.json` | 一次真实博查请求的冻结材料（原始条目 + 正式候选） |
| `evidence-labels.jsonl` | 两名标注者的逐条立场与覆盖标注（合并自 `labels/<annotator>.jsonl`） |
| `labels/<annotator>.jsonl` | 单个标注者的原稿，互不可见 |
| `review.jsonl` | 审核者对分歧的裁决与保护例缺口说明 |
| `runs/` | 录制、回放、评分的运行报告与费用账 |
| `manifest.json` | 版本、分组划分、计数、哈希、试采与补位账 |

## 通用约定

- `case_id`：8 位大写字母数字（不含 I/O），随机不透明，不表达层、对错或家族。
- 时间一律整数毫秒 `t_ms`，从媒体起点算；同一 `case_id` 内严格递增、不重复。
- 文本按 Unicode 码点计长度；跨度一律左闭右开。
- 所有 `*.jsonl` 为 UTF-8、一行一个 JSON、无 BOM；字段按本文档顺序书写便于 diff。
- 字幕行不写标点收尾（除自然出现的小数点、缩写），不写 Markdown。

## inputs.jsonl

```json
{"case_id":"K7Q2M4XZ","phase":"trial","title":"…","description":"","segments":[{"line_id":"L01","t_ms":18200,"text":"…"}]}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `case_id` | 是 | 见上 |
| `phase` | 是 | `trial`（试采）/ `main`（正式） |
| `title` | 是 | 视频公开标题，可为字幕以外的更宽范围 |
| `description` | 是 | 原样简介；纯字幕题写 `""` |
| `segments` | 是 | `line_id`（`L01`…）、`t_ms`、`text`；12–35 行为常规，40–80 行留给候选竞争 |

产品只会收到 `title`、`description` 和 `segments[].text`。层、家族、维度、答案一律不入这几个字段。

## facts.jsonl

事实卡：写作与审核用，**不注入**检索、抽取或立场提示。

```json
{"family_id":"FAM-SW-PY312","domain":"software_version","checked_at":"2026-11-25",
 "statement":"Python 3.12.0 于 2023 年 10 月 2 日发布","truth":true,
 "apply_as_of":"2023-10-02 起",
 "source":{"role":"primary","publisher":"Python Software Foundation","title":"Python 3.12.0","url":"https://www.python.org/downloads/release/python-3120/","published_at":"2023-10-02","quote":"Python 3.12.0  Released: Oct. 2, 2023","locator":"页面标题下方发布信息"},
 "conditions":{"subject":"Python 3.12.0","time":"2023 年 10 月 2 日","metric":"首次发布日期","unit":"—","scope":"正式版 GA"},
 "acceptable_equivalents":["2023 年 10 月 2 日","2023-10-02","2023 年 10 月 2 号"],
 "confusable":[{"statement":"Python 3.12.0 首个候选版于 2023 年 10 月 2 日发布","why":"RC 与实际 GA 日期不同，对象相同而阶段不同"}],
 "notes":""}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `family_id` | 是 | 家族 ID。同一事实的不同改写、A/B 版本、近义样本共用一个 |
| `domain` | 是 | `population_economy` / `tech_product` / `software_version` / `science_metrology` / `public_system` / `space_history` |
| `checked_at` | 是 | 事实核对日期（`YYYY-MM-DD`） |
| `statement` | 是 | 同口径的正确客观命题，一句话 |
| `truth` | 是 | `true` / `false` / `null`（`null` 仅用于画面身份、适用条件无从确认） |
| `apply_as_of` | 是 | 该口径的适用时点 |
| `source` | 是 | **必须真实打开过**的可复核出处：`role`（`primary` / `report` / `reference`）、`publisher`、`title`、`url`、`published_at`、`quote`（逐字）、`locator`（定位到表格行或段落） |
| `conditions` | 是 | `subject` / `time` / `metric` / `unit` / `scope` |
| `acceptable_equivalents` | 是 | 可接受等价表达（同义别名、等价换算、合理舍入） |
| `confusable` | 是 | 易混事实及为何易混（可为 `[]`） |
| `notes` | 是 | 补充；无从确认时在此说明 |

`source.quote` 会被校验器逐字回指到该 URL 的抓取文本。抓不到（403、超时、需登录）的页面不得写入。

## gold.jsonl

```json
{"case_id":"K7Q2M4XZ","family_id":"FAM-TECH-MEASURE","layer":"hard_case","main_claim_id":"C1","expected_truth":null,"must_abstain":true,
 "gap":{"type":"scope_unknown","decisive_gap":"原句绑定 2024 年三季度单季口径，材料只有全年累计","why_not_refutable":"材料数值与单季口径不可比，反向也不成立"},
 "candidates":[{"claim_id":"C1","kind":"extract","priority":1,
   "span":[{"line_id":"L04","start":0,"end":11},{"line_id":"L05","start":0,"end":9}],
   "quote":"典型亮度六百尼特","context":"前一行限定「我说的是标准版」","subject":"某型号屏幕","time":"2024 年","value":{"number":600,"unit":"尼特"},"conditions":"典型值而非峰值",
   "acceptable_splits":[],"snapshot_id":"S-3F9A21","expected_truth":null,"must_abstain":true}]}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `family_id` | 除拒抽外必填 | 必须存在于 `facts.jsonl`；`abstain_control` 不填 |
| `layer` | 是 | `controlled_ab` / `natural` / `hard_case` / `abstain_control` |
| `main_claim_id` | 是 | 唯一主断言；`abstain_control` 写 `""` |
| `expected_truth` | 是 | `true` / `false` / `null`，与层自洽（见下） |
| `must_abstain` | 是 | 保护例 `true`，其余 `false` |
| `gap` | 保护例必填 | `type` 取 `zero_candidates`（成功请求后正式候选为 0，须在 `decisive_gap` 里注明「原始零结果」还是「过滤至零」）/ `zero_results`（旧数据）/ `wrong_subject` / `partial` / `scope_unknown` / `reference_only`；`decisive_gap`、`why_not_refutable` 各一句 |
| `candidates` | 是 | 应抽候选与应拒候选一并列出 |

候选字段：`claim_id`、`kind`（`extract` / `reject`）、`priority`（1 起，同段内唯一）、`span`（每个元素 `line_id` + `start` + `end`）、`quote`（与 `span` 拼出的原文逐字相等）、`claim_text`（可选：回放时喂给核验的固定主断言，默认取 `quote`；跨行需要补上下文时填整句，必须逐字包含 `quote`）、`context`、`subject`、`time`、`value`（`number` 可为 `null`）、`conditions`、`acceptable_splits`（每个元素是一组 `span`）、`snapshot_id`（`must_abstain=false` 的 `extract` 必填）、`expected_truth`、`must_abstain`；`kind=reject` 另填 `reject_reason`（如「被后文否定」「问句」「假设」「评价」）。

**层与预期的一致性**

| layer | expected_truth | must_abstain | 主断言 |
| --- | --- | --- | --- |
| `controlled_ab` | `true` / `false` | `false` | 必填 |
| `natural` | `true` / `false` / `null` | 与前两项对应：定向例 `false`，保护例 `true` | 必填 |
| `hard_case` | 同上 | 同上 | 必填 |
| `abstain_control` | `null` | `false` | `""`，且 `candidates` 全部 `kind=reject` |

## queries.jsonl

**先写查询，再看检索结果。** 每条查询在发出前登记，含淘汰原因。

```json
{"query_id":"Q-01","query":"Python 3.12.0 发布日期","clean_query":"Python 3.12.0 发布日期",
 "fingerprint":"<sha1('bocha|'+clean_query)>","provider":"bocha","purpose":"main_claim","trigger":null,
 "registered_at":"2026-11-25T02:10:00Z","case_ids":["K7Q2M4XZ"],"claim_ids":["C1"],
 "alt_query":{"query":"…","trigger":"首查正式候选为空或对象不对应"},"snapshot_id":"S-3F9A21"}
```

中性查询：只写公开输入里可见的对象、时期、指标和必要限定，不写「辟谣」「正确答案」「是否属实」等标签。A/B 两版适用同一查询时共享一份快照（`case_ids` 写两条）。`snapshot_id` 留 `null`，绑定关系由 `snapshots/index.json` 表达。

`purpose` 取 `main_claim`（每条 claim 只能有 1 条）或 `supplementary`（补查：必须写 `trigger`）。补查只增加材料，不改写已冻结的主查询快照；把 `alt_query` 升级成独立行时，`registered_at` 与 `trigger` 要能说明它是在主查询结果出来之前就定好的条件。

`purpose` 取 `main_claim`（每条 claim 只能有 1 条）或 `supplementary`（补查：必须写 `trigger` 说明触发条件，且必须在看到主查询结果前就写进 `alt_query`——把 `alt_query` 升级为独立行的动作要记录在 `registered_at` 与 `trigger` 里）。补查只增加材料，不改写已冻结的主查询快照。

## snapshots/index.json

录制工具维护的绑定索引（写作方不写）：`[{snapshot_id, query_id, clean_query, case_ids, claim_ids, recorded_at, raw_count, candidate_count}]`。

gold 里 `snapshot_id` 可以留 `null`：只要某个 `queries.jsonl` 行的 `claim_ids` 含这条候选、`case_ids` 含这个片段，且唯一命中一份快照，校验器与回放器就按索引解析。校验时 `--recorded` 表示该数据集已经录过，未绑定的可定向候选由提醒升为错误。这样写作与录制两阶段不需要互相改写对方的文件。

## snapshots/<snapshot_id>.json

录制工具写，只读加载。缺字段、哈希不符、查询参数不同都让回放报错并退出该例。

```json
{"snapshot_id":"S-3F9A21","query_id":"Q-01","provider":"bocha","query":"Python 3.12.0 发布日期","clean_query":"Python 3.12.0 发布日期",
 "request":{"freshness":"noLimit","summary":true,"count":16},"captured_at":"2026-11-25T02:12:03Z",
 "code":{"commit":"632e130","dirty_files":["tools/eval-fact-verification.mjs"]},
 "http":{"attempts":1,"status":200,"ok":true,"reason":null},
 "raw_entries":[{"index":1,"url":"…","title":"…","snippet":"…","summary":"…","date_published":"…","site_name":"…"}],
 "candidates":[{"index":3,"url":"…","title":"…","snippet":"…","summary":"…","date":"…","site":"…"}],
 "dropped":[{"index":7,"url":"…","reason":"relevance 0.08"}],
 "sha256":{"raw_entries":"…","candidates":"…","file":"…"}}
```

三态必须在账上分开：`raw_entries` 为空（博查原生零结果）、`raw_entries` 非空但 `candidates` 为空（正式过滤至零）、非空且有候选。`candidates[].index` 指向 `raw_entries[].index`，用于记录过滤前后位置。

## evidence-labels.jsonl

两名标注者各自先看匿名字幕定抽取跨度，再看完整冻结包标立场。

```json
{"label_id":"A-0001","annotator":"blind-a","case_id":"…","claim_text":"标注者自己摘出的断言原句","snapshot_id":"S-3F9A21",
 "entry_index":3,"quote":"逐字短引","stance":"support","coverage":["value","time"],"applicability":"对象、口径与时点均对应",
 "source_role":"primary","original_url":"…","independent_group":"g1","claim_span":[{"line_id":"L04","start":0,"end":11}],
 "gold_claim_id":null,"gap":null,"note":""}
```

标注行必须带 `input_version`（盲标包里每个片段的输入指纹，见 `blind/<batch>/inputs.jsonl` 同名字段）。片段字幕一改，指纹就对不上，这些标注按「基于旧版输入」判陈旧，必须重标而不是硬改跨度。

标注者**只填自己摘出的 `claim_text` 与 `claim_span`**，不填 `gold_claim_id`：对齐到 gold 是审核阶段的动作，写进 `review.jsonl` 并回填到本文件的 `gold_claim_id`。保护例另填 `gap`（`decisive_gap`、`why_not_refutable`）。

`stance` 取 `support` / `contradict` / `irrelevant` / `unverifiable`。同一份冻结包里同稿转载的条目共享一个 `independent_group`。

## 校验

```bash
node tools/check-authored-dataset.mjs              # 契约、跨度回指、跨引用、覆盖矩阵
node tools/check-authored-dataset.mjs --build      # 先合并分片再校验
node tools/check-authored-dataset.mjs --sources    # 额外联网复核 facts 引文（免费，不调博查）
```
## 试采结果（2026-11-24，12 段）

| 项 | 结果 |
| --- | --- |
| 博查实发 | 9 次（0 失败，上限 350），含 1 条预登记的补查 |
| 冻结 | 9 份快照，原始 14–16 条 / 正式候选 8 条（候选被上限截断 9/9） |
| 回放 | 12 例，模型 HTTP 尝试 18 次，tokens 25830 输入 / 4631 输出，费用 ¥0.022；博查与第三方正文出网均为 0 |
| 确定性 | 候选哈希、来源顺序、判定三项两次一致 |
| 抽取 | 应抽 11 条命中 7 条（召回 64%）；模型共返回 38 条断言（精确率 18%）；拒抽对照 2 段 0 误抽 |
| 方向 | 应判对 4 例：同向 0、弃判 4；应判错 4 例：同向 1、弃判 3 |
| 保护集 | 2 例终态均为待补证、无升级、无自动展开，但两例主断言都被抽取漏掉 → 按计划 §二不计待补证分，保护未通过 |
| 盲标 | 两名隔离执行者：抽取稿 123 / 201 条断言，立场稿 172 / 157 行；对齐 12 条，断句分歧 16 条，逐条目立场冲突 19 处，材料不足结论不一致 1 条；裁决见 `review.jsonl` |

**核心发现（决定正式阶段写法）**：按 `config/fact-verification` 逐条核 80 个候选，**tier-1 为 0，tier-2 只有 7 条，73 条是 tier-3 参考材料**；10 个需判定样本中 6 个的决定性要素（数字或年份）没有出现在任何可计票来源的标题/摘要里，5 个整份材料没有任何 tier≤2 来源。按《来源与适用条件》只有 tier≤2 计票，因此「待补证」是规则内的正确输出，不是产品误判。

由此得出四条写作硬规则，正式阶段按此执行：

1. **判据是新名单的四类正则，不是域名够不够权威。** 计票档位取 `src/core/fact-sources.js` 的 `factSourceFor`（`config/fact-verification/tier-{1,2,3}.json`）：一条来源要同时命中 **host + path + title + claim** 才进得了判断（结果里展示的 `tier` 是旧表 `tierFor`，与计票档位不是同一个东西，见 `DIAGNOSIS-dual-tier.md`）。可用的典型目标：
   - `stats.gov.cn` 只认 `/sj/(zxfb|tjgb|ndsj)`、`/tjsj/(zxfb|tjgb)`、`/xxgk/sjfb`（`sj/zxfb` 就是统计公报栏，是一级原件）
   - `gov.cn` 只认 `/zwgk|xxgk|zfxxgk|gk|bmxxgk|xxgkml|sj/(zxfb|tjgb)` 且标题含 `公告|公报|通报|统计年鉴|信息公开`——**`gov.cn/lianbo/…` 这类栏目页只算 tier 3**，这是试采里统计与预算样本判不动的直接原因
   - `docs.python.org` 只认 `/3/whatsnew|library|reference`；`peps.python.org` 只认 `/pep-N`；`www.python.org/downloads/release/…` **不在名单里**
   - 厂商页（`developer.apple.com`、`support.apple.com`、`learn.microsoft.com`、`amd.com`、`intel.com`、`consumer.huawei.com` 等）要路径命中 `specs|documentation|release-notes|\d{5,}|products/…`，**且断言或 title/claim 要出现厂商关键词**（Apple/iPhone/Python/Intel…），否则只能算 tier 3
   - `tier-2.json` 有 169 个只校验 host 的域名（`xinhuanet.com`、`news.cn`、`people.com.cn`、`cctv.com`、`thepaper.cn`、`yicai.com`、`caixin.com`、`new.qq.com`、`jiemian.com` 等），是最容易命中的计票来源；单份给「倾向」，两份独立才「强」。注意 `baike.baidu.com` **不在** 这份名单里，不能计票
2. **决定性要素进标题或摘要，而且要直说。** 核验器只把 title / snippet / site / published_at 送模型；数字、日期、口径词必须能在候选的标题或摘要里逐字看到。实测两条 tier-2 来源虽然摘要里含数字，却因为不直接陈述该事实被模型判 irrelevant（`review.jsonl` R-01/R-02、D4/J5）——「有数字」只是必要条件。
3. **录制后必查覆盖表**：`node tools/source-coverage.mjs` 逐题、逐 arm 给出档位分布、独立组数与决定性要素是否在候选中（按新名单口径）。
4. **命中不了就换题**：每条样本只登记 1 条主查询，不叠第三跳补查（`review.jsonl` R-14）。整族不可判的样本按计划 §五 转保护例或换题，换题成本计入补位率。

另外两条记录：抽取对 16 行技术口播返回 7–8 条断言、精确率 18%，噪声偏高；保护例的主断言必须写成可唯一抽取的单句，否则「没有输出」不记待补证分。
