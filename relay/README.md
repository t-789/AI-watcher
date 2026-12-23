# AI Watcher 远程中转站（`relay/`）

零第三方依赖的 Node.js ≥22.13 ESM 服务，负责统一鉴权、邀请码注册、整数单位积分原子预扣/结算/回滚、校园网友好型限流以及上游 LLM、博查和可选的 DeepSeek Search 代理。

## 快速本地启动

1. 复制 `.env.example` 为 `.env` 并填写 `RELAY_INVITE_CODE`、`RELAY_ADMIN_PASSWORD`、`LLM_API_KEY`、`BOCHA_API_KEY`。
2. 导出环境变量后执行：
   ```bash
   set -a && source .env && set +a
   npm start
   ```
3. 启动时会先执行 `LLM_BASE_URL` + `LLM_MODEL` 连通性自检；失败则直接退出（退出码 1），不监听端口。

## 事实核验的补充检索

1. 先升级 relay，再更新桌面端。使用 DeepSeek 官方模型时，保留已有的 `LLM_API_KEY` 和 `BOCHA_API_KEY`，服务重启后搜索自动复用模型密钥。共用要求 `LLM_PROVIDER=deepseek` 且模型地址为 `https://api.deepseek.com` 或其 `/v1` 路径。其他供应商或兼容网关可单独配置 `DEEPSEEK_SEARCH_API_KEY`，独立密钥优先。已有用量表启动时增补 `deepseek_search_count`，原博查计数保持原义。
2. 登录后刷新额度，检查 `GET /v1/me` 的 `deepseek_search_enabled` 和 `deepseek_search_count_today`。旧服务缺少能力字段时，客户端继续使用博查。旧客户端可继续用 `/v1/web-search`。
3. 客户端在博查证据不足时调用 `POST /v1/tools/search`，沿用登录鉴权、博查用户频率上限以及个人与全站额度。仅接收非空 query（最多 128 个字符）及 count，固定向 DeepSeek 官方搜索发送 `need_content=false`。仅返回标题、网址、摘要、片段和日期。
4. 博查默认每次 0.3 积分，补查默认每次 0.4 积分，由 `COST_DEEPSEEK_SEARCH_CREDITS` 调整。两者都先预扣。补查出错、响应格式不符或结果数组为空时退回积分，客户端本地外部请求次数照记。积分和供应商账单分别计算。
5. 兼容之前的配置，显式设置空的 `DEEPSEEK_SEARCH_API_KEY=` 会停用补查。如果之前复制过这一空行，删掉整行并重启服务即可自动共用。停用时补查接口返回 503，客户端保留首查材料。
6. 博查请求超时由 `BOCHA_TIMEOUT_MS` 控制，默认 `min(LLM_TIMEOUT_MS, 7500)` 毫秒；客户端断开时中转站会中止尚未拿到上游响应的请求并退回积分。

## 语义兜底（Bocha Jev）

1. 默认开启 `POST /v1/jev/systemone`，复用 `BOCHA_API_KEY` 转发到 `BOCHA_JEV_BASE_URL`（默认 `https://jev.bocha.cn/v1/systemone`），超时由 `BOCHA_JEV_TIMEOUT_MS`（默认 4000 毫秒）控制；`BOCHA_JEV_ENABLED=0`（或 `false`/`no`/`off`）关闭后返回 503。
2. 独立每用户限流 `RATE_LIMIT_JEV_RPM`（默认 60），不挤占 `/v1/web-search` 的检索频率；`COST_JEV_CREDITS` 默认 0，支持 0 及 0.1 的非负整数倍，调用仍照常记录 `jev_count` 次数与 token。
3. `GET /v1/me` 增加 `jev_enabled` 与 `jev_count_today`；旧客户端忽略新字段。请求体上限 64 KiB 且只接受白名单结构，上游错误或非法响应会退回计数与积分，不返回上游响应体。

## 华为云部署

1. 安装 Node.js ≥22.13 与 Caddy。
2. 将 `relay/` 目录拷贝到 `/opt/ai-watcher-relay`，将 `.env` 放到 `/etc/ai-watcher-relay/relay.env` 并设置 `chmod 600`。
3. 启用 `deploy/ai-watcher-relay.service`（systemd）与 `deploy/Caddyfile.example`（Caddy 自动申请 HTTPS 证书）。
4. 在安全组仅开放 `22` / `80` / `443`，不对外暴露 `8787`。

## 数据目录、日志与每日备份

- systemd 单元通过 `StateDirectory=ai-watcher-relay` 创建 `/var/lib/ai-watcher-relay`（属主为服务用户），数据库、下载包与 ASR 归档都放这里；`relay.env` 中的 `RELAY_DATA_DIR` 可覆盖默认值。
- 运行日志输出到 journald（`journalctl -u ai-watcher-relay`）：未捕获异常打 `[relay] 500 ...`，上游 4xx/5xx/超时/断连打一行 `upstream_failure ...` 分类告警；均不记录 Key 与请求正文。
- SQLite 每日备份使用 `deploy/backup.sh`：通过 `sqlite3 <db> ".backup ..."` 生成 `/var/lib/ai-watcher-relay/backups/relay-<时间>.db`，并清理超过 7 天的旧备份。启用 systemd timer：
  ```bash
  sudo cp deploy/ai-watcher-relay-backup.service deploy/ai-watcher-relay-backup.timer /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable --now ai-watcher-relay-backup.timer
  ```
  手动执行：`sudo -u aiwatcher-relay RELAY_DATA_DIR=/var/lib/ai-watcher-relay /opt/ai-watcher-relay/deploy/backup.sh`。

## 托管开源本地语音增强包（可选）

如果希望桌面端通过中转站按需下载开源离线语音模型（`sherpa-onnx` + `SenseVoice-Small int8` + `Silero-VAD`，全部运行在用户本机内存，服务器不接收任何音频）：

1. 在本地或 CI 运行打包脚本生成各平台归档与 `manifest.json`（默认走 `hf-mirror.com` 与 `registry.npmmirror.com` 直下纯 int8 模型，约 230 MB，支持断点续传；可用 `--hf-mirror` / `--npm-registry` 覆盖）：
   ```bash
   node tools/asr/build-bundle.mjs --platform all --out-dir dist/asr-bundles
   ```
2. 将 `dist/asr-bundles/` 同步到服务器的 `/var/lib/ai-watcher-relay/asr-bundles/`。
3. 在 `/etc/ai-watcher-relay/relay.env` 中配置 `RELAY_ASR_DIR=/var/lib/ai-watcher-relay/asr-bundles` 并重启服务，即自动开放 `GET /v1/assets/asr/manifest.json` 与支持 `Range` 断点续传的静态归档下载。

## 官网与桌面端安装包托管

中转站内置官网前端页面：

- `GET /`：项目首页（品牌介绍、在线体验与下载入口）
- `GET /demo`：在线体验页（支持精选示例一键体验、粘贴 B 站链接 / 短链 / BV 号 / 嵌入代码、Chrome/Edge 当前标签页听声实时转写，并复用完整核验与多视角引擎）
- `GET /download`：桌面端下载页（自动识别访客系统并推荐对应安装包，下方列出全部支持系统）
- `GET /about`：项目与插件功能介绍页

## 在线体验站（`/demo`）部署与预置

1. 使用 `relay/deploy/sync-to-server.sh` 一键同步 `relay/` 与引擎目录 `src/`、`config/`（保持 `engine/src` 与 `engine/config` 同级，确保来源目录相对路径可用）：
   ```bash
   chmod +x relay/deploy/sync-to-server.sh
   ./relay/deploy/sync-to-server.sh root@你的服务器IP /opt/ai-watcher-relay
   ```
2. 可选在服务器独立运行目录安装 Linux x64 `sherpa-onnx-node` 并放置 `model.int8.onnx`、`tokens.txt`、`silero_vad.onnx`（不修改 `relay/package.json` 的零依赖原则）；未配置时体验站自动降级为支持预置示例与粘贴文稿。在 `/etc/ai-watcher-relay/relay.env` 中配置：
   ```bash
   RELAY_DEMO_ENABLED=true
   RELAY_DEMO_ASR_RUNTIME_DIR=/var/lib/ai-watcher-relay/demo-asr-runtime
   RELAY_DEMO_ASR_MODEL_DIR=/var/lib/ai-watcher-relay/demo-asr-models
   # 单 IP 每 60 秒分析/切换视角频率上限（1–120，教室共享 IP 推荐 20）
   RELAY_DEMO_IP_RPM=20
   # 同时执行分析任务上限（1–5，硬上限 5 以保护博查检索并行度；超出自动排队）
   RELAY_DEMO_MAX_CONCURRENT_JOBS=5
   # 教室演示可将 IP 日限额调至 100、全站日上限调至 1000、听声时长调至 600
   RELAY_DEMO_DAILY_IP_LIMIT=5
   RELAY_DEMO_DAILY_GLOBAL_LIMIT=100
   RELAY_DEMO_ASR_MAX_CONCURRENT=2
   RELAY_DEMO_ASR_MAX_SECONDS=180
   # 可选：自定义预置文件（默认优先读取 RELAY_DATA_DIR/demo-presets.json）
   # RELAY_DEMO_PRESETS_FILE=/var/lib/ai-watcher-relay/demo-presets.json
   ```
3. 从本地跑通的结果导出脱敏精选示例（仅读取标题、UP 主、简介、时长、口播分段、核验结论与视角结果，不含评论或浏览记录）：
   ```bash
   node tools/demo/export-presets.mjs \
     --db /path/to/aiwatcher.db \
     --bvids BV1SUhe6xEM2,BV1Ke1tzXEVr,BV1Ez4y1J7xu \
     --out relay/src/demo-presets.json
   ```
   重启服务生效：`sudo systemctl restart ai-watcher-relay`。

配置桌面端安装包分发：

1. 将桌面端构建产物（支持 `macOS Apple Silicon` `.dmg`/`.zip`、`Windows x64` `.exe`/`.zip`、`Linux x64` `.AppImage`/`.deb`）上传至服务器目录，例如 `/var/lib/ai-watcher-relay/downloads/`。
2. 可选在该目录放置 `manifest.json`（指定版本号、发布日期、展示顺序与 `sha256`）；若未提供 `manifest.json`，服务会自动扫描目录中符合 `AI-Watcher-<version>-(mac-arm64|win-x64|linux-x64|linux-x86_64|linux-amd64).<ext>` 命名的最新版本文件。
3. 在 `/etc/ai-watcher-relay/relay.env` 中配置 `RELAY_DOWNLOADS_DIR=/var/lib/ai-watcher-relay/downloads` 并重启服务，即开放 `GET /downloads/manifest.json` 与支持 `Range` 断点续传的 `GET /downloads/<filename>`。
