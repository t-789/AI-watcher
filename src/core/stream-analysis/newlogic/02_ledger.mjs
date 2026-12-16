// 02_ledger —— D2 条目账本与会话账本
//
// 纯函数。输入是 mine.db 的行，输出是"一条视频的时间线"与"一次会话的账本"。
// 核心纪律：**未观测 ≠ 0**。任何缺失都记 unobserved，不得当否、不得进分母。

import { th } from "./00_baseline.mjs";
import { qualify, classifyItem } from "./01_events.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);
const median = (xs) => {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const quantile = (xs, q) => {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (pos - lo);
};

/** 按 bvid 分组。 */
function groupBy(rows, key = "bvid") {
  const m = new Map();
  for (const r of rows ?? []) {
    const k = r?.[key];
    if (k == null) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

/**
 * 构建账本。
 * @param {{impressions:Array, opens:Array, plays:Array, items:Array, now:number}} input
 * @returns {{items:Map<string,object>, sessions:Array<object>, stats:object}}
 */
export function buildLedgers({ impressions = [], opens = [], plays = [], items = [], now }) {
  const itemByBvid = new Map((items ?? []).map((i) => [i.bvid, i]));
  const impByBvid = groupBy(impressions);
  const openByBvid = groupBy(opens);
  const playByBvid = groupBy(plays);
  const ledgers = new Map();

  // D2 §1.1：账本按 bvid 聚合，**不以"有过曝光"为前提**——从收藏/搜索/外链直接打开的条目
  // 可能只有 open/play；那种条目照样要进账本（记 not_rendered），否则 D8 的
  // `session.accepts >= 1` 那条准入永远走不到。
  const bvids = new Set([...impByBvid.keys(), ...openByBvid.keys(), ...playByBvid.keys()]);
  for (const bvid of bvids) {
    const imps = impByBvid.get(bvid) ?? [];
    const item = itemByBvid.get(bvid) ?? null;
    const rows = imps.map((i) => ({ ...i, ...qualify(i, now) })).sort((a, b) => a.at - b.at);
    const e1 = rows.filter((r) => r.e1);
    const playsOfItem = playByBvid.get(bvid) ?? [];
    const opensOfItem = openByBvid.get(bvid) ?? [];
    const sessionsOfItem = new Set([
      ...rows.map((r) => r.session_id),
      ...opensOfItem.map((o) => o.session_id),
      ...playsOfItem.map((p) => p.session_id),
    ].filter((x) => x != null));

    // 逐会话判回应型（跨会话不合并）
    const responses = { accept: 0, strong_reject: 0, weak_reject: 0, delay: 0, pending: 0 };
    const unobserved = new Set();
    for (const sid of sessionsOfItem) {
      const r = classifyItem({
        impressions: rows.filter((x) => x.session_id === sid),
        opens: opensOfItem,
        plays: playsOfItem,
        sessionId: sid,
        now,
      });
      if (responses[r.type] != null) responses[r.type] += 1;
      for (const u of r.unobserved) unobserved.add(u);
    }
    if (imps.length === 0) unobserved.add("not_rendered");
    else if (!e1.length) unobserved.add("below_threshold");
    if (opensOfItem.length && playsOfItem.length === 0) unobserved.add("no_play_record");

    // 回看：同会话出现 ≥2 个不同 entry
    const entryKeys = new Set(rows.filter((r) => r.session_id != null).map((r) => r.session_id + "#" + (r.entry_index ?? 0)));
    const revisit = sessionsOfItem.size
      ? [...sessionsOfItem].some((sid) => {
        const entries = new Set(rows.filter((r) => r.session_id === sid).map((r) => r.entry_index ?? 0));
        return entries.size >= 2;
      })
      : entryKeys.size >= 2;

    // 没有曝光的条目：首末时间从 open/play 取，仍然不补"停留 0"。
    const touchAts = [...opensOfItem.map((o) => Number(o.at)), ...playsOfItem.map((p) => Number(p.at))].filter(isNum).sort((a, b) => a - b);

    ledgers.set(bvid, {
      bvid,
      title: item?.title ?? null,
      cat_l1: item?.cat_l1 ?? null,
      up_mid: item?.up_mid ?? null,
      duration_s: isNum(item?.duration_s) ? item.duration_s : null,
      is_ad: item?.is_ad === true || item?.is_ad === 1,
      pubdate_ts: isNum(item?.pubdate_ts) ? item.pubdate_ts : null,
      exposures: rows.map((r) => ({
        at: r.at, entry: r.entry_index ?? 0, page_context: r.page_context ?? null,
        visible_ms: round4(Number(r.visible_ms) || 0), gazed: r.gazed === true || r.gazed === 1,
        e1: r.e1, e2: r.e2, closed: r.closed,
      })),
      n_exposures: rows.length,
      n_qualified: e1.length,
      visible_ms_total: round4(rows.reduce((s, r) => s + (Number(r.visible_ms) || 0), 0)),
      visible_ms_max: round4(Math.max(0, ...rows.map((r) => Number(r.visible_ms) || 0))),
      first_at: rows[0]?.at ?? touchAts[0] ?? null,
      last_at: rows[rows.length - 1]?.at ?? touchAts[touchAts.length - 1] ?? null,
      opens: opensOfItem.map((o) => ({ at: o.at, session_id: o.session_id })),
      plays: playsOfItem.map((p) => ({ at: p.at, session_id: p.session_id ?? null, play_seconds: p.play_seconds ?? null, progress_ratio: p.progress_ratio ?? null })),
      responses,
      revisit,
      unobserved: [...unobserved].sort(),
    });
  }

  return { items: ledgers, sessions: buildSessions(impressions, opens, ledgers, now), stats: statsOf(ledgers) };
}

/* ---------------- 会话账本 ---------------- */

function buildSessions(impressions, opens, ledgers, now) {
  // 会话同样不只来自曝光：视频页的那次访问往往只有 open + play（D2 §1.2）。
  const map = new Map();
  const bucket = (sid) => {
    if (!map.has(sid)) map.set(sid, { imps: [], opens: [] });
    return map.get(sid);
  };
  for (const imp of impressions ?? []) if (imp.session_id != null) bucket(imp.session_id).imps.push(imp);
  for (const o of opens ?? []) if (o.session_id != null) bucket(o.session_id).opens.push(o);

  const out = [];
  for (const [sid, { imps, opens: sessOpens }] of map) {
    const rows = imps.map((i) => ({ ...i, ...qualify(i, now) }));
    const e1 = rows.filter((r) => r.e1);
    const ats = [...rows.map((r) => Number(r.at)), ...sessOpens.map((o) => Number(o.at))].filter(isNum).sort((a, b) => a - b);
    const acceptedCats = new Map();
    let accepts = 0, strong = 0;
    // 接受 = 本会话里被点开过的条目（不要求它在本会话有曝光，D2 §1.1 规则 1 只看 open 落在哪个会话）。
    for (const lg of ledgers.values()) {
      if (!lg.opens.some((o) => o.session_id === sid)) continue;
      accepts += 1;
      if (lg.cat_l1) acceptedCats.set(lg.cat_l1, (acceptedCats.get(lg.cat_l1) ?? 0) + 1);
      const play = lg.plays.find((p) => p.session_id === sid);
      if (play && isNum(play.play_seconds) && play.play_seconds * 1000 < th("PLAY_STRONG_MS")) strong += 1;
    }
    let weak = 0, delay = 0;
    const rejectedCats = new Map();
    // 拒绝/延迟按条目统计（避免同一条多呈现重复计数）
    for (const lg of ledgers.values()) {
      const mine = lg.exposures.filter((e) => rows.some((r) => r.at === e.at && r.bvid === lg.bvid));
      if (!mine.length) continue;
      const opened = lg.opens.some((o) => o.session_id === sid);
      if (opened) continue;
      if (mine.every((e) => e.closed)) {
        if (mine.some((e) => e.gazed)) delay += 1;
        else {
          weak += 1;
          if (lg.cat_l1) rejectedCats.set(lg.cat_l1, (rejectedCats.get(lg.cat_l1) ?? 0) + 1);
        }
      }
    }
    const dwells = rows.filter((r) => r.e1).map((r) => Number(r.visible_ms) || 0);
    const direction = [...acceptedCats.entries()]
      .filter(([, n]) => n >= th("DIRECTION_MIN_ACCEPTS") && accepts > 0 && n / accepts >= th("DIRECTION_MIN_SHARE"))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    out.push({
      session_id: sid,
      contexts: [...new Set(rows.map((r) => r.page_context).filter(Boolean))].sort(),
      start: ats[0] ?? null,
      end: ats[ats.length - 1] ?? null,
      span_min: ats.length ? round4((ats[ats.length - 1] - ats[0]) / 60000) : null,
      impressions: rows.length,
      qualified: e1.length,
      accepts, strong_reject: strong, weak_reject: weak, delay,
      dwell_median_ms: round4(median(dwells)),
      dwell_p90_ms: round4(quantile(dwells, 0.9)),
      opened_cats: Object.fromEntries([...acceptedCats.entries()].sort()),
      rejected_cats: Object.fromEntries([...rejectedCats.entries()].sort()),
      direction,
      long_session: ats.length ? (ats[ats.length - 1] - ats[0]) > 45 * 60000 : false,
    });
  }
  return out.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

/**
 * 按"活动间隔"把访问级会话并成浏览会话（D1 §1.3 / D2 §1.2）。
 * 采集器的 session_id 是**一次页面访问**，比"一次浏览"更细；不合并会让 `session.direction`
 * 几乎永远凑不到 2 次接受（D2 §1.2 要求 ≥2 次），"在方向上"就永远判不出来。
 * @param {Array} sessions buildSessions 的输出
 * @param {number} [gapMin] 间隔阈值（分钟），默认取 SESSION_GAP_MIN
 */
export function mergeSessions(sessions = [], gapMin = null) {
  const gapMs = (isNum(gapMin) ? gapMin : th("SESSION_GAP_MIN")) * 60000;
  const sorted = [...sessions].filter((s) => isNum(s.start)).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const out = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && isNum(last.end) && s.start - last.end <= gapMs) {
      last.end = Math.max(last.end, isNum(s.end) ? s.end : s.start);
      last.span_min = round4((last.end - last.start) / 60000);
      last.impressions += s.impressions;
      last.qualified += s.qualified;
      last.accepts += s.accepts;
      last.strong_reject += s.strong_reject;
      last.weak_reject += s.weak_reject;
      last.delay += s.delay;
      last.contexts = [...new Set([...last.contexts, ...s.contexts])].sort();
      last.session_ids.push(s.session_id);
      for (const [cat, n] of Object.entries(s.opened_cats)) last.opened_cats[cat] = (last.opened_cats[cat] ?? 0) + n;
      for (const [cat, n] of Object.entries(s.rejected_cats)) last.rejected_cats[cat] = (last.rejected_cats[cat] ?? 0) + n;
      last.long_session = (last.end - last.start) > 45 * 60000;
      continue;
    }
    out.push({ ...s, session_ids: [s.session_id], opened_cats: { ...s.opened_cats }, rejected_cats: { ...s.rejected_cats } });
  }
  // 合并后重新算方向（D2 §1.2：≥2 次且占接受总数 ≥50%）
  for (const s of out) {
    const best = Object.entries(s.opened_cats)
      .filter(([, n]) => n >= th("DIRECTION_MIN_ACCEPTS") && s.accepts > 0 && n / s.accepts >= th("DIRECTION_MIN_SHARE"))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    s.direction = best;
  }
  return out;
}


function statsOf(ledgers) {
  let total = 0, unobservedTotal = 0, reopened = 0;
  for (const lg of ledgers.values()) {
    total += lg.n_exposures;
    if (lg.unobserved.length) unobservedTotal += lg.n_exposures;
    if (lg.revisit) reopened += 1;
  }
  return { items: ledgers.size, exposures: total, unobserved_rate: total ? round4(unobservedTotal / total) : null, revisited_items: reopened };
}
