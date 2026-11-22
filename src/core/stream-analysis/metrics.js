// mine 指标层：把归一化后的事件/内容算成"可出句子的量"。
// 属 src/core/stream-analysis：纯函数。now / cfg 全部由参数传入。
//
// 三组指标对应三块界面（counter/07 §4）：
//   A 这次我看了什么   —— 曝光、注视、停留、会话、节奏
//   B 这次的注意力     —— 在 gazed 子集上的类别分配（不是"长期兴趣"）
//   C 平台在给你什么   —— 在 impression 全集上的分布与节奏
//
// 口径铁律（counter/02 §3）：平台侧用 impression，用户侧用 gazed。
// 混用会让"平台给了什么"和"你看了什么"变成同一张图。

import { freshnessBucket } from "./format.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// ---------- 基础统计 ----------

/** 中位数（偶数个取中间两数均值）；空数组返回 null。 */
export function median(values) {
  const xs = values.filter(isNum).slice().sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = xs.length >> 1;
  return xs.length % 2 === 1 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/** 分位数（线性插值）；空数组返回 null。 */
export function quantile(values, q) {
  const xs = values.filter(isNum).slice().sort((a, b) => a - b);
  if (xs.length === 0) return null;
  if (xs.length === 1) return xs[0];
  const pos = (xs.length - 1) * Math.max(0, Math.min(1, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return xs[lo];
  return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
}

/**
 * 归一化熵：H = −Σ p log₂p / log₂K，值域 [0,1]。
 * K 取自配置（类别数），不硬编码 12（counter/00 C-1）。
 */
export function normalizedEntropy(dist, K) {
  const entries = [...dist.values()].filter((w) => isNum(w) && w > 0);
  const total = entries.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !(K > 1)) return null;
  let h = 0;
  for (const w of entries) {
    const p = w / total;
    h -= p * Math.log2(p);
  }
  return Math.max(0, Math.min(1, h / Math.log2(K)));
}

/** 赫芬达尔指数（作者集中度）：Σ (n_i/N)²，值域 (0,1]。 */
export function hhi(counts) {
  let total = 0;
  for (const n of counts) total += n;
  if (!(total > 0)) return null;
  let sum = 0;
  for (const n of counts) sum += (n / total) ** 2;
  return sum;
}

/** 总变差：D = ½ Σ|a−b|，值域 [0,1]。**对外叫"差异度"，不叫距离**。 */
export function variationDistance(a, b, keys) {
  const all = keys && keys.length ? keys : new Set([...a.keys(), ...b.keys()]);
  let sum = 0;
  let aTotal = 0;
  let bTotal = 0;
  for (const k of all) {
    aTotal += a.get(k) ?? 0;
    bTotal += b.get(k) ?? 0;
  }
  if (!(aTotal > 0) || !(bTotal > 0)) return null;
  for (const k of all) sum += Math.abs((a.get(k) ?? 0) / aTotal - (b.get(k) ?? 0) / bTotal);
  return sum / 2;
}

/** 把计数 Map 归一化成分布 Map（和为 1）。 */
export function toDistribution(countMap) {
  const out = new Map();
  let total = 0;
  for (const v of countMap.values()) total += v;
  if (!(total > 0)) return out;
  for (const [k, v] of countMap) out.set(k, v / total);
  return out;
}

function bump(map, key, by = 1) {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + by);
}

/** 按索引排序后取相邻差，得到"间隔序列"。 */
function gapsOfIndexes(indexes) {
  const xs = indexes.slice().sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < xs.length; i += 1) gaps.push(xs[i] - xs[i - 1] - 1);
  return gaps;
}

// ---------- 分块计算 ----------

/** A 组：曝光/注视/打开/播放/会话/节奏。 */
export function computeActivity(input) {
  const { impressions, opens, plays, run, cfg } = input;
  const imp = impressions ?? [];
  const opn = opens ?? [];
  const ply = plays ?? [];
  const startedAt = run?.startedAt ?? null;
  const now = run?.now ?? null;

  const gazeImps = imp.filter((e) => e.gazed);
  const gazeCount = gazeImps.length;

  // 卡片驻留：一次曝光的可见时长（秒）
  const dwells = imp.filter((e) => isNum(e.visible_ms) && e.visible_ms > 0).map((e) => e.visible_ms);
  const longest = imp.reduce((best, e) => {
    if (!isNum(e.visible_ms)) return best;
    if (!best || e.visible_ms > best.visible_ms) return e;
    return best;
  }, null);

  // 播放层：短停留占比与完播率
  const progress = ply.filter((p) => isNum(p.progress_ratio)).map((p) => p.progress_ratio);
  const playSeconds = ply.filter((p) => isNum(p.play_seconds)).map((p) => p.play_seconds);
  const completeTarget = cfg?.structure?.complete_progress ?? 0.8;
  const shortPlayS = cfg?.activity?.shortPlayS ?? 3;
  const completeRatio = progress.length ? progress.filter((p) => p >= completeTarget).length / progress.length : null;
  const shortPlayRatio = playSeconds.length ? playSeconds.filter((s) => s < shortPlayS).length / playSeconds.length : null;

  // 会话：按 session_id 归并，计算长度（首末事件跨度）
  const sessionMap = new Map();
  for (const e of imp) {
    if (!e.session_id) continue;
    const row = sessionMap.get(e.session_id) ?? { first: e.at, last: e.at, count: 0 };
    row.first = Math.min(row.first, e.at);
    row.last = Math.max(row.last, e.at);
    row.count += 1;
    sessionMap.set(e.session_id, row);
  }
  for (const e of opn) {
    if (!e.session_id) continue;
    const row = sessionMap.get(e.session_id) ?? { first: e.at, last: e.at, count: 0 };
    row.first = Math.min(row.first, e.at);
    row.last = Math.max(row.last, e.at);
    sessionMap.set(e.session_id, row);
  }
  const sessionLengthsMin = [...sessionMap.values()].map((r) => (r.last - r.first) / 60000);
  const sessionCount = sessionMap.size;

  // 节奏：相邻曝光的时间间隔中位数（秒）
  const times = imp.map((e) => e.at).filter(isNum).sort((a, b) => a - b);
  const paceGapsSec = [];
  for (let i = 1; i < times.length; i += 1) paceGapsSec.push((times[i] - times[i - 1]) / 1000);
  const paceMedianSec = median(paceGapsSec);

  // 前后段节奏：按曝光序号对半分（不是按时间，避免空档影响）
  let rhythmShift = null;
  if (imp.length >= 20) {
    const half = Math.floor(imp.length / 2);
    const first = gapsOfTimes(imp.slice(0, half));
    const second = gapsOfTimes(imp.slice(half));
    const a = median(first);
    const b = median(second);
    if (isNum(a) && isNum(b) && a > 0) rhythmShift = b < a * 0.85 ? -1 : b > a * 1.15 ? 1 : 0;
  }

  // 连续刷：最长"没有超过 pause_gap 的停顿"的连续段
  const pauseMs = (cfg?.structure?.pause_gap_minutes ?? 3) * 60000;
  let continuousMs = 0;
  let streakStart = null;
  let streakEnd = null;
  for (let i = 0; i < times.length; i += 1) {
    if (i === 0 || times[i] - times[i - 1] > pauseMs) {
      streakStart = times[i];
      streakEnd = times[i];
    } else {
      streakEnd = times[i];
    }
    const span = streakEnd - streakStart;
    if (span > continuousMs) continuousMs = span;
  }

  // 掠过率：可见时长 < 阈值的曝光占比（电脑端靠卡片驻留判断"一眼没看就走"）
  const shortMs = cfg?.structure?.short_stay_ms ?? 3000;
  const withDwell = imp.filter((e) => isNum(e.visible_ms));
  const skipRate = withDwell.length ? withDwell.filter((e) => e.visible_ms < shortMs).length / withDwell.length : null;

  // 0–6 点占比：按本地时间
  const nightCount = imp.filter((e) => {
    const h = new Date(e.at).getHours();
    return h >= 0 && h < 6;
  }).length;

  // 本次时长 = 曝光数据自身的跨度。
  // 为什么不用 (now - startedAt)：服务先启动、数据后补录时，进程只跑了几秒而数据横跨半小时，
  // 会写出"时长不足 1 分钟"却同时判"你已经很难停下来"这种自相矛盾的话。
  const atList = imp.map((e) => e.at).filter((v) => isNum(v));
  const dataSpanMin = atList.length >= 2 ? (Math.max(...atList) - Math.min(...atList)) / 60000 : null;
  const runSpanMin = isNum(dataSpanMin)
    ? dataSpanMin
    : isNum(startedAt) && isNum(now)
      ? (now - startedAt) / 60000
      : null;

  return {
    impCount: imp.length,
    gazeCount,
    gazeRatio: imp.length ? gazeCount / imp.length : null,
    openCount: opn.length,
    openRatio: imp.length ? opn.length / imp.length : null,
    cardDwellMedianMs: median(dwells),
    cardDwellLongest: longest ? { bvid: longest.bvid, ms: longest.visible_ms, title: longest.title ?? null } : null,
    playCount: ply.length,
    playMedianS: median(playSeconds),
    completeRatio,
    shortPlayRatio,
    sessionCount,
    longestSessionMin: sessionLengthsMin.length ? Math.max(...sessionLengthsMin) : null,
    runSpanMin,
    paceMedianSec,
    rhythmShift,
    continuousMin: continuousMs > 0 ? continuousMs / 60000 : 0,
    skipRate,
    nightCount,
    nightRatio: imp.length ? nightCount / imp.length : null,
    searchCount: (input.searches ?? []).length,
  };
}

function gapsOfTimes(list) {
  const gaps = [];
  for (let i = 1; i < list.length; i += 1) gaps.push((list[i].at - list[i - 1].at) / 1000);
  return gaps;
}

/** B 组：注意力（gazed 子集，按可见时长加权）。 */
export function computeAttention(input, K) {
  const gaze = (input.impressions ?? []).filter((e) => e.gazed);
  const weights = new Map();
  for (const e of gaze) {
    const cat = e.cat_l1;
    if (!cat) continue;
    const w = isNum(e.visible_ms) && e.visible_ms > 0 ? e.visible_ms : 1;
    bump(weights, cat, w);
  }
  const dist = toDistribution(weights);
  const ranked = [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  const known = gaze.filter((e) => e.cat_l1).length;
  const total = gaze.length;
  return {
    gazeCount: total,
    knownGaze: known,
    knownRate: total ? known / total : null,
    dist,
    ranked,
    top: ranked[0] ?? null,
    second: ranked[1] ?? null,
    entropy: normalizedEntropy(dist, K),
  };
}

/** C 组：平台输出（impression 全集）。 */
export function computePlatform(input, K) {
  const imp = input.impressions ?? [];
  const cfg = input.cfg ?? {};
  const st = cfg.structure ?? {};

  // 类别分布（只在已知子集上估，并单独报已知率；另记"推断出来"的占比）
  const catCounts = new Map();
  let known = 0;
  let inferred = 0;
  for (const e of imp) {
    if (!e.cat_l1) continue;
    known += 1;
    if (e.cat_source === "inferred") inferred += 1;
    bump(catCounts, e.cat_l1);
  }
  const dist = toDistribution(catCounts);

  // 重复：1 − 唯一内容数 / 曝光数；重复间隔按"同一 bvid 两次出现之间夹的条数"
  const seen = new Set();
  const indexByBvid = new Map();
  const repeatGaps = [];
  imp.forEach((e, i) => {
    if (seen.has(e.bvid)) {
      const prev = indexByBvid.get(e.bvid);
      repeatGaps.push(i - prev - 1);
    } else {
      seen.add(e.bvid);
    }
    indexByBvid.set(e.bvid, i);
  });
  const repeatRate = imp.length ? 1 - seen.size / imp.length : null;

  // 作者集中度（以曝光条数计）
  // mid → 昵称：界面上必须说人话，不能把 "0" 这种 id 当名字（中期验证发现）
  const nameByMid = new Map();
  for (const e of imp) {
    const key = e.up_mid ?? e.up_name ?? null;
    if (key != null && e.up_name && !nameByMid.has(String(key))) nameByMid.set(String(key), String(e.up_name));
  }
  const authorCounts = new Map();
  for (const e of imp) bump(authorCounts, e.up_mid ?? e.up_name ?? null);
  const authorHhi = authorCounts.size ? hhi([...authorCounts.values()]) : null;
  const topAuthor = [...authorCounts.entries()].sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0])))[0] ?? null;
  const topAuthorShare = topAuthor && imp.length ? topAuthor[1] / imp.length : null;

  // 同作者连击：连续同一作者的**最长**条数
  let runMax = 0;
  let runAuthor = null;
  let cur = null;
  let curLen = 0;
  for (const e of imp) {
    const key = e.up_mid ?? e.up_name ?? null;
    if (key && key === cur) curLen += 1;
    else {
      cur = key;
      curLen = 1;
    }
    if (curLen > runMax) {
      runMax = curLen;
      runAuthor = e.up_name ?? null;
    }
  }

  // 时效：用发布时间估计值算分桶
  const now = input.run?.now ?? null;
  const buckets = cfg?.platform?.freshness_buckets_hours ?? [24, 168, 720];
  const freshBuckets = new Array(buckets.length + 1).fill(0);
  let freshKnown = 0;
  for (const e of imp) {
    if (!isNum(e.pubdate_ts) || !isNum(now)) continue;
    const ageH = (now - e.pubdate_ts) / 3600000;
    const idx = freshnessBucket(ageH, buckets);
    if (idx >= 0) {
      freshBuckets[idx] += 1;
      freshKnown += 1;
    }
  }
  const fresh24Share = freshKnown ? freshBuckets[0] / freshKnown : null;
  const freshOldShare = freshKnown ? freshBuckets[buckets.length] / freshKnown : null;

  // 头部度：曝光中"播放量位于前 p%"的占比
  const views = imp.map((e) => e.view_count).filter(isNum).sort((a, b) => a - b);
  const topPct = st.head_top_pct ?? 0.1;
  const cut = views.length ? quantile(views, 1 - topPct) : null;
  const headShare = isNum(cut) && views.length ? imp.filter((e) => isNum(e.view_count) && e.view_count >= cut).length / imp.length : null;

  // 同类间隔：同一类别相邻两次出现之间夹的条数，取中位
  const catIndexes = new Map();
  imp.forEach((e, i) => {
    if (!e.cat_l1) return;
    const arr = catIndexes.get(e.cat_l1) ?? [];
    arr.push(i);
    catIndexes.set(e.cat_l1, arr);
  });
  const perCatGap = new Map();
  for (const [cat, idxs] of catIndexes) {
    if (idxs.length < 2) continue;
    perCatGap.set(cat, median(gapsOfIndexes(idxs)));
  }
  const gapK = perCatGap.size ? median([...perCatGap.values()]) : null;

  // 新类目：后半段首次出现（前半段没有）的类目数
  let noveltyCount = null;
  if (imp.length >= 10) {
    const half = Math.floor(imp.length / 2);
    const firstHalf = new Set(imp.slice(0, half).map((e) => e.cat_l1).filter(Boolean));
    const secondHalf = new Set(imp.slice(half).map((e) => e.cat_l1).filter(Boolean));
    if (firstHalf.size > 0) {
      let n = 0;
      for (const c of secondHalf) if (!firstHalf.has(c)) n += 1;
      noveltyCount = n;
    }
  }

  // 广告位间隔
  const adIndexes = [];
  imp.forEach((e, i) => {
    if (e.is_ad) adIndexes.push(i);
  });
  const adCount = adIndexes.length;
  const adGap = adCount >= 2 ? median(gapsOfIndexes(adIndexes)) : null;

  // 平台可能归类：argmax + 份额
  const persona = dist.size ? [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))[0] : null;

  return {
    impCount: imp.length,
    uniqueCount: seen.size,
    knownCount: known,
    knownRate: imp.length ? known / imp.length : null,
    inferredRate: known ? inferred / known : null,
    dist,
    ranked: [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0])),
    entropy: normalizedEntropy(dist, K),
    repeatRate,
    repeatGapMedian: repeatGaps.length ? median(repeatGaps) : null,
    authorHhi,
    authorCount: authorCounts.size,
    topAuthorShare,
    // 取不到昵称就给 null，由展示层用「同一个 UP 主」这种中性说法，绝不回退成 id
    topAuthorName: topAuthor ? (nameByMid.get(String(topAuthor[0])) ?? null) : null,
    authorRunMax: runMax || null,
    authorRunName: runAuthor != null ? (nameByMid.get(String(runAuthor)) ?? null) : null,
    fresh24Share,
    freshOldShare,
    freshKnown,
    freshBuckets,
    headShare,
    headCut: cut,
    gapK,
    perCatGap,
    noveltyCount,
    adCount,
    adGap,
    persona: persona ? { cat: persona[0], share: persona[1] } : null,
  };
}

/** 决策窗口：最近 N 条曝光，且跨度不超过 max_span_min（counter/02 §4.3）。 */
export function takeDecisionWindow(impressions, cfg) {
  const w = cfg?.window ?? {};
  const maxItems = w.items ?? 30;
  const maxSpanMin = w.max_span_min ?? 10;
  const list = impressions ?? [];
  if (list.length === 0) return { rows: [], spanMin: 0, truncatedBy: "empty" };
  const tail = list.slice(-maxItems);
  const first = tail[0].at;
  const last = tail[tail.length - 1].at;
  const spanMin = (last - first) / 60000;
  const within = tail.filter((e) => last - e.at <= maxSpanMin * 60000);
  return {
    rows: within,
    spanMin: (within.length ? (within[within.length - 1].at - within[0].at) / 60000 : 0),
    truncatedBy: within.length < tail.length ? "span" : "items",
  };
}

/**
 * 决策窗口内的曝光加速比：后 1/3 的出现速率 ÷ 前 1/3。
 * 用于事件 E1/E4/E5 的「浏览仍在继续」判据（counter/10 §3）。
 * 样本不足或跨度为零时返回 null（调用方据此判为不满足）。
 */
export function windowGrowth(rows) {
  const list = (rows ?? []).filter((r) => isNum(r.at)).sort((a, b) => a.at - b.at);
  if (list.length < 12) return null;
  const third = Math.floor(list.length / 3);
  if (third < 2) return null;
  const rate = (seg) => {
    if (seg.length < 2) return null;
    const span = seg[seg.length - 1].at - seg[0].at;
    if (!(span > 0)) return null;
    return (seg.length - 1) / span;
  };
  const first = rate(list.slice(0, third));
  const last = rate(list.slice(list.length - third));
  if (!isNum(first) || !isNum(last) || first <= 0) return null;
  return Number((last / first).toFixed(3));
}
