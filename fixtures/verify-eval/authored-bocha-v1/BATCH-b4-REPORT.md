# 第四批（b4）交付说明

生成时间 2026-11-24T09:03:06.270Z · 全库 90 段

## 一、配额差额（全库）
| 项 | 有 | 目标 | 缺 |
| --- | ---: | ---: | ---: |
| 可判对 | 30 | 60 | 30 |
| 可判错 | 28 | 60 | 32 |
| 必须待补证 | 18 | 30 | 12 |
| 拒抽对照 | 14 | 12 | 超额 2（保留） |

本批 16 段：9 对 · 5 错 · 5 待补证（其中 3 族因「正式过滤后候选为 0」转保护例，见第六节）

## 二、家族划分
| 家族 | 侧 | case_id | 领域 |
| --- | --- | --- | --- |
| FAM-B4-EMPLOYMENT | dev | 4CRAACYN / UPAQTXRG | population_economy |
| FAM-B4-TAX-POLICY | dev | MH4EAYHV / H5LUQKSD | public_system |
| FAM-B4-ANDROID-VERSION | dev | 3KSAVQV7 / MUJT35WD | software_version |
| FAM-B4-VACCINE-STORAGE | dev | HRAAC4W4 / CAQQGZYJ | science_metrology |
| FAM-B4-CURRENCY-RATE | dev | UAACQHNU / RQQX5SGM / AEVY4VVH / 4U3KZWD3 | population_economy |
| FAM-B4-SATELLITE-ORBIT | holdout | P4EVCZVA / HLU3X8QQ | space_history |
| FAM-B4-FOOD-STANDARD | holdout | 5SACYYTT / KJTGKRP4 | public_system |

## 三、哈希
| 文件 | sha256 |
| --- | --- |
| inputs.jsonl | 44e4e13ab2b3ff1a3d0e97a2a84c3bb7b50d90f56f9b7cc62ab3f0ea949aa751 |
| facts.jsonl | 43c5dd5f8ead828e9a420bd11ee1cc1eee791e488a948532d3454146c9e1f764 |
| gold.jsonl | 7b90322f828de1acf01209ee55333b0cd3656b8399997597822d88f299c462f8 |
| queries.jsonl | 57bd15d4e6de01cae9aede3f84d5e83a95f517afd5ceaaa6c302c91818973586 |
| review.jsonl | 8f0d1164a2d35b6bda3e3609111d361b450072c382f6e80879d622177e121837 |
| snapshots/index.json | 0a55bda691c5356433b3326ff7c205507d0a146e18f5cb86b2e8e5d9b8ab8a2e |

## 四、两份独立标注
- 抽取：A 248 条 / B 274 条；两人指同一事实 245 条；金标 165 条，两人都没抽到 2 条。
- 立场：41 条锁定 claim 两人一对一完全覆盖；逐条目立场冲突 64 处；材料不足结论不一致 10 条。

## 五、裁决
41 条 claim：{"true":14,"false":5,"abstain":22}；其中审核者显式覆盖自动规则 2 条（KJTGKRP4/C1、HLU3X8QQ/C2），依据见 runs/adjudicator-rulings.json。

## 六、录制与补查执行账
登记补查 34 条，按可执行触发条件判定成立 18 条并发出，未发 16 条。
本批出现 5 份快照正式候选为 0（疫苗储运、人民币平均汇率、外汇储备等）：原始 14–16 条但过滤后一条不剩，按计划第五节把对应片段转保护例，未强判对错。

## 七、产品评测（只跑开发侧 12 段）
| 项 | 结果 |
| --- | --- |
| 抽取（一对一） | 74/127 = 58.3% |
| 三桶 | 命中金标 74 · 误抽拒抽句 0 · 中性未标注 10 |
| 严格精确率 / 排除误抽后准确率 | 88.1% / 100.0% |
| 主断言进前 3 | 10/12 |
| 固定断言判定 | 应判对 4 → 同向 1、弃判 3；应判错 3 → 同向 0、弃判 3 |
| 保护集 | 5 例全为待补证，误升级 0、自动展开 0；未产出断言 1 例 |
| 端到端 | 1/7 |

第一条强支持出现：AEVY4VVH/C1（人民币中间价 7.1884）拿到 strong_support，是 90 段里第一次出现「强」档定向结论。
