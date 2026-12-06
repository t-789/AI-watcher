// M2 划走（弱负向兴趣事件）
//
// 语义（counter/建模/纯模型/M2_划走.md ③）：
//   划走 = 一次曝光在内容开始播放前后极短时间内结束；作用域只到"这一条"，
//   不陈述原因、不陈述类目偏好、不陈述人的状态；连续同类不升级为"不喜欢这类"（L-34）。
//
// 冻结后的两条关键规则：
//   1. 3–5 秒是**冲突区**：两家工业口径互相矛盾（L-33 的 3s / L-32 的 5s），
//      冲突区只记事实 `conflict`，不判含义；
//   2. 视频本身短于 3 秒时，3 秒口径失效 → `unknown(video_shorter_than_floor)`，
//      不许把"看完一条 2 秒视频"判成强负向。
//
// 纯函数：不读时钟、不联网、不写 console；时间全部来自 facts.run.now。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** 95% 区间；固定统计常数，不是可调阈值。 */
const WILSON_Z = 1.96;

function wilson(k, n, z = WILSON_Z) {
  if (!(n > 0)) return null;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const s = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [round4(Math.max(0, (c - s) / d)), round4(Math.min(1, (c + s) / d))];
}

/** 第 0 步：是不是"真的看见了"。没看见计入分母，不参与判定。 */
export function isSeen(e, B) {
  if (!e || e.gazed !== true) return false;
  if (!isNum(e.visible_ms) || e.visible_ms <= 0) return false;
  if (e.visible_ratio != null && e.visible_ratio < B.VISIBLE_RATIO_MIN) return false;
  if (e.focused === false) return false;
  return true;
}

/**
 * 第 1 步：单条分型。
 * @returns {{kind:string, why:string}}
 *   kind ∈ short_play | conflict | weak_pos | no_play_short | no_play | not_short | unknown
 */
export function classifyExposure(e, B) {
  if (!isSeen(e, B)) return { kind: "unknown", why: "not_seen" };

  if (e.played) {
    if (!isNum(e.play_ms)) return { kind: "unknown", why: "no_play_seconds" };
    // 双守卫之一：视频本身比地板短时，3 秒口径不成立（全看完也只有 <3 秒播放）。
    if (isNum(e.dur_ms) && e.dur_ms < B.PLAY_NEG_STRONG_MS) {
      return { kind: "unknown", why: "video_shorter_than_floor" };
    }
    if (e.play_ms < B.PLAY_NEG_STRONG_MS) return { kind: "short_play", why: "play_lt_3s" };
    if (e.play_ms < B.PLAY_CONFLICT_MS) return { kind: "conflict", why: "play_3to5s" };
    return { kind: "weak_pos", why: "play_ge_5s" };
  }

  // 未进入播放：两条相对/绝对口径都已冻结，可以判"短"，但强度封顶在"没进入"。
  const relOk = isNum(e.attention) && e.attention < B.REL_SHORT;
  const absOk = isNum(e.visible_ms) && e.visible_ms < B.CARD_SHORT_MS;
  if (relOk || absOk) return { kind: "no_play_short", why: relOk ? "rel" : "card" };
  return { kind: "not_short", why: "kept" };
}

/** 第 2 步：同族连续（K 条）。只作候选，不升级为类目结论。 */
function longestStreak(records, B) {
  let best = { cat: null, len: 0 };
  let cur = { cat: null, len: 0 };
  for (const r of records) {
    if (!r.cat_l1) {
      cur = { cat: null, len: 0 };
      continue;
    }
    const short = r.kind === "short_play" || r.kind === "no_play_short";
    if (short && r.cat_l1 === cur.cat) {
      cur.len += 1;
    } else if (short) {
      cur = { cat: r.cat_l1, len: 1 };
    } else {
      cur = { cat: null, len: 0 };
    }
    if (cur.len > best.len) best = { cat: cur.cat, len: cur.len };
  }
  return { ...best, candidate: best.len >= B.K };
}

/**
 * 第 3 步（事后层）：首次连续划走前后，同族后续被点开比例的变化。
 * p_base = 连续段之前的曝光；p_after = 连续段之后的曝光（同族不成立时用全部）。
 * 门槛全部来自 baseline；不足就 unknown，不给结论。
 */
function postHoc(records, ctx, B) {
  if (ctx.directed) return { verdict: "unknown", why: "directed_mode" };
  if (!(ctx.catKnownRate >= B.CAT_KNOWN_MIN)) return { verdict: "unknown", why: "cat_unknown" };
  if (!(ctx.relUnknownRate <= B.REL_UNKNOWN_MAX)) return { verdict: "unknown", why: "no_duration_meta" };

  const firstStreak = records.findIndex((r) => r.kind === "short_play" || r.kind === "no_play_short");
  if (firstStreak < 0) return { verdict: "unknown", why: "no_short_play" };

  const base = records.slice(0, firstStreak);
  const after = records.slice(firstStreak + 1);
  if (base.length < B.N_MIN || after.length < B.N_MIN) {
    return { verdict: "unknown", why: "few_samples", n_base: base.length, n_after: after.length };
  }

  const kB = base.filter((r) => r.played).length;
  const kA = after.filter((r) => r.played).length;
  const ciB = wilson(kB, base.length);
  const ciA = wilson(kA, after.length);
  const rates = {
    p_base: round4(kB / base.length),
    p_after: round4(kA / after.length),
    ci_base: ciB,
    ci_after: ciA,
  };

  if (ciA[1] < ciB[0]) return { verdict: "negative_weak", why: "contact_rate_down", ...rates };
  if (ciA[0] > ciB[1]) return { verdict: "unclear", why: "contact_rate_up", ...rates };
  return { verdict: "unclear", why: "no_significant_change", ...rates };
}

/**
 * M2 总装。
 * @param {object} facts
 * @param {object} feats
 * @param {object} B baseline（冻结）
 */
export function judgeWithdraw(facts, feats, B) {
  const exposures = facts.exposures ?? [];
  if (exposures.length === 0) {
    return {
      module: "M2",
      verdict: "unknown",
      why: "empty",
      family: null,
      kinds: {},
      counts: { n_short_play: 0, n_conflict: 0, n_no_play_short: 0, n_total: 0, n_gazed: 0 },
      rates: { p_base: null, p_after: null, ci_base: null, ci_after: null },
      streak: { cat: null, len: 0, candidate: false },
      evidence_keys: ["facts.exposures"],
    };
  }

  const records = exposures.map((e) => {
    const c = classifyExposure(e, B);
    return { bvid: e.bvid, at: e.at, cat_l1: e.cat_l1, played: e.played, play_ms: e.play_ms, kind: c.kind, why: c.why };
  });

  const kinds = {};
  for (const r of records) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;

  const counts = {
    n_short_play: kinds.short_play ?? 0,
    n_conflict: kinds.conflict ?? 0,
    n_no_play_short: kinds.no_play_short ?? 0,
    n_total: records.length,
    n_gazed: records.filter((r) => r.kind !== "unknown").length,
  };

  const streak = longestStreak(records, B);

  // 定向模式（M2 §4.6 #9）：有方向时只说事实，不给任何归因。
  const directed = facts.goal?.intent_mode === "directed" || (facts.searches ?? []).some((s) => s.query);
  const catKnownRate = exposures.filter((e) => e.cat_l1).length / exposures.length;
  const relUnknownRate = exposures.filter((e) => !isNum(e.attention)).length / exposures.length;
  const post = postHoc(records, { directed, catKnownRate, relUnknownRate }, B);

  // 汇总：单条事实 + 连续候选 + 事后层，三者分开，永不合成一个"不喜欢度"。
  const verdict = post.verdict === "negative_weak" ? "negative_weak" : "unclear";

  return {
    module: "M2",
    verdict,
    // 划走永远只到条目级：类目级 / 人的结论永久禁止（M2 §4.5 第 6 条）。
    scope: "item",
    why: post.why ?? "no_post_hoc",
    family: streak.cat,
    kinds,
    counts,
    rates: {
      p_base: post.p_base ?? null,
      p_after: post.p_after ?? null,
      ci_base: post.ci_base ?? null,
      ci_after: post.ci_after ?? null,
    },
    streak,
    directed,
    post: { verdict: post.verdict, why: post.why },
    // 供措辞层取数：这条"没留住人"的条目清单（只报事实）。
    short_items: records.filter((r) => r.kind === "short_play").map((r) => r.bvid),
    conflict_items: records.filter((r) => r.kind === "conflict").map((r) => r.bvid),
    evidence_keys: [
      "facts.exposures[].play_ms",
      "facts.exposures[].visible_ms",
      "facts.exposures[].duration_s",
      "baseline.PLAY_NEG_STRONG_MS=" + B.PLAY_NEG_STRONG_MS,
      "baseline.PLAY_CONFLICT_MS=" + B.PLAY_CONFLICT_MS,
    ],
  };
}
