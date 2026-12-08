// index —— 代码级模型总装（N1–N20 的一次完整计算）
//
// 纯函数：输入是数据库行与用户声明，输出是模型层结果；不做 I/O、不读时钟（now 传入）。
// 这个文件**不接入插件**：它只证明"模型可以按链跑通"，接入由后续实现批次完成。

import { uncalibrated, th } from "./00_baseline.mjs";
import { scenarioOf } from "./01_events.mjs";
import { buildLedgers, mergeSessions } from "./02_ledger.mjs";
import { normalizePlan, conflictOf, progressOf, matchItem, upCountsOf } from "./03_plan.mjs";
import { supplyOf, formsOf } from "./04_shape.mjs";
import { gapsOf, normativeOf } from "./05_judge.mjs";
import { deriveClaims, prospectiveOf, strategyOf, adviceOf } from "./06_advise.mjs";
import { validateClaim } from "./07_learn.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** 给派生结论补治理四栏（D10），不合格的直接丢弃。 */
function govern(claims, { scope = "时段", grade = "B", temporality = "已发生" } = {}) {
  const kept = [];
  const dropped = [];
  for (const c of claims) {
    const claim = {
      ...c,
      temporality: c.kind === "normative" ? "已发生" : temporality,
      scope,
      grade,
      value: null,
      visible: true,
      counter: c.counter ?? [],
    };
    const v = validateClaim(claim);
    if (v.ok) kept.push(claim);
    else dropped.push({ id: c.id, missing: v.missing });
  }
  return { kept, dropped };
}

/**
 * 总装。
 * @param {object} input
 *   impressions/opens/plays/searches/items/goal/goalHistory/cfg/now/currentBvid/scenario/walkthrough
 */
export function runModels(input = {}) {
  const {
    impressions = [], opens = [], plays = [], searches = [], items = [],
    goal = null, goalHistory = [], cfg = {}, now, currentBvid = null, scenario = null, walkthrough = null,
  } = input;

  // N1–N4：事件 → 账本；访问级会话按活动间隔并成浏览会话（D1 §1.3）
  const ledgers = buildLedgers({ impressions, opens, plays, items, now });
  const sessions = mergeSessions(ledgers.sessions);
  // N5/N7：计划与预算（text 由调用方（M10）给；没有就按无方向处理）
  const plan = normalizePlan({ goal, text: input.text ?? null });
  const progress = progressOf({ plan, ledgers: ledgers.items, sessions, now });
  // N20：场景
  const scene = scenarioOf({ ...(scenario ?? {}), at: now });
  // N6/N8/N9：供给
  const classes = Array.isArray(cfg.classes) ? cfg.classes.length : 13;
  const supply = supplyOf({ impressions, opens, items, plan, classes, walkthrough });
  // N11：形态（取最后一个"有合格曝光"的会话——视频页那次访问可能只有 open/play，没有曝光）
  const lastSession = sessions[sessions.length - 1] ?? null;
  const sessionForForms = [...sessions].reverse().find((s) => (s.qualified ?? 0) > 0) ?? lastSession;
  const forms = formsOf({ session: sessionForForms, ledgers: ledgers.items, supply });
  // N10：差距
  const upCounts = upCountsOf(ledgers.items);
  const gaps = gapsOf({ plan, ledgers: ledgers.items, sessions, supply, searches, goalHistory, progress });
  // N12：规范（达成必须按用户自己写的判据算，见 D6 §2）
  const known = [...ledgers.items.values()].filter((l) => l.cat_l1).length;
  const sampleStats = { samples: ledgers.stats.exposures, known_rate: ledgers.items.size ? known / ledgers.items.size : 0 };
  const normative = normativeOf({ plan, gaps, sampleStats, ledgers: ledgers.items, progress });

  // N13：派生 + 治理
  const { kept: claims, dropped } = govern(deriveClaims({ forms, gaps, supply, normative }), { scope: "时段", grade: "B" });

  // N14：条目级前瞻（只在给定 currentBvid 时）
  let prospective = null, match = null, itemClaim = null;
  if (currentBvid && ledgers.items.has(currentBvid)) {
    const ledger = ledgers.items.get(currentBvid);
    const session = lastSession;
    match = matchItem(ledger, plan, session, upCounts, now);
    prospective = prospectiveOf({ ledger, session, plan, match, progress });
    if (prospective.state !== "abstain") {
      const g = { temporality: "当下", scope: "条目", grade: "B", value: null, visible: true, counter: ["若该条被重新归类或用户改计划则撤回"] };
      const claim = {
        id: "P1", kind: "prospective", inputs: ["ledger", "match"],
        rule: "d8", strength: prospective.state === "switch" ? "on" : "hint",
        claim: { subject: "这一条", relation: prospective.state === "continue" ? "与你写的方向一致且已在投入" : "不该继续", object: null },
        limits: ["只看当前会话与账本"], ...g,
      };
      itemClaim = validateClaim(claim).ok ? claim : null;
    }
  }

  // N15：策略。换方向 / 搜一下 / 关掉都不依赖"当前是哪一条"，所以没有 currentBvid 也要算；
  // 条目级的那两个动作（继续 / 换掉）仍然只在 D8 给出 continue/switch 时出现。
  const strategy = strategyOf({ normative, prospective, gaps, supply, plan, progress });

  return {
    plan, progress, scenario: scene, supply, forms, gaps, normative,
    claims, droppedClaims: dropped, prospective, match, strategy, itemClaim,
    advice: adviceOf({ strategy, supply }),
    // 事实块：给表述层的精确数字（与判定同一次计算，保证数字与结论不打架）。
    // 只放"可核对的原值"，不在这里拼任何句子。
    facts: factsOf({ ledgers, sessions, supply, plan, progress, items, searches, goalHistory, normative }),
    session: lastSession,
    diagnostics: {
      uncalibrated: uncalibrated(),
      unobserved_rate: ledgers.stats.unobserved_rate,
      conflict: conflictOf(plan),
      samples: sampleStats,
      note: "模型层输出；未接入插件、未写库",
    },
  };
}

/**
 * 事实块（N16 表述层的唯一数字来源）。
 * 纯函数：只读本次计算中间量，不读时钟、不联网。
 */
function factsOf({ ledgers, sessions = [], supply = null, plan = null, progress = null, items = [], searches = [], goalHistory = [], normative = null }) {
  const list = [...ledgers.items.values()];
  const known = list.filter((l) => l.cat_l1).length;
  const accepted = list.filter((l) => l.opens.length > 0);
  const plays = list.flatMap((l) => l.plays).filter((p) => isNum(p.play_seconds));
  const completed = accepted.filter((l) => l.plays.some((p) => isNum(p.progress_ratio) && p.progress_ratio >= 0.98));
  const dwells = list.flatMap((l) => l.exposures.filter((e) => e.e1).map((e) => Number(e.visible_ms) || 0)).filter(isNum);

  const catCount = new Map();
  for (const l of list) if (l.cat_l1) catCount.set(l.cat_l1, (catCount.get(l.cat_l1) ?? 0) + l.n_exposures);
  const knownExposures = [...catCount.values()].reduce((s, n) => s + n, 0);
  const cats = [...catCount.entries()]
    .map(([cat, n]) => ({ cat, n, share: knownExposures ? round4(n / knownExposures) : null }))
    .sort((a, b) => b.n - a.n || a.cat.localeCompare(b.cat));

  const upCount = new Map();
  for (const l of list) if (l.up_mid) upCount.set(l.up_mid, (upCount.get(l.up_mid) ?? 0) + 1);
  const topUp = [...upCount.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0] ?? null;
  const upName = new Map((items ?? []).filter((i) => i.up_mid && i.up_name).map((i) => [i.up_mid, i.up_name]));

  const searchesN = (searches ?? []).length;
  const directedOpens = accepted.filter((l) => l.exposures.some((e) => e.page_context === "search")).length;
  const versions = new Set((goalHistory ?? []).map((g) => g.version).filter(isNum)).size;

  const exclude = Array.isArray(plan?.exclude) ? plan.exclude : [];
  const excludeHits = exclude.length ? list.filter((l) => l.cat_l1 && exclude.includes(l.cat_l1)) : [];
  const excludeOpened = excludeHits.filter((l) => l.opens.length > 0);

  const coverage = (supply?.coverage ?? []).map((c) => ({
    cat: c.cat,
    plan_weight: c.plan_weight,
    n: catCount.get(c.cat) ?? 0,
    share: c.supply_share,
    gap: c.gap === true,
  }));

  const acceptedInTopic = plan?.topics
    ? accepted.filter((l) => l.cat_l1 && isNum(plan.topics[l.cat_l1]) && plan.topics[l.cat_l1] >= th("W_PLAN")).length
    : null;
  const completeRatio = accepted.length ? round4(completed.length / accepted.length) : null;
  const usedMin = (() => {
    let used = 0;
    for (const lg of list) {
      for (const p of lg.plays) if (isNum(p.play_seconds)) used += p.play_seconds;
      for (const e of lg.exposures) used += (Number(e.visible_ms) || 0) / 1000;
    }
    return round4(used / 60);
  })();

  const last = sessions[sessions.length - 1] ?? null;
  // 形态需要的量：接受率、前后半段中位停留、点开是否来自推荐
  const acceptedFeed = accepted.filter((l) => l.exposures.some((e) => e.page_context === "home" || e.page_context === "video_related")).length;
  const halfDwell = (() => {
    if (!last || !isNum(last.start) || !isNum(last.end)) return { first: null, second: null };
    const mid = last.start + (last.end - last.start) / 2;
    const a = [], b = [];
    for (const l of list) for (const e of l.exposures) {
      if (!e.e1 || !isNum(e.at) || e.at < last.start || e.at > last.end) continue;
      (e.at <= mid ? a : b).push(Number(e.visible_ms) || 0);
    }
    return { first: a.length ? round4(medianOf(a) / 1000) : null, second: b.length ? round4(medianOf(b) / 1000) : null };
  })();
  const starts = list.flatMap((l) => l.exposures.map((e) => e.at)).filter(isNum);
  const spanDays = starts.length ? round4((Math.max(...starts) - Math.min(...starts)) / 86400000) : null;

  return {
    window: {
      exposures: supply?.n ?? 0,
      known_exposures: knownExposures,
      unknown_rate: supply?.unknown_rate ?? null,
      items: list.length,
      sessions: sessions.length,
      span_days: spanDays,
    },
    behavior: {
      accepted: accepted.length,
      plays: plays.length,
      completed: completed.length,
      complete_ratio: completeRatio,
      med_dwell_s: dwells.length ? round4(medianOf(dwells) / 1000) : null,
      med_play_s: plays.length ? round4(medianOf(plays.map((p) => p.play_seconds))) : null,
      revisits: list.filter((l) => l.revisit).length,
      searches: searchesN,
      directed_opens: directedOpens,
      feed_share: accepted.length ? round4(acceptedFeed / accepted.length) : null,
    },
    supply: {
      n: supply?.n ?? 0,
      cats,
      cat_count: cats.length,
      rep_run: supply?.rep_run ?? null,
      rep_up_share: supply?.rep_up ?? null,
      up_top: topUp ? { name: upName.get(topUp[0]) ?? null, n: topUp[1], share: supply?.rep_up ?? null } : null,
      tempo_dur_s: supply?.tempo_dur ?? null,
      tempo_gap_s: supply?.tempo_gap ?? null,
      unknown_rate: supply?.unknown_rate ?? null,
    },
    plan: {
      present: plan?.present === true,
      topics: plan?.topics ? Object.entries(plan.topics).map(([cat, w]) => ({ cat, w })) : null,
      keywords: Array.isArray(plan?.keywords) ? [...plan.keywords] : [],
      exclude,
      budget_min: plan?.budget?.minutes_per_day ?? null,
      horizon_days: plan?.horizon_days ?? null,
      done: plan?.done ?? { kind: "unspecified", text: null },
    },
    progress: {
      budget_min: progress?.budget ?? null,
      used_min: progress?.used_min_today ?? usedMin,
      remain_min: progress?.remain ?? null,
    },
    coverage,
    counts: {
      versions,
      exclude_hits: excludeHits.length,
      exclude_opened: excludeOpened.length,
      accepted_in_topic: acceptedInTopic,
    },
    normative: {
      state: normative?.state ?? "unknown",
      reason: normative?.reason ?? null,
      used_min: usedMin,
      target_min: plan?.done?.kind === "minutes" ? plan.done.n : null,
      target_n: plan?.done?.kind === "count" ? plan.done.n : null,
      accepted_in_topic: acceptedInTopic,
      complete_ratio: completeRatio,
    },
    last_session: last ? {
      accepts: last.accepts ?? 0,
      strong_reject: last.strong_reject ?? 0,
      weak_reject: last.weak_reject ?? 0,
      span_min: last.span_min ?? null,
      direction: last.direction ?? null,
      accept_rate: last.qualified ? round4(last.accepts / last.qualified) : null,
      med_dwell_first_half_s: halfDwell.first,
      med_dwell_second_half_s: halfDwell.second,
    } : null,
  };
}

function medianOf(values) {
  const a = values.filter(isNum).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
