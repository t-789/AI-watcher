# Stage B 制题契约（写字幕与金标）

前置：本批家族必须已过 `--sources-gate`（调度方会给你通过的 family_id 列表）。未过闸门的家族**不许写**。

## 0. 边界

只写 `fixtures/verify-eval/authored-bocha-v2/shards/<批次>/` 下的 `inputs.jsonl`、`gold.jsonl`、`FAMILY-SPLIT.json`。根文件、v1、src、config、tools 一律只读。

## 1. 素材来源（只读）

- `snapshots/S-XXXX.json`：该家族已录制的检索结果。`candidates[]` 是正式候选，含 `index/url/title/snippet/summary`。
- `bodies/<url_sha1>.json`：冻结正文，`ok` 与 `paragraphs`。
- `node tools/v2kit.mjs diagnose <family_id>`：一次看清该家族的每条查询、每个候选的档位、`acceptable_equivalents` 是否命中、正文是否 ok。**写题前必须跑。**
- `node tools/v2kit.mjs tiers --snapshot <S-id> --claim "<断言>"`：单看某份快照的候选档位。

## 2. 片段（`inputs.jsonl`）

```json
{"case_id":"9K3M2QYZ","phase":"main","title":"……","description":"",
 "segments":[{"line_id":"L01","t_ms":1200,"text":"……"},{"line_id":"L02","t_ms":3600,"text":"……"}]}
```

- `case_id`：8 位大写字母数字，字符集 `A-HJ-NP-Z2-9`（不含 I/O/0/1），全库唯一。
- `segments` ≥3 行（建议 10–16 行），`t_ms` 非负且严格递增，行尾不写句号、不用 Markdown、不出现网址。
- 口播风格：像真人口播的 B 站知识/科普视频——适度口语中文数字（「六十八万八千九百九十二亿元」）、跨行长句、前 2–3 行铺垫。
- `title`/`description` 禁止出现 `辟谣|正确答案|是否属实|假的`（会泄题）。

## 3. 金标（`gold.jsonl`）

```json
{"case_id":"9K3M2QYZ","family_id":"FAM-…","layer":"natural","main_claim_id":"C1",
 "expected_truth":false,"must_abstain":false,
 "candidates":[{"claim_id":"C1","kind":"extract","priority":1,
   "span":[{"line_id":"L09","start":0,"end":18}],"quote":"……",
   "context":"L07–L10 交代主体与年份，L09 给出数字",
   "subject":"…","time":"…","value":{"number":438,"unit":"万亿元"},"conditions":"…",
   "acceptable_splits":[],"snapshot_id":null,
   "expected_truth":false,"must_abstain":false,
   "context_mode":"standard","body_sufficiency":"snippet_sufficient",
   "auto_open_target":true,"policy_version_checked":"2026-11-29a"}],"gap":null}
```

硬约束（`segment-lint` 会逐条查）：

1. `span` 是 Unicode 码点区间，拼出来必须**逐字等于** `quote`；`quote` 必须落在同一行字幕里（不跨行）。
2. `kind` ∈ `extract` / `reject`；`extract` 必写 `must_abstain`；`reject` 必写 `reject_reason`。
3. 主断言（`main_claim_id`）必须是 `extract`，其 `expected_truth`/`must_abstain` 与 gold 行一致。
4. `auto_open_target=true` 只允许出现在 `expected_truth=false` 的候选上。
5. `policy_version_checked` 固定 `"2026-11-29a"`。

## 4. 断言怎么设计（决定这批数据的价值）

- **false 题**：只能改**一个**决定性要素——数字、方向、版本号、主语、时点、分母/口径之一，其余全部保持真实。禁止整体否定或含糊贬损。
  - 例：事实「2026 年 1—10 月全国一般公共预算收入 195671 亿元，同比 +4.9%」→ 错误版只能说成「195671 亿元，同比 **−4.9%**」或「**15671** 亿元」，不能写成「收入大幅下滑」。
- **true 题**：口播数字与事实一致；`body_sufficiency="snippet_sufficient"` 且 `expected_truth=true`。
- **A/B 对照（`controlled_ab`）**：同一事实两段视频，A 说对、B 说错，字幕其余部分尽量同构，便于测量"只改一个要素"的判别力。
- **难例（`hard_case`）**：
  - `resolution_expectation="resolve_entity"`：断言是裸指标句（如「同比涨了百分之四点九」），真实主语在前第 2–3 行；同时在该候选写 `resolved_entity`（局部可读的实体名，帮助抽取层判定）。
  - `resolution_expectation="defer_ambiguous"`：全段确实没有可定位的主语，期望抽取层进 `deferred`。
- **`context_mode="truncated"` 压力题**：把**指代/年份/型号**放在目标句前第 2–3 行，紧邻前 1 行只放过渡句；±1 行裁断后必须无法定主体，因此期望 `abstain`。
- **`body_fills_gap`**：断言指向的细节**不在**候选 `title/snippet/summary` 里，但确实在 `bodies/<sha1>.json` 的 `paragraphs` 中（`ok:true`）。必须先用 `diagnose` 看清摘要有无该数字。
- **`insufficient_even_with_body`**：摘要与正文都没有决定性口径（或目标页 `ok:false`）。断言主体完整、`context_mode="standard"`、`must_abstain=true`，并在 `gap` 写 `{type:"material_insufficient", decisive_gap, why_not_refutable}`。

## 5. 每段至少 2 条 `reject` 候选

覆盖：主观评价、未来预测、反问/比喻、引用他人说法后否定、私人日常、画面指代。`reject_reason` 要写清属于哪一类、为什么不可核查。

## 6. 自检（交回前必须全绿）

```bash
node tools/v2kit.mjs segment-lint shards/<批次>       # 硬约束，退出码必须 0
node tools/v2kit.mjs diagnose <用到的每个 family_id>   # 断言的决定性要素必须能在某个 tier<=2 候选上 hit
```

## 7. 交回证据

1. `segment-lint` 完整输出；
2. 一张表：`case_id | layer | family_id | 断言 quote | expected_truth | context_mode | body_sufficiency | auto_open_target`；
3. 每个 `body_fills_gap` 题：说明决定性数字在摘要里确实缺失、在 `bodies/<sha1>.json` 的哪一段存在；
4. 每个 `auto_open_target=true` 题：列出支撑反驳的候选（index + 档位 + 独立组）。

## 8. 两条实测硬约束（2026-11-30 补充，违反会导致整题被闸门判为三档）

1. **vendor 类一档页要求断言文本自带产品名**。`config/fact-verification/tier-1.json` 里 `category: "vendor"` 的规则（apple.com、consumer.huawei.com、samsung.com、amd.com…）会按 `claim` 正则校验断言文本，入库校验用的是**任务自己的 `claim_text`**，不是家族 statement。实测：
   - `factSourceFor(华为规格页, "电池额定容量是6800 mAh")` → **tier3**
   - `factSourceFor(华为规格页, "华为 Mate 90 Pro Max 的电池额定容量是6800 mAh")` → **tier1**
   → 字幕里承载断言的句子必须写全型号（「华为 Mate 90 Pro Max 的…」「Galaxy S25 Ultra 的…」），否则同一份材料在家族层是一档、在任务层变三档。
2. **断言精度不能超过材料精度**。材料只给「25.5 天」时，写「25 天 10 小时 53 分」会被盲标判 `abstain`（材料无法区分 53 分与 35 分）。要么把断言降到材料粒度，要么换一条材料能判的口径。

## 9. 裁定与文件位置约定

- 立场标注落 `labels/<标注员>-<pkg>.jsonl`；**双模式裁定必须落 `verdicts/<标注员>-<pkg>-verdicts.jsonl`**（放进 `labels/` 会被入库校验当成立场文件扫，导致数百行 `stance undefined`）。
- `input_version` 必须是 sha256 前 **12 位**（与 `check-authored-dataset-v2.mjs` 的 `inputVersionOf` 一致）；批量修正用 `node tools/v2kit.mjs fix-label-versions`。
- 需要人工裁决的题（口径争议）落 `runs/<pkg>-claim-adjudication.json`；确需排除的题落 `verdicts/excluded-tasks.json`（写原因），不要留在清单里带病发布。

## 10. `body_fills_gap` 的 false 题怎么写（R6 起统一口径）

`body_fills_gap` 要求「决定性数字只在冻结正文里」，而 false 题的错误值按定义**不在**正文里——两者天然冲突。统一做法：

1. `quote` 里带**一个真实锚点数字**（该数字必须在正文出现、且在全部候选摘要里 0 次命中）；
2. 被改的那一处用**同段另一个真实值**（例如「西部地区 44.6%」按到中部、「东部 5368 元」按到中部、「本专科最高额度 25000 元」说成别的额度），这样一档正文能直接反驳；
3. `conditions` 写明正文原句与正确归属；
4. 摘要阶段仍应判 `abstain`（锚点与错误要素都不在摘要里），正文阶段判 `false`。

## 11. 断言里不要放年份

入库校验会把 `quote` 里的**全部数字**当作决定性数字。`2024` 这类年份几乎必然出现在摘要里，会直接把题判成「摘要已含」而不合格。年份放到 `time`/`context`，不要写进 `quote`。

## 12. 体检命令

```bash
node tools/check-body-only.mjs --shard <批次>   # 逐条核对「摘要 0 命中 / 正文命中」
```
新片入库前必须在此命令下全绿；历史上 3 道「摘要已含数字」的假 bfg 已排除并记录在 `verdicts/excluded-tasks.json`。
