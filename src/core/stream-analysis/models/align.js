// M1 值不值得看 —— 只做「一致 / 不一致 / 判不了」三态。
//
// 硬约束（counter/建模/纯模型/M1_值不值得看.md §3、§5）：
//   · "值 = 事后后悔"，我们没有事后自评采集 → **永远不输出"值 / 不值"**；
//   · align 只是"你说的和你停的是不是一件事"，不是价值判断；
//   · 动机缺失必须说"判不了"，不许说成"那没事"（L-11：没有具体目标的会话最后悔）。
//
// 纯函数：不读时钟、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

function topOf(dist) {
  if (!dist || dist.size === 0) return null;
  const sorted = [...dist.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  return [sorted[0][0], round4(sorted[0][1])];
}

/**
 * @param {object} facts
 * @param {object} feats
 * @param {object} goal  facts.goal（已归一化）
 * @param {object} B     baseline
 * @param {object} [glue] 胶合层结果（可选，用来判 fresh_goal）
 */
export function judgeAlign(facts, feats, goal, B, glue = null) {
  const thresholds_used = {
    theta_hi: B.THETA_ALIGN_HI,
    theta_lo: B.THETA_ALIGN_LO,
    n_min: B.N_MIN,
    known_min: B.CAT_KNOWN_MIN,
    baseline_version: B.VERSION,
  };
  const evidence = {
    M_top: topOf(feats.dims?.G),
    E_top: topOf(feats.dims?.U?.dist),
    denom: feats.dims?.U?.denom ?? "dwell_ms",
  };

  const base = { module: "M1", align: feats.align ?? null, evidence, thresholds_used };

  if (!goal || !goal.present) return { ...base, state: "UNKNOWN", reason: "no_goal", text: null };
  if (!(feats.quality?.known_rate >= B.CAT_KNOWN_MIN)) {
    return { ...base, state: "UNKNOWN", reason: "low_known_rate", text: null };
  }
  if (!(feats.open?.opened?.length >= B.N_MIN)) {
    return { ...base, state: "UNKNOWN", reason: "insufficient_samples", text: null };
  }
  if (glue?.window?.fresh === true) {
    return { ...base, state: "UNKNOWN", reason: "fresh_goal", text: null };
  }
  if (!isNum(feats.align)) return { ...base, state: "UNKNOWN", reason: "no_distribution", text: null };

  if (feats.align >= B.THETA_ALIGN_HI) return { ...base, state: "CONSISTENT", reason: null, text: null };
  if (feats.align <= B.THETA_ALIGN_LO) return { ...base, state: "DEVIANT", reason: null, text: null };
  return { ...base, state: "UNKNOWN", reason: "mid_range", text: null };
}
