// 表述层的数字格式化：精确值 + 用户能读的单位。
//
// 与 stream-analysis/format.js 的区别：那个是给旧数据区用的（纯数字串），
// 这个负责"数字 + 单位 + 中文"，并且**不做四舍五入到模糊档**（用户要求保留精确值）。

import { pct, secs, count, mins } from "../format.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 62% */
export function pctText(value) {
  const p = pct(value);
  return p == null ? null : p + "%";
}

/** 38 秒 / 1 分 35 秒 */
export function secsText(value) {
  if (!isNum(value)) return null;
  const total = Math.round(value);
  if (total < 90) return total + " 秒";
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s === 0 ? m + " 分钟" : m + " 分 " + s + " 秒";
}

/** 12 条 / 8 个 */
export function countText(value, unit = "条") {
  const n = count(value);
  return n == null ? null : n + " " + unit;
}

/** 52 分钟 */
export function minText(value) {
  const m = mins(value);
  return m == null ? null : m + " 分钟";
}

/** 3 天 */
export function dayText(value) {
  if (!isNum(value)) return null;
  return Math.round(value) + " 天";
}

/** 从一段"已格式化"的文本里取出数字 token（校验白名单用）。 */
export function numberTokens(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/[0-9]+(?:\.[0-9]+)?/g)) out.push(m[0]);
  return [...new Set(out)];
}
