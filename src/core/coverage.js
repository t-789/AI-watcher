// 观看覆盖：纯函数，无 I/O、不读时钟。区间单位是视频内秒数 [start, end)。
import { TRANSCRIPT } from "./constants.js";

// 清洗 + 排序 + 合并重叠/相邻区间。非法输入（非有限数、end<=start）直接丢弃，不猜。
export function mergeIntervals(intervals, options = {}) {
  const gap = Number.isFinite(options.gap) ? options.gap : TRANSCRIPT.mergeGapSeconds;
  const cap = Number.isFinite(options.cap) ? options.cap : TRANSCRIPT.maxIntervals;
  const clean = [];
  for (const entry of Array.isArray(intervals) ? intervals : []) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const start = Number(entry[0]);
    const end = Number(entry[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    clean.push([start, end]);
  }
  clean.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [start, end] of clean) {
    const last = out[out.length - 1];
    if (last && start <= last[1] + gap) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out.slice(0, cap).map(([a, b]) => [round1(a), round1(b)]);
}

// 已观看总秒数（区间并集，已经合并过所以直接累加）。
export function watchedSeconds(intervals) {
  return round1(mergeIntervals(intervals).reduce((acc, [a, b]) => acc + (b - a), 0));
}

// 覆盖率 ∈ [0,1]；时长未知返回 null（不猜）。
export function coverageRatio(intervals, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const clipped = clipTo(mergeIntervals(intervals), duration);
  const total = clipped.reduce((acc, [a, b]) => acc + (b - a), 0);
  return Math.round(Math.min(1, total / duration) * 1000) / 1000;
}

// 没看过的区间。时长未知时无法判断片尾，返回 null。
// minGap：短于它的空隙忽略（片头片尾的零碎不算"跳过"）。
export function gaps(intervals, duration, minGap = 5) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const clipped = clipTo(mergeIntervals(intervals), duration);
  const out = [];
  let cursor = 0;
  for (const [a, b] of clipped) {
    if (a - cursor >= minGap) out.push([round1(cursor), round1(a)]);
    cursor = Math.max(cursor, b);
  }
  if (duration - cursor >= minGap) out.push([round1(cursor), round1(duration)]);
  return out;
}

function clipTo(intervals, duration) {
  const out = [];
  for (const [a, b] of intervals) {
    if (a >= duration) continue;
    out.push([a, Math.min(b, duration)]);
  }
  return out;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}
