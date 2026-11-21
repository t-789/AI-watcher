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
| 人口 954万 | `irrelevant/subject_mismatch`（搜狐摘要） | `support`（**网易**来源） | 判定规则确实放行了这类来源；但这是"新 URL 给出支持"，**不是**搜狐那条 URL 的恢复（同 URL 恢复见 §2 冻结回放与 §4.2）。整句仍只有 1 条独立支持 → `single_source` |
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

## 4. 真实页面复测（2026-11-21 已执行，真模型 + 真检索，B 模式）

环境：`127.0.0.1:3790` + `ignore/temp/e2e-manual-MqGrnv/data`（人工测试库，**不是** `data/`）；模型 deepseek-chat，检索博查。修复前后快照与报告：`ignore/baseline-2026-11-21/realpage-{before,after-full}-*.json`、`realpage-compare-full-*.md`（不进版本控制）。

**复用的一个坑（先记下来）**：只点「重新核验」不够。`force` 只跳过*结论复用*，输入仍是"未处理过的新字幕"，而这些视频 11/21 已全部处理过 → 那一轮抽出的断言几乎不会重现（嫦娥视频直接 `no_claims`）。要拿同样的句子重跑，必须让 `verify_progress` 与历史轮次的 `processed_input_keys` 不参与本轮——本轮做法是进程内用 `createVerifier` 包一层只读的进度视图，从**全部已存字幕**重新抽取，结论仍写回同一个库，便于逐条对照。这条是复用旧库复测的前提，换新库则不存在。

### 4.1 逐来源（真模型输出，按来源 URL 对齐）

| 断言 | 修复前 | 修复后 | 变化 |
| --- | --- | --- | --- |
| 全年新出生人口是954万…6.77‰ | `no_relevant`，搜狐来源 `irrelevant/subject_mismatch` | `single_source`，同题材来源 **`support`**（scope 逐项 matched：中国/2024年/954万/52万/6.77‰） | **恢复**：地域-指标-数值逐项绑定的直接结果 |
| 它是Python在3.6版本中新增的一种字符串格式化方法 | `irrelevant/subject_mismatch`（腾讯「超好用的 f-string」） | **`support`**（`basis: title`，引文逐字同句） | **恢复** |
| 11月1日以后生产的电动自行车 将会实行一车一电 一充一码 | `subject_mismatch` | `scope_unknown`（`basis: policy_specifier`；`scope.unknown: ["一车一池"]`） | 对象门槛已放行，条款字面差异仍不给票 |
| 这个未被触及的区域 南极的艾肯盆地 | `subject_mismatch`（嫦娥六号≠嫦娥6号） | **`support` ×2**（`basis: cjk_number`）→ 整句 `consistent` | 对象归一生效；「未被触及」这层修饰没有被单独核对（见 4.3） |
| 根据行国行政安全部发布的数据 2024年新生儿人数是24.2万… | `single_source`（support） | `single_source`（support） | 回归不变 |
| 其余无关/低档断言 | 不变 | 不变 | 未见新误提醒 |

### 4.2 计数

计数按**证据来源**分列，不混成"恢复 N 条"（审核要求）：

| 计数 | 值 | 说明 |
| --- | ---: | --- |
| 实际重核视频 | 4 条 | 人口 / 嫦娥 / Python / 电动自行车 |
| 模型逻辑请求 | 14 | `cache_hits` 2，失败 0 |
| **同 URL 恢复** | 1 条来源 | Python 3.6：腾讯「超好用的 f-string」在冻结回放与真机重跑里都是同一条 URL，`subject_mismatch` → `support(title)` |
| **新 URL 给出支持** | 1 条来源 | 人口 954万：冻结回放里恢复的是**搜狐**摘要，真机重跑里给出支持的是**新出现的网易**来源（`support`，scope 逐项 matched）——后者只证明"这次运行找到了支持"，**不能**单独证明搜狐判定因修复而改变 |
| **沿用旧记录（本次未重核）** | 8 条断言 | 包含韩国新生儿：逐条表里已标"本次未重核"，不计作真实重跑通过 |
| 对象门槛修复（仍不给票） | 1 条 | 电动自行车「一车一电」`policy_specifier` + `scope.unknown:一车一池` |
| **整句过度支持** | 1 条 | 嫦娥「南极的艾肯盆地」→ `consistent`：两条摘要只能证明落点，都没证明「未被触及」。已按排他性说法修复（见 §4.6），修复前不计作通过 |
| 误提醒（弹窗） | 0 条 | 与"误支持"分开统计：这一条没触发自动弹窗 |

### 4.3 必须说清的三件事

1. **同一个句子不一定被重新抽出**：本轮从全量字幕重跑后，嫦娥主句（"在返回地球的途中…将成为第一个"）没有被再次抽出，因此它的旧记录（`subject_mismatch`，03:29）原样保留——上表里它不在"修复后"之列。旧库复测**不能**保证逐句可对照。
2. **「艾肯盆地」这条要人工定**：代码放行的是模型给出的 `support`（对象归一为同一探测任务、无数值冲突）。但断言里的「未被触及」没有被单独核对——这属于"来源部分覆盖"，现有规则只拦有数值/时点冲突的情形。是否算误支持，需要人工判断；本轮**没有**据此调整规则。
3. **没有截图**：本轮是 API 与库层复测，没有浏览器截图。计划要求的"修复前后来源卡截图"仍需人工在浮层上补。

### 4.6 审核后的三处修复（P1，已补回归）

| 问题 | 原因 | 修法与回归 |
| --- | --- | --- |
| 正确的数字反驳被丢弃（断言 1093 万、来源 954 万、模型给 `contradict`） | 统计绑定只按"支持"设计：断言的值不在材料里就记 `scope_unknown` | `bindStatistic` 接收 `stance`：反驳时断言的值**本就不该**出现，只要同指标同单位出现另一个数值就保留反驳；最终是否提醒仍由独立来源数量决定 |
| 错误数字通过支持校验（断言 54 万、来源 954 万、模型误给 `support`） | 数值按子串查找，`54万` 命中 `954万` | `valueOccurrences` 要求完整数字边界（前后不能续数字/小数点），单位按字面比对（`6.77‰` ≠ `6.77%`） |
| 正文可能被错误署为引文出处 | 重判后无条件写 `evidence: "web_body"`，定位不到引文还会退回第一段 | 只有模型标成正文、且能在选中段落里**逐字**找到的引文才标正文并落段号；否则记 `quote_not_in_body`、保留摘要判定、不计入正文新增支持 |

回归：`tests/core/evidence-match.test.js`（同一组覆盖正确支持 / 正确反驳 / 模型误给支持 + `954万·54万`、`6.77‰·6.77%`）、`tests/server/body-fetch.test.js`（「摘要含引文、正文不含」）。

另加一条**证据覆盖**规则：断言带排他性说法（未被触及/首次/唯一/第一个…）而**引文**里没有指向该对象的同类说法时，只记 `partial_coverage`——嫦娥「未被触及」那条由此从 `consistent` 降为证据不足，并有回归。

**第二轮复核（2026-11-21）又补四条：**

| 问题 | 修法 | 回归 |
| --- | --- | --- |
| 同值也能被判反驳；上一年数值被拿来反驳本年 | `diff=number` 要求引文里出现同对象/同年/同指标/同单位的**另一个**数值 | 数值反驳必须有依据：同值误判、前一年数值都不算反驳 |
| 「全国」把韩国样本误判成中韩冲突 | 「全国」降为弱别名、从所在分句继承国家；本国有明确名字就赢，只有别国才算冲突 | 地域判定：全国从所在分句继承国家，比较报道按引文判断 |
| 标题里的「首次」给另一件事作保 | 排他性说法只看引文，且必须落在提到该对象的同一分句 | 排他性说法只看引文、且要落在同一分句 |
| 旧缓存绕过修复 | 立场提示词 `v14`、结论策略 `2026-11-21a` | 测试库 97 条结论全为旧版本 → 待重核、不自动弹、不复用；立场缓存键含版本，v13 条目不命中 |

**第三轮（2026-11-21 深夜，两张来源卡截图）**——再次升版本：立场提示词 `v15`、`VERIFY.sourcePolicyVersion = 2026-11-21b`。

| 复核发现 | 修法 | 现在的行为 |
| --- | --- | --- |
| 图 1：同比 16.6% 明明能算，却显示「材料缺少 16.6%」 | 支持路径加**可算比例**：同分句两个同单位数值按 `x/(x+y)` 等试算，3% 相对误差内算有据，来源卡给算式 | `support` + `basis: derived_ratio` + 「94.3万 ÷ (94.3万+474.7万) = 16.6%」+「来源统计单位为万对」 |
| 图 2：`context.entity` 是「联合国」（发布方），来源被判对象对不上 | 名字后紧跟发布类动词的实体不进对象锚点 | 不再 `subject_mismatch`，改记缺证据（缺 2023 年比较基数）；来源卡显示「尚缺比较基数（2023 年）」 |
| 图 2 附带：「882 万」被截出「2 万」、「2024年版」对「2024年7」被提示疑似转写 | 转写差异只认**两边都是汉字**的单字差异 | 数字/单位差异记 `unknown`/对不上，不再提示"疑似听错" |
| 地域只看标题：引文写韩国、标题写中国仍给支持 | 地域**分句优先**：「全国」不锁定国家，从材料里唯一的具体国家继承 | 该来源判 `condition_mismatch`（冲突），不再投支持票 |

**第四轮（2026-11-21，图 2 两张来源卡的判定方式）**——版本再升：立场提示词 `v16`、`VERIFY.sourcePolicyVersion = 2026-11-21c`。

| 卡片 | 之前 | 现在 |
| --- | --- | --- |
| 网易「联合国预计中国 2024 年出生人口为 882 万」 | 缺证据（`scope_unknown`） | **支持这句** + 「尚缺比较基数（「20万」）」：主数值 882 万、年份、发布方都对得上，只有"比 2023 年少 20 万"缺基数。整句仍只有 1 条独立支持 → `single_source`（待补证） |
| 财新「联合国报告:本世纪末中国人口降至 6.33 亿」 | 缺证据 | 仍是**缺证据**：这篇讲的是本世纪末总人口，材料里没有 2024 年出生人口，也没有可算的比例——它确实不提供这条断言的证据（要改成"对不上"需要能识别"指标/年份不同"，目前只做到能识别同指标下的冲突） |

另外新增：材料里两个同单位数值算得出比例但与断言不符时记 `ratio_mismatch`（对不上），不再混进"缺证据"；数值匹配允许数字与单位之间有空白（"882 万人"）。

未做（按审核说的"待验"）：多家转载同一份民政部统计仍按站点去重、不按"同一新闻稿"合并，独立来源数可能偏高；这块要动来源独立性模型，未在本轮范围。

**旧结论批量重核（2026-11-21）**：`node tools/reverify-stale.mjs --data-dir <人工测试库> [--content <id 前缀>]...` 按轮把落后版本的结论重跑（每轮 3 条），输出跑前/跑后逐条对照。四个复测视频实测：27 条旧结论 → 10 轮、22 次模型请求，全部重核完成（新出现支持票 2 条、整句档位变化 5 条）；逐条表见 [VERIFY-STALE-RERUN-2026-11-21.md](VERIFY-STALE-RERUN-2026-11-21.md)。其中嫦娥「未被触及」由 `consistent` 降为 `no_relevant`、结婚登记 474.7 万那条由 `no_relevant` 升为 `consistent`（含 `derived_ratio` 来源）。

### 4.4 逐条数据表

完整的「原始 vs 改进后」逐来源数据（查询、来源标题/摘要、立场与降级码、整句结论、正文段落、取文记账）见 [VERIFY-RETEST-DATA-2026-11-21.md](VERIFY-RETEST-DATA-2026-11-21.md)。那一轮 C 模式（正文补查开启）另有两个值得记下的结果：

- 「这将使中国成为**第一个**从月球背面返回样本的国家」被抽出后，着陆报道判 **`partial_coverage`（`basis: cjk_number`）**——计划第 2 步的"时点不一致"规则在真机数据上生效了。
- 真实取文 2 页（财新，447ms / 300ms），都定位到段落，但正文都没有给出可用立场证据 → 改变立场 0。触发率低的原因不是代码，而是 v13 提示词下模型很少给出 `missing`（多数无关来源没有这一步）。

### 4.5 仍待

- 浮层截图（来源立场 + 视频断言档位）各一组；
- C 模式（`VERIFY_FETCH_BODY=1`）在真实网页上的取文成功率与耗时——本轮服务未开该开关；
- 第二标注者对 4.1 的独立复核（工作表见 `ANNOTATION-WORKSHEET-2026-11-21.md`）。

## 5. 复核方式

```bash
npm run check
node tools/eval-evidence.mjs --check
node tools/eval-evidence.mjs --stage A --code-ref c811368   # 修复前代码树（HEAD 已含修复）
node tools/eval-evidence.mjs --stage B                       # 工作区规则
node tools/eval-evidence.mjs --stage C                       # 固定页面版正文补查
```

## 6. 不能据此声称的事

- 不能说误报率下降或核验准确率提高：A→B 的分母是 6 条现场断言 + 固定合成用例且回放输入是重建的；§4 的真机复测只有 4 条视频、13 条断言、14 次模型请求，量级不足以谈比例。
- 不能说正文补查有收益：**真实网页读取链路已跑通**（C 模式实测 2 页：财新 447ms / 300ms，都定位到段落，改变立场 0 条），但**本批尚未观察到新增有效证据**；合成页面 5 例（阶段 C）另计，两者都不能推出收益。
- 阈值、门控、弹窗限额一个没动。
