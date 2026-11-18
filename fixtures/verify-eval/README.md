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
