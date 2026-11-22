// 跨天历史：把过去几次运行压成几个可用的量（counter/10 §3 事件 E17/E18 的输入）。
//
// 纯函数：不读时钟（now 由参数传入）、不做 I/O、不写 console。
//
// 数据来源：mine_runs 表。summary 列存的是每次运行的判定快照 JSON：
//   { v: 4, events: [事件 id], main: 机制族, imp, gaze }
// 旧记录 summary 为 null（事件层之前写入的），视为"无事件记录"，不影响其它量。

/**
 * 日期键（本地时区），形如 2026-11-22。
 * 导出是为了让测试与实现用同一套口径，避免本地/UTC 边界不一致。
 */
export function dayKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

function parseSummary(raw) {
  if (!raw) return { events: [], main: null };
  if (typeof raw === "object") return raw;
  try {
    const obj = JSON.parse(String(raw));
    if (!obj || typeof obj !== "object") return { events: [], main: null };
    return {
      events: Array.isArray(obj.events) ? obj.events.filter((x) => typeof x === "string") : [],
      main: typeof obj.main === "string" ? obj.main : null,
    };
  } catch {
    return { events: [], main: null };
  }
}

/**
 * 把 runs 行（按 started_at 降序或任意顺序都行）压成历史指标。
 * @param {Array<{run_id:string, started_at:number, ended_at:number|null, summary:string|null}>} runs
 * @param {number} now
 * @param {{excludeRunId?:string, keep?:number}} [opts]
 */
export function buildHistory(runs, now, opts = {}) {
  const keep = Number.isInteger(opts.keep) ? opts.keep : 30;
  const exclude = opts.excludeRunId ?? null;

  const all = (runs ?? [])
    .filter((r) => r && Number.isFinite(r.started_at))
    .filter((r) => !exclude || r.run_id !== exclude)
    .sort((a, b) => b.started_at - a.started_at)
    .slice(0, keep);

  const records = all.map((r) => {
    const s = parseSummary(r.summary);
    const ended = Number.isFinite(r.ended_at) ? r.ended_at : null;
    return {
      runId: r.run_id,
      startedAt: r.started_at,
      endedAt: ended,
      durationMin: ended != null && ended >= r.started_at ? (ended - r.started_at) / 60000 : null,
      day: dayKey(r.started_at),
      events: s.events,
      main: s.main,
    };
  });

  const days = new Set(records.map((r) => r.day));
  const today = dayKey(now);
  const visitsToday = records.filter((r) => r.day === today).length;

  const sinceLastMin =
    records.length > 0 ? Math.max(0, (now - records[0].startedAt) / 60000) : null;

  // 前几次时长（分钟），最近在前；只取有明确结束时间的
  const prevDurations = records
    .map((r) => r.durationMin)
    .filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0)
    .slice(0, 10);

  // 连续天数：某事件在最近连续若干天都出现过
  const byDay = new Map();
  for (const r of records) {
    if (!byDay.has(r.day)) byDay.set(r.day, new Set());
    const set = byDay.get(r.day);
    for (const id of r.events) set.add(id);
  }
  let recurStreak = 0;
  let recurEvent = null;
  for (const [day, set] of byDay) {
    for (const id of set) {
      let streak = 0;
      let cursor = new Date(day + "T00:00:00");
      for (;;) {
        const key = dayKey(cursor.getTime());
        const s = byDay.get(key);
        if (!s || !s.has(id)) break;
        streak += 1;
        cursor = new Date(cursor.getTime() - 86400000);
      }
      if (streak > recurStreak) {
        recurStreak = streak;
        recurEvent = id;
      }
    }
  }

  return {
    records,
    daysActive: days.size,
    visitsToday,
    sinceLastMin,
    prevDurations,
    recurStreak,
    recurEvent,
  };
}
