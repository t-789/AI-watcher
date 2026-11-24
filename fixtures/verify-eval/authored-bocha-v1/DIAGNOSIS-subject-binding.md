# 诊断：逐字支持的摘要被降级为无关（subject_mismatch）

2026-11-24 · 正式装配第一波回放时发现 · 仅诊断

## 现象

样本 `LACQZW7M`（受控 A/B 的 A 版，断言「全年全国粮食产量 70650 万吨」）的快照 `S-5D2E64F5` 里，8 条候选**全部逐字写出「70650 万吨」**。核验走完整链路后结论是「待补证」，两条送判来源都被标成 `irrelevant`，报告的 `assessment_reason` 是 `no_relevant`。

## 复现与分层证据

1. **模型本身判对**：直接调 `ai.judgeStances`，同一份 claim 与来源，返回 `stance=support`、`quote="2024年全国粮食总产量70650万吨"`、`basis=anchor_in_quote`。
2. **手动跑 select→judge→aggregate**（`selectFactSources` + `judgeStances` + `aggregateFactVerification`，anchors 只给 entity+number）：两条来源 `support`，聚合 `strong_support`，`assessment_counts.support.tier2 = 2`。
3. **走 `createVerifier().run()`**：同样的快照、同样的断言文本，结论变成 `undetermined / no_relevant`，每条来源带 `downgraded: "subject_mismatch"`。

三者输入相同，差别只在**送进 `judgeStances` 的 anchors 集合**：verifier 用 `anchorsOf(claim)`，会带上 `context.entity`、`context.qualifiers`（来自抽取器的对象与年份/条件）以及 `plan.anchors`。锚点越多，`validateStances` 里的 `bindQuote` 越严格，一旦断言里的对象写法与页面措辞有空格或词序差异（本例：断言对象「2024 年全国粮食产量」、页面「2024年全国粮食总产量」），就落到 `subject_mismatch`，逐字支持被当成无关。

## 影响

第一波 48 段回放：28 个方向样本 **0 条定向结论**（22 条 `no_relevant`、17 条 `only_low_tier`、2 条 `no_sources`，含保护例）。其中至少 `LACQZW7M`、`LACQZW7M` 同族的 B 版、以及若干粮食/消费/城镇化的对照样本，材料里明明逐字写着断言数值，仍判「待补证」。

这意味着：**当前配置下「材料不足」被系统性高估**，测试集里「可据材料判对/判错」的配额不是写作问题，而是这条降级规则的问题。

## 建议（不在本次范围）

1. `bindQuote` 的主体绑定应允许「空格差异」与「同义后缀差异」（总产量/产量、人均可支配收入/居民人均可支配收入），或改用「对象词干 + 数值 + 年份」三件同时命中即算绑定，而不是要求对象原串出现在引文里。
2. 降级原因应进 `assessment_reason` 与外显文案：现在只有 `no_relevant`，用户（和评测者）看不出是「材料无关」还是「绑定规则拒了逐字证据」。
3. 修完后需要用本目录的 48 段回放做回归：预期 `LACQZW7M`、`STG58YDH`、`JAC4YV4C` 等组从 `undetermined` 变为支持/反驳。

## 复现材料

- 快照：`snapshots/S-5D2E64F5.json`（8 条候选全含 70650）
- 断言：`gold.jsonl` 中 `LACQZW7M/C1`
- 回放报告：`runs/replay-w1.json`（该例 `undetermined/no_relevant`）
- 对照实验：`/private/tmp/probe-pipeline.mjs`（手动聚合得 `strong_support`）、`/private/tmp/probe-verifier.mjs`（verifier 路径得 `subject_mismatch`）
