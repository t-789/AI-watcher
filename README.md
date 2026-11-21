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
export DEEPSEEK_API_KEY=sk-xxxx          # 已在 ~/.zshrc 里 export 的话：zsh -c 'source ~/.zshrc; npm start'
npm start

# 2. 装扩展（二选一）
#    手动（持久生效）：先生成可加载的目录
npm run prepare-extension
#    Chrome → chrome://extensions → 开发者模式 → 加载已解压的扩展程序 → 选 dist/extension/
#    一键（每次自动装载，适合演示/自动化）：
npm run chrome

# 3. 打开 https://www.bilibili.com ，正常刷
```

Windows PowerShell 中可用 `$env:DEEPSEEK_API_KEY = '你的 key'` 设置当前终端的环境变量；用 `npm.cmd start` 启动服务，另开一个终端运行 `npm.cmd run prepare-extension`。已加载源码目录 `extension/` 的 Windows 用户，请改为加载 `dist/extension/`，并停用同一 Chrome 个人资料中的旧扩展，避免重复采集。以后代码更新时重新运行生成命令，在 Chrome 重载扩展后刷新 B 站页面。

刷几十秒后，右下角的球上会出现"已采集 N 条 + 当前最集中的主题"。**点球**打开抽屉。

点「设置目标」后，可以用一句话写下想看的内容（例如「这个月想搞懂大模型在自己电脑上怎么跑」），再选意图并保存。保存后目标卡片收起编辑框，点「修改目标」可再次编辑。样本够时，抽屉可显示行为与曝光、目标与曝光的对照。暂停、刷新、导出和清空位于「采集设置与数据」。

> Chrome 156 起 `--load-extension` 已被忽略，所以脚本走 CDP 装载；手动加载走 `chrome://extensions` 不受影响。CDP 装载的扩展**不跨浏览器重启**，需要长期用就用手动路径装一次。

## 断网 / 没有 key 也能演示

```bash
npm run demo     # 把 fixtures/replay-14d.jsonl（14 天合成日志，680 条曝光）灌进 ./data-demo 并起服务
```

打开 B 站，点悬浮球，抽屉里就是一份**完整**的画像（315 次曝光 / 56 条内容 / 熵 0.386 / 重复率 82% / 单一来源 73% / 5 条提醒）。界面会明确标 `data_mode = synthetic`，不会拿合成数据冒充真实观察。

> 演示库（`data-demo/`）和真实库（`data/`）分开。`npm run demo` 使用 `--clock dataset`，把统计时间冻结在启动时的数据末尾，固定数据不会随日历过期；该模式只供演示，真实采集使用默认的 `--clock real`。演示仍使用默认 3789 端口，须先停下自己启动的真实服务；自动自验请使用下文独立测试环境。

## 悬浮球里有什么

| 分区 | 内容 |
| --- | --- |
| 观察条件 | `data_mode`（real / synthetic / mixed / empty）、观察窗口、样本数、会话数、行为样本数、主题已知率、页面来源分布 |
| 我的目标 | 一句话目标 + 意图模式（放松 / 了解事件 / 学技能 / 备考 / 换个口味），保存后由 AI 结构化成主题权重，可随时改 |
| 曝光画像 | 平台给了你什么：主题分布、归一化熵（越低越集中）、重复曝光率、单一来源占比、Top 来源 |
| 行为 vs 曝光 · 目标 vs 曝光 | `D(U,P)`、`D(G,P)`（0—1 的分布距离）与按主题的差值，说明是"平台放大"还是"你自己也在看" |
| 提醒 · 建议 | 触发的规则 + 证据（可点回原视频）+ 建议；**没触发时会写明为什么不结论**（样本不足 / 已知主题比例不够 / 没有目标…） |
| 观看时长（展开细节里） | 最近一段连续浏览与近 7 天：看了几个视频、几个播放不到 10 秒、播放时长与完播率的中位数。只描述，不下结论（见 `docs/ARCHITECTURE.md` §5.4） |
| 操作 | 暂停采集、记录问题、导出测试报告/JSONL、清空数据（需确认） |

视频页上，悬浮球上方另有一个**内容核验**入口（`extension/content/verify-panel.js`）：只对资讯 / 科普 / 评测类视频出现，前台实际播放达时长 20%（30–180 秒）或手动点击后，从视频里挑出可查证的具体说法、检索公开来源对照。只有"来源与说法不一致 / 部分偏离"会自动展开（同一视频一次、每天最多 3 次），其余点开才看到。口径见 `docs/VERIFY-SPEC.md`。

## 平时刷视频也能测试

人工测试环境可以长期复用：正常浏览会自动留下观看、字幕接收与核验轮次记录。遇到问题点核验面板“记录问题”，或抽屉里的“记录当前页面问题”；说明选填，服务离线先暂存。排查时导出测试报告和 JSONL，无需逐条抄写视频信息。后续新字幕会触发新轮次，已有结果保留。核验面板轮询保持阅读位置；结论在前，来源和进度按需展开。来源打不开时可按标题查找、检查链接或一键记录该链接。

更新复制出的测试扩展：`node tools/update-test.mjs ignore/temp/e2e-manual-你的目录`，然后重载扩展并刷新页面；服务代码更新后用原命令重启自己的测试服务。完整简化流程见 [人工评测工作文档](docs/MANUAL-EVALUATION.md)，正式准确率评测表保留为可选。

2026-11-18 修复：字幕 DOM 更新时即时补采，减少短句漏采；来源对象带数量修饰时不再仅因「若干万条信息」与「信息」写法不同而降为无关。旧核验结论需要重新核验，历史漏掉的字幕需重看采集。已通过合成回归，真实页面覆盖率和模型判断质量仍待人工复测。

同日追加修复：案件名叠字漏字可按金额与案情做有限对应并披露依据；旧规则结论会在下一轮优先重核，面板标明旧结果。字幕区分原始与相邻去重字数，保留原始库，减少重看采样重复占用核验输入。

## 数据与隐私

- 全部本地：`data/aiwatcher.db`（SQLite/WAL）+ `data/ai-cache.jsonl`（AI 打标缓存）。没有云端账号，没有遥测。
- 发给 DeepSeek 的只有：标题、简介前 300 字、UP 主名、前 3 条评论、时长；做断言抽取（`GET /api/verify`）时另加用户屏幕上显示过的字幕句（≤4000 字）；做核验（`POST /api/verify`）时还会把**检索到的公开网页的标题与摘要**连同断言发给模型。**不发页面其它内容**，不发 URL 之外的标识。
- Key 只从环境变量读，日志只打端口/数据目录/AI 模式/模型名。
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

受限环境（没有特权沙箱的容器/CI）里 Chrome 自带沙箱起不来，会报 `Requesting main frame too early!`；这时加 `E2E_NO_SANDBOX=1` 重跑即可（默认不加，仍然只用一次性未登录 profile）。`node tools/e2e/verify-check.mjs` 另支持 `PANEL_PATH=/路径/panel.js` 指定要加载的核验浮层，用来跑"改动前"的对照截图。

人工测试先运行 `node tools/prepare-test.mjs`，按输出启动隔离服务并手动加载测试扩展。选样、判分、记录表和汇总口径见 [人工评测工作文档](docs/MANUAL-EVALUATION.md)。`node tools/e2e/isolation-check.mjs` 是仅访问本机的扩展连接验收，不调用 AI/检索。

核验入口：只有**资讯 / 教程 / 评测**类视频会出现核验面板；其它类型（观点、娱乐、vlog）默认不核验，但可以在视频页的胶囊上点「手动核验」由你主动查一次——这样得到的结论不会自动弹出，也不占自动展开额度（口径见 `docs/VERIFY-SPEC.md` §3.2）。

改了打标规则后，已有内容可以用 `node tools/relabel.mjs --data-dir <数据目录>` 查看有多少条是旧版本标注，加 `--yes` 才会真正重标（会调用模型；默认一次最多 50 条）。

核验策略的环境变量：`VERIFY_SEARCH_STRATEGY=legacy|agent`（默认 `legacy`，现行流程；设成 `agent` 才启用"先规划、按证据缺口有界补查一次"的新链路，口径见 `docs/VERIFY-SPEC.md` §16。两种策略的结论互不复用，切回只影响新轮次，不删历史结论）。

检索（核验与启用后的多视角共用，可选）的环境变量：`SEARCH_PROVIDER=auto|bocha|searxng|none`（默认 `auto`：设了 `BOCHA_API_KEY` 就**博查为主、本机 SearXNG 兜底**，没设就只用 SearXNG）、`SEARXNG_URL`（默认 `http://127.0.0.1:8888`）、`BOCHA_API_KEY`。SearXNG 的本机部署方法与注意事项见 `docs/IDEAS.md` §3.1。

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

## 多视角（首版，默认关闭）

在已配置模型和检索的环境中，可用 `PERSPECTIVES_ENABLED=1 npm start` 启用，并重新加载扩展。前台观看达到门槛后自动识别事件、补充背景/经过/相关方回应及影响，不需按按钮或先打开抽屉；不会自动弹窗。原抽屉的专业评价固定显示在相关内容上方，一次只生成/展示一位，使用下拉框切换八类既定框架。未识别事件时保留标题、已观察片段、进度和专业阅读提示，不编结论。默认12秒且60字线索起步，无字幕但标题明确时20秒后尝试；后续有新线索、冷却和每视频24小时6次自动限额，可暂停或手动更新。单方说法、争议和信息空白分开呈现，不宣称还原全部经过。当前设计见 [自动与界面说明](docs/PERSPECTIVES-AUTO-DESIGN.md)，隔离测试及限制见 [模块说明](src/features/perspectives/README.md)。

此功能尚未完成真实模型速度/准确性评测或浏览器视觉验收，不能将设计目标当成已验证效果。

## 已知限制（都实测过，不打算藏）

1. **评论要登录态**：未登录时 B 站评论区只渲染"登录后查看 1000+ 条评论"，DOM 里没有评论节点，所以匿名会话抓到的 `comments` 是空的。你日常登录的 Chrome 里会正常抓到（抽取逻辑已用本地 DOM 复刻验证：8 条上限、穿透 `bili-comments` 的 shadow root、过滤登录提示）。**不会为了拿评论去登录或调平台接口。**
2. **CDP 装载的扩展不跨重启**（Chrome 156 忽略 `--load-extension`）。长期使用走 `chrome://extensions` 手动加载。
3. **阈值是演示校准值**：曝光 ≥ 20、已知主题 ≥ 60%、行为 ≥ 10、熵 < 0.45、`D` > 0.30 等，比规划书的 50/80% 低，否则一次浏览会话永远看不到任何提醒。界面与 `alerts[].thresholds_used` 原样披露，不冒充学术标准。
4. **单平台、单用户**：只做 B 站网页版，不做多平台、不做跨设备同步。
5. **行为门槛要够样本**：`open`+`watch` 对同一视频合并成 1 个行为样本，算法要求 ≥10 个才计算 `D(U,P)`。单次会话点 1—3 个视频时界面会写"有效正向行为 N 条，低于门槛 10"而不是硬给一个数。实测连续点开 10 个视频后 `sample_n=10`、`D(U,P)=0.2427`（脚本：`node tools/e2e/behavior-session.mjs`）。
6. **AI 会抖动**：同一内容打标结果可能不同；缓存按内容哈希，所以重复曝光不会重复花钱。无 key / 断网时自动降级为关键词词典 + 模板句，标注状态写 `unknown`，不冒充 AI 结果。
7. **不做**：事件维度覆盖与互补参考推荐、平台评测报告、手机跨 App 监测（这些在规划书里是 P1/P2，见 `docs/MOBILE-PATH.md`）。
8. **手动刷新会丢焦点**：抽屉"刷新"按钮重绘后输入框内容保留，但焦点不回到输入框（打字期间的自动重绘已被草稿保护挡住，不会发生）；可接受的残留。
9. **agent 核验质量仍待正式评测**：`VERIFY_SEARCH_STRATEGY=agent` 实现了"规划 + 有界补查"。2026-11-18 新增 [70条模拟用例](fixtures/verify-eval/README.md)，初步比较了两策略的抽取与固定摘要立场；标签尚待人工复核，未测试真实检索与自然场景误报率。条数上限（每断言 2 次、每轮 6 次外部检索、120 秒期限）是待校准设计值。默认仍走 legacy，不要据此宣称核验率提高。对象护栏和漏核问题已完成工程修复，当前验证与边界见 [交接记录](docs/HANDOVER.md)；修复前证据见 [审核报告](docs/VERIFY-REVIEW-2026-11-18.md)。
10. **扩展安装目录**：Git 在未启用符号链接的环境中会把 `extension/extract.js` 检出为文本占位文件。安装时使用 `npm run prepare-extension` 生成的 `dist/extension/`，其中的抽取模块直接复制自 `src/adapters/bilibili/extract.js`。
11. **每日检索额度是本地成本闸门，不是平台限制**：默认博查 1000 次/天、本机 SearXNG 500 次/天（博查约 ¥0.036/次，1000 次 ≈ ¥36/天；研发期上调过，历史值是 100/50）。用完当天该服务商一律返回 `budget_exhausted`，核验会落成 `search_unavailable`——那是"没查成"，不是判定结论。查看当日用量：`node tools/search-budget.mjs <data-dir>`，或 `GET /api/status` 的 `search.budget`。研发/评测期想放开：启动时加 `SEARCH_DAILY_BUDGET=0`（0 = 不限，仍记账），改完需要重启服务。
12. **来源匹配 2026-11-21 版仍缺真实对照**：对象身份（区域前缀/中文数字/政策限定名）、统计指标逐项绑定、时点不一致都已完成工程修复与单测回归（`tests/core/evidence-match.test.js`），并用 11/21 的 6 条现场来源做了逐例回放（`node tools/eval-evidence.mjs --stage A|B`）。但**原始模型引文没有落库**，回放输入是按已记录的 subject/立场与来源原文重建的引文，不是原始模型输出；A→B 只说明"判据从拒绝变成接受/继续拒绝"，不说明真实误报率下降。详见 [核验规范 §17](docs/VERIFY-SPEC.md) 与 [实测记录](docs/PLAN-VERIFY-EVIDENCE-RESULTS.md)。
13. **正文补查是试验功能，默认关闭**：`VERIFY_FETCH_BODY=1` 才会匿名读取公开网页正文（每条断言最多 1 个来源、每轮最多 2 页）。只跑过固定合成页面与注入桩，**没有**真实网页成功率、耗时或收益数据；同源只算一票，摘要与正文矛盾时记 `evidence_conflict` 不给结论。第三方读取口径见 [COMPLIANCE §4bis](docs/COMPLIANCE.md)。

## 边界声明（答辩口径）

它记录的是**已观察样本**，不是平台内部画像：输出分布集中只能说"在你的记录里集中"，不能证明平台形成了信息茧房，也不能诊断个人心理状态。所有结论都带样本数与数据来源，证据不足时明确说"暂不判断"。
