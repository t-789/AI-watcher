#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${RELAY_DATA_DIR:-/var/lib/ai-watcher-relay}"
DB_PATH="${RELAY_DB_PATH:-${DATA_DIR}/relay.db}"
BACKUP_DIR="${RELAY_BACKUP_DIR:-${DATA_DIR}/backups}"
RETAIN_DAYS="${RELAY_BACKUP_RETAIN_DAYS:-7}"

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "[relay-backup] 缺少 sqlite3 命令" >&2
  exit 1
fi
if [ ! -f "$DB_PATH" ]; then
  echo "[relay-backup] 数据库不存在：$DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${BACKUP_DIR}/relay-${STAMP}.db"
TMP="${OUT}.tmp"
rm -f "$TMP"
trap 'rm -f "$TMP"' EXIT

# .backup 走 SQLite 在线备份，WAL 模式下也能得到一致快照。
sqlite3 "$DB_PATH" ".backup '${TMP}'"
mv "$TMP" "$OUT"
trap - EXIT
chmod 600 "$OUT"

# 仅保留最近 7 天的备份。
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'relay-*.db' -mtime "+${RETAIN_DAYS}" -delete
echo "[relay-backup] 已生成 ${OUT}，清理超过 ${RETAIN_DAYS} 天的旧备份"
