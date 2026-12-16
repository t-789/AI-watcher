# 审查问题修复计划（不含多视角/专业视角与画像分析）

**状态**：已实施并验收（2026-12-16），验证记录见[交接](HANDOVER.md)；Windows `audio-tap.exe` 编译与 electron-builder 重新打包待在 Windows 构建机/发布流程执行  
**日期**：2026-12-16  
**依据**：独立只读审查结果 + 本次逐条代码核对与线上探测  
**范围**：事实核验、Chrome 扩展（核验/采集/安装引导）、Electron 桌面端、本地语音增强（ASR）、`relay/` 中转站、打包与线上运维  
**测试授权**：用户 2026-12-16 授权——因本次修改代码导致测试无法通过时，可合理修改 / 调整 / 新增 / 删除测试（详见第 7 节）

---

## 0. 范围与排除项（已与用户确认）

| 项 | 处理 |
| --- | --- |
| 多视角 / 专业视角（含 4.9s 硬超时） | **排除**。4.9s 限时由相关负责同学修，本计划不包含多视角任何项 |
| 画像分析（推荐观察 + 浏览分析：`newlogic` 四个 Bug、`goal_history`/D9、`primary-exposure`、推荐反馈、`express.js`/`vocab.js`、`stream-analysis-collect`、`reset_seq` 等） | **排除** |
| 邀请码 / 注册门槛 | **排除**，仅测试用 |
| 发布链路（CI、GitHub Release、git tag、网页下载发布） | **排除**。用户确认发布走网站且空机下载安装验证通过 |
| 合规声明与反馈入口（审查 3.4 节） | **排除**，内测时统一告知测试者 |
| `manualTestLimit: 20` | **列入 P0-1**，但不是设计问题：测试时临时值，调回 `null`（按护航档位分级） |
| 线上未触发的 relay 代码问题 | **仍列入**（用户确认：代码上确实存在就修） |

### 已确认决定（2026-12-16，用户答复）

| 编号 | 决定 |
| --- | --- |
| 测试维护 | 用户授权：因修改代码导致测试无法通过时，可合理修改 / 调整 / 新增 / 删除测试；本授权仅用于本次修复 |
| P0-1 | 删除 `tests/server/verify-manual-priority.test.js` 中依赖 `VERIFY.manualTestLimit=20` 的用例（用户授权「删除这个测试即可」；同文件其余不依赖 20 的用例可保留） |
| P0-4 | 上游 4xx（含 400/422）一律**退款**，不向用户收费 |
| P0-5 | 已收到上游 200 后客户端断开 → **仍计费**；未拿到 200 前 abort → 退款 |
| P1-14 | **提升官网门槛**到 macOS 14.2 及以上（不为旧系统单独出无 ASR 包） |
| 文档 | 更新相关文档，**以最新代码实现为主**（HANDOVER 的部署状态已按本次核查更新） |

---

## 1. DeepSeek Search 补查部署核查结论

**结论：已部署，无需再部署；`docs/HANDOVER.md:17` 的「未部署线上」是过期记录。**

证据：

- 本地 `relay/` 已包含补查实现：
  - `relay/src/server.js:896` 注册 `POST /v1/web-search` 与 `POST /v1/tools/search`（共用 `handleWebSearch`）；
  - `relay/src/server.js:432` 补查未配置密钥返回 503；`relay/src/server.js:476-479` 路由 `deepseek_search`、单独计费；
  - `relay/src/upstream.js:181-183` 调 `https://api.deepseek.com/v1/tools/search`，超时取 `min(llmTimeoutMs, 7500)`；
  - `relay/src/config.js:144`：`LLM_PROVIDER=deepseek` 且 `LLM_BASE_URL` 为官方地址时自动共用 `LLM_API_KEY`，否则读 `DEEPSEEK_SEARCH_API_KEY`（显式空值 = 停用）。
- 线上探测（2026-12-16，只读）：
  - `GET https://aiwatcher.wubingchen.com/health` → `200 {"ok":true}`；
  - `POST /v1/tools/search` 无令牌 → `401 unauthorized`（路由存在）；
  - `GET /v1/me` 无令牌 → `401`；未知路径 → `404 not_found`；
  - 说明线上已运行带补查路由与新 `/v1/me` 字段的版本。
- 用户确认：远端服务器内容与 `relay/` 文件夹一致。

**「环境开关」是什么**：就是 relay 进程读到的环境变量，不是另一个部署步骤。规则（`relay/src/config.js:118-145`）：

- `LLM_PROVIDER=deepseek` 且未设 `LLM_BASE_URL` 时，默认 `https://api.deepseek.com/v1`（`PROVIDER_PRESETS.deepseek`）；
- 官方地址命中 `shareOfficialKey` → `deepseekSearchApiKey = LLM_API_KEY`（自动共用）；
- **唯一例外**：env 文件里显式写了一个空的 `DEEPSEEK_SEARCH_API_KEY=` 行，会覆盖共用逻辑并停用补查（旧版 `.env.example` 曾带这一行）。

**结论：只配 `LLM_PROVIDER=deepseek` + `LLM_API_KEY` 就已经可以了**（前提：env 里没有 `DEEPSEEK_SEARCH_API_KEY=` 空行）。验证：登录后 `GET /v1/me` 返回 `deepseek_search_enabled: true`、`deepseek_search_count_today`；若为 false，先 `grep DEEPSEEK_SEARCH_API_KEY /etc/ai-watcher-relay/relay.env`，删掉空行后 `systemctl restart ai-watcher-relay`。

- 文档同步：`docs/HANDOVER.md:17` 的「未部署线上」已改为已部署并写明验证方式。

---

## 2. 修复项总览

### P0（上线前必须）

| 编号 | 问题 | 模块 | 证据 |
| --- | --- | --- | --- |
| P0-1 | `manualTestLimit: 20` 留在配置，手动核验按 20 条/40 检索/102 次模型/600s 跑 | 核验 | `src/core/constants.js:126`、`src/server/main.js:227`、`src/server/verifier.js:1518` |
| P0-2 | 桌面端把 ISO 时间戳 `Number()` 成 NaN，永远显示「扩展近期无活动」 | 桌面端 | `desktop/src/renderer/app.js:434-435`、`531-532`、`2341-2342` |
| P0-3 | ASR 未安装也每秒轮询，每 tick 4 次钥匙串解密；`app.whenReady()` 前就解密 | ASR/桌面端 | `desktop/src/asr/controller.mjs:263-270`、`360-366`；`desktop/src/config-store.mjs:192-194`；`desktop/src/main.mjs:57` |
| P0-4 | relay 上游 4xx（欠费/限流/共享 Key 故障）照扣用户积分并透传上游错误 | relay | `relay/src/server.js:404-414`、`530-540` |
| P0-5 | 博查超时 45s > 客户端 8s；客户端断开不取消上游 → 白扣积分 | relay | `relay/src/upstream.js:177-179`、`relay/src/config.js:124`、`src/core/constants.js:294`、`relay/src/server.js:429-500`（无 req/res close 监听） |
| P0-6 | 静态资源/安装包/ASR 归档裸 `createReadStream().pipe(res)`，无 error/close 处理可崩进程 | relay | `relay/src/server.js:57`、`794`、`809`；`relay/src/releases.js:354`、`366` |
| P0-7 | macOS 包夹带 91MB `.swift-module-cache`；跨平台缺 `audio-tap.exe`；未安装态 `supported` 放行 230MB 下载 | 打包/ASR | `desktop/scripts/build-native-audio.mjs:35`、`44`；`desktop/electron-builder.yml:22-23`；`desktop/src/asr/controller.mjs:90` |
| P0-8 | `syncPending` 收到 `{quote}` 而非 `{text}`，常识待办 7 天清不掉、反复送审 | 事实核验 | `src/server/verifier.js:735-746` 对比 `510-519` |
| P0-9 | 取消核验/超时未向 5 个核验方法与 `pageReader.read` 透传 `signal`，后台继续烧 LLM | 事实核验 | `src/server/ai.js:876/918/968/1004/1081`；`src/server/search.js:881`；`src/server/verifier.js:259/581/584/705/901/1251/1423` |
| P0-10 | `mergeSearchResults` 丢弃整个 URL Query，`?id=` 独立文章被误去重；复合断言子项门槛/预算需核查 | 事实核验 | `src/core/fact-sources.js:452-466`；`src/server/verifier.js:1223-1345` |
| P0-11 | 番剧页被当视频页轮询必现 404；`waiting` 把 `done` 打回 `idle` 并白扣本地轮次 | 扩展核验 | `extension/content/verify-panel.js:285-287`、`1528-1531` |
| P0-12 | ASR：多 P 串字幕、心跳/轮询错拍漂移、静音 4s Windows 误报权限、卸载抢跑 `EBUSY`、下载监听器泄漏、跨标签不校 `bvid` | ASR/扩展 | `desktop/src/asr/controller.mjs:299-315`、`62-67`、`445-456`；`extension/content/capture.js:337`；`desktop/src/asr/bundle-manager.mjs:267`；`extension/content/verify-panel.js:1259-1270` |

### P1（高频体验与上线缺口）

| 编号 | 问题 | 模块 | 证据 |
| --- | --- | --- | --- |
| P1-1 | Relay 今日积分不自动刷新；「用量与额度」页完全不显示 relay 额度 | 桌面端 | `desktop/src/renderer/app.js:776/794`（仅手动）、`1891-1922`（只渲染本地用量） |
| P1-2 | 403 积分耗尽触发本地检索 1 小时熔断，提额/过 0 点不解除；模型测试把 403 误报「密钥无效」 | 本地服务/桌面端 | `src/server/search.js:208-213`、`292`；`src/core/constants.js:301`；`src/server/ai.js:1224-1227`；`desktop/src/renderer/app.js:1096` |
| P1-3 | BYOK 保存失败后「恢复之前的设置」按钮永不出现；错误可能显示 `[object Object]` | 桌面端 | `desktop/src/renderer/app.js:1286-1321`、`1112`；`desktop/src/main.mjs:681-690` |
| P1-4 | 「测试连接」在 relay 模式跳过 DeepSeek 补查 | 桌面端/本地服务 | `src/server/app.js` test-connection 的 `testSupplement` 仅在 `body.supplement?.key` 时执行 |
| P1-5 | `/api/profile` 同步等模型最坏 45s×重试≈90s，扩展 35s 超时 → 误报「本地服务离线」 | 扩展/本地服务 | `extension/background.js:237`；`src/server/ai.js:49`（TIMEOUT_MS=45s，含重试） |
| P1-6 | 缺 `tabs` 权限：`tab.url` 为 `undefined` 被当成 B 站标签页，任意发声网页误触发连续浏览提醒 | 扩展 | `extension/background.js:70-82`；`extension/manifest.json:6-11`（仅 `storage`） |
| P1-7 | 本地服务与 relay 优雅停机缺 `closeIdleConnections()`，卡满 5s 强杀 | 本地服务/relay | `src/server/main.js:595-603`；`relay/src/main.js:70-76` |
| P1-8 | 下载页放行指引藏在二级 `details` 里；未覆盖 Apple Silicon「已损坏」及「先拖入应用程序再 xattr」 | 官网 | `relay/src/site-pages.js:1545-1556` |
| P1-9 | 扩展安装引导步骤倒置、只写「右上角开发者模式」（Edge 在左侧边栏） | 桌面端 | `desktop/src/renderer/app.js:2297-2330`、`1415` |
| P1-10 | 桌面端无更新检查；扩展 `updated` 状态点「打开文件夹」后被重同步成 `synced` 清空 | 桌面端 | `desktop/src/main.mjs:303-314`；`desktop/src/extension-sync.mjs:65-74`；`desktop/src/renderer/app.js:2257-2261` |
| P1-11 | relay 零错误日志（顶层 catch 吞 500）；缺 SQLite 每日备份；systemd 缺 `StateDirectory=` | relay/运维 | `relay/src/server.js:931-937`（全文件无 console.error）；`docs/PLAN-RELAY-AND-DESKTOP-RELEASE.md:328`；`relay/deploy/ai-watcher-relay.service` |
| P1-12 | `/admin` 无密码重置；管理员可停用自己 | relay | `relay/src/server.js:608-650`（无 `targetUsername === admin` 保护）；`relay/src/db.js` 无重置密码接口 |
| P1-13 | 事实核验闭环：无 CC 字幕无 ASR 引导；离线/缺检索 Key 仍先烧 LLM 再报错；无 force 重核入口；正确/待补证卡片无「判错了」 | 扩展/本地服务 | `extension/content/verify-panel.js:1257-1270`、`791` 对比 `972`；`src/server/verifier.js:1894-1896`（只读 status 不前置拦截） |
| P1-14 | 官网 macOS 12+ 与 `audio-tap` 编译目标 macos14.2 冲突；缺 `NSAudioCaptureUsageDescription`；原生采集浏览器白名单只含 Chrome/Edge/Brave/Arc | 官网/ASR | `relay/src/site-pages.js:1261`；`desktop/scripts/build-native-audio.mjs:44`；`desktop/native/macos/audio-tap.swift:19-25`；`desktop/native/windows/audio-tap.cpp:197` |

### P2（打磨 / 低优先）

| 编号 | 问题 | 证据 |
| --- | --- | --- |
| P2-1 | 托盘模板图标深蓝黑（RGB 23,33,54），Windows 深色任务栏几乎不可见 | `desktop/scripts/generate-icons.mjs:127` |
| P2-2 | 文案/细节：`12 个类目` 实为 13；`远程服务地址（测试联调用）`；启动闪 `v0.1.0`；官网按钮文案「在文件中显示」与实际不符；`prepare-build` 不同步 `extension/manifest.json` 版本；`runtime-defaults.json` 的 `builtAt` 污染 git 工作区 | `desktop/src/renderer/app.js:3183/2918`；`desktop/src/renderer/index.html:31`；`relay/src/site-pages.js:1859`；`desktop/scripts/prepare-build.mjs:10-29`；`desktop/runtime-defaults.json:5` |
| P2-3 | 字幕抽取选择器写死 `#bilibili-player video` 等，B 站改类名会静默退化无告警 | `extension/content/capture.js:186` |

---

## 3. P0 详情与修复方案

### P0-1 `manualTestLimit: 20` 恢复为 `null`

- **现状**：`src/core/constants.js:126` 写着 `manualTestLimit: 20, // 临时手动测试，设为 null 即恢复护航模式额度`；`src/server/main.js:227` 把它注入 verifier；`src/server/verifier.js:1518` 在手动触发且非 `retryFailed` 时取 `min(20, manualLimit)`。
- **影响**：手动核验单轮可到 20 条断言 / 40 次检索 / 102 次模型调用 / 600 秒期限，击穿 relay RPM（LLM 30、博查 15）与当日积分。
- **修复**：`constants.js:126` 改回 `manualTestLimit: null`。恢复后按护航档位：light 2 条/4 次外部请求、standard 3 条/6 次、guardian 4 条/8 次，期限 120s（`VERIFY_PROFILES` 见 `src/core/constants.js:168-260`）。
- **测试处理（已授权）**：`tests/server/verify-manual-priority.test.js:29` 直接注入 `VERIFY.manualTestLimit` 并在 `77/93` 断言 `checked === 20`，改回 `null` 后该用例会失败。用户 2026-12-16 授权删除该测试（可只删依赖 20 上限的用例，保留同文件其余前文回看/主体找回用例）；并授权本次因改代码导致测试失败时合理修改 / 调整 / 新增 / 删除测试。
- **验收**：手动核验一次只跑档位上限；`npm test` 全绿（含测试维护者调整后的用例）。

### P0-2 桌面端 ISO 时间戳解析

- **现状**：`desktop/src/renderer/app.js:434-435`、`531-532`、`2341-2342` 用 `Date.now() - Number(extSeen)`，而服务端返回的是 ISO 字符串（见 `src/server/app.js:70-72`），`Number(iso)` 得 `NaN`。
- **影响**：桌面端概览与扩展页永远不显示「已连接」，甚至出现「近期无活动 · 刚刚」的矛盾文案。
- **修复**：抽一个 `isRecentlySeen(iso, windowMs = 5*60*1000)`，用 `Date.parse(iso)`（失败返回 false），三处统一；`fmtRelativeTime` 保持。
- **验收**：本地服务运行时，打开 B 站页面后桌面端概览显示「已连接」；单测覆盖 ISO 字符串与失效时间。

### P0-3 ASR 空转轮询与钥匙串解密风暴

- **现状**：`desktop/src/asr/controller.mjs:364` 每 1000ms 调 `tick()`；`tick()` 每次调用 `bundleManager.getInstalledInfo()` 与 `configStore.getPublicConfig()`（`controller.mjs:268-270`）；`getPublicConfig()` 每次对 `relay.token` 与三个 byok 密文字段做 `safeStorage.decryptString()`（`desktop/src/config-store.mjs:186-194`）；`desktop/src/main.mjs:57` 在 `app.whenReady()` 之前就调用 `getPublicConfig().theme`。
- **影响**：未安装/未启用 ASR 也每秒空转并触发多次钥匙串访问；未签名 macOS 上易弹钥匙串窗口；升级后签名变化可能让旧密文全部解密失败。
- **修复**：
  1. `tick()` 先读非加密的轻量状态（是否 installed、enabled），不满足就不调用 `getPublicConfig()`/`syncAsrStatus`；
  2. `config-store` 增加解密结果内存缓存（进程内），仅在配置写入/外部变更时失效；`getPublicConfig` 只解密实际需要暴露给调用方的字段；
  3. 把 `applyNativeTheme(...)` 移到 `app.whenReady()` 之后（`main.mjs:57` → ready 回调内）；
  4. 轮询间隔按状态退避（未安装 30s、未启用 10s、运行中 1s）。
- **验收**：未安装 ASR 时观察 30 秒无周期性钥匙串访问；`desktop/src/asr/controller.mjs` 相关单测通过。

### P0-4 relay 上游 4xx 照扣用户积分

- **现状**：`relay/src/server.js:404-414`（模型）与 `530-540`（博查）对上游 4xx 走 `db.settleQuota({ status: "failed_charged" })` 并原样透传上游响应。
- **影响**：项目组上游 DeepSeek/博查欠费（402/403）或共享 Key 被限流（429）时，测试用户被照扣积分且看不到可行动提示；401（Key 失效）同理。
- **修复（已确认：退款）**：上游 4xx 一律 `refundQuota`，返回本服务自己的错误码与中文提示（401/402/403/429 → `upstream_quota` / `upstream_rate_limited` 等；400/422 → `invalid_request`），不原样透传上游 body（避免泄露 Key/内部信息）；同时记录一条结构化错误日志（与 P1-11 一起）。正常 200 仍 `settleQuota`。
- **验收**：用桩上游分别返回 402/403/429/401/400，断言用户余额不减少、错误码明确；正常 200 仍结算。

### P0-5 博查超时倒挂 + 断连不取消上游

- **现状**：`relay/src/upstream.js:177` `forwardBochaSearch` 使用 `config.llmTimeoutMs`（默认 45000，`relay/src/config.js:124`）；客户端 `src/core/constants.js:294` `SEARCH.timeoutMs = 8000`；`relay/src/server.js` 的 `handleWebSearch` 与 chat 处理没有监听 `req`/`res` 的 `close` 事件。
- **影响**：客户端 8s 已放弃，relay 仍等博查最多 45s 并照常结算 0.3 积分；上游继续消耗配额。
- **修复**：
  1. `forwardBochaSearch` 独立超时（建议 `min(config.llmTimeoutMs, 8000)` 或新增 `BOCHA_TIMEOUT_MS`，默认 ≤ 7500ms，与 DeepSeek 补查一致）；
  2. 在 `handleWebSearch`/chat 里监听 `req.on("close")`（或 `res.on("close")`）在客户端断开时 `AbortController.abort()` 上游请求；abort 走 `refundQuota`；
  3. **已确认：已收到上游 200 后客户端断开 → 仍结算**（成本已发生）；未拿到 200 前 abort → 退款。
- **验收**：桩上游延迟 10s，客户端 2s 断开 → 上游请求被 abort、积分退回；延迟 9s 但客户端未断 → 超时返回 504 且退款。

### P0-6 流式下载缺少 error/close 处理

- **现状**：`relay/src/server.js:57`、`794`、`809`，`relay/src/releases.js:354`、`366` 直接 `createReadStream(...).pipe(res)`，无 `error` 监听与 `res.on("close")` 销毁。
- **影响**：文件被替换/读取异常时 `error` 事件无人处理 → 进程崩溃；客户端中途断开时读流不销毁。
- **修复**：抽一个 `streamFile(res, fileReal, opts)`：`const rs = createReadStream(...); rs.on("error", () => { if (!res.headersSent) sendError(res, 404/500); else res.destroy(); }); res.on("close", () => rs.destroy()); rs.pipe(res);`，五处统一调用。
- **验收**：删除/不可读文件时进程不崩且返回 404/500；客户端提前断开时读流关闭（可加计数断言）。

### P0-7 打包体积与平台支持

- **现状**：`desktop/scripts/build-native-audio.mjs:35-36` 把 Swift 模块缓存建在 `BIN_ROOT/.swift-module-cache`；`desktop/electron-builder.yml:22-23` 把整个 `native/bin` 复制进 `runtime/native-audio`；实测 `desktop/native/bin/.swift-module-cache` 占 91MB（整个 App 341MB）；`desktop/native/bin` 当前只有 `darwin-arm64`，没有 Windows 的 `audio-tap.exe`；`desktop/src/asr/controller.mjs:90` `supported: supported && (Boolean(capBin) || !info.installed)` 在未安装时放行 `supported=true`。
- **影响**：安装包白增 91MB；Windows 包缺采集器但界面放行 230MB 下载，装完才提示不支持。
- **修复**：
  1. Swift 模块缓存移到系统临时目录（`os.tmpdir()`）或仓库外，并在构建后清理；`electron-builder.yml` 的 `extraResources` 加 `filter` 排除 `.swift-module-cache`（或只复制 `darwin-arm64`/`win32-x64` 目录）；
  2. Windows 构建流水线产出 `audio-tap.exe`（`build-native-audio.mjs:63-77` 需要 MSVC `cl.exe`），并纳入 `native/bin/win32-x64`；
  3. `supported` 改为 `supported && Boolean(capBin)`（或区分 `supported` 与 `installable`），未安装且无采集器时禁用下载按钮并提示「当前平台暂不支持本地语音增强」；
  4. 重新打包后核对 App 体积。
- **验收**：macOS 包内无 `.swift-module-cache`；Windows 包内存在 `audio-tap.exe`；无采集器平台点击下载被拦截。

### P0-8 `syncPending` 传参不匹配

- **现状**：`src/server/verifier.js:735-746` 的 `known` 是 `{ quote: entry.claim.text, reason: "common_knowledge", ... }`，传给 `syncPending(contentId, { handled: known, pending: [...candidates...] })`（`verifier.js:747`）；`syncPending`（`510-519`）用 `claimKey(claim)` 与 `mergeContinuations([entry.claim, ...handled])` 匹配，期望的是 claim 对象（有 `.text`、`.t`）。`pending` 传的是 claim 对象，`handled` 却是 `{quote}` 形状。
- **影响**：被判为常识的待办无法从待办列表移除（7 天），每次手动核验重复送审；`mergeContinuations` 拿到无 `.text` 的项，可能让去重失效。
- **修复**：让 `known` 保留对应 claim（`{ claim, why }`）并把 claim 传给 `handled`，或让 `claimKey`/`mergeContinuations` 同时接受 `{quote, t}` 形状；推荐前者（`handled: known.map((k) => k.claim)`，`deferred` 仍用 `{quote,...}` 的展示形状）。
- **验收**：新增单测：常识判定的待办在本轮后从 `pending` 移除；下次手动核验不再重复送审。

### P0-9 核验取消/超时未透传 `signal`

- **现状**：`src/server/ai.js` 的 `extractClaims`（876）、`judgeStances`（918）、`planVerification`（968）、`refineSearchPlan`（1004）、`selectClaims`（1081）均不接受 `signal`；`src/server/search.js:881` 的 `pageReader.read(rawUrl)` 也不接受 `signal`；`src/server/verifier.js` 调用处（259、581、584、705、901、1251、1423）无法透传 `runCtx.controller.signal`。只有 `resolveClaimReference` 有 `signal` 参数（1060）。
- **影响**：用户点「取消核验」或轮次超时后，后台 LLM/正文读取仍在跑并扣费。
- **修复**：给上述 5 个方法加 `signal`（或 `options.signal`），传给内部 `callChat(..., { signal })`（`callChat` 已支持 `requestOptions.signal`，见 514/601）；`pageReader.read(rawUrl, { signal })` 用 `AbortSignal.any([AbortSignal.timeout(limits.timeoutMs), signal])`；verifier 调用处全部透传 `controller.signal`。
- **验收**：桩 fetch 收到 abort 信号；取消后无新增模型/检索调用（用计数断言）。

### P0-10 检索结果 URL 去重与复合断言

- **现状**：`src/core/fact-sources.js:452-466` 的 `mergeSearchResults` 用 `hostname + pathname` 作 key，丢掉整个 query string，导致微信/政务等 `?id=` 独立文章被误判为同一篇；`src/server/verifier.js:1223` 起把复合断言拆成 `subfacts` 逐项核验，每项单独占检索/模型预算并共享等价结果。
- **影响**：独立文章被错误去重，丢失来源票；复合断言子项是否经过与普通断言相同的 2 源自动展开门槛、以及子项过多是否饿死后续断言，需要核对（审查报告指出存在风险）。
- **修复**：
  1. 去重 key 保留会改变内容的 query 参数（至少保留 `id`、`aid`、`bvid`、`v`、`p`、`page` 等；或规范化参数排序后整体保留，仅去掉 `utm_*`/`from`/`spm` 等追踪参数）；
  2. 复合断言：核对子项聚合后的 `assessment`/`auto_open_eligible` 是否仍按 2 源门槛计算；给每个复合断言的子项总数设上限，并把子项消耗计入同一 `claimIndex` 预算，避免饿死后续断言。
- **验收**：新增单测：同 host 不同 `?id=` 不被去重；同 URL 不同 `utm_` 仍去重；复合断言 2 源门槛与预算断言。

### P0-11 番剧页轮询 404 与 `waiting` 状态回退

- **现状**：`extension/content/verify-panel.js:285-287` 的 `isVideoPage()` 匹配 `/bangumi/play/`，但抽取层不接受番剧页（审查：抽取层拒绝）；`verify-panel.js:1528-1531` 自动触发收到 `{status: "waiting"}` 时执行 `v.phase = "idle"`，而 `done` 会进入 `done` 分支。
- **影响**：番剧页必现 6 次 404 报错；自动触发收到 `waiting` 会把已经 `done` 的状态打回 `idle` 并白扣本地轮次。
- **修复**：`isVideoPage()` 只保留 `/video/`（或让抽取层支持番剧页，二选一并统一）；`waiting` 分支仅在 `v.phase !== "done"` 时置 `idle`，否则保持 `done`。
- **验收**：番剧页不再轮询/报 404；`done` 后收到 `waiting` 不回退。

### P0-12 ASR 与扩展联动

- **多 P 串字幕**：`desktop/src/asr/controller.mjs:299-315` 只比较 `bvid` 与 `current_time` 跳变，`currentVideo.sessionId` 用 `asr-${bvid}`（291 行）；`extension/content/capture.js:138` 已有 `partKeyOf(url)` 但未上报给 ASR 门控。修复：播放状态上报带 `part_key`（`partKeyOf(location.href)`），`sessionId` 用 `bvid + part_key`，`jumped` 判断同时比较 `part_key`。
- **心跳/轮询错拍漂移**：`capture.js:337` `PLAYBACK_HEARTBEAT_MS = 1500`，controller `tick` 每 1000ms；`lastExpectedTime` 用墙钟推算，导致时间戳每秒回拉。修复：统一到 1000ms 或让 controller 以 `wallTimeMs` 差值推算，不依赖上次同步时刻。
- **静音 4s Windows 误报权限**：`controller.mjs:62-67` 的 `permissionWarning` 无条件套用 macOS 的「系统音频录制权限」文案。修复：按 `platform` 分支（Windows 用「未捕获到浏览器声音，请确认正在播放音频」）。
- **卸载抢跑 EBUSY**：`controller.mjs:445-456` 先 `stopWorkerProc()` 再立即 `bundleManager.uninstall()`（`bundle-manager.mjs:351` `rmSync`），未等 worker 退出。修复：`stopWorkerProc` 返回 Promise，等待 `exit` 或 1.5s 超时后再 `uninstall`。
- **下载监听器泄漏**：`bundle-manager.mjs:267` 每个 chunk 都 `ws.once("error", reject)`，230MB 下载累积数千监听器。修复：在循环外挂一次 error 监听，或使用 `stream.pipeline`。
- **跨标签 ASR 状态不校 bvid**：`controller` 的 status 载荷带 `bvid`（`controller.mjs:74`），但 `verify-panel.js:1259-1270` 只看 `asrStatus.running/state`。修复：比较 `asrStatus.bvid === currentVideo.bvid`，不一致时不显示「正在本机离线转写」等文案。
- **验收**：多 P 切换后字幕不串；时间戳不回拉；Windows 静音不报 macOS 权限；卸载不报 EBUSY；下载后监听器数正常；跨标签不误显示。

---

## 4. P1 详情与修复方案

### P1-1 Relay 额度不自动刷新、用量页不显示 relay 额度

- `desktop/src/renderer/app.js:776` 与 `794` 只在用户点「刷新额度」或「测试连接」时调用 `relayRefreshQuota`；`renderUsagePage`（1891-1922）只渲染本地用量面板，没有 relay 今日积分/剩余/调用次数。
- 修复：登录后、切到概览/用量页、每次核验/分析完成后节流刷新（例如 60s 一次 + 事件触发）；在「用量与额度」页增加 relay 额度卡片（已用/剩余/模型/博查/DeepSeek 补查次数，来自 `/v1/me`）。
- 验收：核验一次后额度自动更新；用量页可见 relay 数据。

### P1-2 403 触发本地 1 小时熔断且不解除；模型测试误报密钥无效

- `src/server/search.js:208-213` 把 403/402 归为 `quota_exhausted`，`292` 行按 `SEARCH.providerBlockMs`（`src/core/constants.js:301` 为 1 小时）熔断；`blocked` 仅在 `setApiKey` 或 key/url 变化时清空（231/235/416），过 0 点或用户提额不会清。修复：`quota_exhausted` 不设 1 小时熔断（或熔断至当日 24:00 前，且提供手动重试清空）；把 403 的 `retry-after`/额度信息用于决定是否熔断。
- `src/server/ai.js:1224-1227` 把 401/403 一律 `auth_failed`，桌面端 `app.js:1096` 显示「密钥无效」。修复：403 单独映射为 `quota_exhausted`（或 `request_rejected`），文案提示额度/余额而非密钥。
- 验收：模拟 403 后提额/过 0 点可立即恢复；403 文案不再说密钥无效。

### P1-3 BYOK 保存失败后恢复按钮不出现、错误显示 `[object Object]`

- `app.js:1286-1301` 保存失败时 `setNotice("err", res.message)` 并 early return；成功但模型测试失败时 `setNotice("warn", ...)`。`app.js:1312` 的「恢复之前的设置」按钮条件为 `previousMode !== "byok" && state.notice?.tone === "warn"`，而 `previousMode = state.app.config.mode`（`1112`）在保存成功后就已变成 `"byok"`，条件永远为假 → 按钮永不出现。
- `desktop/src/main.mjs:681-690` 把 `res.data?.error`（对象）直接当 `message` 返回，渲染为 `[object Object]`。
- 修复：在保存前记录 `previousMode` 到 `state`，保存成功后再判断；保存失败（同步失败）也保留恢复入口；`message` 统一取 `error.message` 或字符串化。
- 验收：从 relay 切到 BYOK 保存失败/测试失败时能看到「恢复之前的设置」并恢复；错误文案可读。

### P1-4 「测试连接」跳过 DeepSeek 补查

- `src/server/app.js` 的 test-connection 里 `testSupplement` 仅当 `choice === "auto" && body.supplement?.key` 才执行；relay 模式没有本地 supplement key，因此永远返回 `null`。
- 修复：relay 模式通过 `/v1/me` 的 `deepseek_search_enabled` 或让 relay 提供测试能力；本地模式在 `resolveConfig` 能解出共享密钥时也测一次。
- 验收：relay 模式测试连接结果包含 DeepSeek 搜索状态。

### P1-5 `/api/profile` 超时口径不一致

- `extension/background.js:237` profile 请求 35s 超时；`src/server/ai.js:49` `TIMEOUT_MS = 45s`，默认重试一次 → 最坏约 90s。
- 修复：`/api/profile` 内部给 `ai.narrative` 设置不超过 25–30s 的期限，失败即走本地模板（`labeler.js:174-186` 已有降级）；或扩展侧超时提到 60s。建议前者（保证扩展 35s 内一定有结果）。
- 验收：模拟模型慢响应 40s，扩展 35s 内拿到本地模板结果而非「本地服务离线」。

### P1-6 缺 `tabs` 权限导致非 B 站发声标签误触发提醒

- `extension/background.js:70-82` `hasAudibleBilibiliTab()` 里 `tab.url` 在无 `tabs` 权限时为 `undefined`，`return !u || /bilibili/...` 中 `!u` 为真 → 任意发声标签都算。`extension/manifest.json` 仅 `storage` 权限。
- 修复：给 `tabs` 权限（或改用 `chrome.tabs.query({ url: "*://*.bilibili.com/*", audible: true })`，host_permissions 需含 bilibili）；`!u` 不应视为 B 站。
- 验收：非 B 站页面发声不触发连续浏览提醒；B 站发声正常触发。

### P1-7 优雅停机缺 `closeIdleConnections()`

- `src/server/main.js:595-603` 与 `relay/src/main.js:70-76` 只调用 `server.close()`，keep-alive 连接会拖满 5s 才被强杀。
- 修复：`server.close(...)` 后调用 `server.closeIdleConnections?.()`（Node ≥18.2），并给在途请求一个短超时后 `closeAllConnections()`。
- 验收：有 keep-alive 连接时 `SIGTERM` 在 1s 内退出。

### P1-8 下载页放行指引

- `relay/src/site-pages.js:1545-1556` 安全提示/校验信息在 `details.modal-details` 中，默认折叠（`openDetails` 才展开）；文案未覆盖 Apple Silicon「已损坏，无法打开」，也没强调「先拖入应用程序再执行 `xattr`」。
- 修复：在 `/download` 主下载按钮下方常驻展开 2 步放行指引（macOS 先拖入「应用程序」→ `xattr -dr com.apple.quarantine`；Windows SmartScreen「更多信息 → 仍要运行」），`details` 仅保留 sha256 校验。
- 验收：打开 `/download` 不点任何折叠即可看到放行步骤。

### P1-9 桌面端扩展安装引导

- `desktop/src/renderer/app.js:2297-2330` 第 2 步写「打开右上角「开发者模式」」，第 3 步才是拖入文件夹；但上方定位面板（dragTip/pickerTip）出现在步骤之前。Edge 的「开发人员模式」在左侧边栏。
- 修复：步骤顺序改为「打开扩展页 → 开启开发者模式（Chrome 右上角 / Edge 左侧边栏）→ 拖入或加载已解压的扩展程序」；示意图 `1415` 行同步。
- 验收：按步骤在 Chrome 与 Edge 各走通一次。

### P1-10 更新检查与扩展重载提醒

- 桌面端没有任何代码请求 `GET /downloads/manifest.json`（`desktop/src/main.mjs` 中无此调用）；扩展同步返回 `updated` 后，点「打开文件夹」（`main.mjs:303-314`）会再跑一次 `syncExtensionDir`，因指纹已一致返回 `synced`，把「请在浏览器扩展页点击重新加载」提示清空（`extension-sync.mjs:65-74`，`app.js:2257-2261`）。
- 修复：桌面端启动时请求下载清单并在「关于」页显示新版本提示；`openExtensionFolder` 不再重跑 `syncExtensionDir`（或保留 `updated` 状态直到用户确认重载）。
- 验收：新版本发布后桌面端能看到提示；点「打开文件夹」后重载提示仍在。

### P1-11 relay 可观测性与运维

- `relay/src/server.js:931-937` 顶层 `catch` 不打日志，整个文件无 `console.error`；上游 401/402/403/429 无告警；`docs/PLAN-RELAY-AND-DESKTOP-RELEASE.md:328` 要求的每日 `.backup` 保留 7 天没有脚本/timer；`relay/deploy/ai-watcher-relay.service` 缺 `StateDirectory=ai-watcher-relay`。
- 修复：
  1. 顶层 catch 输出 `console.error("[relay] 500", method, path, error?.stack ?? error)`（不含 Key/正文）；上游异常分类计数并打一行 warn；
  2. 新增 `relay/deploy/backup.sh` + systemd timer（`sqlite3 db ".backup ..."`，保留 7 天）并在 README 写明；
  3. service 加 `StateDirectory=ai-watcher-relay`（配合 `RELAY_DATA_DIR=/var/lib/ai-watcher-relay`）。
- 验收：人为触发 500 有日志；timer 执行后生成备份且 7 天滚动；systemd 启动后目录权限正确。

### P1-12 管理员密码重置与自停用保护

- `relay/src/server.js:608-650` 的 `handleAdminPatchUser` 无 `targetUsername === admin.username` 保护；`relay/src/db.js` 无密码重置接口。
- 修复：禁止停用/降级自己（至少禁止停用最后一个管理员）；增加管理员重置密码入口（生成临时密码或一次性重置），并写审计日志。
- 验收：管理员无法停用自己；可重置普通用户密码并登录。

### P1-13 事实核验闭环

- **无 CC 字幕死胡同**：`verify-panel.js:1257-1270` 只覆盖 `running/paused/permission_needed`，`asr.state` 为 `not_installed`/`disabled` 时不提示。修复：在无字幕态补一句「无字幕时可在 AI Watcher 桌面端开启本地语音增强」。
- **离线/缺检索 Key 空转**：`verifier.js:1894-1896` 的 `searchStatus()` 只用于展示，不前置拦截；离线或 `mode === "disabled"` 时仍会先抽取断言、再逐条失败，并重试 6 次。修复：在 `runPipeline` 开始前检查 `search.status()`，若为 `disabled`/无 Key，直接返回明确状态（不调用模型），扩展显示「未配置检索服务」。
- **无强制重核入口**：`verify-panel.js` 有 `force` 参数（1481/1516）但 UI 无入口。修复：在核验结果操作区增加「重新核验」传 `force: true`。
- **反馈不对称**：`renderSuspiciousClaim`（791 起）有「判错了」按钮（867-884），`renderOtherClaim`（972 起）没有。修复：为正确/待补证卡片补「判错了」。
- 验收：无字幕无 ASR 时出现指引；离线模式不调用模型；可强制重核；所有卡片都能反馈。

### P1-14 系统版本与浏览器口径

- `relay/src/site-pages.js:1261` 写「macOS 12 及以上 · Apple Silicon」；`desktop/scripts/build-native-audio.mjs:44` 编译目标 `-apple-macos14.2`；仓库无 `Info.plist`（`NSAudioCaptureUsageDescription` 未声明）；`audio-tap.swift:19-25` 白名单含 Chrome/Canary/Edge/Chromium/Brave/Arc，`audio-tap.cpp:197` 仅 chrome/msedge/brave/arc。
- 修复（已确认：提升官网门槛）：`relay/src/site-pages.js:1261` 与 `relay/src/releases.js:15` 改为「macOS 14.2 及以上 · Apple Silicon」，不为旧系统单独出无 ASR 包；若使用系统音频捕获 API 需声明 `NSAudioCaptureUsageDescription`；对不在白名单的浏览器给出明确「当前浏览器不支持本地语音增强」提示而不是静默失效。
- 验收：官网/关于页与编译目标一致；非白名单浏览器有提示。

---

## 5. P2 详情（低优先，可穿插）

- **P2-1 托盘图标**：`desktop/scripts/generate-icons.mjs:127` 画 `RGB(23,33,54)`，Windows 深色任务栏几乎不可见 → 模板图改为纯黑/纯白并让系统反色（或按主题生成两版）。
- **P2-2 文案与构建细节**：`app.js:3183` 「12 个类目」→ 13；`app.js:2918` 「远程服务地址（测试联调用）」去掉内部术语；`index.html:31` 硬编码 `v0.1.0` 改为启动后由脚本填版本；`site-pages.js:1859` 「在文件中显示」改为「在访达/资源管理器中显示」；`prepare-build.mjs` 同步 `extension/manifest.json` 版本号；`runtime-defaults.json` 的 `builtAt` 不进 git（或构建时写入）。
- **P2-3 字幕选择器**：`extension/content/capture.js:186` 只认 `#bilibili-player video` 等固定选择器，B 站改类名会静默退化 → 增加兜底与一次性的「未找到播放器」日志/状态。

---

## 6. 建议推进顺序

### 第 1 批：半天止血（P0 清零）
1. P0-1 `manualTestLimit → null`（同步测试维护者）
2. P0-2 桌面端时间戳
3. P0-3 ASR 空转/钥匙串解密
4. P0-8 `syncPending` 形状
5. P0-11 番剧页/`waiting` 回退
6. P0-4/5/6 relay 计费、超时、断连、流下载
7. P0-7 打包（91MB 缓存、audio-tap.exe、supported 门禁）
8. P0-12 ASR 六项（可拆成两次提交）

### 第 2 批：1 天补闭环
1. P0-9 signal 透传
2. P0-10 URL 去重 + 复合断言核查
3. P1-1 ~ P1-7（额度刷新、403 熔断/文案、BYOK 恢复按钮、测试连接补查、profile 超时、tabs 权限、优雅停机）
4. P1-13 事实核验闭环四项

### 第 3 批：半天上线收口
1. P1-8 下载页放行指引
2. P1-9 Edge 引导
3. P1-10 更新检查与扩展重载提醒
4. P1-11/12 relay 日志、备份、StateDirectory、密码重置
5. P1-14 版本口径
6. P2 打磨项

---

## 7. 已确认决定与授权（2026-12-16）

1. **测试维护**：用户授权——因修改代码导致测试无法通过时，可合理修改 / 调整 / 新增 / 删除测试（仅本次修复）。
2. **P0-1 测试**：删除 `tests/server/verify-manual-priority.test.js` 中依赖 `VERIFY.manualTestLimit=20` 的用例（用户授权）。
3. **P0-4**：上游 4xx 一律退款（含 400/422）。
4. **P0-5**：已收到上游 200 后客户端断开 → 仍计费；未拿到 200 前 abort → 退款。
5. **P1-14**：提升官网门槛到 macOS 14.2 及以上。
6. **文档**：更新相关文档，以最新代码实现为主；`docs/HANDOVER.md:17` 已更新为已部署。
7. **DeepSeek 补查**：`LLM_PROVIDER=deepseek` + `LLM_API_KEY` 已配好即自动共用启用（除非 env 里有 `DEEPSEEK_SEARCH_API_KEY=` 空行）；登录后 `/v1/me` 的 `deepseek_search_enabled` 应为 `true`。

---

## 8. 本次核查中已排除或无需处理

- 多视角/专业视角：4.9s 超时、自动分析开关、入口、缓存缺字段等（由相关负责同学修）。
- 画像分析：推荐观察与浏览分析全部条目。
- 邀请码、合规声明与反馈入口、发布链路（CI/GitHub Release/git tag/网页下载清单）。
- 用户已在线上实测确认「其他功能不会有什么问题」，但本计划仍保留代码可证的 relay 计费/超时/流下载问题（用户已确认存在就修）。

---

## 附：涉及文件清单

- 核心：`src/core/constants.js`、`src/core/fact-sources.js`
- 本地服务：`src/server/ai.js`、`src/server/search.js`、`src/server/verifier.js`、`src/server/main.js`、`src/server/app.js`
- 扩展：`extension/content/verify-panel.js`、`extension/content/capture.js`、`extension/background.js`、`extension/manifest.json`
- 桌面端：`desktop/src/main.mjs`、`desktop/src/config-store.mjs`、`desktop/src/asr/controller.mjs`、`desktop/src/asr/bundle-manager.mjs`、`desktop/src/extension-sync.mjs`、`desktop/src/renderer/app.js`、`desktop/src/renderer/index.html`、`desktop/src/preload.cjs`
- relay：`relay/src/server.js`、`relay/src/upstream.js`、`relay/src/config.js`、`relay/src/releases.js`、`relay/src/site-pages.js`、`relay/src/admin-page.js`、`relay/src/db.js`、`relay/src/main.js`、`relay/deploy/ai-watcher-relay.service`
- 构建：`desktop/scripts/build-native-audio.mjs`、`desktop/scripts/prepare-build.mjs`、`desktop/scripts/generate-icons.mjs`、`desktop/electron-builder.yml`、`desktop/native/macos/audio-tap.swift`、`desktop/native/windows/audio-tap.cpp`
- 文档：`docs/HANDOVER.md`、`docs/PLAN-RELAY-AND-DESKTOP-RELEASE.md`
