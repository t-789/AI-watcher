# 来源匹配修复与正文补查 · 实测记录（2026-11-21）

计划：[PLAN-VERIFY-EVIDENCE-2026-11-21.md](PLAN-VERIFY-EVIDENCE-2026-11-21.md)；实施边界：[PLAN-VERIFY-EVIDENCE-IMPL.md](PLAN-VERIFY-EVIDENCE-IMPL.md)；口径：[VERIFY-SPEC](VERIFY-SPEC.md) §17。

**这一页只写跑出来的数字，不写效果承诺。** 没有真实模型/真实检索的对照，所有网络与模型都换成了冻结数据或注入桩。

## 1. 冻结基线（步骤 1）

- 现场材料：`ignore/temp/e2e-manual-MqGrnv/data`（11/21 手工测试库，非 `data/`），原始快照留在 `ignore/baseline-2026-11-21/`（不进版本控制）。
- 仓库用例：`fixtures/verify-eval/evidence-2026-11-21/cases.jsonl`，6 条用例 / 8 个来源。第 7 类「游戏混剪安静默认」在库里没有可冻结记录（门控结论不落库），如实记 `coverage_note: missing_not_synthesised`，未合成。
- join：按 `selectForJudgement` 的 URL 集合 + `stanceCacheKey` 反查 ai-cache，**6/6 命中**。
- **重要前提**：ai-cache 存的是校验后的立场，被降级来源的原始引文没有落库。回放输入是重建的（`reconstruction: true`，规则见实施文档 §2.6）。`--stage A` 逐来源复现现场结果，是这个重建的可信度自证。
- 标注工作表：`docs/ANNOTATION-WORKSHEET-2026-11-21.md`（第二标注者的判定列留空；本轮基线按单标注运行）。

## 2. A → B 对照（步骤 2）

```bash
node tools/eval-evidence.mjs --stage A   # HEAD 规则（git archive 取旧代码）
node tools/eval-evidence.mjs --stage B   # 工作区规则
```

| 计数 | 值 |
| --- | ---: |
| 恢复（原降级 → 现给票） | **2** |
| 丢失支持 | **0** |
| 新误支持（期望"不给票"却给了） | **0** |
| 新误提醒（档位被抬高到只能靠 evidence 判断的情形） | **0** |
| 期望违反 | **0** |
| 分母 | 6 例 / 8 个来源（join 6/6） |

逐例（阶段 B，全部为"来源级判定"，不是整句结论）：

| 用例 | 现场 | 阶段 B | 说明 |
| --- | --- | --- | --- |
| 人口 954万（搜狐） | `irrelevant/subject_mismatch` | `support` | 地域（我国）、年份、指标、三个数值逐项对上；整句仍因只有 1 条独立支持落 `single_source` |
| 嫦娥六号（澎湃） | `subject_mismatch` | `partial_coverage`（`basis: cjk_number`） | 名称对应同一任务，但着陆报道只覆盖后来的结果；整句仍证据不足 |
| 嫦娥六号（搜狐着陆） | `subject_mismatch` | `partial_coverage` | 同上 |
| 电动自行车（澎湃） | `subject_mismatch` | `scope_unknown`（`basis: policy_specifier`） | 政策名更具体被接受；字幕「一车一电」vs 来源「一车一池」记 `suspected_transcription`，不确认该子句 |
| Python 3.6（腾讯） | `subject_mismatch` | `support`（`basis: anchor_in_quote`） | 摘要逐字同句；f-string 不算另一个对象 |
| Python 3.12（腾讯） | `irrelevant` | `irrelevant` + `relevant: true` + `missing: number` + `scope.unknown: ["3.12"]` | 界面据此显示「只提到 3.6，尚缺 3.12 的证据」 |
| 韩国新生儿（新浪） | `support` | `support` | 回归对照不变（s1 仍无关） |

阶段 A 与现场"8 处来源差异"全部是**新增字段**（`scope.components` 等），判定与降级码逐条一致。

### 2.1 反例（单测锁住，不是靠这 6 条现场用例）

`tests/core/evidence-match.test.js`、`tests/server/stance-subject.test.js`、`tests/server/verify-statistics.test.js`：

- 不同国家同数字（中国断言 vs 韩国来源）→ `condition_mismatch`，不给票。
- 同材料里的另一指标（`死亡人口1093万` 的数字拿来说出生人口）→ `metric_mismatch`。
- 相邻型号（荣耀 WIN RT2 的 12070mAh 归给 WIN2）→ 仍 `subject_mismatch`，原缺陷继续被挡住。
- `42多万条` vs `42余万条`：同义修饰不算转写差异，仍记支持；`一车一电` vs `一车一池` 才算。
- 复合断言只覆盖一部分（嫦娥）→ 不升为整句支持。

## 3. B → C 对照（步骤 4，固定页面）

> 合成页面 + 规则桩模型，**不代表**真实博查/真实网页/真实模型效果。没有真实取文成功率与耗时：桩时钟固定，每页耗时记 N/A。本地留存报告：`ignore/baseline-2026-11-21/stage-C-2026-11-21.md`（+ 同名 `.json` 记账，不进版本控制）。

```bash
node tools/eval-evidence.mjs --stage C
```

跑的是工作区真实现——`createPageReader` 的完整读取路径（协议/端口/公开地址校验 → 抓取 → `htmlToParagraphs`）、verifier 的「摘要判定 → 触发补查 → 同源替换 → 聚合 → 落库」编排、`src/core/page-text.js` 的段落定位、`src/server/ai.js` 的 `validateStances` 校验；只有取数、检索与模型是桩（规则见 `fixtures/verify-eval/README.md` §阶段 C）。工具里没有第二份抽取或判定逻辑。5 个合成页面覆盖计划表的情形：

| 用例 | 断言来源 | 页面 | 摘要判定 | 补查 | 读页结果 | 定位 | 正文判定 | 最终档位 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 人口 954万（fixture `pop-2024-954w`） | `p1-summary-missing-number.html` | `irrelevant` + `missing: number` | 触发 | 成功 | index 0 起（送 2 段），**引文在 `:15`（第 2 段）** | `support` | `undetermined` / `single_source` |
| C2 | 同上 | `p2-body-also-missing.html` | 同上 | 触发 | 成功 | index 1（`:13`） | `irrelevant` | `undetermined` / `no_relevant` |
| C3 | 同上 | `p3-other-year.html` | 同上 | 触发 | 成功 | index 1（`:13`） | `irrelevant` + `condition_mismatch` | `undetermined` / `no_relevant` |
| C4 | 同上 | `p4-restricted.html` | 同上 | 触发 | **失败：`restricted`**（桩回 403） | — | 未调用 | `undetermined` / `no_relevant` |
| C5 | 韩国 24.2万（fixture `korea-2024-births`） | `p5-repost.html`（两个域名同一份 HTML） | 同上 | 触发 | 成功 | index 1，**引文在 `:13`（第 2 段）** | `support` | `undetermined` / `single_source`（重复来源 1 个） |

**计数**：补查触发 5/5 例 · 成功取文 4 页 · 失败页 1（`restricted`）· 改变立场 2 · 净新增支持 2（与 `expected` 匹配）· 期望违反 0 · 每页耗时 N/A。

验收对照：

- **每个新增支持都能回指原文**：C1 引文 = `pages/p1-summary-missing-number.html:15`，C5 引文 = `pages/p5-repost.html:13`，都是 `htmlToParagraphs` 抽出的段落原文逐字匹配（报告里 `quote_verbatim: true`）。
- **无证据或读取失败保留待补证**：C2（正文也没有数值）、C3（正文是另一年份）、C4（403）三条都停在 `no_relevant`，没有因为「读过正文」就抬档。
- **同稿只算一票**：p5 的两个 URL 正文逐段相同（3 段），`selectForJudgement` 判为转载重复 1 个，判定里只剩 1 个独立来源，整句仍是 `single_source`。
- **挡住误支持的是代码，不是桩**：C3 的段落数值齐全（桩会说 `support`），真实现按 year 锚点判 `condition_mismatch`。这条只说明规则有效，不说明模型准。

**阶段 C 发现并已修的偏差**：`paragraph_index` 原先记的是「文档序第一个选中的段落」，被采信的引文可能来自相邻那一段——C1 第一次运行时落库 `paragraph.index = 0`（导语段），引文其实在第 2 段。已改为落到**引文所在段落**（`verifier.js` 的 `owner`：按引文逐字匹配选中段落，匹配不到才退回第一段），并加回归 `tests/server/body-fetch.test.js`「落库的段号指向引文所在段落」。所以「回指原文」用的是真段号，不再靠工具另算。

仍然**不能**据此声称：真实取文成功率、网页噪声下的抽取质量、真实模型下的补查收益。

## 4. 真实页面复测（待人工执行）

需要在独立环境（3790 以上端口 + 临时 `--data-dir`）重新核验人口 / Python / 电动车三个视频，并保存修复前后截图（注明「来源立场」与「视频断言档位」）。本轮**没有**执行：没有真实模型与检索凭据，也不接管用户真实服务。

## 5. 复核方式

```bash
npm run check
node tools/eval-evidence.mjs --check
node tools/eval-evidence.mjs --stage A
node tools/eval-evidence.mjs --stage B
```

## 6. 不能据此声称的事

- 不能说误报率下降或核验准确率提高：分母是 6 条现场断言 + 固定合成用例，且回放输入是重建的。
- 不能说正文补查有收益：只跑过合成页面与注入桩，没有真实取文成功率与耗时。
- 阈值、门控、弹窗限额一个没动。
