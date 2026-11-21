# 来源匹配修复与正文补查 · 实施计划（2026-11-21）

依据 `docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md`。本文只记录**实施边界与接缝契约**，验收数据在 `docs/PLAN-VERIFY-EVIDENCE-RESULTS.md`（实测后填写）。计划里的现场观察来自 11/21 手工核验，原始材料已冻结到 `ignore/baseline-2026-11-21/`（不进版本控制）。

## 0. 已定决策

| 决策 | 结论 | 依据 |
| --- | --- | --- |
| 本轮范围 | 计划 4 步全做；正文补查**默认关闭**（`VERIFY_FETCH_BODY` 开关） | 用户 2026-11-21 选择 |
| 基线材料 | `ignore/temp/e2e-manual-MqGrnv/data`（11/21 手工测试库，非 `data/`） | 用户 2026-11-21 选择 |
| 第二标注者 | 本轮只出标注工作表；基线按单标注运行，分歧列留空待填 | 用户 2026-11-21 选择 |
| 仓库用例 | 只放公开来源的标题/摘要/URL 或等价合成文本；用户侧材料留 `ignore/` | AGENTS.md 隐私约束 |

## 1. 步骤与文件边界

| 步 | 内容 | 主文件 |
| --- | --- | --- |
| 1 | 冻结基线：断言、邻近字幕、实际查询、交模型的标题与截断摘要、档位、原始立场、降级码、最终档位；逐例回放 | `tools/freeze-evidence.mjs`、`tools/eval-evidence.mjs`、`fixtures/verify-eval/evidence-2026-11-21/` |
| 2 | 修来源匹配：`bindQuote` 与 `validateStances` | `src/core/claim-context.js`、`src/server/ai.js` |
| 3 | 判据展示：来源卡四类 + 缺字段兼容 | `src/core/verify-text.js`、`extension/content/verify-panel.js` |
| 4 | 正文补查（可选证据类型） | `src/core/page-text.js`（新）、`src/server/search.js`、`src/server/verifier.js`、`src/server/ai.js` |

## 2. 接缝契约（下游都按这一节实现）

### 2.1 每个来源的判定对象（`result.sources[i]`）

沿用现有字段，**只做兼容增补**：

| 字段 | 含义 | 变化 |
| --- | --- | --- |
| `stance` | `support` / `contradict` / `irrelevant` | 不变 |
| `quote` | 逐字摘自该来源标题/摘要/正文段落 | 不变 |
| `subject` | 引文讲的对象，逐字取自引文 | 不变 |
| `diff` | 只在 contradict 时：`number`/`time`/`scope`/`other` | 不变 |
| `downgraded` | 源降级码（见 2.2） | 新增两个码 |
| `scope` | `{matched:[], mismatched:[], unknown:[]}`，条件（年份/地区/指标/单位）逐项状态 | **新增分项**：`components`（可缺省） |
| `basis` | 别名依据（`title` / `corroborated_case_name` / 新增 `anchor_in_quote`、`cjk_number`、`policy_specifier`） | 新增取值 |
| `evidence` | `search_snippet`（缺省）/ `web_body` | 新增 |
| `paragraph` | `evidence=web_body` 时：`{index, url, published_at, fetched_at, clause}`；**`index` 是引文所在段落**，不是定位排序第一的邻段 | 新增 |

### 2.2 降级码 → 用户看到的四类

| 用户文案 | 判定 |
| --- | --- |
| 支持这句 | `stance=support` 且无 `downgraded` |
| 与这句有出入 | `stance=contradict` |
| 对象或条件对不上 | `downgraded ∈ {subject_mismatch, quote_subject_mismatch, ambiguous_subject, condition_mismatch, value_mismatch, metric_mismatch}` |
| 题目相关，缺少对应证据 | `downgraded ∈ {scope_unknown, partial_coverage, evidence_conflict}`，或 `scope.unknown` 非空 |
| 当前材料不足 | 以上都不成立（模型只给了笼统 irrelevant），展示实际参与判断的短摘要 |

`downgraded` 新增：`metric_mismatch`（数值属于同一材料里的**另一指标**）、`scope_unknown`（对象对得上但要求的条件/数值没出现）、`partial_coverage`（来源讲的是后来的结果）、`evidence_conflict`（摘要与正文矛盾）。旧记录缺 `evidence`/`paragraph` 时按 `search_snippet` 渲染；缺 `scope` 时整块不渲染。

### 2.3 模型输出（`ai.js` `validateStances` 的唯一合法形状）

```json
{"stances":[{"source_id":"s1","stance":"support|contradict|irrelevant","quote":"逐字","subject":"逐字","diff":null,"missing":"number|date|condition|metric|null"}]}
```

`missing` 只用于**判断是否值得补查正文**，不参与档位；且只有代码自己的相关性检查通过（断言对象或指标出现在该来源标题+摘要里）时才采信，否则丢弃。

### 2.4 正文补查模块契约

```js
// src/core/page-text.js —— 纯函数：无 I/O、不读时钟、无 console
export function htmlToParagraphs(html) // -> [{index, text}]（去导航/评论/脚本，保留正文段落，有界）
export function locateParagraphs(paragraphs, { anchors, numbers, metric }) // -> [{index, score, reasons}]，取 1–2 段

// src/server/search.js —— 唯一网络出口
export function createPageReader({ fetchImpl, lookupImpl, now, limits }) // -> { read(url) }
// read -> { ok, reason, url, final_url, bytes, paragraphs, published_at, fetched_at, elapsed_ms }
// 限制：仅匿名 HTTP(S) HTML；正文上限、跳转上限、超时；DNS 先验证再固定连接地址，每次跳转重新验证
// reason ∈ {blocked, restricted, too_large, not_html, timeout, unreachable, redirect_limit, empty}
```

选取与预算（试验值，落 `constants.js` 并可被 deps 覆盖）：每条断言最多 1 个来源、每轮最多 2 页、偏好原始发布机构与更高档位；同一 URL 在缓存有效期内复用；`VERIFY_FETCH_BODY` 默认关闭。

### 2.5 判定与去重

- 同一来源的摘要、正文、转载**只算一票**：正文重判**替换**该来源的摘要判定（`evidence=web_body`），不新增来源。
- 正文与摘要矛盾时：保留两条判定痕迹，记 `evidence_conflict`，该来源按「有出入但证据不一致」处理，不据此给整句结论。
- 立场缓存键加入证据类型、实际文本摘要值与策略版本（`evidencePolicyVersion`）。

### 2.6 回放的一个前提（实测后补记）

`ai.js` 的 `judgeStances` 缓存的是 `validateStances` **之后的**结果（`ai.js:516-519`），被降级来源的 `quote` 在落库与缓存里都是 `null`，**原始模型引文找不回来**。因此 A→B 回放的输入分两层：

- `recorded`：库里真实记录（最终立场、降级码、subject、scope、来源标题/摘要/URL、断言与上下文）——这一层是现场数据。
- `replay_input`（`reconstruction: true`）：为能重跑校验而按**确定性规则**重建的模型输出（有降级码的来源按 support 侧回放；引文取来源原文里包含 subject 的最长逐字跨度）。

重建不等于原始模型输出，结论只到"判据是否按预期改变"，不到"模型是否判对了"。`--stage A` 能逐来源复现现场结果，是这套重建的可信度自证。

## 3. 验收

```bash
node tools/eval-evidence.mjs --stage A        # 现行规则回放（git worktree 取 HEAD 版本）
node tools/eval-evidence.mjs --stage B        # 修复后回放
node tools/eval-evidence.mjs --stage C        # 固定页面 + 正文补查
npm run check
```

报告必须给出：恢复数、新误支持数、新误提醒数、分母；C 另报成功取文页数、改变立场数、人工认可的净新增判定、每页耗时。**未经人工复核前不得写成准确率提升。**

## 4. 不改的东西

- 四档结论定义与阈值（`aggregateVerdict`）、门控、弹窗限额、来源分级去重——除正文补查的"同源一票"外一律不动。
- 外部请求仍只有两个出口（`ai.js` / `search.js`）；不用 Google 系检索；不读用户 `data/`；不自验 3789。
