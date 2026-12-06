// 事实层：把 mine 库的行整理成「一次分析能直接引用的事实」。
//
// 分层（counter/17 §1）：采集层 → **事实层** → 特征层 → 模型层 → 裁决层 → 话语/概览层
// 本文件只做归一化与连接（join），不算分布、不下判断；分布类口径一律留给特征层复用 metrics.js。
//
// 纯函数铁律：不读时钟、不读文件、不联网、不写 console；时间全部来自 run.now。
// 同一输入两次调用必须逐字节相同 → 所有列表排序都给稳定次序（at → bvid → page_context）。

import { computePlatform } from "./metrics.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const DAY_MS = 86400000;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 稳定排序：时间 → bvid → 页面上下文。缺 at 的行排在最前（不许因为缺失打乱顺序）。 */
function byStableKey(a, b) {
  const at = (isNum(a.at) ? a.at : -Infinity) - (isNum(b.at) ? b.at : -Infinity);
  if (at !== 0) return at;
  const x = String(a.bvid ?? "");
  const y = String(b.bvid ?? "");
  if (x !== y) return x < y ? -1 : 1;
  const p = String(a.page_context ?? "");
  const q = String(b.page_context ?? "");
  if (p !== q) return p < q ? -1 : 1;
  return 0;
}

/** goal_topics / exclusions 可能是数组、对象或 JSON 字符串（与主模块存储形态对齐）。 */
function asArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  if (raw && typeof raw === "object") return Object.entries(raw).map(([k, v]) => ({ t: k, w: v }));
  return [];
}

/** 目标行归一化。present 只由「有没有可用的目标内容」决定，不由开关决定。 */
export function normalizeGoal(row) {
  if (!row || typeof row !== "object") return null;
  const topics = asArray(row.goal_topics ?? row.topics);
  const exclusions = asArray(row.exclusions).map((x) => (typeof x === "string" ? x : x?.t ?? x?.name ?? "")).filter(Boolean);
  const text = typeof row.goal_text === "string" ? row.goal_text : "";
  const override = row.override === true || row.override === 1;
  const reduceRaw = row.reduce_time;
  const reduce_time =
    reduceRaw === true || reduceRaw === 1 || reduceRaw === "true"
      ? true
      : row.intent_mode === "cure" || row.intent_mode === "exam";
  const present = topics.length > 0 || text.trim().length > 0 || override;
  return Object.freeze({
    present,
    profile_id: row.profile_id ?? null,
    text: text.slice(0, 4000),
    intent_mode: typeof row.intent_mode === "string" ? row.intent_mode : null,
    topics: topics
      .map((t) => ({ t: String(t?.t ?? t?.topic ?? t?.name ?? ""), w: isNum(t?.w ?? t?.weight) ? (t.w ?? t.weight) : 1 }))
      .filter((t) => t.t),
    exclusions,
    exploration_level: isNum(row.exploration_level) ? clamp01(row.exploration_level) : 0.5,
    override,
    reduce_time,
    effective_from: isNum(row.updated_at) ? row.updated_at : null,
    version: isNum(row.version) ? row.version : null,
    source: row.source ?? null,
  });
}

function normalizeItems(items) {
  const map = new Map();
  for (const it of items ?? []) {
    const bvid = String(it?.bvid ?? it?.content_id ?? "");
    if (!bvid) continue;
    const duration_s = isNum(it.duration_s) ? it.duration_s : null;
    map.set(bvid, {
      bvid,
      title: it.title ?? null,
      url: it.url ?? it.link ?? null,
      up_mid: it.up_mid != null ? String(it.up_mid) : null,
      up_name: it.up_name ?? null,
      duration_s,
      dur_ms: isNum(duration_s) && duration_s > 0 ? duration_s * 1000 : null,
      cat_l1: it.cat_l1 ?? null,
      cat_source: it.cat_source ?? "unknown",
      pubdate_ts: isNum(it.pubdate_ts) ? it.pubdate_ts : null,
      view_count: isNum(it.view_count) ? it.view_count : null,
      is_ad: !!it.is_ad,
    });
  }
  return map;
}

/** 播放行按 bvid 归并：同一条内容多次播放取最大播放秒数与最大进度（与 store 的 MAX 口径一致）。 */
function indexPlays(plays) {
  const byBvid = new Map();
  for (const p of plays ?? []) {
    const bvid = String(p?.bvid ?? "");
    if (!bvid) continue;
    const prev = byBvid.get(bvid);
    const seconds = isNum(p.play_seconds) ? p.play_seconds : null;
    const progress = isNum(p.progress_ratio) ? p.progress_ratio : null;
    byBvid.set(bvid, {
      bvid,
      at: isNum(p.at) ? p.at : prev?.at ?? null,
      session_id: p.session_id ?? prev?.session_id ?? null,
      play_seconds: isNum(seconds) ? Math.max(seconds, prev?.play_seconds ?? -Infinity) : prev?.play_seconds ?? null,
      progress_ratio: isNum(progress) ? Math.max(progress, prev?.progress_ratio ?? -Infinity) : prev?.progress_ratio ?? null,
    });
  }
  return byBvid;
}

/** 会话切分（M6-G5）：session_id 优先；缺失时按相邻曝光间隔 > SESSION_GAP_MIN 切段。 */
function splitSessions(rows, gapMs) {
  const sessions = [];
  let cur = null;
  let lastAt = null;
  for (const r of rows) {
    const sid = r.session_id ?? null;
    let startNew = false;
    if (!cur) startNew = true;
    else if (sid && cur.id && sid !== cur.id) startNew = true;
    else if (isNum(r.at) && isNum(lastAt) && r.at - lastAt > gapMs) startNew = true;
    if (startNew) {
      cur = { id: sid, start: r.at ?? null, end: r.at ?? null, count: 0, index: sessions.length };
      sessions.push(cur);
    }
    cur.count += 1;
    if (isNum(r.at)) {
      cur.start = isNum(cur.start) ? Math.min(cur.start, r.at) : r.at;
      cur.end = isNum(cur.end) ? Math.max(cur.end, r.at) : r.at;
    }
    if (isNum(r.at)) lastAt = r.at;
  }
  return sessions;
}

/** 平台侧主上下文（与 core/index.js 同一口径：首页优先，没有首页才用相关推荐）。 */
function pickMainContext(counts, cfg) {
  const preferred = cfg?.context?.main;
  if ((preferred === "home" || preferred === "video_related") && counts[preferred] > 0) return preferred;
  if (counts.home > 0) return "home";
  if (counts.video_related > 0) return "video_related";
  return null;
}

/**
 * 把输入行整理成 Facts。
 * @param {object} input
 *   items / impressions / opens / plays / searches / goal / run / cfg
 * @returns {object} Facts（不可变视图；列表按稳定次序排好）
 */
export function buildFacts(input) {
  const cfg = input?.cfg ?? {};
  const run = input?.run ?? { runId: null, startedAt: null, now: null };
  const B = input?.baseline ?? null;
  // 会话切分间隔来自 baseline（M6-G5 的 SESSION_GAP_MIN）。这里的 30 只在"调用方没传基准"
  // 的路径上兜底，运行路径（profile.js）一定传 baseline，不走这个字面量。
  const sessionGapMs = (B?.SESSION_GAP_MIN ?? 30) * 60000;

  const items = normalizeItems(input?.items);
  const playByBvid = indexPlays(input?.plays);

  const sortKey = (e) => ({
    at: isNum(e.at) ? e.at : null,
    bvid: e.bvid != null ? String(e.bvid) : null,
    page_context: e.page_context ?? "home",
  });

  const exposures = [];
  for (const e of input?.impressions ?? []) {
    const bvid = String(e?.bvid ?? "");
    if (!bvid) continue;
    const item = items.get(bvid) ?? null;
    const play = playByBvid.get(bvid) ?? null;
    const play_ms = isNum(play?.play_seconds) ? play.play_seconds * 1000 : null;
    const dur_ms = item?.dur_ms ?? null;
    const attention = isNum(dur_ms) && dur_ms > 0 && isNum(e.visible_ms) ? clamp01(e.visible_ms / dur_ms) : null;
    exposures.push({
      ...sortKey(e),
      bvid,
      session_id: e.session_id ?? null,
      rank: isNum(e.rank) ? e.rank : null,
      entry_index: isNum(e.entry_index) ? e.entry_index : null,
      visible_ms: isNum(e.visible_ms) ? e.visible_ms : null,
      visible_ratio: isNum(e.visible_ratio) ? clamp01(e.visible_ratio) : null,
      gazed: e.gazed === true || e.gazed === 1,
      focused: e.focused === false || e.focused === 0 ? false : e.focused === true || e.focused === 1 ? true : null,
      // 字段名一律用 cat_l1：metrics.js 与事件层都按这个名字取类目，内部层不另造 cat。
      cat_l1: item?.cat_l1 ?? e.cat_l1 ?? null,
      cat_source: item?.cat_source ?? e.cat_source ?? "unknown",
      up_mid: item?.up_mid ?? null,
      up_name: item?.up_name ?? null,
      title: item?.title ?? null,
      url: item?.url ?? null,
      pubdate_ts: item?.pubdate_ts ?? null,
      view_count: item?.view_count ?? null,
      is_ad: !!item?.is_ad,
      duration_s: item?.duration_s ?? null,
      dur_ms,
      played: !!play,
      play_ms,
      progress_ratio: isNum(play?.progress_ratio) ? play.progress_ratio : null,
      play_at: isNum(play?.at) ? play.at : null,
      attention,
      keyword: e.keyword ?? null,
    });
  }
  exposures.sort(byStableKey);

  const plays = [...(input?.plays ?? [])]
    .filter((p) => p && p.bvid)
    .map((p) => ({
      bvid: String(p.bvid),
      at: isNum(p.at) ? p.at : null,
      session_id: p.session_id ?? null,
      play_seconds: isNum(p.play_seconds) ? p.play_seconds : null,
      progress_ratio: isNum(p.progress_ratio) ? p.progress_ratio : null,
    }))
    .sort(byStableKey);

  const opens = [...(input?.opens ?? [])]
    .filter((o) => o && o.bvid)
    .map((o) => ({ bvid: String(o.bvid), at: isNum(o.at) ? o.at : null, session_id: o.session_id ?? null }))
    .sort(byStableKey);

  const searches = [...(input?.searches ?? [])]
    .filter((s) => s && (s.keyword || s.query))
    .map((s) => ({
      query: String(s.keyword ?? s.query ?? ""),
      at: isNum(s.at) ? s.at : null,
      session_id: s.session_id ?? null,
    }))
    .sort(byStableKey);

  const sessions = splitSessions(exposures, sessionGapMs);

  const ctxCounts = { home: 0, search: 0, video_related: 0 };
  for (const e of exposures) {
    const c = e.page_context || "home";
    if (Object.hasOwn(ctxCounts, c)) ctxCounts[c] += 1;
  }
  const mainContext = pickMainContext(ctxCounts, cfg);
  const mainImps = exposures.filter((e) => (e.page_context || "home") === mainContext);

  const ats = exposures.map((e) => e.at).filter(isNum);
  const start = ats.length ? Math.min(...ats) : null;
  const end = ats.length ? Math.max(...ats) : null;

  // 平台侧分布复用 metrics.computePlatform（不另造同名口径），特征层直接用这份结果。
  const K = cfg?.categoryCount ?? 12;
  const platform = computePlatform({ impressions: mainImps, run, cfg }, K);

  const goal = normalizeGoal(input?.goal);

  return {
    run: { runId: run.runId ?? null, startedAt: run.startedAt ?? null, now: isNum(run.now) ? run.now : null },
    cfg,
    window: {
      start,
      end,
      days: isNum(start) && isNum(end) ? (end - start) / DAY_MS : null,
    },
    items,
    exposures,
    plays,
    opens,
    searches,
    sessions,
    goal,
    platform: {
      main_context: mainContext,
      dist: platform.dist,
      ranked: platform.ranked,
      entropy: platform.entropy,
      knownRate: platform.knownRate,
      inferredRate: platform.inferredRate,
      repeatRate: platform.repeatRate,
      authorHhi: platform.authorHhi,
      authorRunMax: platform.authorRunMax,
      ctx_counts: ctxCounts,
    },
    quality: {
      samples: exposures.length,
      known_rate: platform.knownRate,
      known_count: platform.knownCount,
      inferred_rate: platform.inferredRate,
    },
    counts: {
      impressions: exposures.length,
      gazed: exposures.filter((e) => e.gazed).length,
      opens: opens.length,
      plays: plays.length,
      searches: searches.length,
      items: items.size,
      sessions: sessions.length,
    },
  };
}
