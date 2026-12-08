// 事实单：表述层的唯一输入。
//
// 分工：
//   · 判定层（newlogic）给"成立的结论 + 精确数字"；
//   · 本文件把结论翻译成**命题**（完整一句话，不含字段名），把数字绑成**动作 + 精确数值**；
//   · 模型只负责把这些命题写成人话，不许改数字、不许加事实。
//
// 纯函数：不读 I/O、不读时钟。

import { pctText, secsText, countText, minText, dayText, numberTokens } from "./format.js";
import { GAP_REASON_TEXT, BASIS_TEXT, ACTION_PHRASE, NORMATIVE_TEXT } from "./vocab.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const join = (list) => list.filter((x) => typeof x === "string" && x).join("、");

function stat(id, text) {
  if (typeof text !== "string" || !text) return null;
  return { id, text, tokens: numberTokens(text) };
}

function clean(list) {
  return list.filter(Boolean);
}

/** 结构化 claim → 一句中性命题（只在没有更具体的描述槽时兜底）。 */
function claimTextOf(claim) {
  const c = claim?.claim;
  if (!c) return null;
  const subject = typeof c.subject === "string" ? c.subject : "";
  const relation = typeof c.relation === "string" ? c.relation : "";
  const object = typeof c.object === "string" ? c.object : "";
  const text = (subject + relation + (object ? "，" + object : "")).trim();
  return text.length >= 6 ? text : null;
}

/** 计划方向 → 可读名称（最多两个，按权重）。 */
function planDirs(facts) {
  const topics = Array.isArray(facts?.plan?.topics) ? [...facts.plan.topics] : [];
  return topics.sort((a, b) => b.w - a.w || a.cat.localeCompare(b.cat)).map((t) => t.cat).slice(0, 2);
}

/** 实际投入最多的方向（按曝光条数）。 */
function topCats(facts, n = 2) {
  return (facts?.supply?.cats ?? []).slice(0, n);
}

function catShare(cat, facts) {
  const row = (facts?.supply?.cats ?? []).find((c) => c.cat === cat);
  return row ? row.share : null;
}

/**
 * 构造事实单。
 * @param {object} models runModels 的输出
 * @returns {{claims:Array, gaps_unknown:Array, coverage:Array, normative:object, advice:object, plan:object, window:object}|null}
 */
export function buildFactSheet(models) {
  const facts = models?.facts;
  if (!facts) return null;
  const claims = Array.isArray(models.claims) ? models.claims : [];
  const gaps = Array.isArray(models.gaps) ? models.gaps : [];
  const normative = models.normative ?? { state: "unknown", reason: null };
  const advice = models.advice ?? { action: null, scope: null, basis: [], cats: [], search: null };

  const dirs = planDirs(facts);
  const tops = topCats(facts, 3);
  const top = tops[0] ?? null;
  const unknown = facts.window?.unknown_rate;
  const b = facts.behavior ?? {};
  const sp = facts.supply ?? {};
  const pr = facts.progress ?? {};
  const plan = facts.plan ?? {};

  const out = [];
  for (const claim of claims) {
    const spec = SPECS[claim.id];
    if (!spec) continue; // 没登记的描述槽：不进事实单（宁缺不编）
    let built = spec({ facts, claim, dirs, top, tops, b, sp, pr, plan, normative });
    // 兜底：结论成立但该槽需要的数字缺失（例如只有版本数没有其它量）时，用结构化字段拼一句命题，
    // 至少保证"成立的结论不会在表述层消失"（漏判比句子差点更严重）。
    if (!built) {
      const proposition = claimTextOf(claim);
      if (!proposition) continue;
      built = { proposition, stats: [stat(claim.id + ".p", proposition)] };
    }
    out.push({
      id: claim.id,
      kind: claim.kind ?? "pattern",
      strength: claim.strength === "on" ? "on" : "hint",
      proposition: built.proposition,
      scope: claim.scope ?? "这段时间",
      limits: Array.isArray(claim.limits) ? claim.limits.slice(0, 2) : [],
      counter: typeof claim.counter === "string" ? claim.counter : null,
      stats: clean(built.stats ?? []),
    });
  }

  // 行为形态（F1–F7）：判定层已经判出"这段浏览长什么样"，它们也是结论，必须能进解读。
  // F3_concentrated 由 C10 表达，避免同一件事说两遍。
  for (const form of models.forms ?? []) {
    const spec = FORM_SPECS[form.form];
    if (!spec) continue;
    const built = spec.build({ facts, b, sp, last: facts.last_session });
    if (!built) continue;
    out.push({
      id: spec.id,
      kind: "form",
      strength: "on",
      proposition: built.proposition,
      scope: "这段时间",
      limits: [],
      counter: null,
      stats: clean(built.stats ?? []),
    });
  }

  // 判不了：只带原因（不逐条展开）
  const gapsUnknown = [];
  const seen = new Set();
  for (const g of gaps) {
    if (g?.state !== "unknown" || !g.key) continue;
    const text = GAP_REASON_TEXT[g.reason] ?? null;
    if (!text || seen.has(text)) continue;
    seen.add(text);
    gapsUnknown.push({ key: g.key, reason: g.reason ?? null, text });
  }

  const coverage = (facts.coverage ?? []).map((c) => {
    const n = isNum(c.n) ? c.n : null;
    const text = n == null ? "「" + c.cat + "」这段时间没有出现" : "「" + c.cat + "」这段时间出现 " + countText(n);
    return { cat: c.cat, gap: c.gap === true, text, n };
  });

  const norm = normativeText(facts, normative);
  const adv = {
    action: advice.action ?? null,
    scope: advice.scope ?? null,
    basis: BASIS_TEXT[advice.basis?.[0]] ?? null,
    cats: Array.isArray(advice.cats) ? advice.cats.slice(0, 3) : [],
    search: advice.search ?? null,
    phrase: advice.action ? ACTION_PHRASE[advice.action] ?? null : null,
  };

  return {
    window: {
      days: facts.window?.span_days ?? null,
      exposures: facts.window?.exposures ?? null,
      sessions: facts.window?.sessions ?? null,
      unknown_rate: unknown,
      unknown_text: unknownText(facts),
    },
    plan: {
      present: plan.present === true,
      dirs,
      keywords: Array.isArray(plan.keywords) ? plan.keywords.slice(0, 4) : [],
      budget_min: plan.budget_min ?? null,
      horizon_days: plan.horizon_days ?? null,
      done_text: plan.done?.text ?? null,
      done_kind: plan.done?.kind ?? "unspecified",
      exclude: Array.isArray(plan.exclude) ? plan.exclude.slice(0, 3) : [],
    },
    claims: out,
    gaps_unknown: gapsUnknown,
    coverage,
    normative: norm,
    advice: adv,
  };
}

/* ---------------- 逐条结论 → 命题 + 数字 ---------------- */

const SPECS = {
  C01: ({ facts, dirs, top }) => {
    const planName = join(dirs) || null;
    const topName = top?.cat ?? null;
    if (!planName) return null;
    const proposition = topName
      ? "你写下的方向是「" + planName + "」，但这段时间实际投入最多的是「" + topName + "」"
      : "你写下的方向是「" + planName + "」，但这段时间实际投入的构成和它对不上";
    const stats = [
      stat("C01.plan", "你写下的方向：" + planName),
      top ? stat("C01.actual", "实际投入最多：「" + top.cat + "」，" + countText(top.n) + "曝光") : null,
      top ? stat("C01.share", "「" + top.cat + "」占已归类曝光的 " + pctText(top.share)) : null,
      stat("C01.unknown", unknownText(facts)),
    ];
    return { proposition, stats };
  },

  C02: ({ pr, plan }) => {
    if (!isNum(pr.used_min) || !isNum(pr.budget_min)) return null;
    return {
      proposition: "今天用掉的时间和你在计划里写的预算对不上",
      stats: [
        stat("C02.used", "今天用了 " + minText(pr.used_min)),
        stat("C02.budget", "你写的预算是每天 " + minText(pr.budget_min)),
        stat("C02.remain", isNum(pr.remain_min) ? "还剩 " + minText(Math.max(0, pr.remain_min)) : null),
      ],
    };
  },

  C03: ({ plan }) => {
    if (!isNum(plan.horizon_days) || !plan.done_text) return null;
    return {
      proposition: "按现在的节奏，剩下的时间可能不够你完成写下的判据",
      stats: [
        stat("C03.horizon", "你写的期限是 " + dayText(plan.horizon_days)),
        stat("C03.done", "判据是「" + plan.done_text + "」"),
      ],
    };
  },

  C04: ({ b }) => {
    if (!isNum(b.accepted) || b.accepted === 0) return null;
    return {
      proposition: "你写的是要看完，但这段时间多是点开就划走",
      stats: [
        stat("C04.opened", "点开 " + countText(b.accepted)),
        stat("C04.complete", "看完 " + countText(b.completed)),
        stat("C04.ratio", isNum(b.complete_ratio) ? "看完的比例是 " + pctText(b.complete_ratio) : null),
      ],
    };
  },

  C05: ({ b, plan }) => {
    if (!Array.isArray(plan.keywords) || plan.keywords.length === 0) return null;
    return {
      proposition: "这段时间你几乎没有主动搜索，基本靠推荐流",
      stats: [
        stat("C05.search", "搜索 " + countText(b.searches ?? 0, "次")),
        stat("C05.directed", "从搜索页点开 " + countText(b.directed_opens ?? 0)),
        stat("C05.keywords", "你写的想找的东西：「" + join(plan.keywords.slice(0, 2)) + "」"),
      ],
    };
  },

  C06: ({ facts }) => {
    const versions = facts.counts?.versions;
    if (!isNum(versions) || versions < 2) return null;
    return {
      proposition: "这一周的计划改过不止一次",
      stats: [stat("C06.versions", "这段时间计划改过 " + countText(versions, "次"))],
    };
  },

  C07: ({ facts, plan }) => {
    if (!Array.isArray(plan.exclude) || plan.exclude.length === 0) return null;
    const hits = facts.counts?.exclude_hits ?? 0;
    return {
      proposition: "你写明不想看的内容，这段时间还是出现了",
      stats: [
        stat("C07.exclude", "你写明不想看：「" + join(plan.exclude) + "」"),
        stat("C07.hits", "这段时间出现 " + countText(hits)),
        stat("C07.opened", "其中点开 " + countText(facts.counts?.exclude_opened ?? 0)),
      ],
    };
  },

  C08: ({ plan }) => {
    if (!isNum(plan.horizon_days) || !isNum(plan.budget_min) || !plan.done_text) return null;
    return {
      proposition: "按这个期限和预算，即使节奏更好也很难达成你写的判据",
      stats: [
        stat("C08.horizon", "期限是 " + dayText(plan.horizon_days)),
        stat("C08.budget", "每天 " + minText(plan.budget_min)),
        stat("C08.done", "判据是「" + plan.done_text + "」"),
      ],
    };
  },

  C09: ({ facts, sp }) => {
    const stats = [];
    if (isNum(sp.rep_run)) stats.push(stat("C09.run", "同一类连着出现 " + countText(sp.rep_run)));
    if (isNum(sp.rep_up_share)) {
      const up = facts.supply?.up_top;
      stats.push(stat("C09.up", up?.n
        ? "同一位 UP 主占 " + countText(up.n) + "（" + pctText(sp.rep_up_share) + "）"
        : "同一位 UP 主占 " + pctText(sp.rep_up_share)));
    }
    if (stats.length === 0) return null;
    return {
      proposition: "推荐里同一类内容连着出现，或者同一位作者反复出现",
      stats,
    };
  },

  C10: ({ tops }) => {
    if (tops.length === 0) return null;
    const total = tops.reduce((s, c) => s + (c.n ?? 0), 0);
    return {
      proposition: "推荐集中在少数几类内容上",
      stats: [
        stat("C10.top", "这几类合起来占 " + countText(total) + "曝光：" + join(tops.map((c) => c.cat))),
        stat("C10.first", "其中「" + tops[0].cat + "」占 " + countText(tops[0].n)),
      ],
    };
  },

  C11: ({ sp }) => {
    const stats = [];
    if (isNum(sp.tempo_dur_s)) stats.push(stat("C11.dur", "推荐视频的中位时长是 " + secsText(sp.tempo_dur_s)));
    if (isNum(sp.tempo_gap_s)) stats.push(stat("C11.gap", "两次点开之间的中位间隔是 " + secsText(sp.tempo_gap_s)));
    if (stats.length === 0) return null;
    const proposition = isNum(sp.tempo_gap_s)
      ? "这段时间的推送偏短，两次点开之间也挨得很近"
      : "这段时间的推送偏短";
    return { proposition, stats };
  },

  C12: ({ facts }) => {
    const gaps = (facts.coverage ?? []).filter((c) => c.gap);
    if (gaps.length === 0) return null;
    return {
      proposition: "你想看的方向，这段时间几乎没有出现",
      stats: gaps.slice(0, 3).map((c) => stat("C12." + c.cat,
        isNum(c.n) ? "「" + c.cat + "」这段时间出现 " + countText(c.n) : "「" + c.cat + "」这段时间没有出现")),
    };
  },

  C13: ({ facts, normative }) => normativeStat(facts, normative, "达成"),
  C14: ({ facts, normative }) => normativeStat(facts, normative, "不一致"),

  P1: ({ facts, claim }) => {
    const last = facts.last_session;
    const stats = [];
    if (isNum(last?.span_min)) stats.push(stat("P1.span", "这次停留了 " + minText(last.span_min)));
    if (isNum(last?.accepts)) stats.push(stat("P1.accepts", "这次点开了 " + countText(last.accepts)));
    return {
      proposition: claim?.claim?.relation === "与你写的方向一致且已在投入"
        ? "这一条和你写的方向一致，也已经在看"
        : "这一条建议先换掉",
      stats,
    };
  },
};

/** 归类未知的规模（只给数字，不给判断）。 */
function unknownText(facts) {
  const total = facts?.window?.exposures;
  const known = facts?.window?.known_exposures;
  if (!isNum(total) || !isNum(known) || total <= 0) return null;
  const unknownN = total - known;
  if (unknownN <= 0) return null;
  return total + " 条曝光里 " + unknownN + " 条认不出类别";
}

/* 行为形态 → 命题 + 数字（F3 由 C10 表达，这里不再重复） */
const FORM_SPECS = {
  F1_fast_switch: {
    id: "F1",
    build({ b, last }) {
      if (!isNum(b.med_dwell_s)) return null;
      return {
        proposition: "这段时间你划得很快，真正点开看的很少",
        stats: [
          stat("F1.dwell", "中位停留 " + secsText(b.med_dwell_s)),
          isNum(last?.accept_rate) ? stat("F1.accept", "点开率 " + pctText(last.accept_rate)) : null,
        ],
      };
    },
  },
  F2_deep_view: {
    id: "F2",
    build({ b }) {
      if (!isNum(b.med_play_s) || !isNum(b.complete_ratio)) return null;
      return {
        proposition: "你看得比较完整，点开的多数看完了",
        stats: [
          stat("F2.complete", "点开的 " + countText(b.accepted) + "里看完 " + countText(b.completed)),
          stat("F2.play", "中位看 " + secsText(b.med_play_s)),
        ],
      };
    },
  },
  F4_spread: {
    id: "F4",
    build({ sp }) {
      if (!isNum(sp.cat_count)) return null;
      return {
        proposition: "这段时间看到的内容类型比较分散",
        stats: [stat("F4.cats", "这段时间出现 " + countText(sp.cat_count, "类") + "内容")],
      };
    },
  },
  F5_accelerating: {
    id: "F5",
    build({ last }) {
      if (!isNum(last?.med_dwell_first_half_s) || !isNum(last?.med_dwell_second_half_s)) return null;
      return {
        proposition: "越到后面，你停留的时间越短",
        stats: [stat("F5.halves", "前半段中位停留 " + secsText(last.med_dwell_first_half_s) + "，后半段 " + secsText(last.med_dwell_second_half_s))],
      };
    },
  },
  F6_follow_supply: {
    id: "F6",
    build({ b }) {
      if (!isNum(b.feed_share) || !isNum(b.accepted)) return null;
      const from = Math.round(b.feed_share * b.accepted);
      return {
        proposition: "你点开的基本都是推荐里给的",
        stats: [stat("F6.feed", "点开的 " + countText(b.accepted) + "里 " + countText(from) + "来自推荐")],
      };
    },
  },
  F7_revisit: {
    id: "F7",
    build({ b }) {
      if (!isNum(b.revisits) || b.revisits <= 0) return null;
      return {
        proposition: "有些内容你会回头看",
        stats: [stat("F7.revisit", "有 " + countText(b.revisits) + "内容看过不止一次")],
      };
    },
  },
};

function normativeStat(facts, normative, word) {
  const n = facts.normative ?? {};
  const stats = [];
  if (isNum(n.used_min)) stats.push(stat("N.used", "这段时间投入 " + minText(n.used_min)));
  if (isNum(n.target_min)) stats.push(stat("N.target", "你写的是 " + minText(n.target_min)));
  if (isNum(n.target_n)) stats.push(stat("N.target_n", "你写的是 " + countText(n.target_n)));
  if (isNum(n.accepted_in_topic)) stats.push(stat("N.topic", "按你写的方向点开 " + countText(n.accepted_in_topic)));
  if (isNum(n.complete_ratio)) stats.push(stat("N.ratio", "看完的比例是 " + pctText(n.complete_ratio)));
  if (stats.length === 0) return null;
  return {
    proposition: "按你写的判据，这段时间" + word,
    stats,
  };
}

function normativeText(facts, normative) {
  const done = facts?.plan?.done;
  const used = facts?.normative?.used_min;
  const targetMin = facts?.normative?.target_min;
  const targetN = facts?.normative?.target_n;
  const ratio = facts?.normative?.complete_ratio;
  const label = NORMATIVE_TEXT[normative?.state] ?? NORMATIVE_TEXT.unknown;
  const parts = [];
  if (done?.text) parts.push("你写的是「" + done.text + "」");
  if (done?.kind === "minutes" && isNum(used) && isNum(targetMin)) parts.push("这段时间投入 " + minText(used) + "，目标是 " + minText(targetMin));
  else if (done?.kind === "count" && isNum(facts?.normative?.accepted_in_topic) && isNum(targetN)) parts.push("按你写方向点开 " + countText(facts.normative.accepted_in_topic) + "，目标是 " + countText(targetN));
  else if (done?.kind === "finish" && isNum(ratio)) parts.push("看完的比例是 " + pctText(ratio));
  if (normative?.state === "unknown" && normative?.reason) parts.push(GAP_REASON_TEXT[normative.reason] ?? "现在还判不了");
  return {
    state: normative?.state ?? "unknown",
    label,
    text: parts.length ? parts.join("；") : null,
    reason: normative?.reason ?? null,
  };
}
