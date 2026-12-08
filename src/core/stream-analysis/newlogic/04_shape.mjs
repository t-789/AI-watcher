// 04_shape —— D5 供给形态 + D11 行为形态
//
// 只描述，不评价；不得出现"平台想/你被控制/暴刷"。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);
const median = (xs) => {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/** 供给形态（D5）。 */
export function supplyOf({ impressions = [], opens = [], items = [], plan = null, classes = 13, walkthrough = null } = {}) {
  const itemByBvid = new Map((items ?? []).map((i) => [i.bvid, i]));
  const rows = [...impressions].sort((a, b) => a.at - b.at);
  const cats = rows.map((r) => itemByBvid.get(r.bvid)?.cat_l1 ?? null);
  const known = cats.filter(Boolean);
  const comp = new Map();
  for (const c of known) comp.set(c, (comp.get(c) ?? 0) + 1);
  const total = known.length;
  const compShare = new Map([...comp.entries()].map(([c, n]) => [c, round4(n / total)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));

  // 连续段：按 at 顺序、忽略未分类
  let run = 0, maxRun = 0, prev = null;
  for (const c of cats) {
    if (!c) continue;
    if (c === prev) { run += 1; } else { run = 1; prev = c; }
    if (run > maxRun) maxRun = run;
  }
  // 同 UP 集中度
  const upCount = new Map();
  for (const r of rows) {
    const up = itemByBvid.get(r.bvid)?.up_mid;
    if (up) upCount.set(up, (upCount.get(up) ?? 0) + 1);
  }
  const maxUp = Math.max(0, ...upCount.values());
  // 归一化熵
  let H = 0;
  for (const n of comp.values()) { const p = n / total; H -= p * Math.log(p); }
  const entropy = total > 0 ? round4(H / Math.log(Math.max(2, classes))) : null;
  const richness = total > 0 ? round4(comp.size / classes) : null;

  // 节奏
  const durs = rows.map((r) => itemByBvid.get(r.bvid)?.duration_s).filter(isNum);
  // 两次"接受"之间的间隔：接受 = 点开过（open），不是曝光。D5 §2 的 tempo_gap 就定义在这上面。
  const acceptAts = (opens ?? []).map((o) => Number(o.at)).filter(isNum).sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < acceptAts.length; i += 1) gaps.push((acceptAts[i] - acceptAts[i - 1]) / 1000);
  const tempoDur = round4(median(durs));
  const tempoGap = round4(median(gaps));

  // 层级
  const ctx = new Map();
  for (const r of rows) ctx.set(r.page_context ?? "home", (ctx.get(r.page_context ?? "home") ?? 0) + 1);
  const tier = new Map([...ctx.entries()].map(([k, n]) => [k, round4(n / rows.length)]).sort((a, b) => b[1] - a[1]));
  const tierMax = Math.max(0, ...tier.values());

  // 覆盖缺口 + 对齐/探索
  let coverage = [];
  let alignment = null, exploration = null;
  if (plan?.present && plan.topics) {
    // D5 §2 的硬条件：窗口内总条数 ≥ N_MIN 才判覆盖缺口，否则"判不了"（不出结论）。
    if (rows.length >= th("N_MIN")) {
      coverage = Object.entries(plan.topics)
        .filter(([, w]) => w >= th("W_PLAN"))
        .map(([c, w]) => ({ cat: c, plan_weight: round4(w), supply_share: round4(compShare.get(c) ?? 0) }))
        .map((x) => ({ ...x, gap: x.plan_weight >= th("W_PLAN") && x.supply_share < th("S_MIN") }))
        .sort((a, b) => a.cat.localeCompare(b.cat));
    }
    alignment = round4(Object.entries(plan.topics).reduce((s, [c]) => s + (compShare.get(c) ?? 0), 0));
    exploration = alignment == null ? null : round4(1 - alignment);
  }

  return {
    n: rows.length,
    unknown_rate: rows.length ? round4(1 - total / rows.length) : null,
    comp: Object.fromEntries(compShare),
    richness, rep_entropy: entropy,
    rep_run: maxRun, rep_up: rows.length ? round4(maxUp / rows.length) : null,
    tempo_dur: tempoDur, tempo_gap: tempoGap,
    tier: Object.fromEntries(tier),
    wrap: walkthrough ?? null,
    coverage, alignment, exploration,
    flags: {
      usable_comp: rows.length > 0 && (1 - total / Math.max(1, rows.length)) <= 0.3,
      tempo_fast: tempoDur != null && tempoDur < th("TEMPO_FAST_S"),
      tempo_slow: tempoDur != null && tempoDur > th("TEMPO_SLOW_S"),
      tier_single: tierMax >= th("TIER_MAX"),
      coverage_gap: coverage.some((x) => x.gap),
    },
  };
}

/**
 * 行为形态（D11）。输入一个会话账本 + 该会话涉及的条目账本 + 供给。
 * 返回全部成立的形态（可以多个）。
 */
export function formsOf({ session, ledgers = new Map(), supply = null } = {}) {
  const out = [];
  if (!session) return out;
  const mine = [...ledgers.values()].filter((lg) => lg.exposures.some((e) => e.at >= (session.start ?? 0) && e.at <= (session.end ?? 0)));
  const vis = mine.flatMap((lg) => lg.exposures.filter((e) => e.e1).map((e) => e.visible_ms));
  const plays = mine.flatMap((lg) => lg.plays).map((p) => p.play_seconds).filter(isNum);
  const medVis = round4(median(vis));
  const accRate = session.qualified ? round4(session.accepts / session.qualified) : null;

  if (medVis != null && medVis < th("FAST_VIS_MS") && accRate != null && accRate < th("FAST_ACC")) {
    out.push({ form: "F1_fast_switch", evidence: ["med_vis_ms=" + medVis, "acc_rate=" + accRate] });
  }
  // 完成比例只看"点开过的"条目：没打开的条目不能算"没看完"，否则 D11 的 F2 永远不成立。
  const openedMine = mine.filter((lg) => lg.opens.length > 0);
  const complete = openedMine.filter((lg) => lg.plays.some((p) => isNum(p.progress_ratio) && p.progress_ratio >= 1 - 0.02)).length;
  const medPlay = median(plays);
  if (medPlay != null && medPlay >= th("DEEP_PLAY_S") && openedMine.length > 0 && complete / openedMine.length >= th("DONE_MIN")) {
    out.push({ form: "F2_deep_view", evidence: ["med_play_s=" + round4(medPlay), "complete_ratio=" + round4(complete / openedMine.length)] });
  }
  if (supply?.flags?.usable_comp) {
    if (supply.richness < th("CONC_RICH") && supply.rep_entropy < th("CONC_ENT")) {
      out.push({ form: "F3_concentrated", evidence: ["richness=" + supply.richness, "entropy=" + supply.rep_entropy] });
    }
    if (supply.richness >= th("SPREAD_RICH")) {
      out.push({ form: "F4_spread", evidence: ["richness=" + supply.richness] });
    }
  }
  // 加速：会话前/后段中位停留
  const mid = (session.start ?? 0) + ((session.end ?? 0) - (session.start ?? 0)) / 2;
  const first = mine.flatMap((lg) => lg.exposures.filter((e) => e.e1 && e.at <= mid).map((e) => e.visible_ms));
  const second = mine.flatMap((lg) => lg.exposures.filter((e) => e.e1 && e.at > mid).map((e) => e.visible_ms));
  const m1 = median(first), m2 = median(second);
  if (m1 != null && m2 != null && m2 <= th("ACCEL_RATIO") * m1) {
    out.push({ form: "F5_accelerating", evidence: ["first_half_ms=" + round4(m1), "second_half_ms=" + round4(m2)] });
  }
  // 跟随供给：接受条目几乎全部来自推荐位且无搜索
  const accepted = mine.filter((lg) => lg.opens.length > 0);
  const fromFeed = accepted.filter((lg) => lg.exposures.some((e) => e.page_context === "home" || e.page_context === "video_related")).length;
  if (accepted.length > 0 && fromFeed / accepted.length >= th("FOLLOW_RATIO")) {
    out.push({ form: "F6_follow_supply", evidence: ["feed_share=" + round4(fromFeed / accepted.length)] });
  }
  if (mine.some((lg) => lg.revisit)) out.push({ form: "F7_revisit", evidence: ["revisited_items=" + mine.filter((lg) => lg.revisit).length] });
  return out;
}
