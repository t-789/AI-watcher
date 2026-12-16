// 扩展活跃状态判定：服务端返回 ISO 时间字符串，不能再用 Number() 转时间戳。
export const EXTENSION_ACTIVE_WINDOW_MS = 5 * 60 * 1000;

export function isRecentlySeen(iso, windowMs = EXTENSION_ACTIVE_WINDOW_MS) {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  const age = Date.now() - ts;
  return age >= 0 && age <= windowMs;
}
