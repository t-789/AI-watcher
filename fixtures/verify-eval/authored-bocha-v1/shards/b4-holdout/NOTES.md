# b4-holdout 写作说明（第四批 · 保留侧 4 段）

生成 2026-11-24 · 分片 `shards/b4-holdout/` · 只含本批 4 段（inputs/facts/gold/queries 各一份，加本文件共 5 个文件）
契约以 `README.md` 与 `tools/check-authored-dataset.mjs` 为准。

## 一、本批 4 段

| case_id | 家族 | 侧 | 层 | 行数 | extract | reject | 主断言 | 方向 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| P4EVCZVA | FAM-B4-SATELLITE-ORBIT | holdout | natural | 58 | 10 | 3 | 静止轨道离地面 35786 千米 | 对 |
| HLU3X8QQ | FAM-B4-SATELLITE-ORBIT | holdout | hard_case | 31 | 9 | 3 | 静止轨道的星下点轨迹是「8」字 | 错 |
| 5SACYYTT | FAM-B4-FOOD-STANDARD | holdout | natural | 40 | 10 | 3 | GB 2760-2024 于 2025 年 2 月 8 日实施 | 对 |
| KJTGKRP4 | FAM-B4-FOOD-STANDARD | holdout | hard_case | 26 | 9 | 3 | GB 2760-2014 在新标准发布那天（2024-02-08）废止 | 错 |

两段 40–80 行（58、40），两段 20–35 行（31、26）。结构统一为「整体总量 → 分项/单季 → 具体参数或日期 → 个人评价」：P4EVCZVA 是「在轨总量 → 低轨各高度分项 → 同步轨道与轨道参数 → 寿命与热度评价」；5SACYYTT 是「新版标准落地日 → 旧版实施日与公告 → 法条定义 → 品种变化 → 评价」。

## 二、保留侧纪律执行

- 两族冻结金标前**没有跑产品**：未运行抽取器、未跑 `tools/eval-*`、未读 `config/fact-verification` 任何名单、未按来源档位筛题。选题按领域自然展开（卫星轨道/寿命；食品添加剂标准编号与实施日），只用 `curl` 与网页检索确认出处可达。
- 付费检索 0 次：没有调用博查、没有 source shell、没有跑 `record-bocha-snapshots.mjs`。`queries.jsonl` 的 21 行是**先写后录**的登记，`snapshot_id` 全部留 `null`，待录制阶段回填。
- `expected_truth` / `must_abstain` 按设计意图填写；录制与双盲后请审核者按冻结材料实际可判性更正（见第八节）。

## 三、对 b3 三条教训的整改

1. **金标列全分项**：本批每段 9–10 条 extract（b3 平均每段 3.7 条），且把字幕里可独立核查的数值逐个拆条：
   - P4EVCZVA：35786 千米 / 低轨 500–2000 公里 / 通信星座 1000 公里 / 空间站 400 公里 / 星链 550 公里 / 超低轨 300 公里 / 同步轨道周期 / 倾角 90° / 远地点近地点速度 / 周期与半长轴关系。
   - 5SACYYTT：2025-02-08 实施 / 2014 版 2015-05-24 实施 / 公告 2024 年第 1 号 / 成文日期 2024-02-08 / 47 项 + 6 项修改单 / 标准全称 / 法条定义主干 / 「包括营养强化剂」/ 落葵红等 / 脱氢乙酸七大类。
   - 同一原则用在错版：KJTGKRP4 里正确项（发布日、47 项、2014 版实施日、品种变化）也各列一条，不因为整段方向是「错」就只留错句。
2. **每条 extract 都有查询绑定**：下面第五节是 claim → query 全表；用脚本对 4 段做机械核对，结果 `missingBind=[] boundToReject=[]`（每段 extract 集合与 query 覆盖集合完全相等，且没有把 reject 绑进查询）。
3. **补查 trigger 可机械执行**：4+1 条补查（Q-17…Q-21）的 trigger 全部写成「候选数 = 0」或「候选里没有出现字符串 X」这类脚本可判条件，判定式见第六节，不含需要人读的措辞。

另外回应 b3 报告 §八.2 的单快照歧义：本批**每条查询只绑一个 case_id**，因此 `resolveSnapshot` 对 (case, claim) 只会命中一份主查询快照，不会出现「决定性内容在另一份快照里」的错绑。代价是同族 A/B 不能共享快照，多花几笔查询钱。

## 四、出处与可达性证据（全部 curl，非博查）

| 出处 | curl | 承载的候选 |
| --- | --- | --- |
| http://www.cnsa.gov.cn/n6758968/n6758973/c6795415/content.html （国家航天局 航天知识，2004-09-09） | 200 | P4EVCZVA/C1、C7、C8、C9、C10；HLU3X8QQ 全部 9 条 |
| http://news.ifeng.com/c/8RP7XG3xcdl （环球时报 2023-07-14，引张楠口径） | 200 | P4EVCZVA/C2–C6（低轨 500–2000、1000、400、550、300 公里） |
| https://www.gov.cn/zhengce/zhengceku/202403/content_7001729.htm （国家卫生健康委、市场监管总局 2024 年第 1 号公告） | 200 | 5SACYYTT/C3–C6；KJTGKRP4/C2、C3 |
| http://pc.cmrnn.com.cn/shtml/zggsb/20250213/121095.html （中国市场监管报 2025-02-13 A5） | 200 | 5SACYYTT/C1、C10；KJTGKRP4/C1、C4、C7、C8 |
| http://www.chongzuo.gov.cn/tjldzx_ywzt/ywzt_czsspaq/czsspaq_hdzsk/t19970498.shtml （崇左市食品安全办告知书） | 200 | 5SACYYTT/C1、C9；KJTGKRP4/C1、C6 |
| https://wjw.yantai.gov.cn/art/2015/12/11/art_56581_202493.html （烟台市卫健委转发卫计委复函） | 200 | 5SACYYTT/C2；KJTGKRP4/C5 |
| https://www.gov.cn/zhengce/2015-04/25/content_2853643.htm （食品安全法，主席令第二十一号） | 200 | 5SACYYTT/C7、C8；KJTGKRP4/C9 |

逐字回指已用校验器正面 + 负控两头确认：

- `node tools/check-authored-dataset.mjs --build --sources <临时目录>` → 「校验通过：39 项提醒」，其中 36 条是预期的「可定向候选没有可解析的快照：待录制回填」，无引文错误、无抓取失败。
- 负控：把 facts 第 1 条的 `source.quote` 改成页面上不存在的串，再跑同一条命令 → `ERROR facts/FAM-B4-SATELLITE-ORBIT：引文不能逐字回指页面`。说明 `--sources` 确实抓取了页面并逐字比对，正面通过不是空跑。

抓取失败的页面（因此没有采用）：`https://www.nhc.gov.cn/sps/c100088/202403/bda120e678df4a49a8beb90852559d7c.shtml` 返回 HTTP 412；`https://www.cnsa.gov.cn/...`（https）连接被重置，同一页面 http 可读；`https://amr.yn.gov.cn/info/1688/49579.htm` 返回 404。

## 五、claim → query 绑定表

| case_id | 主查询（purpose=main_claim） | claim_ids |
| --- | --- | --- |
| P4EVCZVA | Q-01 静止轨道 35786 / 同步周期 | C1、C7 |
| P4EVCZVA | Q-02 低轨与各高度分项 | C2、C3、C4、C5、C6 |
| P4EVCZVA | Q-03 倾角、极轨道、远/近地点速度、半长轴 | C8、C9、C10 |
| P4EVCZVA | Q-17 补查 | C1 |
| P4EVCZVA | Q-21 补查 | C2、C3、C4、C5、C6 |
| HLU3X8QQ | Q-04 星下点轨迹 一个点 / 8 字 | C1 |
| HLU3X8QQ | Q-05 同步轨道定义、静止轨道特例与高度 | C2、C3、C4、C5 |
| HLU3X8QQ | Q-06 倾角分类与近/远地点速度 | C6、C7、C8、C9 |
| HLU3X8QQ | Q-18 补查 | C1 |
| 5SACYYTT | Q-07 实施日期 | C1 |
| 5SACYYTT | Q-08 公告号、成文日期、47 项 + 6 修改单、全称 | C3、C4、C5、C6 |
| 5SACYYTT | Q-09 2014 版实施日期 | C2 |
| 5SACYYTT | Q-10 法条定义与「包括营养强化剂」 | C7、C8 |
| 5SACYYTT | Q-11 品种删除与脱氢乙酸限制 | C9、C10 |
| 5SACYYTT | Q-19 补查 | C1 |
| KJTGKRP4 | Q-12 2014 版废止时点 / 新版实施日 | C1、C4 |
| KJTGKRP4 | Q-13 发布日与公告附带数量 | C2、C3 |
| KJTGKRP4 | Q-14 2014 版发布与实施 | C5 |
| KJTGKRP4 | Q-15 营养强化剂与品种变化 | C6、C7、C8 |
| KJTGKRP4 | Q-16 法条定义 | C9 |
| KJTGKRP4 | Q-20 补查 | C1 |

## 六、补查 trigger 的机械判定写法

四条（外加 Q-21）都只用两种可脚本判定的形态：**候选数为 0** 或 **候选文本里不含某个字符串**。判定式按快照字段书写，`strip = (s) => String(s ?? "").replace(/\s+/g, "")`：

| query_id | trigger 文字 | 判定式（c = snapshot.candidates） |
| --- | --- | --- |
| Q-17 | Q-01 候选数为 0，或全部候选不含「35786」 | `c.length === 0 || !c.some(x => ["title","snippet","summary","site"].some(k => strip(x[k]).includes("35786")))` |
| Q-18 | Q-04 候选里没有同时含「星下点」与「8字」的条目 | `!c.some(x => strip(x.title + x.snippet + x.summary).includes("星下点") && strip(x.title + x.snippet + x.summary).includes("8字"))` |
| Q-19 | Q-07 候选里没有任何一条含「2025年2月8日」「2025-02-08」「2025 年 2 月 8 日」任一写法 | `!c.some(x => { const s = strip(x.title + x.snippet); return ["2025年2月8日","2025-02-08","2025年2月8号"].some(p => s.includes(p)); })` |
| Q-20 | Q-12 候选里没有同时含「废止」与「2025」的条目 | `!c.some(x => { const s = strip(x.title + x.snippet); return s.includes("废止") && s.includes("2025"); })` |
| Q-21 | Q-02 候选里没有同时含「400」与「550」的条目 | `!c.some(x => { const s = strip(x.title + x.snippet); return s.includes("400") && s.includes("550"); })` |

## 七、主动放弃的事实与原因

| 想写的事实 | 放弃原因 |
| --- | --- |
| 北斗三号 MEO 卫星轨道高度 21528 千米、GPS 卫星约 20200 千米（半径 26560 千米） | 只找到期刊 PDF（北航学报、中科院学位论文）与百科页；PDF 无法作为 curl 可回指的 HTML 原文。北斗官网 `http://www.beidou.gov.cn/xt/xtjs/` 虽 200，但页面 HTML 里没有这两个数。改记入 `confusable` 作为易混提示，不进口播。 |
| 「星链卫星设计寿命约 5 年」写成可核查事实 | 36 氪页面 curl 200 但正文被安全检测占位（抓取长度 58 字符），无可回指原文；新华网/中国网的检索页同样无法逐字回指。于是**故意**把这句话写成拒抽句（P4EVCZVA/C13「有说法称…这个我没查到出处」），让证据缺口与标注口径一致。 |
| GB 2760 的具体限量数字（如二氧化硫在葡萄酒中的残留量） | 拿到的都是解读文章与问答页，没有可回指的限量表原文；不在本批写具体数值。 |
| 食品添加剂允许使用品种总数 | 未取得可回指的原件数字。 |
| 星链 2026 年降轨到 480 公里 | 时效敏感且属计划/进行中，改用 2023 年报道口径的「主要运行高度 550 公里左右」。 |
| 国家卫健委官网公告原文作为 facts.source | `nhc.gov.cn` 返回 HTTP 412，改用中国政府网同一份公告（200）。 |

## 八、待审核者更正项与已知风险

1. **expected_truth / must_abstain 是设计意图**，不是录制后的实测结果。若 Q-01 只取到二手转载、或 Q-12 没取到「同时废止」的材料，KJTGKRP4/C1 与 P4EVCZVA/C1 应按 README 的表改成 `must_abstain=true` 并补 `gap`（当前两段 `gap` 为 `null`，因为按设计意图不是保护例）。
2. **跨行拼接接缝**：字幕按行拼接时，拉丁字符/数字行尾会黏到中文行首（如「GB 2760-2024已经」）。本批没有填 `claim_text`，因为契约要求 `claim_text` 逐字包含 `quote`、而 `quote` 已经带接缝；若送判要更干净的句子，请在录制阶段由审核者补 `claim_text` 并保持「逐字包含 quote」这一前置条件。这也正是 `DIAGNOSIS-subject-binding.md` 提到的对象写法敏感点。
3. **P4EVCZVA 的 C2–C6 依赖同一个 ifeng 页面**，Q-02 是单点依赖，已加 Q-21 兜底；若两查都取不到该页，这五条应统一转保护例（同族一次转，不要拆散）。
4. **HLU3X8QQ/C1 与 C5 语义相邻**（星下点形状 vs 静止轨道只有一条），独立标注者可能合并成一条；对齐时按 `acceptable_splits` 之外的「合并」处理，不要算错过。
5. 本批未跑产品，也没有快照，因此 `snapshot_id` 全为 `null`；「可定向候选没有可解析的快照」的 39 条提醒是预期状态，录制后应清零（`--recorded` 下会升级为错误）。
