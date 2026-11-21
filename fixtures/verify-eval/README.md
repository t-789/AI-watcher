# 视频内容核验测试集

2026-11-18：已有 **70 条固定用例 + 7 个实现反例探针**。全部为自编模拟输入，`origin=synthetic`。抽取/立场预期标签由 AI 起草，`review.status=draft`，尚未由人独立复核；全部属于开发集，没有独立保留集。不要把它们写成真实视频准确率或已完成人工 gold 标注。

| 文件 | 数量 | 检查内容 |
| --- | ---: | --- |
| `claims.jsonl` | 32 | 抽取：正确/错误数字、单位、条件、相近型号、歧义、观点预测、问句、修辞、跨行/跳转/增量字幕、注入文本 |
| `stances/cases.jsonl` | 24（25 个来源对） | 固定资料：支持、反驳、无关、参数错配、年份/地区/统计口径、部分支持、相关与因果、转述、注入文本 |
| `rules/cases.jsonl` | 14 | 给定独立来源与立场后的确定性四档、故障降级和弹窗资格 |
| `reports/` | 修复前历史报告 | 模型输出、匹配/不匹配、模型名、数据哈希、失败数和逻辑请求数 |

“青岚”“云港”等是虚构对象；立场来源 URL 全用保留域名 `.example`，**没有访问网页，也不是真实公开证据**。立场用例直接送 `judgeStances`，不经域名分级（否则 `.example` 会按设计全落档位 4）。聚合用例显式提供模拟档位，假定来源已独立；不据此宣称检索/去重质量已获验证。真实去重实现另有 `tests/core/sources.test.js`。

## 运行

```bash
# 无网络、无 key：样本校验、确定性聚合、实现缺陷复现
node tools/eval-claims.mjs --check
node tools/eval-verify.mjs --check
node tools/eval-verify.mjs --rules --out /private/tmp/verify-rules.json
node tools/audit-verify.mjs --out /private/tmp/verify-audit.json

# 当前进程已有 DEEPSEEK_API_KEY 时：固定资料 + 真实模型；不会发起检索
node tools/eval-verify.mjs --model --out /private/tmp/verify-legacy.json
node tools/eval-verify.mjs --model --stage claims --strategy agent --out /private/tmp/verify-agent.json
# 小批量冒烟（每个所选阶段最多取前 3 条）
node tools/eval-verify.mjs --model --stage stances --limit 3 --out /private/tmp/verify-smoke.json

# 旧入口仍可用，只评抽取，不经过选择器
node tools/eval-claims.mjs --dir fixtures/verify-eval
```

`eval-verify` 默认仅校验；`--model` 才联网。模型与超时/重试仍使用 `src/server/ai.js`，不读取 shell 配置、不落真实库、不启服务。完整 legacy 本批最多 88 次逻辑调用；agent 抽取最多 64 次。逻辑调用计数不等于实际 HTTP 次数或费用。报告输出 JSON 及同名 `.md`；重复使用同一路径会覆盖旧报告，比较轮次时请另取名字。

退出码：0=所执行检查全部匹配；1=不匹配或输入错误；2=模型运行失败。`audit-verify` 在修复前揭示了 A01–A07 七个实现问题；当前预期全部通过并退出 0，预期断言未反改。常规 `npm test` 包含数据/计分器与 14 个聚合回归，独立探针需另行运行。

`reports/` 保留 2026-11-18 早期修复前的模型/规则/探针结果，供追溯审核证据；其中 audit 红色结果和模型匹配数字不是当前版本的验收结果。当前工程验收见 `docs/HANDOVER.md` 顶部，模型评测没有在护栏修复后重新联网运行。

## 判分与使用限制

- 抽取严格匹配只归一空白与句末标点；采用一对一计数。一个残句不能因为被原句包含就算对，重复输出不能增加命中数。
- 抽取失败仍计入应抽断言的召回分母。观点混入以返回断言为分母；没有输出时比例是 N/A，不算 0% 或准确。
- 严格不匹配并不必然是语义错误。C05 的两型号合句、C27 的转述纠正合句需要人工复核；C24 涉及“常识可跳过”的产品取舍，不能直接算错误提醒。
- `expected_context` 是人工复核提示，目前脚本**不自动评上下文正确性**。抽对文字但猜错对象也可能过文字指标，必须结合 JSON 输出检查。
- 立场评测报告 `support/contradict/irrelevant` 混淆矩阵，故障单列 `unavailable` 并保留分母。正确率是针对固定模拟摘要；没有检索、来源独立性或真实网页质量证据。
- 默认策略是 legacy；agent 在这里只比较初次规划/抽取和选择，**没有运行补查编排**，不能当成完整 A/B/C 检索对照。
- 两种策略共享同一批开发数据且运行时间不同；单次结果存在模型波动，不构成显著性结论。C01/C02 等相关变体不能当完全独立事实估置信区间。

## 人工升级为正式评测

1. 保留当前结果，先由另一位同学独立复核原句/上下文/立场，记录争议和日期；不要查看系统输出后反改答案。
2. 增补真实、稳定事实种子，提供确实打开核对过的公开出处、日期和必要短引文。模拟事实不能用于评价真实搜索命中率。
3. 按对象/事件家族划分开发与保留集，同一事实的变体不得跨组。当前样本都已用于审阅，不应改名为 holdout。
4. 按 `docs/MANUAL-EVALUATION.md` 另做真实 B 站样本：记录实际字幕、门控、检索快照、来源独立性、最终档位和自动提示，分别统计错误提示、漏提示、无法判断和运行失败。

完整问题与改进顺序见 `docs/VERIFY-REVIEW-2026-11-18.md`。

## `evidence-2026-11-21/`：现场证据回放用例

2026-11-21 手工核验冻结成 6 条回归用例（`cases.jsonl`），`origin=field-2026-11-21`。只保留公开材料：视频公开标题与已显示字幕句、公开来源的标题/摘要/URL/站点/日期；已删 content_id、会话与毫秒时间戳。这批是**现场证据**，不是模拟数据，也不是人工 gold：第二标注者工作表见 `docs/ANNOTATION-WORKSHEET-2026-11-21.md`。

- 生成：`node tools/freeze-evidence.mjs`。只读现场库的临时副本（默认输入 `ignore/temp/e2e-manual-MqGrnv/data`，`--from` 可换），join 与算键都用 `git archive HEAD` 那份代码，不受工作区未提交改动影响。同一输入两次运行逐字节一致。
- 字段：`recorded`（库里真实有的：claim 与邻近字幕、检索查询、来源标题/摘要、最终 stance、降级码、subject、scope、档位）、`recorded_conclusions`（ai-cache 里那条立场原样）、`replay_input`（为重跑 `validateStances` 重建的模型输出，`reconstruction=true`）、`expected`（计划表里的期望，只是期望，脚本不自证）。
- 安静默认对照（门控 `not_applicable` 或 `gate_override`）：**缺失，未合成**。门控结论不落库，43 条 `verify_round` 只有 done/no_claims；仅有的 2 条 `gate_override` 结论也没留下当时的门控状态。`cases.jsonl` 末尾的 `kind=coverage_note` 行记录这条缺失，`--check` 读到后跳过该项，不伪造用例。
- 重建边界：ai-cache 的 `v.stances` 是 `validateStances` **之后**的结果（`src/server/ai.js` 写缓存时已降级），被降级来源的 `quote` 为 null，**原始模型引文未落库**。`replay_input` 的引文按确定性规则从来源摘要/标题重建（同时含 recorded.subject 与 recorded.scope.matched 的最短逐字窗口，再扩到句末标点），`--check` 验证它是逐字子串。重建不等于原始模型输出：回放只能说明「同样的录入在 A/B 规则下的差别」，不能说明当时模型究竟引了哪一句。
- 回放：`node tools/eval-evidence.mjs --check` 只校验格式（不联网、不需要 key）；`--stage A` 用 `git archive HEAD` 的规则，`--stage B` 用工作区规则，`--report` 另存 JSON。A 阶段复现现场 6/6（逐来源 stance、降级码、subject、scope 全一致），这是重建正确性的自证；B 阶段与 A 的差异才是修复的实际效果。
- 不要把这 6 条当成准确率样本：样本量、来源独立性与检索命中率都不足以支撑准确率结论。

## `evidence-2026-11-21/pages/`：阶段 C 固定页面（合成页面 + 桩模型）

2026-11-21：`pages/` 下 5 个合成 HTML，配合 `node tools/eval-evidence.mjs --stage C` 跑通「摘要判定 → 读正文 → 重判立场 → 档位聚合」的完整链路。**这些页面是合成的，模型是规则桩，不代表真实博查/真实网页/真实模型效果**；URL 借真实门户域名只为走《来源分级》表，没有访问过任何网站。

| 页面 | 覆盖的情况 | 期望 |
| --- | --- | --- |
| `p1-summary-missing-number.html` | 摘要缺数值，正文有该数值 | 恢复支持（整句仍 `single_source`） |
| `p2-body-also-missing.html` | 正文也没有该数值 | 保留待补证（`no_relevant`） |
| `p3-other-year.html` | 正文属另一年份（2023） | 不得升为支持（`condition_mismatch`） |
| `p4-restricted.html` | 受限页（桩回 403，不真发请求） | 保留待补证，记 `restricted` |
| `p5-repost.html` | 同一份 HTML 由两个域名提供（多站转载同稿） | 同源只算一票（重复来源 1 个，整句 `single_source`） |

页面里的 nav / 评论 / 侧栏 / 脚本是刻意加的噪声：正文抽取要能整块跳过它们，只把正文段落送给模型。

### 哪些是真实现，哪些是桩

- **真实现**：`src/server/search.js` 的 `createPageReader`（协议/端口/公开地址校验 → 抓取 → `htmlToParagraphs` 的完整路径）、`src/server/verifier.js` 的「摘要判定 → 触发补查 → 同源替换 → 聚合 → 落库」编排、`src/core/page-text.js` 的段落定位、`src/server/ai.js` 的 `validateStances` 校验（引文必须逐字出自来源，对象/年份/数值归属按代码规则）。工具里不重写任何抽取或判定逻辑。
- **桩**：`fetchImpl`（只服务 fixtures 页面，404/403 也由它给）、`lookupImpl`（固定返回一个公开地址，不做真实 DNS）、`search.search`（固定结果，不联网）、`ai.judgeStances`（规则桩）、固定时钟。

### 规则桩（固定规则，不按用例调参）

1. **摘要阶段**（来源没有正文段落）：一律 `stance=irrelevant` + `missing=number`。摘要文本仍要出现在与题目相关的来源里，`validateStances` 才会给 `relevant:true`，补查也才可能被触发。
2. **正文阶段**：verifier 用空格把定位到的段落拼起来送模型，桩按空格切回段落；**某一段同时出现断言的全部数值与任一指标名 → `support`（引文取该段原文）**，否则 `irrelevant` + `missing=number`。
3. 桩写出的是「模型原始输出」，随后照旧交给 `validateStances`：p3 的段落数值齐全但写的是 2023 年，桩会说 support，**真实现按 year 锚点判 `condition_mismatch`，因此不会升为支持**。这条是本阶段最有信息量的对照：挡住误支持的是代码规则，不是桩。

限制：桩按空格切段落，所以正文段落自身含半角空格时会被切碎、规则只会更保守地判「无关」（不会误给支持）。

### 运行

```bash
node tools/eval-evidence.mjs --stage C               # 逐例记账 + 计数；退出码与 A/B 一致（0 正常 / 1 期望不符）
node tools/eval-evidence.mjs --stage C --report /private/tmp/stage-c.json   # 另存 JSON
```

输出逐例：「摘要判定 → 补查是否触发 → 读了哪页 → 定位到第几段（含 fixtures 文件与行号）→ 正文判定 → 最终档位」，并统计成功取文页数、失败页与原因、改变立场数、净新增支持（与 `expected` 匹配数）。**每页耗时一律记 N/A**：桩时钟固定，没有真实网络耗时，不编造毫秒数。

两个口径提醒：

- `paragraph_index` 是「文档序第一个选中的段落」，被采信的引文可能来自相邻的那一段（p1 就是这种情形：index 0 是导语段，引文在第 2 段）。报告因此把**引文按逐字匹配单独回指到它自己那一段的行号**，不用 index 冒充引文出处。
- 同一 URL 的正文在一次运行内会被缓存（`createPageReader` 的 LRU），所以「成功取文页数」按补查记账（`body_fetch.ok_pages`）统计，不按请求次数统计。
