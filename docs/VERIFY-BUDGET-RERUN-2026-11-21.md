# 全库核验复跑：跑前 / 跑后逐条状态

时间：2026-11-21T08:24:36.255Z；策略版本 2026-11-21c；每轮最多 3 条断言；数据目录 /Users/liuzy/Desktop/AI-watcher/ignore/temp/e2e-manual-MqGrnv/data/aiwatcher.db（正文补查关闭）；表内「跑后」为当前库状态。
「状态」列（刷新模式）：**当前规则** = 这条结论现在已是当前策略版本；**仍是旧记录** = 还没轮到。

标签（只回述判定依据，不判断对错）：**multi_repost** 判「一致」但支持来源不足 2 个域名（转载存疑）· **derived** 比例由材料算出 · **partial** 有时点/排他说法被降级 · **identity** 靠对象归一/标题补对象 · **conflict** 材料间不一致 · **body** 用了网页正文 · **unavailable** 检索或判断不可用。
已知限制：同一份通报被多家转载时仍按站点去重，独立来源数可能偏高——本表的「一致」档位也要按这条读。

## 汇总

| 项 | 数量 |
| --- | ---: |
| 复核结论 | 37 |
| 本次重核 | 18 |
| 已是当前规则（上一趟重核） | 19 |
| 仍是旧记录 | 0 |
| 新出现支持票 | 4 |
| 整句档位变化 | 15 |

## 补跑说明

背景：首轮全库跑时检索额度用尽（博查 100/100、SearXNG 50/50），27 条结论落成 `search_unavailable`。额度上调到 **博查 1000 / SearXNG 500** 后，对受影响的 7 个视频补跑两趟（每轮最多 3 条断言，进程内屏蔽"已处理字幕"进度、从全部已存字幕重抽）。

结果：37 条相关结论里 **18 条本趟重核、19 条此前已重核**；**4 条新增支持票、15 条档位变化**；库内已无旧策略结论。仍有 13 条保留"检索不可用"——这几句在后续抽取中没有再出现（抽取/选择每轮抽到的句子不同），不是额度问题也不是判定问题，需要那句话被重新抽到才会重算。

「跑前」= 首轮跑完时的库内记录（多数是 `search_unavailable`）；「跑后」= 本次补跑后（经 `--refresh` 按当前库重算，不是运行时的快照）。

## 轮次记账

| 视频 | 轮 | 状态 | 已核 | 剩余旧结论 | 耗时 |
| --- | ---: | --- | ---: | ---: | ---: |
| 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有… | 1 | done | 2 | 3 | 6s |
| 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有… | 2 | done | 1 | 3 | 3s |
| 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有… | 3 | done | 1 | 3 | 3s |
| 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有… | 4 | done | 2 | 3 | 6s |
| 全网唯一：震惊全国的南大碎尸案分析推演 | 1 | done | 3 | 2 | 9s |
| 全网唯一：震惊全国的南大碎尸案分析推演 | 2 | done | 2 | 1 | 6s |
| 全网唯一：震惊全国的南大碎尸案分析推演 | 3 | done | 1 | 0 | 3s |
| 香烟，是如何让全人类一步步上瘾的？ | 1 | done | 3 | 1 | 9s |
| 香烟，是如何让全人类一步步上瘾的？ | 2 | done | 1 | 1 | 3s |
| 香烟，是如何让全人类一步步上瘾的？ | 3 | done | 1 | 1 | 3s |
| 香烟，是如何让全人类一步步上瘾的？ | 4 | done | 3 | 1 | 9s |
| 霉味，腥味，锈味……自来水的怪味是哪来的？为… | 1 | done | 3 | 2 | 9s |
| 霉味，腥味，锈味……自来水的怪味是哪来的？为… | 2 | done | 1 | 2 | 3s |
| 霉味，腥味，锈味……自来水的怪味是哪来的？为… | 3 | no_claims | 0 | 2 | 1s |
| 没有了黄仁勋的英伟达，还会是那个英伟达吗？【… | 1 | done | 3 | 3 | 8s |
| 没有了黄仁勋的英伟达，还会是那个英伟达吗？【… | 2 | done | 1 | 3 | 3s |
| 没有了黄仁勋的英伟达，还会是那个英伟达吗？【… | 3 | done | 3 | 3 | 9s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 1 | done | 3 | 6 | 6s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 2 | done | 3 | 5 | 9s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 3 | done | 2 | 4 | 6s |
| 一通电话的信用，是怎么被230万个骚扰号码毁… | 4 | done | 3 | 4 | 6s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 1 | done | 3 | 9 | 9s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 2 | done | 1 | 8 | 3s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 3 | done | 3 | 6 | 6s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 4 | done | 3 | 6 | 6s |

## 逐条对照

### 四川宿舍斩首案！只因嫌上铺唱歌难听？真相没有这么简单？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 50多刀引球砍断头颅滚落 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 其中卢小青和小唐两个人不只是老乡 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 早上六点就会起床 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |

### 全网唯一：震惊全国的南大碎尸案分析推演

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 那天南京的日落是下午5.17分 | undetermined / search_unavailable | undetermined / only_low_tier | 无来源判定变化 | unavailable | 当前规则 |
| 17号18号下雪 | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 南京市公安局在扬子晚报登出悬赏通告 | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |

### 香烟，是如何让全人类一步步上瘾的？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 却在全世界拥有12亿信徒 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 每年他们还会为你献上数百万条生命 | undetermined / search_unavailable | undetermined / single_source | 无来源判定变化 | identity | 当前规则 |
| 你是1万多年前生活在美洲大陆上的印第安人 | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |

### 霉味，腥味，锈味……自来水的怪味是哪来的？为啥中国人不直接喝自来水？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 有的大厂还会多加一道臭氧消毒 不过残留物会让你沾染一丢丢难闻… | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 大量矿物质渗入体内 所以你天生就带有苦咸的味道 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 你体内的钙镁离子一个华丽变身 结丹期其实你除了难喝了点 并不… | undetermined / search_unavailable | undetermined / only_low_tier | 无来源判定变化 | unavailable | 当前规则 |

### 没有了黄仁勋的英伟达，还会是那个英伟达吗？【差评君】

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 英伟达宣布联合创始人黄仁勋资讯总裁 | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 随后又爆出他和自己直接下属有染 | undetermined / search_unavailable | undetermined / single_source | 无来源判定变化 | - | 当前规则 |
| Jensen wang is out as ceo | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 直到2012年的image net图像识别比赛 拿两块GTX… | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 收购了做高速网络的MIONOX | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |

### 一通电话的信用，是怎么被230万个骚扰号码毁掉的？【差评君】

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 170171等虚拟运营商号段开始进入市场 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 因为被诈骗电话骗走9900块学费后 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 130多万条业主信息被非法倒卖 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 2021年 明确要求个人信息处理遵循合法正当 | undetermined / search_unavailable | undetermined / search_unavailable | 无来源判定变化 | unavailable | 当前规则 |
| 在2024年做过一次全国随机抽样调查 面对陌生来电 43.0… | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 2016年 徐玉案震动全国 一个刚刚考上大学的山东女孩 因为… | undetermined / search_unavailable | undetermined / single_source | 无来源判定变化 | identity | 当前规则 |
| 2016年 新华社报道过一起个人信息倒卖案件 一家公司两年间… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | unavailable | 当前规则 |
| 36.17%会选择不理会 等电话自动挂断 | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |

### 出生人口暴涨52万！中国生育率，要反弹了？

| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 全年新出生人口是954万 比上一年增加了52万 人口出生率是… | consistent | consistent | 无来源判定变化 | - | 当前规则 |
| 联合国发布了世界人口展望 2024年版预测 中国2024年的… | undetermined / search_unavailable | undetermined / single_source | 无来源判定变化 | - | 当前规则 |
| 根据行国行政安全部发布的数据 2024年新生儿人数是24.2… | undetermined / single_source | undetermined / single_source | 无来源判定变化 | - | 当前规则 |
| 2023年 全国结婚登记对数是768.2万 对比上一年增加了… | undetermined / search_unavailable | undetermined / conflict_unclear | 无来源判定变化 | - | 当前规则 |
| 珠海市医院的接生呢已经超过1万人 创下珠海的最高纪录 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 在2023年 他们预测我国出生人口是890万 最后官方公布的… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 2024年上半年 出生人口只有427万左右 比2023年同期… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 韩国的新生儿人数已经连续8年下降了 总和生育率低于0.72 … | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 像广州医学院妇幼医学中心 全年的接生数也突破了3万2签 创下… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
| 2023年广东的出生人口是103万 以一己之力贡献了全国1/… | consistent | undetermined / single_source | 广东：2023年出生人口10…：support → irrelevant/subject_mismatch | - | 当前规则 |
| 2024年前三个季度 结婚人数是474.7万 对比去年少了9… | consistent | consistent | 无来源判定变化 | derived | 当前规则 |
| 在2023年 他们预测我国出生人口是890万 最后官方公布的… | undetermined / search_unavailable | undetermined / no_relevant | 无来源判定变化 | - | 当前规则 |
