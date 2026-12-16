# AI Watcher 文档索引

| 任务 | 文档 |
| --- | --- |
| 安装、配置和使用 | [项目 README](../README.md) |
| 理解服务分层、存储与课程数据结构 | [架构](ARCHITECTURE.md) |
| 查接口、字段、凭据或旧客户端兼容 | [接口契约](CONTRACT.md) |
| 查画像样本、提醒、目标和排序 | [推荐观察](RECOMMENDATION-SPEC.md) |
| 查看博查首查、DeepSeek 补查及试用安排 | [事实核验证据获取改造与验收](PLAN-VERIFY-RETRIEVAL.md) |
| 查看指代、重核和分年核验 | [断言上下文与分项核验](PLAN-VERIFY-CONTEXT.md) |
| 排查事件日期、同义复述和重核降级 | [事件核验与追溯](PLAN-VERIFY-EVENTS.md) |
| 查事实核验的触发、证据、计票和提醒 | [事实核验](VERIFY-SPEC.md) |
| 查浏览分析的可见性、事件和两栏依据 | [浏览分析](STREAM-ANALYSIS-SPEC.md) |
| 查浏览分析现在跑的新判断逻辑（差距 / 形态 / 转发 / 前瞻 / 策略） | [新逻辑](STREAM-ANALYSIS-NEW-LOGIC.md) |
| 查视频类目怎么判、词表与权重表怎么来的、识别率多少 | [类目识别](CATEGORY-METHOD.md) |
| 查事件补充、专业评价和自动分析 | [专业视角](PERSPECTIVES.md) |
| 查功能与外发边界、前端规范 | [采集与合规](COMPLIANCE.md)、[前端设计](FRONTEND_DESIGN_SYSTEM.md) |
| 准备测试环境、人工验收 | [测试环境](TESTING-QUICKSTART.md)、[人工验收](MANUAL-EVALUATION.md) |
| 验证操作系统、Node.js 与 Chrome 扩展 | [系统兼容性测试](SYSTEM-COMPATIBILITY.md) |
| 测试规划与提交 | [A 需求与验收](TEST-A.md)、[B 测试集与场景](TEST-B.md)、[C 脚本与留存](TEST-C.md)、[D 分工与提交](TEST-D.md) |
| 回放和评分冻结事实核验数据 | [事实核验 v1 测评](FACT-EVAL-V1.md) |
| 规划远程中转站、桌面端分流与上线 | [改造与上线计划](PLAN-RELAY-AND-DESKTOP-RELEASE.md)、[桌面打包指南](DESKTOP-PACKAGING-GUIDE.md)、[桌面端 UI 推荐](DESKTOP-UI-DESIGN.md) |
| 规划用量看板、检索额度与可选语音增强（待评审） | [用量看板与额度管理](PLAN-USAGE-DASHBOARD-AND-QUOTA.md)、[本地语音识别增强讨论稿](PLAN-LOCAL-ASR-ENHANCEMENT.md) |
| 规划用户测试前最终打磨（外观、引导、提醒、非 LLM 打标与关思考） | [用户测试前最终修改与打磨计划](PLAN-PRE-USER-TEST-POLISH.md) |
| 查看审查问题的内测前修复计划（不含多视角与画像分析） | [审查问题修复计划](PLAN-AUDIT-FIXES.md) |
| 接手未完成事项或追溯旧设计与验证 | [交接](HANDOVER.md)、[迁移与历史索引](archive/README.md) |

[项目指令](../AGENTS.md)记录已确认的产品边界和开发约束。发现规范与实现不同时，在对应模块说明当前行为、依据与待处理差距。
