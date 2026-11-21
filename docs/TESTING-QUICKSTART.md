# AI Watcher 人工测试指南

这份指南从克隆仓库开始，带你在 Chrome 中安装测试扩展、打开真实 B 站页面，并判断问题出在扩展、字幕采集、模型还是检索。建议先做一次无密钥检查，再接入 DeepSeek 和博查。已有测试环境可直接跳到[日常调试](#5-日常调试)。

## 1. 克隆项目

准备桌面版 Chrome、Git 和 Node.js。Node.js 最低要求 **22.5**，新安装可选择当前 LTS 版本。打开终端或 PowerShell，执行：

~~~bash
git --version
node --version
npm --version
git clone https://github.com/t-789/AI-watcher.git
cd AI-watcher
git rev-parse --short HEAD
~~~

如果 GitHub 提示无权访问，请使用已获仓库访问权限的账号。记下最后一行提交号，反馈时用它说明测的是哪版。项目无生产 npm 依赖，手动安装和测试可以直接运行源码。

**Windows 检查**。Git 若把 `extension/extract.js` 检出为内容只有一行路径的普通文件，扩展就无法执行它。在仓库根目录的 PowerShell 运行以下命令，只有文件内容正好是该路径时才复制源码：

~~~powershell
if ((Get-Content -Raw 'extension/extract.js').Trim() -eq '../src/adapters/bilibili/extract.js') {
    Copy-Item 'src/adapters/bilibili/extract.js' 'extension/extract.js' -Force
}
~~~

这里的复制是 Windows 本地安装处理。若源文件更新，重新复制后再生成或升级测试扩展，把这份平台兼容副本留在本地。

## 2. 生成并启动独立测试环境

在仓库根目录执行：

~~~bash
node tools/prepare-test.mjs
~~~

脚本会打印三项内容：一条以 `node` 开头的**服务启动命令**、一个以 `/extension` 或 `\extension` 结尾的**测试扩展路径**，以及 **状态地址**。保存这三项。默认端口是 **3790**，本次数据和扩展副本会放在新生成的 `ignore/temp/e2e-manual-…/` 下。日常使用的 **3789 + `data/`** 是另一套环境，以下步骤都使用测试副本。

如果 3790 已被占用，可以运行下面对应系统的命令，换成 3795。后续以脚本打印的端口和路径为准。

~~~bash
E2E_PORT=3795 node tools/prepare-test.mjs
~~~

~~~powershell
$env:E2E_PORT = '3795'
node tools/prepare-test.mjs
Remove-Item Env:E2E_PORT
~~~

### 只测安装、界面和采集

在专用于安装检查的终端里，清除该终端继承的密钥变量并将 `SEARCH_PROVIDER` 设为 `none`，然后复制执行脚本打印的启动命令。无密钥时模型显示降级，仍可测服务连接、页面采集、抽屉和观看区间。

~~~bash
unset DEEPSEEK_API_KEY BOCHA_API_KEY
export SEARCH_PROVIDER=none
~~~

~~~powershell
Remove-Item Env:DEEPSEEK_API_KEY, Env:BOCHA_API_KEY -ErrorAction SilentlyContinue
$env:SEARCH_PROVIDER = 'none'
~~~

### 同时测试真实事实核验

如果需要实际抽取断言并联网比对来源，先准备 DeepSeek 和博查各一个 API 密钥，在**即将启动服务的同一终端**设置环境变量。以下命令提示输入且隐藏输入内容。密钥留在终端环境中，避免进入项目文件、截图或提交记录。

macOS / Linux（zsh 或 bash）：

~~~bash
printf 'DeepSeek API key：'
IFS= read -rs DEEPSEEK_API_KEY
printf '\n博查 API key：'
IFS= read -rs BOCHA_API_KEY
printf '\n'
export DEEPSEEK_API_KEY BOCHA_API_KEY
export SEARCH_PROVIDER=bocha
~~~

Windows PowerShell：

~~~powershell
$env:DEEPSEEK_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'DeepSeek API key' -AsSecureString)).Password
$env:BOCHA_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '博查 API key' -AsSecureString)).Password
$env:SEARCH_PROVIDER = 'bocha'
~~~

然后执行 `prepare-test.mjs` 打印的启动命令。如果已经启动过测试服务，先在它的终端按 `Ctrl+C`，再用原命令重启。指定 `bocha` 便于排查首次测试的检索来源。若已有本地 SearXNG，可配置为另一种检索方式。真实模型和博查调用使用各自账号额度。 [README 的检索配置](../README.md#隔离验收与人工评测)

**启动成功的判断**。保留这个终端，浏览器打开脚本打印的状态地址（默认 `http://127.0.0.1:3790/api/status`）。确认 `ok: true`、端口正确。第一次空库显示 `data_mode: "empty"` 属正常。在线测试还要确认 `ai.mode` 与 `search.mode` 均为 `live`；这是配置状态，能否实际调用以第一轮核验为准。

## 3. 在 Chrome 中安装测试扩展

1. 点击 Chrome 右上角个人资料图标，创建一个专用测试个人资料。第一次测试可保持未登录。
2. 在这个窗口打开 `chrome://extensions`，开启右上角的「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择步骤 2 打印的 **测试扩展目录**。该目录内应能看到 `manifest.json`。
4. 确认扩展名称带有「测试 3790」或你选的端口，且处于启用状态。这个 Chrome 个人资料只启用一份 AI Watcher。
5. 打开 [B 站首页](https://www.bilibili.com/)；如果页面安装前已经打开，刷新一次。稍等片刻，右下角出现悬浮球后点开。回到状态页刷新，观察 `counts.items` 和 `counts.exposures` 是否随浏览增加。

## 4. 跑一轮真实页面检查

| 检查项 | 怎么做 | 通过时看到什么 |
| --- | --- | --- |
| 抽屉与画像 | 在首页点右下角悬浮球，在「我的目标」保存一句目标，例如「学习 Python 入门」。从首页点开一条视频并播放。 | 目标可回读，状态页出现新条目或行为。行为样本很少时，画像可能显示样本不足。 |
| 字幕与观看区间 | 选一个前一两分钟就讲到日期或统计数字的资讯、科普或教程视频。点播放器「字幕」，选 CC 或 AI 字幕，保持前台连续播放约一分钟。 | 核验面板底部「采集与核验进度」能看到收到的字幕和已观看进度。暂停或直接拖进度条不会把中间跳过的部分计入已观看区间。 |
| 手动核验与来源 | 配好模型和检索后，点悬浮球上方的「核验」入口，再点「现在核验」。看结果的原句、时间戳、「查看来源」和「依据与上下文」。 | 每轮最多三条说法。抽出的句子能回到字幕，来源引文与对象、年份、单位相符。证据不足时显示「待补证」；检索失败时会说明原因。 |
| 自动核验与娱乐对照 | 换一条有实际可核对说法的视频观察自动触发，再开一个游戏混剪或日常 vlog。娱乐样本只观看和查看入口。 | 默认首轮看满时长的 20% 才有资格自动核验，门槛最少 30 秒、最多 180 秒。娱乐类通常只显示「手动核验」。只有符合提醒条件的「有出入」结果才可能主动展开。 |

推荐检索词为「嫦娥六号 样本返回 新闻」和「2024年 出生人口 数据解读」。优先看播放器能打开字幕的片子。画面上的内嵌字和仅有语音的片段可以用于观察字幕覆盖情况，目前核验输入来自已显示的播放器字幕及允许的页面文字。

**可选测试多视角**。在启动测试服务的同一终端设置 `PERSPECTIVES_ENABLED=1`（Bash/Zsh 用 `export PERSPECTIVES_ENABLED=1`，PowerShell 用 `$env:PERSPECTIVES_ENABLED = '1'`），重启同一测试服务，刷新视频页。在前台播放有明确事件的资讯视频，打开悬浮球主抽屉中的「多视角 · 事件补充」。等待事件资料与专业评价出现，再试视角下拉框。模型与检索要先可用。

## 5. 日常调试

### 先按现象定位

| 现象 | 先查哪一处 |
| --- | --- |
| 服务启动失败或状态页打不开 | 看启动终端报错和 `node --version`。核对访问端口与启动命令一致。端口占用时可另建一套测试环境。 |
| 状态页正常，B 站没有悬浮球 | 核对 Chrome 个人资料、扩展是否启用、所选目录是否为测试副本、是否已刷新页面。在 `chrome://extensions` 的扩展卡片查看「错误」或 Service Worker 控制台。 |
| 有悬浮球，状态数一直不变 | 核对扩展名称里的端口，检查抽屉是否暂停采集。产品浮层事件看视频页 DevTools 控制台，连接本地服务的问题看扩展 Service Worker 和服务终端。 |
| 播放器上有字，采集进度仍为空 | 确认字幕是通过播放器按钮开启的。前台连续播放、等字幕换几句后再看进度。若仍为空，记录时间点和字幕类型，按字幕专项指南检查 DOM。 [字幕专项测试](TEST-SUBTITLE.md) |
| 能采字幕，迟迟不出核验结果 | 先看是否「手动核验」、是否仍在打标、是否达到观看门槛。手动核验时再看 `ai.mode`、检索配置、API 额度与错误码。额度耗尽可在状态页的 `search.budget` 查看。 |
| 结论或引文看起来不对 | 先核对字幕原句、上下文及引用对象，再记录该断言的时间戳、来源 URL、复现步骤和预期。若显示「旧结果 · 待重新核验」，可手动发起一轮并确认目标句实际进入本轮。 |

### 查看只读状态，记录问题

默认端口的示例命令如下。把视频地址换成你当前页面的地址，Windows PowerShell 可把 `curl` 换成 `curl.exe`。

~~~bash
curl http://127.0.0.1:3790/api/status
curl -G 'http://127.0.0.1:3790/api/verify' --data-urlencode 'peek=1' --data-urlencode 'url=https://www.bilibili.com/video/BV1MLfnY8Edk/'
~~~

`peek=1` 只看已有进度和结论，无需模型或检索请求。返回 404 时先让扩展采集该视频页，再用该页的实际地址重试。抓到的问题可以点核验面板「记录问题」，或点悬浮球 → 操作区 →「记录当前页面问题」。需要交接时导出测试报告，保存在自己的测试目录。JSONL 含浏览和字幕记录，分享前只选与问题有关的数据。

反馈可直接填一行：

| 提交号 / 浏览器与系统 | 测试端口 | 视频与时间戳 | 操作步骤 | 实际表现 | 预期表现 |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

### 代码更新后复测

1. 在仓库根目录运行 `node tools/update-test.mjs "ignore/temp/e2e-manual-你的目录"`，将示例路径换成当初的测试目录，保留原端口和数据。
2. 在 `chrome://extensions` 点该扩展的重新加载，刷新 B 站页面。改过服务代码时，在服务终端按 `Ctrl+C` 后用原命令重新启动。
3. 修改代码后可运行 `npm run check`，检查单测与扩展静态规则。真实 B 站的字幕、观看区间和面板交互仍按第 4 节复测。

测试结束后，在测试服务的终端按 `Ctrl+C`。下次可用之前的启动命令和同一份测试扩展继续，数据会从原测试目录读取。

更完整的样本选择、证据标注和统计口径见 [人工评测工作文档](MANUAL-EVALUATION.md)。
