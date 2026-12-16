// index —— 代码级模型总装（N1–N20 的一次完整计算）
//
// 纯函数：输入是数据库行与用户声明，输出是模型层结果；不做 I/O、不读时钟（now 传入）。
// 这个文件**不接入插件**：它只证明"模型可以按链跑通"，接入由后续实现批次完成。
//
// 2026-12-12（输入减法）之后的总装形状：
//   事件 → 账本 → 会话 → 供给形态 → 行为形态 → D6 一致性 → 派生结论 C06/C09/C10/C11
//   平台线 S1–S7 → C15–C21；合成线 J1 → C22；时间比较 → C28
// 目标侧（计划解析、八条差距、规范三态、前瞻、四个动作）已整块删除；
// 记录在 counter/建模/19_输入减法台账.md，补回顺序也在那份文档里。

import { uncalibrated, th } from "./00_baseline.mjs";
import { scenarioOf } from "./01_events.mjs";
import { buildLedgers, mergeSessions } from "./02_ledger.mjs";
import { supplyOf, formsOf } from "./04_shape.mjs";
import { gapsOf } from "./05_judge.mjs";
import { deriveClaims, intentClaimOf } from "./06_advise.mjs";
import { validateClaim } from "./07_learn.mjs";
import { intentFormOf, isProceduralTitle } from "./09_intent.mjs";
import { attributeOf } from "./10_attribution.mjs";
import {
  windowsOf, distOf, acceptedOf, acceptedIn, userTrendsOf,
  s1Narrowing, s2SourceConcentration, s3Heat, s4Exploration, s5Persistence, s6Fit, s7Reinforcement, synthesisOf,
} from "./08_platform.mjs";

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
      // C28 的 value 保存 richness_now / richness_prev，供事实单生成精确统计；不能一律清空。
      value: c.value ?? null,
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
 *   impressions/opens/plays/searches/items/goal/goalHistory/cfg/now/walkthrough
 */
export function runModels(input = {}) {
  const {
    impressions = [], opens = [], plays = [], searches = [], items = [],
    goal = null, goalHistory = [], cfg = {}, now, walkthrough = null,
  } = input;

  // N1–N4：事件 → 账本；访问级会话按活动间隔并成浏览会话（D1 §1.3）
  const ledgers = buildLedgers({ impressions, opens, plays, items, now });
  const sessions = mergeSessions(ledgers.sessions);
  // 目标只剩两个用途：意图名（分析的唯一目标来源）与版本史（只用来判"窗内改过目标"）。
  const versions = new Set((goalHistory ?? []).map((g) => g.version).filter(isNum)).size;
  const intent = {
    present: !!goal,
    mode: typeof goal?.intent_mode === "string" ? goal.intent_mode : null,
    versions,
    // 用户写下的原话：**只给概览引用**（M15 块②），分析层一个字都不读它。
    text: typeof goal?.goal_text === "string" ? goal.goal_text.slice(0, 200) : null,
  };
  // 窗内是否改过目标：历史里落在本窗内、且内容版本不止一个 → 一窗两意图，意图判据不可用（M13 §4.3 step 4）
  const goalChangedInWindow = (() => {
    if (!isNum(now) || !Array.isArray(goalHistory) || goalHistory.length === 0) return false;
    const W = th("CMP_WINDOW_DAYS") * 86400000;
    const inWin = goalHistory.filter((g) => isNum(g?.effective_from) && g.effective_from >= now - W && g.effective_from <= now);
    return new Set(inWin.map((g) => g.version).filter(isNum)).size >= 2;
  })();
  // N20：场景
  const scene = scenarioOf({ at: now });
  // N6/N8/N9：供给（不需要计划）
  const classes = Array.isArray(cfg.classes) ? cfg.classes.length : 13;
  const supply = supplyOf({ impressions, opens, items, classes, walkthrough });
  // N11：形态（取最后一个"有合格曝光"的会话——视频页那次访问可能只有 open/play，没有曝光）
  const lastSession = sessions[sessions.length - 1] ?? null;
  const sessionForForms = [...sessions].reverse().find((s) => (s.qualified ?? 0) > 0) ?? lastSession;
  const forms = formsOf({ session: sessionForForms, ledgers: ledgers.items, supply });
  // N10：差距（D6 已按 DR-N14 关闭；D9 意图落差见下）
  const gapsPlan = gapsOf({ hasGoal: intent.present, versions });
  // N12：派生 + 治理
  const itemMap = new Map(items.map((it) => [it.bvid, it]));
  const wins = windowsOf(impressions, now);
  const accepted = acceptedOf({ plays, now, itemMap });
  // 只有成立的（on）才进结论清单：off/unknown 是"这条不成立/判不了"，不能当成结论上屏。
  const trends = userTrendsOf({ wins, itemMap, plays, now }).filter((c) => c.state === "on");
  // 基础派生（不含意图落差）：relax 的判据要用 C09，所以先把基础结论算出来
  const baseClaims = deriveClaims({ forms, gaps: gapsPlan, supply });
  // N16 事实块（D9 与表述层都读它；先算，避免"结论用一套数字、事实用另一套"）
  const facts = factsOf({ ledgers, sessions, supply, items, searches, versions, impressions, playRows: plays, now });
  // M12/M13：意图落差（减法之后唯一一条与"用户说了什么"有关的判据）
  const intentForm = intentFormOf({ goal, goalChangedInWindow, facts, claims: baseClaims, forms });
  const gaps = [...gapsPlan, intentForm];
  const { kept: claims, dropped } = govern(
    [...baseClaims, ...intentClaimOf(intentForm), ...trends],
    { scope: "时段", grade: "B" },
  );

  // N13b：平台线（S1–S7 → C15–C21）与合成线（J1 → C22）。
  // 只读同一批事件按时间切窗的结果。
  const s1 = s1Narrowing({ wins, itemMap });
  const s2 = s2SourceConcentration({ wins, itemMap });
  const s3 = s3Heat({ wins, accepted, itemMap, now });
  const s4 = s4Exploration({ wins, itemMap });
  const s5 = s5Persistence({ impressions, itemMap, now });
  const s6 = s6Fit({ wins, accepted, itemMap });
  const hasRepeat = claims.some((c) => c.id === "C09");
  const s7 = s7Reinforcement({ s1, s4, s6, hasRepeat });
  const platform = [s1, s2, s3, s4, s5, s6, s7];
  // M14：归因（只在 D9=on 时给两侧事实；并列，不因果）。
  // 平台侧需要 C15–C21，必须等 platform 算完再调用；只传 baseClaims 会丢掉平台线。
  const attribution = attributeOf({
    d9: intentForm,
    claims: [...baseClaims, ...platform.filter((c) => c.state === "on")],
    forms,
    facts,
  });
  const combined = synthesisOf({ s1, s3, s4, s6, claims, opens, searches, impressions, itemMap, wins, now });

  return {
    intent, intentForm, attribution,
    supply, forms, gaps,
    claims, droppedClaims: dropped,
    platform, combined,
    // 事实块：给表述层的精确数字（与判定同一次计算，保证数字与结论不打架）。
    // 只放"可核对的原值"，不在这里拼任何句子。
    facts,
    session: lastSession,
    diagnostics: {
      uncalibrated: uncalibrated(),
      unobserved_rate: ledgers.stats.unobserved_rate,
      samples: { samples: ledgers.stats.exposures, items: items.length },
      intent,
      note: "模型层输出；未接入插件、未写库",
    },
  };
}

/**
 * 事实块（N16 表述层的唯一数字来源）。
 * 纯函数：只读本次计算中间量，不读时钟、不联网。
 */
function factsOf({ ledgers, sessions = [], supply = null, items = [], searches = [], versions = 0, impressions = [], playRows = [], now = null }) {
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

  // ---- M12 要求的派生量（2026-12-12）：夜间占比 / 活跃天数与连续天数 / 点开条目的新旧 / 程序性内容 ----
  const NIGHT_START = Array.isArray(th("DAYPART_BOUNDS")) ? th("DAYPART_BOUNDS")[0] : 6;
  const dayKey = (ts) => {
    const d = new Date(ts);
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  };
  const impAts = impressions.map((r) => r?.at).filter(isNum);
  const nightShare = impAts.length
    ? round4(impAts.filter((t) => new Date(t).getHours() < NIGHT_START).length / impAts.length)
    : null;
  const dayKeys = [...new Set(impAts.map(dayKey))].sort();
  const activeDays = dayKeys.length;
  let maxStreak = 0;
  if (dayKeys.length) {
    const toDayNum = (k) => {
      const [y, m, d] = k.split("-").map(Number);
      return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
    };
    let run = 1;
    maxStreak = 1;
    for (let i = 1; i < dayKeys.length; i += 1) {
      run = toDayNum(dayKeys[i]) - toDayNum(dayKeys[i - 1]) === 1 ? run + 1 : 1;
      if (run > maxStreak) maxStreak = run;
    }
  }
  // 点开条目的新旧（learn_event 的时效判据）
  const itemBy = new Map((items ?? []).map((it) => [it.bvid, it]));
  const acceptedItems = accepted.map((l) => itemBy.get(l.bvid)).filter(Boolean);
  const ages = isNum(now)
    ? acceptedItems.map((it) => (isNum(it.pubdate_ts) ? (now - it.pubdate_ts) / 86400000 : null)).filter(isNum)
    : [];
  const ageMissing = accepted.length ? round4(1 - ages.length / accepted.length) : null;
  // 2026-12-12（表述层四步）：点开内容的类目清单 —— "你面前出现过、但你一条没点开的那几类"要用它做差集。
  // 只统计已知类目；未知类目在别处已用 unknown_rate 披露，不在这里重复。
  const acceptedCatCounts = new Map();
  for (const it of acceptedItems) {
    const cat = it?.cat_l1;
    if (typeof cat === "string" && cat) acceptedCatCounts.set(cat, (acceptedCatCounts.get(cat) ?? 0) + 1);
  }
  // 程序性内容（M12 §5.4 的闸门；词表在 09_intent.mjs，未校准）
  const procedural = acceptedItems.filter((it) => isProceduralTitle(it.title));
  const proceduralBvids = new Set(procedural.map((it) => it.bvid));
  const proceduralDone = [...proceduralBvids].filter((bvid) => {
    const lg = ledgers.items.get(bvid);
    return !!lg && lg.plays.some((p) => isNum(p.progress_ratio) && p.progress_ratio >= 0.98);
  }).length;
  const proceduralRatio = proceduralBvids.size ? round4(proceduralDone / proceduralBvids.size) : null;
  // 窗间比较（cure 的判据；两窗等长、不重叠，由 windowsOf 保证）
  const trend = (() => {
    if (!isNum(now) || impressions.length === 0) return null;
    const W = th("CMP_WINDOW_DAYS") * 86400000;
    const lo = now - 2 * W;
    const mid = now - W;
    const sumOf = (from, to) => {
      const playS = playRows
        .filter((p) => isNum(p?.at) && p.at >= from && p.at < to && isNum(p.play_seconds))
        .reduce((s, p) => s + p.play_seconds, 0);
      const visS = impressions
        .filter((r) => isNum(r?.at) && r.at >= from && r.at < to)
        .reduce((s, r) => s + (Number(r.visible_ms) || 0) / 1000, 0);
      const acc = new Set(playRows.filter((p) => isNum(p?.at) && p.at >= from && p.at < to && p.bvid).map((p) => p.bvid)).size;
      const sess = new Set(impressions.filter((r) => isNum(r?.at) && r.at >= from && r.at < to && r.session_id).map((r) => r.session_id)).size;
      return { used_min: round4((playS + visS) / 60), accepted: acc, sessions: sess };
    };
    const cur = sumOf(mid, now);
    const prev = sumOf(lo, mid);
    return {
      used_min_now: cur.used_min,
      used_min_prev: prev.used_min,
      accepted_now: cur.accepted,
      accepted_prev: prev.accepted,
      sessions_now: cur.sessions,
      sessions_prev: prev.sessions,
      comparable: true, // 两窗由 windowsOf 固定等长、不重叠
    };
  })();

  return {
    window: {
      exposures: supply?.n ?? 0,
      known_exposures: knownExposures,
      unknown_rate: supply?.unknown_rate ?? null,
      items: list.length,
      sessions: sessions.length,
      span_days: spanDays,
      night_share: nightShare,
      active_days: activeDays,
      max_streak: maxStreak,
    },
    behavior: {
      accepted: accepted.length,
      plays: plays.length,
      completed: completed.length,
      complete_ratio: completeRatio,
      // 已投入分钟与搜索次数：不是"对照预算/计划"，只是这段时间的可观测投入。
      used_min: usedMin,
      med_dwell_s: dwells.length ? round4(medianOf(dwells) / 1000) : null,
      med_play_s: plays.length ? round4(medianOf(plays.map((p) => p.play_seconds))) : null,
      revisits: list.filter((l) => l.revisit).length,
      searches: searchesN,
      directed_opens: directedOpens,
      feed_share: accepted.length ? round4(acceptedFeed / accepted.length) : null,
      // M12 §4.4 的时效判据 / §5.4 的程序性门槛
      accepted_age_days_median: ages.length ? round4(medianOf(ages)) : null,
      accepted_age_missing_rate: ageMissing,
      accepted_cats: [...acceptedCatCounts.entries()].map(([cat, n]) => ({ cat, n })).sort((a, b) => b.n - a.n),
      procedural_accepted: proceduralBvids.size,
      procedural_complete_ratio: proceduralRatio,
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
    // 目标侧只剩版本数：预算 / 期限 / 判据 / 排除项 / 关键词 / 方向全部随输入减法删除。
    counts: { versions },
    // 窗间比较（本窗 vs 上一窗）：cure 的判据；两窗固定等长、不重叠。
    trend,
    last_session: last ? {
      accepts: last.accepts ?? 0,
      strong_reject: last.strong_reject ?? 0,
      weak_reject: last.weak_reject ?? 0,
      span_min: last.span_min ?? null,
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
