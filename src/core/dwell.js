// 观看时长的客观描述（ARCHITECTURE §5.4，契约 §11.2.1）。纯函数：无 I/O、不读时钟（now 是参数）。
// 只描述、不判定：不给"乱刷"之类的结论，阈值未校准（OPEN-QUESTIONS A3）。
import { DWELL, WINDOW_DAYS } from "./constants.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(m * 1000) / 1000;
}

function statsOf(visits) {
  const watched = visits.map((v) => v.watched_s);
  const completion = visits.filter((v) => v.duration_s > 0).map((v) => Math.min(1, v.watched_s / v.duration_s));
  return {
    videos: visits.length,
    short_count: visits.filter((v) => v.watched_s < DWELL.shortSeconds).length,
    median_watched_s: median(watched),
    median_completion: median(completion),
  };
}

function normalise(raw) {
  const watched = Number(raw?.watched_s);
  const first = Number(raw?.first_at);
  if (!raw || typeof raw.content_id !== "string" || !Number.isFinite(watched) || watched <= 0 || !Number.isFinite(first)) return null;
  const duration = Number(raw.duration_s);
  const last = Number(raw.last_at);
  return {
    session_id: String(raw.session_id ?? ""),
    content_id: raw.content_id,
    watched_s: watched,
    duration_s: Number.isFinite(duration) && duration > 0 ? duration : null,
    first_at: first,
    last_at: Number.isFinite(last) && last >= first ? last : first,
  };
}

/** input = { visits, now, windowDays } → null（没有任何播放记录）| dwell 块 */
export function describeDwell(input = {}) {
  const now = Number(input.now);
  const days = Number(input.windowDays) > 0 ? Number(input.windowDays) : WINDOW_DAYS;
  const all = (Array.isArray(input.visits) ? input.visits : []).map(normalise).filter(Boolean);
  if (!all.length || !Number.isFinite(now)) return null;
  const start = now - days * DAY_MS;
  // 排序键完整，保证输入顺序打乱结果不变
  const inWindow = all
    .filter((v) => v.first_at >= start && v.first_at < now)
    .sort((a, b) => a.first_at - b.first_at || (a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0) || (a.content_id < b.content_id ? -1 : a.content_id > b.content_id ? 1 : 0));
  const thresholds_used = { shortSeconds: DWELL.shortSeconds, gapMinutes: DWELL.gapMs / 60000, minVideos: DWELL.minVideos };
  if (!inWindow.length) return null;
  if (inWindow.length < DWELL.minVideos) {
    return {
      available: false,
      reason: "窗口内有播放记录的视频 " + inWindow.length + " 个，少于 " + DWELL.minVideos + " 个，暂不描述观看时长。",
      window: statsOf(inWindow),
      recent: null,
      thresholds_used,
    };
  }
  // 最近一段连续浏览：从最后一个往前，相邻间隔不超过 gapMs
  let i = inWindow.length - 1;
  let segmentEnd = inWindow[i].last_at;
  while (i > 0 && inWindow[i].first_at - inWindow[i - 1].last_at <= DWELL.gapMs) i -= 1;
  const recentVisits = inWindow.slice(i);
  for (const v of recentVisits) segmentEnd = Math.max(segmentEnd, v.last_at);
  return {
    available: true,
    window: statsOf(inWindow),
    recent: { ...statsOf(recentVisits), start: recentVisits[0].first_at, end: segmentEnd },
    thresholds_used,
  };
}
