#!/usr/bin/env bash
# 使用 rsync 同步 relay/ 及完整核验/多视角引擎（src/ + config/）到远程服务器。
# 用法：
#   ./relay/deploy/sync-to-server.sh root@your-server-ip [/opt/ai-watcher-relay]
#
# 服务器端首次启用在线听声识别（SenseVoice-Small int8 + Silero-VAD，Linux x64）：
#   mkdir -p /var/lib/ai-watcher-relay/demo-asr-runtime
#   cd /var/lib/ai-watcher-relay/demo-asr-runtime
#   npm init -y && npm install sherpa-onnx-node@1.12.23 --registry=https://registry.npmmirror.com
#   # 模型文件建议直接复用服务器已下载的 int8 模型目录（包含 model.int8.onnx、tokens.txt、silero_vad.onnx）
#   # 并在 /etc/ai-watcher-relay/relay.env 中追加：
#   #   RELAY_DEMO_ENABLED=true
#   #   RELAY_DEMO_ASR_RUNTIME_DIR=/var/lib/ai-watcher-relay/demo-asr-runtime
#   #   RELAY_DEMO_ASR_MODEL_DIR=/var/lib/ai-watcher-relay/demo-asr-models
#   #   RELAY_DEMO_DAILY_IP_LIMIT=5
#   #   RELAY_DEMO_DAILY_GLOBAL_LIMIT=100
#   #   RELAY_DEMO_ASR_MAX_CONCURRENT=2
#   #   RELAY_DEMO_ASR_MAX_SECONDS=180
#   # 然后重启服务：
#   #   systemctl restart ai-watcher-relay

set -euo pipefail

REMOTE_HOST="${1:-${REMOTE_HOST:-}}"
REMOTE_DIR="${2:-${REMOTE_DIR:-/opt/ai-watcher-relay}}"

if [[ -z "$REMOTE_HOST" ]]; then
  echo "用法: $0 <user@host> [remote_dir]" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "同步 relay/ -> ${REMOTE_HOST}:${REMOTE_DIR}/"
rsync -avz --delete \
  --exclude '.env' \
  --exclude 'relay-data/' \
  --exclude 'node_modules/' \
  --exclude 'engine/' \
  "${REPO_ROOT}/relay/" "${REMOTE_HOST}:${REMOTE_DIR}/"

echo "同步引擎 src/ 与 config/ -> ${REMOTE_HOST}:${REMOTE_DIR}/engine/"
ssh "$REMOTE_HOST" "mkdir -p '${REMOTE_DIR}/engine/src' '${REMOTE_DIR}/engine/config'"
rsync -avz --delete \
  --exclude 'node_modules/' \
  "${REPO_ROOT}/src/" "${REMOTE_HOST}:${REMOTE_DIR}/engine/src/"
rsync -avz --delete \
  "${REPO_ROOT}/config/" "${REMOTE_HOST}:${REMOTE_DIR}/engine/config/"

echo "同步完成。如需重启服务，请执行：ssh ${REMOTE_HOST} 'systemctl restart ai-watcher-relay'"
