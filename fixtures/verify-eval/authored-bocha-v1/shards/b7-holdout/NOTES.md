# b7-holdout 分片说明（保留侧 6 段）

本分片补「可判对 13 / 可判错 16 / 待补证 4」缺额中的 **2 判错 + 2 判对 + 2 待补证**，6 段全部属保留侧（FAMILY-SPLIT 的 holdout 纪律：冻结金标前不跑产品、不用当前来源名单或抽取器筛题）。视频输入全部新写，出处页逐一 curl 200 并逐字回指（--sources 复核通过）。

## 逐段一览

| case_id | 家族 | 层/侧 | 行数 | extract / reject | 主断言 | 判错错在哪个限定 | 反驳原句（预期出现在冻结材料里） |
| --- | --- | --- | ---: | ---: | --- | --- | --- |
| JT7ZGMA9 | FAM-B7-CHANGE6-SITE | hard_case / holdout | 24 | 7 / 5 | C1「嫦娥六号是从月球正面把样品带回来的」 | **对象**（采样区域：正面 ↔ 背面） | 「经测算，嫦娥六号任务采集月球背面样品1935.3克。」（中国政府网 2024-06-28；tier≤2 镜像见新华网/央视的 1935.3 克报道） |
| SGD7X6CH | FAM-B7-JWST-SPEC | hard_case / holdout | 49 | 10 / 4 | C1「主镜直径 6.5 米」 | —（判对） | 支持句：「其主镜直径6.5米，由18片巨大六边形子镜构成，配有5层可展开的遮阳板。」（央视网 news.cctv.com，tier-2 域） |
| 8J7LYCDP | FAM-B7-HIGHWAY-HOLIDAYS | hard_case / holdout | 52 | 12 / 5 | C1「免费通行覆盖春节、清明节、劳动节、国庆节和元旦，一共五个节假日」 | **范围**（节假日清单多算了元旦） | 「免费通行的时间范围为春节、清明节、劳动节、国庆节等四个国家法定节假日，以及当年国务院办公厅文件确定的上述法定节假日连休日。」（国务院公报 2012 年第 23 号） |
| 6STX72XZ | FAM-B7-HIGHWAY-VEHICLE | hard_case / holdout | 26 | 10 / 4 | C1「免费的是 7 座以下 含 7 座的载客车辆」 | —（判对） | 支持句：「免费通行的车辆范围为行驶收费公路的7座以下（含7座）载客车辆，包括允许在普通收费公路行驶的摩托车。」（同一公报，一、实施范围（二）） |
| Z8WGTAKU | FAM-B7-SI-SECOND | hard_case / holdout | 30 | 9 / 4 | C1「定义要求铯 133 原子处于无外场基态 跃迁频率定为 9192631770 赫兹」 | 待补证：**partial**——材料给铯 133 与 9192631770，不复述「无外场（unperturbed）」这一前提 | 无所指（缺限定既不能支持也不能反驳） |
| QULXRH3Q | FAM-B7-SI-REDEFINITION | hard_case / holdout | 44 | 17 / 4 | C1「这一轮之后 中国的国家千克原器停止用于量值传递」 | 待补证：**scope_unknown**——材料只有国际定义与 2019-05-20 生效，无中国实施口径 | 无所指（中国实施状态在材料里没有表述） |

行数：3 段落在 40–80（49 / 52 / 44），其余 3 段在 20–35（24 / 26 / 30）。

## 判错/判对的设计纪律

- 判错两段各只错**一个决定性限定**，其余数值全部正确、且错版段内不自我纠正：
  - JT7ZGMA9：只有「正面 / 背面」错；1935.3 克、6 月 28 日交接、国家航天局在北京举办、实验室存储与处理全部照原文写，段内不出现「背面」二字，也不出现「世界首次月背采样」这类会自我纠正的句子。
  - 8J7LYCDP：只有节假日清单多一个元旦；「连休日、2012 年、00:00–24:00、7 座门槛、驶离出口口径」全部正确。段内刻意不写「元旦不在清单里」。
- 断言里保留对象关键词（嫦娥六号 / 月球样品、免收小型客车通行费 / 节假日、铯 133 / 秒定义、千克 / 换定义），命中计票档位不靠泛词。
- 待补证两段的缺口写在 gold.gap，两个类型分别为 partial 与 scope_unknown。

## 查询与补查

- 7 条查询：6 条 main_claim（每段各 1 条，claim_ids 列全该段所有 extract 候选），1 条 supplementary（8J7LYCDP 的元旦角度）。
- 主断言证据全部绑在主查上，不靠补查；补查只增加材料。补查 trigger 写成可机械执行的条件：主查正式候选中没有「元旦」二字、也没有条目复述四个节假日清单。
- 查询文本只写对象、时期、指标与公开可见的限定，不写答案词：判错段的查询里**不出现**「背面」「四个」「无外场」这类会替读者下结论的词（曾写进去，已改）。
- 每条查询只绑一个 case_id；snapshot_id 全部留空，录制后由索引回填。

## 残余风险（交给录制与审核）

1. **计票档位**：两个 public_system 家族的关键句出自 gov.cn/gongbao/…，按 config/fact-verification/tier-1.json 的 gov.cn 条目（path 正则 `^/(?:zwgk|xxgk|zfxxgk|gk|bmxxgk|xxgkml|sj/(?:zxfb|tjgb))(?:/|$)`）该路径**不命中**，算 tier 3；JT7ZGMA9 的出处 /yaowen/tupian/… 同理。也就是说这两段能否判动，取决于冻结材料里是否有 tier≤2 镜像（新华网 / 央视 / 澎湃 都逐字转载了这两个文本）。录制后请用 `node tools/source-coverage.mjs` 核一遍；若只有 tier 3，则 8J7LYCDP 应按计划改成保护例或换题。
2. **待补证两段的材料来源是 NIST / BIPM**（英文一手件），不在计票名单里。这与「材料不足」的结论一致，但也意味着保护例的「没有 tier≤2 来源」是结构性的：若审核认为保护例需要「有可计票来源但仍不足」，这两段要换中文一手件重写。
3. expected_truth / must_abstain 按写作设计意图填：判错两段 false、判对两段 true、待补证两段 null + must_abstain=true。录制与双盲后由审核者更正。
4. 本分片与 `shards/b7-dev` 共用 FAM-B7- 前缀但**家族 ID 不重叠**（本片 6 个：CHANGE6-SITE / JWST-SPEC / HIGHWAY-HOLIDAYS / HIGHWAY-VEHICLE / SI-SECOND / SI-REDEFINITION）。合并校验时 b7-dev 自身报 155 项错误（缺 facts.jsonl、extract 缺 must_abstain），与本片无关，也未在他人分片内做任何修改。

## 校验命令（在临时副本上跑，避免 --build 改写顶层合并文件）

    mkdir -p /tmp/b7check/shards/b7-holdout
    cp shards/b7-holdout/*.jsonl /tmp/b7check/shards/b7-holdout/
    node tools/check-authored-dataset.mjs --dir /tmp/b7check --build
    node tools/check-authored-dataset.mjs --dir /tmp/b7check --sources
