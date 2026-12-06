// M5 目标与停留：三种不一致（分开存、分开算、分开说，永不合成一个总分）。
//
// ① 目标 vs 平台（P.dim，按条数）——只能告知
// ② 目标 vs 自己（U.dim，按停留时长加权）——可以建议
// ③ 时间 vs 投入（U 内部）——只能事后提示，且必须有事前"目标外任务"证据
//
// 硬约束（counter/建模/纯模型/M5_目标与停留.md §3、§4.8）：
//   · 只在事后说（本层在 profile 组装时求值，天然是事后；输出标 timing:"post_hoc"）；
//   · 两个分母都输出，不强行统一；
//   · 归因不到平台：结果里不含"平台不给/限流/故意"这类字段。
//
// 纯函数：不读时钟、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

function argmax(dist) {
  if (!dist || dist.size === 0) return null;
  const sorted = [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  return sorted[0][0];
}

function share(dist, cat) {
  if (!dist || !cat) return 0;
  return dist.get(cat) ?? 0;
}

/** 与目标相关的"目标外任务"证据：只有文本里写了期限/之后的安排才算（L-17 的前置条件）。 */
const HORIZON_RE = /等会儿|等一会|之后|还要|明天|后天|这周|下周|月底|期末|待会/;

function hasOtherGoalEvidence(goal) {
  if (!goal) return false;
  const h = goal.horizon;
  if (h && (Array.isArray(h) ? h.length > 0 : true)) return true;
  return typeof goal.text === "string" && HORIZON_RE.test(goal.text);
}

/**
 * ③ 时间 vs 投入：会话内"久但没有投入迹象"的停留占比。
 * 投入 = 进度达到完成线 ∨ 点开过 ∨ 有与该条内容相关的搜索。
 */
function uninvestedRatio(facts, feats, B) {
  const medianDwell = feats.dwell?.median_ms;
  if (!isNum(medianDwell) || medianDwell <= 0) return null;
  const openedSet = new Set((facts.opens ?? []).map((o) => o.bvid));
  const completeAt = 1 - B.COMPLETE_TOLERANCE;
  let longMs = 0;
  let uninvestedMs = 0;
  for (const e of facts.exposures ?? []) {
    if (!isNum(e.visible_ms) || e.visible_ms <= 0) continue;
    longMs += e.visible_ms;
    const longDwell = e.visible_ms > medianDwell * B.invest_mult;
    if (!longDwell) continue;
    const invested =
      (isNum(e.progress_ratio) && e.progress_ratio >= completeAt) ||
      openedSet.has(e.bvid) ||
      (facts.searches ?? []).some((s) => s.query && e.title && e.title.includes(s.query));
    if (!invested) uninvestedMs += e.visible_ms;
  }
  return longMs > 0 ? round4(uninvestedMs / longMs) : null;
}

/**
 * M5 总装。
 * @param {object} facts
 * @param {object} feats
 * @param {object} goal facts.goal
 * @param {object} B baseline
 * @param {object} [glue]
 */
export function judgeMismatch(facts, feats, goal, B, glue = null) {
  const g = feats.dims?.G ?? null;
  const p = feats.dims?.P?.dist ?? new Map();
  const u = feats.dims?.U?.dist ?? new Map();
  const devP = feats.dev?.P ?? null;
  const devU = feats.dev?.U ?? null;
  const cStar = argmax(g);
  const fresh = glue?.window?.fresh === true;

  const out = {
    module: "M5",
    timing: "post_hoc",
    // 两个分母同时输出：P 按条数、U 按停留时长（M5 §4.2 分母写死）。
    dims: {
      G: g ? Object.fromEntries([...g.entries()].sort((a, b) => a[0].localeCompare(b[0]))) : null,
      P: { denom: "count", top: argmax(p), main_context: facts.platform?.main_context ?? null },
      U: { denom: "dwell_ms", top: argmax(u) },
    },
    dev: { P: devP, U: devU },
    goals: { version: goal?.version ?? null, effective_from: goal?.effective_from ?? null, cStar },
    gates: {
      goal_present: !!goal?.present,
      known_rate: feats.quality?.known_rate ?? null,
      samples: feats.open?.opened?.length ?? 0,
      fresh,
    },
    results: {
      supply_gap: { state: "INSUFFICIENT", reason: "no_goal", text: null },
      self_gap: { state: "INSUFFICIENT", reason: "no_goal", text: null },
      time_gap: { state: "UNAVAILABLE", reason: "no_goal", text: null },
    },
  };

  if (!goal || !goal.present) return out;

  // 目标刚生效 → 三种一律"还看不出"，不许出负向结论（M6-G1）。
  if (fresh) {
    out.results = {
      supply_gap: { state: "INSUFFICIENT", reason: "fresh_goal", text: null },
      self_gap: { state: "INSUFFICIENT", reason: "fresh_goal", text: null },
      time_gap: { state: "PENDING", reason: "fresh_goal", text: null },
    };
    return out;
  }
  if (!(feats.quality?.known_rate >= B.CAT_KNOWN_MIN)) {
    out.results = {
      supply_gap: { state: "INSUFFICIENT", reason: "low_known_rate", text: null },
      self_gap: { state: "INSUFFICIENT", reason: "low_known_rate", text: null },
      time_gap: { state: "INSUFFICIENT", reason: "low_known_rate", text: null },
    };
    return out;
  }

  // ① 目标 vs 平台（按条数）
  const inventoryHas = [...(facts.items?.values?.() ?? [])].some((it) => it.cat_l1 === cStar);
  const reachedOutsideFeed = (facts.exposures ?? []).some(
    (e) => e.cat_l1 === cStar && (e.page_context === "search" || e.page_context === "video_related"),
  );
  if (!isNum(devP) || !cStar || !inventoryHas) {
    out.results.supply_gap = { state: "UNKNOWN", reason: inventoryHas ? "no_distribution" : "no_inventory", text: null };
  } else if (reachedOutsideFeed) {
    out.results.supply_gap = { state: "UNKNOWN", reason: "reached_outside_feed", text: null };
  } else if (devP >= B.THETA_P && share(p, cStar) < share(g, cStar) / 2) {
    out.results.supply_gap = { state: "DEVIANT", reason: null, text: null };
  } else {
    out.results.supply_gap = { state: "CONSISTENT", reason: null, text: null };
  }

  // ② 目标 vs 自己（按停留时长）
  if (!isNum(devU) || !cStar) {
    out.results.self_gap = { state: "UNKNOWN", reason: "no_distribution", text: null };
  } else if (!(feats.open?.opened?.length >= B.N_MIN)) {
    out.results.self_gap = { state: "INSUFFICIENT", reason: "insufficient_samples", text: null };
  } else if (devU >= B.THETA_U && share(u, cStar) < share(g, cStar) / 2) {
    out.results.self_gap = { state: "DEVIANT", reason: null, text: null };
  } else {
    out.results.self_gap = { state: "CONSISTENT", reason: null, text: null };
  }

  // ③ 时间 vs 投入（只在有事前"目标外任务"证据时求值）
  if (!hasOtherGoalEvidence(goal)) {
    out.results.time_gap = { state: "NOT_APPLICABLE", reason: "no_other_goal_evidence", text: null };
  } else {
    const ratio = uninvestedRatio(facts, feats, B);
    out.uninvested_ratio = ratio;
    if (!isNum(ratio)) out.results.time_gap = { state: "UNKNOWN", reason: "no_dwell_data", text: null };
    else if (ratio >= B.THETA_T) out.results.time_gap = { state: "DEVIANT", reason: null, text: null };
    else out.results.time_gap = { state: "CONSISTENT", reason: null, text: null };
  }

  return out;
}
