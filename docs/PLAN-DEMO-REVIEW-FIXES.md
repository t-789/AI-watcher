# `/demo` 在线体验页审查问题全量修复计划

> **状态**：待审核（仅规划，未执行代码修改）  
> **日期**：2026-12-23  
> **关联范围**：`relay/src/demo-*.js`、`relay/src/config.js`、`relay/src/server.js`、`src/features/perspectives/service.js`、`tools/demo/export-presets.mjs`、`relay/src/demo-presets.json`、`relay/.env.example`、`relay/README.md`  
> **参照规范**：[前端设计规范](FRONTEND_DESIGN_SYSTEM.md)、[核验规范](VERIFY-SPEC.md)、[专业视角](PERSPECTIVES.md)、[项目工程约束](../AGENTS.md)

---

## 1. 修复目标与已确认决策

本次计划针对项目验收前对 `/demo` 在线体验页的全面代码审查结果，解决影响现场演示的严重逻辑缺陷、并发与音频采集稳定性隐患，并对齐真实扩展的浅色视觉与交互口径。

### 已确认的核心决策

1. **进度条与加载态**：保留真实插件的**顶部深色主视窗骨架**（不再用白底独立卡片顶掉主视窗），将分阶段状态文案与一条克制的 **3px 细不确定滑动加载条**收进深色主视窗内部底部（尊重 `prefers-reduced-motion`）。
2. **配色体系**：`/demo` 页面（尤其是右侧分析面板与所有语义徽标、卡片、按钮、背景层次）统一遵循**扩展浅色精密瓷白配色体系**（见 [前端设计规范 §3](FRONTEND_DESIGN_SYSTEM.md) 与 [overlay.js](../extension/content/overlay.js)）。
3. **教室多并发与单 IP 限流**：
   - **单 IP 频率限制（RPM）拉高至 `20`**（适配教室/校园网共享出口 IP，且支持环境变量配置）。
   - **同时执行分析任务数上限拉到 `5`（硬上限为 `5`，不得更高，以保护博查检索上游并行度）**，超出 5 个的任务进入排队态而非直接报错。
4. **工程红线**：
   - 保持 `relay/` 零第三方生产依赖；`demo-engine.db` 与主库隔离。
   - 不改动、弱化或删除既有测试文件 `tests/server/relay-demo.test.js` 中的原有用例；新增回归用例单独建文件（如 `tests/server/relay-demo-fixes.test.js`）。
   - 对主仓库 `src/features/perspectives/service.js` 的改动仅限可注入并发上限参数（默认值保持 `2`，不改变本地扩展运行行为）。

---

## 2. 环境变量与并发参数规范

在 `relay/src/config.js` 中补全并统一 `/demo` 限流与并发参数：

| 环境变量 | 类型与校验范围 | 默认值 | 教室演示推荐值 | 说明 |
| --- | --- | --- | --- | --- |
| `RELAY_DEMO_ENABLED` | 布尔 | `true` | `true` | 是否启用 `/demo` 与 `/api/demo/*` |
| `RELAY_DEMO_IP_RPM`（**新增**） | 整数 `1–120` | `20` | `20` | 单 IP 每 60 秒允许发起的分析/切换视角请求数（替代原硬编码 `IP_RPM_LIMIT = 3`） |
| `RELAY_DEMO_MAX_CONCURRENT_JOBS`（**新增**） | 整数 `1–5` | `5` | `5` | 同时运行的分析任务硬上限（**校验上限锁死为 `5`**，保护博查并行度）；超出任务自动排队 |
| `RELAY_DEMO_DAILY_IP_LIMIT` | 整数 `1–200` | `5` | `100` | 单 IP 每日自定义分析次数（教室共享 IP 建议调高至 `100–200`） |
| `RELAY_DEMO_DAILY_GLOBAL_LIMIT` | 整数 `1–5000` | `100` | `1000` | 全站 `/demo` 每日总分析次数上限 |
| `RELAY_DEMO_ASR_MAX_SECONDS` | 整数 `30–600` | `180` | `600` | 单次在线听声识别最大时长（秒，最大 10 分钟） |
| `RELAY_DEMO_ASR_MAX_CONCURRENT` | 整数 `1–16` | `2` | `4` | 同时在线听声会话数（视服务器 CPU 核数调整，2–4 核建议 `2–4`） |
| `RELAY_DEMO_ASR_RUNTIME_DIR` | 路径 | 空 | 服务器实际路径 | `sherpa-onnx-node` 独立运行目录 |
| `RELAY_DEMO_ASR_MODEL_DIR` | 路径 | 空 | 服务器实际路径 | `model.int8.onnx` / `tokens.txt` / `silero_vad.onnx` 目录 |
| `RELAY_DEMO_PRESETS_FILE` | 路径 | 空 | 可选 | 自定义预置 JSON 文件路径 |

> **说明**：`src/server/search.js` 内部对博查首查采用单队列串行 + 最小间隔调度，因此在单进程内 5 个分析任务并发时，底层博查检索仍受控有序发出，不会击穿博查并行度限制；而 LLM 抽断言/立场判断与事件综述可充分并行，显著缩短等待时间。

---

## 3. 分级修复清单

### 第一阶段（P0）：核心逻辑与并发缺陷修复

#### P0-1. 修复自定义视频「专业视角」永远不生成
- **现状根因**：[relay/src/demo-engine.js](../relay/src/demo-engine.js) 第 801–803 行调用 `eng.perspectives.start(contentId, { scope: "full" })`，但真实引擎 [src/features/perspectives/service.js](../src/features/perspectives/service.js) 第 254、309 行只识别 `with_expert: true`，忽略 `scope: "full"`，导致永远只执行 core 阶段、`expert_cards` 恒为空数组。
- **修复方案**：
  - 将调用参数改为 `{ scope: "core", with_expert: true, ...(roleId ? { role_ids: [roleId] } : {}) }`。
  - 在 `sanitizePerspectives()` 中同时保留 `run_id`（用于后续切换角色），并补全透传给前端所需的 `expert_failure_kind`、`viewpoints`、`viewpoint_status`、`related_picks`、`evidence`、`observed`、`checked_at` 等字段。
- **验收标准**：使用真实引擎分析任意新 BV 号视频后，`job.perspectives.expert_cards` 非空，默认选中角色有完整解读内容。

#### P0-2. 修复自定义视频「切换专业视角」彻底失效且白扣配额
- **现状根因**：[relay/src/demo-engine.js](../relay/src/demo-engine.js) 第 893 行调用 `eng.perspectives.start(job.contentId, { scope: "expert", role_ids: [cleanRole] })`。真实引擎要求**复数** `scope: "experts"` 且必须携带 `run_id`（否则抛 `core_required`）；传入单数 `"expert"` 会误走 core 缓存分支直接返回旧结果，既不生成新角色又消耗了单 IP 配额。
- **修复方案**：
  - `job` 对象保存最新 `perspectiveRunId`（首次分析完成后从 `eng.perspectives.peek(contentId)?.run_id` 读取）。
  - `switchJobRole` 调用真实引擎时传入 `{ scope: "experts", run_id: runId, role_ids: [cleanRole] }`；若 `runId` 缺失则回退重查 `eng.perspectives.peek(job.contentId)?.run_id`，仍缺失则以 `{ scope: "core", with_expert: true, role_ids: [cleanRole] }` 兜底，不抛未捕获异常。
  - `switchJobRole` 应通过与 `startAnalyze` 相同的受控并发队列调度（见 P0-4），且更新 `resultCache` 中对应角色的缓存（避免刷新后再切重算）。
  - 切换视角前校验 `cleanRole` 是否属于合法角色列表，非法角色直接返回 `400` 且**不扣配额**。
- **验收标准**：在自定义视频分析完成后，下拉切换至任意未缓存视角，后台真实生成该视角卡片并写入 `expert_cache`；再切回原视角命中缓存、零消耗秒切。

#### P0-3. 修复视频简介 `desc` 写入数据库字段名错误
- **现状根因**：[relay/src/demo-engine.js](../relay/src/demo-engine.js) 第 769 行传入 `desc_text: safeDesc`，但 [src/server/store.js](../src/server/store.js) 第 715、772–773 行读取的是 `item.desc`，导致 `safeDesc` 恒被丢弃为空字符串。
- **修复方案**：
  - 将 `eng.store.upsertItem(...)` 中的 `desc_text: safeDesc` 改为 `desc: safeDesc`。
  - 顺带补传 `canonical_key: session.bvid`，确保规范键清晰一致。
- **验收标准**：写入 `demo-engine.db` 后 `store.getItem(contentId).desc` 与 B 站公开简介或用户输入一致。

#### P0-4. 建立 5 并发受控分析队列 + 解耦阶段失败
- **现状根因**：
  1. [src/features/perspectives/service.js](../src/features/perspectives/service.js) 第 253 行硬编码 `if (running.size >= 2) throw new Error("busy");`，超过 2 人并发即崩溃。
  2. `demo-engine.js` 无并发闸门，且 `verifier` 与 `perspectives` 包在同一个 `try/catch` 中，后段抛错会把前段已完成的核验一并标为 `status: "error"`。
- **修复方案**：
  - **引擎可配置并发**：在 [src/features/perspectives/config.js](../src/features/perspectives/config.js) 的 `LIMITS` 中新增 `maxConcurrent: 2`；[src/features/perspectives/service.js](../src/features/perspectives/service.js) 第 253 行改为 `if (running.size >= config.maxConcurrent) throw new Error("busy");`（主插件不传参时仍严格为 `2`）。
  - **`/demo` 注入 5 并发上限**：[relay/src/demo-engine.js](../relay/src/demo-engine.js) 构造 `createPerspectives` 时传入 `limits: { maxConcurrent: config.demoMaxConcurrentJobs }`（范围锁定 `1–5`，默认 `5`）。
  - **受控并发任务队列**：在 `demo-engine.js` 中实现最大并发为 `config.demoMaxConcurrentJobs`（≤ 5）的 FIFO 调度器：
    - 并发满 5 时，新任务立即返回 `job`：`status: "running"`, `stage: "queued"`, `queue_position: N`, `stage_label: "当前体验人数较多，排队中（前方 N 个任务）"`；
    - 仅在拿到执行槽位后才调用 `verifier.run` 与 `perspectives.start`，避免排队期间消耗引擎内部 `coreMs`/`expertsMs` 倒计时；
    - 队列等待上限设置合理兜底（如超过 20 个排队直接返回 `429 demo_queue_full` 友好提示，防止堆积内存）。
  - **两阶段异常隔离**：在 `startAnalyze` 异步执行体中，`verifier` 与 `perspectives` 分别独立 `try/catch`：
    - 仅当两阶段都失败（或单模式失败）时，置 `job.status = "error"`；
    - 若事实核验已成功但事件视角失败，保留已完成的 `job.verification`，在 `job.perspectives` 写入可展示的降级状态或 `job.partial_error`，`job.status` 置为 `"done"`（且失败结果不写入 `resultCache`）。
- **验收标准**：同时发起 7 个分析任务，前 5 个并发执行，第 6、7 个显示排队位置并在槽位释放后自动完成，无一触发 `busy` 报错；模拟视角阶段抛错时，事实核验结论仍正常呈现。

#### P0-5. 修复事实核验阶段失败时前端吞掉错误提示
- **现状根因**：[relay/src/demo-page.js](../relay/src/demo-page.js) 第 1190–1210 行先执行 `if (!ver) return;`，位于其后的 `if (job && job.status === "error" && job.error)` 永远无法触达，导致首阶段失败时界面静默退回“等待口播”占位图。
- **修复方案**：
  - 在 `renderVerifyPane` 与 `renderPerspPane` 中，优先于 `if (!ver)` / `if (!p)` 判断 `job && job.status === "error"`：在顶部深色主视窗（alert 风格）中明确展示 `job.error || "分析未完成，请稍后重试"`，并保留「重试」触发入口（调用 `triggerAnalyze()`）。
- **验收标准**：模拟分析失败且 `verification === null` 时，右侧面板清晰展示错误主视窗与可点击的重试提示，不退回空白占位。

---

### 第二阶段（P1）：稳定性、音频采集与限流配额加固

#### P1-1. 单 IP 频率限流可配（默认 20）与并发上限配置
- **修改文件**：`relay/src/config.js`、`relay/src/demo-engine.js`、`relay/.env.example`、`relay/README.md`。
- **修复方案**：
  - `relay/src/config.js` 解析：
    - `RELAY_DEMO_IP_RPM`（默认 `20`，范围 `1–120`）；
    - `RELAY_DEMO_MAX_CONCURRENT_JOBS`（默认 `5`，范围 `1–5`）。
  - `relay/src/demo-engine.js` 用 `config.demoIpRpm` 替代硬编码 `IP_RPM_LIMIT = 3`，并将 `ipRpmStamps` 与 `ipDailyCounts` 在 `pruneAll()` 中顺带清理历史日期键，防止长运行内存泄漏。
  - 在 `relay/.env.example` 补充完整的 `# 在线体验站（/demo）` 配置段（含注释说明校验范围与博查并发上限），同步更新 `relay/README.md`。
- **验收标准**：同一 IP 在 60 秒内连续发起 20 次不同分析请求全部受理，第 21 次返回 `429`；配置 `RELAY_DEMO_MAX_CONCURRENT_JOBS=6` 时启动校验报错拒绝启动。

#### P1-2. 修复前端轮询 `pollJob` 卡死、死循环与跨视频竞态
- **现状根因**：[relay/src/demo-page.js](../relay/src/demo-page.js) 第 1630–1649 行对非 200 响应静默结束导致永久卡在加载态；网络异常无上限无限轮询；在途请求未比对当前 `sessionId`/`jobId`，切视频后旧结果会覆盖新视频面板。
- **修复方案**：
  - 每次发起分析/切换视角生成并递增单调序号 `state.requestSeq`（切视频 `loadVideo` 时同样递增）。
  - `pollJob(jobId, expectedSeq, failCount = 0)` 回调中：
    - 若 `expectedSeq !== state.requestSeq` 直接丢弃返回，不更新状态、不再续轮询；
    - 若遇到 `404` / `410`（任务过期或服务重启），停止轮询、置 `state.job.status = "error"`、提示「分析任务已过期或服务已重启，请重新点击「立即分析」」并恢复按钮可用；
    - 若遇到 `5xx` 或网络异常，允许连续重试最多 `5` 次（指数/线性退避 2s→4s），超限后停止轮询并展示网络异常提示与重试按钮；
    - 单任务前端轮询总时长上限 5 分钟，超时友好提示。
- **验收标准**：快速切换视频时旧轮询绝不污染新画面；服务端返回 404 或断网 5 次后前端优雅退出加载态并恢复按钮。

#### P1-3. 加固浏览器端听声采集（不丢尾音、不爆包、不误停）
- **现状根因**：[relay/src/demo-page.js](../relay/src/demo-page.js) 第 1746–1887 行存在 4 个隐患：停止听声前未发最后 0–3 秒缓冲区；网络慢时 `pcmChunks` 无限累加触发服务端 `413/400` 强制中断；单包网络波动丢帧；未主动 `audioCtx.resume()`。
- **修复方案**：
  1. **启动恢复**：`startListening()` 创建 `AudioContext` 后检查 `if (audioCtx.state === "suspended") await audioCtx.resume();`。
  2. **按上限切包防 413**：`flushAudioChunk` 每次最多从 `state.pcmChunks` 取出不超过 **6 秒**（在 16kHz Int16 下约 192KB 原始 / ~256KB base64，远低于 700KB 上限）的样本发送；剩余部分保留在队列中待下一拍发送；总缓冲超过 18 秒时丢弃最旧未发样本并提示网络较慢，防止内存膨胀或爆包。
  3. **会话归属校验**：`flushAudioChunk` 捕获调用时的 `sessionId`；若请求返回时 `state.sessionId !== capturedSessionId`，直接丢弃结果，绝不调用 `stopListening` 误停新会话。
  4. **停止先冲刷尾音**：`stopListening(sendStop = true)` 在关闭 `AudioContext` 前，若 `sendStop === true` 且 `state.pcmChunks.length > 0`，先同步提取尾段缓冲并随 `flush: true` 发送到 `/api/demo/asr/chunk`（如当前已有在途请求则等待最多 2 秒或先发尾段再调 `/api/demo/asr/stop`），确保最后 1–3 秒完整落入转写文本。
  5. **连续失败熔断**：单次网络异常不再直接丢弃全部状态，记录连续失败次数，连续失败 3 次再停止听声并给出明确提示。
- **验收标准**：播放 5 秒语音后立即点「停止听声」，最后一句完整出现；模拟慢网 5 秒延迟时不报 `413 音频切片过大`。

#### P1-4. 优化自动触发与空内容分析保护
- **现状根因**：听声满 120 字即自动消耗 1 次配额触发全量分析，此时可能还是视频片头；且空口播/空文稿直接点「立即分析」未拦截，白扣配额。
- **修复方案**：
  - 将自动触发阈值提高到更具信息量的条件（例如听声满 `180` 字且累计听声 ≥ `25` 秒，或在页面控制栏提供明显的「自动分析 / 仅手动触发」轻提示，保持操作预期一致）；听声继续产生新文本后，若上一轮已完成，将「立即分析」文案切为「用最新口播重新分析」，让用户明确知道可基于新内容更新结果。
  - 点击「立即分析」时，若既无听声片段也无手填文稿，给出轻量确认或内联提示（如「尚未获取口播或文稿，当前仅能基于标题/简介分析；建议先听声或粘贴片段，再次点击继续」），防止误点浪费配额。
- **验收标准**：空视频误点不会无声白扣配额；听声中途产生新文本后可随时清晰重跑。

#### P1-5. 引擎懒加载失败允许重试 + `demo-engine.db` 过期清理
- **现状根因**：[relay/src/demo-engine.js](../relay/src/demo-engine.js) 第 398 行 `engineInitError` 一旦非空即永久返回 `null`；`demo-engine.db` 每次分析新增 `demo:<bvid>:<hash>` 条目无限累积。
- **修复方案**：
  - 为 `engineInitError` 记录失败时间戳，冷却 `30 秒` 后允许下一次请求重试懒加载，避免偶发抖动永久锁死服务。
  - 在 `demo-engine.js` 启动初始化时或按日周期，对 `demo-engine.db` 中 `fetched_at` 超过 7 天且不在当前内存缓存中的历史记录做轻量清理（或限制总量），避免磁盘长期膨胀。
- **验收标准**：模拟首次初始化失败后，冷却结束再次请求可恢复成功。

---

### 第三阶段（P2）：扩展浅色配色对齐、主视窗内加载条与预置/体验打磨

#### P2-1. 全面对齐扩展浅色精密瓷白配色体系
严格对照 [extension/content/overlay.js](../extension/content/overlay.js)（第 34–90 行）与 [extension/content/verify-panel.js](../extension/content/verify-panel.js)（第 68–244 行），统一 `/demo` 页面的浅色视觉与组件规范：

1. **页面整体与基础 Token 统一**（[relay/src/demo-page.js](../relay/src/demo-page.js) `DEMO_STYLES`）：
   - 取消 `.demo-hero-bar`、`.demo-cta-bar` 上的半透明磨砂玻璃（`backdrop-filter: blur(...)`），对齐扩展与 [FRONTEND_DESIGN_SYSTEM.md §3](FRONTEND_DESIGN_SYSTEM.md) 的**全实底瓷白体系**：
     - 页面主底板 / 抽屉底板：`#EEF1F6`
     - 顶栏/次导航条底色：`#F7F8FB`（原 `#E2E8F0` 偏灰暗）
     - 浮起卡片 / 模块：`#FFFFFF`，边框 `1px solid rgba(11, 17, 32, 0.065)`，雕塑感轻阴影 `0 1px 1px rgba(11, 17, 32, 0.04), 0 3px 10px rgba(15, 23, 42, 0.045)`
     - 内凹证据槽 / 引用槽：`#F4F6FA`，内阴影 `inset 0 1.5px 3px rgba(11, 17, 32, 0.055)`
     - 正文主色：`#0B1120`，次级文字：`#475569`，弱提示：`#64748B`
     - 品牌信号主色：钴蓝 `#2563EB`（悬停 `#1D4ED8`，选中浅钴底 `#EAF1FF` + 深钴字 `#1D4ED8`）
     - 顶部导航与背景：保留官网导航结构，但 `/demo` 工作区主体卡片采用全实底瓷白，避免与右侧抽屉割裂。
2. **核验档位徽标颜色与形状完全对齐真实插件**：
   - 徽标改为圆角 `6px`、`font-weight: 700`、`padding: 2px 8px`（与 `.vp-badge` 一致），语义色一一对齐：
     - `strong_contradict`（错误）：`background: #FEE2E2; color: #B91C1C;`
     - `weak_contradict`（倾向错误）：`background: #FEF2F2; color: #B91C1C;`（由原橙色 `#FFEDD5/#9A3412` 修正为浅红）
     - `conflicting`（来源矛盾）：`background: #FEF3C7; color: #B45309;`
     - `strong_support`（正确）：`background: #DCFCE7; color: #15803D;`
     - **`weak_support`（倾向正确）**：**`background: #ECFDF5; color: #15803D;`**（由原天蓝 `#E0F2FE/#075985` 修正为浅绿）
     - `undetermined`（待补证）：`background: #F4F6FA; color: #475569;`
3. **可疑卡片与折叠组件细节对齐真实插件**：
   - 可疑说法卡片顶部增加与 `.vp-claim-head` 一致的浅红/浅黄渐变头栏：
     - `strong_contradict` / `weak_contradict`：`linear-gradient(90deg, #FEF2F2 0%, #FFFFFF 72%)`
     - `conflicting`：`linear-gradient(90deg, #FFFBEB 0%, #FFFFFF 72%)`
   - 折叠区 `.demo-fold > summary::after` 对齐真实插件的圆形 `+` / 旋转 `45deg`（钴蓝激活态）雕塑感展开指示器，外链统一添加 ` ↗` 后缀。
   - 右侧 `.demo-right` 设置 `min-height: 620px`，避免左侧折叠时抽屉高度过矮。

#### P2-2. 加载态与进度条收进顶部深色主视窗
- **修改文件**：`relay/src/demo-page.js`。
- **修复方案**：
  - 删除单独替代主视窗的白底 `.aw-progress` 卡片（原第 1181–1189、1213–1217、1372–1380 行）。
  - 无论是「事实核验」还是「事件与视角」，只要已加载视频，**顶部始终渲染对应的深色高对比主视窗**（钴蓝墨曜 / 酒红墨曜 / 黛青靛曜）：
    - 分析排队或执行中且尚未拿到本页结果时：主视窗标题为「事实核验」/「事件与视角」，主结论显示实时 `job.stage_label`（如「前方还有 1 个任务，正在排队中…」「正在抽取关键说法并检索公开资料」「正在补充事件背景与专业视角」），主视窗底部嵌入一条 **3px 高、圆角、半透明轨道（`rgba(255,255,255,0.16)`）+ 高亮滑块（`#60A5FA` / `#38BDF8`）**的细加载条。
    - 当「事实核验」结果已出、后台仍在跑「事件与视角」时：在核验页主视窗的 `.aw-hero-note` 中轻提示「事实核验已完成，正在补充事件与视角…」（并附细加载条），不再在主视窗外多插白底卡片。
    - 保留 `@media (prefers-reduced-motion: reduce)` 降级为静态填充条。
- **验收标准**：从加载视频 → 分析中 → 核验完成 → 全部完成，顶部深色主视窗平滑过渡不跳闪，观感与真实扩展抽屉一致。

#### P2-3. 修正不实文案并补齐真实插件关键内容展示
- **核验范围文案修正**：
  - [demo-page.js](../relay/src/demo-page.js) 第 1244 行将「只核对标题、简介、热评和…」改为**「只核对标题、简介和…」**（删除 `/demo` 未采集的“热评”），如实反映体验站采集范围。
  - 底部引导条第 924 行「隐私浏览分析」核对项目术语，统一为**「浏览分析」**。
- **事实核验补齐关键能力**：
  - `demo-engine.js` 的 `sanitizeVerification` 保留 `parts`、`homophone_correction`、`query_corrections` 与 `deferred`。
  - `demo-page.js` 补齐：
    - 可疑卡片长引文超过 48 字自动 3 行截断 + 「展开全文 / 收起」按钮；
    - 渲染 `homophone_correction` / `query_corrections` 同音纠错提示行；
    - 渲染 `parts`（分年/分项核验明细）；
    - 可疑卡片底部增加「查看事件与视角」快捷切页按钮；
    - 「核验范围」折叠区补齐 `deferred` 未核验说明句。
- **事件与视角对齐真实插件信息层级**：
  - 「事件综述」段落支持 `[1][2]` 角标引用映射到底部「相关资料（N）」；
  - 「专业视角」标题右侧加注「AI 生成 · 非真实专家发言」；
  - 渲染 `expertCard` 的 `focus`、折叠「分析依据与边界」（含 `facts` 对应来源链接、`value_premises`、`assumptions`、`tradeoff`、`conditions`、`uncertainty`、`question`）；
  - 当存在 `viewpoints` 时渲染「其他公开观点」模块。

#### P2-4. 预置示例数据与交互完善
- **预置导出脚本改进**（`tools/demo/export-presets.mjs`）：
  - 导出 `transcript` 时对相邻重复字幕句做去重（解决 `BV1SUhe6xEM2` 开头 23 条相邻重复行问题）。
  - 导出 `perspectives` 时补全 `evidence`、`viewpoints`、`viewpoint_status`、`related_picks`，导出 `verification` 时补全 `parts`、`homophone_correction`、`query_corrections`、`deferred`。
- **预置交互细节修复**（`relay/src/demo-page.js`）：
  - 若预置示例下拉框中出现未缓存角色，仅渲染实际可用的已缓存角色（并在单角色时显示为静态标签或禁用不可切换项），杜绝选中项与下方内容错位。
  - 加载预置示例后，明确在左侧状态位提示「精选预置示例（直接展示完整结果，粘贴其他链接可实时体验）」，解释按钮为何无需再次点击。
- **体验提示补全**：
  - 消费服务端返回的 `quota` 字段，在控制区以克制方式展示当日剩余次数（仅在剩余较少或发起分析后展示，遵守异常/决策相关原则，不堆叠无用标签）。
  - 播放器下方或空态补充一行 B 站外链播放器兜底说明（若遇版权视频无法在页内播放，可点「在 B 站打开」或展开粘贴文稿体验）。
- **关于 3 个精选示例数据本身**：
  - 当前 `BV1Ke1tzXEVr`（有性生殖）缺少专业视角、`BV1SUhe6xEM2` 仅有 1 个视角；若需要三个示例都在现场演示「切换多视角」，可在执行阶段用本地数据库补跑对应视角后再用改进后的 `tools/demo/export-presets.mjs` 重新导出 `relay/src/demo-presets.json`（需由用户提供或确认源数据库路径）。

---

## 4. 验证与回归测试方案

1. **既有测试回归（不得修改原用例）**：
   - 运行 `node --test tests/server/relay-demo.test.js`，确认既有断言 100% 通过。
   - 运行 `perspectives` 相关单测（`tests/features/perspectives/*.test.js`），确认默认 `maxConcurrent: 2` 行为与主插件契约零回归。
2. **新增开发侧回归测试**（新建 `tests/server/relay-demo-fixes.test.js`）：
   - 校验真实参数契约：`startAnalyze` 传入 `with_expert: true`、`switchJobRole` 传入 `scope: "experts"` + `run_id`、`upsertItem` 传入 `desc`；
   - 校验并发与排队：同时发起 7 个任务时最大并行数严格 ≤ 5（`RELAY_DEMO_MAX_CONCURRENT_JOBS=5`），超出任务先进入 `stage: "queued"` 后自动顺序完成；
   - 校验限流配置：`RELAY_DEMO_IP_RPM=20` 生效；`RELAY_DEMO_MAX_CONCURRENT_JOBS=6` 启动校验报错；
   - 校验两阶段异常隔离：perspectives 失败不清空已完成的 verification；
   - 校验引擎初始化失败冷却后可自愈；
   - 校验 `/demo` HTML 内联 JS 语法合法、`weak_support` 浅绿配色与深色主视窗加载结构存在。
3. **浏览器手工验收（Chrome / Edge）**：
   - 分别测试 3 条预置示例 + 1 条新粘贴 BV 号 + 1 条手填文稿 + 1 条真实标签页听声（短句说完立刻点停止，验证尾句不丢）；
   - 验证自定义视频切视角真实出新解读、再切回秒开；
   - 验证浅色配色与真实插件并排视觉一致性（重点核对「倾向正确」「倾向错误」徽标与加载态主视窗）。

---

## 5. 验收前服务器配置与回滚检查表

1. 执行同步脚本将更新后的 `relay/` 与 `engine/` 同步至服务器：
   ```bash
   ./relay/deploy/sync-to-server.sh root@你的服务器IP /opt/ai-watcher-relay
   ```
2. 编辑 `/etc/ai-watcher-relay/relay.env`，确认演示期参数：
   ```env
   RELAY_DEMO_ENABLED=true
   RELAY_DEMO_IP_RPM=20
   RELAY_DEMO_MAX_CONCURRENT_JOBS=5
   RELAY_DEMO_DAILY_IP_LIMIT=100
   RELAY_DEMO_DAILY_GLOBAL_LIMIT=1000
   RELAY_DEMO_ASR_MAX_SECONDS=600
   RELAY_DEMO_ASR_MAX_CONCURRENT=4
   ```
3. 重启服务并检查日志无启动报错：
   ```bash
   sudo systemctl restart ai-watcher-relay
   journalctl -u ai-watcher-relay -n 30 --no-pager
   ```
4. 验收结束后，按需将 `RELAY_DEMO_DAILY_IP_LIMIT`、`RELAY_DEMO_DAILY_GLOBAL_LIMIT`、`RELAY_DEMO_ASR_MAX_SECONDS` 调回常规公测值并重启服务。
