# AI Watcher 远程中转站（`relay/`）

零第三方依赖的 Node.js ≥22.13 ESM 服务，负责统一鉴权、邀请码注册、整数单位积分原子预扣/结算/回滚、校园网友好型限流以及上游 LLM / 博查代理。

## 快速本地启动

1. 复制 `.env.example` 为 `.env` 并填写 `RELAY_INVITE_CODE`、`RELAY_ADMIN_PASSWORD`、`LLM_API_KEY`、`BOCHA_API_KEY`。
2. 导出环境变量后执行：
   ```bash
   set -a && source .env && set +a
   npm start
   ```
3. 启动时会先执行 `LLM_BASE_URL` + `LLM_MODEL` 连通性自检；失败则直接退出（退出码 1），不监听端口。

## 华为云部署

1. 安装 Node.js ≥22.13 与 Caddy。
2. 将 `relay/` 目录拷贝到 `/opt/ai-watcher-relay`，将 `.env` 放到 `/etc/ai-watcher-relay/relay.env` 并设置 `chmod 600`。
3. 启用 `deploy/ai-watcher-relay.service`（systemd）与 `deploy/Caddyfile.example`（Caddy 自动申请 HTTPS 证书）。
4. 在安全组仅开放 `22` / `80` / `443`，不对外暴露 `8787`。

## 托管开源本地语音增强包（可选）

如果希望桌面端通过中转站按需下载开源离线语音模型（`sherpa-onnx` + `SenseVoice-Small int8` + `Silero-VAD`，全部运行在用户本机内存，服务器不接收任何音频）：

1. 在本地或 CI 运行打包脚本生成各平台归档与 `manifest.json`（默认走 `hf-mirror.com` 与 `registry.npmmirror.com` 直下纯 int8 模型，约 230 MB，支持断点续传；可用 `--hf-mirror` / `--npm-registry` 覆盖）：
   ```bash
   node tools/asr/build-bundle.mjs --platform all --out-dir dist/asr-bundles
   ```
2. 将 `dist/asr-bundles/` 同步到服务器的 `/var/lib/ai-watcher-relay/asr-bundles/`。
3. 在 `/etc/ai-watcher-relay/relay.env` 中配置 `RELAY_ASR_DIR=/var/lib/ai-watcher-relay/asr-bundles` 并重启服务，即自动开放 `GET /v1/assets/asr/manifest.json` 与支持 `Range` 断点续传的静态归档下载。
