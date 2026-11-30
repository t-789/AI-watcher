# authored-bocha-v2 · Batch 0 迁移记录

生成 2026-11-30 · 来源政策 `2026-11-29a` · 上游任务书 `verify-design-docs/TASKS-DEEPSEEK-HARNESS-EVAL-V2-2026-11-29.md` 之 Batch 0

## 1. 迁移口径

只读读取 `fixtures/verify-eval/authored-bocha-v1/`，未改动其中任何文件。keep-set 由 `node tools/screen-v1-migration.mjs --dir fixtures/verify-eval/authored-bocha-v1` 的逐任务 `ready` / `block_reason` 直接导出，与任务书 §一 的 Batch 0 预计值逐项吻合。

| 来源分类 | 家族 | 处理 |
| --- | ---: | --- |
| `migrate_direct` | 29 | 全部 `ready` 任务迁入 |
| `migrate_partial`（`ready > 0`） | 27 | 只迁任务书“保留任务”；`pending` / `gold_row` / `only_low_tier` / `only_tier3_evidence` / `missing_directional_labels` 一律不迁 |
| `migrate_partial`（`ready = 0`） | 27 | 主集不迁；任务书点名的 10 个 gold-row 家族置 `shards/b0-goldrow-to-label/` |
| `drop_or_redo`（0C） | 16 | 不迁入 v2 |
| `dev` `abstain_control` | 14 段 | 全部原样迁入 |

| 项 | 实测 | 任务书预计 |
| --- | --- | --- |
| 片段 / 家族 | 103 / 56 | — |
| `dev` 抽取（总段/常规/难例/拒抽） | 89 / 52 / 23 / 14 | 89 / 52 / 23 / 14 |
| `holdout` 抽取（总段/常规/难例/拒抽） | 14 / 7 / 7 / 0 | 14 / 7 / 7 / 0 |
| `dev` 核验 true/false/auto_open/保护 | 42 / 24 / 10 / 60 | 42 / 24 / 10 / 60 |
| `holdout` 核验 true/false/auto_open/保护 | 10 / 2 / 1 / 10 | 10 / 2 / 1 / 10 |

## 2. v2 字段补齐规则

- `policy_version_checked`：全部 `extract` 候选与全部核验任务写 `"2026-11-29a"`。
- `context_mode`：`TD77USNA/C1` 为 `truncated`（任务书点名的 dev 压力题样例），其余 `standard`；`KJTGKRP4/C1` 按任务书注记保留 `standard` 供 ±3 行复核。
- `body_sufficiency`：已过摘要实证的定向题 `snippet_sufficient`；保护题与 `abstain_control` `not_applicable`。
- `auto_open_target`：只在任务书标 `ao` 的 `false` 任务上为 `true`，共 11 题（dev 10 / holdout 1），独立性闸门按既有裁决标注复核通过。
- `resolution_expectation`：`TD77USNA/C1`、`KJTGKRP4/C1` 标 `resolve_entity`。

## 3. 两个需要显式记录的迁移判断

1. 抽取层零损失、核验层按 `ready` 裁剪。任务书“剔除任务”指核验任务；`gold.jsonl` 保留该片全部 `extract` / `reject` 候选（980 / 461），因此 v1 已人工复核的抽取素材不丢失。为满足 `main_claim_id` 引用完整性，10 个未过核验闸门的案例其主断言候选仍留在抽取层，但不进 `VERIFICATION-LIST.jsonl`。
2. 零 `ready` 任务的片段整段不迁（如任务书写明“整段移出不迁”的 `MX9ZAZD7`，以及 `ACNHC8UX` 等），其 `inputs` / `gold` / 快照 / 查询一并不迁。

## 4. 冻结正文 `bodies/`

任务书第 5 步只要求 `--bodies-only --dry`，但 `--lists` 的正文模式闸门要求 tier<=2 候选存在 `ok=true` 冻结正文；不冻结则有 34 道定向题报“正文模式定向题缺 tier <= 2 候选或有效冻结正文”。

本机 DNS 为 fake-IP 模式（返回 `198.18.x.x` 保留段），产品 `createPageReader` 的 SSRF 闸门按公开地址校验后一律 `blocked`，这是 v1 从未产出 `bodies/` 的原因。闸门支持注入解析器，故用阿里 DoH（`223.5.5.5` / `dns.alidns.com`）注入 `lookupImpl`，通过产品自身 `freezeBodiesForSnapshots` 完成冻结，未修改 `tools/` 任何文件。

结果：239 条目标 URL 全部实抓，`ok=true` 200 条，失败 39 条，失败原因逐条见 `BODY-FREEZE-LEDGER.md`，未伪造正文。

## 5. 已确认处置：FAM-B3-VACCINE-SCHED 两题

`BATCH3CA/C1`（true）与 `BATCH3CB/C1`（false）共用快照 `S-3432636C`：其唯一 tier<=2 候选 `https://www.ft.gov.cn/public/118323028/1258944175.html` 在 2026-11-30 复核时返回 HTTP 404（v1 录制时该页尚在），其余 7 条候选均为三档站，正文不可得。

经用户确认，采用“保留两题、正文模式标记为不评估”：`expected_snippet` 保持裁决值，`expected_body` 置 `null`、`body_sufficiency` 置 `not_applicable`，任务行写 `body_mode_note` 说明原因。摘要模式仍按冻结快照判定，两题继续可用。

## 6. 自检闸门

```bash
node tools/record-bocha-snapshots.mjs --dir fixtures/verify-eval/authored-bocha-v2 --bodies-only --dry   # 目标 239 · 复用 239 · 成功 200 · 失败 39
node tools/check-authored-dataset-v2.mjs --dir fixtures/verify-eval/authored-bocha-v2 --lists            # 退出码 0 · 0 错误 0 提醒
```

`--sources-gate` 面向 Batch 1+ 的 Source-First 新查询，迁移家族已在 v1 走过同口径闸门，本批不重复施加。`--release` 须 Batch 1–6 补齐配额后才可能通过。

## 7. 下一批前置条件

- Stage A 只产出 `shards/b<N>/{facts,queries}.jsonl`；随后需 `node tools/record-bocha-snapshots.mjs --dir fixtures/verify-eval/authored-bocha-v2 --fetch-bodies`，要求 `BOCHA_API_KEY` 与真实出网；fake-IP 环境下正文抓取须走 §4 的 DoH 注入路径。
- `--sources-gate` 退出码 0 后，Stage B 才能写字幕与金标。
- `shards/b0-goldrow-to-label/` 的 10 个 gold-row 家族（17 段）严禁直通 `VERIFICATION-LIST.jsonl`，须补冻正文并走完盲标与代码校验。

## 8. 2026-11-30 事故与恢复（必须记录）

复核时误把 `build-lists` 直接写回根部，`VERIFICATION-LIST.jsonl` 被一次调试运行覆盖成 34 行（原 148 行），`EXTRACTION-LIST.jsonl` 同时被重写。恢复方式：新增 `tools/recover-b0-verdicts.mjs`，从 **v1 只读**重算 Batch 0 的 ready 任务集（`tools/screen-v1-migration.mjs` 导出的 `migrate_direct + migrate_partial` 里 `ready === true` 的任务），逐条取 v1 `VERIFICATION-LIST.jsonl` 的 `expected`/`gap` 作为裁定，落 `verdicts/b0-v1-migration-verdicts.jsonl`；再由 `tools/v2kit.mjs build-lists` 用 v2 输入与快照重建两份清单。

恢复后逐项对齐原账本：`dev = 42 true / 24 false / 60 abstain / 10 auto_open`、`holdout = 10 / 2 / 10 / 1`，合计 148 题、`auto_open_target 11`、`--lists` 退出码 0、`--release` 仍只报 18 项配额缺口（与 Batch 0 交付时一致）。

同时加了防再犯的两道锁：`build-lists` 在「新清单比现有清单短」时默认拒绝写回（需显式 `--force`）；裁定文件不再放 `labels/`（校验器会把它当盲标文件扫），改为 `verdicts/`。

## 9. 正文冻结的可用路径（替换 §4 的一次性做法）

`--fetch-bodies` 在 fake-IP 环境下仍会全部 `blocked`。已固化为 `tools/freeze-bodies.mjs`（只调用产品 `freezeBodiesForSnapshots`，不改 `tools/`、`src/`）：用阿里 DoH 注入 `lookupImpl`，同时提供 `fetchImpl`（`body-freezer.mjs:199` 只有在给了 `fetchImpl` 时才转发 `lookupImpl`）。2026-11-30 在 `/tmp/probe2` 实测 6 条目标 URL：成功 5、失败 1。

## 10. Batch 6（holdout abstain_control）已完成

`shards/b6-holdout/` 产出 7 段：主观评价 `H6ABSTQA`、未来预测 `H6ABSTQB`、反问修辞 `H6ABSTQC`、虚拟假设 `H6ABSTQD`、引用后否定 `H6ABSTQE`、私人不可核对 `H6ABSTQF`、画面实物指代 `H6ABSTQG`；每段 4 条 `reject` 候选（共 28 条）。已在 `FAMILY-SPLIT.json` 登记为 `FAM-HOLDOUT-ABSTAIN-B6`（`side: "holdout"`，无事实家族）。合并后 `holdout` 抽取账：`total 21 / regular 7 / hard_case 7 / abstain_control 7`，`--lists` 仍 0 错。
