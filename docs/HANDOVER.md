# 开发交接

本页记录接手时需要关注的状态。各模块规则从[文档索引](README.md)进入。此前实现、复审和验收材料按原版本保留在[历史索引](archive/README.md)。

| 事项 | 当前状态 | 接手后优先核对 |
| --- | --- | --- |
| 产品方向 | 中期后以用户需求推荐为核心，推荐观察、内容核验和专业视角继续提供辅助判断 | 新功能先核对[项目边界](../AGENTS.md)。浏览分析 E9/E19 的平台意图和画像措辞仍待处理 |
| 事件核验 | [16d 方案](PLAN-VERIFY-EVENTS.md)已做离线回归，覆盖抽取、直接引文、重核与去重 | 原视频复测时对照 `claim.context.event`、`assessment_sources` 和 `last_downgrade`。真实检索与模型效果待验证 |
| 断言上下文 | [16c 修复与验证](PLAN-VERIFY-CONTEXT.md)已完成离线回归 | 重新加载扩展并重启本地服务，复测原视频的指代、分年引文和负增长。旧指代可回看 20 行、60 秒。`VERIFY.manualTestLimit` 已恢复为 `null`（按护航档位限额） |
| 事实核验 | V2 输出三档来源和六种判定，旧四档仍可读取，博查优先，证据不足时可用 DeepSeek Search 补查 | 用现有 v1 固定资料做回归。真实检索覆盖、自然场景误提醒和费用另测 |
| 凭据 | 服务连接支持配对、保存、测试连接、退出配对与删除。系统钥匙串缺失时有明确降级 | 实机验证钥匙串与恢复路径。测试使用独立凭据和数据目录 |
| 专业视角与浏览分析 | 专业视角支持手动及用户开启后的自动运行。浏览分析独立采集并展示事件依据 | 合成浏览器验收与真实 B 站、模型效果分别记录 |
| 测试集 | 现行测试规划和验收用例统一在仓库管理。事实核验 v1 的历史分组见下文 | 依[测试场景](TEST-B.md)优先补双库清空、在途任务、跨标签提醒和恢复。执行和交付见[测试脚本](TEST-C.md)与[分工验收](TEST-D.md) |

2026-12-18 审核问题修复（仍以错句召回为重心，策略 `2026-12-18c`，`PLAN_PROMPT_VERSION=v20`、`REFINE_PROMPT_VERSION=v8`）：①二轮检索不再被 `query_en` 直接短路，Knowledge 轨道先把缺口交给 `REFINE`（原 v7，查询禁用词分离后升 v8）做中文证伪改写，无可用改写/改写器不可用/模型预算不足时才用 `query_en` 兜底，两种路径都占用每条唯一改写槽位并计入 `requests.refines`。②`fetchBodyForClaim` 改为每条断言最多补查 2 页（首轮/二轮各 1 页，URL 去重），解除 `ledger.claims` 的一票锁死。③`verify-track.js` 补齐消化/胃肠、肾上腺素/激素/神经、腰椎/椎间盘/骨、穴位/近视/视力/眼科、皮肤、血液、肝脏、肾脏、睡眠、致癌/防癌、预防、检测/筛查等词。④来源目录：`nhs.uk` 合并为唯一 Tier 1 规则（含 Live Well 等栏目）、`who.int` 启用 `suffix` 覆盖 `iarc.who.int`；新增 `cancer.gov` Tier 1，`cancer.org / cancerresearchuk.org / mayoclinic.org / clevelandclinic.org / msdmanuals.com / msdmanuals.cn`（`science_ref`）与 `piyao.org.cn`（`attribution` 按原文出处归组）Tier 2；`sourceOnTopic` 英文实词匹配放宽到 Tier ≤2 的 `science_ref`/条件百科/医学白名单。⑤局部边界：`REFUTATION_CUE_RE` 收窄英文线索（去掉裸 `do not / does not / cannot`），反驳段候选含相邻段；`confirmKnowledgeContradictions` 使用独立 `maxConfirmCallsPerRound=8` 余量并留 `confirm_skipped` 诊断；检索查询与界面文案禁用词分离（查询允许 `谣言 / 辟谣 / 真的假的 / 不实`，仍拦 `造谣 / 虚假 / 骗局 / 欺骗 / 假新闻`）；`peek` 返回 `pending_count`，`verify-panel` 收尾检查待办、本地 `pending_segments` 与 `auto_daily_limit`，服务端确认后才锁定 `endAutoTriggered` 且触发后 `return` 不重入普通 auto。验证：`npm test` 1396/1396、`node tools/check-extension.mjs` 18/18、`eval-claims / eval-verify / eval-evidence --check` 与 `git diff --check` 通过；新增回归 `verify-plan-query-neutral`、`verify-track-health`、`source-catalog-health`、`page-text-refutation-edge`、`refine-and-body-second-round`、`verify-panel-ended-fix`、`confirm-budget-reserve`，并按新口径更新 4 处冲突测试期望/版本字面量（`verify-plan.test.js`、`knowledge-verify.test.js` 的查询词；`ai-en-aliases.test.js`、`verify-extract-quality.test.js` 的 `PLAN_PROMPT_VERSION=v20`）。未执行：真实 App 库复测与真实 B 站页面验收。

2026-12-18 错误召回优先的四项核验修复已实施：①辟谣抽取（`CLAIM_PROMPT_VERSION=v22`、`PLAN_PROMPT_VERSION=v19`）明确禁止输出 `attitude=rejected` 谣言、只抽作者 `endorsed/role=debunk` 纠偏结论；辟谣语境首轮 accepted=0 时在纠偏线索窗口做至多一次定向补抽（复用预算/缓存，普通视频不增调用）。②泛化分轨：`src/core/verify-track.js` 默认 `slot`，视频主题、`isTimelessAcademicClaim` 与模型 `track` 建议均不能单独推升 `knowledge`，仅断言文本命中科学/学科机制证据才进入；补齐水流/螺旋等科学词，移除不可靠的 `content_type=资讯` 否决（仍保留 `评测`/新闻/时效/规格等硬否决）。③Knowledge 支持票自报 `missing` 非空即降级 `scope_unknown` 不计票，提示词升级 `KNOWLEDGE_STANCE_PROMPT_VERSION=kv2`。④`renderVerdict`/`text` 在存在 `assessment` 时改按 assessment 与 `assessment_sources/related` 生成，旧记录仍用旧四档；旧 `verdict/reason/counts` 兼容投影不变。另按错误召回验证：抽取最小长度放宽至 7 字；补查改写 `REFINE_PROMPT_VERSION=v7` 允许健康/医学类缺口尝试「是否/真相/科学依据/辟谣/不会导致」等直接核对真伪的表述；正文段落定位优先补入同页含直接否定/辟谣结论的非相邻段。`VERIFY.sourcePolicyVersion=2026-12-18b`。验证：`npm test` 1376/1376、`node tools/check-extension.mjs` 18/18、`eval-claims/eval-verify/eval-evidence --check` 与 `git diff --check` 通过；新增/更新回归包括 `verify-track`、`verify-text-assessment`、`debunk-rescue`、`knowledge-support-missing`、`page-text-refutation`、`claim-short-threshold`，并按用户授权更新版本字面量与分轨断言。真实数据（临时副本，原库未改）：12 条知识类视频复测，健康辟谣视频由旧 0 条变为抽出 3 条作者纠偏结论（肺癌憋气、避孕排序、细菌污染）；32 条新结论中 assessment 与 text 文案不一致 0 条；a123/11db/acca 的新闻统计断言全部回落 `slot`。另将健康辟谣视频中被标 rejected 的 8 条错误言论作为普通断言离线送检：口香糖 7 年消化 `strong_contradict`，打屁股变聪明、肌肉变脂肪、憋气测肺癌 `weak_contradict`（4/8 判伪）；猪尾巴治腰突、耳洞防近视、刮腋毛致乳腺癌因检索只有泛相关或缺少直接反驳来源仍待补证，长期喝咖啡致癌在单句中性语境被模型判为不完整短语未抽；真实产品链路仍不送检这些被批驳谣言。局限：错句召回依赖公开来源存在与正文覆盖，未达全量判伪。

2026-12-18 事实核验双轨重构（[DESIGN-KNOWLEDGE-TRACK-VERIFY-2026-12-18](../verify-design-docs/DESIGN-KNOWLEDGE-TRACK-VERIFY-2026-12-18.md)）已按设计实施：模块 A 抽取侧（`v21`：辟谣 rejected 不再占名额、原始解析窗口放宽至候选上限 2 倍后过滤再截断、画面现场描述 `VISUAL_SCENE_CLAIM_RE`/`visual_scene_hint` 与个案归因拦截、`selectClaims` `v5` 风险/张力优先级与单候选质检）；模块 B 新增 `src/core/verify-track.js` 确定性分轨（默认回落 `slot`）；模块 C 规划 `v18` 可选 `track/proposition/query_en`、`validateKnowledgeQuery` 解除 knowledge 中文锚点死锁、锚点团队尾缀归一化与通用实验器材 `model` 降级、双语检索调度（英文研究线索首查 `query_en`，纯中文命题首轮缺口二轮优先 `query_en`）、`tier-1.json` 补齐主要同行评议出版商与权威医学机构、跨语种 `sourceOnTopic` 与 `bodyLocator`；模块 D `judgeKnowledgeStances`（`kv1`）逐字引文零豁免 + 支持方向否定/悬殊数值兜底 + `confirmKnowledgeContradiction`（`kc1`）三项独立复核降级 `contradict_unconfirmed`；模块 E `capture.js` `ended` 事件与暂停到末尾兜底、立即冲出尾段字幕，`verify-panel.js` 冷却竞态与 `autoRuns` 误扣修复、每视频一次 `ended` 收尾触发，`POST /api/verify {trigger:"auto", ended:true}` 服务端绕过冷却/放宽 25 字/覆盖率 0.85 兜底/同内容 24h 一次/无新字幕不重跑，`peek` 增补 `auto_runs_24h`。`VERIFY.sourcePolicyVersion=2026-12-18a`、`CLAIM_PROMPT_VERSION=v21`、`PLAN_PROMPT_VERSION=v18`、`SELECT_PROMPT_VERSION=v5`、`STANCE_PROMPT_VERSION=v39` 不变、`KNOWLEDGE_STANCE_PROMPT_VERSION=kv1`。`npm test` 1364/1364、`node tools/check-extension.mjs` 18/18、`eval-claims/eval-verify/eval-evidence --check` 通过；经用户授权更新 4 个与设计冲突的既有断言（3 处提示词版本字面量、1 处单候选不调用选择器的断言）并追加单候选审查断言。新增测试：`tests/core/verify-track.test.js`、`tests/server/knowledge-verify.test.js`、`tests/server/verify-ended-schedule.test.js`、`tests/ext/verify-ended-schedule.test.js`、`tests/ext/capture-ended.test.js`。未执行：三条真实样本（`BV1Cv1vzNEVA`/`BV1jZUNzUE93`/`BV11L411A7zW`）的真实模型与检索复测、真实 B 站页面验收；真实准确率、误报率与双语检索覆盖待校准。

2026-12-17 事实核验断言抽取与筛选质量（[PLAN-VERIFY-EXTRACTION-QUALITY-2026-12-17](../verify-design-docs/PLAN-VERIFY-EXTRACTION-QUALITY-2026-12-17.md)，用户选定方案 A、接受宁少不滥、先做 P0 与 P1-1）已实施并复测，见[复测与验证记录](../verify-design-docs/RESULTS-VERIFY-EXTRACTION-QUALITY-2026-12-17.md)。P0-1：匿名/打码泛指主体提示词 + `ANONYMOUS_ENTITY_RE` 双防线（`validateClaims` 记 `anonymous_entity` 丢弃并写入 `ambiguous_entity` 待解析）；P0-2：无引号 ASR 引述语用、`is_opinion` 边界、前提→推论整体抽取、可选 `role`（写入 `claim.semantic.role`，非法/缺失省略）；P0-3：`selectClaims` 候选带 `role` 与 ≤120 字邻句 `snippet`（进选择缓存键），筛选按纠错价值优先、宁缺毋滥（`unselected` 不回填），`skipped_known` 扩至教材稳定概念与经典机理，`hasCheckableQuantity` 排除模糊地质大数；P1-1：课程识别扩至高校学科+课程形态词、教材词+分章编号（仅知识/科技）。版本：`CLAIM_PROMPT_VERSION=v20`、`PLAN_PROMPT_VERSION=v17`、`SELECT_PROMPT_VERSION=v4`、`LOCAL_LABEL_VERSION=local-13-v3`；`npm test` 1332/1332、`check-extension` 18/18 通过（新增 `tests/server/verify-extract-quality.test.js`、`tests/server/verify-select-worthiness.test.js`、`tests/core/verify-course-gate-extra.test.js`；经用户授权更新 3 个既有测试的版本字面量）。真实模型隔离复测（`tools/retest-verify-quality.mjs`，源库复制到临时目录后只读，三轮抽样）：`BV1XA5Y6nE2f` 3–7 候选、选 2–3 条，曾出「团标非国标→正确」，其余（β-氧化、2012 调研数据、总膳食调查、零反式脂肪酸）→待补证；匿名主体全部进 deferred，被驳谣言原话按方案 A 过滤；`BV1Ke1tzXEVr` 3–7 候选、选 1–2 条，曾出「降代克隆小鼠→倾向正确」，硫化叶菌→待补证，菌毛稳定进 `common_knowledge`、抒情句不入选；`BV1TB4PemEFP` 稳定 not_applicable、0 次模型请求。待补证主因在检索侧；模型抽样方差明显。补充：按用户说明 DeepSeek Search 与模型 API 共用 `DEEPSEEK_API_KEY`，`retest-verify-quality.mjs` 默认开启 DeepSeek 补查；补查三轮选中 17 条中 5 条出判定（4 正确 + 1 倾向正确），纯博查三轮 13 条中 3 条；「硫化叶菌」断言纯博查 3/3 待补证、补查 2/2 正确；代价是每轮多 4–6 次补查、模型请求由约 10 次增至 17–20 次。n 小且抽样方差大，仅方向性证据。固定抽取评测 agent 31/32（基线 26/32）、legacy 30/32，观点混入 0。未做：P1-2 长视频尾段收尾；待补证仍主要来自检索侧（only_low_tier/no_relevant）。

2026-12-17 科普核验 P0/P1 深化已按 [PLAN-VERIFY-POPULAR-SCIENCE-P0-P1-2026-12-17](../verify-design-docs/PLAN-VERIFY-POPULAR-SCIENCE-P0-P1-2026-12-17.md) 实施（P0-1 视频页标签与本地打标、课程门控排除；P0-2 跨语言学术主体 `en_aliases` 与中文非型号近义主体；P1-1 Fake-IP TUN 专用放行、正文补查预算/学术摘要/英文定位；P1-2 锚点降级与科普回退查询）。版本：`LOCAL_LABEL_VERSION=local-13-v2`、`PLAN_PROMPT_VERSION=v16`、`STANCE_PROMPT_VERSION=v39`、`FETCH.evidencePolicyVersion=2`、`VERIFY.sourcePolicyVersion=2026-12-17d`。`npm test` 1305/1305 通过（含新增回归 `tests/server/local-label-page-tags.test.js`、`tests/core/verify-crosslang-and-near-subject.test.js`、`tests/server/fake-ip-tun.test.js`、`tests/core/page-text-academic.test.js`、`tests/server/ai-en-aliases.test.js`、`tests/core/verify-course-gate.test.js`、`tests/core/verify-science-anchors.test.js`）；经用户授权更新了两处与新策略冲突的既有断言（`tests/server/body-fetch.test.js` 每轮页数预算、`tests/core/verify-query-terms.test.js` 科普后缀）。本机 Clash TUN（Fake-IP，DNS 双栈返回 198.18.x.x 与 2001:2::x，仅 IPv4 fake-IP 网卡）实测：三条 URL 不再 `blocked`；Nature 经 meta 摘要成功取到摘要段、PMC 正常 40 段，PubMed 仍为需 Cookie/JS 的 203 壳页（`empty`）。未执行：4 个真实视频的人工复测与待补证率统计、真实模型/检索评测（FP 零上升需线上评测确认）。随后合并了同学推送的 37485ce（fix(labeling): 增加视频页标签与简介回退并重标 unknown）：标签改为顶层 `ContentItem.tags`／`items.tags` 列（旧库 ALTER 补列），本地分类改用「分区号 → 标题+UP 词表 → 文本模型 → 标签回退 inferred_tags → 简介回退 inferred_desc」；派生出冲突时保留了 24 字标签上限、课程排除与其它 P0/P1 内容核验改动。另修 `bindQuote`/`validateStances` 的事件匹配抢先拦截：来源里未出现事件名（subject_mismatch）时回落到主体/近义主体通道，`event_date_mismatch` 仍硬拦截（实测毕导奖项断言有 2 家来源由 subject_mismatch 变为 scope_unknown，因「四个人」数量未覆盖仍待补证）。

2026-12-16 增补了候选筛选、参考线索追溯和事件日期改写。试用时检查 2026-12-16b 的新结果，按新增来源及最终有效引文分开统计。回归见 `tests/server/verify-wide-candidates.test.js`。

2026-12-16 审查问题修复（[PLAN-AUDIT-FIXES](PLAN-AUDIT-FIXES.md)）已实施：本地服务核验（manualTestLimit 恢复档位额度、syncPending、signal 透传、URL 去重、复合断言子项上限与按原件 2 源门槛、403 不熔断、test-connection 补查、narrative 25s 期限、优雅停机、`search_unavailable` 前置拦截）、扩展（番剧页不再轮询、`waiting` 不回退、`tabs` 权限、重新核验/判错了、ASR 提示校验 bvid）、桌面端（ISO 时间戳、ASR 轮询退避与解密缓存、`supported` 门禁、relay 额度面板、BYOK 恢复、更新检查、安装引导、图标与文案）、relay（上游 4xx 退款、博查超时与断连 abort、`streamFile`、备份/日志/`StateDirectory`、管理员保护与重置密码、macOS 14.2 口径）。验证：`npm test` 1212/1212 通过、`node tools/check-extension.mjs` 18/18 通过；新增回归见 `tests/server/audit-fixes-server.test.js`、`tests/server/audit-fixes-relay.test.js`、`tests/server/audit-fixes-desktop.test.js`、`tests/ext/audit-fixes-ext.test.js`。未执行：Windows `audio-tap.exe` 编译（本机 macOS 无 MSVC，脚本已支持在 Windows x64 Native Tools 构建）、electron-builder 重新打包、真实 Electron/Chrome 页面验收。文档已同步 VERIFY-SPEC、CONTRACT、PLAN-RELAY-AND-DESKTOP-RELEASE 与 README。

2026-12-16 事实核验 P0/P1 已实现并部署，见[改造计划和验证记录](PLAN-VERIFY-RETRIEVAL.md)。上线顺序为配置 relay、刷新登录能力、更新客户端并核对积分。线上 relay 已包含 DeepSeek 补查路由（2026-12-16 探测 `POST /v1/tools/search` 返回 401 而非 404，远端内容与 `relay/` 一致）；云端配置 `LLM_PROVIDER=deepseek` + `LLM_API_KEY` 时按规则自动共用模型密钥启用补查，登录后核对 `GET /v1/me` 的 `deepseek_search_enabled` 应为 `true`。真人效果、费用和浏览器验收仍需跟踪。

2026-11-30 多视角：加入事件身份及已述字幕对照，事件增量、公开观点和 AI 专业评价独立展示。刷新同事件复用查询结果，旧记录不标新增。专项回归覆盖错年份事件、相同/复述信息、来源归属、续播和两种专业角色；隔离 Chrome 合成页验证自动触发、角色切换及窄宽。未调用真实模型、博查或真实 B 站；下一步用真实视频测事件归属、语义去重、来源覆盖和耗时。入口及限制见[专业视角](PERSPECTIVES.md)。

本次文档重构按 `215c7fe` 的代码和配置核对。历史测试数字留在对应记录。新结果记录提交、输入样本、环境、外部依赖与未运行项。

2026-11-27 文档补全：在重构后结构内恢复[专业视角接口、存储与结果字段](CONTRACT.md#专业视角)、[3 媒体秒字幕去重与原始进度口径](CONTRACT.md#原始字幕相邻去重与核验进度)、[检索每日额度与排查](../README.md#检索额度与排查)、[浏览分析逐事件及展示规则](STREAM-ANALYSIS-SPEC.md#逐事件判据)和[字幕人工走查](MANUAL-EVALUATION.md#字幕走查)。按 `d9e8661` 源码核对，修正文档中的旧 1 秒去重说法，不变更业务代码；E9/E19 产品差距仍待处理。展示容量从 5 行一次加入两行及 `clear` 无行时的空态措辞另有实现差距，已在浏览分析规范中标明，不视为已修复。

本次验证：Node.js v26.13.1 下，字幕窗口/采集、浏览分析事件/主结论/展示、专业视角规则/服务/接口和检索的 11 个测试文件共 198/198 通过；使用固定输入、临时库及网络桩，未调用真实模型或在线检索。文档链接、标题锚点与差异格式另做静态检查。未执行真实 B 站或合成页浏览器验收，本次未修改 UI、采集或服务代码，恢复的人工步骤仍需按场景实测。

2026-11-27 事实核验阶段收口（eval-v4）：按 `7c3e141`（`sourcePolicyVersion=2026-11-27c`、`CLAIM_PROMPT_VERSION=v10`、`PLAN_PROMPT_VERSION=v7`、`STANCE_PROMPT_VERSION=v24`），在 `Node.js v26.13.1`、`deepseek-chat`、`legacy`、正文补查关闭下于冻结 [v1 数据集](../fixtures/verify-eval/authored-bocha-v1) 完成 `eval-v4` 收口评测（博查与正文出网均为 0）。`dev`（148 段 / 200 题，42 待审跳过）：抽取命中 610/1195（51.0%）、保护片段误抽 0（`abstain_false_claims=0`）；方向同向 61/128（47.7%，对 43/77、错 18/51，反向 0，弃判 67 中 `only_low_tier` 占 22）；交叉端到端 42/99（42.4%）；保护集 71/72（仅 `TD77USNA` 因 `locked-input` ±1 行截断失真误升为 `weak_contradict`，自动展开 0）；费用约 ¥0.446（296 次调用）。`holdout`（18 段 / 34 题，20 待审跳过，独立盲测未调参）：抽取命中 98/188（52.1%）、误抽拒抽句 0；方向同向 8/24（33.3%，对 7/18、错 1/6，反向 1 例 `KJTGKRP4` 且 `auto_open_eligible=false`，15 例弃判中 `only_low_tier` 占 12）；交叉端到端 5/15（33.3%）；保护集 10/10（误升级 0、自动展开 0）；费用约 ¥0.074（34 次调用）。

本次验证（`7c3e141`）：`npm test` 1029/1029 通过、`node tools/check-extension.mjs` 18/18 通过、`eval-claims.mjs --check`、`eval-verify.mjs --check` 与 `check-fact-eval-release.mjs` 全部通过。未执行线上 `VERIFY_SEARCH_STRATEGY=agent` 二次补查实测、`VERIFY_FETCH_BODY=1` 正文抓取实测及真实 B 站页面验收，真实检索覆盖与自然场景误提醒需在线上环境另测。

## 2026-11-29 四线测试集补齐

TEST-A 的 27 项需求和 TEST-B 的 25 个场景家族均映射到统一 CLI，共 134 条用例或任务。其中 109 条离线用例（105 条默认开发和未划分用例，另有 4 条仅保留划分用例）、5 条真实模型用例、20 条真人任务。语义保留用例与复用的未划分工程/体验回归同时运行时，仍以运行总表的各集合划分字段区分。

基线 `2692d21` 加本次工作区测试变更。Node 24.22.3，浏览器及服务试测使用独立 3798 端口。使用合成数据、固定参考值、已冻结核验材料以及已有回归，真实模型、博查、真实 B 站和真人任务未执行。

- 默认开发批次 `RUNDC90967558`，105 条中 91 通过、14 失败、0 阻塞。VFY 冻结 dev 离线回放 200 道，42 道待审留在计分范围之外。
- 保留划分批次 `RUN1C43257386`，包括 4 条保留用例和 38 条未划分回归，42 条中 41 通过、1 失败、0 阻塞。VFY 冻结 holdout 离线回放 34 道，20 道待审留在计分范围之外。
- 开发批次失败集中在推荐具体需求排序与自然语言排除，简介或作者排除，唯一匹配和返空规则，两种不足说明，跨标签同视频去重与每日限额，以及 E9/E19 的推断措辞和单侧六行容量。保留用例的失败为同属体育的双打计分视频排在反手短发球教程之前。按失败详情的用例编号复测。
- REC 的 18 条裁判校准材料与人工记录格式已备，模型模式需先有人独立标注；VFY 的真实模型模式需获授权的测试模型配置。真实站点采集、播放器共存及用户理解按任务卡另记。合成保留样本用于固定场景验收，正式语义评估仍需独立标注材料。

统一入口和测试数据见 [测试集索引](../tests/datasets/README.md)，执行记录见 [运行总表](../tests/datasets/runs.jsonl)。失败详情在相应执行人的本地 `tests/datasets/results/`，保留运行在 `kept/`。

## 2026-11-30 推荐与核验用例补充

依据 [场景索引](TEST-B.md) 补 20 条离线用例、4 条人工评测任务，并加强 REC-01-03 的排序断言。统一入口共登记 158 条，其中离线 129 条、真实模型 5 条、人工 24 条。新增离线回归覆盖 10 个主题与 5 个意图模式的代表目标、显式排除、观点与可证伪事实分流、疑似转写及证据覆盖、自动首轮播放门槛与独立反驳计票。人工任务记录字符变体与语义排除、字幕与口播差异、片面材料与不同观点的分流，以及专业视角逐卡准确性和成对区分度。

以 2692d21 加本次工作区测试变更，在 Node.js 24.22.3 和隔离端口 3898 验证。新增用例和改过判据的用例共 21/21 通过。默认批次 RUN98124BAB3E 为 111/125 通过、14 失败、0 阻塞，失败编号与 11 月 29 日默认批次相同。npm run check 的项目测试 1048/1048 通过，扩展静态检查 18/18 通过。人工任务卡已核对统一入口与链接，仍待人工执行。本轮使用固定输入和模型桩，真实模型、真实检索和真实 B 站走查未执行。

## 2026-11-30 多条件边界回归

[场景索引](TEST-B.md#多个条件同时触及边界)新增 8 条离线用例。统一入口共登记 166 条（137 离线、5 真实模型、24 人工）。开发集采用独立题材建立同主题换任务的推荐对照，同时覆盖大量干扰项、窗口记录叠加、转载堆积、重播与拖动、冷却与新增字幕双门槛及同机构同日相似事件。

以 63e2bf3 加本次工作区测试变更，在 Node.js 24.22.3 和隔离端口 3898 运行默认离线批次 RUN7005AD06FB，116/133 通过、17 失败、0 阻塞。上一轮 14 项失败均复现，新增三项分别为 REC-01-22 的目标变化未改变首选、REC-04-09 的唯一匹配被无关项补位，以及 REC-04-10 的最后一条匹配被点开后仍有推荐。其余 5 条新增用例通过。npm run check 的项目测试 1048/1048、扩展静态检查 18/18 通过。未运行真实模型、真实 B 站、人工任务和保留划分。

## 2026-11-30 专项检查细化

按[专项回归对照](TEST-B.md#专项回归与统一入口对照)新增 8 条离线登记项，合计 174 条（145 离线、5 真实模型、24 人工）。接入浏览分析逐事件矩阵、事实核验精确比较与舍入边界、专业视角共享任务的单方取消。补 E9/E19 每项触发门槛及可回查数据、专业视角自动分析首次门槛，以及推荐候选资料不足的界面。去掉旧 E19 机制句强制带「可能」的断言，保留单独的可观察文案边界检查。刷新任务卡按后台、手动、取消和保存四种情况记录。

以 63e2bf3 加工作区测试变更，在 Node.js 24.22.3 和隔离端口 3898 运行默认离线批次 RUN74C215CB2C，123/141 通过、18 失败、0 阻塞。上一轮 17 项失败均复现；新增 REC-04-11 发现候选资料不足时空列表未说明无法确认匹配，其余 7 条新增项通过。npm run check 的项目测试 1048/1048、扩展静态检查 18/18 通过。未运行真实模型、真实 B 站、人工任务和保留划分。
