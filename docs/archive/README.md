# 文档迁移与历史索引

回到[现行文档索引](../README.md)。原文链接固定到 Git 提交，保留当时的实验条件、结论和未实现项。离线可在仓库用 `git show <提交>:docs/<文件名>` 查看。归档中提及的试验环境、命令和档位以当时版本理解。

## 本轮迁移

| 基线文件 | 去向和处理方式 | 重构前 |
| --- | --- | --- |
| `ARCHITECTURE.md` | [ARCHITECTURE.md](../ARCHITECTURE.md) · 重写模块关系与课程数据结构，统计规则并入推荐观察 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/ARCHITECTURE.md) |
| `BRAINSTORM-WATCH-TOGETHER.md` | [archive/README.md](README.md) · 陪看思路归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/BRAINSTORM-WATCH-TOGETHER.md) |
| `Bocha.md` | [VERIFY-SPEC.md](../VERIFY-SPEC.md) · 保留供应商快照，现行接入见核验规范 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/Bocha.md) |
| `COMPLIANCE.md` | [COMPLIANCE.md](../COMPLIANCE.md) · 保留采集和外发边界。历史协议材料标明日期 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/COMPLIANCE.md) |
| `CONTRACT.md` | [CONTRACT.md](../CONTRACT.md) · 按接口与实体重写，历史字段可回查原文 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/CONTRACT.md) |
| `DATA-DISPLAY-SPEC.md` | [STREAM-ANALYSIS-SPEC.md](../STREAM-ANALYSIS-SPEC.md#事件与依据) · 合并两栏展示 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/DATA-DISPLAY-SPEC.md) |
| `DECISIONS.md` | [archive/README.md](README.md) · 组内历史决定归档，现行定位见项目指令 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/DECISIONS.md) |
| `EVENT-LAYER-SPEC.md` | [STREAM-ANALYSIS-SPEC.md](../STREAM-ANALYSIS-SPEC.md#事件与依据) · 合并事件和结论 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/EVENT-LAYER-SPEC.md) |
| `FACT-EVAL-V1-AGENT.md` | [FACT-EVAL-V1-AGENT.md](../FACT-EVAL-V1-AGENT.md) · 合并到通用指南，原路径保留转介以兼容发布材料 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/FACT-EVAL-V1-AGENT.md) |
| `FACT-EVAL-V1.md` | [FACT-EVAL-V1.md](../FACT-EVAL-V1.md) · 合并运行命令、报告和复现规则 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/FACT-EVAL-V1.md) |
| `FRONTEND_DESIGN_SYSTEM.md` | [FRONTEND_DESIGN_SYSTEM.md](../FRONTEND_DESIGN_SYSTEM.md) · 保留独立前端规范 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/FRONTEND_DESIGN_SYSTEM.md) |
| `HANDOVER.md` | [HANDOVER.md](../HANDOVER.md) · 改为当前状态和待办，旧时间线可回查 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/HANDOVER.md) |
| `IDEAS.md` | [archive/README.md](README.md) · 历史想法归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/IDEAS.md) |
| `MANUAL-EVALUATION.md` | [MANUAL-EVALUATION.md](../MANUAL-EVALUATION.md) · 合并字幕走查，环境准备归快速入门 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/MANUAL-EVALUATION.md) |
| `MOBILE-PATH.md` | [archive/README.md](README.md) · 未来路线归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/MOBILE-PATH.md) |
| `OPEN-QUESTIONS.md` | [archive/README.md](README.md) · 历史未决事项归档；已落实或仍待办的状态由交接概述 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/OPEN-QUESTIONS.md) |
| `PERSPECTIVES-AUTO-DESIGN.md` | [PERSPECTIVES.md](../PERSPECTIVES.md) · 合并自动门槛及恢复 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PERSPECTIVES-AUTO-DESIGN.md) |
| `PERSPECTIVES-EVENT-DESIGN.md` | [PERSPECTIVES.md](../PERSPECTIVES.md) · 合并资料和证据规则 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PERSPECTIVES-EVENT-DESIGN.md) |
| `PERSPECTIVES-SPEC.md` | [PERSPECTIVES.md](../PERSPECTIVES.md) · 早期规格归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PERSPECTIVES-SPEC.md) |
| `PERSPECTIVES-V2-DESIGN.md` | [PERSPECTIVES.md](../PERSPECTIVES.md) · 早期设计和提示词归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PERSPECTIVES-V2-DESIGN.md) |
| `PLAN-DAILY-VERIFY.md` | [HANDOVER.md](../HANDOVER.md) · 已完成计划归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PLAN-DAILY-VERIFY.md) |
| `PLAN-FACT-TEST-DATASET.md` | [PLAN-FACT-TEST-DATASET.md](../PLAN-FACT-TEST-DATASET.md) · 冻结发布的旧路径保留转介，原计划归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PLAN-FACT-TEST-DATASET.md) |
| `PLAN-PERSPECTIVES.md` | [PERSPECTIVES.md](../PERSPECTIVES.md) · 早期规划归档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PLAN-PERSPECTIVES.md) |
| `PROJECT-REVIEW-2026-11-16.md` | [archive/README.md](README.md) · 原样保留中期快照 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/PROJECT-REVIEW-2026-11-16.md) |
| `STREAM-ANALYSIS-SPEC.md` | [STREAM-ANALYSIS-SPEC.md](../STREAM-ANALYSIS-SPEC.md) · 合并统计、可见性、事件与展示 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/STREAM-ANALYSIS-SPEC.md) |
| `TEST-SUBTITLE.md` | [MANUAL-EVALUATION.md](../MANUAL-EVALUATION.md#字幕走查) · 合并字幕走查 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/TEST-SUBTITLE.md) |
| `TESTING-QUICKSTART.md` | [TESTING-QUICKSTART.md](../TESTING-QUICKSTART.md) · 保留安装、隔离准备和异常定位；人工场景归人工验收 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/TESTING-QUICKSTART.md) |
| `VERIFY-LOGIC-MAP.md` | [VERIFY-SPEC.md](../VERIFY-SPEC.md) · 现行规则进核验规范，字段进契约，旧逻辑留档 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/VERIFY-LOGIC-MAP.md) |
| `VERIFY-SPEC.md` | [VERIFY-SPEC.md](../VERIFY-SPEC.md) · 合并现行 V2、触发、证据和提醒口径 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/VERIFY-SPEC.md) |
| `VERIFY-V2-REVIEW-2026-11-23.md` | [archive/README.md](README.md) · 原样保留复审依据 | [原文](https://github.com/t-789/AI-watcher/blob/215c7fed9bab32db4ff85504dd0fa95abb998e5e/docs/VERIFY-V2-REVIEW-2026-11-23.md) |

上轮隔离整理新增的索引和测试设计保留为 [文档索引](../README.md)与[测试集设计](../TEST-SET-DESIGN.md)。三份曾放入本地归档的专业视角旧文件，上表保留了原路径和固定版本。推荐的统计与排序规则从架构说明迁至[推荐观察](../RECOMMENDATION-SPEC.md)。模块内专业视角 README 保留跳转，现行细则集中在[专业视角](../PERSPECTIVES.md)。

## 中期清理已移出的资料

以下文件在旧本地分支存在，上游已于中期清理移出。原文留存，当前工作不恢复这些文件。

- [ANNOTATION-WORKSHEET-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/ANNOTATION-WORKSHEET-2026-11-21.md)
- [PLAN-AGENT-SEARCH.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-AGENT-SEARCH.md)
- [PLAN-AI-VERIFY-DATA.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-AI-VERIFY-DATA.md)
- [PLAN-VERIFY-EVIDENCE-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md)
- [PLAN-VERIFY-EVIDENCE-IMPL.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY-EVIDENCE-IMPL.md)
- [PLAN-VERIFY-EVIDENCE-RESULTS.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY-EVIDENCE-RESULTS.md)
- [PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md)
- [PLAN-VERIFY.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-VERIFY.md)
- [PLAN-WHISPER-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/PLAN-WHISPER-2026-11-21.md)
- [VERIFY-ALL-VIDEOS-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-ALL-VIDEOS-2026-11-21.md)
- [VERIFY-BUDGET-RERUN-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-BUDGET-RERUN-2026-11-21.md)
- [VERIFY-IMPLEMENTATION-REREVIEW-2026-11-18.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-IMPLEMENTATION-REREVIEW-2026-11-18.md)
- [VERIFY-IMPLEMENTATION-REVIEW-2026-11-18.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-IMPLEMENTATION-REVIEW-2026-11-18.md)
- [VERIFY-IMPLEMENTATION-REVIEW-R3-2026-11-18.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-IMPLEMENTATION-REVIEW-R3-2026-11-18.md)
- [VERIFY-RETEST-DATA-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-RETEST-DATA-2026-11-21.md)
- [VERIFY-REVIEW-2026-11-18.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-REVIEW-2026-11-18.md)
- [VERIFY-STALE-RERUN-2026-11-21.md](https://github.com/t-789/AI-watcher/blob/6b826dffa968fa55838fd97efd55ecae1db00de6/docs/VERIFY-STALE-RERUN-2026-11-21.md)
