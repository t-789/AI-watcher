# v2 制题契约（DeepSeek Harness 分批派发通用规则）

适用目录：`fixtures/verify-eval/authored-bocha-v2/`（下称「目标目录」）。上游规范：[GUIDE-DEEPSEEK-HARNESS-EVAL-V2-2026-11-29.md](../../../verify-design-docs/GUIDE-DEEPSEEK-HARNESS-EVAL-V2-2026-11-29.md)、[TASKS-DEEPSEEK-HARNESS-EVAL-V2-2026-11-29.md](../../../verify-design-docs/TASKS-DEEPSEEK-HARNESS-EVAL-V2-2026-11-29.md)。

## 0. 红线

1. 只写 `shards/<批次目录>/`；**禁止**改目标目录根部的 `facts.jsonl`/`queries.jsonl`/`inputs.jsonl`/`gold.jsonl`/`FAMILY-SPLIT.json`/`*LIST.jsonl`，禁止改 `fixtures/verify-eval/authored-bocha-v1/`、`src/`、`config/`、`tools/`（只读可用）。
2. 每条查询只登记一次，查重靠 `clean_query` 指纹；同一查询换个写法也算新查询，但要说明用途。
3. 事实必须真实：`source.url` 是真实存在的公开页面，`source.quote` 是该页面的逐字原文（可执行 `curl -sL <url> | head` 或搜索引擎结果逐字核对）；**不得凭记忆编 URL 或编引文**。
4. 来源档位不由人判断，由 `src/core/fact-sources.js` 的 `factSourceFor` 决定；需要预判时用 `node tools/v2kit.mjs tiers --snapshot <S-id> --claim "<断言>"`（只读探测）。

## 1. Stage A 产出（两个文件）

### `facts.jsonl`（一个家族一行）

| 字段 | 要求 |
| --- | --- |
| `family_id` | `FAM-<短横大写>`，全库唯一，如 `FAM-B1-STARSHIP-IFT` |
| `domain` | `population_economy` / `tech_product` / `software_version` / `science_metrology` / `public_system` / `space_history` |
| `checked_at` | `YYYY-MM-DD`（今天，2026-11-30） |
| `statement` | 一句可核查的封闭断言：主体 + 时点/版本 + 指标 + 数值 + 单位 |
| `truth` | `true`/`false`/`null`，本批一律给真值 |
| `apply_as_of` | 生效口径，如 `2025-02-28 起（公报发布日）` |
| `source` | `{role, publisher, title, url, published_at, quote, locator}`，七项都非空；`role` ∈ `primary`/`report`/`reference`；`quote` 逐字原文；`locator` 说明在页面哪一节/哪一句 |
| `conditions` | `{subject, time, metric, unit, scope}` 五项都非空；`scope` 写口径边界（口径冲突点写这里） |
| `acceptable_equivalents` | **关键**：断言数值的各种真实写法，必须能被搜索摘要或正文原样包含。建议 4–6 条，覆盖：带千分位 / 不带 / 亿-万换算 / 百分号写法 / 中文口播数字 |
| `confusable` | 数组，每项 `{statement, why}`：同页或同批的易混数字（如分项 vs 总量） |
| `notes` | 补充口径、同页其它数字、为什么选它 |

`acceptable_equivalents` 写不准会导致 `--sources-gate` 报「未逐字命中关键要素」。示例：断言写 `334862 万千瓦`，则写 `["334862万千瓦","334,862万千瓦","33.5亿千瓦","三十三万四千八百六十二万千瓦"]`。

### `queries.raw.jsonl`（每条 `{family_id, query, purpose}`，其余字段由工具补）

- `purpose`：`main_claim`（主查，每家族 1 条必填）或 `supplementary`（补查，需在 `trigger` 字段写触发条件）。
- 查询必须**中性**：含机构名/文件全名/型号 + 指标词，禁止 `辟谣|正确答案|是否属实|真的吗|假的`。
- **实测经验（2026-11-30，本库已验证）**：只写机构名或网址会把结果拉向三档转载站；**把断言里的精确数字/版本号/专名直接写进查询**才稳定命中一档原件。已在本库 145 份快照上验证的写法：
  - `嫦娥六号 月球样品 1935.3 克 交接仪式 2024年6月28日 国家航天局` → `cnsa.gov.cn`
  - `2024年全国研发经费支出36130亿元 比上年增长8.3%` → `gov.cn`
  - `MacBook Air M4 屏幕 13.6英寸 分辨率 2560x1664 500尼特` → `apple.com`
  - `Windows 11 24H2 OS build 26100 release information` → `support.microsoft.com`
  反面案例（2026-11-30 实测）：`Apple 官网 iPhone 16 技术规格 视频播放 时长` 返回 8 条全三档转载；`国家航天局 嫦娥六号 返回器 着陆 时间 月背 采样` 返回 0 条一档。**结论：数字/型号/专名优先，机构名只作补充词。**
- 目标：让博查返回该事实的 **tier-1 官网/机关原件**（或 ≥2 家独立 tier-2 报道）。写法参考：
  - 政策统计：`国家统计局 2024年国民经济和社会发展统计公报 国内生产总值`
  - 型号规格：`Apple 官网 iPhone 16 电池 视频播放 时长 技术规格`
  - 标准定义：`国际计量局 秒 定义 铯133 跃迁频率 SI`
  - 航天参数：`国家航天局 嫦娥六号 返回器 着陆 时间 月背 采样`
- 一条查询只服务一个家族；同一家族至多 2 条（1 主查 + 1 补查）。
- 归一化自检：`node tools/v2kit.mjs normalize-queries <批次目录> shards/<批次目录>/queries.raw.jsonl shards/<批次目录>/queries.jsonl`（自动算 `clean_query`/`fingerprint` 并查重）。

## 2. 领域与可用权威站点（只列常见项，未列出的以 `config/fact-verification/tier-1.json` 为准）

- `space_history`：`cnsa.gov.cn`、`nasa.gov`、`esa.int`、`gov.cn`
- `software_version`：`python.org`、`docs.python.org`、`peps.python.org`、`developer.android.com`、`learn.microsoft.com`、`support.apple.com`
- `tech_product`：`apple.com`、`support.apple.com`、`mi.com`、`consumer.huawei.com`、`samsung.com`、`amd.com`、`intel.com`、`nvidia.com`、`developer.nvidia.com`、`qualcomm.com`
- `science_metrology`：`bipm.org`、`nist.gov`、`nim.ac.cn`、`iso.org`、`ieee.org`
- `public_system`：`gov.cn`、`npc.gov.cn`、`samr.gov.cn`、`openstd.samr.gov.cn`、`nhc.gov.cn`、`mof.gov.cn`、`moe.gov.cn`、`miit.gov.cn`、`pbc.gov.cn`
- `population_economy`：`stats.gov.cn`、`data.stats.gov.cn`、`mof.gov.cn`、`pbc.gov.cn`、`imf.org`、`worldbank.org`、`oecd.org`

> 注意：tier-1 规则多数**限定栏目路径与断言词**（例如 `apple.com` 只在产品页、且上下文提到型号时算一档）。摘要里出现该机构不等于过闸门，最终以 `--sources-gate` 为准。

## 3. 阶段闸门（由调度方执行，写题方只做到自检为止）

```bash
# 归一化 + 逐字查重
node tools/v2kit.mjs normalize-queries <批次目录> shards/<批次目录>/queries.raw.jsonl shards/<批次目录>/queries.jsonl
# 家族字段自检（不改根目录）
node tools/v2kit.mjs facts-lint shards/<批次目录>/facts.jsonl
```

录制与闸门由调度方跑：`node tools/record-bocha-snapshots.mjs --dir fixtures/verify-eval/authored-bocha-v2 --fetch-bodies` → `node tools/check-authored-dataset-v2.mjs --dir fixtures/verify-eval/authored-bocha-v2 --sources-gate`。**未过闸门的家族不得进 Stage B。**

## 4. Stage B 要点（写字幕与金标时）

- `inputs.jsonl`：`case_id` 为 8 位大写字母数字（不含 `I/O/0/1`），`segments` ≥3 行，`t_ms` 严格递增，行内口语中文数字、不加句号、不用 Markdown。
- `gold.jsonl` 候选：`span` 是 Unicode 码点左闭右开区间，拼起来必须**逐字等于** `quote`；`kind` ∈ `extract`/`reject`；extract 必须写 `must_abstain`。
- 主断言候选额外写：`context_mode`（`standard`/`truncated`）、`body_sufficiency`（`snippet_sufficient`/`body_fills_gap`/`insufficient_even_with_body`/`not_applicable`）、`auto_open_target`（布尔，仅 `expected_truth=false` 可为 true）、`policy_version_checked: "2026-11-29a"`。
- 裁定不靠金标：先出 `verdicts/<pkg>-verdicts.jsonl`（`{case_id, claim_id, snapshot_id, snippet, body, gap}`），再合并入清单。
