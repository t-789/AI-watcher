// 06_advise —— D7 派生结论 + D8 条目级前瞻 + D9 动作与策略
//
// 派生结论必须带来源与规则；前瞻必须自产（不得由会话结论映射）；策略只出四个动作。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 派生结论（D7 的 C01–C12）。每条都带 inputs / rule / limits / counter。 */
export function deriveClaims({ forms = [], gaps = [], supply = null, normative = null } = {}) {
  const out = [];
  const g = new Map(gaps.map((x) => [x.key, x]));
  const push = (id, kind, inputs, rule, claim, strength, limits, counter) =>
    out.push({ id, kind, inputs, rule, claim, strength, limits, counter });

  if (g.get("D1_direction")?.state === "on") {
    push("C01", "discrepancy", ["D1_direction"], "threshold",
      { subject: "你写下的方向", relation: "与这段时间实际投入的构成不一致", object: null }, "on",
      ["类目未知比例低于 40% 时才算"], ["若多数条目为未知类目则撤回"]);
  }
  if (g.get("D2_volume")?.state === "on") {
    push("C02", "discrepancy", ["D2_volume"], "threshold",
      { subject: "这段时间的投入", relation: "与你写的预算不一致", object: null }, "on",
      ["只在计划里有时间预算时成立"], ["若预算不是用户自己写的则撤回"]);
  }
  if (g.get("D3_horizon")?.state === "on") {
    push("C03", "discrepancy", ["D3_horizon"], "threshold",
      { subject: "按现在的节奏", relation: "剩下的时间不足以完成你写的判据", object: null }, "hint",
      ["需要期限与判据都在"], ["若节奏数据不足则撤回"]);
  }
  if (g.get("D4_depth")?.state === "on") {
    push("C04", "discrepancy", ["D4_depth"], "threshold",
      { subject: "你的判据", relation: "要求的是完整投入，这段时间多是快速切换", object: null }, "hint",
      ["只看完成比例与停留中位数"], ["若判据未写深度要求则撤回"]);
  }
  if (g.get("D5_initiative")?.state === "on") {
    push("C05", "discrepancy", ["D5_initiative"], "threshold",
      { subject: "这次浏览", relation: "几乎没有主动搜索或定向打开", object: null }, "hint",
      ["只在计划里有关键词时成立"], ["若有搜索事件则撤回"]);
  }
  if (g.get("D6_consistency")?.state === "on") {
    push("C06", "discrepancy", ["D6_consistency"], "all",
      { subject: "这周的计划", relation: "改过不止一次", object: null }, "on",
      ["只陈述版本数"], ["若版本来自系统而非用户修改则撤回"]);
  }
  if (g.get("D7_exclusion")?.state === "on") {
    push("C07", "discrepancy", ["D7_exclusion"], "all",
      { subject: "你说了不想看的内容", relation: "这段时间仍然出现了", object: null }, "on",
      ["只说出现，不说你看没看"], ["若排除项不是用户写的则撤回"]);
  }
  if (g.get("D8_feasibility")?.state === "on") {
    push("C08", "discrepancy", ["D8_feasibility"], "all",
      { subject: "按这个期限和预算", relation: "即使节奏更好也很难达成你写的判据", object: null }, "hint",
      ["需要期限、预算、判据三样齐全"], ["若期限或预算不是用户写的则撤回"]);
  }
  // C09 供给重复：连续同类段过长，或同一位 UP 占比过高（D5 §2 的 rep_run / rep_up）。
  if (supply) {
    const runLong = isNum(supply.rep_run) && supply.rep_run >= th("REP_RUN_MIN");
    const upHeavy = isNum(supply.rep_up) && supply.rep_up >= th("REP_UP_SHARE");
    if (runLong || upHeavy) {
      push("C09", "pattern", ["supply"], "threshold",
        { subject: "这段供给", relation: "同一类连着出现、或同一位作者反复出现", object: null }, "hint",
        ["同时报未被归类的比例", "连续段与同作者占比分开看"], ["若未归类比例过高则撤回"]);
    }
  }
  if (supply?.flags?.coverage_gap) {
    push("C12", "pattern", ["coverage"], "all",
      { subject: "你想看的方向", relation: "这段时间几乎没有出现", object: null }, "on",
      ["只在计划权重够高时成立"], ["若供给总量不足则撤回"]);
  }
  // C10 供给集中 / C11 节奏：都用 D5 的判定式，不解释原因。
  for (const f of forms) {
    if (f.form === "F3_concentrated") {
      push("C10", "pattern", ["supply"], "threshold",
        { subject: "这段供给", relation: "集中在少数类目上", object: null }, "hint",
        ["同时报未被归类的比例"], ["若未归类比例过高则撤回"]);
    }
  }
  if (supply?.flags?.tempo_fast) {
    push("C11", "pattern", ["supply"], "threshold",
      { subject: "这段时间的推送", relation: "时长偏短、或两次接受之间挨得很近", object: null }, "hint",
      ["只报中位数与间隔，不解释原因"], ["若供给条数不足 20 则撤回"]);
  } else if (supply?.flags?.tempo_slow) {
    push("C11", "pattern", ["supply"], "threshold",
      { subject: "这段时间的推送", relation: "时长偏长", object: null }, "hint",
      ["只报中位数与间隔，不解释原因"], ["若供给条数不足 20 则撤回"]);
  }
  if (normative?.state === "achieved") push("C13", "normative", ["normative"], "all",
    { subject: "按你写的判据", relation: "这段时间算达成", object: null }, "on",
    ["判据必须由用户写"], ["若判据与可观测不对应则撤回"]);
  if (normative?.state === "deviated") push("C14", "normative", ["normative"], "all",
    { subject: "按你写的判据", relation: "这段时间与判据不一致", object: null }, "hint",
    ["只说与判据不一致"], ["若差距来自不可行则撤回"]);
  return out;
}

/* ---------------- D8 条目级前瞻 ---------------- */

/**
 * @param {{ledger:object, session:object, plan:object, match:object, progress:object}} input
 * @returns {{state:"continue"|"switch"|"abstain", reason:string, evidence:string[]}}
 */
export function prospectiveOf({ ledger, session, plan, match, progress } = {}) {
  if (!plan?.present) return { state: "abstain", reason: "no_plan", evidence: [] };
  if (!ledger) return { state: "abstain", reason: "no_ledger", evidence: [] };
  const basicReady = (ledger.n_qualified >= 1 || (session?.accepts ?? 0) >= 1) && !!ledger.cat_l1;
  if (!basicReady) return { state: "abstain", reason: "insufficient", evidence: ["n_qualified=" + ledger.n_qualified] };

  const playS = isNum(ledger.plays[0]?.play_seconds) ? ledger.plays[0].play_seconds : 0;
  const progressRatio = isNum(ledger.plays[0]?.progress_ratio) ? ledger.plays[0].progress_ratio : null;
  const playingNow = ledger.opens.length > 0;
  const budgetOver = progress?.remain != null && progress.remain <= 0;

  if (match?.excluded) return { state: "switch", reason: "excluded", evidence: ["cat_in_exclude"] };
  if (budgetOver && !match?.on_dir) return { state: "switch", reason: "budget_over", evidence: ["remain_min<=0"] };
  if ((ledger.responses.strong_reject >= 1) && playingNow && playS < th("REOPEN_S")) {
    return { state: "switch", reason: "reopen_after_reject", evidence: ["strong_reject>=1"] };
  }
  if (match?.on_dir && (playS >= th("CONTINUE_S") || (progressRatio != null && progressRatio >= th("CONTINUE_P")))) {
    return { state: "continue", reason: "on_dir_and_invested", evidence: ["on_dir", "play_s=" + playS] };
  }
  return { state: "abstain", reason: "evidence_thin", evidence: [] };
}

/* ---------------- D9 动作与策略 ---------------- */

/**
 * 从判断到动作（四选一或沉默）。
 * @param {{normative:object, prospective:object, gaps:Array, supply:object, plan:object, progress:object}} input
 * @returns {{action:"continue"|"switch"|"search"|"close"|null, scope:string|null, basis:string[]}}
 */
export function strategyOf({ normative, prospective, gaps = [], supply = null, plan = null, progress = null } = {}) {
  const g = new Map(gaps.map((x) => [x.key, x]));
  if (progress?.budget != null && progress.remain != null && progress.remain <= 0) {
    return { action: "close", scope: "session", basis: ["D2_volume"] };
  }
  if (prospective?.state === "switch") return { action: "close", scope: "item", basis: [prospective.reason] };
  if (prospective?.state === "continue") return { action: "continue", scope: "item", basis: [prospective.reason] };
  if (normative?.state === "deviated" && g.get("D1_direction")?.state === "on") {
    return { action: "switch", scope: "direction", basis: ["D1_direction", "normative"] };
  }
  if (supply?.flags?.coverage_gap && plan?.keywords?.length) {
    return { action: "search", scope: "direction", basis: ["coverage", "keywords"] };
  }
  return { action: null, scope: null, basis: [] };
}

/* ---------------- N15 → 界面用的建议 ---------------- */

const SEARCH_BASE = "https://search.bilibili.com/all?keyword=";

/**
 * 把策略摊平成界面能直接摆的字段：**只搬字段 + 拼搜索地址，不写措辞**。
 * 固定文案、三态文字、原因短句都在界面层；这里只保证"动作 / 范围 / 依据 / 方向 / 搜索词"齐全。
 * @returns {{action:string|null, scope:string|null, basis:string[], cats:string[], search:{query:string,url:string}|null}}
 */
export function adviceOf({ strategy = null, supply = null } = {}) {
  const coverage = Array.isArray(supply?.coverage) ? supply.coverage : [];
  const cats = coverage.filter((x) => x && x.gap === true && typeof x.cat === "string").map((x) => x.cat);
  const action = strategy && ["continue", "switch", "search", "close"].includes(strategy.action) ? strategy.action : null;
  if (!action) return { action: null, scope: null, basis: [], cats, search: null };
  const query = action === "search" ? cats[0] ?? null : null;
  return {
    action,
    scope: typeof strategy.scope === "string" ? strategy.scope : null,
    basis: Array.isArray(strategy.basis) ? strategy.basis.filter((x) => typeof x === "string").slice(0, 4) : [],
    cats,
    search: query ? { query, url: SEARCH_BASE + encodeURIComponent(query) } : null,
  };
}
