# 架构与数据结构

AI Watcher 由 B 站网页中的 Chrome MV3 扩展和绑定 `127.0.0.1` 的 Node.js 服务组成。安装见[项目 README](../README.md)，数据形状和兼容要求见[接口契约](CONTRACT.md)。

| 层 | 职责 | 源码入口 |
| --- | --- | --- |
| 浏览器采集 | 读取已渲染页面、观看区间及已显示字幕，记录页面访问与会话 | [采集器](../extension/content/capture.js)、[DOM 适配器](../src/adapters/bilibili/extract.js) |
| 扩展通信和呈现 | MV3 后台转发本机请求，Shadow DOM 抽屉渲染结果 | [后台](../extension/background.js)、[抽屉](../extension/content/overlay.js) |
| 本地服务 | 校验、归一化、存储、统计和任务编排 | [启动入口](../src/server/main.js)、[主路由](../src/server/app.js)、[存储](../src/server/store.js) |
| 确定性分析 | 用传入的数据和时间计算画像、排序、观看覆盖及核验聚合。核心函数不读系统时钟、不联网 | [核心导出](../src/core/index.js) |
| 外部能力 | 模型负责目标解析、抽取、逐来源判断、叙述和表达；视频内容分类由本地 13 类规则完成。检索由服务端统一调度。失败返回降级或不足状态 | [模型出口](../src/server/ai.js)、[本地分类](../src/server/local-label.js)、[检索出口](../src/server/search.js) |

主库 `aiwatcher.db` 储存内容、行为、目标、字幕和核验，专业视角复用主库；主画像的 10 主题由本地 13 类规则投影，不调用模型做分类。浏览分析使用独立的 `mine.db` 和 `/api/mine/*`，共享目标和全局暂停状态，并使用同一套本地 13 类规则。服务凭据使用独立的加密 `credentials.sqlite`，由平台钥匙串保护。桌面端是 Electron 控制壳：托管本地 Node 服务、管理目标/设置并同步自己的扩展副本到用户数据目录。发布资料、自动化和真实记录采用隔离数据目录。[采集与外发边界](COMPLIANCE.md)

## 分析核心与复杂度

| 结构 | 用途与复杂度 | 验证 |
| --- | --- | --- |
| 手写环形队列 `RingWindow` | 顺序入窗，出窗逐键扣减计数。每个记录进出各一次，均摊工作随该记录的主题键数量增长。空间随窗口内记录数增长，扩容需要复制 | [环形队列差分测试](../tests/core/ring.test.js)对照逐次全量扫描 |
| 手写小根堆 `topK` | 从 C 个候选中选 k 个，选择一般为 O(C log k)，结果另作 O(k log k) 排序，堆空间 O(k) | [小根堆差分测试](../tests/core/heap.test.js)对照全排序 |
| Map 与集合 | 建立内容、主题、来源和窗口记录的查找或计数，用于去重及统计 | [分析测试](../tests/core/analyze.test.js)、[指标测试](../tests/core/metrics.test.js) |

队列的更新复杂度不等于整份快照的复杂度。快照仍有全量遍历和排序，推荐还有贪心重排。用固定种子和显式时钟验证输入顺序变化与回放的一致性，见[确定性测试](../tests/core/determinism.test.js)。指标与排序口径见[推荐观察](RECOMMENDATION-SPEC.md)。

## 服务流程

- 推荐观察由主库和核心快照计算，再附上现有证据内的建议、推荐理由和近期记录。
- [事实核验](VERIFY-SPEC.md)和[专业视角](PERSPECTIVES.md)在服务端各自编排，可共享模型和检索入口。两者各有独立用途、来源规则和任务状态。核验在规划 → 检索 → 立场校验按断言级 `claim.track` 分轨：`src/core/verify-track.js` 是纯函数分轨器（默认保守归 `slot`；只有断言文本本身具备科学/学科证据才进入 `knowledge`，视频主题、`isTimelessAcademicClaim` 与模型建议不能单独推升；健康/医学词表覆盖常见生理对象）；`knowledge` 轨道使用双语 `query_en`、学术 Tier 1/权威医学与辟谣二档来源目录（国际卫生机构子域、医学社团/医院、科普中国与省级卫健委等）、Tier 2 `science_ref`/条件百科英文实词相关性、`judgeKnowledgeStances` / `confirmKnowledgeContradiction`（只对 Tier 1/2 反驳候选触发，且有独立 `maxConfirmCallsPerRound` 余量），聚合仍由 `src/core/verify.js` 统一完成。二轮检索先让 REFINE 证伪改写执行，国际医学常识可用英文、中文偏方/民俗保持中文；标准模式对 `single_contradict` 单源反驳补第二个独立源，已有双源时不追加；无可用改写时才以 `query_en` 兜底；同一断言跨首轮/二轮至多补查 2 页正文。
- 视频播放结束由扩展采集 `ended` 事件并立即冲出尾段字幕（`progress.ended/ended_at`），面板每个视频生命周期至多触发一次 `{trigger:"auto", ended:true}`；服务端对收尾轮次绕过冷却、放宽字数门槛并限制同内容 24h 一次。收尾调度检查 `peek.pending_count`、本地 `pending_segments` 与 `auto_daily_limit`，仅在服务端确认接收后锁定，并在触发后立即结束本 tick。事件采集与调度不改变既有主题门控和检索预算。
- `claim-resolution.js` 负责可追溯指代、计划恢复、续句合并与分项范围。手动测试额度由本地服务启动时注入。重核先用有界前文单独解析旧指代。编排层共享原句预算，按年判断后保留逐项证据。仅处理可明确拆分的陈述，分项票不累加给整句。
- [事件核验](PLAN-VERIFY-EVENTS.md)由 `event-fact.js` 从单条原句切分主体、完整动作与日历时间。`claim-resolution.js` 统一新旧输入和复述身份，`ai.js` 校验逐字引文，`verify.js` 计票前再次校验。`verifier.js` 保留最近一次降级的前后证据。多事件、指代和无法唯一切分的表达沿用已有校验。已核验完毕的断言冻结：自动轮次、普通手动「核验新内容」、TTL 过期、策略版本或档位变化都只复用不覆盖，只有「重新核验」（`force`）才重新检索/判断。
- 核验由 `verifier.js` 判断证据缺口，`main.js` 通过 `createVerificationSearch` 装配博查和可选的 DeepSeek Search。两家共用每日预算和串行队列，缓存及熔断独立。可选的 Bocha Jev 语义兜底（`search.js` 的 `createBochaJev`，阈值 0.85、每断言每轮至多 4 次）只在 Tier 1/2 来源被本地规则按主体字面不匹配或词面未覆盖降级时复核一次，确定性硬校验仍由 `ai.js` 重跑，失败静默回退原规则；不传视频标题，结果成功才缓存。标准模式按需读取相关公开段落。`search.js` 在核验请求中额外保留清洗后的候选摘要，`fact-sources.js` 按原件归组并优先保留常规入选来源。参考线索只进入查询规划。专业视角只调用博查。登录由 relay 持有上游密钥，桌面个人配置由 Electron safeStorage 加密。网页可达性、检索覆盖与模型立场均可能影响结论，详见[验收计划](PLAN-VERIFY-RETRIEVAL.md)。
- 专业视角将检索材料与视频对照结果分开复用：检索材料按查询缓存，视频侧只把对照确认的条目标为新增；同一事件的已匹配原文也可供不同专业框架分析。事件理解只涵盖已采集片段。
- [浏览分析](STREAM-ANALYSIS-SPEC.md)通过独立采集器计时，使用自己的分类、分母和事件规则。
- 浏览分析的判断逻辑有两层：老的 `facts → features → M1–M11`（出事件、裁决、语义单元与两栏数据）仍在跑；新逻辑 `src/core/stream-analysis/newlogic/`（N1–N20、D1–D14）负责条目账本、八种差距、形态、规范三态、派生结论、条目级前瞻与策略，「判定」和「概览」两块界面读的是它。两层都在纯函数里，服务端 `profile.js` 只做取数、装配与降级。见[新逻辑](STREAM-ANALYSIS-NEW-LOGIC.md)。
- 真实采集使用系统时钟，固定日志的演示可选择冻结时钟。安装和运行见[项目 README](../README.md)，测试环境见[测试环境](TESTING-QUICKSTART.md)。
