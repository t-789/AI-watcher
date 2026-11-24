# 诊断：选源/计票按新名单，展示与兼容投影按旧表

2026-11-24 · 试采阶段发现 · 仅诊断，本次不改产品代码

> 更正说明：本文件第一版把方向写反了（当时误判为「计票按旧表」）。以下为逐行读代码后的更正版，证据见文末实测。

## 事实

同一个候选来源在两条链路上被算两次档位：

| 链路 | 依据 | 用途 |
| --- | --- | --- |
| `src/core/fact-sources.js → factSourceFor` | 新名单 `config/fact-verification/tier-{1,2,3}.json`（host + path + title + claim 四类正则） | **决定能否送判（`fact_source.tier < 3`）和计票档位（`counts[stance]["tier" + fact_source.tier]`）** |
| `src/core/sources.js → tierFor` | 旧表 `config/fact-verification/legacy-sources.json`（域名后缀 + 厂商关键词） | 结果里展示的 `tier` 字段、旧四档兼容投影 `verdict` |

代码位置：`src/core/fact-sources.js:173-199`（选源与两个 tier 的赋值）、`src/core/verify.js:269-340`（按 `fact_source.tier` 计票，按 `tier` 做兼容投影）。

## 实测规模

对试采 18 份快照的 111 个去重候选逐个比对两套判档：**84 个（75.7%）不一致**。典型：

| host | 新名单（决定计票） | 旧表（展示） | 实际后果 |
| --- | --- | --- | --- |
| `new.qq.com` | 2 | 3 | 能计票，但报告里显示「tier 3」，看起来像没计票 |
| `finance.eastmoney.com` | 2 | 4 | 能计票 |
| `www.nim.ac.cn` | 3 | 1 | 旧表看着像一级原件，实际进不了判断 |
| `www.iso.org`、`juejin.cn`、`blog.csdn.net` | 3 | 4 | 都进不了判断 |

## 对本次数据集的影响

1. **能计票的条件是新名单的四类正则同时命中**（host + path + title + claim），不是「域名足够权威」。纯域名后缀式的旧表会让 `*.gov.cn` 整片算 tier 1，但新名单对 `gov.cn` 有 path 与 title 约束，`gov.cn/lianbo/...` 这类栏目页只能算 tier 3。这是试采里「GDP、预算」样本判不动的直接原因。
2. **展示档位与计票档位不一致会让出账看起来自相矛盾**：`S3K9WQ2M` 唯一一条支持来源是 `new.qq.com`（新名单 tier 2），核验结果是 `weak_support`，而报告里它显示成 tier 3。
3. 计票本身没有错，错的是两套表并存、读者无从判断哪一套在起作用。

## 建议（不在本次范围）

1. 让「结果里的 tier」直接取 `fact_source.tier`，或在结果里同时保留两个字段并说明用途；现在同名不同义。
2. 若要把旧表收进新名单，需补齐厂商关键词逻辑（`tierFor` 的 `VENDOR_SITES` 判断在断言或查询里出现厂商词时给 tier 1），并跑既有固定判例回归——旧四档兼容投影依赖旧表。
3. 文档侧在 `docs/VERIFY-SPEC.md`「来源与适用条件」中写明：新名单的四类正则是唯一计票依据，旧表只服务兼容投影。

## 证据

- `S3K9WQ2M`（`runs/replay-trial3a.json`）：来源 `new.qq.com` 展示 tier 3、stance support，结论 `weak_support`（`assessment_reason: single_source`）。
- `V7M2XR8K`（`runs/replay-trial3b.json`）：8 条候选无一满足新名单 `< 3`，`assessment_reason: only_low_tier`、`assessment_sources` 为空。
- 111 个候选的两套判档对照见 `runs/` 下的复算脚本输出（见 PR 说明）。
