# AI Watcher 桌面应用打包思路与维护指南（零硬编码版）

本文档记录 AI Watcher 跨平台桌面端应用（macOS / Windows）的**解耦打包思路、运行时契约、零硬编码约定与破坏性更新维护手册**。项目整体改造与中转站上线规划见 [项目改造与上线计划](PLAN-RELAY-AND-DESKTOP-RELEASE.md)。

---

## 1. 核心目标：为什么不能硬编码

AI Watcher 的大致目录骨架已定型（`src/`、`config/`、`extension/`），但内部算法、特征、提示词、数据库表和界面文案在迭代期仍会持续改动。如果打包层写死了文件清单或深度耦合内部模块，会导致每次改业务代码都要同步改桌面壳。

因此打包设计遵循一条铁律：**桌面壳只做「进程宿主 + 配置与托盘外壳」，把本地 Node.js 服务视为黑盒进程，构建阶段按顶层目录约定自动收集资源，零枚举、零内部耦合。**

---

## 2. 零硬编码的六项架构原则

### 2.1 黑盒进程边界（绝不 `import` 业务源码）

- 桌面壳放在独立顶层目录 `desktop/`，拥有独立的 `desktop/package.json`，不污染根目录的「零生产 npm 依赖」约束，也不会触发 `tests/server/llm-single-exit.test.js` 对 `src/` 目录的扫描。
- 桌面壳**严禁**在 Electron 主进程里 `import("../../src/...")`，也**严禁**直接用 SQLite 打开 `aiwatcher.db`、`mine.db` 或 `credentials.sqlite`。
- 桌面壳只通过子进程方式启动本地服务，借助 **Electron 35+ 内置 Node 22.14+**（原生支持 `node:sqlite`，满足项目 Node ≥22.13 基线），直接用 `ELECTRON_RUN_AS_NODE=1` 拉起 Electron 自身可执行文件执行 `src/server/main.js`：
  ```js
  spawn(process.execPath, [serverEntry, "--port", String(port), "--data-dir", userDataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", APP_ADMIN_TOKEN: adminToken },
    stdio: ["ignore", "pipe", "pipe"],
  });
  ```
- **好处**：免去下载、捆绑、维护 Windows/macOS 两套独立 Node 二进制的体积和版本漂移风险；`src/` 内部重构模块名、拆分文件、调整数据库表结构时，桌面壳一行代码不用改。

### 2.2 最小稳定运行契约（仅依赖 4 个接口）

桌面壳与本地 Node 后端之间只约定以下 **4 个长期稳定契约**：

| 契约项 | 约定内容 | 所在源码位置 |
| --- | --- | --- |
| **1. CLI 启动入口** | `node src/server/main.js --port <port> --data-dir <dir>` | `src/server/main.js` |
| **2. 优雅退出信号** | 接收 `SIGTERM`（或 `SIGINT`）后关闭 HTTP 服务与 SQLite 并退出 | `src/server/main.js` |
| **3. 就绪与状态检查** | `GET http://127.0.0.1:<port>/api/status` 返回服务存活与 `ai.mode` / `search.mode` | `src/server/app.js` |
| **4. 托管态配置热同步** | 启动时环境变量含 `APP_ADMIN_TOKEN` 时，支持 `POST /api/internal/runtime-config`（带 `X-AI-Watcher-Admin-Token`）动态注入当前模型/检索配置并触发 `refresh()` | `src/server/main.js` |

只要这 4 个外部契约不变，后端内部无论怎么修改分析核心、事实核验、专业视角、浏览分析或存储层，桌面壳都完全无感。

### 2.3 目录级整包收集（Convention over Enumeration）

打包配置（`electron-builder` 的 `extraResources`）**只声明顶层运行时目录，绝不逐个列举内部文件**：

| 打包进应用 `resources/runtime/` 的内容 | 来源 | 为什么这样收 |
| --- | --- | --- |
| `src/` | 仓库根目录 `src/` 整目录 | 无论新增/重构多少 `src/core/`、`src/server/`、`src/features/`、`src/adapters/` 子模块，自动随包带走 |
| `config/` | 仓库根目录 `config/` 整目录 | 无论增删多少 `fact-verification/`、`stream-analysis/` 规则 JSON，自动随包带走 |
| `package.json` | 仓库根目录 `package.json` | 保留 `"type": "module"` 声明，使 `ELECTRON_RUN_AS_NODE=1` 正确按 ESM 解析 `src/` |
| `extension/`（打包产出的可加载扩展） | 构建前执行根目录 `npm run prepare-extension` 生成的 `dist/extension/` | 复用仓库唯一的扩展构建入口（自动把 `src/adapters/bilibili/extract.js` 实文件写入，消除符号链接跨平台问题） |

**默认排除**（绝不打进用户安装包）：`data/`、`data-demo/`、`ignore/`、`fixtures/`、`tests/`、`docs/`、`relay/`、`desktop/`、`midterm-pre/`、`midterm-docs/`、`.git/`、`*.db*`、`.env*`。

### 2.4 单一真源（禁止多处手写同步）

所有容易漂移的元数据都由构建前置脚本（如 `desktop/scripts/prepare-build.mjs`）自动派生，不人工维护副本：
1. **版本号**：打包前从根目录 `package.json` 读取 `version` 动态写入构建配置（或 CLI 参数传入 `electron-builder`），不手工维护两份版本号。
2. **扩展产物**：打包脚本内部直接调用根仓库 `npm run prepare-extension` + `node tools/check-extension.mjs`，绝不在 `desktop/` 下复制第二份扩展构建脚本。
3. **默认中转站地址**：不写死在业务代码中，通过构建期环境变量 `AI_WATCHER_RELAY_URL` 生成 `desktop/runtime-defaults.json` 打入包内（且桌面端高级设置允许临时修改以便测试环境联调）。
4. **运行目录解析**：通过 `app.isPackaged` 统一封装 `resolveRuntimeRoot()`：
   - 开发态（`!app.isPackaged`）：直接指向仓库根目录（改完 `src/` 重启桌面壳即生效，零拷贝）。
   - 打包态（`app.isPackaged`）：指向 `path.join(process.resourcesPath, "runtime")`。

### 2.5 数据目录与只读安装目录分离

- 安装后的应用位于系统只读位置（macOS `/Applications/AI Watcher.app`、Windows `C:\Program Files\AI Watcher\`），不能往包内写数据库。
- 桌面壳启动 `main.js` 时必须显式传入 `--data-dir <app.getPath("userData")/data>`（应用名为 `AI Watcher`，用户数据目录名统一为 `AI-Watcher`）：
  - macOS：`~/Library/Application Support/AI-Watcher/data`
  - Windows：`%APPDATA%\AI-Watcher\data`
- 同步带来的两个关键保障：
  1. 升级覆盖安装新版桌面 App 时，用户历史浏览库（`aiwatcher.db`、`mine.db`）和加密凭据不会丢失。
  2. 固定的 `--data-dir` 路径保证 `credentials-store.js` 的钥匙串 scope 哈希不会漂移（同时桌面端自身配置使用 Electron `safeStorage` 存放在同级目录，与开发态仓库 `<repo>/data` 完全隔离，符合 `AGENTS.md` 数据隔离约束）。
- **扩展目录复制到用户数据目录（2026-12-08 已确认）**：Chrome 按绝对路径记住已解压扩展。包内路径不稳定：未签名的 macOS 应用从「下载」直接打开时会被系统放到随机临时路径运行（App Translocation），Windows 绿色 zip 换文件夹解压后路径也会变。因此用户实际加载的扩展固定放在 `<userData>/extension/`，包内 `runtime/extension/` 只作为复制源：
  1. **同步时机**：应用每次启动时检查，用户点击「打开扩展文件夹」前再检查一次。
  2. **版本比对**：比较包内与 `<userData>/extension/manifest.json` 的 `version`（版本号来自根目录 `package.json` 单一真源），目标不存在或版本不同才复制。
  3. **原子替换**：先完整复制到同级临时目录（如 `extension.tmp/`），校验 `manifest.json` 与 `extract.js` 存在后，把旧目录改名为备份，再把临时目录改名为 `extension/`，成功后删除备份。任一步失败则保留旧版扩展，并把失败原因写入诊断日志。
  4. **界面披露**：桌面端「浏览器扩展」页显示该目录的完整实际路径、扩展版本和同步结果（已同步 / 刚更新需「重新加载」/ 更新未完成），并提供「在访达（资源管理器）中显示」与「复制路径」。界面细节见 [桌面端 UI 推荐](DESKTOP-UI-DESIGN.md) 第 3.3 节。
  5. 用户只需加载一次该路径；升级 App 后在 `chrome://extensions` 点一下「重新加载」即可使用新版扩展。

### 2.6 构建期自动冒烟校验（Fail-Fast）

打包流水线末尾（打包生成解压目录后、生成最终安装包前）自动跑一次**打包态冒烟脚本**：
1. 检查 `runtime/package.json`、`runtime/src/server/main.js`、`runtime/config/`、`runtime/extension/manifest.json`、`runtime/extension/extract.js` 均存在。
2. 用 Electron 可执行文件以 `ELECTRON_RUN_AS_NODE=1` 拉起 `runtime/src/server/main.js --port 0 --data-dir <tmp>`（使用系统随机端口 + 临时目录，不触碰 3789 和真实 `data/`）。
3. 解析 stdout 5 行获取实际端口，请求 `GET /api/status` 验证返回 `200` 且 JSON 结构正常，再发 `SIGTERM` 验证 3 秒内以退出码 0 退出。

只要未来代码修改意外引入了漏打包的顶层目录、启动崩溃或契约破坏，**在构建安装包当场就会红灯拦截**，不会流出坏包。

---

## 3. 跨平台构建与分发流程

### 3.1 目录结构约定

```text
AI-watcher/
├── package.json                  # 主项目（零生产依赖，版本号真源）
├── src/                          # 主项目源码（整目录打入 runtime/src）
├── config/                       # 主项目配置（整目录打入 runtime/config）
├── extension/                    # 扩展源码（经 prepare-extension 产出 dist/extension）
├── relay/                        # 华为云中转站（独立部署，不打入桌面端）
└── desktop/                      # 桌面端外壳（独立 package.json，不进主项目依赖）
    ├── package.json              # 仅含 electron、electron-builder 等桌面构建依赖
    ├── electron-builder.yml      # 目录级 extraResources 声明（无文件硬编码）
    ├── scripts/
    │   ├── prepare-build.mjs     # 调 prepare-extension、校验扩展、注入版本号与默认地址
    │   └── smoke-packaged.mjs    # 打包后黑盒试启动冒烟校验
    └── src/
        ├── main.mjs              # Electron 主进程（单实例锁、托盘、子进程托管、safeStorage）
        ├── preload.mjs           # contextIsolation 最小安全桥接
        └── renderer/             # 极简控制窗（登录、模式分流、状态、扩展引导）
```

### 3.2 双端出包方式

| 平台 | 构建方式 | 产物形态 | 备注 |
| --- | --- | --- | --- |
| **macOS**（Apple Silicon / Intel） | 本机 Mac 或 GitHub Actions `macos-latest` | `.dmg`（可选 `.zip`） | 需明确目标架构（`arm64` / `x64` 或双架构包） |
| **Windows**（x64） | GitHub Actions `windows-latest`（Tag 触发自动发布到 GitHub Releases） | NSIS `.exe` 安装包 + 免安装便携 `.zip` | 便携 `.zip` 对校内无管理员权限的机房/演示电脑特别友好 |
| **浏览器扩展分发** | 随桌面包内置 + 同步提交 Edge 外接程序商店 | `dist/extension/` 目录 + 商店包 | Edge 商店免翻墙，Chrome 用户 10 秒拖入开发者模式即可 |

### 3.3 未签名放行兜底说明

若答辩/内测阶段暂不购买 Apple Developer（\$99/年）与 Windows EV 代码签名证书，发布页（GitHub Releases / 下载引导页）必须在顶部提供固定放行指引：
- **macOS**：首次打开若提示“已损坏”或“无法验证开发者”，可执行右键 → 打开，或在终端运行 `xattr -dr com.apple.quarantine "/Applications/AI Watcher.app"`。
- **Windows**：SmartScreen 弹窗点击「更多信息」→「仍要运行」。

---

## 4. 破坏性更新维护手册（遇到变化改哪里）

当未来仓库发生较大架构调整时，按此表逐项核对即可完成打包层适配，无需从头排查：

| 未来可能发生的破坏性变更 | 是否需要改打包层 | 需要修改的精确位置与做法 |
| --- | --- | --- |
| 在 `src/`、`config/`、`extension/` 内增删/重构文件 | **不需要** | 目录级自动收集 + 自动调用 `prepare-extension`，直接重新构建即可 |
| 升级 `aiwatcher.db` / `mine.db` 表结构或新增分析算法 | **不需要** | 桌面壳不接触业务数据库与分析逻辑 |
| **新增了新的顶层运行时目录**（例如根目录新增了 `assets/` 或 `prompts/` 且 `src/` 运行时要读它） | **需要（1 处）** | 在 `desktop/electron-builder.yml` 的 `extraResources` 中补加该顶层目录映射，并在 `smoke-packaged.mjs` 确认启动通过 |
| **根目录 `package.json` 破例引入了生产 `dependencies`**（出现根目录 `node_modules/`） | **需要（1 处）** | 在 `prepare-build.mjs` 增加 `npm ci --omit=dev`（或单独导出生产 `node_modules`），并将其加入 `extraResources` 映射到 `runtime/node_modules`（注意原生 C++ 插件需匹配目标平台/Electron ABI，尽量继续保持零生产依赖） |
| **主项目最低 Node.js 要求高于当前 Electron 内置 Node 版本** | **需要（1 处）** | 升级 `desktop/package.json` 中的 `electron` 主版本（查 Electron Release Notes 确认内置 Node 版本），重新跑 `smoke-packaged.mjs` |
| **改动 `src/server/main.js` 路径或 CLI 参数名**（如 `--port` / `--data-dir` 改名） | **需要（1 处）** | 更新 `desktop/src/main.mjs` 的子进程启动入口与参数拼接，以及 `smoke-packaged.mjs` |
| **改动默认服务端口（非 `3789`）** | **需要（2 处）** | 同步核对 `extension/manifest.json` + `extension/background.js` 与 `desktop/src/main.mjs` 默认端口配置 |
| **改动 `/api/status` 返回结构或 `/api/internal/runtime-config` 契约** | **需要（1 处）** | 同步更新 `desktop/src/main.mjs` 的健康检查判断与配置推送 payload，同时更新 [接口契约](CONTRACT.md) |
| **改动扩展生成逻辑**（不再通过 `npm run prepare-extension` 产出到 `dist/extension/`） | **需要（1 处）** | 更新 `desktop/scripts/prepare-build.mjs` 中调用扩展构建与读取产物的路径 |
| **中转站更换域名或新增必填接口字段** | **视情况** | 仅换域名：构建时改环境变量 `AI_WATCHER_RELAY_URL`（零代码改动）；改登录/额度接口字段：更新 `desktop/src/main.mjs` 中的中转站客户端模块 |
| **从「本地托管服务」改为「完全纯云端后端」** | 架构级变更 | 移除 `desktop/` 的子进程托管逻辑，改为直接指向远程 API（需同步重新评估隐私与 B 站数据外发边界） |

---

## 5. 发版前 5 分钟自检清单

每次发新版桌面安装包前，确认以下 5 项全绿：
1. 根目录 `npm run check`（全量单测 + 扩展静态校验）通过。
2. 构建环境变量 `AI_WATCHER_RELAY_URL` 已指向正式 HTTPS 域名（非 `localhost` / 非测试机）。
3. `desktop/scripts/smoke-packaged.mjs` 对打包产物试启动通过（`GET /api/status` 返回 200 且优雅退出码为 0）。
4. 实机检查安装包内不包含 `data/`、`.env`、任何 API Key 或开发机日志。
5. 在一台未安装 Node.js 的目标系统（或纯净环境）实测：安装启动 → 登录远程服务 → 拖入扩展目录 → 打开 B 站悬浮窗看到在线状态 → 切换 BYOK 与退出清理正常。
