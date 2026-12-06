// 内部判定层总装：取数（外面做）→ 事实 → 特征 → 各模型 → 裁决 → 话语 / 概览。
//
// 为什么多出这一个文件（counter/18 §2.2 只列了 profile.js）：
//   18 要求 profile.js「不再做判断」，但八个模块的调用顺序、每个模块的 try/catch 与
//   `abstain(module_error:<name>)` 语义、以及 NARRATIVE_MAX 的正文/依据切分，都属于判定逻辑，
//   放在 server 层会把"判定"重新搬回去。这里做成一个纯函数，server 只负责取数与贴字段。
//
// 错误语义（counter/18 §8）：
//   单个模块抛错 → 该模块降级 + diagnostics.errors[] 记一条，最终 verdict 取
//   abstain(module_error:<首个失败模块>)，其余模块的产出仍照常返回（不静默填默认值）。
//
// 纯函数：不读时钟、不读文件、不联网、不写 console。

import { buildFeatures } from "./features.js";
import { applyGlue } from "./models/glue.js";
import { parseText } from "./models/text.js";
import { decideOptions } from "./models/options.js";
import { judgeWithdraw } from "./models/withdraw.js";
import { judgeDwell } from "./models/dwell.js";
import { judgeAlign } from "./models/align.js";
import { judgeMismatch } from "./models/mismatch.js";
import { arbitrate, ballOf } from "./arbitrate.js";
import { buildDiscourse } from "./discourse.js";
import { buildOverview } from "./overview.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 包一层 try/catch：失败就记错误并返回 fallback，绝不让一个模块打挂整次组装。 */
function safe(name, fn, errors) {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    errors.push({ module: name, message: String((e && e.message) || e) });
    return { ok: false, value: null };
  }
}

/**
 * @param {object} rawFacts buildFacts 的结果（含 goal）
 * @param {object} feats buildFeatures 的结果（可传 null，由本函数补算）
 * @param {object} B baseline
 * @param {object} opts { events, optionId, text }
 *   text：模型解析出的 GoalProfile（与 parseText 同形）。传了就用它，没传就走纯规则解析器。
 *   两种来源都不产生面向用户的文字（M10 §0）。
 */
export function buildInternal(rawFacts, feats, B, opts = {}) {
  const errors = [];
  // 形状兜底：即使调用方传进来的 facts 缺字段，也只在各模块内部降级，不在这里抛。
  const facts = {
    exposures: rawFacts?.exposures ?? [],
    opens: rawFacts?.opens ?? [],
    plays: rawFacts?.plays ?? [],
    searches: rawFacts?.searches ?? [],
    sessions: rawFacts?.sessions ?? [],
    items: rawFacts?.items instanceof Map ? rawFacts.items : new Map(),
    goal: rawFacts?.goal ?? null,
    run: rawFacts?.run ?? { runId: null, startedAt: null, now: null },
    cfg: rawFacts?.cfg ?? {},
    platform: rawFacts?.platform ?? {},
    quality: rawFacts?.quality ?? {},
    window: rawFacts?.window ?? { start: null, end: null, days: null },
  };
  const goal = facts.goal;
  const f = feats ?? (() => {
    const r = safe("features", () => buildFeatures(facts, B), errors);
    return r.value;
  })();

  // ---- M6 胶合层：窗口 / 版本 / 时段 / 禁用词（其余模型都依赖它） ----
  const glue = safe("glue", () => applyGlue(facts, goal, B), errors).value ?? null;

  // ---- M10 文本 → GoalProfile（含 influence）----
  // 模型解析结果（server 层产生）优先；没有就走纯规则解析器（降级，同样不出文字）。
  const text = opts.text ?? safe("text", () => parseText(goal?.text ?? null, opts.optionId ?? null, B), errors).value ?? null;

  // ---- M4 选项层 ----
  const openedSet = new Set((facts.opens ?? []).map((o) => o.bvid));
  const option = safe(
    "options",
    () =>
      decideOptions(goal, B, {
        feats: { ...(f ?? {}), cfg: facts.cfg },
        text,
        goalDim: f?.dims?.G ?? null,
        rows: facts.exposures ?? [],
        openedRows: (facts.exposures ?? []).filter((e) => openedSet.has(e.bvid) || e.played),
        openedSet,
        config: facts.cfg,
        cfg: facts.cfg,
      }),
    errors,
  ).value ?? null;

  // ---- M2 / M3 / M1 / M5 ----
  const withdraw = safe("withdraw", () => judgeWithdraw(facts, f, B), errors).value ?? null;
  const dwell = safe("dwell", () => judgeDwell(facts, f, B), errors).value ?? null;
  const align = safe("align", () => judgeAlign(facts, f, goal, B, glue), errors).value ?? null;
  const mismatch = safe("mismatch", () => judgeMismatch(facts, f, goal, B, glue), errors).value ?? null;

  // ---- M7 裁决（唯一入口） ----
  const verdict = safe(
    "arbitrate",
    () => arbitrate({ facts, feats: f, glue, withdraw, dwell, align, mismatch, options: option, text }, B),
    errors,
  ).value ?? {
    state: "abstain",
    reason: "module_error:arbitrate",
    evidence: [],
    decided_by: null,
    subject: null,
    conflicts: [],
    baseline_version: B.VERSION,
  };

  // 单个模块失败 → 整体退回 abstain(module_error:<name>)，但不丢其它模块的产出。
  // 注意：即使裁决本身已经是 abstain，也要把 reason 换成 module_error —— 否则"某模块炸了"
  // 会被读成"数据不够"，这正是 counter/18 §8 要防的静默降级。
  if (errors.length > 0) {
    verdict.state = "abstain";
    verdict.reason = "module_error:" + errors[0].module;
    verdict.decided_by = null;
  }

  // ---- M8 话语层（SemUnit[]，不是句子） ----
  const discourse = safe(
    "discourse",
    () => buildDiscourse(facts, f, { verdict, withdraw, dwell, align, mismatch, options: option, text, glue, events: opts.events ?? [] }, B),
    errors,
  ).value ?? [];

  // ---- M11 概览（三块各自可空） ----
  const overview = safe("overview", () => buildOverview(facts, f, goal, { decision: option, text }, B), errors).value ?? {
    module: "M11",
    search: [],
    candidates: [],
    progress: null,
  };

  // ---- 球（只给外观，不给文字） ----
  const ball = safe("ball", () => ballOf(verdict, facts, B), errors).value ?? null;

  // 正文/依据切分：NARRATIVE_MAX 之内进正文，其余只进依据区。
  const mainCount = Math.max(1, B.NARRATIVE_MAX);
  const discourseMain = discourse.slice(0, mainCount).map((u) => u.id);

  const internal = {
    known_rate: isNum(f?.quality?.known_rate) ? f.quality.known_rate : null,
    samples: isNum(f?.quality?.samples) ? f.quality.samples : (facts.exposures ?? []).length,
    window: {
      from: glue?.window?.from ?? null,
      to: glue?.window?.to ?? null,
      days: glue?.window?.days ?? null,
      fresh: glue?.window?.fresh ?? null,
    },
    baseline_version: B.VERSION,
    withdraw: withdraw
      ? { verdict: withdraw.verdict, why: withdraw.why, counts: withdraw.counts, kinds: withdraw.kinds, streak: withdraw.streak, post: withdraw.post }
      : null,
    dwell: dwell ? { verdict: dwell.verdict, subclass: dwell.subclass, counts: dwell.counts, why: dwell.why } : null,
    align: align ? { state: align.state, reason: align.reason, align: align.align } : null,
    mismatch: mismatch ? { dev: mismatch.dev, results: mismatch.results, cStar: mismatch.goals?.cStar ?? null } : null,
    options: option ? { motive: option.motive, mode: option.mode, selected: option.selected, cards: Object.fromEntries(Object.entries(option.cards ?? {}).map(([k, v]) => [k, v.state])) } : null,
    text: text
      ? {
        influence: text.influence,
        // 诊断用：llm = 模型解析，rule = 纯规则降级。两种都不产生面向用户的解释文字。
        source: text.source === "llm" ? "llm" : "rule",
        categories: text.categories ? Object.keys(text.categories).length : 0,
        keywords: (text.keywords ?? []).length,
        exclude: (text.exclude ?? []).length,
      }
      : null,
    discourse_main: discourseMain,
    discourse_total: discourse.length,
    errors,
  };

  return { verdict, discourse, overview, ball, internal, error: errors.length > 0 ? errors[0] : null };
}
