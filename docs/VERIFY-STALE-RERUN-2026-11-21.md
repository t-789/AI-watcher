# 旧结论批量重核：跑前 / 跑后逐条状态

时间：2026-11-21T07:35:59.914Z；策略版本 2026-11-21c；每轮最多 3 条断言；数据目录 /Users/liuzy/Desktop/AI-watcher/ignore/temp/e2e-manual-MqGrnv/data/aiwatcher.db（正文补查关闭）。
「状态」列：**已重核** = 这条结论已按新规则重算；**仍是旧记录** = 这一轮没排到（或超出轮次上限）。
已知限制：同一份通报被多家转载时仍按站点去重，独立来源数可能偏高——本表的「一致」档位也要按这条读。

## 汇总

| 项 | 数量 |
| --- | ---: |
| 待重核结论 | 27 |
| 已重核 | 27 |
| 仍是旧记录 | 0 |
| 新出现支持票 | 2 |
| 整句档位变化 | 5 |

## 轮次记账

| 视频 | 轮 | 状态 | 已核 | 剩余旧结论 | 耗时 |
| --- | ---: | --- | ---: | ---: | ---: |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 1 | done | 3 | 4 | 3s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 2 | done | 3 | 1 | 3s |
| 【中英双语】CNN 中国嫦娥6号月球背面登陆… | 3 | done | 3 | 0 | 1s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 1 | done | 3 | 2 | 6s |
| 出生人口暴涨52万！中国生育率，要反弹了？ | 2 | done | 3 | 0 | 3s |
| python3.12给f-string又加了… | 1 | done | 3 | 6 | 2s |
| python3.12给f-string又加了… | 2 | done | 3 | 3 | 0s |
| python3.12给f-string又加了… | 3 | done | 3 | 0 | 1s |
| 11月1日电动自行车新规具体是说什么？ | 1 | done | 3 | 3 | 2s |
| 11月1日电动自行车新规具体是说什么？ | 2 | done | 3 | 0 | 4s |

## 逐条对照

### 【中英双语】CNN 中国嫦娥6号月球背面登陆成功 | 英语听写材料 …

| 断言 | 跑前 | 跑后 | 来源变化 | 状态 |
| --- | --- | --- | --- | --- |
| 中国月球探测器在返回地球的途中 在月球采集土壤和岩石样本后 … | undetermined / no_relevant | undetermined / no_relevant | 嫦娥六号月球背面采样返回!_…：irrelevant/subject_mismatch → irrelevant/partial_coverage(cjk_number)；嫦娥六号返回器安全着陆 实现…：irrelevant/subject_mismatch → irrelevant/partial_coverage(cjk_number) | 已重核 |
| 这个月球着陆器大约需要50天左右的时间 抵达中国内蒙古地区 | undetermined / no_relevant | undetermined / single_source | 嫦娥六号,平安回家!_月球_…：irrelevant/scope_unknown(cjk_number) → support(cjk_number) | 已重核 |
| 还要注意的是，这面特殊的旗帜是由复合材料制成的 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 这个未被触及的区域 南极的艾肯盆地 | consistent | undetermined / no_relevant | 嫦娥六号成功着陆!_澎湃号·…：support(cjk_number) → irrelevant/partial_coverage(cjk_number)；嫦娥六号着陆月背南极-艾特肯…：support(cjk_number) → irrelevant/partial_coverage(cjk_number) | 已重核 |
| 这将使中国成为第一个从月球背面返回样本的国家 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 在月球的另一边展开一面中国国旗 | consistent | consistent | 无来源判定变化 | 已重核 |
| 这面特殊的旗帜是由复合材料制成的 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |

### 出生人口暴涨52万！中国生育率，要反弹了？

| 断言 | 跑前 | 跑后 | 来源变化 | 状态 |
| --- | --- | --- | --- | --- |
| 2023年 全国结婚登记对数是768.2万 对比上一年增加了… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 珠海市医院的接生呢已经超过1万人 创下珠海的最高纪录 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 像广州医学院妇幼医学中心 全年的接生数也突破了3万2签 创下… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 2023年广东的出生人口是103万 以一己之力贡献了全国1/… | undetermined / single_source | consistent | 广东：2023年出生人口10…：irrelevant/subject_mismatch → support | 已重核 |
| 2024年前三个季度 结婚人数是474.7万 对比去年少了9… | undetermined / no_relevant | consistent | 今年前三季度中国结婚登记47…：irrelevant/scope_unknown → support；2024年前三季度全国结婚登…：irrelevant/scope_unknown → support；2024年前三季度全国结婚登…：irrelevant/scope_unknown → support(derived_ratio) | 已重核 |

### python3.12给f-string又加了什么新功能？

| 断言 | 跑前 | 跑后 | 来源变化 | 状态 |
| --- | --- | --- | --- | --- |
| python3.12的新特性之一 就是扩展了f string… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 它是Python在3.6版本中新增的一种 字符串格式化方法 | undetermined / single_source | undetermined / single_source | 无来源判定变化 | 已重核 |
| 这是在python3.8版本才增加的新特性 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 就是你可以无限的嵌套f stream | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 过去f string大括号中的代码里 不支持反斜杠转义字符 … | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 在过去的版本中 如果你定义的f string是单行字符串 那… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 可以连同表达式文本一起输出 这是在python3.8版本才增… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 首先是可以重用引号 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 此外新版本还做了报错上的优化 提示信息更准确了 | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |

### 11月1日电动自行车新规具体是说什么？

| 断言 | 跑前 | 跑后 | 来源变化 | 状态 |
| --- | --- | --- | --- | --- |
| 并不是又要出什么新兴新国标标准 还是去年12月1日实施的那套… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 11月1日以后生产的电动自行车 将会实行一车一电 一充一码绑… | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 包括铅酸电池在内以后 都要带有电池码进行溯源 不再像过去一样… | undetermined / only_low_tier | undetermined / only_low_tier | 无来源判定变化 | 已重核 |
| 购买铅酸车型价格将会上涨 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 4812 铅酸同样需要检验电池码进行上牌操作 | undetermined / no_relevant | undetermined / no_relevant | 无来源判定变化 | 已重核 |
| 还是去年12月1日实施的那套标准 | undetermined / single_source | consistent | 2025年12月1日天津广播…：irrelevant/scope_unknown → support | 已重核 |
