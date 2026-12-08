// 05_judge —— D4 差距八种 + D6 规范三态
//
// 硬约束：没有计划就没有差距；判据缺失一律"判不了"；不得把"没做到"与"做不到"混同。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);
const median = (xs) => {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

const gap = (key, state, value, evidence, reason) => ({ key, state, value: value ?? null, evidence: evidence ?? [], reason: reason ?? null });

/** 用户侧投入分布（按时长加权，只算被接受/播放过的条目）。 */
function actualShare(ledgers) {
  const acc = new Map();
  let known = 0, total = 0;
  for (const lg of ledgers.values()) {
    total += 1;
    if (!lg.cat_l1) continue; // 未分类的条目要进分母：D4 §1 的已知率是"已知类目占比"，不是"已知条目里的占比"
    known += 1;
    const touched = lg.opens.length > 0 || lg.plays.length > 0;
    if (!touched) continue;
    const w = Math.max(lg.visible_ms_max ?? 0, (lg.plays[0]?.play_seconds ?? 0) * 1000);
    if (w > 0) acc.set(lg.cat_l1, (acc.get(lg.cat_l1) ?? 0) + w);
  }
  const sum = [...acc.values()].reduce((s, x) => s + x, 0);
  const share = new Map(sum > 0 ? [...acc.entries()].map(([c, w]) => [c, w / sum]) : []);
  return { share, known_rate: total ? round4(known / total) : null };
}

/**
 * 八种差距。
 * @param {{plan:object, ledgers:Map, sessions:Array, supply:object, sessionsRaw?:Array, searches?:Array, goalHistory?:Array, progress?:object}} input
 */
export function gapsOf({ plan, ledgers, sessions = [], supply = null, searches = [], goalHistory = [], progress = null } = {}) {
  const out = [];
  if (!plan?.present) {
    return ["D1_direction", "D2_volume", "D3_horizon", "D4_depth", "D5_initiative", "D6_consistency", "D7_exclusion", "D8_feasibility"]
      .map((k) => gap(k, "unknown", null, [], "no_plan"));
  }

  // D1 方向
  const { share, known_rate } = actualShare(ledgers, plan);
  let d1;
  if (!plan.topics) {
    // 计划里没有可对照的方向（文本解析没给出类目）：与"归类未知太多"不是同一件事，原因要分开。
    d1 = gap("D1_direction", "unknown", null, [], "no_plan_topics");
  } else if (known_rate == null || known_rate < 0.6) {
    d1 = gap("D1_direction", "unknown", null, ["known_rate=" + known_rate], "insufficient_known");
  } else {
    const cats = new Set([...Object.keys(plan.topics), ...share.keys()]);
    let tv = 0;
    for (const c of cats) tv += Math.abs((plan.topics[c] ?? 0) - (share.get(c) ?? 0));
    tv = round4(0.5 * tv);
    d1 = gap("D1_direction", tv >= th("DEV_DIR_MIN") ? "on" : "off", tv, ["tvd=" + tv, "known_rate=" + known_rate]);
  }
  out.push(d1);

  // D2 量
  if (!progress || progress.budget == null) {
    out.push(gap("D2_volume", "unknown", null, [], "no_budget"));
  } else {
    const dev = round4(progress.used_min_today - progress.budget);
    const line = Math.max(th("VOL_ABS_MIN"), th("VOL_REL_MIN") * progress.budget);
    out.push(gap("D2_volume", Math.abs(dev) >= line ? "on" : "off", dev, ["dev_min=" + dev, "line=" + round4(line)]));
  }

  // D3 期限（需要期限 + 判据 + 进度）
  const done = plan.done ?? { kind: "unspecified" };
  if (plan.horizon_days == null || done.kind === "unspecified") {
    out.push(gap("D3_horizon", "unknown", null, [], "no_horizon_or_criteria"));
  } else {
    const remainDays = plan.horizon_days;
    const pace = null; // 需要跨天进度序列；一期没有 → 判不了
    out.push(gap("D3_horizon", "unknown", null, ["remain_days=" + remainDays, "pace=" + pace], "no_pace_series"));
  }

  // D4 深度
  const opened = [...ledgers.values()].filter((lg) => lg.opens.length > 0);
  const completeRatio = opened.length ? opened.filter((lg) => lg.plays.some((p) => isNum(p.progress_ratio) && p.progress_ratio >= 0.98)).length / opened.length : null;
  const dwells = [...ledgers.values()].flatMap((lg) => lg.exposures.filter((e) => e.e1).map((e) => e.visible_ms));
  const medDwell = median(dwells);
  // DWELL_MIN_RATIO 是相对量（D4 §3「中位停留的 0.5 倍」）：基准取"本次会话"，看它是不是明显短于窗口内其余时段，
  // 不能拿 medDwell 跟自己比（那样恒为假）。
  const lastSession = sessions[sessions.length - 1] ?? null;
  const inLast = (e) => !!lastSession && isNum(lastSession.start) && isNum(lastSession.end)
    && e.at >= lastSession.start && e.at <= lastSession.end;
  const sessionDwells = [...ledgers.values()].flatMap((lg) => lg.exposures.filter((e) => e.e1 && inLast(e)).map((e) => e.visible_ms));
  const sessionMedDwell = median(sessionDwells);
  if (done.kind === "unspecified" || completeRatio == null || medDwell == null) {
    out.push(gap("D4_depth", "unknown", null, [], "no_criteria_or_samples"));
  } else {
    const lowComplete = completeRatio < th("DONE_MIN");
    const lowDwell = sessionMedDwell != null && sessionMedDwell < th("DWELL_MIN_RATIO") * medDwell;
    out.push(gap("D4_depth", lowComplete || lowDwell ? "on" : "off", round4(completeRatio),
      ["complete_ratio=" + round4(completeRatio), "med_dwell_ms=" + round4(medDwell), "session_med_dwell_ms=" + round4(sessionMedDwell)]));
  }

  // D5 主动性（只在计划有关键词=像是"找具体东西"时判）
  if (plan.keywords.length === 0) {
    out.push(gap("D5_initiative", "unknown", null, [], "plan_not_directed"));
  } else {
    const searched = (searches ?? []).length;
    const directedOpens = opened.filter((lg) => lg.exposures.some((e) => e.page_context === "search")).length;
    out.push(gap("D5_initiative", searched === 0 && directedOpens <= th("DIR_MIN") ? "on" : "off", searched, ["searches=" + searched, "directed_opens=" + directedOpens]));
  }

  // D6 一致性
  const versions = new Set((goalHistory ?? []).map((g) => g.version).filter(isNum)).size;
  const changed = versions >= 2;
  out.push(gap("D6_consistency", changed ? "on" : "off", versions, ["versions=" + versions]));

  // D7 排除项
  if (!plan.exclude.length) {
    out.push(gap("D7_exclusion", "unknown", null, [], "no_exclude"));
  } else {
    const hits = [...ledgers.values()].filter((lg) => lg.cat_l1 && plan.exclude.includes(lg.cat_l1));
    const openedHits = hits.filter((lg) => lg.opens.length > 0);
    out.push(gap("D7_exclusion", hits.length > 0 ? "on" : "off", hits.length, ["appeared=" + hits.length, "opened=" + openedHits.length]));
  }

  // D8 可行性（需要预算 + 期限 + 判据）
  if (progress?.budget == null || plan.horizon_days == null || done.kind === "unspecified") {
    out.push(gap("D8_feasibility", "unknown", null, [], "missing_budget_horizon_criteria"));
  } else {
    out.push(gap("D8_feasibility", "unknown", null, ["reachable_min=" + round4(progress.budget * plan.horizon_days)], "no_pace_series"));
  }
  return out;
}

/**
 * 规范三态（D6）。只有 achieved / deviated / unknown。
 * `achieved` 必须按用户自己写的判据算（D6 §2），不能用"某条差距不成立"顶替。
 * @param {{plan:object, gaps:Array, sampleStats:object, ledgers?:Map, progress?:object}} input
 */
export function normativeOf({ plan, gaps, sampleStats = {}, ledgers = null, progress = null } = {}) {
  const g = new Map((gaps ?? []).map((x) => [x.key, x]));
  const done = plan?.done ?? { kind: "unspecified" };
  const judgeable = !!plan?.present && done.kind !== "unspecified"
    && (sampleStats.known_rate ?? 0) >= th("CAT_KNOWN_MIN")
    && (sampleStats.samples ?? 0) >= th("N_MIN");
  if (!judgeable) {
    const why = !plan?.present ? "no_plan" : done.kind === "unspecified" ? "no_criteria"
      : (sampleStats.known_rate ?? 0) < th("CAT_KNOWN_MIN") ? "low_known" : "few_samples";
    return { state: "unknown", reason: why, basis: [] };
  }
  const met = achievedOf({ plan, done, ledgers, progress });
  if (met.achieved) return { state: "achieved", reason: "criteria_met", basis: met.basis };
  const moved = ["D1_direction", "D2_volume", "D3_horizon", "D4_depth", "D7_exclusion"].some((k) => g.get(k)?.state === "on");
  return moved ? { state: "deviated", reason: "gap_on", basis: [...g.values()].filter((x) => x.state === "on").map((x) => x.key) }
    : { state: "unknown", reason: "no_gap_signal", basis: [] };
}

/**
 * 用户写的判据是否达成（D6 §2）。
 * - count：计划方向里被接受的条数 ≥ done.n
 * - minutes：窗口内已投入分钟（播放秒 + 卡片停留秒）≥ done.n
 * - finish：已打开条目的完成比例 ≥ DONE_MIN
 */
function achievedOf({ plan, done, ledgers, progress = null }) {
  if (!done) return { achieved: false, basis: [] };
  if (done.kind !== "finish" && !isNum(done.n)) return { achieved: false, basis: [] };
  if (!ledgers || ledgers.size === 0) return { achieved: false, basis: [] };
  if (done.kind === "count") {
    const n = [...ledgers.values()].filter((lg) => lg.opens.length > 0 && inPlanTopic(lg, plan)).length;
    return { achieved: n >= done.n, basis: ["accepted_in_topic=" + n] };
  }
  if (done.kind === "minutes") {
    const used = usedMinutes(ledgers);
    return { achieved: used != null && used >= done.n, basis: ["used_min=" + round4(used)] };
  }
  if (done.kind === "finish") {
    const opened = [...ledgers.values()].filter((lg) => lg.opens.length > 0);
    if (opened.length === 0) return { achieved: false, basis: [] };
    const complete = opened.filter((lg) => lg.plays.some((p) => isNum(p.progress_ratio) && p.progress_ratio >= 0.98)).length;
    const ratio = round4(complete / opened.length);
    return { achieved: ratio >= th("DONE_MIN"), basis: ["complete_ratio=" + ratio] };
  }
  return { achieved: false, basis: [] };
}

/** 条目是否落在计划方向上（权重 ≥ W_PLAN）。 */
function inPlanTopic(lg, plan) {
  if (!lg?.cat_l1 || !plan?.topics) return false;
  const w = plan.topics[lg.cat_l1];
  return isNum(w) && w >= th("W_PLAN");
}

/** 窗口内已投入分钟：播放秒 + 卡片停留秒（D6 §2 的 used_min_total）。 */
function usedMinutes(ledgers) {
  let used = 0;
  for (const lg of ledgers.values()) {
    for (const p of lg.plays) if (isNum(p.play_seconds)) used += p.play_seconds;
    for (const e of lg.exposures) used += (Number(e.visible_ms) || 0) / 1000;
  }
  return round4(used / 60);
}
