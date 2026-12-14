# 本地语音识别（ASR）可选增强方案

状态：**已落地实现（2026-12-14）**，默认未安装、默认关闭，按需从服务器下载开源增强包并在本机内存中离线转写。

> [!IMPORTANT]
> 本功能已同步更新 [合规与风险说明 §4ter](COMPLIANCE.md#4ter-本地语音识别可选增强2026-12-14-新增默认关闭)、[接口契约](CONTRACT.md#本地语音增强可选) 与 [AGENTS.md](../AGENTS.md)。严守「仅本机内存流式处理、不落盘、不上传音频、服务器仅托管开源安装包」红线。

### 已确认决策与代码落地索引

1. **服务器角色**：`relay/` 仅通过 `RELAY_ASR_DIR`（`/v1/assets/asr/*`）托管开源增强包（`sherpa-onnx` + `SenseVoice-Small int8` + `Silero-VAD`），支持断点续传与 SHA-256 校验；构建脚本见 `tools/asr/build-bundle.mjs`。
2. **触发范围**：开启总开关后，自动为所有无 CC 字幕的 B 站前台正在播放视频进行转写；检测到 CC 字幕自动跳过。
3. **倍速与核验策略**：倍速 `> 1.5x` 或多个标签页发声时自动暂停并轻提示；ASR 来源结论与 CC 字幕沿用相同弹窗策略，并在「核验范围」中如实披露包含本地语音转写内容。
4. **双端原生采集与调度**：
   - macOS（14.2+ Core Audio Process Tap）：`desktop/native/macos/audio-tap.swift`
   - Windows（10 20348+ / 11 WASAPI Process Loopback）：`desktop/native/windows/audio-tap.cpp`
   - 编译与打包：`desktop/scripts/build-native-audio.mjs`、`desktop/scripts/prepare-build.mjs`、`desktop/electron-builder.yml`、`.github/workflows/desktop-release.yml`
   - 桌面端门控、下载器、推理进程与界面：`desktop/src/asr/{gate,bundle-manager,worker,controller}.mjs`、`desktop/src/renderer/app.js`
   - 本地服务与扩展联动：`src/server/{store,app,main,verifier}.js`、`extension/{background.js,content/capture.js,content/verify-panel.js}`

---

## 1. 背景与要解决的问题

目前 AI Watcher 在 B 站视频页获取视频口播文本的唯一来源是**页面已渲染的 CC 字幕 DOM**。实际使用中存在明显瓶颈：

- B 站大量知识、时事评论、数码评测视频采用 UP 主压制进画面的**硬字幕**，并未上传 CC 字幕；
- 缺少 CC 字幕时，事实核验与专业视角只能退化为 `metadata_only`（仅看标题、简介和热评），覆盖率大幅下降。

与此同时，我们希望守住现有产品的轻量化体验：
- 不把几百 MB 的模型强塞进默认安装包；
- 不在用户不知情或电脑吃紧时强制消耗 CPU / 电量；
- 不调 B 站内部接口、不下载视频文件、不上传用户音频到任何远程服务器。

---

## 2. 产品形态：桌面端可选增强包 + 随时开关回退

将本地语音转写设计为**默认关闭、按需下载的独立可选增强组件**，全部托管在桌面端 App（`desktop/`）中：

1. **默认零负担**：主安装包不包含语音模型与推理二进制，未开启时与当前版本完全一致（零内存、零 CPU、零磁盘占用）。
2. **按需下载增强包**：用户在桌面端 App 的「增强功能 / 语音转写」卡片中自主点击下载（包含轻量本地推理引擎 + 中文小模型 + VAD，总计约 150–250 MB），下载完成并校验 SHA-256 后可用。
3. **总开关即时启停与一键卸载**：
   - 用户可随时拨动「本地语音转写」总开关；关闭后立即终止本地转写进程，完整回退为纯 CC 字幕模式；
   - 提供「卸载模型包」按钮，一键删除模型文件释放磁盘空间。
4. **无需反复重新加载扩展**：扩展侧只负责向本地服务上报页面播放状态（不需要改采集权限或切换扩展版本）；本地服务对外暴露 `asr: { installed, enabled, running }` 状态即可让扩展抽屉感知当前是否启用了本地语音增强。

---

## 3. 音频采集路线对比：为什么推荐「桌面 App 进程级音频回环」

实现本地 ASR 最大的技术分水岭**不在模型推理，而在如何稳定、低打扰地拿到正在播放的音频**。三种可行路径对比如下：

| 方案 | 实现原理 | 能否全自动跨标签页 | 主要约束与风险 | 结论 |
| --- | --- | --- | --- | --- |
| **方案 1：Chrome 扩展 `chrome.tabCapture`** | 在扩展 Offscreen Document 中捕获当前标签页音频流，切段发给本地服务 | **不能** | Chrome MV3 将其视为与录屏同级的敏感权限，强制要求用户每次**点击浏览器右上角扩展图标**（`activeTab` 手势）授权，且授权**仅绑定当前单个标签页**。B 站首页点卡片默认开新标签页，意味着新开视频页必须重新点击授权，无法全自动。 | 备选（仅适合无桌面 App 的纯扩展形态） |
| **方案 2：页面内 `<video>` 抽音轨** | 通过 Web Audio `MediaElementAudioSourceNode` / `captureStream()` 钩住播放器节点 | 理论上可，但极不稳 | B 站播放器采用 MSE，换 P / 切画质会重建节点；跨域或权限异常时会导致输出静音，甚至可能截断用户原本的视频声音。 | **不推荐** |
| **方案 3：桌面 App 系统级「进程音频回环」** | 由桌面 App 通过 OS 原生音频 API **只捕获 Chrome 进程的输出音频**，扩展仅上报播放进度与视频状态 | **可以（一次授权后全自动）** | ① Windows（Win 10 2004+ / Win 11）原生支持 **WASAPI Process Loopback**，无需虚拟声卡、无需弹窗；<br>② macOS（14.2+ 原生 **Core Audio Process Tap**，12.3–14.1 可用 ScreenCaptureKit 兜底），仅首次开启时需在系统设置授权一次「系统音频录制」，此后永久全自动跨标签页工作；<br>③ 需维护 Windows / macOS 双端原生采集辅助模块。 | **推荐方案** |

---

## 4. 推荐架构与数据流（与现有核验链路零侵入衔接）

```mermaid
flowchart LR
  subgraph Browser["Chrome（B 站视频页）"]
    Ext["扩展（只做状态信使）\n上报：bvid / currentTime /\nplaybackRate / paused /\nhas_cc_subtitle / audible_tabs"]
  end

  subgraph Desktop["桌面端 App（可选增强组件）"]
    Ctrl["转写调度器\n（受总开关与门控条件控制）"]
    Cap["OS 进程音频回环\nWin: WASAPI Process Loopback\nmacOS: Core Audio Process Tap"]
    VAD["Silero-VAD (~2 MB)\n切分有效人声、过滤静音/纯 BGM"]
    ASR["本地小 ASR 模型\nSenseVoice-Small / Paraformer int8\n(~150–250 MB, 纯 CPU 实时)"]
    Cap -- "16kHz PCM 内存流\n（不落盘、不外发）" --> VAD --> ASR
  end

  subgraph Server["本地 Node.js 服务 (127.0.0.1:3789)"]
    Ingest["现有 /api/ingest\n写入 segments 表（标 source='asr'）"]
    Verify["现有事实核验 / 专业视角\n（transcript-window 无缝复用）"]
    Ingest --> Verify
  end

  Ext -- "页面播放状态" --> Server
  Server -- "触发条件满足" --> Ctrl
  Ctrl --> Cap
  ASR -- "转写文本 + 媒体秒 t" --> Ingest
```

### 4.1 关键设计细节

1. **自动启录门控条件（省电、防误录）**：
   仅当以下条件**同时满足**时才启动进程音频捕获与推理，任一条件不满足立即暂停：
   - 用户已下载增强包且开启了总开关；
   - 当前浏览器前台标签页为 B 站视频页，且播放器处于播放中（非暂停、非静音）；
   - 当前视频**未检测到 CC 字幕**（已有 CC 字幕优先用官方字幕，不浪费算力）；
   - Chrome 当前**只有一个出声标签页**（由扩展通过 `chrome.tabs.query({ audible: true })` 检测；若用户同时开着音乐页等其他出声标签页，自动暂停转写并在抽屉内轻提示，避免串音）；
   - （可选策略，待讨论）仅当视频已命中事实核验门控或用户打开了核验抽屉时才启动转写，进一步降低日常刷娱乐视频的功耗。

2. **本地模型选型参考（面向普通笔记本纯 CPU 运行）**：
   - **首选：`sherpa-onnx` + SenseVoice-Small / Paraformer（int8 量化）**
     - 专为中文及中英混读优化，体积约 150–250 MB，自带标点恢复；
     - 在现代 Apple Silicon Mac 与主流 x86 笔记本纯 CPU 上，实时率（RTF）通常在 `0.05 ~ 0.15`（10 秒语音只需约 0.5–1.5 秒即可转写完成），完全跟得上实时播放。
   - **备选：`whisper.cpp`（small / base GGUF 量化）**
     - 生态成熟，但同体积下中文识别速度与标点表现一般弱于 SenseVoice / Paraformer。
   - **标配前置：Silero-VAD（~2 MB）**
     - 滤除片头音乐、BGM 与长时间停顿，防止 ASR 在纯背景音乐下产生乱码/幻觉，同时按语义停顿自然断句。

3. **与现有数据的无缝衔接**：
   - 转写片段在进入 VAD 时记录对应的播放器 `currentTime` 媒体秒，作为 `t` / `t_end`；
   - 沿用现有 `/api/ingest` 写入 `segments` 表，兼容增补来源标记（如 `source: "cc" | "asr"`）；
   - 下游的 `transcript-window`、覆盖率计算、事实核验和专业视角**几乎零改动即可直接工作**，且天然保持「只核对用户实际看过/听过的部分」的产品口径。

---

## 5. 合规边界与隐私护栏（若立项必须写入规范）

若组内决定推进该方案，建议确立以下硬性护栏，并同步更新 [COMPLIANCE.md](COMPLIANCE.md) 与 [AGENTS.md](../AGENTS.md)：

| 承诺（做） | 红线（绝不做） |
| --- | --- |
| 音频流**仅在用户本机内存中实时流式处理**，转写完成即丢弃缓冲 | **绝不落盘保存原始音频文件**，不导出音频，不缓存音频 |
| 语音识别**完全在本机离线运行** | **绝不将任何音频数据上传到中转站或第三方云端 API** |
| 仅在用户主动开启增强开关、且正在本地观看无字幕视频时被动转写 | 不下载 B 站音视频文件、不调 B 站内部流媒体接口、不预读未播放片段 |
| 在核验抽屉的「核验范围」折叠说明中如实披露包含「本地语音转写内容」 | 不把机器转写文本伪装成 UP 主官方字幕 |

---

## 6. 组内讨论议题清单

建议组会围绕以下 6 个问题逐项讨论并决定是否立项：

1. **合规与项目定位**：是否同意在「仅本地内存流式转写、不落盘、不外发、用户显式开启」的前提下，调整现有「不读音视频流」的边界并更新 [COMPLIANCE.md](COMPLIANCE.md)？
2. **触发范围（省电 vs 体验）**：开启总开关后，是「所有无 CC 字幕的 B 站视频都自动转写」，还是「仅命中核验门控（如资讯/科普/科技/学习）或用户手动点击核验时才自动转写」？
3. **倍速播放处理**：用户在 B 站常用 1.5x / 2x 倍速播放，音频变快变调会降低识别质量。是否先在 MVP 阶段设定「倍速 > 1.5x 时自动暂停语音转写并轻提示」，还是引入变速还原（time-stretch）？
4. **识别误差对事实核验的影响**（二期准确率议题）：ASR 容易出现同音字或数字听错（如专有名词、小数点），可能导致事实核验误报。若落地，是否要求核验层对 `source: "asr"` 的断言提高证据门槛（或仅允许在用户手动核验/弱提醒下展示，不触发强自动弹窗）？
5. **跨平台工程投入与优先级**：
   - Windows（WASAPI Process Loopback）与 macOS（Core Audio Process Tap）各自需要一个轻量原生采集辅助程序，且需处理 macOS 权限引导与代码签名；
   - 建议排期：**不与当前「事实核验前端简化」和「桌面端首版上线」耦合**，作为独立二期特性，先在单平台（例如 macOS 或 Windows 之一）做最小技术验证（PoC），实测 CPU 占用、延迟与真实 B 站视频识别效果后再决定是否全量打包。
6. **模型下载与镜像分发**：增强包约 150–250 MB，需确认由哪里托管（如 GitHub Release / 国内对象存储镜像）及断点续传与哈希校验方案。
