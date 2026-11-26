# AI Watcher · 功能 demo

面向个性化推荐的信息环境监测与辅助判断助手：帮你看清刷到了什么、判断内容站不站得住，只给建议，不替你做决定（产品立场见 `docs/DECISIONS.md`）。

> 刷 B 站的时候，右下角有个悬浮球。它把你**屏幕上本来就看得见**的东西（标题、UP 主、时长、播放量、简介、热评）记下来，交给本地服务做统计 + DeepSeek 打标，点开悬浮球就能看到：**平台在喂你什么、你主动点了什么、和你想看的差多远**。
>
> 它只读页面上**已经显示出来的文字**（含用户自己打开的字幕里此刻显示的那一句），不取字幕文件、不读音视频流、不拦截网络、不调平台内部接口、不做任何账号操作（不点赞、不关注、不自动播放）。平台协议与风险见 `docs/COMPLIANCE.md`。

它能做四件事：**看**你刷到的内容与主题分布、**比**平台给的（曝光 P）与你点的（行为 U）与你写的（目标 G）、**查**分布是否异常（集中/重复/单一来源/与目标差距），以及**推荐**你没点开但可能值得看的（确定性排序，见下）。

这是课程项目的**技术路线验证 demo**：把"采集 → 归一化 → 确定性统计 → AI 标注 → 界面"这条链路真正跑通。完整产品规划见 `ignore/initial_plan.md`（不进版本控制），架构与移动端迁移见 `docs/ARCHITECTURE.md`、`docs/MOBILE-PATH.md`，交接（进度、运维纪律、下一步）见 `docs/HANDOVER.md`。

---

## 3 分钟跑起来

前置：Node ≥ 22.5（用到 `node:sqlite`）、Chrome、一个 DeepSeek API key。

```bash
# 1. 服务端（默认 3789 端口，数据落在 ./data/）
npm start

# 2. 装扩展（二选一）
#    手动（持久生效）：先生成可加载的目录
npm run prepare-extension
#    Chrome → chrome://extensions → 开发者模式 → 加载已解压的扩展程序 → 选 dist/extension/
#    一键（每次自动装载，适合演示/自动化）：
npm run chrome

# 3. 打开 https://www.bilibili.com ，正常刷
```

服务端不读环境变量：模型与检索的 Key 在悬浮球的「用户设置 → 服务连接」里配对后录入，见下节「服务连接」。Windows 下可先用 `npm.cmd start` 启动服务，并运行 `npm.cmd run prepare-extension` 生成扩展；加载扩展后到同一处「服务连接」录入密钥。若 Chrome 中加载的是源码目录 `extension/`，请改为加载 `dist/extension/`，并停用同一 Chrome 个人资料中的旧扩展，避免重复采集。以后代码更新时重新生成，在 Chrome 重载扩展后刷新 B 站页面。

刷几十秒后，球上会显示采集条数与当前最集中的主题。悬停可查看采集状态、数据来源、样本数和窗口。点球打开抽屉，拖球可移动入口，拖抽屉标题可横移，拖抽屉左边缘可调整宽度。位置和宽度会保留。「用户设置 → 显示设置」可调整文字大小。

在「用户设置 → 我的目标」点「设置目标」，用一句话写下想看的内容（例如「这个月想搞懂大模型在自己电脑上怎么跑」），再选意图并保存。样本充足时，可在推荐观察的展开细节中查看行为与曝光、目标与曝光的对照。

> Chrome 156 起 `--load-extension` 已被忽略，所以脚本走 CDP 装载；手动加载走 `chrome://extensions` 不受影响。CDP 装载的扩展**不跨浏览器重启**，需要长期用就用手动路径装一次。

## 服务连接：配对与录入 Key

产品运行时**不从环境变量取 Key，也不读 `.env`**。模型与检索的地址、模型名和 Key 都保存在本机凭据库，由扩展的设置页录入：

1. 点悬浮球 →「用户设置 → 服务连接」。首次打开时服务端终端会打印一次性配对码（形如 `ABCD-EFGH`，10 分钟内有效）。
2. 在设置页输入配对码。配对成功后设置页才能保存配置。
3. 模型区（`内容分析 · DeepSeek`）填 **API 基址 / 模型名称 / API Key**；检索区（`来源检索 · 博查`）只需 **API Key**。
4. 保存后下一次请求立即生效，不必重启服务。

- 换服务地址必须同时录入新地址的 Key：只改地址不给 Key 会被拒绝，避免把旧 Key 发到新地址。
- 凭据库是每个数据目录下独立的 `<数据目录>/credentials.sqlite`（真实使用即 `data/credentials.sqlite`），与浏览数据、导出、回放库分开。
- Key 用 AES-256-GCM 加密，数据密钥交给系统钥匙串保管：Windows 用 DPAPI（当前用户），macOS 用系统钥匙串（`security`），Linux 用 `secret-tool`。
- 三者都不可用时，保存返回可恢复错误（设置页按它提示重试或重新配对），**不会退化成把明文写盘**，此时无法在界面上保存 Key。
- 旧版 Windows 注册表里的 Key 只在首次启动时迁移一次，之后不再走那条通道。
- 配对会话会过期，失效后需要重新配对；配对码与 Key 不写日志、不进导出文件、不进扩展存储。
- 环境变量只保留给开发与测评脚本（`tools/`）：这些脚本自己显式读 `DEEPSEEK_API_KEY` / `BOCHA_API_KEY` 再传参，产品服务不使用它们。
- 已验证：配对 → 保存 → 下一次调用生效的完整链路（用本机回环地址当兼容端点，断言请求落在填入的地址上、带的是那次保存的 Key、库里搜不到明文）；隔离 Chrome 里的真实页面验收覆盖了扩展装载、抽屉入口、配对码配对、基址与模型名预填、Tab 顺序、Escape 收起，以及「扩展存储 / 页面 DOM / 服务端日志都不含 Key」（脚本 `tools/e2e/service-settings-check.mjs`，一条命令复跑）。
- 数据密钥丢失时（删了钥匙串条目、换机器、把 `credentials.sqlite` 搬到别的目录），设置页显示「已配置，但本机密钥不可用」，重新录入 Key 即可恢复；这段时间模型调用如实降级，不会假装正常。
- **一处环境限制**：在写不了系统钥匙串的机器上（例如被沙箱拒绝的 macOS），保存会如实返回 `credentials_unavailable`，所以「保存成功 → 显示已配置」这一刻要在 Windows（DPAPI）或允许写钥匙串的终端里人工确认一次。

## 断网 / 没有 key 也能演示

```bash
npm run demo     # 把 fixtures/replay-14d.jsonl（14 天合成日志，680 条曝光）灌进 ./data-demo 并起服务
```

打开 B 站，点悬浮球，抽屉里就是一份**完整**的画像（315 次曝光 / 56 条内容 / 熵 0.386 / 重复率 82% / 单一来源 73% / 5 条提醒）。界面会明确标 `data_mode = synthetic`，不会拿合成数据冒充真实观察。

> 演示库（`data-demo/`）和真实库（`data/`）分开。`npm run demo` 使用 `--clock dataset`，把统计时间冻结在启动时的数据末尾，固定数据不会随日历过期；该模式只供演示，真实采集使用默认的 `--clock real`。演示仍使用默认 3789 端口，须先停下自己启动的真实服务；自动自验请使用下文独立测试环境。

## 悬浮球里有什么

| 页面 | 内容 |
| --- | --- |
| 推荐观察 | 「概览」展示观察结论、近期视频和建议。「浏览分析」回顾已记录的浏览内容与停留情况。「统计依据」展示样本、主题分布、推荐指标、P / U / G 对照、观看时长和适用范围。可以从结论跳到对应分组，也可以用目录和页脚上箭头导航。 |
| 内容核验 | 打开视频后查看具体说法、对照来源、核验进度和反馈。可手动核验，也会在满足观看门槛时自动核验。符合提示条件的「有出入」结果会打开同一抽屉并切到核验页，同一视频一次，每天最多三次。其余已核验结果在球上显示角标。 |
| 用户设置 | 「我的目标」保存后收起表单，可用「修改目标」重新编辑。「服务连接」先配对，再录入模型的基址/模型名/Key 与博查 Key，并显示当前配置状态。「问题反馈」记录当前页面问题。「数据管理」提供暂停、刷新、导出和清空。 |

抽屉底部始终显示 `data_mode` 和推荐曝光样本数。近期推荐取自已记录的首页和视频相关推荐卡片，近期播放或点开取自扩展记录的行为。

## 平时刷视频也能测试

人工测试环境可以长期复用：正常浏览会自动留下观看、字幕接收与核验轮次记录。遇到问题点核验面板“记录问题”，或「用户设置 → 问题反馈」里的“记录当前页面问题”；说明选填，服务离线先暂存。排查时导出测试报告和 JSONL，无需逐条抄写视频信息。后续新字幕会触发新轮次，已有结果保留。核验面板轮询保持阅读位置；结论在前，来源和进度按需展开。来源打不开时可按标题查找、检查链接或一键记录该链接。

更新复制出的测试扩展：`node tools/update-test.mjs ignore/temp/e2e-manual-你的目录`，然后重载扩展并刷新页面；服务代码更新后用原命令重启自己的测试服务。完整简化流程见 [人工评测工作文档](docs/MANUAL-EVALUATION.md)，正式准确率评测表保留为可选。

2026-11-18 修复：字幕 DOM 更新时即时补采，减少短句漏采；来源对象带数量修饰时不再仅因「若干万条信息」与「信息」写法不同而降为无关。旧核验结论需要重新核验，历史漏掉的字幕需重看采集。已通过合成回归，真实页面覆盖率和模型判断质量仍待人工复测。

同日追加修复：案件名叠字漏字可按金额与案情做有限对应并披露依据；旧规则结论会在下一轮优先重核，面板标明旧结果。字幕区分原始与相邻去重字数，保留原始库，减少重看采样重复占用核验输入。

## 数据与隐私

- 全部本地：`data/aiwatcher.db`（SQLite/WAL）+ `data/ai-cache.jsonl`（AI 打标缓存）。没有云端账号，没有遥测。
- 发给 DeepSeek 的只有：标题、简介前 300 字、UP 主名、前 3 条评论、时长；做断言抽取（`GET /api/verify`）时另加用户屏幕上显示过的字幕句（≤4000 字）；做核验（`POST /api/verify`）时还会把**检索到的公开网页的标题与摘要**连同断言发给模型。**不发页面其它内容**，不发 URL 之外的标识。
- 密钥只存在本机凭据库 `data/credentials.sqlite`（每个数据目录一份，与浏览数据分库）：AES-256-GCM 加密，数据密钥由系统钥匙串保管（Windows DPAPI / macOS 钥匙串 / Linux secret-tool）。系统钥匙串不可用时明确报错，不退化成明文落盘。接口只返回配置状态，保存不会主动调用供应商验证密钥。
- 想清空：抽屉里的"清空"，或 `curl -X POST 127.0.0.1:3789/api/reset -d '{"confirm":true}' -H 'Content-Type: application/json'`；想搬走：`curl 127.0.0.1:3789/api/export > my-log.jsonl`。

## 命令行

| 命令 | 作用 |
| --- | --- |
| `npm start` | 起本地服务（3789）+ 真实库 `data/` |
| `npm run demo` | 灌合成回放数据到 `data-demo/` 并起服务（断网/无 key 可演示） |
| `npm run replay` | 只跑回放：打印窗口、主题分布、熵、重复率、来源集中度、触发的提醒清单 |
| `npm run chrome` | 生成扩展副本，用全新未登录的 Chrome 个人资料启动并装载；可通过 `CHROME_PATH` 指定可执行文件 |
| `npm test` | 全部单测（2026-11-16：382/382） |
| `npm run check` | 单测 + 扩展静态检查（manifest / 单一事实来源 / fetch 只在 background） |
| `npm run accept` | 真机端到端验收：装扩展 → 真 B 站 → 悬浮球/抽屉/画像 → 停机降级（需 puppeteer-core：`mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core`，或 `npm i -D puppeteer-core`） |
| `node tools/e2e/behavior-session.mjs` | 行为门槛补证：连续点开 10 个视频，验证 `behavior.available` 与 `D(U,P)` 真的能算出来 |
| `node tools/e2e/refresh-check.mjs` | 刷新策略验收：打字后等 25 秒输入不丢、数据没变不重绘、重绘保住展开态与滚动、手动刷新保草稿 |

服务端参数：`--port`、`--data-dir`、`--clock real|dataset`、`--replay`、`--seed`（配 `--replay`，灌进服务同款库）、`--append`、`--fixtures`。

推送提交、打开或更新 PR 时，GitHub Actions 会在 Ubuntu 上用 Node.js 22 检查 JavaScript 语法，并运行 `npm run check`。扩展准备命令只复制源码，无需编译或安装依赖。检查结果可在仓库的 Actions 页面和 PR 的 Checks 页签中查看。[工作流配置](.github/workflows/ci.yml)

### 隔离验收与人工评测

`acceptance`、`behavior-session`、`refresh-check` 和 `tests/ext/behavior-e2e.mjs` 默认使用 3790；核验静态页验收默认 3791。它们每次在 `ignore/temp/e2e-…/` 下生成全新的数据库目录、未登录 profile 和扩展副本，副本的后台地址及 manifest 权限同步改到测试端口。设置 `E2E_PORT=3795` 可换端口，`E2E_CDP_PORT` 可换调试端口；端口被占用会直接退出，不接管已有服务。原扩展仍连接真实环境 3789。

受限环境（没有特权沙箱的容器/CI）里 Chrome 自带沙箱起不来，会报 `Requesting main frame too early!`；这时加 `E2E_NO_SANDBOX=1` 重跑即可（默认不加，仍然只用一次性未登录 profile）。`node tools/e2e/verify-check.mjs` 另支持 `PANEL_PATH=/路径/panel.js` 指定兼容统一抽屉的核验脚本做对照。

人工测试先运行 `node tools/prepare-test.mjs`，按输出启动隔离服务并手动加载测试扩展。选样、判分、记录表和汇总口径见 [人工评测工作文档](docs/MANUAL-EVALUATION.md)。`node tools/e2e/isolation-check.mjs` 是仅访问本机的扩展连接验收，不调用 AI/检索。

资讯、教程和评测类视频达到前台实际播放门槛（时长的 20%，范围 30–180 秒）后会自动核验。观点、娱乐和 vlog 等视频可在「内容核验」里点「现在核验」主动查一次。这类手动核验结果通过页面查看。[事实核验规范](docs/VERIFY-SPEC.md)

改了打标规则后，已有内容可以用 `node tools/relabel.mjs --data-dir <数据目录>` 查看有多少条是旧版本标注，加 `--yes` 才会真正重标（会调用模型；默认一次最多 50 条）。

核验策略的环境变量：`VERIFY_SEARCH_STRATEGY=legacy|agent`（默认 `legacy`，现行流程；设成 `agent` 才启用"先规划、按证据缺口有界补查一次"的新链路，口径见 `docs/VERIFY-SPEC.md` §16。两种策略的结论互不复用，切回只影响新轮次，不删历史结论）。

检索（核验与启用后的多视角共用，可选）的环境变量：`SEARCH_PROVIDER=auto|bocha|none`（默认 `auto`，`auto` 与 `bocha` 均只使用博查 API）。历史配置值 `searxng` 会兼容映射为博查，不会启动本地 SearXNG。博查 Key 在「服务连接」里录入，产品服务不读 `BOCHA_API_KEY`；该变量只给 `tools/` 下的开发与测评脚本使用。配置与接口说明见 [`docs/Bocha.md`](docs/Bocha.md)。

## 目录

```
extension/          MV3 扩展：capture.js（采集）· overlay.js（悬浮球+抽屉）· background.js（唯一 fetch 出口）
                    extract.js 是符号链接，指向 src/adapters/bilibili/extract.js（DOM 规则只有一份）
src/core/           分析核心：ring.js 手写环形队列 · heap.js 手写小根堆 · metrics.js 熵/重复率/距离 · analyze.js 六条规则
src/adapters/       bilibili/（DOM 抽取纯函数）· replay/（固定种子合成日志生成器）
src/server/         app.js HTTP · store.js node:sqlite · ai.js DeepSeek+校验+缓存 · labeler.js 队列与叙述缓存
tests/              core 73 · server 64 · ext 5
fixtures/           回放-14d.jsonl（合成，可提交，重复生成逐字节相同）
docs/               CONTRACT.md（集成契约）· ARCHITECTURE.md · MOBILE-PATH.md
tools/              check-extension.mjs · e2e/acceptance.mjs
```

## 事实核验

在视频页打开「内容核验」可看原句、结论与来源。事实核验使用三档来源和五种结论文案，资料不足时显示「待补证」。当前策略以前的结果可以查看原依据或重新核验。自动展开的断言类别可在「用户设置 → 事实核验提醒」调整。

各档域名、适用栏目与分类理由见 [来源名单](config/fact-verification/README.md)。编辑后重启本地服务，使用更新后的扩展目录时先运行 `npm run prepare-extension` 并在 Chrome 重新加载扩展。[判定规则](docs/VERIFY-SPEC.md)

## 多视角

普通启动即可按需使用。配置模型和检索后，在 B 站视频页打开「内容核验 → 专业视角」，选好视角后点击「分析当前视频」。结果包含事件背景、经过、相关方回应及影响，以及所选专业框架下的评价。八类框架通过下拉框切换，每次展示一个视角。材料不足时保留已观察线索和阅读提示。

在「专业视角」中可开启或关闭「自动分析」，保存后立即生效。开启后，前台观看达到观看和线索门槛才会自动分析。`PERSPECTIVES_ENABLED=1` 仅指定首次使用时的默认值，已保存的选择优先。`PERSPECTIVES_ENABLED=0` 可停用整个模块。具体门槛、更新频率和限制见 [模块说明](src/features/perspectives/README.md)。

此功能尚未完成真实模型速度/准确性评测或浏览器视觉验收，不能将设计目标当成已验证效果。

## 已知限制（都实测过，不打算藏）

1. **评论要登录态**：未登录时 B 站评论区只渲染"登录后查看 1000+ 条评论"，DOM 里没有评论节点，所以匿名会话抓到的 `comments` 是空的。你日常登录的 Chrome 里会正常抓到（抽取逻辑已用本地 DOM 复刻验证：8 条上限、穿透 `bili-comments` 的 shadow root、过滤登录提示）。**不会为了拿评论去登录或调平台接口。**
2. **CDP 装载的扩展不跨重启**（Chrome 156 忽略 `--load-extension`）。长期使用走 `chrome://extensions` 手动加载。
3. **阈值是演示校准值**。曝光 ≥ 20、已知主题 ≥ 60%、行为 ≥ 10、熵 < 0.45、`D` > 0.30 等用于当前演示。服务接口通过 `alerts[].thresholds_used` 保留原始规则参数，界面说明观察结果、依据与适用范围。
4. **单平台、单用户**：只做 B 站网页版，不做多平台、不做跨设备同步。
5. **行为门槛要够样本**：`open`+`watch` 对同一视频合并成 1 个行为样本，算法要求 ≥10 个才计算 `D(U,P)`。单次会话点 1—3 个视频时界面会写"有效正向行为 N 条，低于门槛 10"而不是硬给一个数。实测连续点开 10 个视频后 `sample_n=10`、`D(U,P)=0.2427`（脚本：`node tools/e2e/behavior-session.mjs`）。
6. **AI 会抖动**：同一内容打标结果可能不同；缓存按内容哈希，所以重复曝光不会重复花钱。无 key / 断网时自动降级为关键词词典 + 模板句，标注状态写 `unknown`，不冒充 AI 结果。
7. **不做**：事件维度覆盖与互补参考推荐、平台评测报告、手机跨 App 监测（这些在规划书里是 P1/P2，见 `docs/MOBILE-PATH.md`）。
8. **编辑保护**：后台刷新会等待目标表单关闭后重绘，手动刷新会保留草稿并将焦点交还输入框。
9. **agent 核验质量仍待正式评测**：`VERIFY_SEARCH_STRATEGY=agent` 实现了"规划 + 有界补查"。2026-11-18 新增 [70条模拟用例](fixtures/verify-eval/README.md)，初步比较了两策略的抽取与固定摘要立场；标签尚待人工复核，未测试真实检索与自然场景误报率。条数上限（每断言 2 次、每轮 6 次外部检索、120 秒期限）是待校准设计值。默认仍走 legacy，不要据此宣称核验率提高。对象护栏和漏核问题已完成工程修复，当前验证与边界见 [交接记录](docs/HANDOVER.md)；修复前证据见 [审核报告](docs/VERIFY-REVIEW-2026-11-18.md)。
10. **扩展安装目录**：Git 在未启用符号链接的环境中会把 `extension/extract.js` 检出为文本占位文件。安装时使用 `npm run prepare-extension` 生成的 `dist/extension/`，其中的抽取模块直接复制自 `src/adapters/bilibili/extract.js`。
11. **每日检索额度是本地成本闸门，不是平台限制**：默认博查 1000 次/天（按约 ¥0.036/次估算，1000 次约 ¥36/天；具体费用以账号套餐为准）。用完当天返回 `budget_exhausted`，核验会落成 `search_unavailable`，表示检索未完成，不是判定结论。查看当日用量：`node tools/search-budget.mjs <data-dir>`，或 `GET /api/status` 的 `search.budget`。研发/评测期想放开：启动时加 `SEARCH_DAILY_BUDGET=0`（0 = 不限，仍记账），改完需要重启服务。
12. **来源匹配 2026-11-21 版仍缺真实对照**：对象身份（区域前缀/中文数字/政策限定名）、统计指标逐项绑定、时点不一致都已完成工程修复与单测回归（`tests/core/evidence-match.test.js`），并用 11/21 的 6 条现场来源做了逐例回放（`node tools/eval-evidence.mjs --stage A|B`）。但**原始模型引文没有落库**，回放输入是按已记录的 subject/立场与来源原文重建的引文，不是原始模型输出；A→B 只说明"判据从拒绝变成接受/继续拒绝"，不说明真实误报率下降。三档来源上线后的离线四组对照与缺项见 [复审记录](docs/VERIFY-V2-REVIEW-2026-11-23.md)。
13. **正文补查是试验功能，默认关闭**：`VERIFY_FETCH_BODY=1` 才会匿名读取公开网页正文（每条断言最多 1 个来源、每轮最多 2 页）。只跑过固定合成页面与注入桩，**没有**真实网页成功率、耗时或收益数据；同源只算一票，摘要与正文矛盾时记 `evidence_conflict` 不给结论。第三方读取口径见 [COMPLIANCE §4bis](docs/COMPLIANCE.md)。

## 边界声明（答辩口径）

它记录的是**已观察样本**，不是平台内部画像：输出分布集中只能说"在你的记录里集中"，不能证明平台形成了信息茧房，也不能诊断个人心理状态。所有结论都带样本数与数据来源，证据不足时明确说"暂不判断"。
