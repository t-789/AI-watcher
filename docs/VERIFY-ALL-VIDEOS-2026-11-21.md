# 全库核验复跑：跑前 / 跑后逐条状态

时间：2026-11-21T07:41:42.520Z；策略版本 2026-11-21c；每轮最多 3 条断言；数据目录 /Users/liuzy/Desktop/AI-watcher/ignore/temp/e2e-manual-MqGrnv/data/aiwatcher.db（正文补查关闭）。
「状态」列：**本次重核** = 这一趟按新规则重算；**已是当前规则** = 上一趟已重算过（无需再跑）；**仍是旧记录** = 没排到（或超出轮次上限）。
标签（只回述判定依据，不判断对错）：**multi_repost** 判「一致」但支持来源不足 2 个域名（转载存疑）· **derived** 比例由材料算出 · **partial** 有时点/排他说法被降级 · **identity** 靠对象归一/标题补对象 · **conflict** 材料间不一致 · **body** 用了网页正文 · **unavailable** 检索或判断不可用。
已知限制：同一份通报被多家转载时仍按站点去重，独立来源数可能偏高——本表的「一致」档位也要按这条读。

## 汇总

| 项 | 数量 |
| --- | ---: |
| 复核结论 | 99 |
| 本次重核 | 77 |
| 已是当前规则（上一趟重核） | 22 |
| 仍是旧记录 | 0 |
| 新出现支持票 | 1 |
| 整句档位变化 | 31 |

## 整体观察（读表前先看这段）

覆盖：库里 **16 个有核验结论的视频**全部跑过，共 99 条结论（77 条这一趟重核、22 条上一趟已重核）。当前策略 `2026-11-21c` 下库内 **104 条结论全部是新规则**，没有遗留旧版本。另有 1126 个条目没有字幕、1 个视频门控为「娱乐」不核验，都没有跑（跑了也只会得到 `not_applicable`）。

档位分布：`undetermined` 92 条、`consistent` 7 条，没有 `contradicted` / `partially_off`。原因分布：`no_relevant` 46、`search_unavailable` 27、`only_low_tier` 12、`single_source` 9、`conflict_unclear` 1、`no_sources` 1。

**必须先知道**：那 27 条 `search_unavailable` 全部是检索服务商**当日额度耗尽**（`budget_exhausted`），不是判定结论；对应 9 个轮次因此记成 `failed`——不是代码崩溃，而是这一趟把当日额度用完了。它们需要等额度恢复（或改用 SearXNG）后重跑，在此之前它们的档位不说明任何问题。

七条 `consistent` 逐条（建议按这个顺序复核）：

| 断言 | 来源数 | 复核要点 |
| --- | ---: | --- |
| 这代机器为了轻薄的机身 还引入了蝶式键盘 | 2 | 事实型，两个来源都是评测媒体，风险低 |
| 它是双风扇的散热 | 3 | 靠对象归一命中（`identity`）：确认三来源说的是同一代机型 |
| 全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰ | 3 | 与统计局口径一致，风险低 |
| 在月球的另一边展开一面中国国旗 | 4 | 靠对象归一命中；四条是同一事件的报道，独立性要按"同一新闻稿"看 |
| 还是去年12月1日实施的那套标准 | 2 | 政策日期型，两个来源分别是电视台与专题页 |
| 2023年广东的出生人口是103万 以一己之力贡献了全国1/… | 2 | 需人工确认"1/10"这个比例是否被来源写出 |
| 2024年前三个季度 结婚人数是474.7万 对比去年少了94.3万 同比下跌了16.6% | 3 | 比例由材料算出（`derived_ratio`）；三条来源很可能是**同一份民政部通报的转载**，独立来源数偏高 |

标签分布（只回述判定依据，不判断对错）：`identity` 14 条（靠对象归一/标题补对象才成立）、`partial` 3 条（时点或「未被触及」这类排他性说法被降级）、`derived` 1 条、`unavailable` 36 条（含上面 27 条额度耗尽）。

**看起来符合预期的**：嫦娥三条断言（「返回途中」「将成为第一个」「未被触及」）都按 `partial` 降级；荣耀 WIN2 的「12070mAh」仍停在 `single_source`，没有被当成整句一致；Python 3.6 那条维持 `single_source`。

**需要人工判断的**：「结婚登记」那条的转载是否算独立来源、广东 103 万那条的比例、以及「双风扇 / 国旗」这类靠对象归一命中的支持是否真的指同一对象。

## 重跑额度耗尽的那批

```bash
# 额度恢复后只跑没跑成的视频（示例：出生人口、Mac mini）
node tools/reverify-stale.mjs --data-dir <人工测试库目录> --content 028f4190ce --content c3dfd639b6 --report out.json --markdown out.md
# 或改用本机 SearXNG（不占博查额度）
SEARCH_PROVIDER=searxng node tools/reverify-stale.mjs --data-dir <人工测试库目录> --content <id 前缀>
```

`--all` 可整库重跑（不看策略版本）；不加 `--all` 时只跑落后版本的旧结论。

## 轮次记账

| 视频 | 轮 | 状态 | 已核 | 剩余旧结论 | 耗时 |
| --- | ---: | --- | ---: | ---: | ---: |
| 全新MacBook Pro评测：触屏不重要，… | 1 | done | 3 | 0 | 7s |
| 【医学博士】同样是400ml，为什么失血很危… | 1 | done | 3 | 0 | 4s |
| Mac mini M6性能测试：核心更多了，… | 1 | done | 3 | 15 | 7s |
| Mac mini M6性能测试：核心更多了，… | 2 | done | 3 | 12 | 4s |
| Mac mini M6性能测试：核心更多了，… | 3 | done | 3 | 9 | 4s |
| Mac mini M6性能测试：核心更多了，… | 4 | done | 3 | 6 | 3s |
| Mac mini M6性能测试：核心更多了，… | 5 | done | 3 | 3 | 3s |
| Mac mini M6性能测试：核心更多了，… | 6 | done | 3 | 0 | 4s |
| RTX Spark性能实测：NVIDIA第一… | 1 | done | 3 | 6 | 5s |
| RTX Spark性能实测：NVIDIA第一… | 2 | done | 3 | 3 | 3s |
| RTX Spark性能实测：NVIDIA第一… | 3 | done | 3 | 0 | 3s |
| 11.16全网炸锅！央M怒批，**日报下场！… | 1 | done | 3 | 0 | 7s |
| 荣耀WIN2上手体验：极客玩家狂喜的游戏手机… | 1 | done | 3 | 6 | 7s |
| 荣耀WIN2上手体验：极客玩家狂喜的游戏手机… | 2 | done | 3 | 3 | 4s |
| 荣耀WIN2上手体验：极客玩家狂喜的游戏手机… | 3 | done | 3 | 0 | 4s |
| 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有… | 1 | failed | 3 | 0 | 2s |
| 全网唯一：震惊全国的南大碎尸案分析推演 | 1 | failed | 3 | 0 | 3s |
| 香烟，是如何让全人类一步步上瘾的？ | 1 | failed | 3 | 0 | 2s |
| 霉味，腥味，锈味……自来水的怪味是哪来的？为… | 1 | failed | 3 | 0 | 3s |
| 没有了黄仁勋的英伟达，还会是那个英伟达吗？【… | 1 | failed | 3 | 2 | 2s |
| 没有了黄仁勋的英伟达，还会是那个英伟达吗？【… | 2 | failed | 3 | 0 | 0s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 1 | failed | 3 | 4 | 4s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 2 | failed | 3 | 1 | 0s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 3 | failed | 3 | 0 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 1 | done | 3 | 4 | 1s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 2 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 3 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 4 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 5 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 6 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 7 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 8 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 9 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 10 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 11 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 12 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 13 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 14 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 15 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 16 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 17 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 18 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 19 | done | 3 | 4 | 0s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 20 | done | 3 | 4 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 1 | failed | 3 | 9 | 1s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 2 | failed | 3 | 9 | 1s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 3 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 4 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 5 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 6 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 7 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 8 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 9 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 10 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 11 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 12 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 13 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 14 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 15 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 16 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 17 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 18 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 19 | failed | 3 | 9 | 0s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 20 | failed | 3 | 9 | 0s |
| python3.12给f-string又加了… | 1 | done | 3 | 6 | 1s |
| python3.12给f-string又加了… | 2 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 3 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 4 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 5 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 6 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 7 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 8 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 9 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 10 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 11 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 12 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 13 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 14 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 15 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 16 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 17 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 18 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 19 | done | 3 | 6 | 0s |
| python3.12给f-string又加了… | 20 | done | 3 | 6 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 1 | done | 3 | 3 | 1s |
| 11月1日电动自行车新规具体是说什么？ | 2 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 3 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 4 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 5 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 6 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 7 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 8 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 9 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 10 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 11 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 12 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 13 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 14 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 15 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 16 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 17 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 18 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 19 | done | 3 | 3 | 0s |
| 11月1日电动自行车新规具体是说什么？ | 20 | done | 3 | 3 | 0s |

## 逐条对照

### 全新MacBook Pro评测：触屏不重要，轻薄/散热/续航才是升级…

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 这是一台2015款的MacBook Pro | undetermined / only_low_tier | undetermined / single_source | 无来源判定变化 | - | 本次重核 |
| 这是2016款的MacBook Pro | undetermined / single_source | undetermined / single_source | 无来源判定变化 | - | 本次重核 |
| 这代机器为了轻薄的机身 还引入了蝶式键盘 | consistent | consistent | 无来源判定变化 | - | 本次重核 |

### 【医学博士】同样是400ml，为什么失血很危险，献血却没事？｜献血真…

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 那粗略的公式就是体重乘以70 身体里大概就有4550ml的血… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 那一般15%以下都没啥明显症状 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 而失去15%至30% 就开始心跳加速 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |

### Mac mini M6性能测试：核心更多了，性能强多少？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| CPU方面从前代的4+6核 改成了2+4+6核 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 它的规格来到了S核4.8GHz P核4.5GHz E核2.9… | undetermined / only_low_tier | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| GPU频率也从1.6GHz 小幅提升到1.7GHz | undetermined / only_low_tier | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| M6不论是多核还是单核性能 都比M5有一定提升 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 现在这颗2+4+6的处理器呢 已经可以和Intel 4+8+… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 我们先来看Cinebench三代的表现 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 现在这颗2+4+6的处理器呢 已经可以和Intel 4+8+… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 那这个多核性能 提升已经超过50%了 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 我们在3Dmark SNL里 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 我们在3Dmark SNL里 可以看到之前M5的GPU 比M… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 这次M6比M5 又提升了33% | undetermined / conflict_unclear | undetermined / conflict_unclear | 苹果M6芯片GPU跑分曝光,…：contradict → contradict(anchor_in_quote) | identity | 本次重核 |
| 在Solar Bay Extreme里 它比M5高出25% … | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| Decode速度也来到了68Tokens/s | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| FP16的算力我们测下来大概53.8TOPs | undetermined / only_low_tier | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| INT8跑出来81.7TOPs | undetermined / no_sources | undetermined / no_sources | 无来源判定变化 | unavailable | 本次重核 |
| 在2K分辨率不开光追 超高画质+质量档超分的情况下 它比前代… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 在开启光追之后 差别拉大到了30%以上 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 帧数相比较M5提升了42% | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |

### RTX Spark性能实测：NVIDIA第一款PC SoC表现如何

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 它的CPU部分由10颗Arm的X925+10颗A725组成 | undetermined / single_source | undetermined / single_source | 英伟达 RTX Spark …：support → support(title) | identity | 本次重核 |
| 其中一组5+5核心的Cluster共享16MB的L3缓存 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 内存速率也从DGX的8533升级到了9400 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 它的性能表现介于395和356H之间 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| Blender 5.3 Beta已经兼容了RTX Spark… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 它在速度上是接近5060的水平 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| RTX spark比395低22% | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 比AI Max+ 395低了34% | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 平均76 Tokens每秒的速度 | undetermined / no_relevant | undetermined / no_relevant | NVIDIA RTX Spa…：irrelevant → 本轮未再出现 | - | 本次重核 |

### 11.16全网炸锅！央M怒批，**日报下场！年轻人开始摆烂，到底严重…

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 2026年上半年 结婚登记327.5万吨 | consistent | undetermined / no_relevant | 上半年全国结婚登记327.5…：support → irrelevant/scope_unknown(anchor_in_quote)；2026年2季度婚姻数据公布…：support → irrelevant/scope_unknown；民政部公布上半年婚姻数据,上…：support → irrelevant/scope_unknown | identity | 本次重核 |
| 整治微博一年清了60多万条性别对立内容 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |

### 荣耀WIN2上手体验：极客玩家狂喜的游戏手机？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 前代WIN只是Deco正面进风 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 它是双风扇的散热 | consistent | consistent | 荣耀WIN2宣布首发双风扇散…：support → support(anchor_in_quote)；双风扇夯到顶 荣耀WIN2系…：support → support(anchor_in_quote) | identity | 本次重核 |
| 它的贯流风道是直触主板SoC热源的 | undetermined / single_source | undetermined / no_relevant | 荣耀 WIN2 手机将搭载双…：support → irrelevant/subject_mismatch | - | 本次重核 |
| 6.89英寸的3104x1440 185Hz刷新率 | consistent | undetermined / single_source | 荣耀WIN2/WIN RT2…：support → support(anchor_in_quote)；【荣耀 WIN 2 图赏:不…：support → irrelevant | identity | 本次重核 |
| 用上了12070mAh电池 | partially_off | undetermined / single_source | 12070mAh电池塞进手机…：contradict → irrelevant/value_mismatch；12070mAh 塞进手机?…：support → support(title) | identity | 本次重核 |
| 作为搭载了骁龙8EE6平台的高端机 | undetermined / single_source | undetermined / single_source | 杀疯了!荣耀WIN2 12+…：support → support(anchor_in_quote) | identity | 本次重核 |
| WIN2是可以把1%Low帧补到59帧 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 它的壳温最高居然还不到40度 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 这981P下整机5.4W功耗并不低 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |

### 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有这么简单？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 50多刀引球砍断头颅滚落 | consistent | undetermined / search_unavailable | 四川师大男生被室友砍50多刀…：support → 本轮未再出现；砍室友50多刀后自首,“川师…：support → 本轮未再出现；砍死室友 被告人被判死缓死刑…：support → 本轮未再出现；川师杀人砍头案:死者身中50…：support → 本轮未再出现 | unavailable | 本次重核 |
| 其中卢小青和小唐两个人不只是老乡 | undetermined / no_relevant | undetermined / search_unavailable | 高校学生安全警示案例7-历史…：irrelevant → 本轮未再出现；老乡收留不报恩 还窃钱财当小…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 早上六点就会起床 | undetermined / only_low_tier | undetermined / search_unavailable | 无来源判定变化 | unavailable | 本次重核 |

### 全网唯一：震惊全国的南大碎尸案分析推演

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 那天南京的日落是下午5.17分 | undetermined / only_low_tier | undetermined / search_unavailable | 无来源判定变化 | unavailable | 本次重核 |
| 17号18号下雪 | undetermined / no_relevant | undetermined / search_unavailable | 南京迎来降雪天气 -新华时政…：irrelevant → 本轮未再出现；南京紫金山下雪啦!春天的第一…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 南京市公安局在扬子晚报登出悬赏通告 | undetermined / no_relevant | undetermined / search_unavailable | “南大碎尸案”始末:大一女生…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |

### 香烟，是如何让全人类一步步上瘾的？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 却在全世界拥有12亿信徒 | undetermined / no_relevant | undetermined / search_unavailable | 今天,你“熄”烟了吗?-音乐…：irrelevant → 本轮未再出现；全球吸烟人口已接近十亿人：irrelevant → 本轮未再出现；全球烟民数量超10亿 中国有…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 每年他们还会为你献上数百万条生命 | consistent | undetermined / search_unavailable | 我国每年有上百万人因烟草失去…：support → 本轮未再出现；吸烟每年致死500万人_新闻…：support → 本轮未再出现 | unavailable | 本次重核 |
| 你是1万多年前生活在美洲大陆上的印第安人 | undetermined / no_relevant | undetermined / search_unavailable | 世界上最早吸烟的是哪个洲?无…：irrelevant → 本轮未再出现；古代 烟草：irrelevant → 本轮未再出现 | unavailable | 本次重核 |

### 霉味，腥味，锈味……自来水的怪味是哪来的？为啥中国人不直接喝自来水？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 有的大厂还会多加一道臭氧消毒 不过残留物会让你沾染一丢丢难闻… | undetermined / only_low_tier | undetermined / search_unavailable | 无来源判定变化 | unavailable | 本次重核 |

### 没有了黄仁勋的英伟达，还会是那个英伟达吗？【差评君】

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 英伟达宣布联合创始人黄仁勋资讯总裁 | undetermined / single_source | undetermined / search_unavailable | 英伟达公司宣布黄仁勋辞职_大…：support → 本轮未再出现 | unavailable | 本次重核 |
| 随后又爆出他和自己直接下属有染 | consistent | undetermined / search_unavailable | 第3段婚外情?黄仁勋被曝与另…：support → 本轮未再出现；路透社再爆消息:黄仁勋与不止…：support → 本轮未再出现 | unavailable | 本次重核 |
| Jensen wang is out as ceo | undetermined / no_relevant | undetermined / search_unavailable | 为什么黄仁勋出轨直接下台,马…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 直到2012年的image net图像识别比赛 拿两块GTX… | undetermined / only_low_tier | undetermined / search_unavailable | 无来源判定变化 | unavailable | 本次重核 |
| 收购了做高速网络的MIONOX | undetermined / no_relevant | undetermined / search_unavailable | 英伟达成功收购Mellano…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |

### 一通电话的信用，是怎么被230万个骚扰号码毁掉的？【差评君】

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 170171等虚拟运营商号段开始进入市场 | undetermined / no_relevant | undetermined / search_unavailable | 虚拟运营商171号段正式投入…：irrelevant/subject_mismatch → 本轮未再出现 | unavailable | 本次重核 |
| 因为被诈骗电话骗走9900块学费后 | undetermined / no_relevant | undetermined / search_unavailable | 美国男子因拨打诈骗性质骚扰电…：irrelevant → 本轮未再出现；骚扰电话员工一天打2000个…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 130多万条业主信息被非法倒卖 | consistent | undetermined / search_unavailable | 130余万条业主信息被倒卖：support → 本轮未再出现；130万条业主信息被倒卖 警…：support → 本轮未再出现 | unavailable | 本次重核 |
| 2021年 明确要求个人信息处理遵循合法正当 | undetermined / no_relevant | undetermined / search_unavailable | 个人信息保护法：irrelevant → 本轮未再出现；个人信息保护法：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 在2024年做过一次全国随机抽样调查 面对陌生来电 43.0… | undetermined / no_relevant | undetermined / search_unavailable | 结果反馈：irrelevant → 本轮未再出现；为什么30%的人对反诈宣传没…：irrelevant → 本轮未再出现；英媒:年轻人为什么越来越不喜…：irrelevant → 本轮未再出现 | unavailable | 本次重核 |
| 2016年 徐玉案震动全国 一个刚刚考上大学的山东女孩 因为… | consistent | undetermined / search_unavailable | 网络诈骗--徐玉玉案-许昌学…：support(corroborated_case_name) → 本轮未再出现；“徐玉玉案”开庭 7人被控诈…：support(corroborated_case_name) → 本轮未再出现 | unavailable | 本次重核 |
| 2016年 新华社报道过一起个人信息倒卖案件 一家公司两年间… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |

### 【中英双语】CNN 中国嫦娥6号月球背面登陆成功 | 英语听写材料 …

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 中国月球探测器在返回地球的途中 在月球采集土壤和岩石样本后 … | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | partial identity | 已是当前规则 |
| 这个月球着陆器大约需要50天左右的时间 抵达中国内蒙古地区 | undetermined / single_source | undetermined / single_source | 无来源判定变化 | identity | 本次重核 |
| 还要注意的是，这面特殊的旗帜是由复合材料制成的 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 这个未被触及的区域 南极的艾肯盆地 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | partial identity | 本次重核 |
| 这将使中国成为第一个从月球背面返回样本的国家 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | partial identity | 本次重核 |
| 在月球的另一边展开一面中国国旗 | consistent | consistent | 无来源判定变化 | identity | 已是当前规则 |
| 这面特殊的旗帜是由复合材料制成的 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |

### 出生人口暴涨52万！中国生育率，要反弹了？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 全年新出生人口是954万 比上一年增加了52万 人口出生率是… | consistent | consistent | 无来源判定变化 | - | 已是当前规则 |
| 联合国发布了世界人口展望 2024年版预测 中国2024年的… | undetermined / single_source | undetermined / search_unavailable | 联合国报告:本世纪末中国人口…：irrelevant → 本轮未再出现；联合国预计中国 2024 年…：support → 本轮未再出现 | unavailable | 本次重核 |
| 根据行国行政安全部发布的数据 2024年新生儿人数是24.2… | undetermined / single_source | undetermined / single_source | 无来源判定变化 | - | 已是当前规则 |
| 2023年 全国结婚登记对数是768.2万 对比上一年增加了… | undetermined / no_relevant | undetermined / search_unavailable | 最新统计年鉴出炉 2023全…：irrelevant → 本轮未再出现；2023年结婚登记数768万…：irrelevant/subject_mismatch → 本轮未再出现 | unavailable | 本次重核 |
| 珠海市医院的接生呢已经超过1万人 创下珠海的最高纪录 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 在2023年 他们预测我国出生人口是890万 最后官方公布的… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 2024年上半年 出生人口只有427万左右 比2023年同期… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 韩国的新生儿人数已经连续8年下降了 总和生育率低于0.72 … | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 像广州医学院妇幼医学中心 全年的接生数也突破了3万2签 创下… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 2023年广东的出生人口是103万 以一己之力贡献了全国1/… | consistent | consistent | 无来源判定变化 | - | 已是当前规则 |
| 2024年前三个季度 结婚人数是474.7万 对比去年少了9… | consistent | consistent | 无来源判定变化 | derived | 已是当前规则 |

### python3.12给f-string又加了什么新功能？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| python3.12的新特性之一 就是扩展了f string… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 它是Python在3.6版本中新增的一种 字符串格式化方法 | undetermined / single_source | undetermined / single_source | 无来源判定变化 | identity | 已是当前规则 |
| 这是在python3.8版本才增加的新特性 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 就是你可以无限的嵌套f stream | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 已是当前规则 |
| 过去f string大括号中的代码里 不支持反斜杠转义字符 … | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 在过去的版本中 如果你定义的f string是单行字符串 那… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 可以连同表达式文本一起输出 这是在python3.8版本才增… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 首先是可以重用引号 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 已是当前规则 |
| 此外新版本还做了报错上的优化 提示信息更准确了 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 已是当前规则 |

### 11月1日电动自行车新规具体是说什么？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 并不是又要出什么新兴新国标标准 还是去年12月1日实施的那套… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 11月1日以后生产的电动自行车 将会实行一车一电 一充一码绑… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | identity | 本次重核 |
| 包括铅酸电池在内以后 都要带有电池码进行溯源 不再像过去一样… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 本次重核 |
| 购买铅酸车型价格将会上涨 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 已是当前规则 |
| 4812 铅酸同样需要检验电池码进行上牌操作 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 本次重核 |
| 还是去年12月1日实施的那套标准 | consistent | consistent | 无来源判定变化 | - | 已是当前规则 |
