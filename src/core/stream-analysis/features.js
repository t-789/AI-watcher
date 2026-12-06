// 特征层：把事实算成分布 / 会话统计 / 完成度 / 序列统计。
//
// 口径纪律（counter/17 §2、M5 §4.2）：
//   · 平台侧 P 按**条数**、用主上下文（首页优先）；
//   · 用户侧 U 按**停留时长加权**、只算点开且播放的内容；
//   · 两者分母不同，输出时都保留，绝不合并成一个数；
//   · 能复用的量一律从 metrics.js 取（computeActivity / computeAttention / median / quantile /
//     variationDistance / toDistribution），不另造同名不同义的量。
//
// 纯函数：不读时钟、不读文件、不联网、不写 console。

import {
  computeActivity,
  computeAttention,
  median,
  quantile,
  toDistribution,
  variationDistance,
} from "./metrics.js";
import { goalDistribution } from "./index.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 浮点统一 4 位（counter/18 §6.4）：跨平台不漂移。 */
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);
const roundMap = (m) => {
  const out = new Map();
  for (const [k, v] of m) out.set(k, round4(v));
  return out;
};

/** Map → 有序 [类目, 权重] 数组（同分按类目字符串升序，保证稳定）。 */
function ranked(dist) {
  return [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
}

/**
 * 用户侧分布：点开且播放的内容，按可见时长加权（没有可见时长时用播放秒数折算）。
 * 与 M5 的 U.dim 同一口径，也是 M1 的 E。
 */
function userDistribution(exposures, openedSet) {
  const acc = new Map();
  for (const e of exposures) {
    if (!e.cat_l1) continue;
    const touched = e.played || openedSet.has(e.bvid);
    if (!touched) continue;
    const w = isNum(e.visible_ms) && e.visible_ms > 0 ? e.visible_ms : isNum(e.play_ms) && e.play_ms > 0 ? e.play_ms : 0;
    if (!(w > 0)) continue;
    acc.set(e.cat_l1, (acc.get(e.cat_l1) ?? 0) + w);
  }
  return toDistribution(acc);
}

/** 会话内的停留中位数（M2 的 REL_SHORT 与 M4 的 invest/short 都用它，只算一次）。 */
function dwellMedian(exposures) {
  const xs = exposures.filter((e) => isNum(e.visible_ms) && e.visible_ms > 0).map((e) => e.visible_ms);
  return { median_ms: round4(median(xs)), q50: round4(quantile(xs, 0.5)), q75: round4(quantile(xs, 0.75)), q90: round4(quantile(xs, 0.9)), n: xs.length };
}

/** 未点开的候选（概览「可以点开看看」用）：同一 bvid 只出现一次，保留曝光次数。 */
function unopened(exposures, openedSet) {
  const byBvid = new Map();
  for (const e of exposures) {
    if (openedSet.has(e.bvid) || e.played) continue;
    const cur = byBvid.get(e.bvid);
    if (cur) {
      cur.exposures += 1;
      cur.last_at = isNum(e.at) ? Math.max(cur.last_at ?? -Infinity, e.at) : cur.last_at;
      continue;
    }
    byBvid.set(e.bvid, {
      bvid: e.bvid,
      title: e.title,
      url: e.url,
      cat_l1: e.cat_l1,
      up_mid: e.up_mid,
      up_name: e.up_name,
      duration_s: e.duration_s,
      exposures: 1,
      first_at: e.at,
      last_at: e.at,
    });
  }
  return [...byBvid.values()];
}

/**
 * 算特征。
 * @param {object} facts buildFacts 的结果
 * @param {object} B baseline
 */
export function buildFeatures(facts, B) {
  const cfg = facts.cfg ?? {};
  const K = cfg.categoryCount ?? 12;
  const exposures = facts.exposures ?? [];
  const openedSet = new Set((facts.opens ?? []).map((o) => o.bvid));

  const activity = computeActivity({
    impressions: exposures,
    opens: facts.opens ?? [],
    plays: facts.plays ?? [],
    searches: facts.searches ?? [],
    run: facts.run,
    cfg,
  });
  const attention = computeAttention({ impressions: exposures }, K);

  // 目标侧：复用 core/index.js 的 goalDistribution（10 主题 → 12 类目），不另造映射。
  const goalDim = facts.goal ? goalDistribution({ goal_topics: facts.goal.topics }, cfg.classes) : null;

  const p = facts.platform?.dist ?? new Map();
  const u = userDistribution(exposures, openedSet);

  const devP = goalDim ? variationDistance(goalDim, p) : null;
  const devU = goalDim ? variationDistance(goalDim, u) : null;
  // 对齐度 = 1 − 总变差（M1 §4.2）：只说明"你说的和你停的是不是一件事"，不说明值不值。
  const align = isNum(devU) ? clamp01(1 - devU) : null;

  const dwell = dwellMedian(exposures);
  const openedRows = exposures.filter((e) => openedSet.has(e.bvid) || e.played);
  const goalCats = goalDim ? new Set(goalDim.keys()) : new Set();
  const hits = openedRows.filter((e) => e.cat_l1 && goalCats.has(e.cat_l1)).length;

  const completeTarget = 1 - (B?.COMPLETE_TOLERANCE ?? 0.02);
  const played = exposures.filter((e) => e.played);
  const completed = played.filter((e) => isNum(e.progress_ratio) && e.progress_ratio >= completeTarget);
  const completeRatio = played.length ? completed.length / played.length : null;

  const durations = exposures.map((e) => e.dur_ms).filter(isNum);
  const attentionKnown = exposures.filter((e) => isNum(e.attention)).length;

  return {
    quality: {
      samples: exposures.length,
      known_rate: round4(facts.quality?.known_rate),
      inferred_rate: round4(facts.quality?.inferred_rate),
      gaze_samples: attention.gazeCount,
      gaze_known_rate: round4(attention.knownRate),
      attention_known: attentionKnown,
    },
    activity,
    attention: {
      gaze_count: attention.gazeCount,
      known_rate: round4(attention.knownRate),
      dist: roundMap(attention.dist),
      top: attention.top ? [attention.top[0], round4(attention.top[1])] : null,
      second: attention.second ? [attention.second[0], round4(attention.second[1])] : null,
      entropy: round4(attention.entropy),
    },
    dims: {
      G: goalDim ? roundMap(goalDim) : null,
      P: { dist: roundMap(p), denom: "count", main_context: facts.platform?.main_context ?? null },
      U: { dist: roundMap(u), denom: "dwell_ms" },
    },
    dev: { P: round4(devP), U: round4(devU) },
    align: round4(align),
    sessions: {
      count: facts.sessions.length,
      lengths_min: facts.sessions.map((s) => (isNum(s.start) && isNum(s.end) ? round4((s.end - s.start) / 60000) : null)),
      fallback_used: (facts.exposures ?? []).some((e) => !e.session_id),
    },
    open: {
      count: activity.openCount,
      ratio: round4(activity.openRatio),
      opened: [...openedSet].sort(),
    },
    play: {
      count: played.length,
      complete_ratio: round4(completeRatio),
      short_play_ratio: round4(activity.shortPlayRatio),
      median_s: round4(activity.playMedianS),
    },
    dwell,
    duration: {
      known: durations.length,
      unknown_ratio: exposures.length ? round4(1 - durations.length / exposures.length) : null,
    },
    hit: {
      opened: openedRows.length,
      hits,
      rate: openedRows.length ? round4(hits / openedRows.length) : null,
      goal_cats: [...goalCats].sort(),
    },
    skip: { rate: round4(activity.skipRate), median_pace_s: round4(activity.paceMedianSec) },
    window: {
      rows: exposures.length,
      span_min: round4(activity.runSpanMin),
      growth: activity.rhythmShift,
    },
    candidates: unopened(exposures, openedSet),
  };
}
