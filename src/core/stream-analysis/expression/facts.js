// 事实单：表述层的唯一输入。
//
// 分工：
//   · 判定层（newlogic）给"成立的结论 + 精确数字"；
//   · 本文件把结论翻译成**命题**（完整一句话，不含字段名），把数字绑成**动作 + 精确数值**；
//   · 模型只负责把这些命题写成人话，不许改数字、不许加事实。
//
// 纯函数：不读 I/O、不读时钟。
//
// 2026-12-12（输入减法）：事实单里 `plan` / `progress` / `normative` / `coverage` / `advice` / `overview`
// 六块全部删除，连同 15 条依赖它们的描述槽（C01–C05、C07、C08、C12–C14、C23–C27、P1）。
// 理由：这些槽要的数字来自用户的文本框、预算、期限、判据、排除项，而界面上从来没有这些输入。
// 台账：counter/建模/19_输入减法台账.md。

import { pctText, secsText, countText, minText, dayText, numberTokens } from "./format.js";
import { buildStages } from "./stages.js";
import { GAP_REASON_TEXT, NAME_BY_CLAIM, FORM_NAME, PLATFORM_REASON_TEXT } from "./vocab.js";
import { buildConclusions } from "./conclusions.js";
import { buildEventReport, buildEventConclusion } from "./model-events.js";
import { buildClosingFocus } from "./closing.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const join = (list) => list.filter((x) => typeof x === "string" && x).join("、");

/** 主结论最多几条（解读要"下判断"，不是把每条结论都点一遍名）。 */
const MAX_MAIN_CONCLUSIONS = 3;
/** 主结论的优先级（D7 §8.3）：复合与合成在前，供给形态在后。 */
const MAIN_PRIORITY = [
  "C21", "C22",
  "C15", "C16", "C17", "C20", "C19", "C18",
  "C29",
  "C06",
  "C28",
  "C09", "C10", "C11",
];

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

/** 供给里占比最高的几类（按曝光条数）。 */
function topCats(facts, n = 2) {
  return (facts?.supply?.cats ?? []).slice(0, n);
}

/**
 * 构造事实单。
 * @param {object} models runModels 的输出
 * @returns {{claims:Array, judgements:object, gaps_unknown:Array, platform_unknown:Array, window:object}|null}
 */
export function buildFactSheet(models, options = {}) {
  const facts = models?.facts;
  if (!facts) return null;
  const claims = Array.isArray(models.claims) ? models.claims : [];
  const gaps = Array.isArray(models.gaps) ? models.gaps : [];
  // 2026-12-12：D9 与归因（M13/M14）。C29 的命题与数字都按 D9 的原因码取。
  const d9 = models.intentForm ?? null;
  const attr = models.attribution ?? null;

  const tops = topCats(facts, 3);
  const unknown = facts.window?.unknown_rate;
  const b = facts.behavior ?? {};
  const sp = facts.supply ?? {};

  const out = [];
  for (const claim of claims) {
    const spec = SPECS[claim.id];
    if (!spec) continue; // 没登记的描述槽：不进事实单（宁缺不编）
    let built = spec({ facts, claim, tops, b, sp, d9, attr });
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
      name: NAME_BY_CLAIM[claim.id] ?? null,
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
      name: FORM_NAME[spec.id] ?? null,
      strength: "on",
      proposition: built.proposition,
      scope: "这段时间",
      limits: [],
      counter: null,
      stats: clean(built.stats ?? []),
    });
  }

  // 平台线（C15–C21）与合成线（C22）：成立的才进事实单；判不了的进 platform_unknown。
  const platformUnknown = [];
  for (const c of [...(models.platform ?? []), ...(models.combined ?? [])]) {
    if (c?.state !== "on") {
      if (c?.state === "unknown" && c.id) {
        platformUnknown.push({ key: c.id, name: c.name ?? null, reason: c.reason ?? null, text: PLATFORM_REASON_TEXT[c.reason] ?? null });
      }
      continue;
    }
    const spec = PLATFORM_SPECS[c.id];
    if (!spec) continue;
    const built = spec({ c, facts, b, sp, tops });
    if (!built) continue;
    out.push({
      id: c.id,
      kind: c.kind ?? "platform",
      name: c.name ?? NAME_BY_CLAIM[c.id] ?? null,
      strength: "hint",
      proposition: built.proposition,
      scope: "这段时间",
      limits: Array.isArray(c.limits) ? c.limits.slice(0, 2) : [],
      counter: Array.isArray(c.counter) && c.counter.length ? c.counter[0] : null,
      stats: clean(built.stats ?? []),
    });
  }

  // 判不了：只带原因（不逐条展开）
  const gapsUnknown = [];
  const seen = new Set();
  for (const g of gaps) {
    if (g?.state !== "unknown" || !g.key) continue;
    // D9 的人话由 09_intent 的 INTENT_REASON_TEXT 给（随 gap 带过来）；D6 用 vocab 的表。
    const text = g.reason_text ?? GAP_REASON_TEXT[g.reason] ?? null;
    if (!text || seen.has(text)) continue;
    seen.add(text);
    gapsUnknown.push({ key: g.key, reason: g.reason ?? null, text });
  }

  // 判断句（D15）：每条结论一句「结论名 + 断言」；事实另起一句（取第一条 stat）。
  // tier：D7 §8.3 的互斥与优先级——复合结论成立时，它的组成条件降为"支撑"，不并列成第二件事。
  const present = new Set(out.map((e) => e.id));
  const support = new Set();
  if (present.has("C21")) for (const id of ["C15", "C09", "C20", "C22"]) support.add(id);
  const judged = out.map((e) => ({
    ...e,
    tier: support.has(e.id) ? "support" : "main",
    judgement: e.name ? e.name + "：" + e.proposition : e.proposition,
    fact: e.stats?.[0]?.text ?? null,
  }));

  // 没有数字的结论不能当主结论：主结论必须配一条依据，而依据必须是那条 stat。
  // （否则模型写不出依据，整块解读永远不合格——这是"宁可不主张"的取舍。）
  const withoutStat = new Set(judged.filter((e) => (e.stats ?? []).length === 0).map((e) => e.id));

  // 主结论最多三条：解读必须"下判断"，不是把每条结论都点一遍名。
  const rankOf = (id) => {
    const i = MAIN_PRIORITY.indexOf(id);
    return i < 0 ? MAIN_PRIORITY.length : i;
  };
  const mainList = judged.filter((e) => e.tier === "main" && !withoutStat.has(e.id)).sort((a, b2) => rankOf(a.id) - rankOf(b2.id));
  const keep = new Set(mainList.slice(0, MAX_MAIN_CONCLUSIONS).map((e) => e.id));
  const judgedFinal = judged.map((e) => {
    if (e.tier !== "main") return e;
    if (keep.has(e.id)) return e;
    return { ...e, tier: "support" };
  });

  const judgedPick = (e) => ({
    id: e.id,
    name: e.name ?? null,
    statement: e.proposition ?? null,
    judgement: e.judgement,
    fact: e.fact,
    strength: e.strength,
  });
  const judgements = {
    main: judgedFinal.filter((e) => e.tier === "main").map(judgedPick),
    support: judgedFinal.filter((e) => e.tier === "support").map(judgedPick),
  };

  // 四步结构（2026-12-12）：主类型 + 每段的事实组 + 机制三环节 + 建议。全部见 stages.js。
  // 它只做"从已有事实里挑与排序"，不新增判断，也不改任何结论的成立与否。
  const stages = buildStages({ models, facts, claims: judgedFinal, d9 });
  // 同质化修复（2026-12-18）：事件和记录事实分开投影。只有 claims/forms 里实际成立的事件
  // 才能进 `events`；did/platform 里的“没看完 / 没搜过 / 有类没点开”只进 `conditions`。
  // 这份报告给界面与后续核心选择使用，不塞进 READOUT_PROMPT，避免改变现有多段写法。
  const eventReport = buildEventReport({
    judged: judgedFinal,
    judgements,
    stages: { ...stages.stages, base: stages.base },
  });
  // 结论=实际模型事件。情况类型只作为诊断随行，不替代结论；没有事件时明确 no_event。
  const eventConclusion = buildEventConclusion({
    report: eventReport,
    state: { main_type: stages.main_type, type_label: stages.type_label },
  });
  // 核心在 P4.2 里可能从 C09 改到 F5；事件报告的核心标记必须跟随，不能只改结论对象。
  if (eventConclusion.core_event?.id) {
    eventReport.core_event_id = eventConclusion.core_event.id;
    for (const event of eventReport.events) event.is_core = event.id === eventConclusion.core_event.id;
  }
  // 收口焦点（2026-12-18）：只决定第④段最后一句“落在哪件事上”，不改四段结构。
  // 它是事件投影 + 记录上下文，不新增结论；没有事件时明确 no_event。
  const closingFocus = buildClosingFocus({
    events: eventReport.events,
    base: stages.base,
    intent: d9 ? { mode: d9.intent ?? null, reason: d9.reason ?? null } : null,
    mechanismOk: stages.stages.verdict?.mechanism_ok === true,
  });
  // 结论契约：生产路径显式开启。没有开启的事实单（旧调用方/固定测试样本）保持旧结构，
  // 避免在未迁移的调用方上改变校验语义；profile.js 的正式入口开启它。
  const conclusionContract = options?.conclusionContract === true;
  const conclusions = conclusionContract
    ? buildConclusions({ stages, judgements, claims: judgedFinal, gapsUnknown, intentForm: d9 })
    : null;

  return {
    window: {
      days: facts.window?.span_days ?? null,
      exposures: facts.window?.exposures ?? null,
      sessions: facts.window?.sessions ?? null,
      unknown_rate: unknown,
      unknown_text: unknownText(facts),
    },
    claims: judgedFinal,
    judgements,
    // 四步结构：base（基础事实，每份都在）+ stages（① ② ③ ④ 的事实组）+ 主类型 + 建议。
    base: stages.base,
    stages: stages.stages,
    main_type: stages.main_type,
    type_label: stages.type_label,
    unopened: stages.unopened,
    advice: stages.advice,
    // 事件清单与记录条件分开；不参与现有主类型/结论契约的判定，只负责把“模型事件”显式暴露出来。
    event_report: eventReport,
    // 对外唯一“结论”的本地结构（2026-12-18）：只来自实际成立的事件；state 仅作诊断。
    event_conclusion: eventConclusion,
    // 第④段最后一句的收口依据（2026-12-18）：不是结论，不另起段落。
    closing_focus: closingFocus,
    ...(conclusionContract ? { conclusion_contract: true, conclusions } : {}),
    gaps_unknown: gapsUnknown,
    platform_unknown: platformUnknown,
    // 概览（M15）：本地组装，不经模型。两块都在 headline / basis 里——
    // 面板的 direction / criteria 标题是写死的（「你想看的方向」「按你写的判据」），这两个词已不存在。
    overview: overviewOf({ advice: stages.advice }),
    // 归因（M14）：给表述层当背景，不进 stats（它没有数字，不能当依据）。
    attribution: attr ? { platform: attr.platform ?? [], user: attr.user ?? [], state: attr.state, reason: attr.reason } : null,
    // 意图形态判定（M13）：给模型当"这是判据不是结论"的提示，避免它把 state 写成结论。
    // 2026-12-13（`mode`）：**参照系是用户在下拉里选的那一项**，不是目标原话（定稿 §3.3）。
    // 原来载荷里只有 state 和 goal_text，模型看不到"选的是哪一项"，只能从目标原话反推——
    // 而目标原话可以是空的（A21），也可以写出具体类目（M01「这周想多看看游戏」），于是它就把
    // 文本框当成了判据。加上 `mode` 之后，"你想放松 / 你想学会 / 你想知道最近发生了什么"有据可依。
    intent_form: d9
      ? { state: d9.state, mode: d9.intent ?? null, reason: d9.reason, reason_text: d9.reason_text ?? null, evidence: d9.evidence ?? [] }
      : null,
    // 用户自己写的目标原话（只给表述层引用，不出现在 claims/stats 里）。
    // 2026-12-12 真机 L1.5 第一批：C29 要求"先说你选的是什么"，但载荷里没有目标原文，
    // 于是模型要么漏掉这半句，要么自己编一个（「你选的是跟着推荐走」——那是行为不是目标）。
    // 概览早就在引这句话（overviewOf 的 intentText），表述层拿同一句去写 C29 才算真在说"你选的目标"。
    intent: { text: models?.intent?.text ?? null },
  };
}

/* ---------------- 概览（M15）：本地组装，不经模型 ---------------- */

/**
 * 概览两块（M15 §4.2，2026-12-12 四步改造后）：**⑤ 建议 + 一句理由**，零数字。
 *
 * 为什么改：概览渲染在抽屉首页，**下面没有解读、没有依据**，必须自己一站读得懂；
 * 而它原来的两块是"形态描述 + 目标原话"，描述里还带数字（"点开的 6 条里看完 0 条"），
 * 与下面依据区重复，且没有落到"所以做什么"。现在它只承担一件事：给一个可以不做的事。
 *
 * 数字一律不进这里（用户裁定）；要核对的数字全在依据区。
 */
function overviewOf({ advice = null } = {}) {
  if (!advice || typeof advice.text !== "string" || !advice.text) return null;
  const out = { headline: advice.text };
  if (typeof advice.reason === "string" && advice.reason) out.basis = advice.reason;
  return out;
}

/* ---------------- 逐条结论 → 命题 + 数字 ---------------- */

const SPECS = {
  // 2026-12-12（M12/M13）：意图落差。命题与数字都按 D9 的原因码取，只用 facts 里的原值。
  C29: ({ claim, d9, b, sp, facts }) => {
    const relation = claim?.claim?.relation;
    if (!relation) return null;
    const last = facts?.last_session ?? null;
    const stats = [];
    if (d9?.reason === "repeat_without_fatigue") {
      if (isNum(sp.rep_run)) stats.push(stat("C29.run", "同一类连着出现 " + countText(sp.rep_run)));
      if (isNum(last?.med_dwell_second_half_s)) {
        stats.push(stat("C29.half", "后半段中位停留 " + secsText(last.med_dwell_second_half_s)));
      }
    } else if (d9?.reason === "stale_content") {
      const age = b.accepted_age_days_median;
      if (isNum(age)) stats.push(stat("C29.age", "点开内容的中位发布时长 " + dayText(age)));
    } else if (d9?.reason === "low_completion") {
      stats.push(stat("C29.done", "点开的 " + countText(b.accepted) + "里看完 " + countText(b.completed)));
    } else if (d9?.reason === "no_decrease") {
      const t = facts?.trend ?? {};
      if (isNum(t.used_min_now)) stats.push(stat("C29.now", "这段时间投入 " + minText(t.used_min_now)));
      if (isNum(t.used_min_prev)) stats.push(stat("C29.prev", "上一段投入 " + minText(t.used_min_prev)));
    }
    if (stats.length === 0) return null; // 没有可核对的数字，不进事实单（宁缺不编）
    // 2026-12-12（四步改造）：机制块与建议要"看到底"和"自己找"这两件事，而它们原来不在 C29 里。
    // 补在每条 C29 上——都是既有事实的重新接线，不新增判据、不改成立与否。
    if (!stats.some((s) => s.id === "C29.done") && isNum(b.accepted) && isNum(b.completed)) {
      stats.push(stat("C29.done", "点开的 " + countText(b.accepted) + "里看到底的 " + countText(b.completed)));
    }
    if (!stats.some((s) => s.id === "C29.search") && isNum(b.searches)) {
      stats.push(stat("C29.search", "这段时间自己搜索 " + countText(b.searches, "次")));
    }
    return { proposition: relation, stats };
  },

  C06: ({ facts }) => {
    const versions = facts.counts?.versions;
    if (!isNum(versions) || versions < 2) return null;
    return {
      proposition: "你设定的目标在这段时间里改过不止一次",
      stats: [stat("C06.versions", "这段时间目标改过 " + countText(versions, "次"))],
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

  C28: ({ claim }) => {
    const v = claim?.value ?? {};
    if (!isNum(v.richness_now) || !isNum(v.richness_prev)) return null;
    return {
      proposition: "你点开的内容，涉及的类目比上一段更少",
      stats: [
        stat("C28.cats", "点开的类目从 " + countText(v.richness_prev, "类") + "降到 " + countText(v.richness_now, "类")),
      ],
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
      // 2026-12-12（DR-N15）：这个量是"同一会话里出现 ≥2 个 entry"，即**平台换了位置**，
      // 不是用户回访。M6 §5.2 禁止用"再次曝光"冒充"回访"，所以改成照实说。
      return {
        proposition: "同一次浏览里，这一条被摆到过不止一个位置",
        // 2026-12-13 真机：`countText` 自带「条」，再加一个就成了「有 10 条 条内容」。
        stats: [stat("F7.revisit", "有 " + b.revisits + " 条内容出现过不止一个位置")],
      };
    },
  },
};

/* ---------------- 平台线 / 合成线 → 命题 + 数字 ---------------- */

const dec = (v, n = 1) => (isNum(v) ? v.toFixed(n) : null);

/** 播放量：按 万 / 亿 显示，保留一位小数（精确值另在依据里）。 */
function viewText(v) {
  if (!isNum(v)) return null;
  const trim = (s) => s.replace(/\.0$/, "");
  if (v >= 1e8) return trim(dec(v / 1e8, 1)) + " 亿";
  if (v >= 1e4) return trim(dec(v / 1e4, 1)) + " 万";
  return String(Math.round(v));
}

const PLATFORM_SPECS = {
  C15: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.richness_now) || !isNum(v.richness_prev)) return null;
    const names = (list) => join((Array.isArray(list) ? list : []).map((x) => x?.cat));
    return {
      proposition: "这段时间能看到的类目，比上一段更少",
      stats: [
        stat("C15.cats", "可用类目数从 " + countText(v.richness_prev, "类") + "降到 " + countText(v.richness_now, "类")),
        stat("C15.neff", "等效类目数从 " + dec(v.neff_prev) + " 降到 " + dec(v.neff_now)),
        // 类目名：没有这一句，模型只能写"范围变小了"这种空话（2026-12-12 用户反馈"词不达意"）。
        names(v.prev_cats) ? stat("C15.prev_cats", "上一段还能看到：" + names(v.prev_cats)) : null,
        names(v.now_cats) ? stat("C15.now_cats", "这一段还剩：" + names(v.now_cats)) : null,
      ],
    };
  },

  C16: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.top1)) return null;
    return {
      proposition: "推荐里少数几位作者占了大部分",
      stats: [
        stat("C16.top1", "同一位 UP 主最多占 " + pctText(v.top1)),
        isNum(v.up_count) ? stat("C16.cnt", "这段时间来自 " + countText(v.up_count, "位") + "作者") : null,
      ],
    };
  },

  C17: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.median_supply) || !isNum(v.median_acc)) return null;
    return {
      proposition: "推荐里的内容，比你平时点开的更热",
      stats: [
        stat("C17.supply", "推荐的中位播放量是 " + viewText(v.median_supply)),
        stat("C17.acc", "你点开的中位播放量是 " + viewText(v.median_acc)),
      ],
    };
  },

  C18: ({ c }) => {
    const v = c?.value ?? {};
    const cats = Array.isArray(v.new_cats) ? v.new_cats.filter((x) => typeof x === "string") : [];
    if (cats.length === 0) return null;
    return {
      proposition: "推荐里出现了此前一段时间没有的类目",
      stats: [
        stat("C18.cats", "新增的类目：" + join(cats.slice(0, 3))),
        isNum(v.new_share) ? stat("C18.share", "占已归类供给的 " + pctText(v.new_share)) : null,
      ],
    };
  },

  C19: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.run) || !v.label) return null;
    const [cat, tempo] = String(v.label).split("|");
    const tempoText = tempo === "fast" ? "偏短" : tempo === "slow" ? "偏长" : "中等";
    return {
      proposition: "同一种推送安排在连续几天里都是一样的",
      stats: [
        stat("C19.run", "连续 " + countText(v.run, "天") + "都是同一类打头"),
        stat("C19.label", "第一位是「" + cat + "」，时长" + tempoText),
      ],
    };
  },

  C20: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.overlap)) return null;
    const shared = join(Array.isArray(v.shared_cats) ? v.shared_cats : []);
    return {
      proposition: "推荐的构成与你在看的类目高度重合",
      stats: [
        stat("C20.overlap", "重合的部分占 " + pctText(v.overlap)),
        isNum(v.jac) ? stat("C20.jac", "前几个类目的重合度是 " + pctText(v.jac)) : null,
        shared ? stat("C20.shared", "两边都在看的是：" + shared) : null,
      ],
    };
  },

  C21: ({ c }) => {
    const v = c?.value ?? {};
    const stats = [];
    const names = (list) => join((Array.isArray(list) ? list : []).map((x) => x?.cat ?? x));
    if (isNum(v.neff_prev) && isNum(v.neff_now)) stats.push(stat("C21.neff", "等效类目数从 " + dec(v.neff_prev) + " 降到 " + dec(v.neff_now)));
    if (names(v.prev_cats)) stats.push(stat("C21.prev_cats", "上一段还能看到：" + names(v.prev_cats)));
    if (names(v.now_cats)) stats.push(stat("C21.now_cats", "这一段还剩：" + names(v.now_cats)));
    if (names(v.shared_cats)) stats.push(stat("C21.shared", "两边都在看的是：" + names(v.shared_cats)));
    if (isNum(v.overlap)) stats.push(stat("C21.overlap", "与你在看的类目重合 " + pctText(v.overlap)));
    if (stats.length === 0) return null;
    return {
      proposition: "推荐的范围在收窄，同类反复出现，又贴着你在看的东西",
      stats,
    };
  },

  C22: ({ c }) => {
    const v = c?.value ?? {};
    if (!isNum(v.feed_share)) return null;
    return {
      proposition: "你点开的基本都来自推荐位，也没有主动搜索",
      stats: [
        stat("C22.feed", "点开的内容里 " + pctText(v.feed_share) + "来自推荐位"),
        stat("C22.search", "这段时间搜索 0 次"),
      ],
    };
  },
};
