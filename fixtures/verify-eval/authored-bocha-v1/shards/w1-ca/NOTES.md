# w1-ca 写作说明（6 组受控 A/B，12 段）

分片 `fixtures/verify-eval/authored-bocha-v1/shards/w1-ca`：层 `controlled_ab`，6 组主断言家族、12 段自编片段（每组 A 版对、B 版错）、6 条主查询（每组共享 1 条）。
付费检索 0 次（未调博查、未 source ~/.zshrc、未运行 record-bocha-snapshots.mjs），git 写入 0 次，仓库根目录未产生临时文件（脚本都在 /private/tmp）。
所有 `snapshot_id` 留 `null`，等待录制阶段绑定；`gold.claim_text` 全部不写（默认取 span 拼出的 quote，且 quote 都是字幕里逐字可回指的连续原文）。

## 零、写作前提（与 trial 分片不同，按 README 四条硬规则执行）

计票档位取 `src/core/fact-sources.js → factSourceFor`（新名单 `config/fact-verification/tier-{1,2,3}.json` 的 host+path+title+claim 四类正则），**不是**旧表 `tierFor`。
本分片 6 个事实出处的实际判档，用 `factSourceFor` 逐条跑出来的结果（A 版与 B 版断言都跑过一遍，均为 tier 1）：

| 家族 | 出处 host | 判档 | 触发规则 |
| --- | --- | --- | ---: |
| FAM-AGRI-GRAIN2024 | stats.gov.cn | 1 | `^/sj/(zxfb｜tjgb｜ndsj)` + claim 含「全国」 |
| FAM-POP-CONSUMESCOPE2024 | stats.gov.cn | 1 | 同上 |
| FAM-POP-URBANRATE2024 | stats.gov.cn | 1 | 同上 |
| FAM-PUB-MEDINS2024 | stats.gov.cn | 1 | 同上 |
| FAM-SW-PY313RELEASE | docs.python.org | 1 | `/3/whatsnew` + claim 含「Python」 |
| FAM-TECH-MATE70PRO | consumer.huawei.com | 1 | `/cn/phones/…/specs/` + claim 含「华为/Mate」 |

一处关键修正：`stats.gov.cn` 的 claim 正则要求断言里出现「统计｜全国｜中国｜人口｜产值｜GDP｜普查｜就业｜生产总值」。初稿把断言写成「全年粮食产量 70650 万吨」「城镇化率比上年末提高 0.84 个百分点」「参保人数是十三亿两千六百万出头」，这三条**不含**上述词，实跑落到 tier 3（等于一级原件不计票）。现已分别改为「全年全国粮食产量…」「全国城镇化率…」「全国医保参保人数…」，重跑后 A/B 两版断言都是 tier 1。
另一处实测：`detail.zol.com.cn`、`phone.zol.com.cn` 这类子域**不**命中 tier-2 的 `zol.com.cn`（名单只校验 host 精确相等，无 suffix），仍落 tier 3；真正能计票的科技媒体是 `www.ithome.com`、`sspai.com` 这类精确域名与 `news.cn`、`people.com.cn` 等。

## 一、逐段清单

| case_id | 组/维度 | 家族 / 领域 | 行数 | 期望 | 主断言原句（A 版 / B 版） | 共享查询 |
| --- | --- | --- | ---: | --- | --- | --- |
| LACQZW7M | P1 多指标绑定 | FAM-AGRI-GRAIN2024 / population_economy | 18 | true | 全年全国粮食产量 70650 万吨 | Q-01 |
| STG58YDH | P1 多指标绑定 | 同上 | 18 | false | 全年全国粮食产量 65229 万吨 | Q-01 |
| JAC4YV4C | P2 分母与基期 | FAM-POP-CONSUMESCOPE2024 / population_economy | 17 | true | 全国居民人均消费支出 28227 元 | Q-02 |
| AQXZRQJP | P2 分母与基期 | 同上 | 17 | false | 全国城镇居民人均消费支出 28227 元 | Q-02 |
| QVYZHTAH | P3 百分比与百分点 | FAM-POP-URBANRATE2024 / population_economy | 16 | true | 全国城镇化率比上年末提高 0.84 个百分点 | Q-03 |
| E3K8SPQ5 | P3 百分比与百分点 | 同上 | 16 | false | 全国城镇化率比上年末提高 0.84% | Q-03 |
| UCQYVNTK | P4 单位等价 | FAM-PUB-MEDINS2024 / public_system | 17 | true | 全国医保参保人数十三亿两千六百万出头 | Q-04 |
| AG5RWG4U | P4 单位等价 | 同上 | 17 | false | 全国医保参保人数一亿三千三百万出头 | Q-04 |
| TC4HWVUR | P5 统计期与发布日期 | FAM-SW-PY313RELEASE / software_version | 17 | true | Python 3.13 的发布日期是 2024 年 10 月 7 日 | Q-05 |
| AXZSYDMA | P5 统计期与发布日期 | 同上 | 17 | false | Python 3.13 的发布日期是 2024 年 5 月 8 日 | Q-05 |
| QYZVV7H4 | P6 型号与尺寸 | FAM-TECH-MATE70PRO / tech_product | 17 | true | Mate 70 Pro 的屏幕是 6.9 英寸 | Q-06 |
| VK8WQD3L | P6 型号与尺寸 | 同上 | 17 | false | Mate 70 Pro 的屏幕是 6.7 英寸 | Q-06 |

受控约束逐组核过（脚本比对写盘后的 inputs/gold）：同组两版 **标题相同、行数相同、逐行 t_ms 相同**，**唯一差异行**就是主断言所在行（P5、P6 主断言跨两行，差异行落在该跨度的第二行），其余每行逐字相同；错误版后半段没有任何自我纠正，也没有和本版其他行冲突的数字（例如 P6 的 B 版把两款都说成 6.7 英寸，段内自洽，只与原件冲突）。

## 二、字幕风格

| 组 | 行数 | 行长 最小/中位/最大 | 间隔 最小/中位/最大（秒） | ≥4 秒长停顿 | 行末标点 | 含数字行 |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| P1（LACQZW7M / STG58YDH） | 18 | 6 / 12 / 17 | 1.8 / 2.3 / 4.7 | 2 | 0 | 5 |
| P2（JAC4YV4C / AQXZRQJP） | 17 | 8 / 11 / 20 | 1.9 / 2.3 / 4.5 | 2 | 0 | 1 |
| P3（QVYZHTAH / E3K8SPQ5） | 16 | 8 / 12 / 22 | 1.9 / 2.4 / 4.6 | 3 | 0 | 2 |
| P4（UCQYVNTK / AG5RWG4U） | 17 | 7 / 10 / 18 | 1.9 / 2.25 / 4.6 | 2 | 0 | 0 |
| P5（TC4HWVUR / AXZSYDMA） | 17 | 7 / 12 / 24 | 1.9 / 2.2 / 4.6 | 3 | 0 | 3 |
| P6（QYZVV7H4 / VK8WQD3L） | 17 | 8 / 10 / 19 | 1.9 / 2.25 / 4.5 | 2 | 0 | 3 |

行长中位全部落在 9–14 字（10–12），间隔中位 2.2–2.4 秒、全部落在 1.8–4.7 秒，每组留 2–3 处 4 秒以上的自然停顿；行末无句号/逗号/问号，无 Markdown，保留「所以」「要是」「至于」「反正」「其实」这类口语接续与指代。P4 一段没有数字（参保人数整句用中文数词说出来），P2 只有一处数字，用来避免每段都像念表格。

## 三、事实与出处（每条都 curl 打开过，引文用校验器同一条抓取管线逐字回指）

| 家族 | role | 出处 URL | HTTP | 该出处计票档位 | 逐字引文 |
| --- | --- | --- | ---: | ---: | --- |
| FAM-AGRI-GRAIN2024 | primary | https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html | 200 | 1（stats.gov.cn + /sj/zxfb + claim 含「全国」） | 全年粮食产量70650万吨，比上年增加1109万吨 |
| FAM-POP-CONSUMESCOPE2024 | primary | 同上 | 200 | 1 | 全年全国居民人均消费支出28227元，比上年增长5.3% |
| FAM-POP-URBANRATE2024 | primary | 同上 | 200 | 1 | 年末全国常住人口城镇化率为67.00%，比上年末提高0.84个百分点 |
| FAM-PUB-MEDINS2024 | primary | 同上 | 200 | 1 | 参加基本医疗保险人数132638万人 |
| FAM-SW-PY313RELEASE | primary | https://docs.python.org/3/whatsnew/3.13.html | 200 | 1（docs.python.org + /3/whatsnew + claim 含「Python」） | Python 3.13 was released on October 7, 2024. |
| FAM-TECH-MATE70PRO | primary | https://consumer.huawei.com/cn/phones/mate70-pro/specs/ | 200 | 1（厂商页 /cn/phones/…/specs/ + claim 含「Mate」） | 尺寸 6.9 英寸 |

四份统计口径的事实卡都用 2024 年统计公报同一页（逐条引文不同）：粮食 70650 万吨／谷物 65229 万吨、全国居民人均消费支出 28227 元（城镇 34557、农村 19280）、城镇化率 67.00% 与提高 0.84 个百分点、参加基本医疗保险人数 132638 万人。
另外 curl 复核过、只用于易混对照、不作为出处：python.org 的 3.13.0b1 发布页（`Release date: May 8, 2024`，也就是 P5 错误版那个日期）、Mate 70 标准版规格页（`尺寸 6.7 英寸`，P6 错误版那个尺寸）。
`consumer.huawei.com` 的规格页本身不标日期，`published_at` 取该系列发售日 2024-11-26，已在 facts.notes 写明。

## 四、主查询与「决定性要素会不会进标题或摘要」的判断

每组只登记 1 条 `purpose=main_claim`，A/B 共享（`case_ids` 两条）；没有 supplementary，也没有把 alt_query 升级成独立行。查询都写成中文媒体会用的说法，不带域名、不带「辟谣」「正确答案」类标签。

| query_id | 组 | 查询 | 预登记备选（行内 alt_query） |
| --- | --- | --- | --- |
| Q-01 | P1 | 2024年全国粮食产量70650万吨 比上年增加1109万吨 | 国家统计局 2024年粮食产量数据 公告 70650万吨 |
| Q-02 | P2 | 2024年全国居民人均消费支出28227元 城镇 农村 分别多少 | 2024年居民收入和消费支出情况 全国居民人均消费支出 28227 |
| Q-03 | P3 | 2024年末常住人口城镇化率67.00% 比上年末提高0.84个百分点 | 2024年国民经济和社会发展统计公报 常住人口城镇化率 67.00% |
| Q-04 | P4 | 2024年末全国参加基本医疗保险人数132638万人 | 2024年医疗保障事业发展统计公报 基本医疗保险参保人数 13.26亿 |
| Q-05 | P5 | Python 3.13 正式版 发布日期 2024年10月7日 | Python 3.13 released October 7 2024 what's new |
| Q-06 | P6 | 华为 Mate 70 Pro 屏幕尺寸 6.9英寸 规格参数 | HUAWEI Mate 70 Pro 规格参数 屏幕 6.9 英寸 |

判断（README 规则 2：决定性要素要能逐字出现在可计票候选的标题或摘要里，而且要直说）：

1. **P1–P4 走两条腿**：一级原件是统计公报页，该页 `<title>` 是「中华人民共和国2024年国民经济和社会发展统计公报 - 国家统计局」，**标题里没有数字**，所以决定性数字必须靠摘要——查询里已经把那个数字写死（70650 万吨／28227 元／67.00% 与 0.84 个百分点／132638 万人），公报正文里该数字所在的句子就是摘要最可能摘到的区间。第二条腿是 tier-2 媒体（`news.cn`、`people.com.cn`、`xinhuanet.com`、`ithome.com` 等精确域名，单份即可参判并计「倾向」），这类「数据速览」稿的标题惯例正是「2024年全国粮食产量70650万吨」「2024年全国居民人均消费支出28227元」这种把数字写进标题的形式。
2. **P5**：`docs.python.org/3/whatsnew/3.13.html` 的首段第二句就是 `Python 3.13 was released on October 7, 2024.`，是整页最容易被摘要摘到的位置；错误版的 5 月 8 日来自同站 3.13.0b1 发布页。
3. **P6**：`consumer.huawei.com` 规格页「屏幕-尺寸 6.9 英寸」是参数表里的短条目，摘要按查询词截取时容易带出；中文侧可计票的是 `www.ithome.com`、`sspai.com` 这类精确域名（`detail.zol.com.cn` 这类子域只算 tier 3，实测已确认）。

**风险与处理（已按要求判断后仍保留的两处，请录制阶段优先看覆盖表）**：

- P1–P4 的决定性数字在原件标题里没有，若录制后某题的候选标题/摘要里都不含该数字，按规则 2 该例应判为不可用并换题（换题成本计入补位率），不得靠降低判据救活。
- P3 的 B 版与原件的差别只在「个百分」两字（0.84 个百分点 vs 0.84%）。这是本维度要测的东西，但也是本分片最容易被模型判成「同义表达」的一例；若它被判成 support，属于产品漏判，不要改金标。
- P5 的「统计期与发布日期」在软件家族里的落法：预发布批次的日期（3.13.0b1，2024-05-08）被当成正式发布日期。软件版本没有统计期，这里取的是同一结构「数值所属阶段 ≠ 公布/发布日期」，已在 remarks 里写清，若审核认为维度语义不合，可把该组整体挪给 w2-ca 的统计类选题。

## 五、拒抽候选（每段 2 条，逐条写了 reject_reason）

| case_id | 拒抽句 | 理由类型 |
| --- | --- | --- |
| LACQZW7M / STG58YDH | 至于明年还能不能再增产 | 问句 |
| LACQZW7M / STG58YDH | 反正能稳住就不算差 | 评价 |
| JAC4YV4C / AQXZRQJP | 至于明年消费还能不能这么涨 | 问句 |
| JAC4YV4C / AQXZRQJP | 反正花钱这事不好预测 | 评价 |
| QVYZHTAH / E3K8SPQ5 | 所以有人说快到顶了 | 未获背书的转述 |
| QVYZHTAH / E3K8SPQ5 | 要是按户籍人口算会比这个低不少 | 假设 |
| UCQYVNTK / AG5RWG4U | 至于明年缴费标准怎么定 | 问句 |
| UCQYVNTK / AG5RWG4U | 反正我每年都按时缴 | 个人情况，公开材料无法核验 |
| TC4HWVUR / AXZSYDMA | 至于生产环境要不要跟进 | 问句 |
| TC4HWVUR / AXZSYDMA | 我的建议是先在小服务上试 | 建议 |
| QYZVV7H4 / VK8WQD3L | 不过这代比上代好看太多了 | 评价 |
| QYZVV7H4 / VK8WQD3L | 要是明年出个小尺寸就好了 | 假设与愿望 |

每组两种拒绝类型不同（问句+评价、转述+假设、建议+问句等），避免同一策略在 6 组里重复。

## 六、主动放弃的事实（因为判断会落在不计票来源上）

1. **GDP：前三季度同比 4.8% vs 全年 5.0%**（原拟做「统计期与发布日期」最正统的落法）。放弃原因：这个维度最后要顺带满足 software_version 领域覆盖；且前三季度 4.8% 与全年 5.0% 在媒体稿里常并列出现，错误版很容易被摘成「两个都对」而判成来源矛盾，不是干净的定向例。
2. **Python 3.13 的安全支持到 2029 年 10 月**（PEP 719 原文 `until October 2029`）。放弃原因：决定性要素只存在英文原件，中文媒体不报，按试采教训（Python 秒定义、节/海里）直接作废。
3. **Windows 10 停止支持日 2025 年 10 月 14 日**。放弃原因：`learn.microsoft.com/en-us/lifecycle/…` 的路径不在新名单 `learn.microsoft.com` 的栏目表内（library｜previous-versions｜dotnet｜cpp｜windows｜sql｜azure｜visualstudio｜archive），实测落 tier 3；能计票的只剩 ithome 转载，不满足「一级原件可定方向」。
4. **国家医保局《2024 年医疗保障事业发展统计快报》13.26 亿人**。放弃原因：`nhsa.gov.cn` 不在两份名单里；改用统计公报同一事实（tier 1，可逐字回指）。P4 的 B 版则按公报原始单位 132638 万人构造。
5. **iPhone 16 Pro 屏幕 6.3 英寸**（Apple 规格页）。放弃原因：与开发基线 F02（iPhone 15 系列电池规格）同厂商同题型，易被判为同族重复；改用华为 Mate 70 / Mate 70 Pro。
6. **政务栏目页与 gov.cn/lianbo/ 类页面**：试采已证明这类页面只算 tier 3，本分片一条都没用。
7. **中关村在线子域参数页**（`detail.zol.com.cn` / `phone.zol.com.cn`）：判档实跑为 tier 3，因此没有把它算进 P6 的计票预期。

## 七、校验输出（本分片，`--sources` 联网复核引文）

```text
目录：…/fixtures/verify-eval/authored-bocha-v1/shards/w1-ca
片段 12（试采 0）· 家族 6 · 快照 0 · 查询 6
层：{"controlled_ab":12} · 方向真值：{"true":6,"false":6,"null":0} · 拒抽 0
缺口：{}
领域：{"population_economy":3,"public_system":1,"software_version":1,"tech_product":1}
WARN  gold/<case>/C1：可定向候选没有可解析的快照（gold 未填、索引也没有唯一绑定）：待录制回填   ×12
WARN  覆盖：当前 12 段（目标 162）。正式装配时用 --strict
校验通过：13 项提醒
```

12 条 WARN 全是「待录制回填」：`snapshots/index.json` 里还没有本分片的查询绑定，属于写作阶段的预期状态；录制后用 `--recorded` 复核。
36 条候选跨度（12 条主断言 + 24 条拒抽）逐条用 `node tools/authoring-span.mjs <case_id> --find "<quote>" --dir fixtures/verify-eval/authored-bocha-v1/shards/w1-ca` 反查，返回的 span 与 gold.jsonl 完全一致（含 P5、P6 两条跨行主断言）。

## 八、留给录制与审核的事项

1. 6 条主查询尚未实发，`snapshot_id` 全为 `null`；录制后先跑 `node tools/source-coverage.mjs` 看决定性要素是否真的落在候选标题/摘要里。
2. P3 的百分点/百分比一组是判定难度最高的一例，盲标时应重点看两人是否都认为「0.84%」与「0.84 个百分点」不同向。
3. P6 的可计票媒体要挑精确域名（`www.ithome.com`、`sspai.com`、`tmtpost.com`），子域不计票。
