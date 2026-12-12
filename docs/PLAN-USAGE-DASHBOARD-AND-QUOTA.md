# AI Watcher 用量看板与检索额度管理计划

状态：**规划稿（2026-12-12）**，待组内评审确认，尚未编码。本计划属于全局运行与成本管理能力，覆盖本地 Node.js 服务与桌面端 App（[桌面端 UI 设计推荐](DESKTOP-UI-DESIGN.md)、[改造与上线计划](PLAN-RELAY-AND-DESKTOP-RELEASE.md)），不改变推荐观察、事实核验、浏览分析或专业视角的分析口径。

---

## 1. 背景与目标

当前系统在成本与额度管理上存在两处产品化缺口：

1. **博查每日检索上限未交由用户管理**：`src/core/constants.js` 中默认设置了 `SEARCH.dailyBudget.bocha = 1000`（每天 1000 次博查检索闸门），但目前只能通过启动环境变量 `SEARCH_DAILY_BUDGET` 修改，普通用户无法在界面中查看或调整自己的安全上限。
2. **缺少直观的全局用量看板**：用户开启推荐观察、打标、事实核验、专业视角等多个模块后，难以看清每天消耗了多少大模型 Token、发起了多少次博查检索、哪个模块占了大头。尤其在 BYOK（自定义 API Key）模式下，用户直接承担上游账单，需要透明的本地用量视图与可控闸门。

**本计划的目标**：
- 保留每日检索上限的默认保护（默认 `1000` 次/日），但将其管理权交还给用户（支持自定义数值或设为不限，修改即时生效）。
- 在本地服务侧建立轻量的按日、按模块用量账本，并在桌面端 App 提供克制、直观的「用量与额度」视图。

### 与远程中转站「今日积分」的关系

| 维度 | 远程中转站「今日积分」 | 本计划「本机用量看板」 |
| --- | --- | --- |
| 适用模式 | 仅远程账号服务模式 | 远程账号服务模式、BYOK（自定义 Key）模式均适用 |
| 计量对象 | 中转站按次折算的账号配额 | 本地服务真实发出的 LLM Token（输入/缓存命中/输出）与博查检索次数 |
| 归因粒度 | 账号级总积分 | 区分模块（打标 / 事实核验 / 专业视角 / 推荐观察 / 浏览分析） |
| 控制权 | 中转站服务端配额 | 用户自主设定本机博查每日上限（可选后续扩展每日 Token 提醒） |

---

## 2. 现有代码基础与差距

| 能力 | 现状（已实现） | 待补齐 |
| --- | --- | --- |
| 博查每日计数与持久化 | `src/server/search.js` 已按日计数并追加落盘至 `search-cache-bocha.jsonl`，`search.status()` 已返回 `budget: { day, used, limit, unlimited }` | 缺少运行时动态修改 `dailyBudget` 的方法（目前只在启动时读一次配置）；缺少按模块归因 |
| LLM Token 计数 | `src/server/ai.js` 已有进程内存计数器 `usage`（`http_attempts`、`metered_responses`、`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens`、`completion_tokens`） | 重启进程即清零，未按自然日持久化；未区分调用所属模块（`feature`） |
| 桌面端展示与配置 | 桌面端已规划「概览 / 服务连接 / 浏览器扩展 / 设置与诊断」结构与回环管理接口 | 缺少本机用量查询接口、额度设置接口与桌面端看板界面 |

---

## 3. 后端设计（本地 Node.js 服务）

### 3.1 按日、按模块的轻量用量账本

在主 SQLite（`src/server/store.js`）中兼容增补一张按日聚合表（`CREATE TABLE IF NOT EXISTS`，无需破坏性迁移）：

```sql
CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT NOT NULL,                      -- YYYY-MM-DD（按本地自然日或约定日切时区）
  kind TEXT NOT NULL,                     -- 'llm' | 'search'
  feature TEXT NOT NULL,                  -- 'label' | 'verify' | 'perspectives' | 'narrative' | 'stream_analysis' | 'other'
  provider TEXT NOT NULL DEFAULT '',      -- 如 'deepseek' / 'bocha' / 'custom'
  model TEXT NOT NULL DEFAULT '',         -- 模型名（search 行留空）
  requests INTEGER NOT NULL DEFAULT 0,    -- 实际发出的外部请求数
  cache_hits INTEGER NOT NULL DEFAULT 0,  -- 本地缓存命中次数（不计入外部消耗）
  prompt_cache_hit_tokens INTEGER NOT NULL DEFAULT 0,
  prompt_cache_miss_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (day, kind, feature, provider, model)
);
```

约束与原则：
- **只存数值聚合，绝不存内容与密钥**：表内不记录视频标题、URL、字幕、检索词或 API Key。
- **不引入新出口**：记录回调由 `ai.js` 与 `search.js` 在各自真实请求/命中缓存的节点触发，严格守住单一出口红线（`tests/server/llm-single-exit.test.js`）。
- **与 `/api/reset` 解耦**：清空浏览记录（`/api/reset`）默认**不清空** `usage_daily`，避免用户清理浏览数据时丢失真实已产生的 API 用量记录；另提供独立的「清空用量统计」操作（可选）。
- **数据留存**：按日聚合行体积极小（每天约 5–15 行），默认保留最近 90 天或按日自然累计即可，无需重型清理。

### 3.2 博查每日检索上限：用户可配与热生效

1. **持久化存储**：保存在现有 `config` 表中，键名 `search_daily_budget`（整数字符串：`0` 表示不限，正整数表示每日最大外部检索次数）。
2. **生效优先级**：
   - 正常运行时，以用户在设置中保存的 `config.search_daily_budget` 为准；
   - 未保存过用户设置时，回退至启动环境变量 `SEARCH_DAILY_BUDGET`（若合法），再回退至 `SEARCH.dailyBudget.bocha`（`1000`）；
   - （评测或脚本场景若需强制不限，可在启动参数中保留覆盖约定，落地前明确即可。）
3. **热更新**：`src/server/search.js` 增补 `setDailyBudget(limit)` 方法，更新运行态 `limits.dailyBudget` 并同步反映到 `search.status().budget`，**无需重启本地服务**。
4. **校验规则**：仅接受 `0`（不限）或 `1 ~ 100000` 的整数；非法输入返回 `400 BAD_REQUEST`。

### 3.3 HTTP 接口草案（兼容增补，落地时同步 `docs/CONTRACT.md`）

| 方法和路径 | 说明 |
| --- | --- |
| `GET /api/usage?days=7` | 只读查询本机用量。`days` 支持 `1 / 7 / 30`（默认 `7`）。返回今日汇总、按日趋势数组、分模块汇总（LLM Token 与博查次数）、当前博查每日额度状态 `{ day, used, limit, unlimited, source }` |
| `POST /api/usage/settings` | 更新本机用量与额度配置，当前支持 `{ search_daily_budget: number }`（`0` 为不限），校验通过后持久化并热更新 `search` 模块，返回最新额度状态 |

> 桌面端托管模式下，上述接口仍遵循桌面壳与本地服务的通信边界：桌面壳通过本机回环 HTTP 调用，**不直接读取 SQLite 文件**。

---

## 4. 桌面端 App 界面规划

延续 [桌面端 UI 设计推荐](DESKTOP-UI-DESIGN.md) 的克制原则（「桌面端是连接与运行管理工具，不复制扩展里的分析结论」），建议采用以下轻量呈现：

### 4.1 入口位置（二选一，供评审确认）

- **方案 A（推荐）：概览摘要 + 左侧导航「用量与额度」页**
  - 「概览」页增加一行简洁的今日用量摘要（如 `今日用量 · 模型 4.2 万 Token · 检索 18 / 1000 次  [查看详情]`），不破坏概览首屏简洁度；
  - 左侧导航新增「用量与额度」（或作为「设置与诊断」下的独立分区），展示近 7 天趋势、分模块占比与博查每日上限表单。
- **方案 B：直接收进「设置与诊断」页的一个卡片**
  - 不增加左侧导航项，信息更紧凑，但日常回看用量多一步滚动。

### 4.2 看板核心内容

```text
  用量与额度
  统计本机服务发出的模型与检索请求，仅用于成本观察与限额保护。

  ── 今日用量（2026-12-12）────────────────────────────
  模型 Token      42,380   （输入 31,200 · 缓存命中 8,400 · 输出 2,780）
  博查检索        18 / 1000 次   （缓存命中 6 次，不计额度）

  ── 近 7 天分模块占比 ────────────────────────────────
  事实核验        ████████████░░  62%  · 18.4 万 Token · 94 次检索
  内容打标        █████░░░░░░░░░  24%  ·  7.1 万 Token
  专业视角        ███░░░░░░░░░░░  12%  ·  3.5 万 Token
  推荐观察/其他   █░░░░░░░░░░░░░   2%  ·  0.6 万 Token

  ── 博查每日检索上限 ─────────────────────────────────
  每日上限（次）  [ 1000 ]   □ 不限制
  达到上限后暂停联网检索，本地推荐统计不受影响。
  [ 保存设置 ]
```

展示约束：
- **不硬编费用单价**：沿用 [CONTRACT.md](CONTRACT.md) 既有原则——精准展示 Token 数与请求次数；自定义端点或未登记价格的模型不强行换算人民币费用（若后续为已知预设模型增加参考费用，须明确标注「按公开单价估算，以服务商账单为准」）。
- **预警提示**：博查今日用量达到用户上限的 80% 时以温和提醒色标出；达到 100% 时明确告知「今日检索额度已用完，可在上方调高上限或明日恢复，推荐观察本地统计不受影响」。
- **缓存命中单独列示**：明确展示缓存命中次数/Token，帮助用户理解本地缓存确实在省钱。

---

## 5. 工程红线与测试计划

实施时须守住以下既有约束：
- `desktop/` 壳子不 `import` `src/` 业务代码、不直连 SQLite，全部走回环 HTTP；
- 根目录保持零生产 npm 依赖；
- `src/server/ai.js` 与 `src/server/search.js` 保持唯一外部请求出口，不触碰 `main.js` 的 5 行固定 stdout；
- 兼容非桌面端用户：命令行 `npm start` 启动的服务同样提供 `/api/usage` 与 `/api/usage/settings`。

建议新增测试（不修改既有测试）：
- `usage_daily` 建表、按日/按模块累加、`days` 查询及 `/api/reset` 不误清账本的单测；
- `search.setDailyBudget()` 热生效、设为 `0` 不限、超限拦截与非法参数返回 `400` 的单测；
- `ai.js` 各业务调用正确打上 `feature` 归因标签且不泄露敏感字段的单测。

---

## 6. 待组内确认事项

1. **桌面端入口**：采用左侧独立导航「用量与额度」（方案 A），还是并入「设置与诊断」（方案 B）？
2. **是否同时支持「每日 Token 软提醒上限」**：首期先只对博查做硬上限控制（Token 只做展示统计），还是也给 Token 加一个用户可配的提醒阈值？
3. **日切时区**：本机用量看板按用户操作系统本地日切，还是统一按北京时间（`Asia/Shanghai`）日切以与中转站积分对齐？
