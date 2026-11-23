> **v3 修订（2026-11-22）· 输出层已升级为事件层**
>
> 本文描述的是**数据展示**部分（下方两个板块）。
> 输出层现在是**两套独立机制**：
> - 主要结论 → [`docs/EVENT-LAYER-SPEC.md`](EVENT-LAYER-SPEC.md)
> - 数据展示 → [`docs/DATA-DISPLAY-SPEC.md`](DATA-DISPLAY-SPEC.md)
>
> 主要变更：
> 1. 句子层（34 条）降级为数据展示，不再是主输出；
> 2. 10 个「摘要故事」退役，由 20 个事件取代；
> 3. 主结论不含数字、不含术语，只讲处境；
> 4. 多事件并存不再走「互斥 / 截断」，改为「按机制族合成」（见事件层规格 §4）。

# 推荐流分析

> 在主模块的同一个抽屉里新增一个「分析」页签：**这次刷到了什么 / 我的注意力在哪 / 平台在给我什么**。
> 只做描述与统计，不评价、不建议、不操作平台。
>
> 口径来源（工作区）：`counter/02_本次版本口径与字段规格.md`、`counter/10_事件层与结论机制.md`、`counter/11_数据展示机制.md`。
> 本文件只写"代码里落地成了什么"。
>
> **2026-11-22 起输出层为 v4**：主结论与数据展示是两套独立机制，规格见
> [`docs/EVENT-LAYER-SPEC.md`](EVENT-LAYER-SPEC.md) 与 [`docs/DATA-DISPLAY-SPEC.md`](DATA-DISPLAY-SPEC.md)。

---

## 1. 与主模块的关系

源码、配置与测试目录统一使用 `stream-analysis`。已发布的 `/api/mine/*`、扩展消息名和 `mine.db` 沿用，旧数据可直接读取。

| 维度 | 约定 |
|---|---|
| 进程 | **同一个 Node 进程**（组员仍然只需要 `npm start`） |
| 数据库 | **独立文件** `<dataDir>/mine.db`，不碰主库的任何表 |
| 路由 | 独立前缀 `/api/mine/*`，在 `main.js` 里用一层分派；`app.js` **一行未改** |
| 扩展 | 同一个 content script 世界；新增两个脚本，`manifest.json` 里排在 `capture.js` 之前 |
| UI | 同一个悬浮球、同一个抽屉；`aw-head` 里多一条 tab 条，默认停在「画像」；多视角随画像页签显示，返回画像时恢复滚动位置 |
| LLM | 不自己发请求，复用 `src/server/ai.js` 的唯一出口（`ai.rawChat`） |
| 外部请求 | 推荐流分析的分类完全在本地进行：类目只来自页面信息与标题推断（不调平台内部接口） |
| 失败隔离 | 任何异常都被挡在 `/api/mine/*` 内；推荐流分析初始化失败时主模块照常启动 |

**启动日志不加行**：`tests/server/seed.test.js` 锁死"启动日志正好 5 行"，所以 推荐流分析成功启动时不打印任何东西，只有初始化失败才 `console.error` 一行。

---

## 2. 文件清单

### 2.1 新增

| 文件 | 职责 |
|---|---|
| `extension/content/stream-analysis-collect.js` | 采集：曝光/注视/卡驻留/播放/打开/搜索，复用主模块的会话 id 与 DOM 抽取 |
| `extension/content/stream-analysis-panel.js` | 抽屉「浏览分析」页签的渲染（主要结论 + 两栏依据 + 口径 + 命中事件 + AI 开关） |
| `src/core/stream-analysis/format.js` | 确定性数字格式化（百分比/秒/分钟/熵/截断） |
| `src/core/stream-analysis/category.js` | 分区号 → 12 类；来源与置信度 |
| `src/core/stream-analysis/title-infer.js` | 标题推断（类目补全第三层） |
| `src/core/stream-analysis/pubdate.js` | 相对时间（"2天前"）→ 时间戳 |
| `src/core/stream-analysis/metrics.js` | 指标：熵 / 重复率 / HHI / 连击 / 间隔 / 时效 / 头部度 / 驻留 / 转化 |
| `src/core/stream-analysis/situation.js` | 14 维离散化（S/K/gazeK/cat/H/rep/auth/fresh/head/dwell/conv/sess/shift/ad） |
| `src/core/stream-analysis/events.js` | **事件层**：20 个事件定义、三值判定、反例、蕴含/互斥、缺口 |
| `src/core/stream-analysis/phrasing.js` | **措辞层**：档位词表（同一事件按量级说不同的话）、收束句、连接词、正向表述 |
| `src/core/stream-analysis/conclusion.js` | **机制 B**：主结论合成（反吸收 R1–R5；三槽选入、蕴含延后、全绿分支） |
| `src/core/stream-analysis/display.js` | **机制 A**：十槽位两栏证据 |
| `src/core/stream-analysis/history.js` | 跨天历史（由 `mine_runs.summary` 的快照还原） |
| `config/stream-analysis/events.json` | 事件阈值与 `max_states_in_main`（改动不需要改代码） |
| `tools/expr-sample.mjs` | 表达层抽样验收：随机 2000 组查病句、语言纪律与单射（可进 CI） |
| `src/core/stream-analysis/index.js` | 组装 profile（纯函数入口） |
| `src/server/stream-analysis/config.js` | 装载 `config/stream-analysis/*.json`，给配置指纹 |
| `src/server/stream-analysis/store.js` | 独立 SQLite（4 张表）+ upsert/导出/重置 |
| `src/server/stream-analysis/ingest.js` | 上报归一化与校验 |
| `extension/content/stream-analysis-visibility.js` | 可见性计时纯状态机（只有「连续达标」的时间才计入） |
| `src/server/stream-analysis/profile.js` | 取数 → core → 可选 AI 改写 |
| `src/server/stream-analysis/llm-join.js` | LLM 改写**主结论**（默认关；禁数字/禁词/禁预设句式；超时回落） |
| `src/server/stream-analysis/index.js` | 组装 + HTTP 处理器 + 生命周期 |
| `config/stream-analysis/category.json` | 12 类 + 72 个 tid + 97 个 tname |
| `config/stream-analysis/thresholds.json` | 门槛与档位阈值 |
| `config/stream-analysis/window.json` | 窗口/采样/补全/保留 |
| `config/stream-analysis/lexicon.json` | 分类词表（11 类 523 词，按真实标题迭代） |
| `tests/stream-analysis/core.test.js` | 核心纯函数（20 个用例） |
| `tests/stream-analysis/server.test.js` | 服务端端到端（9 个用例） |
| `tests/stream-analysis/title-infer.test.js` | 标题推断（5 个用例） |
| `tests/stream-analysis/events.test.js` | 事件层：20 个事件的三态、反例、蕴含与互斥 |
| `tests/stream-analysis/conclusion.test.js` | 主结论合成：反吸收 R1–R5 与可辨性 A1–A4 |
| `tests/stream-analysis/display.test.js` | 数据展示：十槽位、行号对齐、容量与词表 |
| `tests/stream-analysis/simulate.mjs` | 真实模拟"刷 B 站"（滚首页→悬停→进视频页→相关推荐），输出截图到 `_artifacts/` |
| `tests/stream-analysis/browser-check.mjs` | 真机自检脚本（手动运行，不进单测） |
| `docs/STREAM-ANALYSIS-SPEC.md` | 本文件 |

### 2.2 修改（共约 60 行）

| 文件 | 改动 |
|---|---|
| `extension/manifest.json` | content_scripts 增加两项（排在 `capture.js` 之前） |
| `extension/background.js` | `routes` 增加 6 条 mine 消息路由 |
| `extension/content/overlay.js` | `aw-head` 加 tab 条；加第二个 `aw-body`；加 `renderTabs/switchTab`（约 45 行，纯追加） |
| `src/server/main.js` | 组装推荐流分析与请求分派（约 20 行） |
| `src/server/ai.js` | 返回对象新增 `rawChat: callChat`（**只增一行**，让新模块复用唯一 LLM 出口） |
| `tests/server/llm-single-exit.test.js` | 外部请求白名单**未改动**（仍是 ai.js 与 search.js 两个出口） |
| `tests/server/llm-single-exit.test.js` | 另修复 Windows 路径分隔符导致的两个断言（`relOf()`） |
| `tools/check-extension.mjs` | 修复 Windows 下 `new URL(...).pathname` 导致的路径 bug（改用 `fileURLToPath`） |

### 2.3 未改动

`capture.js`、`verify-panel.js`、`extract.js`、`src/core/*`（除 `stream-analysis/`）、`src/server/{store,search,labeler,verifier,clock,diagnostics}.js`、`docs/*`（除本文件）。

---

## 3. 数据流

```
B 站页面
  │ stream-analysis-collect.js：IntersectionObserver + 输入/指针事件
  │   · 基础字段复用 extract.js（不维护第二份抽取规则）
  │   · 额外只读两样：发布时间文本、广告标记
  │   · 会话 id 复用 globalThis.__aiWatcher.getState()
  ▼ chrome.runtime.sendMessage({type:"mineIngest"})
background.js → POST /api/mine/ingest
  ▼
src/server/stream-analysis/index.js
  ├─ ingest.js 归一化（bvid 校验、时间解析、结构校验）
  ├─ store.js  写 mine_items / mine_events / mine_plays   ← 独立 mine.db
  ├─ （无外部请求：类目来自页面 tid/tname + 标题推断）
  ▼ GET /api/mine/profile
profile.js → core/stream-analysis/index.js（纯函数）
  ├─ metrics → situation → events（20 个事件，三值判定）
  ├─ conclusion（机制 B：处境的判定，不含数字）
  ├─ display（机制 A：十槽位两栏证据，含数字）
  ├─ 历史：store.getRecentRuns(30) → history.js（跨天事件用）
  ├─ 目标：main.js 注入的 getGoal()（方向对不对用）
  └─ llm-join（可选，默认关；只改结论措辞，不改判定）
  ▼
stream-analysis-panel.js 渲染：主要结论 / 依据（这次我看了什么 | 平台正在推荐什么）/ 样本与口径 / 命中的事件 / 页脚
```

### 3.1 profile v4 输出契约

| 字段 | 含义 | 是否含数字 |
|---|---|---|
| `conclusion.lines` | 主结论 1–4 句（最多三个事件 + 一句收束，按量级分档措辞） | **否** |
| `conclusion.kind` | `single / paired / triple / multi / clear / insufficient` | 否 |
| `conclusion.used / implied / truncated` | 进正文的事件 / 被蕴含降级的事件 / 未进正文的条数 | 否 |
| `display.meta` | 观察条件（曝光、时长、归类率、校准档） | 是 |
| `display.you / it` | 两栏证据行，同一事件共用 `idx` | 是 |
| `display.more` | 因容量/去重没进数据区的事件数 | 是 |
| `events[]` | 命中事件明细（id/name/state/tier/strength/两句话） | 否 |
| `blockers[]` | 缺什么（缺样本 / 缺目标 / 缺走查 / 归类率低） | 否 |

**破坏性变更**：`blocks`、`sentences`、`summary` 三个字段已移除。

**布局约定**：主结论在上，依据在下；依据分「这次我看了什么」「平台正在推荐什么」两栏，
同一事件的两行 `idx` 相同，横向对齐后可对读。

---

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/mine/ingest` | 接收观测（items + events），可附带本批事件的 `visit_seq` |
| GET | `/api/mine/profile` | 出可直接渲染的 profile |
| GET | `/api/mine/status` | 计数、AI 状态、分类表 |
| POST | `/api/mine/walkthrough` | 写入界面结构五项（人工走查一次） |
| POST | `/api/mine/ai` | 开关 AI 改写（默认关） |
| POST | `/api/mine/reset` | 清本次 run（需 `{confirm:true}`），保留内容元数据 |
| GET | `/api/mine/export` | JSONL 导出 |

---

## 5. 关键口径（落地版）

| 概念 | 实现 |
|---|---|
| **曝光** | 可见面积 ≥50% ∧ 连续可见 ≥300ms，按 `(run, session, page_context, visit_seq, bvid, entry_index)` 去重，事件跨页或重试保留原访问；旧客户端可省略 `visit_seq` |
| **注视** | 曝光 ∧ 连续达标 ≥1s ∧ 前台 ∧ **卡片被指针悬停或指针在卡片上** |
| **曝光可重复结算** | 卡片一直挂在视口里时每 4s 上报一次累计停留，服务端 upsert 取最大值 → 不重复计数 |
| **平台侧用曝光、用户侧用注视** | `P.*` 用 impression；`U.*`（注意力）用 gazed，按可见时长加权 |
| **类别三来源** | `query`（分区号，B）/ `inferred`（标题推断，C）/ `unknown`；界面显示"归类率"，推断占比 >40% 时额外说明 |
| **决策窗口** | 最近 30 条曝光且跨度 ≤10 分钟 |
| **措辞上限** | 机制 B 不含数字、不点破概念：禁用「成瘾/上瘾/茧房/被控制/被操纵/试图/故意」；C 级事件必带「可能」；语言纪律统一实现在 `language.js`（模板/单测/抽样/AI 改写共用）。**遇到绝对说法改措辞、不丢句**：合成时先 `soften`（完全→几乎、一定→多半），AI 改写被拒只退回模板 |
| **AI** | 默认关；输入只有句子+数字；输出必须过"数字闭包"校验，否则整段丢弃回落模板 |
| **校准档位** | 恒为 T0（参数未用真实数据校准）→ 只描述、不出警告 |

---

## 5.1 页面上下文（首页推荐 vs 视频页相关推荐）

**不同上下文绝不同权、绝不混算。**

| 上下文 | 含义 | 怎么算 |
|---|---|---|
| `home` 首页推荐 | 平台主动推送 | **平台侧指标的唯一分母**（默认 `context.main`） |
| `video_related` 视频页相关推荐 | 你点开一条之后平台追加的 | 单独计数，不进主分布；≥5 条时出一句"另外在视频页的相关推荐里看到 N 条，单独计数、不计入上面的分布" |
| `search` 搜索结果 | 你主动搜的 | 只计数 |

- 退化规则：优先使用首页，只有相关推荐时用相关推荐独立计算。两类都没有时，`main_context` 为 `null`，显示推荐样本不足。
- 推荐曝光和注意力只统计推荐上下文，对比句 `dist_diff` 使用与平台侧相同的上下文。搜索结果另记为 `samples.search_impressions`，搜索次数保留在 `samples.searches`。
- 原因：混算会抬高熵、虚高重复率与 UP 集中度，并把"你自己的选择"算成"平台喂你"。

详见工作区 `counter/09_页面上下文口径.md`。

## 6. 运行与自验

```bash
# 正常使用（组员原有方式，推荐流分析自动随主模块启动）
npm start

# 自验（独立端口 + 独立数据目录）
node src/server/main.js --port 3790 --data-dir /tmp/ai-watcher-dev

# 单元测试（含主模块全部用例）
node --test "tests/**/*.test.js"

# 扩展静态检查
node tools/check-extension.mjs

# 真机自检（自动开一个未登录临时 Chrome，装扩展、开 B 站、检查页签、跑完关掉）
node tests/stream-analysis/browser-check.mjs
SOAK=1 node tests/stream-analysis/browser-check.mjs    # 多滚几轮，看更真实的画像
```

---

## 6.1 组员审查（PR #2）修复记录

| 编号 | 问题 | 修法 | 回归 |
|---|---|---|---|
| P1-1 | 暂停 / 清空管不到分析库 | 采集器读 `chrome.storage.local["aiwatcher_paused"]` 并停采停报；服务端 `createStreamAnalysis({isPaused})` 拒绝写入；`main.js` 在主模块 `/api/reset` 成功后调 `resetAll()` | `server.test.js` 暂停/清空两条；`simulate.mjs` 实测暂停增量 0、恢复后继续、清空前 76/55 → 后 0/0 |
| P1-2 | 默认调用平台内部接口 | **整条删掉** `enrich.js` 与配置 `enrich` 段；类目只来自页面信息 + 标题推断，样本不足显示未知 | 全仓库不再出现平台接口地址；`llm-single-exit` 白名单恢复两个出口 |
| P1-3a | 可见性计时算错 | 新增 `content/stream-analysis-visibility.js` 纯状态机：**用观察器的阈值跨越时刻结算，普通采样仅累计两端都达标的区间** | `visibility.test.js` 复刻组员那条（50% 100ms → 10% 挂 4 秒，低于门槛，不计曝光） |
| P1-3b | 曝光去重键漏页面上下文 | `event_id` 改为 `imp / run / session / page_context / bvid / entry` 五元组 | `server.test.js`：同会话同视频在首页与相关推荐各留一条 |
| P1-3c | 只有搜索样本时仍称「推荐」 | C 块标题随主上下文变化（首页 / 相关推荐 / 搜索结果三套），`imp_count` 名词同步 | 覆盖率测试 + 上下文测试 |
| P2-1 | 断线重试丢卡片元数据 | 只有收到成功响应才写入 `sentItems`；失败时元数据与事件一起重发 | `collect.test.js` 两条（vm，无浏览器） |
| P2-2 | AI 改写放过禁用短语 | `llm-join.js` 复用 `ai.js` 的 `toneViolation`，命中即整段丢弃且不写缓存 | `server.test.js`：模型桩返回「你已经成瘾」必须被丢弃，且两次都重新请求 |

另外两处顺手修掉的安全问题：

- 浏览器自检脚本原来**加载原扩展并默认连 3789**（会写进用户真实库）。现在一律先复制临时扩展、把端口改到 3790 以上再加载（`tests/stream-analysis/ext-copy.mjs`）。迁入 `tools/e2e/` 时应与 `harness.mjs` 合并。
- 移除补全链后，分类改为「页面信息 + 标题/UP 名推断」，并为此把词表从 231 词扩到 523 词、加入 UP 名作为第二证据、长词优先消歧。**三份独立的真实首页采集**实测：91.2% / 89.6% / 90.3% 可归类；一次完整交互模拟的**曝光口径 93.3%**；抽查 58 条里 2 条可疑（约 96% 准确）。仍不足以归类的按「未知」处理并如实说明。

## 7. 已知限制（必须如实写进报告）

新增（v4）：

- 事件阈值全部是演示校准值（`config/stream-analysis/events.json`），界面原样披露 `calibration_tier: T0`。
- 「本次时长」取曝光数据自身的跨度，不取服务进程运行时长；补录历史数据时两者会不一致，界面以数据跨度为准。
- 目标由主模块注入；没设目标时「和想看的对不上 / 基本对得上」两类事件一律不判定，并列入 `blockers`。

1. **只看得到"屏幕上出现过的"**：未渲染的卡片拿不到，所以分布是"可见曝光"口径，不是"平台下发的全部"。
2. **类别只能靠页面信息 + 标题/UP 名推断**：卡片 DOM 没有分区号，而查询分区属于项目禁止的平台内部接口，所以不补全。词表 523 词 + 长词优先 + UP 名弱证据。三份真实首页实测 89.6%–91.2%，曝光口径实测 93.3%；仍认不出的按「未知」处理（证据等级 C，置信度封顶 0.8，永远低于真实分区号）。
3. **注视是代理**：桌面端没有眼动数据，用"指针在哪张卡上"近似；指针不在卡上时退化为"长时间可见"。
4. **不做长期分析**：所有口径都是"本次运行"，不跨天、不给基线、不给趋势。
5. **参数未校准**：全部阈值是演示值，界面原样披露（`calibration_tier: T0`）。
6. **AI 默认关**：需要用户自己的 `DEEPSEEK_API_KEY`；没有 key 时四块内容依然完整可读。
7. **不回答的三件事**：内容是否片面/极端/错误（属主模块的核验）、用户是否成瘾（只说行为，不贴标签）、平台是否在操纵（只报结构）。
