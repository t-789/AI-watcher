# 用户测试前最终修改与打磨计划

**状态**：已评审确认，待实施（2026-12-15）
**适用范围**：桌面端（`desktop/`）、Chrome 扩展（`extension/`）、本地服务与核心分析（`src/server/`、`src/core/`）及相关测试与文档。

本文整理并落档项目在面向真实用户测试前确认的最后一轮改动方案。所有改造均遵循 [AGENTS.md](../AGENTS.md)、[前端设计规范](FRONTEND_DESIGN_SYSTEM.md)、[桌面端 UI 设计推荐](DESKTOP-UI-DESIGN.md) 与 [接口契约](CONTRACT.md) 的既有边界。

---

## 1. 已确认决策摘要

| 编号 | 决策项 | 已确认结论 | 说明 / 规范影响 |
| --- | --- | --- | --- |
| P1 | UI 总体改造范围 | **定向打磨，不推翻重做** | 保留扩展端「精密瓷白」实底体系与深色主视窗锚点；收敛桌面端与扩展端配色/圆角 Token，修齐字号基线与主题变量。 |
| P2 | 主题外观（皮肤） | **深色 / 浅色 / 适应系统** 三档 | 仅变更配色 Token（全实底、WCAG AA ≥ 4.5:1 对比度），桌面端与扩展端联动。**更新 [DESKTOP-UI-DESIGN.md](DESKTOP-UI-DESIGN.md) 原 D3（首版仅浅色）决定**。 |
| P3 | 桌面端新增页面 | 新增 **「指标说明」** 与 **「关于」** 两页 | 扩展中的「指标解析」迁入桌面端「指标说明」页（同时承接重看新手引导）；新增「关于」页展示应用名称、版本、运行环境与合规边界。 |
| P4 | LLM 默认关闭思考模式 | **全部请求默认关闭**，显式请求再开 | `callChat()` 默认附带关思考参数并保留 400 自动回退；**用户已明确授权同步更新受影响的既有测试用例**（见 §6）。 |
| P5 | 视频打标复用非 LLM 系统 | **复用浏览分析 4 层静态分类器**，默认停用 LLM 后台打标 | 复用 `stream-analysis` 静态分类器 + `taxonomy.themeWeightsOf()` 同步完成打标，消除事实核验门控 `pending` 阻塞并节省 Token；保留 `ai.label` 供单测与 `LLM_LABEL_ENABLED=1` 回退。 |

---

## 2. 需求清单与详细设计

### 2.1 桌面端首次启动新手引导（含 API 配置详解）

- **现状差距**：[desktop/src/renderer/app.js](../desktop/src/renderer/app.js) 现有 3 步弹窗仅覆盖「欢迎 → 选择连接模式跳走 → 加载扩展」。第 2 步点去配置后会直接中断后续扩展加载指引，且缺少 API 配置字段讲解、App 各模块介绍及跳过后的重看入口。
- **改造方案**：升级为 **5 步可跳过、可「上一步 / 下一步」回退的完整导览**（仍由 `configStore.firstRunCompleted` 控制首次自动弹出，并在「指标说明 / 帮助」页提供「重新查看新手引导」入口）：
  1. **步骤 1 · 欢迎与核心边界**：说明 AI Watcher（桌面端管理 + B 站扩展展示）的分工与数据边界——浏览记录与个人目标仅保存在本机，不上传账号或页面隐私。
  2. **步骤 2 · API 与服务连接详解**：
     - 清晰对比三种模式：**远程账号服务**（邀请码注册登录、按每日积分计费、开箱即用）、**自定义 API Key**（直连自己的服务商）、**仅本地分析**（零费用、不联网）。
     - 逐字段讲解自定义 API Key 配置：
       - **模型接口地址 + 模型名称 + 模型 API Key**：负责事实核验抽断言/判立场、专业视角、观察叙述与推荐理由；
       - **博查 API Key（来源检索）**：负责事实核验与专业视角的公开来源检索；未填时核验仅能提示「待补证」；
       - 仅填其一或全不填时的具体降级表现（本地推荐排序、浏览分析统计与本地无 LLM 分类始终可用）。
     - 提供「稍后配置，继续看下一步」与「记住这里，引导结束后去配置」选项，不再中途强制打断引导流。
  3. **步骤 3 · 浏览器扩展安装指引**：保留并优化现有扩展路径展示、一键复制路径、一键复制 `chrome://extensions`、在访达/资源管理器中显示，以及分系统（macOS / Windows / Linux）快速定位隐藏目录的方法。
  4. **步骤 4 · App 功能导览**：简明列出主窗口各核心功能区（概览状态与托盘常驻、用量与博查日限额、可选本地语音增强、扩展设置中的目标/护航/连续浏览提醒、显示外观与指标说明）。
  5. **步骤 5 · 准备就绪**：提供「前往配置服务连接」「打开 B 站开始体验」「进入概览」三个清晰落点。
- **文案纪律**：界面不出现 `BYOK`、`relay`、`runtime-config` 等内部术语；不回显任何密钥明文。

---

### 2.2 连续浏览 B 站超时闪烁提醒

- **产品边界**：严格遵循 [AGENTS.md](../AGENTS.md)「不做体验/情绪结论，不评价用户自控力」。提醒只陈述客观计时事实（如「已连续浏览 B 站 45 分钟，已达到你设定的 45 分钟提醒」），不出现劝诫、说教或心理诊断措辞。
- **配置项与范围**：
  - 字段：`browse_reminder_minutes`（整数，范围 `0`–`240`，默认 `0` 表示关闭）。
  - 桌面端界面：在「扩展设置」中新增「连续浏览提醒」卡片，提供快捷选项（`关闭` / `20 分钟` / `30 分钟` / `45 分钟` / `60 分钟`）及自定义分钟输入框。
- **跨标签页连续计时口径（`extension/background.js`）**：
  - 在 Service Worker 中维护连续浏览计时状态并同步写入 `chrome.storage.session`（防止 MV3 休眠丢计时）：`{ activeStartAt, accumulatedMs, lastActiveAt, triggeredAt, acknowledgedUntil }`。
  - **计入条件**：当前聚焦窗口的活跃标签页 URL 属于 `*.bilibili.com`（或存在正在播放音频的 B 站标签页），且全局未处于暂停状态（`paused !== true`）。
  - **中断重置**：离开 B 站页面或窗口失焦/无活跃 B 站页连续超过 **5 分钟**（常量 `BROWSE_BREAK_RESET_MS = 5 * 60 * 1000`）时，自动归零本次连续浏览时长。
  - **触发与消警**：累计连续浏览时长 ≥ `browse_reminder_minutes * 60_000` 且未在当前周期内确认过时，向 B 站内容脚本下发提醒状态（`{ active: true, elapsedMinutes, limitMinutes }`）。用户点击悬浮球打开抽屉，或在悬停/抽屉中确认后，静默本轮闪烁（直到离开重置或再连续满下一轮设定时长再提醒）。
- **悬浮球视觉表现（`extension/content/overlay.js`）**：
  - 为 `.aw-ball` 增加 `data-long-browse="1"` 状态：外环采用柔和暖琥珀色呼吸/脉冲闪烁（区别于右上角核验角标与建议流光环）。
  - 严格遵守 `@media (prefers-reduced-motion: reduce)`：在减少动态效果模式下不闪烁，改为静态高对比提醒外环。
  - 悬停/聚焦展开的液态胶囊显示：「已连续浏览 B 站 XX 分钟（设定 YY 分钟）」。

---

### 2.3 悬浮球大小可调节

- **配置项与范围**：
  - 字段：`orb_size`（整数像素，安全范围 `40`–`80`，默认 `56`）。
  - 桌面端界面：滑块（`min=40, max=80, step=2`）+ 数值输入框（单位 `px`）+ 「恢复默认 (56px)」+ 实时等比预览球。
- **扩展端实现（`extension/content/overlay.js`）**：
  - 引入 CSS 变量 `--aw-orb-size: 56px`（由设置同步动态写入 `wrap.style.setProperty("--aw-orb-size", size + "px")`）。
  - 球壳高度 `.aw-orb-shell`、球体宽高 `.aw-ball` 均改用 `var(--aw-orb-size)`。
  - 球内文字与角标按比例缩放：
    - 计数 `.aw-ball-count`：`clamp(12px, calc(var(--aw-orb-size) * 0.30), 24px)`；`999+` 时按 `0.24` 缩放；
    - 主题小字 `.aw-ball-topic`：`clamp(9px, calc(var(--aw-orb-size) * 0.18), 13px)`；当 `orb_size < 46` 时通过 `data-orb-compact="1"` 自动隐藏第二行小字，避免小尺寸下文字溢出或裁切；
    - 核验角标 `::after`：`clamp(10px, calc(var(--aw-orb-size) * 0.25), 18px)`。
  - 修正 `makeDraggable` 中磁吸贴边与边界 `clamp`：去除硬编码的 `56` / `28`，统一按 `element.offsetWidth` / `element.offsetHeight` 动态计算，并在尺寸变更后重新执行一次位置 `apply()` 防止出界。

---

### 2.4 字体基线修正与比例调节（滑块 + 数值输入）

- **问题根因**：
  1. [FRONTEND_DESIGN_SYSTEM.md](FRONTEND_DESIGN_SYSTEM.md) §2 与桌面端约定标准档正文为 `15px`、辅助为 `13px`，但 [overlay.js](../extension/content/overlay.js) 实际基准写小了（`--aw-title-size: 16px`、`--aw-heading: 13.5px`、`--aw-text: 13.5px`、`--aw-small: 12.5px`、`--aw-xs: 11.5px`）。
  2. 扩展四个面板中存在大量硬编码 `11px` / `11.5px` / `12px`（如 `.aw-rec-why`、`.aw-group-meta`、`.aw-slot-num`、`.aw-metric-lbl`、`.aw-metric-sub`、`.vp-num`、`.vp-badge`、`.vp-time`、`.vp-stance-label`、`.vp-quote-source`、`.ps-command` 等），不随 `--aw-scale` 缩放。
- **改造方案**：
  1. **抬高扩展 100% 标准基准字阶**：
     - `--aw-title-size: calc(18px * var(--aw-scale))`
     - `--aw-heading: calc(16px * var(--aw-scale))`
     - `--aw-text: calc(15px * var(--aw-scale))`
     - `--aw-small: calc(14px * var(--aw-scale))`
     - `--aw-xs: calc(13px * var(--aw-scale))`
  2. **清除所有写死的不可缩放小字**：全面排查 [overlay.js](../extension/content/overlay.js)、[verify-panel.js](../extension/content/verify-panel.js)、[stream-analysis-panel.js](../extension/content/stream-analysis-panel.js)、[perspectives-panel.js](../extension/content/perspectives-panel.js)，将硬编码 `10px–12px` 替换为 `var(--aw-xs)` 或 `calc(... * var(--aw-scale))`。
  3. **滑动调节 + 比例输入（收窄范围）**：
     - 基准抬高后，缩放范围调整为 **`85%` – `130%`**（默认 `100%`），桌面端采用滑块（`min=85, max=130, step=5`）+ 数字输入框（允许 `85`–`130` 整数 + `%`）+ 「恢复 100%」。
     - 桌面端 `tokens.css` 同样改为 `--fs-scale` 乘数驱动（基准 `20 / 17 / 15 / 13 px`），快捷键 `Cmd/Ctrl +/-` 按 `5%` 步进调整。
  4. **向后兼容 `/api/display-settings`**：
     - 新增字段 `font_scale`（整数 `85`–`130`，默认 `100`）；
     - 完整保留 `text_size: "standard" | "large" | "largest"` 读写逻辑：仅传 `text_size` 时映射为 `100 / 115 / 130`；传 `font_scale` 时同步推导并回写最近档位 `text_size`（`< 108 → standard`，`108–122 → large`，`> 122 → largest`），保证既有兼容测试（[desktop-boundaries.test.js](../tests/compat/desktop-boundaries.test.js) 等）继续通过。
     - 护航模式联动（`guardian` 默认大字号）：若用户已手动调整过 `font_scale`，不再自动覆盖。

---

### 2.5 主题外观三档切换（浅色 / 深色 / 适应系统）

- **配置项**：`theme: "light" | "dark" | "system"`（默认 `"system"` 或 `"light"`，建议默认 `"light"` 保持既有体验一致，用户可一键切 `"dark"` 或 `"system"`）。
- **解析逻辑**：
  - **桌面端**：主进程同步设置 `nativeTheme.themeSource = theme`（`"light" | "dark" | "system"`）；渲染进程根据 `theme === "system"` 时 `window.matchMedia("(prefers-color-scheme: dark)").matches` 实时切换 `document.documentElement.dataset.resolvedTheme = "light" | "dark"`，并监听系统深浅色切换事件即时刷新。
  - **扩展端**：`overlay.js` 读取同步到的 `theme`，同样用 `window.matchMedia("(prefers-color-scheme: dark)")` 解析为 `wrap.dataset.theme = "light" | "dark"`，所有子面板（`verify-panel`、`stream-analysis-panel`、`perspectives-panel`）均从 `.aw-wrap` 继承全套 CSS 变量。
- **配色规范（双端统一、全实底、WCAG AA ≥ 4.5:1）**：
  - **浅色（`light`）**：沿用现有「精密瓷白 · 银阶与钴蓝信号」——底板 `#EEF1F6`、浮起卡片 `#FFFFFF`、内凹槽 `#F4F6FA`、正文 `#0B1120`、次级 `#475569`、主强调 `#2563EB`、浅强调底 `#EAF1FF`；扩展与桌面端统一圆角与描边层次。
  - **深色（`dark`）**：采用「深岩曜石 · 柔蓝信号」实底体系——底板 `#0F172A`、导航/顶栏 `#111C31`、浮起卡片 `#1E293B`、内凹槽 `#0B1220`、正文 `#F1F5F9`、次级 `#CBD5E1`、弱提示 `#94A3B8`、主强调 `#60A5FA`（主按钮底 `#2563EB` 白字保证对比度）、浅强调底 `rgba(59, 130, 246, 0.18)`、边框 `rgba(148, 163, 184, 0.20)`；核验状态色（正确绿 / 提醒琥珀 / 反驳红）同步适配深色底面并校核 ≥ 4.5:1 对比度。
  - 清理扩展四个面板与桌面端 `styles.css` 中残留的硬编码 `#ffffff`、`#f9fafc`、`#fcfdff`、`#0b1120`，确保切到深色模式无任何“白块刺眼”残留。

---

### 2.6 扩展端界面精简与「延伸浏览」增强

1. **删除「近期轨迹」**（[overlay.js](../extension/content/overlay.js)）：
   - 移除概览页底部的「近期轨迹」标题及「最近点开或播放」「B 站最近推荐」两个折叠区块及仅供其使用的样式与渲染函数。
   - 后端 `/api/profile` 的 `recent` 字段保留不删，确保契约与测试向后兼容。
2. **删除「延伸浏览」下方的「建议」区块**（[overlay.js](../extension/content/overlay.js)）：
   - 移除概览页中的 `renderSuggestions(body)` 渲染。
   - 保留后端 `ai.suggestions` 字段生成与校验，确保 [suggestions.test.js](../tests/server/suggestions.test.js) 与 [ai.test.js](../tests/server/ai.test.js) 不受影响。
   - 精简后，推荐观察「概览」呈现清晰的三段结构：**观察结论（深色主视窗）→ 方向建议（有数据时）→ 延伸浏览**。
3. **「延伸浏览」增强与字体调整**：
   - **字号与排版**：
     - 标题 `.aw-rec-title` 提升至 `var(--aw-heading)`，加粗、行高 `1.42`；
     - 来源/元信息 `.aw-rec-src` 提升至 `var(--aw-small)`，同时呈现 UP 主、来源场景（首页/相关推荐/搜索）、以及该视频已识别的主题标签与时长（若有）；
     - 推荐理由 `.aw-rec-why` 由 `11px` 窄胶囊改为清晰可读的独立说明条（`var(--aw-small)`、全宽换行不裁切、浅强调底 + 细左标/圆点）。
   - **内容与兜底增强**：
     - 后端 `/api/profile` 对 `recommendations[]` 兼容增补只读展示字段（如 `topics` 中文标签或 `topic_ids`、`duration_s`），**不改动 [src/core/recommend.js](../src/core/recommend.js) 的排序权重、顺序和 `buildSnapshot` 确定性快照**；
     - 优化本地兜底理由文案（替换口语化表达）：如「与当前目标方向一致」「近期此类主题推荐较少」「来自较少出现的来源」「近期首次刷到，尚未点开」；
     - 承接「建议」移除后的搜索入口：当候选为空或不足（`unique` / `empty_unrelated` / `empty_insufficient`）且用户已设目标时，在「延伸浏览」卡片底部附带一个明确标示为「去 B 站搜索：\<关键词\>」的跳转链接（沿用既有区分样式，标明不是已曝光视频）。
4. **移除扩展中的「指标解析」**：
   - 从 [overlay.js](../extension/content/overlay.js) 的「统计依据」底部删除 `renderMetricGuide` 折叠区块，仅留一行轻提示：「各项指标的含义、读法与使用限制可在桌面端『指标说明』查看」。

---

### 2.7 桌面端新增两页：「指标说明」与「关于」

桌面端左侧导航按任务分组调整为清晰结构（同时更新 `Cmd/Ctrl + 1–9` 快捷键映射）：

1. **新增「指标说明」（侧栏标识 `guide`）**：
   - 顶部提供快捷入口卡片：**「重新查看新手引导」**（点击重新打开 §2.1 的 5 步导览弹窗）。
   - 完整迁入原扩展的 **6 项推荐观察指标解析**（推荐曝光、重复曝光率、主题分散程度、单一来源占比、主题分布差异 D、播放时长中位数），每项保留「含义 / 怎么读 / 使用限制」。
   - 补充 **「事实核验结论说明」**（错误 / 倾向错误 / 来源矛盾 / 倾向正确 / 正确 / 待补证的简明含义与适用范围）与 **「浏览分析口径说明」**（可见比例与时长门槛、类别已知率含义），方便用户测试期间随时查阅。
2. **新增「关于」（侧栏标识 `about`）**：
   - **应用名片区**：应用图标、名称 `AI Watcher`、版本号 `v0.1.0`、一句话定位（「面向 B 站网页版的本地推荐观察与事实核验助手」）。
   - **系统与运行环境信息表**（由主进程 IPC 提供，只读、`tabular-nums`）：
     - 操作系统与架构（如 `macOS arm64` / `Windows x64` / `Linux x64`）
     - 应用版本、扩展同步版本
     - 运行时版本（`Electron`、`Node.js`、`Chromium`）
     - 本地服务状态与监听地址（`127.0.0.1:3789`）
     - 数据目录与扩展目录路径（附快捷打开按钮）
   - **一键「复制系统信息」按钮**：生成脱敏纯文本摘要（不含任何密钥、用户名、浏览记录），便于用户在测试反馈问题时直接粘贴。
   - **隐私边界与致谢说明**：简述本机存储原则、无音频落盘原则，以及所用的开源组件说明（如可选语音增强中的 `sherpa-onnx`、`SenseVoice-Small`、`Silero-VAD` 等）。

---

### 2.8 全部 LLM 请求默认关闭思考模式（显式请求再开启）

- **现状**：[src/server/ai.js](../src/server/ai.js) 的 11 处 `callChat()` 中，`label`、`structureGoal`、`narrative` 未传关思考参数；`perspectives` 传了 `perspective: true`（先发 `thinking: { type: "disabled" }` 再降级 `reasoning_effort: "none"`）；其余 7 处（5 项核验 + 测连 + 浏览分析）传了 `reasoningEffort: "none"`。[relay/src/server.js](../relay/src/server.js) 已原样透传请求体。
- **改造方案（`src/server/ai.js`）**：
  - 在 `callChat(system, user, requestOptions = {})` 中统一实现**默认关闭思考模式**：
    - 支持显式开启控制：
      - 若调用方显式传入 `requestOptions.thinking`（如 `{ type: "enabled" }` 或 `"enabled"`），则不关闭思考，按传入值发送 `thinking`；
      - 若调用方显式传入非 `"none"` 的 `requestOptions.reasoningEffort`（如 `"low"` / `"medium"` / `"high"`），则按显式请求发送 `reasoning_effort`；
    - **默认路径**（未显式开启思考时）：
      - 当 `requestOptions.perspective === true` 或显式 `thinking: "disabled"` 时，保持现有先发 `thinking: { type: "disabled" }` → 400 不支持自动降级为 `reasoning_effort: "none"` → 再 400 无参并按 `config.identity` 记忆；
      - 其他所有 `callChat()` 默认 `reasoningEffort = "none"`（即未传 `reasoningEffort` 时自动补 `"none"`，遇 400 不支持同样自动降级并记忆 `config.identity`）；
      - 若目标端点/模型本身对 `reasoning_effort` 不识别但支持 `thinking: { type: "disabled" }`（可考虑在 400 回退时记录 `unsupportedReasoningIdentities`），确保既有兼容链路全部稳定。
  - **受影响既有测试（用户已授权同步修改）**：
    - [tests/server/verify-fixes-2026-12-08.test.js](../tests/server/verify-fixes-2026-12-08.test.js#L109-L155)：将原断言 `label` / `narrative`「不应附带 `reasoning_effort`」更新为验证「全部调用默认附带 `reasoning_effort: "none"`，显式请求开启思考时按显式参数发送」。

---

### 2.9 事实核验与主画像复用非 LLM 打标系统，停用默认 LLM 打标

- **现状问题**：
  - 浏览分析模块已建成高可用 4 层无 LLM 静态分类器（[src/server/stream-analysis/config.js](../src/server/stream-analysis/config.js)：`tid/tname` → 1,712 词 `title-infer.js` → 17,844 特征 `text-model.js`），真机已知率 73%–85%，并已在 [src/core/taxonomy.js](../src/core/taxonomy.js) 冻结了 13 类到主画像 10 主题的唯一投影 `themeWeightsOf()`。
  - 但主服务（[src/server/main.js](../src/server/main.js) + [src/server/labeler.js](../src/server/labeler.js)）仍将每张首页/视频页曝光卡片排入 `ai.label()` 调 LLM 打标，造成：① 大量无效 Token 消耗；② 视频刚打开时 `annotation.status === "pending"` 卡住事实核验门控 [gateVerification](../src/core/verify.js#L27-L55)；③ 同一视频在浏览分析与主画像/事实核验中的分类不一致。
- **改造方案**：
  1. **新增本地无 LLM 打标适配器（`src/server/local-tagger.js`）**：
     - 复用 [src/server/stream-analysis/config.js](../src/server/stream-analysis/config.js) 装载好的 `classifier`、`inferencer`、`textModel`（或直接从 `streamAnalysis` 实例共享，避免重复加载 2MB 权重表）；
     - 对输入视频条目 `{ title, source_name, tid, tid_v2, tname, tags }` 执行 4 层分类得到 `cat_l1` 与 `cat_source`；
     - 通过 [src/core/taxonomy.js](../src/core/taxonomy.js) 的 `themeWeightsOf(cat_l1)` 转换为规范的 `topics: [{ t, w }]`（按权重降序）；
     - 产出标准 `annotation: { status: "local", model: "stream-classifier", at, taxonomy_version }`（非 `"pending"`，不冒充 `"ai"`）。
     - 说明：当 `cat_l1` 为 `null` 或 `"其他"` 时，`topics` 为 `[]`，`annotation.status` 仍落为 `"local"`（表示已完成本地分类判定，不再卡在 `pending`）。
  2. **接入 `labeler.js`、`app.js` 与 `main.js`**：
     - `createLabeler(options)` 支持可选参数 `localTagger` 与 `llmEnabled`（**默认值保持 `llmEnabled = true`、`localTagger = null`**，确保所有直接调用 `createLabeler({ store, ai })` 的既有单测 100% 保持原行为）；
     - 当配置了 `localTagger` 且 `llmEnabled === false` 时：
       - `enqueue(items)` / `labelNow(items)` 改为**同步调用 `localTagger.tag(item)` 并直接 `store.upsertItem`**，队列永不积压、不产生任何 LLM `label` 请求；
       - 已有 `annotation.status === "manual"` 的人工更正记录严格保留不覆盖；
       - 保留 `narrative()` 正常走 LLM（按既有缓存与降级规则）。
     - 在生产启动入口 [src/server/main.js](../src/server/main.js) 中：
       - 默认将 `streamAnalysis` 的静态分类管线包装为 `localTagger` 注入 `createLabeler`；
       - 通过 `const llmLabelEnabled = process.env.LLM_LABEL_ENABLED === "1"` 控制 LLM 打标开关（**默认关闭**）；
       - 启动时用 `localTagger` 同步补标旧库里残留的 `pending` 条目（零 LLM 消耗）。
  3. **事实核验门控联动检查（`src/server/verifier.js` & `src/core/verify.js`）**：
     - 在 `verifier.js` 读取 `item` 准备执行 `gateVerification(item, profile)` 前，若发现该条 `item.annotation?.status === "pending"` 且存在 `localTagger`（兼容旧数据或直达视频页的边界场景），即时同步打标一次再过门控；
     - 核对 [src/core/verify.js](../src/core/verify.js#L49-L52) 与 [src/core/constants.js](../src/core/constants.js#L166-L239)：三档护航模式下 `strictTypeTopics` 均为 `[]`，因此 `content_type` 为 `null` 时按 `topics` 正常放行（`light`: `news/science`；`standard`: `news/science/tech/study`；`guardian`: `news/science/tech/study/life`）；非目标主题（游戏/动画/影视/音乐/体育/其他）直接判 `not_applicable`。
     - 同步确认 `overlay.js`、`desktop/src/renderer/app.js` 对 `status.ai.labeled` / `pending` 的显示在 `annotation.status === "local"` 时统计准确（更新 `store.js` 的 `annotationCounts()`，将 `"local"` 计入已标注数 `labeled`，不误算为 `unlabeled`）。

---

## 3. 接口与配置契约变更

### 3.1 `GET / POST /api/display-settings`（兼容增补）

所有字段持久化于 `store` config 表，**`/api/reset` 不清空**。

| 字段 | 类型 | 合法范围 / 枚举 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `text_size` | string | `"standard" \| "large" \| "largest"` | `"standard"` | 既有兼容字段，与 `font_scale` 双向映射 |
| `font_scale` | integer | `85` – `130` | `100` | 字体缩放百分比（桌面端 + 扩展端共用） |
| `orb_size` | integer | `40` – `80` | `56` | 扩展悬浮球直径（CSS px） |
| `theme` | string | `"light" \| "dark" \| "system"` | `"light"` | 外观主题（桌面端 + 扩展端联动） |
| `browse_reminder_minutes` | integer | `0` – `240` | `0` | 连续浏览 B 站闪烁提醒阈值（`0` = 关闭） |

`POST /api/display-settings` 支持局部更新（例如仅传 `{ text_size: "large" }` 或 `{ orb_size: 64 }` 或多项组合），校验不合法返回 `400 BAD_REQUEST`，成功返回完整当前配置对象 `{ ok: true, text_size, font_scale, orb_size, theme, browse_reminder_minutes }`。

### 3.2 桌面端 IPC 增补（`desktop/src/preload.cjs` & `desktop/src/main.mjs`）

- 扩展设置同步 IPC：`setDisplaySettings(patch)`（合并取代或兼容保留原有 `setTextSize`），一次推送 `fontScale` / `orbSize` / `theme` / `browseReminderMinutes` 至本地服务并落盘 `configStore`。
- 新增系统信息只读字段进 `buildAppState()`：`systemInfo: { platform, arch, osRelease, electronVersion, nodeVersion, chromeVersion }`，供「关于」页展示与复制。
- 新增 `reopenOnboarding` 或渲染层状态切换，支持在「指标说明」页随时重看 5 步新手引导。

---

## 4. 涉及文件清单

| 模块 | 拟修改 / 新增文件 | 主要改动 |
| --- | --- | --- |
| 后端核心与服务 | `src/server/local-tagger.js`（新增） | 封装 `stream-analysis` 4 层无 LLM 分类器 + `taxonomy.themeWeightsOf` 投影 |
| 后端核心与服务 | [src/server/labeler.js](../src/server/labeler.js)、[src/server/main.js](../src/server/main.js)、[src/server/store.js](../src/server/store.js)、[src/server/verifier.js](../src/server/verifier.js) | 默认启用无 LLM 同步打标、停用 LLM 打标队列、`local` 标注计数统计、核验前兜底补标 |
| 后端核心与服务 | [src/server/ai.js](../src/server/ai.js) | 全部 `callChat()` 默认关闭思考模式，支持显式参数开启 |
| 后端核心与服务 | [src/server/app.js](../src/server/app.js) | `/api/display-settings` 兼容增补 4 项配置；`/api/profile` 延伸浏览项补充只读主题/时长元信息 |
| 浏览器扩展 | [extension/background.js](../extension/background.js) | `displaySettingsSet` 透传全量字段；跨 Tab 连续浏览时长统计与提醒状态管理 |
| 浏览器扩展 | [extension/content/overlay.js](../extension/content/overlay.js) | 抬高字阶基线 + `--aw-scale` 比例缩放；`--aw-orb-size` 球大小与贴边适配；`light/dark/system` 深浅皮肤；超时闪烁提醒态；删除「近期轨迹」「建议」「指标解析」；增强「延伸浏览」卡片与不足搜索入口 |
| 浏览器扩展 | [extension/content/verify-panel.js](../extension/content/verify-panel.js)、[stream-analysis-panel.js](../extension/content/stream-analysis-panel.js)、[perspectives-panel.js](../extension/content/perspectives-panel.js) | 清除写死小字与硬编码浅色值，全面继承字号比例与深浅主题 Token |
| 桌面端 App | [desktop/src/config-store.mjs](../desktop/src/config-store.mjs)、[server-host.mjs](../desktop/src/server-host.mjs)、[main.mjs](../desktop/src/main.mjs)、[preload.cjs](../desktop/src/preload.cjs) | 新配置项持久化、`nativeTheme.themeSource` 同步、IPC 与系统信息透出 |
| 桌面端 App | [desktop/src/renderer/index.html](../desktop/src/renderer/index.html)、[tokens.css](../desktop/src/renderer/tokens.css)、[styles.css](../desktop/src/renderer/styles.css)、[app.js](../desktop/src/renderer/app.js) | 浅色/深色/跟随系统 Token；字号滑块+输入；球大小滑块+预览；连续浏览提醒配置；升级 5 步新手引导；新增「指标说明」页与「关于」页 |
| 测试与文档 | [tests/server/verify-fixes-2026-12-08.test.js](../tests/server/verify-fixes-2026-12-08.test.js)（授权更新）+ 新增回归单测 | 更新关思考断言；新增无 LLM 打标与门控、默认/显式思考开关、display-settings 扩展字段单测 |
| 文档 | [docs/CONTRACT.md](CONTRACT.md)、[docs/FRONTEND_DESIGN_SYSTEM.md](FRONTEND_DESIGN_SYSTEM.md)、[docs/DESKTOP-UI-DESIGN.md](DESKTOP-UI-DESIGN.md) | 同步接口字段、字阶与深浅主题规范、D3 决策变更与桌面端新增页面 |

---

## 5. 分阶段实施顺序

1. **阶段 1 · 后端打标、思考模式与显示配置接口**
   - 实现 `local-tagger.js` 并接入 `labeler.js` / `main.js` / `store.js` / `verifier.js`；
   - 更新 `ai.js` 默认关思考逻辑与授权更新 `verify-fixes-2026-12-08.test.js`；
   - 扩展 `app.js` 的 `/api/display-settings` 与 `/api/profile` 延伸浏览元信息；
   - 补齐后端回归单测并运行服务端测试验证通过。
2. **阶段 2 · 扩展端视觉、交互与计时改造**
   - 改造 `extension/background.js`（完整显示配置转发 + 跨 Tab 连续浏览计时）；
   - 改造 `extension/content/overlay.js` 及三个子面板（字号基线与比例、球大小、浅/深/系统主题、超时闪烁、删近期轨迹/建议/指标解析、增强延伸浏览）；
   - 运行 `npm run prepare-extension`、`node --check` 与 `node tools/check-extension.mjs`。
3. **阶段 3 · 桌面端功能与页面落地**
   - 更新 `config-store.mjs` / `server-host.mjs` / `main.mjs` / `preload.cjs`；
   - 更新 `tokens.css` / `styles.css`（双端统一浅/深主题 Token + 比例字号）；
   - 更新 `index.html` / `app.js`（5 步新手引导、字体比例滑块+输入、球大小滑块+预览、深浅/跟随系统切换、连续浏览提醒设置、「指标说明」页、「关于」页）。
4. **阶段 4 · 文档同步与全链路验收**
   - 更新 `docs/CONTRACT.md`、`docs/FRONTEND_DESIGN_SYSTEM.md`、`docs/DESKTOP-UI-DESIGN.md`；
   - 执行全量测试与静态检查、以及隔离 Chrome + 桌面端真机走查。

---

## 6. 测试与验收清单

### 自动化检查与单测
- [ ] `npm test` 全量通过（含更新后的 `tests/server/verify-fixes-2026-12-08.test.js` 及新增回归单测）
- [ ] `node tools/check-extension.mjs` 与 `npm run check` 通过
- [ ] `npm run prepare-extension` 生成最新 `dist/extension/`，且所有改动的扩展与桌面端脚本通过 `node --check`
- [ ] 新增回归测试覆盖：
  - `tests/server/local-tagger.test.js`：4 层无 LLM 分类器 → 10 主题投影、`annotation.status === "local"`、事实核验门控立即可用、默认配置下 LLM `label` 调用次数为 `0`
  - `tests/server/thinking-default.test.js`：全部 LLM 请求默认关闭思考、显式传参开启思考、400 回退
  - `tests/server/display-settings-extended.test.js`：`font_scale` / `orb_size` / `theme` / `browse_reminder_minutes` 参数校验、持久化、`/api/reset` 不清空及与 `text_size` 双向兼容

### 人工 / 隔离环境走查（3790+ 端口 + 独立 `--data-dir` + 未登录 profile）
- [ ] **新手引导**：首次启动自动弹出 5 步导览，含 API 字段详解、可上/下一步、可跳过，且可在「指标说明」页重新打开
- [ ] **深色 / 浅色 / 适应系统**：桌面端与扩展抽屉同步切换，无白块/对比度不足/语义色失真
- [ ] **字体比例**：标准 `100%` 下扩展正文与延伸浏览清晰易读；拖动滑块与手动输入 `85%–130%` 实时联动桌面端与扩展全部面板，无写死小字
- [ ] **悬浮球大小**：调整 `40–80px` 后球体、数字、角标比例协调，小尺寸不拥挤，拖动贴边不越界
- [ ] **连续浏览超时闪烁**：设短测试时长后跨 B 站 Tab 持续浏览可触发闪烁提醒，悬停胶囊显示客观时长，打开抽屉静默本轮，暂停采集时不触发
- [ ] **扩展概览精简与延伸浏览增强**：近期轨迹、建议、指标解析均已移除；延伸浏览字号清晰、展示主题/来源与理由、候选不足时提供搜索入口
- [ ] **指标说明页与关于页**：6 项指标与核验档位说明完整易读；关于页版本、系统环境信息准确，一键复制不含任何敏感信息
- [ ] **无 LLM 打标与事实核验**：浏览 B 站首页与打开知识/资讯视频时，用量看板中「内容打标」LLM 消耗为 `0`，视频页事实核验门控立即可判不卡 `pending`
