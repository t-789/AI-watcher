// 测试夹具：构造一份"什么都不触发"的中性指标对象，测试逐项覆盖。
// 只给测试与手动工具用，不进生产代码。

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

function deepMerge(base, over) {
  if (!isObj(over)) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObj(v) && isObj(base?.[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function rows(n, gapMs = 15000, startAt = 1794900000000) {
  return Array.from({ length: n }, (_, i) => ({
    bvid: "BV" + String(i).padStart(9, "0"),
    at: startAt + i * gapMs,
    visible_ms: 5000,
    visible_ratio: 1,
    gazed: i % 2 === 0,
    focused: true,
    session_id: "s1",
    page_context: "home",
    rank: i + 1,
    cat_l1: "游戏",
    up_mid: String(i % 10),
    up_name: "UP" + (i % 10),
    view_count: 1000 + i * 10,
    is_ad: false,
    title: "样本 " + i,
    pubdate_ts: startAt - 3600000,
    duration_s: 300,
  }));
}

const RANKED = [
  ["游戏", 0.3],
  ["知识", 0.2],
  ["生活", 0.2],
  ["美食", 0.15],
  ["影视", 0.15],
];

/** 中性基线：所有事件都应为 off。 */
export function makeMetrics(over = {}) {
  const base = {
    run: { runId: "r", startedAt: 1794900000000, span_min: 10 },
    activity: {
      impCount: 40,
      gazeCount: 20,
      gazeRatio: 0.5,
      openCount: 4,
      openRatio: 0.1,
      cardDwellMedianMs: 3000,
      cardDwellLongest: { bvid: "BV000000001", ms: 4000, title: "样本 1" },
      playCount: 3,
      playMedianS: 30,
      completeRatio: 0.2,
      shortPlayRatio: 0.5,
      sessionCount: 1,
      longestSessionMin: 10,
      runSpanMin: 10,
      paceMedianSec: 20,
      rhythmShift: 0,
      continuousMin: 10,
      skipRate: 0.3,
      nightCount: 0,
      nightRatio: 0,
      searchCount: 0,
    },
    attention: {
      gazeCount: 20,
      knownGaze: 10,
      knownRate: 1,
      dist: new Map(RANKED),
      ranked: RANKED,
      top: RANKED[0],
      second: RANKED[1],
      entropy: 0.7,
    },
    platform: {
      impCount: 40,
      uniqueCount: 40,
      knownCount: 40,
      knownRate: 1,
      inferredRate: 0.2,
      dist: new Map(RANKED),
      ranked: RANKED,
      entropy: 0.7,
      repeatRate: 0,
      repeatGapMedian: null,
      authorHhi: 0.1,
      authorCount: 20,
      topAuthorShare: 0.1,
      topAuthorName: "UP1",
      authorRunMax: 1,
      authorRunName: "UP1",
      fresh24Share: 0.5,
      freshOldShare: 0.1,
      freshKnown: 40,
      freshBuckets: { h24: 20, d7: 16, old: 4, unknown: 0 },
      headShare: 0.1,
      headCut: 1000,
      gapK: 3,
      perCatGap: new Map(),
      noveltyCount: 0,
      adCount: 0,
      adGap: null,
      persona: null,
      ctx_counts: { home: 40, search: 0, video_related: 0 },
      main_context: "home",
      other_contexts: [],
    },
    window: { rows: rows(40), skipRate: 0.3, spanMin: 9.75, growth: 1, truncatedBy: null },
    situation: {
      S: "S2",
      K: "K2",
      gazeK: "K2",
      cat: "long_tail",
      H: "mid",
      rep: "none",
      auth: "spread",
      fresh: "mix",
      head: "low",
      dwell: "mid",
      conv: "low",
      sess: "single",
      shift: "flat",
      ad: "no",
    },
    history: { daysActive: 0, visitsToday: 1, sinceLastMin: null, prevDurations: [], recurStreak: 0, records: [] },
    goal: null,
    walkthrough: null,
    attentionShift: null,
  };
  return deepMerge(base, over);
}

/** 一份最小可用的 cfg（只含事件层需要的 events 段）。 */
export const TEST_CFG = {
  events: {
    version: 1,
    hint_ratio: 0.6,
    stuck: { skip_min: 0.6, continuous_min: 25, growth_min: 1.0, open_max: 0.3, complete_max: 0.5 },
    relaxing: { complete_min: 0.5, open_min: 0.3, skip_max: 0.5, continuous_max: 60 },
    fast_picking: { skip_min: 0.5, open_min: 0.3, complete_min: 0.2 },
    scroll_no_watch: { skip_min: 0.6, open_max: 0.2, span_min: 10 },
    supply_outpaces: { pace_max: 15, open_max: 0.2, imp_min: 50, skip_min: 0.4 },
    narrows: { entropy_max: 0.45, top_min: 0.5, cats_max: 4, known_min: 0.6, search_share_max: 0.3 },
    repeats: { repeat_min: 0.35, run_min: 3, imp_min: 20 },
    single_source: { hhi_min: 0.4, top_share_min: 0.3, authors_max: 20 },
    probing: { novel_min: 2, novel_share_min: 0.2 },
    only_hits: { head_min: 0.5, imp_min: 30, fresh_known_min: 0.5 },
    goal: { drift_min: 0.3, aligned_max: 0.2 },
    attention_switch: { shift_min: 0.15, gaze_min: 40, known_min: 0.6 },
    accelerating: { imp_min: 30 },
    walkthrough: { steps_min: 3, entries_max: 3 },
    recurring: { days_min: 3, streak_min: 3 },
    longer: { records_min: 3, ratio_min: 1.5 },
    maybe_labeled: { imp_min: 100, known_min: 0.5, top_min: 0.3 },
  },
};

export { rows as makeRows };
