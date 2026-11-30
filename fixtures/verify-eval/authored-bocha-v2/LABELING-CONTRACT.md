# 标注契约（holdout 双盲 / dev 单标）

你是**独立标注员**。你只能使用本包提供的材料：锁定断言、上下文（视频标题 + 字幕窗口）、冻结检索候选的标题/摘要、以及 `bodies/<url_sha1>.json` 冻结正文。
**不得使用外部搜索、不得凭自身先验补全材料里没有的事实**；材料不足就判 `unverifiable` / 建议 `abstain`。

## 0. 输入包

`labels/packages/<pkg>/tasks.jsonl`：一行一个任务（case × claim × snapshot），含
`task_key`、`case_id`、`title`、`claim_id`、`claim_text`、`context_mode`、`context`、`snapshot_id`、`candidates[]`、`bodies[]`、`input_version`。
`labels/packages/<pkg>/bodies/<url_sha1>.json`：候选页冻结正文（`ok`、`paragraphs`）。

包内**没有** `expected_truth`、`must_abstain`、`gap`、`scoring_only`、`gold.jsonl`，也不会给你别的标注员的输出。

## 1. 产出文件一：立场标注 `labels/<标注员>-<pkg>.jsonl`（**立场文件放 labels/，裁定文件放 verdicts/**）

每个候选一条：

```json
{"label_id":"<annotator>-<task_key>-<entry_index>","annotator":"holdout-a","case_id":"…","input_version":"（照抄任务行）",
 "claim_id":"C1","claim_text":"…","snapshot_id":"S-…","entry_index":3,"evidence":"search_snippet",
 "stance":"support|contradict|irrelevant|unverifiable","quote":"（support/contradict 必填，逐字复制）",
 "coverage":["subject","time","metric","unit"],"source_role":"primary|report|reference",
 "independent_group":"（同稿转载/同一原件填相同组名）"}
```

规则：
- `quote` 必须是该候选 `title/snippet/summary` 或对应 `bodies` 段落里的**逐字连续子串**（校验器会逐字比对，改写必挂）。
- `evidence` 写 `search_snippet`（引文来自标题/摘要）或 `web_body`（来自冻结正文）。
- 主体、时点、版本、统计口径、发布阶段四者都一致才算 `support`/`contradict`；只覆盖一部分写 `unverifiable` 并在 `gap` 说明。
- `independent_group`：同一篇稿件的转载、同一份通报的多个转载站点，必须填同一个组名（计票时按组去重）。
- 材料不足时补 `gap`：`{"decisive_gap":"缺哪一条决定性材料","why_not_refutable":"为什么现有材料既不能支持也不能反驳"}`。

## 2. 产出文件二：双模式推荐裁定 `verdicts/<标注员>-<pkg>-verdicts.jsonl`

> **必须放在 `verdicts/` 而不是 `labels/`**：入库校验器会把 `labels/*.jsonl` 全部当成立场标注扫描，裁定文件放错位置会让 500+ 行报 `stance undefined`。

每个任务一条：

```json
{"case_id":"…","claim_id":"C1","snapshot_id":"S-…","snippet":"true|false|abstain","body":"true|false|abstain",
 "gap":{"decisive_gap":"…","why_not_refutable":"…"},"annotator":"holdout-a"}
```

- `snippet`：只看标题/摘要时能否判定。
- `body`：允许读冻结正文后能否判定。正文 `ok:false` 视同没有正文。
- `context_mode="truncated"` 的任务：按 ±1 行裁断后的上下文判（主体已丢失 → `abstain`）。
- 判 `abstain` 必须给 `gap`。

## 3. 纪律

- holdout 包两人背靠背独立标（互不可见），分歧由裁决员处理；dev 包单人标，难例与 20% 由复核员抽查。
- 不得修改 `tasks.jsonl` 与 `bodies/`；只写你自己的两个 jsonl。
- 交回时报告：任务数、各 stance 计数、`abstain` 题数、你认为需要裁决的题（列出 task_key）。