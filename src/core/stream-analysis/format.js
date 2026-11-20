// 确定性数字格式化：同一份输入必须得到同一串文本（counter/07 §6）。
// 本文件属 src/core/stream-analysis：纯函数、无 I/O、不读时钟、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 四舍五入到指定小数位；非数返回 null（调用方负责降级，不在这里编造 0）。 */
export function round(value, digits = 0) {
  if (!isNum(value)) return null;
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

/** 比率 → 整数百分比字符串，如 0.6234 → "62"。 */
export function pct(value, digits = 0) {
  if (!isNum(value)) return null;
  return String(round(value * 100, digits));
}

/** 秒 → 整数秒字符串。 */
export function secs(value) {
  if (!isNum(value)) return null;
  return String(Math.round(value));
}

/** 毫秒 → 整数秒（停留时长口径统一用秒）。 */
export function msToSec(value) {
  if (!isNum(value)) return null;
  return String(Math.round(value / 1000));
}

/** 分钟 → 整数分钟字符串，最少 1（避免出现"0 分钟"这种没意义的表述）。 */
export function mins(value) {
  if (!isNum(value)) return null;
  return String(Math.max(1, Math.round(value)));
}

/** 归一化熵 → 两位小数。 */
export function entropy(value) {
  if (!isNum(value)) return null;
  return round(value, 2).toFixed(2);
}

/** 计数 → 原样字符串。 */
export function count(value) {
  if (!isNum(value)) return null;
  return String(Math.round(value));
}

/** 中文数量词：适合"12 条"这类。 */
export function items(value) {
  const n = round(value, 0);
  if (n == null) return null;
  return String(n);
}

/** 截断到 n 个字符，超出用省略号；用于标题等用户文本。 */
export function clip(text, n = 18) {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  return s.slice(0, Math.max(1, n - 1)) + "…";
}

/** 稳定的时间分桶（用于时效），返回 [0,1,2,3] 下标；未知返回 -1。 */
export function freshnessBucket(ageHours, bucketsHours) {
  if (!isNum(ageHours) || ageHours < 0) return -1;
  for (let i = 0; i < bucketsHours.length; i += 1) {
    if (ageHours <= bucketsHours[i]) return i;
  }
  return bucketsHours.length;
}
