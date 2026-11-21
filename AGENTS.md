# AGENTS.md — AI Watcher

本文件供 Codex 及后续开发代理使用。沟通、文档、注释和提交说明使用中文；代码标识符与 API 名保持英文。

## 项目定位与资料使用

AI Watcher 是数据结构课程项目：面向个性化推荐的信息环境监测与辅助判断助手。现有产品是 **B 站网页版 Chrome MV3 扩展 + 本地 Node.js 服务**，单平台、单用户。核心功能是曝光 P / 行为 U / 用户目标 G 对照，以及单条视频的事实断言核验。

- 帮助用户判断、提供可选建议，不代替用户操作平台，不评价用户行为好坏，不声称知道平台内部画像。
- 默认安静、误报优先控制；样本或证据不足时明确说明，不补编结论。
- 画像与六条提醒保留为客观描述；偏激、片面判定尚未纳入现有已确认实现范围。

开始相关工作前按需阅读：

1. `README.md`：运行方式与已知限制。
2. `docs/DECISIONS.md`、`docs/OPEN-QUESTIONS.md`：已确认立场与未决事项。
3. `docs/HANDOVER.md`，特别是 §4：统计口径和开发历史。
4. `docs/CONTRACT.md`、`docs/ARCHITECTURE.md`：数据契约和实现架构。
5. 核验相关：`docs/VERIFY-SPEC.md`、`docs/PLAN-VERIFY.md`。
6. 采集和浏览器相关：`docs/COMPLIANCE.md`、`docs/TEST-SUBTITLE.md`。
7. 本次接手快照：`docs/PROJECT-REVIEW-2026-11-16.md`；人工评测：`docs/MANUAL-EVALUATION.md`。

中期检查的展示与汇报资料放在 `midterm-pre/`。截至 2026-11-21，该目录已有三张实际使用截图；准备演示时可从这里选图。

资料存在版本差异：

- `CLAUDE.md` 是原开发入口，可作为背景；本文件面向后续跨代理协作。
- `midterm-docs/` 是另一套中期需求、研究建模与实验方案，**不是当前代码的实现说明**。其中的“已完成”“已修复”可能只指文档建模完成，不能据此宣称功能或实验完成。
- 中期方案的 12 类主题、JS 散度、六维评估、Python 接口示例和 YAML 参数，均不能直接替换现有契约。实际代码未加载这六份 YAML。
- 文档冲突时，先区分现有实现、已确认决定、待定方案；遵循用户当前指示。未经范围确认，不因为较新的方案出现“必须”就扩展产品或改变原有边界。普通修复、阅读和已授权工作不需要反复申请确认。
- `ignore/`、`雏雁2026/` 是本地历史与申报资料，不随仓库提交；不能成为运行必需依赖。旧任务分工表是历史记录，不代表当前必须启动并行代理。

## 技术栈与代码地图

Node.js ≥22.5，ES modules，`node:http` + `node:sqlite`（WAL）；无构建步骤、无生产 npm 依赖。

| 路径 | 职责与约束 |
| --- | --- |
| `src/adapters/bilibili/extract.js` | B 站 DOM 抽取规则，模块顶层不能访问 document |
| `extension/extract.js` | 指向上述文件的符号链接；不要维护第二份抽取逻辑 |
| `extension/content/capture.js` | 曝光、open/watch/search、屏幕字幕及播放区间采集 |
| `extension/content/overlay.js` | Shadow DOM 悬浮球与抽屉，消费服务端画像 |
| `extension/content/verify-panel.js` | 视频页独立核验浮层、自动展开限额、反馈 |
| `extension/background.js` | 扩展唯一 fetch 出口，转发到本地服务，必须保留超时 |
| `src/server/main.js` | CLI、依赖组装、回放与服务启动 |
| `src/server/app.js` | HTTP、归一化、参数校验；依赖通过 createApp(deps) 注入 |
| `src/server/store.js` | SQLite、增补表、JSONL 导出与清空 |
| `src/server/ai.js` | 唯一 LLM 出口，DeepSeek；输出校验、缓存、降级 |
| `src/server/search.js` | 唯一检索出口，博查 / SearXNG、限流、预算、缓存、熔断 |
| `src/server/labeler.js` | 打标队列、叙述缓存、建议证据清洗 |
| `src/server/verifier.js` | 门控→抽断言→检索→来源选择→立场→聚合→落库 |
| `src/core/` | 纯函数分析；ring 环形队列、heap 小根堆、画像、推荐、覆盖、来源与核验 |
| `src/adapters/replay/generate.js` | 固定种子合成数据生成器，与目标解析解耦 |
| `fixtures/` | 可复现合成数据；verify-eval 为人工评测集入口 |
| `tests/`、`tools/` | 单测、静态检查与浏览器验收工具 |

## 必须保持的工程与产品约束

### 数据与运行隔离

- **3789 + `data/` 是用户真实使用环境。自验服务用 3790 以上端口及独立临时 `--data-dir`；单测可用端口 0 让系统分配。** 不接管、停止或重置真实服务。
- `--replay --seed` 默认清空目标库，`--append` 才保留。使用前核对目录，不对 `data/` 执行 seed/reset。
- 演示数据标 `origin="synthetic"`，界面披露 `data_mode`。真实库、合成库和测试库分开。
- e2e 统一走 `tools/e2e/harness.mjs`：默认 3790（verify-check 为 3791），支持 `E2E_PORT` / `E2E_CDP_PORT`。每次创建全新数据、未登录 profile 和扩展副本，副本 background 与 manifest 同步改端口；端口已占用直接退出，不轮询并接管其它服务。不要绕过这层使用原扩展做自动验收。
- 默认 `--clock real` 使用系统时间；演示显式 `--clock dataset`，冻结在启动时数据末尾 +1ms。冻结模式不用于真实采集，空库会拒绝启用。不要恢复依据日期自动切换时钟。
- 浏览器自动化只用独立、未登录的临时 profile；真实账号只人工浏览。不要因为目录名像测试 profile 就假设里面一定没有登录状态。
- 不公开真实浏览数据库、导出记录、评论、账号状态和私人截图；不把它们放入 fixtures。

### 采集与外部请求

- 只处理已渲染页面文字及用户打开字幕后显示的句子；不取完整字幕文件、不读音视频流、不拦截网络、不调平台内部接口、不进行账号写操作。
- 不把“DOM 已加载”直接宣称为“用户实际看见”：现有卡片抽取没有视口可见比例/持续时间门槛，涉及曝光精度的工作须核对这项差距。
- LLM 请求只能在 `ai.js`，检索请求只能在 `search.js`；保留可注入 fetch、超时、缓存与降级。
- 不用 Google 系检索；SearXNG 请求保留显式引擎白名单。
- API key 只从环境变量读取，不写文件、日志或响应，不读取或打印用户 shell 配置中的密钥。
- 发给模型的内容按功能白名单组织：打标元信息、目标文本、画像统计与候选摘要；抽断言时可增加已显示字幕；核验时可增加公开检索标题与摘要。不得扩大为整页、音视频或账号信息。

### 分析口径与确定性

- `src/core` 不做 I/O、不读系统时钟、不联网、不写 console；`now` 从参数传入。相同输入、目标与时间应给出确定性结果。
- 保留手写环形队列和小根堆；这是课程的数据结构实现。不要把所有功能描述成增量 O(1)：快照还有排序、全量遍历，推荐还有贪心排序。
- 现有主题固定 10 个：`tech science game anime film_tv music study life sports news`。距离为总变差距离 `0.5 * Σ|a-b|`，不是 JS 散度。
- P 仅计 `home` / `video_related`，搜索曝光另计；视频页 page 只补元信息，不算推荐曝光。
- 曝光按会话、内容、页面上下文和访问序号去重；同会话同内容的正向行为取最大权重，open/watch 不重复计样本。
- `minBehavior=10`；不足时保留不可用状态与原因，不强行产生 D(U,P)。阈值是演示校准值，原样披露 `thresholds_used`。
- 推荐候选来自已记录但未 open/watch 的内容，排序由代码决定；模型只写理由，不能新增链接或改变顺序。
- 固定种子 fixture 不得随目标解析变化而漂移。修时钟相关测试应注入/控制时间或使用测试专用数据，不滚动改写仓库 fixture 来掩盖失败。
- 契约与数据库采用兼容增补；破坏性变更必须明确迁移方案并更新契约。

### AI 与核验

- AI 负责标注、抽取、逐来源立场识别和表达；最终统计、排序、核验档位与打扰策略由代码决定。确定性聚合不意味着上游模型判断已经准确。
- 模型输出逐字段校验；断言和引文必须来自输入原文，只能引用给定 id。非法内容丢弃或按既定规则降级，不替模型补编。
- 无 key / 断网 / 失败如实降级；降级输出不作为成功模型结果写缓存。
- 核验输出维持 `contradicted / partially_off / consistent / undetermined`，门控另有 `not_applicable / pending`。不能把没搜到当成反驳。
- 来源须去重与分级；单个反驳来源不能给 contradicted，档位 4 仅作相关链接。具体规则见 VERIFY-SPEC 和 core 实现。
- 只有 contradicted / partially_off 自动展开，同视频去重、每天最多 3 次；其它结果点开查看。未完成校准不得宣称低误报率已获验证。
- 增量核验默认首轮 20%（30–180 媒体秒）、后续 60 秒+120 新字、每内容滚动 24 小时最多 6 次自动轮次；轮次诊断有界存储，人工环境可复用并用 `tools/update-test.mjs` 升级扩展。
- 核验轮询用 `GET /api/verify?peek=1`，它不调模型；普通 GET 可能重新抽断言；POST 启动完整核验。
- 核验与窗口级六条 alerts 分开；不承诺知道用户跳过部分的内容。
- 保留画像禁用短语及核验定性词检查；阈值和口径修改同步更新代码、规范和展示字段。

## 开发、验证与交付

```bash
npm test
node tools/check-extension.mjs
npm run check
node tools/eval-claims.mjs --check
node tools/prepare-test.mjs
node tools/relabel.mjs --data-dir <临时数据目录>   # 打标规则改版后查旧标注条数；加 --yes 才真正重标
node src/server/main.js --port 3790 --data-dir /private/tmp/ai-watcher-dev
node src/server/main.js --replay --data-dir /private/tmp/ai-watcher-replay
```

- 正常使用由用户启动 `npm start`；默认真实库。演示命令 `npm run demo` 会 seed `data-demo/` 并使用默认端口、dataset 时钟，不作为无人检查的自验命令。人工测试使用 prepare-test 输出的服务命令和扩展路径。
- E2E 的可选依赖 `puppeteer-core` 放在 `ignore/temp/e2e-deps`，不要为单次验收给生产项目引入依赖。
- 功能修改跑相关单测及项目检查；采集/UI 修改额外语法检查和适当浏览器验收，先检查端口、数据目录和 profile。
- 测试失败须区分实现缺陷、环境权限与测试前提失效。不要把历史测试数字当作当前结果；不要把 mock/静态验收说成真实 B 站验收。
- 更新功能时同步文档，区分已实现、已验证、待校准、待决定；进度写交接文档，本文件主要保留长期规则。
- 只有用户要求时才提交；提交格式 `type(scope): 中文说明`。不要覆盖无关改动。
