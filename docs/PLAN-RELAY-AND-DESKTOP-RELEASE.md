# AI Watcher 项目改造与上线计划（远程中转站 + 桌面端 App 分流）

本文档综合近期架构讨论结论与上线约束，规划将 AI Watcher 从「命令行启动本地服务 + 扩展内配对录入 Key」演进为 **「跨平台桌面端 App（托管本地服务与配置分流）+ 华为云远程中转站（鉴权、计费、防刷、可切换 LLM Provider）+ 浏览器扩展（纯采集与展示）」** 的可发布形态。

打包层面的零硬编码原则与破坏性更新应对细则单列于 [桌面应用打包思路与维护指南](DESKTOP-PACKAGING-GUIDE.md)。

---

## 1. 改造目标与核心边界

### 1.1 改造后整体形态

1. **普通试用用户与评委（开箱即用）**：安装桌面端 App（macOS `.dmg` / Windows `.exe` 或绿色 `.zip`），通过「邀请码 + 账号密码」注册并登录远程服务，一键加载内置扩展目录即可在 B 站使用完整功能（推荐观察、事实核验、专业视角、浏览分析），无需自备 DeepSeek / 博查 API Key，也无需在终端里复制配对码。
2. **进阶用户与结题后长期可用（BYOK 兜底）**：在桌面端 App 中可随时切换为「自定义 API Key」模式，直连用户自己的 OpenAI 兼容模型端点与博查官方 API；即使后续关停华为云中转站，项目依然完整可用。
3. **开发者模式向后兼容**：保留根目录 `npm start`、`npm run demo`、`npm run check` 及全部既有单测与命令行配对流程，不破坏现有契约与自动化矩阵。

### 1.2 必须守住的现有仓库红线

实施以下所有改造时，必须严格遵守现有代码约束（以下均由仓库现有测试锁定）：

| 约束 | 锁定来源 | 本计划的规避方案 |
| --- | --- | --- |
| `src/` 下仅 `src/server/ai.js` 可含 `chat/completions`，仅 `src/server/search.js` 可含 `api.bocha.cn`，仅此两文件可调 `fetch` | `tests/server/llm-single-exit.test.js` | 中转站代码放独立顶层目录 `relay/`，桌面壳放独立顶层目录 `desktop/`，均不进入 `src/` |
| `credentials-store.js` 对 `service: "search"` 禁止写入 `baseUrl` | `tests/server/credentials-store.test.js` | 不改动 `credentials-store.js` 的写入规则；桌面端通过内存运行态覆盖层向 `main.js` 注入 `search.baseUrl` |
| `main.js` 启动时 stdout 必须严格输出 5 行固定字段 | `tests/server/seed.test.js` | 新增托管模式诊断日志只输出到 `stderr` 或经 HTTP 返回，不改动 stdout 5 行 |
| 根目录零生产 npm 依赖 | `AGENTS.md` / `package.json` | 根目录 `package.json` 不新增依赖；`relay/` 采用 Node.js ≥22.13 原生零依赖实现；`desktop/` 维护独立 `desktop/package.json` |
| 远程模型地址强制 HTTPS，且 `ai.js` 禁止重定向（`redirect: "error"`） | `src/server/model-endpoint.js` / `src/server/ai.js` | 华为云使用 Caddy 自动 TLS 暴露 `https://`，并对 `/v1/*` 禁用 301/302 重定向 |
| 密钥与用户浏览数据隔离、不得进 B 站 DOM / 扩展存储 / 业务库 / 日志 | `docs/CONTRACT.md` / `AGENTS.md` | 桌面端用 Electron `safeStorage` 存凭据，经本机回环内部接口同步至 `main.js` 内存，不落明文盘、不回显 |
| 测试由用户本人维护 | `AGENTS.md` | 实施阶段不擅自修改 `tests/`；新功能测试清单见第 8 节，由用户审核增补 |

---

## 2. 总体架构与数据流

```mermaid
flowchart LR
  subgraph Browser["浏览器（B 站网页）"]
    Ext["Chrome / Edge MV3 扩展\n纯采集 + 悬浮抽屉展示\n（设置页为只读状态卡）"]
  end

  subgraph LocalPC["用户本机（同机信任域）"]
    App["AI Watcher 桌面端 App\n（Electron 35+ 极简壳）\n登录 / 模式切换 / safeStorage"]
    Node["本地 Node.js 服务\n（黑盒托管 src/server/main.js）\n127.0.0.1:3789"]
    LocalDB[("用户数据目录\naiwatcher.db / mine.db\ncredentials.sqlite")]
    App -- "ELECTRON_RUN_AS_NODE=1\n+ APP_ADMIN_TOKEN" --> Node
    App -- "POST /api/internal/runtime-config\n（热切换配置）" --> Node
    Node --> LocalDB
  end

  subgraph Cloud["华为云 2C4G（HTTPS · Caddy）"]
    Relay["中转站 relay/\n鉴权 / 邀请码 / 积分预扣 / 熔断 / 管理"]
    RelayDB[("relay.db (SQLite WAL)\nusers / sessions / ledger / daily_usage")]
    Relay --> RelayDB
  end

  LLM["可配置上游 LLM Provider\n（DeepSeek / OpenAI 兼容）"]
  Bocha["博查 Web Search API\napi.bocha.cn"]

  Ext -- "127.0.0.1:3789\n采集与只读状态" --> Node
  App -- "注册 / 登录 / 查余额 / 管理员面板" --> Relay
  Node -- "模式 A：HTTPS + Bearer 用户 Token" --> Relay
  Node -- "模式 B（BYOK）：HTTPS + 用户自有 Key" --> LLM
  Node -- "模式 B（BYOK）：HTTPS + 用户自有 Key" --> Bocha
  Relay -- "替换为服务端 LLM_API_KEY" --> LLM
  Relay -- "替换为服务端 BOCHA_API_KEY" --> Bocha
```

核心分层决策：
- **配置收口到桌面 App**：用户只需在桌面 App 里切换「远程登录服务」或「自定义 API Key」。扩展不再承担登录、注册和双模式表单，桌面模式下仅展示只读状态卡并引导至桌面端，消除双入口配置冲突。
- **桌面壳与 Node 业务完全解耦**：桌面壳不 `import` 任何 `src/` 业务代码，也不直连业务 SQLite，通过黑盒进程 + 4 个稳定契约交互（详见 [打包指南](DESKTOP-PACKAGING-GUIDE.md)）。

---

## 3. 华为云远程中转站设计（`relay/`）

推荐放在独立顶层目录 `relay/`，采用 **Node.js ≥ 22.13 原生 ES Modules（`node:http` + `node:sqlite` + `node:crypto`）零第三方依赖**实现，内存占用约 40–60 MB，2C4G 机器余量极大且无依赖维护负担。

### 3.1 环境变量配置规范

所有敏感凭据、Provider 切换、计费系数与安全上限均通过环境变量注入（生产环境使用 `.env` + `chmod 600` 或 systemd `EnvironmentFile`），禁止写入代码库。

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `RELAY_PORT` | 否 | `8787` | 中转站内部监听端口（仅绑定 `127.0.0.1`，由 Caddy 反代对外提供 443 HTTPS） |
| `RELAY_DATA_DIR` | 否 | `./relay-data` | 存放 `relay.db` 与审计 JSONL 日志的目录 |
| `RELAY_INVITE_CODE` | **是** | 无 | 注册二级密码（固定邀请码）；缺失或为空拒绝启动 |
| `RELAY_ADMIN_USERNAME` | 否 | `admin` | 默认管理员用户名 |
| `RELAY_ADMIN_PASSWORD` | **是** | 无 | 默认管理员密码（建议 ≥12 位强密码）；缺失或弱于 8 位拒绝启动 |
| `LLM_PROVIDER` | **是** | `deepseek` | 当前上游提供商标识（如 `deepseek`、`qwen`、`zhipu`、`openai`、`custom`），用于日志归属与预设基址回退 |
| `LLM_BASE_URL` | 条件必填 | 按 `LLM_PROVIDER` 预设 | OpenAI 兼容基址（如 `https://api.deepseek.com/v1`）；`custom` 时必填 |
| `LLM_API_KEY` | **是** | 无 | 上游 LLM 真实 API Key，绝不打印或返回客户端 |
| `LLM_MODEL` | **是** | `deepseek-flash` | 上游强制使用的模型名（同时作为默认白名单） |
| `LLM_ALLOWED_MODELS` | 否 | 与 `LLM_MODEL` 相同 | 逗号分隔的允许模型白名单；未在名单内一律覆写或拒绝 |
| `LLM_TIMEOUT_MS` | 否 | `25000` | 单次上游 LLM 请求超时 |
| `LLM_STARTUP_CHECK_TIMEOUT_MS` | 否 | `15000` | 启动连通性自检超时 |
| `BOCHA_API_KEY` | **是** | 无 | 博查官方真实 API Key |
| `BOCHA_BASE_URL` | 否 | `https://api.bocha.cn/v1/web-search` | 博查上游地址（支持测试桩覆盖） |
| `BOCHA_STARTUP_CHECK` | 否 | `0` | 是否在启动时真实请求一次博查（默认关闭，仅做非空与地址校验，避免开发期重启白耗博查额度；上线首次可手动置 `1` 验通） |
| `COST_LLM_CREDITS` | 否 | `0.1` | 单次 LLM 调用消耗积分（内部换算为 `1` 十分之一积分整数） |
| `COST_BOCHA_CREDITS` | 否 | `0.3` | 单次博查检索消耗积分（内部换算为 `3` 十分之一积分整数） |
| `DEFAULT_DAILY_CREDITS` | 否 | `100` | 单用户每日默认积分上限（内部换算为 `1000` 单位） |
| `GLOBAL_DAILY_CREDITS_CAP` | 否 | `2000` | 全站每日总积分硬熔断上限（防多号协同刷爆账单） |
| `QUOTA_TIMEZONE` | 否 | `Asia/Shanghai` | 每日额度重置时区（按北京时间 00:00 清零） |
| `RELAY_MAX_TOKENS_CAP` | 否 | `25000` | 客户端显式传入 `max_tokens` 时的宽松上限；未传时原样不填充（沿用上游模型默认上限，避免截断合法 JSON 或触发模型上限 400） |
| `RELAY_MAX_BODY_BYTES` | 否 | `1048576` | LLM 请求体最大字节数（1 MB，覆盖长字幕/多来源核验/专业视角等大请求，同时拦截恶意超大包） |
| `RELAY_MAX_INPUT_CHARS` | 否 | `300000` | 单次 LLM 请求 `messages` 合计字符硬上限（30 万字，避免截断正常业务请求） |
| `RELAY_LOGIN_FAIL_LIMIT` | 否 | `5` | 同一用户名连续输错密码的冷却阈值（按账号锁定，不封校园网出口 IP） |
| `RELAY_INVITE_FAIL_LIMIT_PER_IP` | 否 | `30` | 单 IP 在 10 分钟内**仅统计邀请码错误**的冷却阈值（校园网内测期可调高，正常注册成功不计数） |
| `RELAY_USER_RPM_LLM` | 否 | `30` | 单用户每分钟 LLM 请求上限（按 `user_id` 计，与 IP 无关） |
| `RELAY_USER_RPM_BOCHA` | 否 | `15` | 单用户每分钟博查请求上限（按 `user_id` 计，与 IP 无关） |
| `RELAY_TOKEN_TTL_DAYS` | 否 | `30` | 登录 Token 有效期（天） |

### 3.2 启动期强制连通性自检（Fail-Fast）

中转站启动顺序严格如下，**任意一步失败立即以非零退出码（`process.exit(1)`）退出，不监听业务端口**：

1. **环境变量与安全校验**：校验 `RELAY_INVITE_CODE`、`RELAY_ADMIN_PASSWORD`（≥8 位）、`LLM_API_KEY`、`BOCHA_API_KEY`、`LLM_BASE_URL`（非本机必须 `https://`）、计费参数（正数且可精确转为 0.1 整数倍）。
2. **SQLite 初始化与管理员幂等初始化**：打开 `relay.db`（WAL 模式），建表；使用 `crypto.scrypt`（随机 salt）幂等创建或同步 `RELAY_ADMIN_USERNAME` 的管理员账号（`role = 'admin'`），确保开箱即可登录管理。
3. **LLM Provider 连通性自检（强制）**：
   - 使用当前 `LLM_BASE_URL` + `LLM_MODEL` + `LLM_API_KEY` 发送一次极短探测请求（`messages: [{ role: "user", content: "Reply with OK" }]`，`max_tokens: 8`，`temperature: 0`，`stream: false`，`redirect: "error"`，超时 `LLM_STARTUP_CHECK_TIMEOUT_MS`）。
   - 校验条件：HTTP 200 且返回结构包含合法的 `choices[0].message.content` 字符串。
   - 若失败（401/403 密钥错、404 端点路径错、400 模型名不支持、超时、断网、响应格式非 OpenAI 兼容），打印脱敏诊断日志（仅含 provider、脱敏 host、model、HTTP 状态码与错误原因，**绝不打印 Key**），立刻 `process.exit(1)`。
   - 运维配套：systemd 配置 `Restart=on-failure`、`RestartSec=10`、`StartLimitIntervalSec=120`、`StartLimitBurst=3`，防止配置错误时无限秒级重启打爆上游。
4. **自检通过后才监听 `127.0.0.1:${RELAY_PORT}`** 并打印就绪摘要。

### 3.3 账户、邀请码与默认管理员机制

1. **禁止匿名调用**：除 `/health`（只返回 `{ ok: true }`，不含敏感信息）、`/v1/auth/register`、`/v1/auth/login` 外，所有 `/v1/*` 业务与管理路由均强校验 `Authorization: Bearer <token>`；Token 数据库仅存 `sha256(token)`，支持过期与撤销。
2. **注册 + 固定邀请码（二级密码）**：
   - `POST /v1/auth/register` 参数：`{ username, password, invite_code }`。
   - 邀请码校验使用 `crypto.timingSafeEqual` 对等长 SHA-256 摘要做常量时间比对，避免时序泄露。
   - 用户名规范：`^[a-zA-Z0-9_-]{3,32}$`（大小写不敏感唯一）；密码长度 ≥8 位，使用 `scrypt` + 16 字节随机 salt 存储。
   - 禁止注册与 `RELAY_ADMIN_USERNAME` 同名的账号。
   - **校园网友好型防爆破（避免共享 NAT 出口 IP 误伤同学）**：
     - 校园网内多名同学通常共享同一个公网出口 IP（CGNAT），**绝不使用「按 IP 限制总请求数」或「一人输错全 IP 封禁」**的粗暴策略，改为四层精细化防护：
       1. **只计失败，不计成功**：注册/登录输入正确时不累加任何失败计数；同一校园网出口下 50 名同学同分钟正常注册或登录全部放行。
       2. **登录防爆破按「用户名」维度冷却**：同一 `username` 连续输错密码达到 `RELAY_LOGIN_FAIL_LIMIT`（默认 5 次）仅冷却该账号（如 1 分钟 → 5 分钟，登录成功即清零），完全不影响同 IP 下其他同学。
       3. **注册邀请码防爆破仅统计「错误邀请码次数」**：建议使用 12–16 位高熵邀请码；每次错码/错密响应附带 `300ms` 轻量延迟（人类无感，脚本爆破吞吐骤降）；仅当同一 IP（由 Caddy 透传 `X-Real-IP`）在 10 分钟内**连续输错邀请码**达 `RELAY_INVITE_FAIL_LIMIT_PER_IP`（默认 30 次，可按需调宽至 60+）时，才对该 IP 的 `/v1/auth/register` 临时冷却 3 分钟，且**绝不影响已注册同学的登录与 LLM/博查正常调用**。
       4. **业务额度与 RPM 完全绑定 `user_id`**：登录后所有 `/v1/chat/completions` 与 `/v1/web-search` 请求的频控与 100 积分日限额均按登录账号独立核算，与 IP 完全解耦。
3. **默认管理员角色与消耗查看**：
   - 管理员通过同一个 `POST /v1/auth/login` 登录，拿到带 `role: "admin"` 权限的 Token。
   - 管理员同样计入消耗账本（可配置较高日限额或与普通用户统一核算，防止管理员账号泄露后无上限透支）。
   - 提供只读监控与应急管控接口（均校验 `role === 'admin'`，普通用户访问一律 `403`）：
     - `GET /v1/admin/overview?date=YYYY-MM-DD`：全站今日/历史消耗总览（总积分、全站硬顶余量、活跃用户数、LLM/博查总次数、累计 token 数、当前 LLM Provider 与模型名）。
     - `GET /v1/admin/users?date=YYYY-MM-DD`：各用户消耗明细列表（用户名、角色、状态、今日已用积分 / 日限额、今日 LLM 次数、今日博查次数、累计总积分、累计 prompt/completion tokens、最近调用时间）。
     - `PATCH /v1/admin/users/:username`：支持管理员应急停用/启用某个账号（`disabled: true/false`）或单独调整某用户 `daily_credits_limit`（例如答辩给评委账号临时提额，或一键封禁异常刷量账号）。
   - **可视化查看入口**：在中转站内提供一个极简零依赖静态页面 `/admin`（不内置凭据，打开后输入管理员账号密码登录并在内存保存 session token），无需部署前端构建工具即可在浏览器直接查看各用户消耗报表和一键停用异常账号。

### 3.4 Token / 积分防刷与精确止损机制（核心风控）

#### 1. 整数记账防浮点误差
- 内部记账单位定义为 **1 积分 = 10 units**（整数 `INTEGER` 存储）：
  - LLM 一次调用 = `1 unit`（0.1 积分）
  - 博查一次调用 = `3 units`（0.3 积分）
  - 单用户每日限额 = `1000 units`（100.0 积分）
  - 全站每日总硬顶 = `20000 units`（2000.0 积分）
- 彻底避免 JS 浮点数 `0.1 + 0.2 = 0.30000000000000004` 导致边界误判。对外展示统一格式化为保留 1 位小数的积分值。

#### 2. 原子预扣（Reserve-Before-Forward）防并发穿透
为杜绝并发请求同时通过余额检查把单日限额刷穿，所有代理转发严格执行 **「事务预扣 → 上游请求 → 结算或回滚」** 三步：

```mermaid
sequenceDiagram
  participant C as 客户端 (本地 Node)
  participant R as 华为云中转站
  participant DB as relay.db (SQLite WAL)
  participant U as 上游 (LLM / 博查)

  C->>R: POST /v1/chat/completions 或 /v1/web-search (Bearer Token)
  R->>R: 1. 鉴权 + 参数白名单/体积/RPM 校验
  R->>DB: 2. BEGIN IMMEDIATE 事务<br/>校验 账号未禁用 + 用户日额 + 全站日硬顶<br/>原子写入 daily_usage += cost & ledger(status=pending)
  alt 任一超限
    DB-->>R: ROLLBACK
    R-->>C: 403 quota_exhausted / 429 rate_limited
  else 预扣成功
    DB-->>R: COMMIT
    R->>U: 3. 替换真实上游 Key 并转发（设硬超时）
    alt 上游返回 2xx
      U-->>R: 200 + 响应体（含 usage）
      R->>DB: 4. ledger 标记 settled，记录 prompt/completion tokens 与耗时
      R-->>C: 200 原样透传响应体
    else 上游网络失败 / 超时 / 5xx（确定未成功消费或服务故障）
      R->>DB: 4. 事务回滚 daily_usage -= cost，ledger 标记 refunded
      R-->>C: 502 / 504 upstream_error
    else 上游返回 4xx（非法输入、密钥失效、欠费或限流）
      R->>DB: 4. 事务回滚 daily_usage -= cost，ledger 标记 refunded
      R-->>C: 400/429/502 自有错误码（invalid_request / upstream_rate_limited / upstream_quota 等），不透传上游 body
    end
  end
```

#### 3. 防止「0.1 积分被恶意滥用」且不截断正常请求的四道护栏
在确保 AI Watcher 正常长字幕核验、多来源立场对比与专业视角请求**绝不被误截断**的前提下，设置宽松但有底线的四道保护：
1. **宽松的输入体积与字符底线**：LLM 请求体上限默认为 **`1 MB`（`1,048,576` 字节）**，`messages` 总字符上限默认为 **`300,000` 字**（UTF-8 中文约 1 字 = 3 字节，1 MB 与 30 万字互相匹配，远高于当前业务单次最大输入，只拦截恶意发几 MB 垃圾包的内存/带宽攻击）。
2. **输出长度透传 + 宽松上限 + 禁流式**：
   - 客户端**未传 `max_tokens`** 时（`src/server/ai.js` 大多数接口如此），中转站**不强行压低或补写固定值**，交由上游模型默认上限处理（避免截断合法 JSON，也避免填入超过某模型上限的值触发 400）。
   - 客户端**显式传入 `max_tokens`** 时，仅当超过 `RELAY_MAX_TOKENS_CAP`（默认 `25000`，环境变量可调）时才拒绝或钳制。
   - 强制 `stream = false`（AI Watcher 全部非流式，确保稳定拿到 `usage` 且不耗尽连接）。
3. **模型白名单锁死**：无论客户端传什么 `model`，中转站只放行 `LLM_ALLOWED_MODELS` 中的模型，否则强制覆写为 `LLM_MODEL`（或直接 400 拒绝），确保实际计费模型完全由服务端环境变量控制。
4. **单用户 + 全站双层日限额 + 按账号 RPM + Token 审计**：
   - 用户日限额（默认 100 积分/天）：按北京时间自然日清零，仅绑定 `user_id`。
   - 全站日硬熔断（默认 2000 积分/天）：即使出现邀请码泄露、注册几十个账号，单日经济损失也被物理锁死。
   - 单用户 RPM 限流（LLM 30 次/分、博查 15 次/分，按 `user_id` 计）：防止客户端异常死循环在几秒内耗尽额度。
   - `/admin` 面板同步展示各用户的累计 `prompt_tokens` / `completion_tokens`，若有人用 0.1 积分恶意刷超高 token，管理员一眼可识别并一键停用该账号。

#### 4. 隐私与审计日志边界
- 数据库 `usage_ledger` 表仅记录：`id, day, user_id, route, cost_units, status, http_status, latency_ms, provider, model, prompt_tokens, completion_tokens, total_tokens, created_at`。
- **不存储用户的请求明文（B 站视频标题、字幕、目标文本、检索关键词）与响应明文**，既节省磁盘，也守住课程项目的隐私合规边界。

### 3.5 中转站 HTTP 接口清单

| 路由 | 鉴权 | 功能 | 状态码与本地兼容 |
| --- | --- | --- | --- |
| `GET /health` | 无 | 存活探针 | `200 { ok: true }` |
| `POST /v1/auth/register` | 无（需邀请码） | 用户注册（校验 `invite_code`） | `201` / `400` / `403 invalid_invite_code` / `409 username_taken` / `429` |
| `POST /v1/auth/login` | 无 | 登录换取 Bearer Token | `200 { token, expires_at, user: { username, role, daily_limit, used_today, remaining_today } }` / `401` / `403 user_disabled` / `429` |
| `POST /v1/auth/logout` | User Token | 注销当前 Token | `200 { ok: true }` |
| `GET /v1/me` | User Token | 查询当前账号、角色、今日已用/剩余积分、LLM 与博查今日调用次数、服务端当前模型名 | `200` / `401` |
| `POST /v1/chat/completions` | User Token | OpenAI 兼容对话补全代理（预扣 0.1 积分，透传 `usage`） | `200` / `401` / `403 quota_exhausted` / `429 rate_limited` / `413 payload_too_large` / `502` |
| `POST /v1/web-search` | User Token | 博查检索代理（预扣 0.3 积分，原样透传博查 JSON） | `200` / `401`（映射 `auth_failed`）/ `403`（映射 `quota_exhausted`）/ `429`（映射 `rate_limited`）/ `502` |
| `GET /v1/admin/overview` | Admin Token | 全站消耗与硬顶余量总览 | `200` / `401` / `403` |
| `GET /v1/admin/users` | Admin Token | 各用户今日与累计消耗列表 | `200` / `401` / `403` |
| `PATCH /v1/admin/users/:username` | Admin Token | 启用/停用用户、调整用户日限额 | `200` / `400` / `404` |
| `GET /admin` | 页面内登录 | 轻量管理员消耗监控页（纯原生 HTML+JS） | `200` |

> **关键对齐细节**：`ai.js` 的连通性自检（`testConnection`）会发一次 `POST /v1/chat/completions`，`search.js` 收到 `401 / 403 / 429` 会自动触发既有 `failureReason()`（`auth_failed` / `quota_exhausted` / `rate_limited`）与熔断器，无需重写上游错误处理逻辑。

---

## 4. 本地 Node 服务与浏览器扩展的克制改造

原则：**改动极小、零破坏性、100% 通过现有单测与静态检查**。

### 4.1 `src/server/search.js`（约 20–30 行增量修改）

- **现状**：第 17 行写死 `const BOCHA_URL = "https://api.bocha.cn/v1/web-search"`，第 178 行直接请求 `BOCHA_URL`；`readKey()` 只读 `config?.key`。
- **改造**：
  - 增加辅助规范化函数 `normaliseSearchEndpoint(value)`（复用与 `model-endpoint.js` 同等严格的安全规则：仅允许 `https:` 或回环 `http:`，拒绝内嵌凭据、query 与 fragment，并保留 `BANNED_BASE_HOST` 校验）。
  - `readKey()` 同步读取 `config?.baseUrl`：若为空则回退官方 `BOCHA_URL`；若不合法则置为 `disabled`（`bad_base_url`）。
  - 缓存键隔离：`const key = sha1(provider + "|" + query)` 不变（检索结果都是公开网页，无需按中转站区分），但在 `fetchJson(requestUrl, ...)` 时附带 `redirect: "error"`，防止代理误重定向泄露 Token。
  - **测试兼容性**：不传入 `baseUrl` 时行为与改造前逐字节一致；`api.bocha.cn` 依然只出现在 `src/server/search.js`，100% 兼容 `llm-single-exit.test.js` 与全部 `search.test.js`。

### 4.2 `src/server/main.js`（新增桌面托管运行态配置层）

- **现状**：`readModelConfig` 与 `readSearchConfig` 直接调用 `credentialStore.read({ service })`。
- **改造**：
  - 读取环境变量 `APP_ADMIN_TOKEN`（仅当由桌面 App 启动时注入 32 字节随机串；命令行 `npm start` 时未设置，整个托管逻辑完全不激活）。
  - 当 `APP_ADMIN_TOKEN` 存在时：
    1. 开放仅限本机回环访问的内部路由 `POST /api/internal/runtime-config`（必须校验 `X-AI-Watcher-Admin-Token`，使用 `timingSafeEqual` 比较；拒绝任何带 `Origin` 头来自浏览器的跨域请求，阻断网页/扩展访问）。
    2. 接收桌面端推送的生效配置（存于 `main.js` 进程内存对象 `runtimeOverride`，**绝不写磁盘、绝不进日志、绝不回显**）：
       ```json
       {
         "mode": "relay | byok | offline",
         "model": { "baseUrl": "https://relay.example.com/v1", "model": "deepseek-flash", "key": "<token-or-key>" },
         "search": { "baseUrl": "https://relay.example.com/v1/web-search", "key": "<token-or-key>" },
         "account": { "username": "alice", "role": "user" }
       }
       ```
    3. 收到更新后立即调用 `await ai.refresh()` 与 `await search?.refresh?.()`，实现**毫秒级热切换，不重启本地服务、不中断扩展连接**。
    4. `readModelConfig()` / `readSearchConfig()` 在托管模式下优先读取内存 `runtimeOverride`（`mode === "offline"` 时返回 `null`，自然降级）；非托管模式下 100% 走原有 `credentialStore.read()`。
    5. `credentialStatus()` 在托管模式下准确反映 `runtimeOverride` 的配置状态，并在 `/api/status` 与 `/api/local-credentials` 的 `status` 响应中兼容增补只读元信息字段：
       - `managed_by_app: true | false`
       - `runtime_mode: "relay" | "byok" | "offline" | "local_credentials"`
    6. **stdout 红线**：不增改启动时那 5 行 `console.log`，确保 `tests/server/seed.test.js` 100% 通过。

### 4.3 `extension/service-settings.html` 与 `extension/service-settings.js`（最小化改造）

遵循 [前端设计规范](FRONTEND_DESIGN_SYSTEM.md)（克制清晰、动作明确、避免术语堆叠）：
- 请求 `/api/local-credentials` 的 `status` 时检查 `managed_by_app === true`：
  - **桌面 App 模式（`managed_by_app === true`）**：隐藏配对表单和 Key 编辑表单，展示一张只读「服务连接状态」卡片：
    - 当前模式（如「远程账号服务」或「自定义 API Key」或「未配置 / 离线分析」）
    - 模型服务与来源检索各自的连接状态（已连接 / 未配置 / 不可用）
    - 清晰操作引导：「服务连接与账号切换由 AI Watcher 桌面端统一管理，请在桌面应用或系统托盘中修改。」
    - 保留「重新读取状态」按钮，确保在桌面端切换后可手动刷新确认。
  - **纯命令行模式（`managed_by_app !== true`）**：100% 保持现有配对码 + 隔离输入表单行为不变。
- `tools/check-extension.mjs` 静态检查项全部保持通过。

---

## 5. 桌面端 App 设计（`desktop/`，零硬编码）

桌面端放在独立顶层目录 `desktop/`（拥有独立 `desktop/package.json`），选用 **Electron 35+**（内置 Node 22.14+，自带 `node:sqlite`，免单独分发 Node 二进制）。

> 详细的“零硬编码打包原则、目录收集规范、进程契约与破坏性更新排查手册”见 [桌面应用打包思路与维护指南](DESKTOP-PACKAGING-GUIDE.md)。

### 5.1 桌面端职责清单

1. **托管本地服务子进程**：
   - 使用 `app.requestSingleInstanceLock()` 单实例锁，防止重复启动抢占 `3789` 端口。
   - 以 `ELECTRON_RUN_AS_NODE=1` 拉起资源目录内的 `src/server/main.js`，强制传入 `--data-dir <系统用户数据目录>`（macOS: `~/Library/Application Support/AI-Watcher`，Windows: `%APPDATA%\AI-Watcher`）及随机生成的 `APP_ADMIN_TOKEN`。
   - 监听端口冲突（如用户同时跑了开发态 `npm start`）：给出明确可读提示（“3789 端口已被其他进程占用”），不强杀用户进程、不静默接管。
   - 应用退出时向子进程发送 `SIGTERM`，等待优雅关闭（超时 5 秒再兜底退出），防止 SQLite WAL 损坏。
2. **统一配置分流与加密持久化**：
   - 使用 Electron 内置 `safeStorage`（底层走 macOS Keychain / Windows DPAPI）加密保存两套配置状态，配置文件落在系统用户数据目录（与业务库同级、不进入安装目录）：
     - **模式 A（远程账号服务）**：支持在桌面端注册（账号 + 密码 + 邀请码）、登录、登出；显示用户名、今日已用/剩余积分（调 `GET /v1/me`）；如果是管理员账号，额外提供「打开消耗管理页」快捷入口（用系统浏览器打开 `https://<域名>/admin`）。
     - **模式 B（自定义 API Key · BYOK）**：填写模型基址（默认 `https://api.deepseek.com`）、模型名（默认 `deepseek-flash`）、模型 Key 与博查 Key，支持一键「测试连接」。
     - **离线模式**：未登录且未填 Key 时，正常启动本地服务，仅用本地关键词与统计能力。
   - 每次启动就绪或配置变更时，通过 `POST http://127.0.0.1:3789/api/internal/runtime-config` 热同步给本地服务。
3. **系统托盘 + 极简控制窗**（对齐 [前端设计规范](FRONTEND_DESIGN_SYSTEM.md) 配色 `#EEF5FF` / `#F6F8FA` / `#172136` / `#2550AA`）：
   - 托盘常驻：关闭窗口默认最小化到托盘，托盘菜单提供「打开主界面」「服务状态（运行中/异常）」「重启本地服务」「打开扩展安装目录」「打开 B 站」「退出」。
   - 内置扩展一键引导：点击「打开扩展安装目录」直接呼出 Finder / 资源管理器定位到复制到用户数据目录的扩展文件夹 `<userData>/extension/`（2026-12-08 已确认，启动时按版本号同步，规则见[打包指南](DESKTOP-PACKAGING-GUIDE.md)第 2.5 节），主界面显示该文件夹完整路径与扩展版本，并附 3 步加载图文指引（打开 `chrome://extensions` → 开启开发者模式 → 拖入该目录）。
4. **零硬编码配置**：
   - 默认中转站地址不写死在业务源码里，而是通过构建期注入的 `desktop/runtime-defaults.json`（由构建环境变量 `AI_WATCHER_RELAY_URL` 生成，并允许高级设置里临时覆盖用于测试环境联调）。
   - 版本号自动读取根目录 `package.json` 的 `version`。

---

## 6. 华为云部署与域名 HTTPS 上线方案

### 6.1 前置检查（务必最先确认，避免卡在工期上）

- **域名与 ICP 备案**：华为云大陆节点开放 80/443 端口绑定域名**必须已完成 ICP 备案**（新备案通常需 7–14 天）。
  - 若已有已备案域名：直接解析一个子域名（如 `api.yourdomain.com`）到华为云公网 IP。
  - 若尚无已备案域名且工期紧张：优先使用境外轻量节点（如香港/新加坡，免 ICP 备案）或团队成员已有已备案二级域名。
- **华为云安全组**：入方向仅放行 `22`（建议限源 IP）、`80`（仅用于 ACME 证书验证）、`443`（HTTPS）；**不要对外暴露 `8787` 端口**。

### 6.2 推荐部署拓扑（2C4G 极简稳定版）

1. **运行时**：安装 Node.js 22 LTS（≥22.13，与仓库兼容性基线一致）。
2. **进程守护**：使用 `systemd` 托管 `relay/src/main.js`：
   - 专用低权限系统用户（如 `aiwatcher-relay`）运行。
   - `EnvironmentFile=/etc/ai-watcher-relay/relay.env`（权限 `600`，仅 root 与该用户可读）。
   - `Restart=on-failure`、`RestartSec=10`、`StartLimitBurst=3`（配合启动连通性自检，防止错误配置无限重启）。
3. **反向代理与自动 HTTPS（Caddy）**：
   - Caddy 自动申请并续期 Let's Encrypt 证书。
   - 关键配置：直接将 `https://api.yourdomain.com` 反代到 `http://127.0.0.1:8787`，透传 `X-Real-IP`，**不配置任何对 `/v1/*` 的 301/302 路径规范化跳转**（防止触发本地 `ai.js` 的 `redirect: "error"`）。
4. **数据备份与巡检**：
   - 每日定时任务（`relay/deploy/backup.sh` + `ai-watcher-relay-backup.timer`，每日 04:30）对 `relay.db` 执行 SQLite 在线备份（`.backup`），保留最近 7 天（已实现，见 [relay 说明](../relay/README.md)）。
   - 管理员每日抽查 `/admin` 面板的全站积分消耗与异常高消耗用户。

---

## 7. 分阶段改造与上线排期（建议 10–12 天节奏）

| 阶段 | 时间 | 核心交付 | 验收里程碑 |
| --- | --- | --- | --- |
| **Phase 0：环境与域名准备** | Day 1 | 确认华为云公网 IP、已备案域名（或境外节点）、安全组、DeepSeek 与博查 Key 余额检查 | 域名 A 记录生效，SSH 与 Node 22.13+ 就绪 |
| **Phase 1：华为云中转站开发与本地验证** | Day 2–4 | 实现 `relay/`（鉴权、邀请码、默认管理员、SQLite 原子积分预扣、LLM Provider 环境变量 + 启动自检、博查转发、`/admin` 面板） | 启动自检通/不通均按预期放行或退出；并发压测不穿透 100 积分日限额；管理员可查看各用户消耗 |
| **Phase 2：中转站上线华为云** | Day 5 | 配置 Caddy HTTPS + systemd + `.env`；真机验证外网 HTTPS 访问与断网/超额降级 | 用 `curl` 验证注册、登录、`/v1/chat/completions`、`/v1/web-search`（无 301/302 跳转）、`/admin` 页面正常 |
| **Phase 3：本地服务端与扩展克制改造** | Day 6–7 | `src/server/search.js` 支持可选 `baseUrl`；`src/server/main.js` 新增托管态 `runtime-config` 热同步与状态字段；`service-settings` 支持只读托管态 | 根目录 `npm run check`（全部既有单测 + 扩展静态检查）100% 通过；命令行模式与托管模式均验证通过 |
| **Phase 4：桌面端 App 壳与零硬编码打包** | Day 8–10 | 实现 `desktop/`（Electron 35+ 托盘、黑盒托管 `main.js`、登录/BYOK 分流、`safeStorage`、内置扩展引导、自动打包与自检脚本） | macOS `.dmg` 本地出包并实测；配置 GitHub Actions `windows-latest` 自动打 `.exe` / `.zip` |
| **Phase 5：双端联调与真实 B 站验收** | Day 11–12 | 在干净的 macOS 与 Windows 机器上（未装 Node.js）完整走通安装 → 放行 → 注册登录 → 加载扩展 → 刷 B 站触发核验/推荐 → 切换 BYOK → 管理员查看消耗 | 全流程闭环无报错；准备下载页与未签名放行说明、发给内测/评委的测试邀请码 |

---

## 8. 测试与上线验收清单

### 8.1 既有回归检查（必过）
- `npm run check`（全量单测 + `tools/check-extension.mjs`，特别是 `llm-single-exit.test.js`、`credentials-store.test.js`、`seed.test.js`）
- `npm run test:compat`（跨平台扩展打包与服务读写）
- 隔离 Chrome 验收：`node tools/e2e/verify-check.mjs` 与 `node tools/e2e/acceptance.mjs`

### 8.2 建议由用户本人审核增补的测试用例（遵守 AGENTS.md 测试维护分工）
以下新行为建议由用户补充或授权写入对应测试目录（Agent 不直接修改 `tests/`）：
1. **中转站单测（建议放 `relay/tests/`，与主仓库 `tests/` 隔离）**：
   - 未注册/无 Token 调用 `/v1/chat/completions` 与 `/v1/web-search` 一律 401。
   - 错误邀请码注册被拒（403），正确邀请码注册成功，重复用户名 409。
   - 启动时 LLM 连通性测试失败（401 / 超时 / 非法 JSON）拒绝启动（非零退出码）；更换 `LLM_PROVIDER` / `LLM_BASE_URL` / `LLM_MODEL` 后正常通过并转发到目标 Provider。
   - 积分计费精度与硬熔断：LLM 扣 `0.1`、博查扣 `0.3`；并发 20 个请求撞击余额临界点时**绝不超扣**；触达个人 `100` 积分或全站总限额返回 `403`。
   - 上游 5xx / 超时自动回滚预扣积分；超长 body 返回 `413`；`max_tokens` 与 `stream` 被强制钳制。
   - 管理员登录可查询各用户今日/累计积分、LLM/博查次数与 token 用量，普通用户访问 `/v1/admin/*` 返回 `403`。
2. **主仓库可选增补测试（由用户决定是否加入 `tests/server/`）**：
   - `search.js`：`resolveConfig()` 返回自定义 HTTPS `baseUrl` 时发往该地址，返回 `http://` 远程地址时降级拒绝，不返回 `baseUrl` 时仍走官方博查地址。
   - `main.js`：带 `APP_ADMIN_TOKEN` 时 `/api/internal/runtime-config` 热更新立即生效且拒绝错令牌与浏览器跨域请求；不带该环境变量时端点不存在且 stdout 仍为 5 行。

### 8.3 风险与应急预案

| 风险 | 预防措施 | 应急动作 |
| --- | --- | --- |
| 邀请码外泄导致大量注册 | 全站每日总积分硬顶（`GLOBAL_DAILY_CREDITS_CAP`）+ 单用户 RPM | 修改服务器 `RELAY_INVITE_CODE` 并重启中转站；管理员在 `/admin` 停用异常账号 |
| 单次调用被构造超长输入刷高额 LLM 费 | 1 MB 请求体上限 + 30 万字上限 + `max_tokens<=25000` + 模型白名单 + 全站硬顶 | 查看 `/admin` 的 token 用量排行，发现异常账号立即停用，必要时通过环境变量收紧上限 |
| 校园网共享 NAT 出口 IP 导致误伤 | 只计失败不计成功；登录按用户名锁定；注册仅计错码次数且放宽 IP 阈值；业务限流只绑 `user_id` | 调高 `RELAY_INVITE_FAIL_LIMIT_PER_IP` 环境变量即可放宽，正常已注册用户完全不受影响 |
| DeepSeek 官方临时故障或限流 | LLM Provider 完全环境变量化 + 启动自检 | 修改 `.env` 的 `LLM_PROVIDER` / `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 切至备用 OpenAI 兼容商并重启，客户端零改动 |
| macOS Gatekeeper / Windows SmartScreen 拦截未签名安装包 | 下载页置顶图文放行说明（Mac 右键打开或 `xattr -dr com.apple.quarantine`；Win 点「更多信息 → 仍要运行」） | 同步保留 Edge 外接程序商店审核与纯 `npm start` 源码启动兜底 |
| 华为云服务答辩后停机 | 桌面端保留「自定义 API Key（BYOK）」模式与无 Key 离线降级模式 | 用户切到 BYOK 模式即可继续永久使用 |
