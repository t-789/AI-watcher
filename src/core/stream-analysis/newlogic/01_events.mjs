// 01_events —— D1 事件语义 + D14 场景与时段
//
// 纯函数：不读时钟（now 传入）、不联网、不写 console、不读文件。
// 输入形状（来自 mine.db，字段名与 store.getImpressions 一致）：
//   impression: { bvid, session_id, page_context, at, visible_ms, visible_ratio, gazed, entry_index }
//   open:       { bvid, session_id, at }
//   play:       { bvid, session_id, at, play_seconds, progress_ratio }
//   item:       { bvid, title, cat_l1, up_mid, duration_s, is_ad, pubdate_ts }
// 输出：带"型"的事件与场景状态，供 02_ledger 使用。

import { th } from "./00_baseline.mjs";

/* ---------------- D1 §1.1 呈现三档 ---------------- */

/** E1 达标可见 / E2 停住 / closed。注意：visible_ms 是连续达标期间的累计（采集端口径）。 */
export function qualify(imp, now, B = {}) {
  const vis = Number(imp.visible_ms) || 0;
  const ratio = Number(imp.visible_ratio);
  const e1 = vis >= th("E1_MS") && (!Number.isFinite(ratio) || ratio >= th("VISIBLE_RATIO_MIN"));
  const e2 = e1 && vis >= th("E2_MS");
  const closed = Number.isFinite(Number(now)) ? Number(now) > Number(imp.at) + vis + th("IDLE_MS") : false;
  return { e1, e2, closed };
}

/* ---------------- D1 §1.2 回应四型 ---------------- */

/**
 * 单个条目的回应判定。impressions/opens/plays 都是该条目的行（同一 bvid）。
 */
export function classifyItem({ impressions, opens, plays, sessionId, now }) {
  const unobserved = [];
  const qual = impressions.map((i) => ({ ...i, ...qualify(i, now) }));
  const e1s = qual.filter((q) => q.e1);
  if (e1s.length === 0) {
    unobserved.push(impressions.length === 0 ? "not_rendered" : "below_threshold");
  }
  const openHere = opens.filter((o) => !sessionId || o.session_id === sessionId);
  const accept = openHere.length > 0;
  if (accept) {
    // 同一会话内配对：不能拿另一个标签页/会话的播放记录来判定这次打开后的反应。
    const play = plays.find((p) => p && p.bvid === impressions[0]?.bvid
      && (!sessionId || p.session_id == null || p.session_id === sessionId));
    if (!play) unobserved.push("no_play_record");
    const ms = play ? Number(play.play_seconds) * 1000 : null;
    if (Number.isFinite(ms) && ms < th("PLAY_STRONG_MS")) {
      return { type: "strong_reject", evidence: ["play_" + ms + "ms"], unobserved };
    }
    return { type: "accept", evidence: ["open_at_" + openHere[0].at], unobserved };
  }
  const allClosed = e1s.length > 0 && e1s.every((e) => e.closed);
  if (!allClosed) return { type: "pending", evidence: ["open_pending"], unobserved };
  // mine_events.gazed 在 SQLite 中是 0/1；直接比较 true 会把所有真实记录都判成 false。
  const gazed = e1s.some((e) => e.gazed === true || e.gazed === 1);
  return { type: gazed ? "delay" : "weak_reject", evidence: ["e1_" + e1s.length + (gazed ? "_gazed" : "")], unobserved };
}

/* ---------------- D1 §1.3 会话切分 ---------------- */

/**
 * 按"活动间隔"切会话。输入是按 at 升序的事件（impression/open/play 皆可）。
 * @returns {Array<{session_id,start,end,span_min,events:number}>}
 */
export function segmentSessions(events, B = {}) {
  const gap = th("SESSION_GAP_MIN") * 60000;
  const rows = [...events].filter((e) => Number.isFinite(Number(e.at))).sort((a, b) => a.at - b.at);
  const out = [];
  let cur = null;
  for (const e of rows) {
    if (!cur || e.at - cur.end > gap || (e.session_id && cur.session_id && e.session_id !== cur.session_id)) {
      if (cur) out.push(finish(cur));
      cur = { session_id: e.session_id ?? null, start: e.at, end: e.at, events: 1 };
    } else {
      cur.end = Math.max(cur.end, e.at);
      cur.events += 1;
    }
  }
  if (cur) out.push(finish(cur));
  return out;
  function finish(s) {
    return { ...s, span_min: Math.round(((s.end - s.start) / 60000) * 10000) / 10000 };
  }
}

/* ---------------- D1 §1.4 同类 ---------------- */

/** 同类：类目为主、UP 为辅（不用标题相似度）。 */
export function sameKind(a, b) {
  if (!a || !b) return { by_cat: false, by_up: false };
  return {
    by_cat: !!a.cat_l1 && a.cat_l1 === b.cat_l1,
    by_up: !!a.up_mid && a.up_mid === b.up_mid,
  };
}

/* ---------------- D14 场景与时段 ---------------- */

/**
 * 场景状态。一期只能可靠拿到 foreground；其余缺失一律 unknown，禁止用默认值顶替。
 * @param {{device?:string, foreground?:string, muted?:string, multitaskRate?:number, at:number}} raw
 */
export function scenarioOf(raw = {}) {
  const device = ["desktop", "mobile"].includes(raw.device) ? raw.device : "unknown";
  const foreground = raw.foreground === "background" ? "background" : raw.foreground === "foreground" ? "foreground" : "unknown";
  const muted = ["muted", "audible"].includes(raw.muted) ? raw.muted : "unknown";
  const multitask = Number.isFinite(raw.multitaskRate) && raw.multitaskRate >= th("MULTI_RATE") ? "likely" : "unknown";
  const ts = Number(raw.at);
  const daypart = Number.isFinite(ts) ? daypartOf(ts) : "unknown";
  const weekend = Number.isFinite(ts) ? [0, 6].includes(new Date(ts).getDay()) : null;
  return {
    device, foreground, muted, multitask, daypart, weekend,
    usable: {
      hover: device !== "mobile", // 触屏没有 hover：A4（延迟）不可用
      deepView: foreground === "foreground",
    },
  };
}

export function daypartOf(ts) {
  const [a, b, c] = th("DAYPART_BOUNDS");
  const h = new Date(ts).getHours();
  if (h < a) return "night";
  if (h < b) return "morning";
  if (h < c) return "afternoon";
  return "evening";
}
