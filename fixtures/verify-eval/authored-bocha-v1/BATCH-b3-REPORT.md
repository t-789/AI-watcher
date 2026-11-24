# 第三批（b3）交付说明

生成时间 2026-11-24T08:21:23.255Z · 只统计本批 12 段；全库 74 段

## 一、配额差额（全库）
| 项 | 有 | 目标 | 缺 |
| --- | ---: | ---: | ---: |
| 可判对 | 24 | 60 | 36 |
| 可判错 | 23 | 60 | 37 |
| 必须待补证 | 13 | 30 | 17 |
| 拒抽对照 | 14 | 12 | 超额 2（保留） |

本批 12 段：对 6 · 错 5 · 待补证 1

## 二、家族划分
| 家族 | 侧 | case_id | 领域 |
| --- | --- | --- | --- |
| FAM-B3-ENERGY-MIX | dev | BATCH3AA / BATCH3AB | population_economy |
| FAM-B3-CPU-SPEC | dev | BATCH3BA / BATCH3BB | tech_product |
| FAM-B3-VACCINE-SCHED | dev | BATCH3CA / BATCH3CB | science_metrology |
| FAM-B3-TREASURY-YIELD | dev | BATCH3DA / BATCH3DB | population_economy |
| FAM-B3-LAUNCH-MASS | holdout | BATCH3EA / BATCH3EB | space_history |
| FAM-B3-COPYRIGHT-TERM | holdout | BATCH3FA / BATCH3FB | public_system |

保留侧纪律：冻结金标前不跑产品、不用当前来源名单或抽取器筛题。本批金标已在回放前封存，回放只跑开发侧 8 段。

## 三、哈希
| 文件 | sha256 |
| --- | --- |
| inputs.jsonl | 60308c7be387a8b1b12ecd7dcba78738864a3492c513f4983ace52205e42331e |
| facts.jsonl | f6ad900fc553056449a19ed425e509a81d32755b1dfbe4fb4da7e71dac65f935 |
| gold.jsonl | eacf7e4ddff0a78731b3e487aa3fc475d9051aec8134bc8889b704f829782f9b |
| queries.jsonl | 3fc59637676c5d1d606936174f258f499ed4c329298d05973e1f03e58ed686fe |
| review.jsonl | aa7ced01536ae3152604f2e3060a48b69c63cd424e93730f33a31dc794acf39c |
| snapshots/index.json | 67d35fa81d5318fc923bf28e918749d173457827f6d83026467f95f2ae4fa6c4 |

## 四、两份独立标注
- 抽取阶段（只看标题与字幕）：span-a 130 条 extract / span-b 105 条；两人指同一事实 108 条；金标 44 条全部被至少一人命中，两人都没漏。
- 立场阶段（同一锁定清单、同一快照、同一来源条目）：stance-a 181 行 / stance-b 261 行；34 条 claim 一对一完全对齐（仅 A 有 0、仅 B 有 0）；逐条目立场冲突 15 处；材料不足结论不一致 0 条。

## 五、裁决
34 条 claim 裁决分布：{"true":18,"abstain":10,"false":5,"disputed":1}
规则：两人都判材料不足→待补证；两人都不判不足且方向一致→对/错；其余→交审核。逐条见 runs/b3-claim-adjudication.json。
主断言落地：6 对 / 5 错 / 1 待补证（BATCH3AB：快照只有 2023 年公报而断言是 2024 年，两人一致判不足）。

## 六、补查执行账
登记补查 12 条，按各自触发条件判定成立 6 条并发出，其余 6 条未发出；逐条见 runs/b3-supplementary-triggers.json。
偏差：判定用「候选里是否出现 trigger 点名的数字」做机械检查，两条（b3-holdout/Q-08 的 68、b3-holdout/Q-11 的 2021年6月1日）确实在候选里出现过；若人工复核认为应发，属未发而应发。

## 七、产品评测（只跑开发侧 8 段）
| 项 | 结果 |
| --- | --- |
| 抽取（一对一） | 31/34 = 91.2% |
| 精确率 | 58.5%（返回 53 条） |
| 主断言进前 3 | 7/8 |
| 固定断言判定 | 应判对 4 → 同向 0、弃判 4；应判错 3 → 同向 0、弃判 3 |
| 端到端 | 0/7 |

结论：写作与抽取这一半已达标（召回 91.2%、精确率 58.5%、主断言 7/8 进前 3），判定这一半仍被产品质量挡住（24 次判定里 15 次 only_low_tier、8 次 no_relevant），与 DIAGNOSIS-subject-binding.md 记录的降级问题一致。

## 八、本批发现的两个数据集问题
1. 金标粒度远粗于独立标注（金标 44 条 vs 两人 105–130 条）：评分须按「命中金标 / 命中拒抽句 / 中性未标注」三桶报，不能把合理多抽算误报。
2. 单快照绑定有歧义：BA C3、BB C2/C3 的决定性内容在同 case 的另一份快照里，两名标注者都按 clean_query 主题绑定，结果判成材料不足。下一批应在锁定清单里写死 claim→snapshot 映射。
