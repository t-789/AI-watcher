# AI Watcher 交接说明

## 2026-11-25 引文逐句绑定与模型连接设置

按 `verify-design-docs/PLAN-EVAL-V1-2026-11-25.md` 实施，两部分分别验收。

**判定（已实现，离线验收通过）。** `src/core/claim-context.js` 增加三类分句级缺口，全部是纯函数，不用题号/站点/日期字面做特例：事件日期必须绑在同一分句的动作上（升空 ≠ 登月；材料给出当地/UTC 依据时 ±1 天不算反驳）、增速必须落在断言的比较基期上（「比上年」由报告期推出；报告期只取引文原字，标题与发布网页日期不参与）、分组披露类断言只有在材料逐组各给数值时才可判定（罗列组名共用一个合计值两向都不计票）。整条不计票记 `event_date_mismatch`/`cross_group_aggregate`/`clause_uncovered` 并保留 `prior_stance`；只覆盖部分子句记 `uncovered`，缺证明与不同基期分别记 `partial_coverage`/`base_period_mismatch`。三题结果：Y6SXNZ8D/C1、NYST8ZRA/C1 由 weak_support 变待补证，XRAAK9M8/C2 的反驳票清零。`STANCE_PROMPT_VERSION` 升到 v22，`VERIFY.sourcePolicyVersion` 升到 `2026-11-25a`（旧结论不再算 fresh，进入重核候选）。离线回放脚本 `tools/eval-judge-replay.mjs`。真实测评仍需负责人按计划 §三 用同一模型与冻结快照复跑一次。

**凭据与端点（已实现，浏览器验收待做）。** 新增 `src/server/credentials-store.js`（`credentials.sqlite`、AES-256-GCM、数据密钥交 OS 保护、一次性配对会话、旧注册表凭据单次迁移）与 `src/server/model-endpoint.js`（HTTPS/回环 HTTP、拒 userinfo/query/fragment、保留 `/v1`、单次拼接 `/chat/completions`、缓存身份）。`/api/local-credentials` 改为 `status`/`pair`/`save`；`ai.js`/`search.js` 每次请求前读配置，移除环境变量兜底；设置页显示基址、模型名与配置状态。契约见 `docs/CONTRACT.md` §20。

**审核轮修复（2026-11-25）。** ①分句绑定改为独立于主体字段：模型省略 `subject`、题目也没有身份锚点时不再跳过事件日期/比较基期/分组披露检查，并把它放在数量绑定之前，理由码不再是笼统的 `scope_unknown`。②排队请求在取得执行槽之后才读配置，不再沿用入队前那份端点/模型/Key；缓存归属按实际发送的配置记录。③钥匙串适配器按退出码区分「条目确实不存在」与「读取失败」，避免临时故障被当成丢失而轮换共用数据密钥。④Windows 旧凭据读取失败不再转成空对象，迁移记录不写，下次启动仍会重试。⑤保存接口单独回 409 `credentials_locked`，设置页据此给出重新录入提示，不再混成「稍后重试」。五处都有回归用例。复核轮再补三项：⑥Linux 的 `secret-tool lookup` 查询失败与查无条目退出码都是 1，适配器改为保留 stderr，只有「退出码 1 且没有诊断」才算条目不存在，避免临时故障轮换共用数据密钥；⑦「沿用旧 Key」的保存遇到钥匙串读取故障时保留 `credentials_unavailable`（503 可重试），不再混成 `credentials_locked`（409 需重新录入）；⑧在途请求的结果按本次实际使用的模型标注（`used.model`），不再被调用返回时的显示态改写。复核第二轮再补两项归属修正：⑨打标结果按实际使用的模型名标注，缓存命中时沿用该行记录的模型（缓存同时保存 key→模型名）；⑩叙述按**真正产出这份结果**的配置身份写缓存（重试途中换过端点/模型时不再记到调用前那份），读之前先把显示身份刷新到当前配置，避免切回原模型命中另一个模型的叙述。复核第三轮再补两项（都在浏览分析的 AI 改写，默认关闭，不影响未开启的用户）：⑪用户开关与「当前模型是否可用」分开，开关用 getter 读取、可用性每次判断，服务启动时凭据还没读完也不会把改写卡在关闭态（`main.js` 的 `ai.refresh()` 也提前到创建各模块之前）；⑫改写按成功请求实际使用的端点/模型写缓存，重试途中换过端点时切回原端点不会命中另一个端点的改写。

**配对与连通性（2026-11-25 增补）。** 设置页新增「退出配对」（`unpair`，只作废会话不删 Key）与「测试连接」（`test`：用已保存配置发一次极短请求，要求模型严格回 `{"ok":"OK"}`，5 秒冷却，回 `not_configured|auth_failed|endpoint_not_found|request_rejected|upstream_error|timeout|network|unexpected_output`）。`sendChat` 把上游 HTTP 状态挂到错误对象上，自检才能区分 401/404/5xx 与网络故障。抽屉在缺模型 Key 时显示常驻提示并把悬浮球转灰，依据是 `/api/status.ai.credentials`（`missing|locked|configured|disabled`，只读配置行与最近一次可用状态，不解密）。真机验收脚本 `tools/e2e/no-key-notice-check.mjs`（13 项通过）；写这条时先漏了 `ai.` 层级、被该脚本抓出，已修。

**复核第三轮（2026-11-25）。** ①生产组装不再吞凭据错误（`readModelConfig` 去掉 `catch(() => null)`）：钥匙串不可用/密文解不开能一路传到自检，报 `credentials_locked`/`credentials_unavailable`；新增 `tests/server/credential-config.test.js` 用真实凭据库按生产方式组装验证。②自检期限改为**从进入自检算起**，读取凭据也走同一个中止信号（`withSignal`），慢钥匙串不会把页面拖到 32 秒离线；发送前第二次读取失败同样保留原因，不再报成 `network`。③设置页补 `session_unreadable` 文案「暂时读不到本机会话凭证，请重试。」。

**复核第二轮（2026-11-25）。** ①扩展读会话凭证失败不再当成「没有会话」：后台回可重试的 `session_unreadable`、不发请求、保留本地凭证（原先会发出不带会话头的 unpair，服务端 401 后页面清凭证，而服务端会话仍有效）。②连通性自检加总期限（排队 + 发送共 20 秒，同一 AbortSignal 传进队列与 fetch），扩展侧 32 秒只作接收余量。③`status` 遇到查库故障回 503，不再把有效会话显示成未配对。④已保存但解不开时自检报 `credentials_locked`/`credentials_unavailable`，设置页在 `locked` 时收起测试入口。

**这四个功能的复核轮（2026-11-25）。** ①会话查询分三态：确认无效才回 401（页面清本地凭证），暂时查不了库回 503 让用户重试——原先会把「查不了」当「已失效」，出现界面回到配对页而旧会话仍有效。②后台「测试连接」超时改为 32 秒：后端允许模型等 25 秒，12 秒会让页面在成功前报离线，用户重试一次等于再付一次钱。③连通性自检回执改用真正发出去的那份端点与模型（`used`），不再报告调用前读取的 A。④`deletable` 与 `editable` 分开：钥匙串不可用时仍能删除旧配置。⑤凭据状态先判断检索开关再区分缺行/锁定/可用（`src/server/credential-status.js`）：`SEARCH_PROVIDER=none` 报 `disabled` 而不是 `missing`，检索锁定也会给出恢复提示。

浏览器验收（隔离 Chrome + 临时数据目录 + 3793/3794 端口，`tools/e2e/service-settings-check.mjs`）实测 25 项通过：扩展装载、真实 B 站抽屉入口、未配对态、配对码配对、基址与模型名预填、Tab 顺序、Escape 收起，以及扩展存储 / 页面 DOM / 服务端日志都不含假 Key。**未通过的一项属环境限制**：本机 macOS 拒绝写系统钥匙串（`security` 退出 161），数据密钥无处安放，保存按设计返回 503 且不落明文，因此「保存成功 → 显示已配置」需在 Windows（DPAPI）或允许写钥匙串的终端人工确认一次。该项已确认不加测试专用注入缝，保持「数据密钥只交 OS 保护」。


## 2026-11-23 事实核验 23d 修复

本轮修复完整阈值短语、千位分组、低精度统计与阈值区间、软件和版本归属以及冻结材料对齐。结论策略升为 `2026-11-23d`，立场缓存升为 `v20`。回放保留按旧送判集合计算的「仅聚合」实验。「选源与聚合」冻结回放仍有 70 条未知，图像原表取证和联网全量重核仍待验证。[复审验收记录](VERIFY-V2-REVIEW-2026-11-23.md#23d-复审修复)

## 2026-11-23 事实核验复审修复

结论策略升为 `2026-11-23c`，立场缓存升为 `v19`。粗精度相容及约数、统计阈值、英文引文裸版本增加回归。首查、补查和备用检索增补逐次运行信息。冻结回放按实际查询、成功服务商和缓存时间恢复，候选池部分缺失只影响重选来源的两组。数据仍缺线上补判和同版年鉴原表取证验证。[复审验收记录](VERIFY-V2-REVIEW-2026-11-23.md#23c-复审修复)

## 2026-11-23 事实核验审核修复

统计小数按等值和原句展示精度核对，显式版本按完整分段核对。结论策略升为 `2026-11-23b`，立场缓存升为 `v18`。旧结论可重核。冻结回放将缺立场的断言记为未知，保留分母并给出待补证范围。[对照结果](VERIFY-V2-REVIEW-2026-11-23.md#审核后回放口径修正)

## 2026-11-23 事实核验 V2

事实核验已接入独立的三档域名配置、可追溯的选源记录、按原件计票和五种结论文案。旧库与导出沿用原字段，界面可查原依据并重新核验。新增事实核验提醒设置继续读写类别静音偏好。两条检索策略使用新判定评估补查缺口。

名单的 128 个暂定主机需要进一步人工审核。冻结回放尚缺新送判页面的独立立场标注，线上准确率和成本未完成校准。[实施与验证记录](VERIFY-V2-REVIEW-2026-11-23.md) · [名单编辑](../config/fact-verification/README.md)

## 2026-11-23 修复事件层合并后的服务启动回归

- 恢复专业视角默认提供手动分析的规则。自动分析沿用已保存的开关，首次使用时可用 `PERSPECTIVES_ENABLED=1` 指定默认开启。`PERSPECTIVES_ENABLED=0` 可停用模块。
- 恢复启动时读取本机加密凭据及设置页的凭据接口。浏览分析事件层仍可读取用户目标。

## 2026-11-23 中期耗时、费用和扩展开销测量

- `node tools/benchmark-verify.mjs --check` 校验 7 对口播，`--live` 用隔离内存库串行复测 14 轮，按 DeepSeek 返回的 `usage` 和实际博查请求数估算费用。模型的逻辑请求数与计费用量分别计数，应用本地缓存命中时没有新请求。结果见 [中期测试数据](../midterm-pre/事实核验中期测试数据.md)。
- `node tools/e2e/benchmark-extension.mjs` 用预装的可选 `puppeteer-core` 启动独立 Chrome、真实 MV3 测试副本和隔离后端，在固定合成推荐页跑 5 组对照，测页面主线程 CPU 时间和回收后的 JS 堆。结果保存在测试目录的 `extension-benchmark.json`。
- 项目检查通过 862 项测试及 18 项扩展静态检查。实测使用合成口播和合成推荐页，口播接真实 DeepSeek 与博查。

## 2026-11-22 推荐流分析改为事件层：主结论 + 两栏依据

- **动机**：原输出是统计描述（34 句报数、10 个摘要故事），用户看完仍是化验单。产品的前提是「用户看不见这些抽象处境」，所以必须由代码把事件**命名**出来，而不是要求用户从数字里自己补概念。
- **结构**：指标 → 情形 → **事件（20 个，三值判定）** → 两套输出：
  - 机制 B `conclusion`：主结论 1–4 句，**不含数字、不含术语**；多事件按机制族合成并带收束句。
  - 机制 A `display`：十槽位两栏证据（这次我看了什么 | 平台正在推荐什么），同一事件两栏行号对齐。
- **反吸收**：机制句只由**已成立成员**的片段合成；状态句不共享；蕴含（E1→E4）只降级到数据区；容量只砍正文，依据列全。
- **删除**：`wording.js`（句子库）、`story.js`（10 个故事）、`coverage.test.js`；profile 的 `blocks/sentences/summary` 三个字段移除。
- **新增**：`events.js`、`conclusion.js`、`display.js`、`history.js`、`config/stream-analysis/events.json`；`store.getRecentRuns/setRunSummary`；`main.js` 注入 `getGoal`。
- **零迁移**：跨天快照写进 `mine_runs.summary`（原本恒为 null），不动表结构。
- **口径修正**：「本次时长」改为曝光数据自身的跨度，不再用服务进程运行时长——否则补录历史数据时会出现「时长不足 1 分钟」却判「你已经很难停下来」。
- **AI**：只改结论措辞，不改判定；新增闸门 `checkRewrite`（禁数字 / 禁词 / 禁「不是…而是…」「你其实」等预设句式），不合格整段丢弃且不写缓存。
- **验收**：`npm test` 850 项通过；`node tools/check-extension.mjs` 18/18；无 key 走 HTTP 取 profile 正常；隔离 Chrome 真机验收通过（面板出现「主要结论 / 依据 / 观察条件 / 口径说明 / 命中的事件」，两栏在灌入合成曝光后正常渲染）。
- **已知限制**：事件阈值仍是演示校准值（T0）；`E15/E16` 需要界面走查数据、当前没有入口；`E17/E18` 需要 ≥3 天记录。

## 2026-11-21 统一抽屉与近期观察

- 延续先保存后分析、保存后收起和失败保留草稿的交互。主入口为「推荐观察」「内容核验」「用户设置」。「浏览分析」在推荐观察内。
- 推荐观察展示近七天内最近点开或播放、最近被 B 站推荐的不同视频，各最多三条。详细统计折叠，数据来源及样本数常显于底部。新增 `recent` 字段与显示口径见《数据契约》§10.4。
- 悬浮球位置可在视口内调整，抽屉可拖标题横移，位置保存在扩展本地存储。抽屉仍至多 396 像素宽、通高。球旁状态条由悬停触发。
- 核验复用同一抽屉，符合原提示规则时自动切到核验页。API 配置展示当前状态及环境变量说明。
- 修复字幕发送失败被只读轮询覆盖的问题。刷新验收改用有效的合成视频 ID，并检查入库结果后再等画像重绘。
- `npm run check` 通过 769 项测试和 18 项扩展静态检查。隔离 Chrome 的合成页核验与抽屉验收 97/97、来源判据 15/15，多视角验收通过。真实 B 站首页的目标草稿与画像刷新验收 12/12。核验验收使用本地桩数据。

## 画像与核验浮层体验修复

- 「画像」空状态随连接、暂停与采集模块更新。保存目标后收起表单，分析完成后回到目标和「修改目标」入口。「分析」零样本时只展示一条提示，已有结果的刷新失败会标注显示的是上次结果。
- 暂停状态在浏览器标签页之间同步。暂停期间服务端丢弃采集上报，返回 `paused: true` 和零接收计数。
- 扩展保存目标时传 `defer_analysis: true`，服务端先保存原文和本地解析结果，再异步分析。分析期间画像的 `goal.analysis_pending` 为真。新保存和清空会使旧分析失效。旧调用方仍可同步拿到结构化目标。
- 零推荐样本时显示简化空状态，目标表单按需打开。刷新失败提示旧数据，核验区按连接、未入库、发送失败及本轮中断反馈。

## Windows 扩展安装与测试

- `npm run prepare-extension` 生成 `dist/extension/`，直接从抽取源码复制模块，兼容 Windows 将符号链接检出为文本的情况。测试扩展的生成和原地升级使用相同的复制逻辑；升级保留原路径、端口、数据库和测试 profile。
- 人工测试准备命令在 Windows 输出 PowerShell 写法。Chrome 启动脚本兼容 Windows 路径，并允许用 `CHROME_PATH` 覆盖浏览器位置。
- 生成及更新扩展时先在临时目录复制校验，测试扩展的地址和权限设置一致后才替换旧目录。生成目录随源码刷新，已删除脚本不会留在副本中。Chrome 一键启动每次使用新个人资料，调试端口被占用时退出，只使用本次进程输出的调试地址。
- 已在 Windows 验证生成的抽取模块可导入、测试扩展可原地升级，以及隔离服务的 `/api/status` 和 `/api/profile` 返回 200。Chrome/B 站页面仍待人工验证。

## 2026-11-21 中期展示前的核验调整

- 立场缓存升至 `v17`，结论策略为 `2026-11-21d`。同比按证据明确标注的本期量和同比变化量还原上年同期值，再按字幕末位精度的两倍给容差。
- 数字与量级一致时保留字幕量词容错。来源单位、推导算式及未核到的比较差随聚合结果落库。年份开头的片段不参与汉字单字转写猜测。
- 三条指定现场断言已在隔离内存库用真实博查与 DeepSeek 重核。冻结了断言原文，真实库和原人工库均未重写。结果、局限与中期流程见 [事实核验中期展示方案](../midterm-pre/事实核验中期展示方案.md)。

## 2026-11-21 来源匹配修复（v13）+ 可选正文补查（默认关闭）

- 按 [PLAN-VERIFY-EVIDENCE-2026-11-21.md](PLAN-VERIFY-EVIDENCE-2026-11-21.md) 做完四步：冻结 11/21 基线 → 修来源匹配 → 判据展示 → 正文补查（试验开关）。实施边界与接缝见 [IMPL](PLAN-VERIFY-EVIDENCE-IMPL.md)，实测数字见 [RESULTS](PLAN-VERIFY-EVIDENCE-RESULTS.md)，口径见 [VERIFY-SPEC §17](VERIFY-SPEC.md)。
- 来源匹配三处有界归一：区域前缀是条件不是身份（中国嫦娥6号 = 嫦娥六号，区域表外不猜、「全国」不当中国）、专名里的中文数字（仅号/代/届/期/版）、政策限定名（去限定词后等于原对象名）。统计资料逐项绑定地域/年份/指标/数值，数值只看最近的前置指标名词。断言讲进行/将来、来源讲已完成 → `partial_coverage`，不给支持票。
- 新增降级码 `metric_mismatch` / `scope_unknown` / `partial_coverage` / `evidence_conflict`，新增可缺省字段 `scope.components` / `evidence` / `paragraph` / `missing` / `relevant` / `prior_stance`。旧记录照常渲染。
- 正文补查：`VERIFY_FETCH_BODY=1` 才装配 `createPageReader`，默认关闭；每条断言最多 1 个来源、每轮最多 2 页；只读匿名公开 HTML（DNS 校验 + 固定连接地址 + 每次跳转复核 + 体积/超时/跳转上限），只在 `search.js`；同源一票（正文判定替换摘要判定）；摘要与正文矛盾记 `evidence_conflict` 不给结论。第三方读取口径已写进 [COMPLIANCE §4bis](COMPLIANCE.md)。
- 基线工具：`tools/freeze-evidence.mjs`（重跑冻结）、`tools/eval-evidence.mjs --stage A|B|C`（现行规则 / 修复后 / 固定页面正文补查逐例回放）、`tools/round-report.mjs <data-dir>`（只读打印最近几轮核验记账，含正文补查 pages/ok_pages/changed/items 与段落号）；用例 `fixtures/verify-eval/evidence-2026-11-21/`；标注工作表 `docs/ANNOTATION-WORKSHEET-2026-11-21.md`（第二标注者判定列留空）。
- `--stage B` 结果：恢复 2 · 丢失支持 0 · 新误支持 0 · 新误提醒 0 · 期望违反 0（分母 6 例 / 8 来源）。**回放输入是重建的**（原始模型引文未落库），`--stage A` 逐来源复现现场是重建可信度的自证。
- 测试：`npm test` 759/759、`check-extension` 18/18；新增 `tests/core/evidence-match.test.js`（19 例）与 `tests/server/body-fetch.test.js`（7 例，全注入、不联网）。未接管 3789 与 `data/`（真模型/真检索只在 3790 + 人工测试库上跑过）。
- 三轮审核后的修订：数值按完整数字+单位比对、反驳必须有同对象/同年/同指标/同单位的另一数值、正文引文只有能逐字定位到选中段落才标 `web_body`、排他性说法只看引文同分句、「全国」为弱别名且地域**分句优先**、同比百分比可由材料两个数值算出（`derived_ratio` + 算式 + 统计单位提醒）、发布方（联合国/统计局）不作核对对象、转写差异只认汉字差异。比较差（比去年少 N）只记"缺比较基数"、不推翻主句支持；比例算得出但算不对记 `ratio_mismatch`。
- 检索额度可配：`SEARCH_DAILY_BUDGET`（0 = 不限，仍记账；默认博查 100/天、SearXNG 50/天），`/api/status` 的 `search.budget` 与 `node tools/search-budget.mjs <data-dir>` 可查当日用量。全库复跑时 27 条 `search_unavailable` 就是当日额度用尽（`budget_exhausted`），不是判定结果。**版本再升**：立场提示词 `v16`、`VERIFY.sourcePolicyVersion = 2026-11-21c`——旧结论标待重核、不自动弹、不复用；服务需重启才加载。
- 阶段 C（固定页面）：`node tools/eval-evidence.mjs --stage C`，5 个合成页面覆盖「摘要缺数值/正文也无/正文另一年份/受限页/多站转载同稿」。计数：触发 5/5 · 成功取文 4 页 · 失败 1（restricted）· 改变立场 2 · 净新增支持 2 · 期望违反 0。跑的是真实现（`createPageReader` → `htmlToParagraphs` → 定位 → verifier 编排 → `validateStances`），只有取数/检索/模型是桩。此过程发现并修了 `paragraph.index` 记成"定位第一段"的偏差（现在落到引文所在段，有回归）。`--stage A/B` 输出未变。
- 仍待：真实页面复测与修复前后截图（人口/Python/电动车）、第二标注者独立标注、正文补查的真实取文成功率与收益。

## 2026-11-20 合并后推荐流回归修复

- 「多视角」随画像页签显示。切换到「分析」时隐藏整个画像滚动容器，切回恢复滚动位置。
- 批次按事件产生时的访问与页面归属发送。恢复采集或回到前台时重新观察卡片，曝光门槛要求连续达标。搜索结果单列计数，平台分布仅使用首页或相关推荐样本。
- 源码、配置、测试及扩展脚本按职责改名为 `stream-analysis`。兼容既有 `/api/mine/*`、`mine.db` 和扩展消息名。旧客户端省略访问序号时继续使用原去重键。
- 全量测试 694/694、扩展静态检查 18/18 通过。隔离 Chrome 合成页面验证了双页签切换、多视角隐藏与滚动恢复。未运行真实 B 站或在线模型。

## 2026-11-19 多视角自动观察、常驻单专家与有用的等待状态

- 用户授权自动检测与补充、专家常驻在相关内容之上、一次只输出一位并下拉切换。已实现独立自动POST，后台/暂停/观看门槛/新线索/冷却/24小时6次门控；GET仍只读，不自动弹窗。不更改既有核验自动策略。
- 核心完成后衔接一位专家的生成与整卡复核，核心/专家各20/25秒期限；失败保留核心。切换只处理所选角色，同轮次角色模板缓存可复用；新字幕不清空当前事件的专家区。未识别事件时展示标题、最近字幕、观看与接收进度、固定专业阅读问题，不伪造评价。
- 新增 `automatic.js`、`docs/PERSPECTIVES-AUTO-DESIGN.md` 及自动/交互测试；策略升级为 `perspectives-2026-11-19.3-auto`。现有config只增一项有界自动进度（最近200内容），无新表或依赖；公共接入限多视角路由与后台转发。
- 验证：不监听端口的核心/多视角/扩展/模型/检索/存储/核验相关回归 **432/432**，扩展静态检查 **18/18**，新增与修改脚本语法、评测样本格式及差异检查通过。交互测试使用最小DOM和可控时钟，不等于真实浏览器；隔离E2E脚本已改，缺可选依赖且前轮端口授权未获准，未执行。仍未操作真实服务/数据，人工服务由用户重启。

## 2026-11-19 多视角改为事件补充与专业评价

- 用户反馈首版“识别不出明确归属的观点”，并明确将目标调整为多方面理解事件。已取消作者认同/观点类型作为主入口门槛，新闻转述、事实介绍、疑问和明确标题均可定位事件；私人偏好/泛指且无具体主题仍可及时结束。原局限判断降为可选附加字段，不改变既有核验模块。
- 新增 `src/features/perspectives/events.js` 和 `docs/PERSPECTIVES-EVENT-DESIGN.md`，在已有多视角模块内调整提取/搜索/资料整理，原始出处可回看。背景/经过/相关方/回应/影响分组，保留单方声称、争议及通用背景区别；缺失维度显示待查问题，不宣称事件全貌。
- 八类角色增加事件任务与条件性评价，版本 `2-event`；专业卡新增引用本卡事实的 evaluation、评价标准和适用前提，生成后整卡复核。核心与专业仍各两次模型调用、20/25秒期限，专业按需复用资料。
- 策略升级为 `perspectives-2026-11-19.2-event` 使旧门控结果失效；修复缓存查找会跳过最新失败而命中历史不足结果的问题。公共接入仅在既有多视角路由和后台转发增补 event_id，无新表、无新权限、无生产依赖；本轮不改模型供应商。
- 事件版不监听端口的核心/多视角/扩展/模型/检索/存储/核验回归 **417/417**，扩展静态检查 **18/18**，语法/评测样本格式/差异检查通过。浏览器验收脚本已改为事件样例；未运行，缺可选 puppeteer-core，前轮端口权限申请未获准。不操作真实服务和数据，不替用户重启人工服务。


## 2026-11-19 多视角首版接入（默认关闭，待真实验收）

- 用户已审核方向并授权实施。新增 `src/features/perspectives/`（模板、角色、纯函数判断、可取消队列、编排、存储与说明）、`extension/content/perspectives-panel.js` 和独立测试；原两份多视角计划未改。八个角色的 Prompt 已版本化，默认只在用户展开后生成两类。
- 手动触发，核心先返回、专业卡按需追加；有不适用/偏好/事实分流、上下文/证据不足、超时、取消和部分成功兜底。保留原句范围与来源标题/摘要，不抓全文或音视频，不将不同角色当独立证据。
- 启用 `PERSPECTIVES_ENABLED=1`；默认关闭。不操作真实 3789/data，不新增生产依赖或扩展权限。公共接入为 ai/search/app/main/store、background/overlay/manifest；原存储测试增补两张新表期望。修复 check-extension 的空格路径解析，以便在当前目录运行。
- 实跑结果：不监听端口的核心、多视角、模型、检索、存储及核验相关回归 **374/374** 通过，扩展静态检查 **18/18** 通过，新增模块/前端/验收脚本语法检查及 `git diff --check` 通过。完整测试被本地端口监听 EPERM 阻断，额外权限申请未获准；不能声称全套回归或真实 B 站验收通过。
- 新增 `tools/e2e/perspectives-check.mjs`，使用共用 harness、全新未登录 profile、本地合成页面和固定响应，默认 3792，可生成桌面/窄屏截图；本次未运行（端口权限未获准，且现有可选 puppeteer-core 不在工作区）。不会自动安装依赖。
- 当前来源独立性是域名/相似度/已识别原报告的启发式；严格局限提示较保守。8–15 秒首结果、准确率目标均未实测，模型与摘要语义、自然样例误报需人工校准。代码未提交。

## 2026-11-18 同视频追加反馈：案件名漏字、旧结论残留与重看重复

- 人工复测：2026-11-18 用户在同一视频上更新后复测，反馈“没问题”，并授权提交及创建 PR。这是该次人工体验确认，不代表整体准确率或误报率评测完成。
- 只读核对人工测试库：截图中的案件断言是新版 d 结果，两个来源均带 `subject_mismatch`，字幕案名比来源人名少一个叠字；信息倒卖句仍是 15:22 的 c 版旧结果，15:57 新轮次没有重核它。因此不是修复后又命中新版立场缓存，而是旧结论未进入重核调度。
- 案件名匹配增加有限规则：中文 2–4 字人名 +「案」与来源人名可省略「案」，叠字只允许相邻一个字的漏/多；引文必须包含同一金额，来源至少包含两项共有案情词，年份明确冲突仍降级。原始字幕、查询对象和来源引用不改写，匹配以 `basis=corroborated_case_name` 留痕并在来源下披露。不是任意人名模糊匹配，真实误匹配率待评测。
- 旧策略结论在下一次获准轮次优先恢复重核，直接安排前三条，超额进入待办，不再依赖新字幕抽取/选择器重复选中。`peek` 只读结果增加 `needs_reverification`，面板显示「旧结果 · 待重新核验」。门槛/冷却/每日自动限额不变，需手动启动时点击“现在核验”。当前版本为 `sourcePolicyVersion=e`、立场 v11、抽取 v9、规划 v6；输入进度仍为 a。
- 本次快照原始字幕 **311 条 / 3692 字**，全文相同文本 249 种 / 2908 字（全文去重会误删远处真正重复台词，故不这样处理）。同文且起点距代表帧 ≤3 媒体秒的保守合并为 **251 条 / 2933 字**，减少 **60 条 / 759 字**，原始数据不删。多数重复源于两次观看的采样起点偏移；新增字幕较上次完整，说明 DOM 补采在该次人工浏览中收到更多上下文，不能据此声称零漏采。
- AI 准备层与界面字数摘要共用相邻去重规则，允许隔行重看重复，远处真实重复保留。全部等价原始键随代表帧确认，避免去重后永久留待处理；原始接收字数与窗口待处理字数维持兼容。修复 `captureSummary` 只接受旧采集版本而把新版本写成 null 的诊断疏漏。
- 回归覆盖：合成案件名正反例（金钱、事件词、年份、不同字姓名）、旧结论即使抽取为空仍重核且跨轮完成、同文隔行重复与原键确认、新采集版本白名单。大字幕截断测试改用各不相同的合成文本，避免新去重规则把其原有预算前提消掉；没有修改固定 fixture。
- 验证：完整 `npm run check` **575/575**、扩展静态 **18/18**；追加界面说明后静态复查通过，案件/对象针对性 **17/17**，评测格式 **32 条**、`git diff --check` 通过。浏览器既有 **82 项断言均通过**；新增区段首次因测试脚本辅助函数错误、未等轮询及未展开面板失败，修正后用 `VERIFY_UI_FOLLOWUP_ONLY=1 E2E_NO_SANDBOX=1 E2E_PORT=3793 node tools/e2e/verify-check.mjs` **3/3** 通过，覆盖旧结果标记、字幕字数、案件匹配说明。均为新建未登录 profile、本地桩，未调用真实模型或检索。测试扩展副本已更新；服务及已打开页面须人工重启/重载后生效，不改写人工库历史结果。

## 2026-11-18 人工反馈：统计句漏采与数量对象误降级

- 分支 `codex/fix-verify-statistics-evidence`。只读排查用户指定的人工测试目录，没有重置数据库、启动该 profile 或接管测试/真实服务；测试扩展副本通过 `tools/update-test.mjs` 更新，生效需人工重载、刷新页面和重启测试服务。
- 开头统计句：现有记录留下指标名称，却缺后面的数值句，字幕常相隔约 7 媒体秒，抽取输入本身不完整。历史记录无法完全区分播放速度、采样时机与当时 DOM 行为；不能称为已经证明模型漏抽。增加字幕 DOM `childList/characterData` 变动时即时采集，保留每秒定时采样及 15 秒上报。补采只读当前已显示字幕，遵守前台/暂停/路由边界，不累计观看时长；`capture_version=2026-11-18.1`。无法从现有数据恢复漏掉的数字，需要重看。
- 来源误判：截图两站原本都在来源表内（tier 2）。本地 AI 缓存明确记录 `subject_mismatch`：模型 subject 带数量前缀，而断言对象只有名词。引入有限的数量修饰对象匹配（句首数量 + 明确量词 + 纯中文名词），不放宽型号/尺寸/年份/中文版本/地域边界；数量是否支持仍由逐来源比对判断，不直接按标题相似度给支持。`STANCE_PROMPT_VERSION=v10`、`sourcePolicyVersion=2026-11-18d` 同步失效旧错误缓存和旧结论。
- 顺带修复诊断丢失：`aggregateVerdict` 保留 `subject/downgraded/basis/scope`，与已有契约一致；此前这些原因只在 AI 缓存可见。
- 验证：`npm run check` **572/572**，扩展静态 **18/18**；`node tools/eval-claims.mjs --check` **32 条格式通过**；`node --check extension/content/capture.js`、`git diff --check` 通过。首次沙箱内的端口监听 EPERM 属环境限制，沙箱外完整重跑通过。
- 新增 `tests/server/verify-statistics.test.js` 使用合成名词和数值，覆盖数量对象、原有误报边界、AI 校验入口→来源聚合、降级诊断与 v9 持久缓存升级；没有复制个人浏览记录到 fixtures。`tests/ext/capture-transcript.test.js` 增加定时采样间短句与暂停/后台/换页隔离。
- 浏览器：`node tools/e2e/capture-subtitle-check.mjs` 通过（默认 3792、harness 新建未登录 profile、本地合成页面、实际 capture.js 和 Chrome MutationObserver）。覆盖短句、Text.data 更新、观看口径及暂停；不是实际 B 站验收，也没有执行真实模型/检索质量评测，尚不能宣称统计数据召回率或来源支持率已验证。

## 2026-11-18 第三轮审核 C01–C03 修复与提交验收

- **C01**：立场缓存 `STANCE_PROMPT_VERSION` 升至 **v9**，结论策略 `sourcePolicyVersion` 升至 **2026-11-18c**。旧 v8 对象/标题/年份校验缓存不再复用，旧 b 结论退出 fresh 与自动提示资格。持久缓存重启复用和「旧缓存 + 旧结论」同时存在的完整编排均有回归。
- **C02**：引文、来源标题和竞争对象共用中文短版本边界（可选分隔符、1–4 汉字 +「版」）。模型隐去青春版/标准版/增强版等后缀时不能把另一版本参数计入本款；两个独立高档模拟来源全链路验证为 undetermined、不自动弹窗。普通容量/配备/内置/支持及品牌前缀省略正例保留。
- **C03**：选择器非法输出、抛错、降级或未提供时，第 4–8 条及合并溢出均写待办和 `deferred(pending_budget)`；下一轮即使未再抽出旧句也能恢复，检索暂时失败不释放。每轮三条、待办 20 条/7 天约束不变。
- 新回归 `tests/server/verify-final-fixes.test.js` 共 **9 例**；修复前先记录失败，再验证通过。原始 C01–C03 反例已全部通过，未反改业务预期。
- 最终 `npm run check`：**565/565 单测、18/18 静态检查通过**；A01–A07 独立探针全部通过；评测格式抽取 32/立场 24/聚合 14 通过；离线聚合 **14/14**；`git diff --check` 通过。
- 隔离浏览器验收：`E2E_NO_SANDBOX=1 node tools/e2e/verify-check.mjs`，**82/82 通过**。使用 harness 的 3791 端口、全新未登录 profile 与扩展副本，仅本机静态页和桩；**不是实际 B 站采集验证**。结果位于 `ignore/temp/e2e-verify-yduuTs/`，工程日志为 `/private/tmp/ai-watcher-final-check.log`、浏览器日志为 `/private/tmp/ai-watcher-final-browser.log`。
- 评测目录中的已有报告保留为修复前历史证据；本次没有重新调用真实模型或检索。文档当前版本表已同步，历史审核与进度段保留当时状态。
- **边界与未完成项**：同名产品无法消歧；别名只支持中文品牌前缀省略；年份“款”表达未扩展；待办容量、追溯期、窗口预算仍待真实数据校准。T6 全链路取消/独立核验策略版本/来源快照、T7 人工复核/冻结保留集/真实检索与 B 站评测未做。不得据工程回归宣称低误报率已验证。
- 本次提交范围包含此前未提交的 T1–T5 改进、模拟评测工具/数据与历轮审核修复；未操作真实 3789 服务或 `data/`，未包含临时浏览器截图/profile。

## 2026-11-18 第二轮审核 N01–N07（已实现，未评测）

- 依据：[第二轮审核](VERIFY-IMPLEMENTATION-REREVIEW-2026-11-18.md)。上一节（F01–F10）修完后仍能复现七类问题：标题辅助用错了标题来源、别名过宽、年份误判、故障结论释放待办、合并溢出无去向、紧邻上一版策略仍可能弹窗、待办快照装不下就丢字段。本轮逐条修，回归在 `tests/server/verify-rereview-fixes.test.js`（6 例）。
- **N01 标题辅助归属**：取消 `claimTitle` / 待核视频标题路径——对象出处只能是**这条来源自己的标题与摘要**。`validateStances` 把 `source.title` 传给 `bindQuote` 的 `title` 参数，且先验对象身份（identity 锚点）再验参数归属；`basis:"title"` 的成立条件固定为「来源标题含对象 + 引文含该指标 + 引文无竞争对象」（`ai.js:1048-1065`、`claim-context.js:208-236`）。
- **N02 别名收紧**：删除 `sameObjectLoose`（任意包含），改为 `sameObjectStrict` = 逐字相同 或 `omittedBrandAlias`。该别名只有一种形态：短名是长名的**后缀**、多出来的前缀是**纯中文**品牌名、短名自身含字母或数字（「荣耀WIN2」=「WIN2」）。`AX2`（拉丁前缀）、`青岚X2青春版`（中文后缀）、`X2 Pro`（型号后缀）、`X20`（非后缀）都判为不同对象。**已知限制**：同名不同产品会按同一对象处理，这一层没有实体消歧（`claim-context.js:114-127`）。
- **N03 年份识别**：分两层——**来源文本**必须有「年」或区间分隔（`/(?:19|20)\d{2}(?=\s*(?:年|[-–~至]))/`），**锚点**可以是裸四位年份。于是 `2000mAh`、`1999元`、`X2000` 不再被当成「另一个时点」，只记 `unknown`（`claim-context.js:154-183`）。
- **N04 故障不释放待办**：`releasePending` 只释放非 `TRANSIENT`（`search_unavailable` / `judge_unavailable`）的结论；`narrowClaim` 的「已核过」集合也排除 `TRANSIENT`，避免一次检索失败把断言永久排除在候选之外（`verifier.js:164-172`、`207-211`、`624`）。
- **N05 合并溢出**：送选择器的上限是 `VERIFY.candidateClaims`（8）。抽出候选 + 待办恢复合并后超出的尾部进入 `selection.overflow`，同时作为 `deferred(reason=pending_budget, missing="本轮候选上限已满，未送选择器")` 留痕并继续留在待办；`selection` 新增 `extracted / restored / sent_to_selector / overflow / skipped_verified` 计数（`skipped_verified` 恒非负）（`verifier.js:228-230`、`263-265`）。
- **N06 结论策略版本**：`VERIFY.sourcePolicyVersion` 由 `2026-11-18a` 升到 **`2026-11-18b`**。上一轮（a）落库的结论不再 fresh、也不参与自动提示，必须重新核验后才恢复弹窗资格——紧邻的上一版同样失效，不是只拦更早的版本（`constants.js:112`；`verifier.js:52` 的 `openable` 与 `627` 的 `fresh` 都按当前值比较）。
- **N07 待办快照上限**：`PENDING_CLAIM_MAX_CHARS` 由 800 升到 **4000**（容纳合法 agent 候选：断言 + 4 锚点 + context + plan 实测约 1KB）；新增 `claim_state: "full" | "minimal" | "unsaved"`——装不下先退到最小集（`text/kind/query/t/context`）记 `minimal`，仍装不下记 `unsaved` 但**保留条目**，不无声丢字段；`verifier` 只恢复带 `claim` 的条目（`store.js:761-791`、`verifier.js:219`）。
- 本次实跑（同一工作树）：`npm test` → **556/556** 通过（含 `tests/server/verify-rereview-fixes.test.js` 6 例）；`node tools/check-extension.mjs` → **18/18**；`node tools/audit-verify.mjs` → A01–A07 全 PASS；`node tools/eval-claims.mjs --check` 32 条格式通过、`node tools/eval-verify.mjs --check` 抽取 32 / 立场 24 / 聚合 14 条样本检查通过。仍是工程回归结论，**不是**准确率或误报率结论。
- 文档同步：契约 §18.1（版本 b）、§18.3（selection 计数）、§18.5（来源标题 / 严格身份 / 年份两层）、§18.6（`claim_state`、4000）、§18.8（N01–N07 表）、§18.9（故障不释放、溢出）、§18.10（紧邻上一版失效）；规范 §6/§17；架构 §11 数据流与速查表。
- **未做不变**：T6.1 整轮期限与全链路取消、T6.2 独立 `verification_policy_version`、T6.3 来源快照诊断；T7 人工复核、冻结保留集、真实博查与真实 B 站评测。未提交 git、未操作真实 3789 服务与 `data/`。
## 2026-11-18 审核后修复 F01–F10（已实现，未评测）

- 依据：[核验改进编码审核](VERIFY-IMPLEMENTATION-REVIEW-2026-11-18.md)。审核结论是「七项探针已过，但新增反例仍能复现错误提示、未消解歧义、旧缓存绕过新校验、进度与待办异常」。本轮按 F01–F10 修代码，回归集中在 `tests/server/verify-review-fixes.test.js`（9 条用例，覆盖下列 F01–F08，另有受控别名用例）。
- **F01 引文归属**（`src/core/claim-context.js`）：`clauseOf` 改用完整分句范围（`clauseBounds`），竞争对象写在前面的分句不再被截掉；新增 `sameObjectLoose`（允许「荣耀WIN2」/「WIN2」这类品牌前缀同指，多出数字或型号后缀就算另一款）与 `competingMentions`（引文里出现同族另一款或另一个对象锚点）。`bindQuote` 现在的语义是：条件明确冲突 → `condition_mismatch`；引文里出现别的对象 → `ambiguous_subject`（多对象整段不再因为「含 subject」就采信）；被采信的指标不在对象所在分句 → `value_mismatch`；标题提供对象、摘要提供指标且无竞争对象 → `basis:"title"`。
- **F02 语义冲突**（`src/server/ai.js`）：`validatePlanClaims` 消解 claim/deferred 冲突——同一依据跨度存在 `ambiguous_entity` 待解析时，对应 claim 被暂缓（不检索），条数进 `dropped.ambiguous_conflict`；新增 `GENERIC_OBJECT_RE`，「这款设备/它/该款」这类泛指即使模型自称 `object_state=resolved` 也不算解析完成，丢弃原因 `generic_object` 并进 `deferred(ambiguous_entity)`。
- **F03 缓存版本**：`CLAIM_PROMPT_VERSION v7→v8`、`PLAN_PROMPT_VERSION v4→v5`、`STANCE_PROMPT_VERSION v7→v8`；`claimCacheKey(sources, version)` 与 `planCacheKey(sources, version)` 增加可测 `version` 参数，旧缓存因此彻底失效，不会绕过新的语义与候选校验。
- **F04 自动提示资格**（`src/server/verifier.js`）：`popup` 只为 `source_policy_version === VERIFY.sourcePolicyVersion`、且未被 `gate_override` / 用户标记「判错了」的结论挑选；旧版本与缺版本结论仍可查看但不能自动弹。`popup` 改为在完整数组上把不合格项置 `null` 后取下标，与返回数组一一对应（此前先过滤再取下标是错的）。
- **F05 条件冲突**（`claim-context.js` + `ai.js` + `verifier.anchorsOf`）：`scopeMatch` 从两分改三分 `matched/mismatched/unknown`；来源写了另一个年份 → `mismatched` → 立场降级 `condition_mismatch` 且不计票；`anchorsOf` 把 legacy `claim.context.qualifiers` 也纳入（四位年份 → `year`，其余 → `condition`）。
- **F06 待办**（`verifier.js` + `store.js`）：待办条目保存候选快照（text/kind/query/t/source/context，可选 semantic/plan）与 `policy_version`；`narrowClaim` 把待办候选并进本轮候选集，新字幕轮次也能补核；只有真的核出结论（`releasePending(round.results)`）或按常识明确处置后才释放——进入选择结果不算完成；键统一为 `claimKey(claim)`（文本 + 对象 + 限定 + 语用）。
- **F07 去重帧**（`ai.js` `prepareClaimSources`）：1 秒内同文本去重时记录「原始键 → 代表帧键」，代表帧被接受时重复帧的原始键也计入 `accepted_keys`；被去重的新帧把 `is_new` 让给代表帧。`windowSegments` 的 `pending_total_chars` 改为只统计真正未确认的字幕（重试/强制重核回放不算待处理）。
- **F08 规划缓存命中**：`planVerification` 的 cached 分支回传当前准备结果的 `accepted_keys`，不再让编排层退回全量 `fresh_input_keys`。
- **F09 进度容量**（`store.js`）：`processed_keys` 上限 1500 → **4000**，必须大于每条内容 2000 段字幕上限，否则长期使用会确定性遗忘已确认字幕。
- **F10 版本切换**（`store.js` `putVerifyProgress`）：`policy_version` 变化时不再把旧版本 `processed_keys` 并进新版本（从空集合重建），同版本内仍取并集；待办条目自带 `policy_version`，读侧只认当前版本。
- 另有语义修正：`validateStances` 接受 `options.claimText`，标题辅助归属成立时输出 `basis:"title"`（此时不回传 `subject`；标题来源当时仍可来自 `claimTitle`，已在第二轮审核 N01 收紧为「只用来源自己的标题」，见上一节）；`bindQuote` 的 reason 集合固定为 `quote_subject_mismatch | subject_mismatch | ambiguous_subject | value_mismatch | condition_mismatch`。
- 本次实跑（同一工作树）：`npm test` → **550/550** 通过（上一节记的 538/538 是审核前那一次）；`node tools/check-extension.mjs` → **18/18**；`node tools/audit-verify.mjs` → A01–A07 全 PASS；`git diff --check` 干净。这些仍是工程回归与缺陷场景复现结果，**不是准确率或误报率结论**。
- 文档同步：契约 §18.1/18.3–18.10（版本表、`extract_dropped` 新原因、`scope` 三分、`basis`、待办快照、popup 资格、F01–F10 表）、规范 §4/§6/§17、架构 §11 数据流。
- **未做不变**：T6.1 整轮期限与全链路取消、T6.2 独立 `verification_policy_version`、T6.3 来源快照诊断；T7 人工复核、冻结保留集、真实博查与真实 B 站评测；来源独立性、厂商升档、`partially_off` 文案、健康/运动门控仍停在「先评测再决定」。未提交 git、未操作真实 3789 服务与 `data/`。
## 2026-11-18 核验改进 S1–S5：对象归属、输入窗口、语用语义与候选去向（已实现，未评测）

- 范围：按 [改进计划](PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md) 的 T1–T5 修改运行代码，T6/T7 **未做**。下一节「2026-11-18 视频核验审核与首批测试」里「产品运行代码本轮未改」是审核那一轮的结论；本轮已改 `src/`。
- 新增两个纯函数模块（口径见 [VERIFY-SPEC](VERIFY-SPEC.md) §17、数据流见 [ARCHITECTURE](ARCHITECTURE.md) §11）：
  - `src/core/claim-context.js`：对象身份与引文归属。`entity`/`model` 是身份，`year`/`unit`/`condition` 是条件；`X2 ≠ X2 Pro`、`X2` 不匹配 `X20`；`bindQuote` 要求 `subject` 真在引文里，同一分句出现同族另一款型号记 `ambiguous_subject`。`verifier.anchorsOf` 改为传类型化锚点 `[{kind,quote,from,t}]`。
  - `src/core/transcript-window.js`：新字幕先占 3300 字预算、字幕总长上限 12000 字、剩余预算补最近上下文，返回实际送模型的键与 `pending_total_chars`。进度只确认真正送出去的新字幕。
- `verifier.js`：轮次新增 `input_policy_version / sent_input_keys / fresh_input_keys / processed_input_keys / pending_total_chars / omitted_context_chars / truncation_reason / extract_dropped / extract_raw_count / input_retry`（`processed_input_keys` 初始化即 `[]`，失败/降级轮次是空数组而非字段缺失）；peek 新增 `pending_total_chars / input_truncated / input_policy_version`（`pending_chars` 语义明确为「下一批大小」）；结论身份改为 `claimIdentity`（文本 + 对象 + 限定 + 语用语义），不再只按 `claim.text` 认领旧结论；`verify()` 把 `dropped`/`raw_count`/`accepted_keys` 交给编排层，进度确认取 `accepted_keys ∩ fresh_keys`（`verifier.js:700-702`）。
- `store.js`：新增 `verify_progress` 表与 `putVerifyProgress/getVerifyProgress/clearVerifyProgress`（`processed_keys ≤1500`，审核后升到 4000，见上一节；`pending ≤20`），`putVerifyProgress` 支持 `pending_replace: true`（本次清单即全部待办）；接入 `exportJSONL`（`type:"verify_progress"`）、`reset` 与 `main.js` 的 `--replay` 分桶。verifier 的 `syncPending` 在单候选、降级、正常选择三条路径都带 `pending_replace` 写入，已排上的候选核完即从待办移除，不必等 7 天 TTL。
- `ai.js`：抽取宽召回 8 条（`candidateClaims`），最终核验仍 3 条；`worthSearching` 只排除第一人称私人陈述（其余直接 `return true`，已无恒真三元写法）；`hasCheckableQuantity` 覆盖中文数量+单位；`selectClaims` 返回 `pending_budget`/`unselected` 并把被拒绝的「常识跳过」回填；`claim.semantic = {expression, attitude, object_state}`；问句/猜测进 `deferred(not_assertion)` 并计入 `extract_dropped.not_assertion`、`author_rejected` 丢弃、`ambiguous/missing` 对象进 `deferred(ambiguous_entity)`；`validateStances` 把 `subject` 锚定到引文。`extractClaims`/`planVerification` 的所有返回分支都带 `accepted_keys`（含缓存命中、空输入与降级）。
- 版本：`STANCE_PROMPT_VERSION v7`、`SELECT_PROMPT_VERSION v3`、`VERIFY.sourcePolicyVersion 2026-11-18a`、`VERIFY.inputPolicyVersion 2026-11-18a`、`DEFERRED_REASONS` 增加 `pending_budget` 与 `not_assertion`（`src/core/verify-plan.js:13`）。
- 本次实跑（同一工作树）：`node tools/audit-verify.mjs` → A01–A07 **全 PASS**（改动前 7 项失败）；`npm test` → **538/538** 通过；`node tools/check-extension.mjs` → **18/18**；`node tools/eval-claims.mjs --check` 32 条格式通过、`node tools/eval-verify.mjs --check` 抽取 32 / 立场 24 / 聚合 14 条样本检查通过。这些只说明工程回归与七个已知缺陷场景不再复现，**不是准确率或误报率结论**：评测集仍是模拟开发数据，标签待人工复核。
- 本轮曾列为缺口、现已补上的三处（文档此前写成「待决定/未修」，以代码为准已更新）：
  - `not_assertion` 进入 `DEFERRED_REASONS`，问句/猜测在 `deferred[]` 里可见（`reason=not_assertion`、`missing` 写明原因），不再只是 `extract_dropped` 里的计数。
  - `accepted_keys` 从 AI 层全分支回传，`verify()` 转交编排层，进度确认按 `accepted_keys ∩ fresh_keys` 计算（`verifier.js:700-702`）。
  - `worthSearching` 收尾清理：排除第一人称私人陈述后直接 `return true`，恒真三元已有意去掉。
- 新增回归：`tests/core/claim-context.test.js`、`tests/core/transcript-window.test.js`、`tests/server/verify-round-fields.test.js`（锁住「抽取统计进轮次」「待办核完即移除」）、`tests/server/verify-progress.test.js`、`tests/server/verify-guards.test.js`。
- 仍待校准（无真实数据支撑，不是缺陷）：`pending` 20 条上限、7 天追溯期、3300/12000 预算切分、`claimIdentity` 的成分选择，以及 `PRIVATE_TOPIC_RE` 的私人陈述词表。
- **未做**：T6.1 整轮统一期限/全链路取消、T6.2 独立 `verification_policy_version`、T6.3 来源快照式诊断；T7 人工复核、冻结保留集、真实博查与真实 B 站评测；来源独立性、厂商升档、`partially_off` 文案、健康/运动门控仍停在「先评测再决定」。因此**不能**声称误报率已下降或核验准确率提高。
- 未提交 git，未操作真实 3789 服务与 `data/`；自验一律临时库。

## 2026-11-18 视频核验审核与首批测试

- 用户要求审核视频内容正确性评估并构建用例。已新增 [审核报告](VERIFY-REVIEW-2026-11-18.md) 与 [测试集说明](../fixtures/verify-eval/README.md)：32条抽取、24条立场（25来源对）、14条聚合，全为模拟开发数据，AI草稿标签尚待人工复核。
- `tools/audit-verify.mjs` 使用固定模型响应与内存库复现7个反例：对象/引文护栏3例、候选提前截断、数字常识跳过、无数字事实被过滤、长字幕未送模型却确认完成。当前退出1是发现未修问题，不应改预期“刷绿”。产品运行代码本轮未改。
- `tools/eval-verify.mjs` 默认只校验，支持无网络聚合、显式真实模型固定资料及 legacy/agent 抽取对照，结果保存JSON/Markdown；`eval-claims` 修正空集成功、失败丢分母和宽松包含计分。新增18项数据/计分/聚合测试。
- 最终 `npm run check`：493/493 单测、18/18 扩展静态检查通过；样本两入口 `--check`、工具语法与 `git diff --check` 均通过。独立缺陷探针仍是7项失败，含义与工程回归通过不同。
- 真实 DeepSeek：legacy 56次逻辑调用，抽取严格样本匹配25/32、断言命中19/24、来源立场25/25；agent初次规划/选择34次调用，样本匹配26/32、断言命中21/24。模型运行均无失败，但存在歧义猜测、问句、转述归因问题；不是准确率验收，也不证明agent更好。
- 未做：修复运行逻辑、真实博查对照、真实B站验收、人工独立复核、保留集与自然场景误报率。未操作真实3789服务/数据库、未提交。数据和模型输出均为自编模拟内容，可复现命令见测试集README。

## 2026-11-16 公认常识不花检索（模型先验 + 代码护栏）

- 用户第五例（「霉味，腥味，锈味……自来水的怪味是哪来的？」）：「比如地下水家族从开始就与土壤岩层为伴，大量矿物质渗入体内，所以你天生带有苦咸的味道」——拟人化的科普机理，用户问"要不要核"。判断：不需要（可错性低、信息增益低、搜不到就是噪声）。用户随后给出更好的做法：**LLM 本身有知识库，非常确定的常识就不搜，有一点疑点才搜**。
- 已实现：选择器（提示词 `v2`）在同一次调用里多输出 `skipped_known`，只允许放"公认常识/教科书级机理"；代码侧两道路护栏——①含数字/年份/百分比的句子**不许**被"常识"跳过（`hasCheckableQuantity`）；②既被 picked 又被标常识时以 picked 为准。被跳过的断言记 `deferred(reason=common_knowledge)`，面板显示一行"有 N 句是公认常识，未做检索"，不产生档位、不计 tabs、不参与自动展开。
- 成本：**零额外调用**（复用已有的选择调用）。
- 真实对照（你那句话，真实模型 1 次调用）：`picked=[国标1000mg/L, 臭氧消毒残留果味]`、`skipped_known=[{i:0, why:"地下水溶解岩层矿物质致苦咸属常识机理"}]`——正是想要的分界。
- 浮层展示（子代理实现、本人复核）：待解析提示按三类给不同汇总文案（纯指代/条件、纯常识、混合中性说法），`common_knowledge` 的理由渲染成「（理由）」不加"缺"字；不产生档位、不计 tabs、不占自动展开。`E2E_NO_SANDBOX=1 node tools/e2e/verify-check.mjs` → **79/79**（改动前浮层 75/79），Before/After 同场景截图逐张核对。
- 回归：`npm run check` 单测 **475** 项、静态 **18/18**。
- **未做**：模型"我很确定"的判断本身没有评测（当前靠"不含可错的量"这条代码护栏兜住最危险的部分）；这类跳过会不会漏掉真正该核的常识句，需要真实使用样本。



## 2026-11-16 送整条字幕 + 正反例（承接"拼段"）

- 用户判断：只给新字幕不够，模型需要完整上下文才能判断该不该查；一条视频的字幕也就几千字，直接把全文贴上去。同时提出 zero-shot 是否太空洞、要不要 few-shot。
- 已实现：
  - **送整条视频的字幕**（`VERIFY.maxTranscriptChars` 4000 → 12000）：`inputSnapshot` 返回全部已采集字幕（按时间相邻拼段，`is_new` 标出本轮新内容）；本轮新字幕仍按 3300 字预算决定排队与进度，轮次只记录新字幕，诊断记录不会被全文撑大。
  - **空转保护**：全文重发会让每轮都重新看到核过的句子，所以候选先摘掉已存结论的、优先把 ≤3 条名额留给新内容；确实没有新东西时才回退到旧句子（否则阶段 1 展示挂不上已存结论）。有单测。
  - **正例/反例**：抽取（`v7`）与规划（`v4`）提示词各带一组——比喻里确有事实 → 中性查询；纯修辞 → 不抽 / deferred。选择器保持规则式说明（不加示例，避免把示例当模板）。
- 真实对照（同一段字幕「香烟，是如何让全人类一步步上瘾的？」，真实模型）：候选 2 条——「你是一株普通的烟草 却在全世界拥有12亿信徒」→ query「**烟草 全球吸烟人口 12亿**」（用户期望的"是否有 12 亿吸烟人口"）、「你是1万多年前生活在美洲大陆上的印第安人」→ 由选择器丢掉，不再发检索。
- 回归：`npm run check` 单测 **472** 项、静态 **18/18**；相应更新两处测试口径（字幕上限 12000；增量测试改为断言"新字幕范围推进 + 送入内容包含全文与新标记"，不再假设每轮只送 4000 字）。
- **未做**：few-shot 是否真的比 zero-shot 好，没有 A/B 评测；全文送入让单轮 prompt 变长（真实视频几千字，仍在预算内），长视频（>12000 字）会被截断且当前没有分段策略。



## 2026-11-16 字幕拼段（从"半句"到"整段"）

- 用户第四例（「香烟，是如何让全人类一步步上瘾的？」）：被核验的句子是「却在全世界拥有12亿信徒」「你是1万多年前生活在美洲大陆上的印第安人」——都是**半句或修辞**，前者是"烟草"的拟人化、后者是比喻开头，拿去检索自然全是无关结果。用户判断：根因是**字幕切分**，模型没有完整上下文就无法判断该不该查。
- 已实现：`prepareClaimSources` 增加 `passages`（`buildPassages`，按时间相邻 ≤12 秒拼段，段落内空格连接、段落间分隔符），发给模型的是 `passages[]` 而不是裸行；`validateClaims` 的逐字校验改为"必须逐字出自某一个段落"，**跨 12 秒跳转仍然拼不成一句**（§14 硬规则未放宽）。提示词（claims `v7` / plan `v4`）要求先读整段再抽，并明确修辞与比喻不是断言、确有事实时用中性表述写 query。
- 真实对照（同一段字幕、只换拼段、真实模型 2 次调用）：
  - 改前候选：「却在全世界拥有12亿信徒」→ query 含比喻词；「你是1万多年前生活在美洲大陆上的印第安人」→ 被当断言检索。
  - 改后候选：「你是一株普通的烟草 却在全世界拥有12亿信徒」→ query「烟草 全球吸烟人口 12亿」（正是用户期望的"是否有 12 亿吸烟人口"）；修辞那句仍被抽出但**被选择器丢掉**，不发检索。
- 回归：`npm run check` 单测 **470** 项、静态 **18/18**；新增段落拼接与载荷形状测试（3s/12s 同段、40s 另起一段；`is_new` 聚合）。
- **未做**：拼段只在 ≤12 秒内，跨更长停顿的"主语在十几行前"仍拼不起来（例如南大碎尸案那条「并不是民间传说的1000多块」）；段落的语义质量没有评测集。



## 2026-11-16 两段式核验对象选择（抽取放宽 + 选择收严）

- 用户第三例（「全网唯一：震惊全国的南大碎尸案分析推演」）：三条断言都落「待补证」，用户认为"截取的不太对、三个对象都没什么价值"。查库确认：三条其实**可核验且查询不离谱**（「南京 1996年1月 17号 18号 下雪」「南京市公安局 扬子晚报 悬赏通告」），落 `no_relevant` 是因为 1996 年冷案细节在可检索的公开网页里本来就没有；真正的问题是**价值排序**——模型挑了日落时间、下雪、悬赏通告这类气氛与时间细节，漏掉同一段里最有价值的「并不是民间传说的1000多块」（视频在更正流传说法）。
- 诊断：一次调用同时干四件事（抽断言 + 选 3 条 + 写查询 + 判歧义），前几轮加多少条"不要抽"都会被"具体性"拉偏，所以这次改**结构**而不是再加否定句。
- 已实现（用户选择"两段式"）：抽取先放宽召回（`VERIFY.candidateClaims = 8`），新增独立选择调用 `ai.selectClaims`（提示词 `v1`）：优先级①视频在更正/反驳流传说法 > ②具体数量/地点/时间线/判决 > ③官方通报与文件 > ④因果解释；排除气氛与环境描写、时间推进叙述、个人感受、私人作息与关系。序号逐条校验、≤3 条、按候选序号输出；选择失败/无 key → 保留原候选前 3 条并记 `selection.degraded`（不因筛选器挂了就少核）。轮次与响应新增 `selection` 字段。
- 回归：`npm run check` 单测 **469** 项、静态 **18/18**；新增 7 项（`validateSelection` 序号校验与定性词、`selectClaims` 缓存/降级/单候选、缓存键、编排只核选中的 2 条、筛选降级保留 3 条）。成本：每轮 +1 次模型调用（仅在有新字幕的轮次发生；选择结果按标题+候选哈希缓存）。
- **未做**：选择质量没有评测集；「这条没价值」这类更精细的用户反馈还没做；冷案细节命中率低是检索现实，不是这次能修的东西。



## 2026-11-16 误报修正：断言对象、立场 subject、「判错了」生效

- 用户反馈两件事：①「11.16全网炸锅…」自动核验出了 2 条结论，胶囊却仍显示「没有可核验的说法」；②「荣耀WIN2上手体验」出现一次「有出入」，原因是 Agent 把摘要里属于 WIN RT2 的 12070mAh 归给了 WIN2，用户已点「判错了」。
- ①是缺陷：状态取的是**最后一轮**的 `status`，而后续轮次只处理新字幕、恰好没抽到新断言（`no_claims`），于是把"最后一轮没新断言"显示成"这条内容没有可核验的说法"。已改为"已有结论就报 `done`"，并加回归测试。真实数据：该视频 3 轮，第 1 轮 `done`（2 条结论），第 2、3 轮 `no_claims`。
- ②的根因**不是缺正文**：断言原文「用上了12070mAh电池」没有主语，对象取自**标题**（荣耀WIN2），而邻近字幕 238.1s 明确说「WIN RT2则是更进一步」——那行被重复上报的相邻重复行挤出了 ±3 行窗口。摘要里两个数字都写全了，读正文同样要判断"这句话在说哪款"。
- 已按用户选择实现 A+B+C：
  - A 上下文与对象：`prepareClaimSources` 合并 1 秒内重复上报的同一句字幕；新增 `context.entity_source`（`local`/`title`/`desc`）记录对象来源。**没有**粗暴丢弃"无 entity 的数值断言"——那会误伤"2024年全国新能源车销量达到1000万辆"这类自足句。
  - B 判定侧确定性护栏：立场提示词 `v6` 要求每条 support/contradict 多给 `subject`（逐字取自来源）；代码校验"断言有核对对象而 subject 对不上 → 降级 irrelevant、记 `subject_mismatch`"；给不出 subject 同样降级（与 quote 同一条规则：宁可少报）。同一次调用，不增加任何请求。
  - C 反馈闭环：点「判错了」→ 结论标 `user_disputed`，之后**不再自动弹**（与 `gate_override` 一起被 `pickPopup` 排除），结论本身不改写；诊断报告单列「用户标记『判错了』」一节。
- 回归：`npm run check` 单测 **462** 项、静态 **18/18**；新增 5 项针对本例的测试（重复字幕合并、`entity_source`、`subject` 降级正反例、`judgeStances` 透传锚点、判错了生效 + 诊断）。
- 追加（用户第三例，「四川宿舍斩首案」）：三条断言里第 1 条（50多刀砍断头颅）搜到了原委、判定正确，第 2、3 条（「其中卢小青和小唐两个人不只是老乡」「早上六点就会起床」）是**私人关系与作息**，公开资料里没有，搜出来的是无关学校案例与法院通报。已修：①提示词（`v5` / plan `v2`）明确排除私人作息、关系与身份推断、现场细节、无公开记录的私人对话，并要求"说不出哪类公开资料能核对就不要抽"；②新增确定性门槛 `worthSearching`（任何数字/百分比，或对象命中视频标题），挡下的断言在 agent 策略下记 `deferred(missing_condition)`；③查询词不再机械拼接视频标题里的案件名。真实两例已被挡住，题面第 1 条与「它最高支持65W充电」「前代WIN只是Deco正面进风」等正例仍保留。
- 浮层「判错了」完成态（子代理实现、本人复核）：已标记结论按钮变灰「已标记判错」并加一行「你已标记这条判错了；这类结论不会再自动提示。」，来源与档位保留；`popupVerification` 再兜一层。`E2E_NO_SANDBOX=1 node tools/e2e/verify-check.mjs` → **72/72**（改动前浮层 68/72），Before/After 同场景截图逐张核对。
- **未做**：A+B+C 都是"减少误报"的方向，**没有任何准确率/覆盖率数字**；读正文（D）按用户顾虑暂不做——成本、延迟与注入风险都上升，且本例读正文也不解决归属问题。上一轮的类型重标同样没有 gold 集评测。


> 交接日期：2026-11-02。本文只写**已经跑起来的东西**与**下一步想做什么**（下一步只叙述，不做排期与实现规划）。
> 相关文档：`README.md`（怎么跑）、`docs/ARCHITECTURE.md`（架构与算法）、`docs/MOBILE-PATH.md`（移动端迁移）、`docs/CONTRACT.md`（集成契约）。
## 2026-11-16 类型误判修正与「手动核验」入口

- 用户反馈：一条时事评论视频被标成「观点」→ 门控 `not_applicable` → 浮层整块隐藏，找不到核验入口，且认为该视频确需核验。查库确认属实（`topics=news`、`content_type=观点`、note=「标题党社会评论，情绪化强」）。
- 根因：`LABEL_SYSTEM_PROMPT` v1 只给了 `评测|教程|资讯|vlog|娱乐|观点` 六个枚举名，**没有一条判定定义**，模型看到"情绪化社会评论"就自由发挥。影响面：主题落在可核验范围（news/tech/science/study）的 218 条里 **61 条（28%）** 被判成观点。
- 用户选择：改打标提示词 **+** 加手动核验入口；旧标注作废重标。已实现：
  - 提示词 v2 补六类判定（转述/报道/评论已发生的新闻政策数据事件=资讯；只有主体是作者主张、预测、价值判断且无可核对事实才算观点；语气与标题党程度不参与判定）。
  - 提示词版本进 `labelCacheKey`，`annotation.prompt_version` 落库；版本不一致的条目在 `labeler.enqueue` 里视为待标并重新入队；`store.labelCounts(version)` 把它们计入 `pending/stale`；新增 `tools/relabel.mjs`（默认只统计，`--yes` 才重标，模型不可用时拒绝用关键词兜底覆盖）。
  - 手动越过门控：`POST /api/verify {override_gate:true}` 只在 `trigger=manual` 时生效，自动轮次服务端忽略；结论与轮次打 `gate_override`，`pickPopup` 先过滤它们 → **永不自动弹窗**，自动展开限额不变；`peek` 的 `gate.status` 仍是真实判定。
  - 浮层在 `not_applicable` 页面给安静的「手动核验」入口（不自动启动、不自动展开、不加徽标）；`pending` 仍走原有重试后隐藏，`not_found`（内容还没入库）继续隐藏——那是死按钮。子代理实现时发现 `extension/background.js` 的 `verifyStart` relay 会把 `override_gate` 丢掉（hand_back 出来，由我补上，只转发手动触发，15 秒超时保留）。
  - 浮层验收（本人独立重跑）：`E2E_NO_SANDBOX=1 node tools/e2e/verify-check.mjs` → **64/64**；同一脚本用改动前浮层 → **54/64**，失败的 10 条正是手动核验的新断言。Before/After 截图同场景（`not_applicable`、1280×800）、逐张核对，且收窄前后三张 After 的 sha256 完全一致（说明收窄对 `not_applicable` 渲染零影响）。
- 证据：数据库**副本**上单条对照（同一模型 deepseek-chat，只换提示词）——「11.16全网炸锅！央M怒批…年轻人开始摆烂…」改前 `观点/not_applicable`，改后 `资讯/eligible`；`node tools/relabel.mjs --data-dir ignore/temp/e2e-manual-MqGrnv/data` 报 **417 条**旧版本标注。这是单条对照，不是准确率评测。
- **未做**：417 条没有实际重标（要花 417 次模型调用，等用户定时机），所以重标前旧视频仍按旧类型决定门控；类型判定准确率、`观点/资讯` 边界整体质量都没有评测数字。

## 2026-11-16 单 Agent 核验：搜索计划与有界补查（P1–P3 已实现，质量未评测）

- 用户要求按 [实施计划](PLAN-AGENT-SEARCH.md) 开发，并强调这次动的是事实核对逻辑、注意版本控制。已把文档基线提交到 `main`，新工作全部在 `feat/agent-search` 分支按三个提交推进（计划契约与模型出口 → agent 编排 → 检索预算/取消/请求计数）。
- **默认仍是 legacy**，只有 `VERIFY_SEARCH_STRATEGY=agent` 才走新链路。两类结论的复用身份带 `strategy`，互不冒充；不删历史结论、不清真实库、不改旧字段。
- 新增 `src/core/verify-plan.js`（纯函数：计划结构、锚点/查询校验、缺口码、预算/期限、补查动作校验）；`ai.planVerification`（一次调用给出断言+问题+锚点+首个查询）与 `ai.refineSearchPlan`（只允许 search|stop）；`search.js` 支持调用方额度、取消信号与真实请求计数；`verifier.js` 负责编排、合并去重、降级与 `deferred` 有界累计；诊断报告新增「检索计划与缺口」；浮层展示进度、待核验问题、停止原因与待解析提示。
- 口径与契约同步：`VERIFY-SPEC.md` §16、`CONTRACT.md` §14、`ARCHITECTURE.md` §10、README（环境变量与已知限制）。策略版本 `sourcePolicyVersion` 未改（默认策略没换，不无故让用户现有结论失效）。
- 回归：`npm run check` 全绿（单测 446 项 + 静态 18/18，agent 链路 13 项流程测试覆盖指代放弃、每轮 6 次外部请求上限、120 秒期限、重复查询与锚点丢失拒绝、越界动作不执行、规划失败不冒充 `no_claims`、两策略不复用、peek 只读）。
- 真实链路小规模冒烟（用户授权的 key，`zsh -c 'source ~/.zshrc'` 注入；数据在系统临时目录、`origin=synthetic`、不碰 3789 与 `data/`）：DeepSeek 与博查均为 live，一轮 3 条断言、外部检索 5 次、模型逻辑调用 7 次、耗时 9.8 秒、状态 `done`；两条断言各补查一次后合并重判，`deferred` 为空。**同一批输入两次运行结论不同**（一条 `consistent` / 一条 `undetermined·single_source`），因为真实检索结果本身会变——这不是评测数字。
- 浮层（P3 展示层，由子代理实现、本人复核）：运行中按 `last_round.steps` 说「正在分析待核验内容…／正在查找资料…／正在补充查证…」（legacy 文案一字不动）；结论折叠区补「待核验的问题／补充查证补到 N 条来源／证据缺口／停止原因」；结果区新增一行安静的待解析提示（不是结论、不带标签、不占自动展开名额）；预算与期限写进原有「采集与核验进度」。服务端配套修了一处：轮次原先只在开跑前与收尾各落库一次，运行中 peek 看不到步骤——改为步骤生成/更新时即落库（同一条步骤按对象身份就地更新，不重复记），`deferred` 也在规划后先落一次。
- 验收证据（本人独立重跑，不采信子代理自报）：`npm run check` → 单测 **448 项**、静态 **18/18**；`node tools/e2e/verify-check.mjs` → **48/48**（`verify-check-report.json`）；同一脚本用 `PANEL_PATH` 指向改动前的浮层 → **37/48**，失败的正是 11 条新增 agent 断言，原有 37 条全 PASS（说明新断言不是空转、老行为没退化）。Before/After 截图同场景、1280×800、同主题，已逐张对照（`ignore/temp/e2e-verify-mdswgs/agent-before-*.png` 与 `ignore/temp/e2e-verify-p0cst9/agent-after-*.png`）。
- 验收中发现的环境问题：本容器里 Chrome 自带沙箱起不来（`Requesting main frame too early!`），`verify-check.mjs` 的 `--no-sandbox` 改为只在 `E2E_NO_SANDBOX=1` 时加（默认行为不变，机器上本来不需要）；`acceptance.mjs` / `isolation-check.mjs` 同样问题**未改**，等真机验收时按需处理。`verify-check.mjs` 另加 `PANEL_PATH`，用来复现「改动前浮层」的对照；两处既有竞态（固定 sleep → 条件等待）一并修掉，断言未放宽。
- **未做**：P0（人工复核样本与 legacy 基线冻结）与 P4（A/B/C 对照评测）都需要人工标注；指代解析准确率、有效证据覆盖、错误提醒比例、请求费用**全部没有数字**，不能据本轮改动宣称核验率或准确率提高。冒烟用的是自编字幕文本，不代表 B 站采集与真实视频验收。


---

## 2026-11-16 单 Agent＋博查与 AI 测试数据规划

- 用户要求先记录实施计划：将现有按断言 query 检索的流程升级为“理解上下文、制定搜索计划、调用博查、按证据缺口有界补查”的单 Agent 核验流程。详见 [实施计划](PLAN-AGENT-SEARCH.md)。
- 配套 [AI 测试数据计划](PLAN-AI-VERIFY-DATA.md) 记录人工事实种子、AIGC 变体、人工复核、固定资料/真实检索两层评测及 A/B/C 对照。建议首批 30 个种子、约 120 条候选，数量尚未落实。
- 本次仅新增规划文档与交接入口，未修改运行代码、生成样本或调用模型/检索；未改变现有契约、阈值及用户测试环境。接口名、预算参数和排期均为拟议设计，后续实施和验证另记。多立场/多学科 Agent 由其他同学负责。

## 2026-11-16 核验阅读与来源体验修复

- 用户报告轮询回顶、403/404、核验成功率低与界面混乱。本轮已实现修复，尚未提交；没有重启用户服务或自动操作其浏览器。
- 面板采用稳定 DOM：按原句 keyed 更新，未变化轮询不重建条目；变化条目保留来源展开、焦点及滚动锚点。顶部结论计数/筛选、独立滚动结果区、底部操作栏；原句与原因在前，来源/上下文/诊断折叠。打开面板只查看，主动提前核验点按钮。
- 来源提供原文、按标题查找（Bing 搜索页）、HEAD 检查和“打不开”问题反馈；不拼造替代原文 URL。检查只允许当前内容已存来源，唯一外部出口仍 search.js；固定 DNS 地址、逐跳重定向检查、6 秒超时、每日 100 次缓存限额，区别 restricted/missing/unconfirmed。状态不参与事实结论，HEAD 200 不保证浏览器能打开。
- readOnly 读取原人工库：21 条结论中 consistent 1、no_relevant 10、only_low_tier 7、single_source 1、conflict_unclear 1、no_sources 1。仅降低支持数量阈值解释不了多数未定结果；样本少且非独立标注，不作为准确率。
- 对查询先去重复词再按完整词限长，避免对象/条件重复挤掉检索词；提示词强调单一事实。补充 Notebookcheck/中文站、Macworld、CNET 为行业媒体档位 3；中文/英文 Notebookcheck 同出版方去重，论坛与未知医疗站不升级。策略版本写入结论，手动核验不复用旧分级结论。独立支持/反驳数量和自动弹窗门槛未下降。
- 检索不足文案更准确区分“摘要缺信息”和“单一支持待补证”。可用来源增加不代表准确率已验证，需要继续真实使用校准。
- 验证：完整 npm run check **406/406** 单测与 **18/18** 静态通过（`/private/tmp/aw-panel-full-final.log`）。隔离 Chrome 本地桩 **31/31** 浏览器验收通过（`ignore/temp/e2e-verify-JMh3QO/verify-check-report.json`），含连续两次轮询、单条及其他条更新、焦点/滚动/展开保留、403 入口与 390px 窄屏；截图已检查。末次仅修正浏览器桩中单一支持标签与模拟文案矛盾，未改产品代码。
- 对原库三个公开来源作 HEAD 抽查，当时均 200，未复现用户浏览器 403/404；不宣称所有失效链接已修复。未读取网页正文，未调用真实 AI/付费检索，未把私人浏览内容加入 fixtures。
- 原人工测试副本用 update-test 升级，保留数据和 profile；用户重载扩展、刷新 B 站并用原命令重启 3790 服务后生效。

## 2026-11-16 人工体验反馈修复与日常测试

用户授权实施 `record.md` 反馈的全部修复；计划见 `docs/PLAN-DAILY-VERIFY.md`。以下为本轮新增实现，下面旧日期的测试数字保留为历史记录。

- 广告：扩展限定完整 BV/av 视频地址和明确 bvid 入口，过滤广告标记；服务端观测入口同样拒绝畸形或外部地址。首页/搜索/相关推荐均有回归，旧测试库中的历史广告不删除。
- 采集：只选主播放器读取时长，元信息变化可补报；前台连续媒体区间统计，跳转/后台不计，重复区间去重；发送串行，成功后才确认卡片/元信息去重，离线跨路由尾包内存重试；核验前等待字幕冲洗确认。
- 核验：首次 20%（30–180 秒），后续默认 60 秒+120 新字，每视频滚动 24 小时最多 6 个自动轮次。持久输入快照/轮次，3300 新字+700 邻近上下文字预算，失败/中断/无断言分开，不在收尾额外抽取；保留已有结论，历史版本随轮次导出。手动重核及失败重试可用，自动弹窗仍一次/视频、3 次/日。
- AI：原文与原文依据的对象/条件上下文分开；查询和立场同时使用限定。禁止无依据指代、画面实物身份、跨跳转字幕拼句与纯旧上下文重复抽取。去掉数字优先，不凑类型。来源信任和相关性阈值未放宽。
- UI：浮层宽度约束与长文案单行、状态条间距、抽屉避让；所有档位可反馈，任何页面可一键记录问题；可选分类/说明。离线问题队列上限 100，恢复后补交。暂停采集不影响用户主动提交问题。
- 本地诊断：兼容新增 debug_records 表；capture/verify_round 各最多 2000 条、issue 500 条；导出/回放/清空支持。新接口 `/api/issues`、`/api/diagnostics`；抽屉导出 Markdown 摘要，CLI `tools/diagnostic-report.mjs` 可整理 JSONL。诊断白名单不收密钥、请求头或整页。
- 人工环境：`tools/update-test.mjs` 升级现有副本，保留端口、库和 profile；已升级用户 `ignore/temp/e2e-manual-MqGrnv/extension`，端口仍 3790。未停止或重启用户服务、未自动操作其浏览器；用户需用原命令重启服务，在扩展管理页重新加载并刷新 B 站页。
- 验证：完整 `npm run check` 398/398 单测、18/18 静态通过（`/private/tmp/ai-watcher-check-20261116-final.log`）；最后增加新旧字幕边界校验后，相关 21/21 测试与 18/18 静态通过（`/private/tmp/aw-incremental-final.log`、`/private/tmp/aw-static-final.log`）。当前源码共有 399 条单测，最后一条在相关测试中运行。
- 浏览器：`verify-check` 24/24 通过，独立未登录 profile、本地桩页面，同时加载真实 overlay/verify-panel，涵盖长文案、1365/390/683 CSS px、DPR 2、抽屉避让、无断言续核、失败冲洗和弹窗限额。报告 `ignore/temp/e2e-verify-8IpQZZ/verify-check-report.json`；布局截图已人工检查。这里的窄 CSS 视口+DPR 2 是缩放等效布局检查，不冒充真实浏览器缩放手势或 B 站验收。
- `node tools/eval-claims.mjs --check` 报告没有评测样本；不代表核验准确率通过。未联网调用真实模型/检索，本轮未自动访问 B 站；新的提示词效果、广告 DOM 变体、播放采样仍需日常真实使用观察。fixtures 未改动；本轮未提交。

## 2026-11-16 接手修复与继续点

- 时钟：默认 `--clock real` 使用系统时间；新增 `--clock dataset` 冻结于启动时数据末尾 +1ms，`npm run demo` 已接入。不再按数据是否晚于今天自动切换。CLI 与回放边界的回归测试已补，fixture 未改动。
- 验收隔离：`tools/e2e/harness.mjs` 统一新建数据库、profile 和扩展副本，后台地址和 manifest 权限同步替换到 3790+；拒绝真实端口和已占用端口，只等待本次子进程就绪。acceptance、behavior-session、refresh-check、behavior-e2e、verify-check 已接入。AI key 只读环境变量。
- 人工评测：`docs/MANUAL-EVALUATION.md` 已写，`node tools/prepare-test.mjs` 可准备人工测试扩展和空目录。
- 已运行完整 `npm run check`：**382/382 单测、18/18 静态检查通过**；首次沙箱内监听 EPERM 后，获准在沙箱外完成检查。日志 `/private/tmp/ai-watcher-fixes-check.log`。
- 仅本机 Chrome 隔离验收 **已通过**：`node tools/e2e/isolation-check.mjs` 实际加载 MV3 扩展，通过 runtime 消息访问真实 background，确认只连 3792、空测试库、AI 降级；未访问 B 站或调用 AI/检索。报告 `ignore/temp/e2e-isolation-lvF8ZE/isolation-report.json`。此前 `ERR_BLOCKED_BY_CLIENT` 的原因是 Puppeteer 默认加入 `--disable-extensions`，已用 `enableExtensions: true` 修正测试启动选项。测试完成已关闭临时浏览器与服务。真实 B 站采集链路仍需人工评测。
- 原接手报告保留初次审阅的历史失败结果；本节为修复后的进度。

## 1. 一句话现状

一个能在**真实 B 站**上跑通的功能 demo：用户刷视频时，扩展采集"屏幕上看得见的内容"，本地服务做确定性统计 + DeepSeek 打标，右下角悬浮球点开就是**三画像对照**（平台给的 / 你点的 / 你写的目标）＋六条证据式提醒 ＋ 一组"可以点开看看"的推荐。

- 代码：62 个文件，10 次提交，工作区干净。
- 测试：`npm test` **364 / 364**；扩展静态检查 **17/17**。
- 真机验收：`tools/e2e/acceptance.mjs` **21/21**；刷新策略 `refresh-check.mjs` **11/12**；行为门槛补证 `behavior-session.mjs`（10 个视频 → `sample_n=10`、`D(U,P)=0.2427`）。
- 线上库（用户真实浏览）：243 条内容 / 307 次曝光 / 7 次行为；AI 缓存 217 条（打标按内容哈希复用）。

## 2. 现在能做什么

| 能力 | 用户看到的 | 说明 |
| --- | --- | --- |
| 采集 | 悬浮球上的"已采集 N 条 + 当前集中主题" | 只读 DOM：标题 / UP 主 / 时长 / 播放量 / 简介 / 热评 / 已显示的字幕句；不取字幕文件、不读音视频流、不拦截网络 |
| 行为记录 | 抽屉「行为 vs 曝光」 | 只在用户**真的点开**视频时记 `open`，播放 ≥5s 才补 `watch`，搜索页记 `search`；同会话去重 |
| 目标 | 抽屉「我的目标」 | 一句话 + 意图模式 → AI 结构化成主题权重；关键词兜底；「放松」类诉求有确定性兜底（`applyRelaxIntent`，游戏/动漫/影视合计 0.4） |
| 画像 | 「主题分布」百分比条 + 折叠区里的熵 / 重复率 / 来源集中度 / `D(U,P)` / `D(G,P)` | 首屏只留结论、分布、建议、推荐、目标；其余收进「展开细节」 |
| 提醒 | 「结论」区 | 六条规则（输出集中 / 目标差距 / 行为差距 / 重复偏高 / 来源集中 / 范围收窄），门槛不满足时写明缺什么 |
| 建议 | 「建议」区 | 每条带 `topic`，证据必须同主题；库里没有同主题内容时给「去搜索：xxx」 |
| 推荐 | 「可以点开看看」 | 候选 = 刷到但没点开的内容（含搜索页结果），确定性贪心排序，AI 只写一句理由 |

## 3. 代码地图

| 目录 | 职责 | 关键文件 |
| --- | --- | --- |
| `extension/` | Chrome MV3：采集 + 悬浮窗 | `content/capture.js`（扫描与上报）、`content/overlay.js`（悬浮球与抽屉）、`background.js`（**唯一** fetch 出口）、`extract.js` → 软链接到 `src/adapters/bilibili/extract.js` |
| `src/adapters/` | 平台适配器（唯一与平台绑定的一层） | `bilibili/extract.js`（纯函数：`extractHomeFeed/extractSearch/extractVideoPage/canonicalizeUrl/parseCount/parseDuration`）、`replay/generate.js`（固定种子合成日志） |
| `src/core/` | 分析核心：纯函数、无 I/O、不读时钟 | `ring.js`（手写环形队列+计数表）、`heap.js`（手写小根堆）、`metrics.js`（熵/重复率/距离）、`analyze.js`（`buildSnapshot` 六条规则 + `parseGoalText` + `applyRelaxIntent`）、`recommend.js`（`rankRecommendations`）、`constants.js`（主题表/阈值/权重集中在此） |
| `src/server/` | 本地服务（零依赖） | `app.js`（`createApp(deps)`，全注入）、`store.js`（`node:sqlite` WAL）、`ai.js`（**唯一** LLM 出口）、`labeler.js`（标注队列 + 叙述缓存 + 建议清洗）、`main.js`（CLI） |
| `tests/` | 364 条单测 | `core/` 141、`server/` 204、`ext/` 19 |
| `tools/` | 验收工具 | `check-extension.mjs`（静态检查）、`e2e/acceptance.mjs`、`e2e/refresh-check.mjs`、`e2e/behavior-session.mjs` |
| `fixtures/` | 合成回放数据 | `replay-14d.jsonl`（680 曝光，逐字节可复现） |

## 4. 必须知道的口径（改代码前先读这段）

1. **曝光 P 只统计 `home` / `video_related`**。搜索页结果是你主动拉的，另计 `window.search_pull_count`，不进 P、不进熵/重复率/来源集中度。
2. **曝光去重按"访问"**：同一 `(session, page_context, canonical url)` 只算一次；换页或新会话才算新曝光——这样"重复曝光率"才真的在数重复。
3. **视频页的 `page` 只补全元信息**（简介/热评），不算曝光；用户点进去这件事记在行为侧（`open`）。
4. **`open` + `watch` 对同一内容合并成 1 个行为样本**，门槛 `minBehavior = 10`。所以短会话里 `U` 不可用是**设计**，不是 bug；界面必须写"有效正向行为 N 条，低于门槛 10"而不是硬给数字。
5. **阈值是演示校准值**（曝光 ≥20 / 已知主题 ≥60% / 熵 <0.45 / `D` >0.30 / 重复率 >0.35 / 单一来源 >0.40），比规划书的 50/80% 低，否则一次会话永远看不到提醒。界面与 `alerts[].thresholds_used` 原样披露，不冒充学术标准。
6. **合成数据必须标 `origin="synthetic"`**，界面常显 `data_mode`。演示库（`data-demo/`）与真实库（`data/`）分开，混用会得到 `mixed`。

## 5. 运行与运维

```bash
# 服务（3789，真实库 data/）
zsh -c 'source ~/.zshrc; npm start'

# 装扩展：手动（持久，推荐）：chrome://extensions → 开发者模式 → 加载已解压 → 选 extension/
#           或一次性：npm run chrome（CDP 装载，不跨浏览器重启）

# 断网/无 key 演示（合成数据，data_mode=synthetic）
npm run demo

# 质量
npm test && node tools/check-extension.mjs
zsh -c 'source ~/.zshrc; node tools/e2e/acceptance.mjs'
```

**端口纪律（踩过的坑）**：3789 是用户真实使用的端口，任何自验/子任务一律用 3790 以上。曾有一次测试服务占用 3789，把用户真实浏览数据写进了临时库。

**数据在哪**：`data/aiwatcher.db`（SQLite）、`data/ai-cache.jsonl`（AI 打标缓存）。清空：抽屉「清空」或 `POST /api/reset`；搬走：`GET /api/export`（JSONL）。两者都在 `.gitignore` 里。

## 6. LLM 调用清单（全部集中在一处）

只有 `src/server/ai.js` 会发 LLM 请求（有静态断言锁住）。四个功能点：

| 功能 | 触发 | 每次量 | 缓存 |
| --- | --- | --- | --- |
| 内容打标 | 新内容入库 | ≤8 条/请求，并发 2 | 按 `sha1(title\|desc\|comments)`，重复曝光 0 请求 |
| 目标结构化 | 用户点「保存目标」 | 1 次 | 无（用户手动触发） |
| 叙述 + 建议 + 推荐理由 | 数据指纹变化时 | **1 次**（三者合并） | 按指纹；重复打开抽屉 0 请求 |
| — | 无 key / 报错 | 不发请求，走关键词与模板句，`why` 为 null | 降级结果**不写缓存** |

实测特征：数据不变连点两次抽屉 `requests` 不增；只有曝光变化 +1；全新内容 +2（1 打标 + 1 合并）。打标文本量很小（首页卡片只有标题），成本随**唯一内容数**增长，与曝光次数无关。

## 7. 已知限制与技术债

**影响用户**

1. **评论需登录态**：未登录时 B 站评论区只有"登录后查看"，`comments` 为空。抽取逻辑已用本地 DOM 复刻验证（8 条上限、穿透 `bili-comments` shadow root），未登录不绕过。
2. **未登录首页是大众热门流**，不是个性化推荐；画像要准必须登录。
3. **CDP 装载的扩展不跨浏览器重启**（Chrome 156 已忽略 `--load-extension`），长期用走 `chrome://extensions` 手动加载。
4. **手动刷新会丢焦点**（内容不丢）：refresh-check 11/12 的那 1 项。
5. **`minBehavior=10`** 意味着点 1—3 个视频算不出 `D(U,P)`，界面会说明缺多少证据。

**影响维护**

1. **`extension/extract.js` 是软链接**指向 `src/adapters/bilibili/extract.js`。Git 可能将它检出为文本占位文件，Chrome 手动安装使用 `npm run prepare-extension` 生成的目录。
2. **合成日志生成器已与目标解析解耦**：`generate.js` 自带冻结的目标向量。以后可以放心改目标算法，不会带偏 `fixtures/`（这个坑踩过一次，两个 determinism 测试红）。
3. **`--seed` 会清空服务同款库**（默认行为，会打印清了多少条）；`--append` 才追加。演示库务必独立 `--data-dir`。
4. **时钟（2026-11-16 更新）**：默认 `--clock real` 使用系统时间。演示显式指定 `--clock dataset`，冻结在启动时数据末尾 +1ms，包含半开窗口的最后一条记录；启动日志标 `(dataset, frozen)`。空库不能启用 dataset，需先在独立目录灌数据。冻结模式不适合持续采集。
5. **建议 schema 在演进**：`topic / basis / evidence[{content_id,title,url,count}] / search{keyword,url}` 是后来加的（只增），扩展里不得硬编码搜索地址（地址一律由服务端给）。

## 8. 下一步：内容可信度核验（只叙述）

### 8.1 用户设定的目标

当用户点击一个内容时，帮助他判断这条内容**是否全面、客观**。具体设想：先判断当前观看的是哪类内容 → 如果是资讯/知识这类"事关对错"的内容，就上网搜索相关关键词求证 → 如果与事实不符/偏离/不完全正确，弹窗提醒并给出求证链接；如果是正确的，则只在用户点开弹窗时显示"内容无误"，并可推荐几个相关链接。

### 8.2 这件事在项目里的位置

它不是我新加的一块功能，而是把已有的"**内容价值**"维度从"这条内容对我有没有用"扩展到"这条内容说的对不对"。现在的画像是**横向的**（你看的是什么、和你的目标差多远、有没有变窄），这一步是**纵向的**（单条内容本身站不站得住）。前者的结论永远只对"样本分布"负责，后者必须对"这条内容的具体断言"负责——两者的证据标准和免责口径完全不同，实现时要分开写、分开显示。

它也天然接住了老师建议里的两条：完整推荐一个事件的多方位报道、分析内容的营养价值。区别在于：那时靠人工维护的参考池，这里是靠外部检索自动化——**能力更强，风险也更高**。

### 8.3 它大概怎么跑（叙述，不是实现方案）

1. **门控**：先判断这条内容该不该被核验。娱乐、vlog、纯观点、玩梗类的"对错"没有意义，核验它们只会制造噪音和误报。判断依据可以来自已有的 `topics` 与打标得到的 `content_type`，而不是再引入一个新模型。
2. **抽断言**：从标题、简介、热评里抽出**可被外部核验的具体陈述**（数字、时间、事件、因果、引用），而不是对整条内容给一个笼统的"真/假"。一条视频里可能只有一两句话是可核验的，其余是作者观点——这个区分必须在输出里体现。
3. **求证**：拿这些断言去检索，找**多个独立来源**，看它们是否一致。关键不是"搜到了什么"，而是"**是否互相矛盾**、是否只有单一来源、是否明显偏离常识或官方口径"。
4. **分档输出**：与事实不符 / 部分偏离 / **无法判定** / 未发现问题。前两档才主动打扰用户，后两档静默，用户点开才看得到。（原设想的"信息不完整"档位已于 2026-11-06 去掉，理由见 `docs/VERIFY-SPEC.md` §2.1。）

### 8.4 必须提前想清楚的边界（不排期，但会影响设计）

- **"搜不到"不等于"错"**。绝大多数真实内容你搜不到反证，这不是错误证据。没有证据时唯一诚实的输出是"无法判定"。
- **观点与事实必须分开**。视频里"我认为 X 会崩"不是可核验断言；"X 在 2024 年涨了 30%"才是。把观点当事实核验，是这个功能最容易出的丑。
- **单一来源不能算"一致"**。两个媒体转同一篇通稿不算两个来源。
- **时效**：去年的数据今年可能已经变了，结论要带时间戳与适用范围。
- **打扰成本不对称**：误报"这条是错的"比漏报一次更伤——用户一旦被冤枉两次，就会关掉弹窗，功能等于废掉。阈值应当明显偏向"不打扰"。
- **和现有免责口径一致**：不能说"这条内容虚假"，只能说"在检索到的来源里存在矛盾/未找到支持"；每条结论必须能点到具体链接。
- **成本与延迟**：每次点击至少一次检索 + 一次判定，比现在的打标贵一个量级。可能需要"只对用户停留超过 N 秒或主动点开核验按钮的内容做"，而不是每条都跑。

### 8.5 与现有代码的衔接点（只点到位置，不展开设计）

- 记录层：`ContentItem` 已有 `topics`、`value_notes`、`facets`，核验结果适合挂在 `value_notes`（扩展）或新开一个平行字段，而不是塞进现有的打标结果里混用。
- 分析层：现有六条规则都是**窗口级统计**，核验是**单条内容级**判断，不要写成第七条 alert——它会污染提醒的语义。
- 交互层：抽屉现在有「结论 / 主题分布 / 建议 / 可以点开看看 / 我的目标」，核验提示适合作为视频页上的**独立浮层**（用户在视频页时才有意义），而不是塞进抽屉。
- AI 出口：新增检索与判定仍然只能走 `ai.js`（外加一个新的"外部检索"工具），保持单一出口与账号级成本可控。

### 8.6 建议先把这三件事定下来再动手

1. 判定结果的档位与文案（尤其"无法判定"这一档要不要给用户看）；
2. 打扰策略（什么情况下主动弹、什么情况下静默）；
3. 检索源范围与来源可信度分级（否则"多来源一致"这句话站不住）。

---

### 8.7 进度（2026-11-05）

已实现（未做真机验证，待 `docs/TEST-SUBTITLE.md` 的结果）：**屏幕字幕与观看覆盖采集**（契约 §11；字幕只读屏幕上显示的那一句，并记录用户真的看过的区间。注意：因为只拿得到显示过的字幕，**无法**告诉用户"跳过的部分说了什么"，只能说"你只看了 X%"，见 `docs/VERIFY-SPEC.md` §3）、**核验阶段 1**（门控 + 断言抽取，`GET /api/verify`，不联网检索）。
已实现：**检索适配器** `src/server/search.js`（SearXNG / 博查可切换；串行+最小间隔、缓存、每日额度、引擎熔断、相关度过滤、摘要清洗；不用 Google 系，见 `docs/IDEAS.md` §3.1 与 `docs/PLAN-VERIFY.md`）。
已实现（2026-11-06）：**立场判断、档位聚合、落库与接口**（`POST /api/verify` 启动、`GET /api/verify` 读取、`POST /api/verify/feedback`；口径 `docs/VERIFY-SPEC.md`，契约 §12）。真机首批结果与发现见 `docs/PLAN-VERIFY.md`「阶段 3 + 4 已实现」。
已实现（2026-11-09）：视频页核验浮层（阶段 5，`extension/content/verify-panel.js`，见 `docs/PLAN-VERIFY.md`）。未做：评测集与阈值校准（阶段 6）。口径草案见 `docs/VERIFY-SPEC.md`；平台协议核查与使用纪律见 `docs/COMPLIANCE.md`。
一个修正：本文 §8.3 说门控可用"打标得到的 `content_type`"，但此前 `content_type` 并没有落库；现已并入 `items.value_notes.content_type`（旧数据没有，门控退回只按主题）。

## 9. 接手清单

**第一天上手**：`npm test` → `npm run demo` 看合成画像 → `npm start` + 手动装扩展 → 真实刷 2 分钟 → 打开抽屉对照 `docs/ARCHITECTURE.md` 里的口径表和代码。

**最容易踩的三个坑**：① 3789 端口（用户真实库）；② 改目标解析前先看 `generate.js` 是否还在 import（现已解耦，但别把它接回去）；③ 改 `overlay.js` 后必须 `node --check` + 刷新扩展，CSS 插错会让整个悬浮球不渲染（踩过一次）。

**判断"能不能改"的三个测试**：`tests/core/determinism.test.js`（确定性）、`tests/server/llm-single-exit.test.js`（LLM 出口唯一）、`tools/check-extension.mjs`（扩展不越权：fetch 只在 background、链接必须带标题、首屏不显示指标数字）。
