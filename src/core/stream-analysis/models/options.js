// M4 六个选项：C1–C6（相互独立、各自只改一个不同类别的量）
//
// counter/建模/纯模型/M4_选项C1~C6.md §2.1：
//   C1 放松     → 改「内容动机权重」里的 w_invest（置 0，关闭时间 vs 投入）
//   C2 了解事件 → 改权重：w_cover / w_recency 抬高，w_dwell 置 0
//   C3 学技能   → 改权重 + 硬门槛：w_complete / w_actionable 抬高，须"内容可程序化"
//   C4 找特定内容 → 改「检索模式」：w_hit 抬高、w_diversity 置 0（不改动机）
//   C5 戒断/少看 → 改「建议作用域」：只推"无关且没看进去"的条，正向条强制说"可以看完"
//   C6 只按我说的 → 改「判据来源」：换算子，C1–C5 全部 overridden
//
// 裁决（M4 §9）：三动机选一；C4/C5 与动机正交可叠加；C6 覆盖一切，解析部分成功时退化为 C4。
// 本层不产出任何成句文案（那属于下一阶段的表达层），只产出 changes / operator / items。
//
// 纯函数：不读时钟、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** C3 的程序性词表（M4 §5.4；自定 C 级，不进 baseline 是因为它是词表不是阈值）。 */
const STEP_WORDS = ["教程", "怎么做", "如何", "手把手", "保姆级", "步骤", "教你", "入门", "安装", "设置", "配置", "零基础", "实操"];
const PROC_CATS = ["知识", "科技", "生活"];
// 时长与词表的门来自 baseline（PROC_MIN_SEC / PROC_MAX_SEC），不在代码里写死。

const hasStepWord = (title) => typeof title === "string" && STEP_WORDS.some((w) => title.includes(w));

function isProcedural(row, B) {
  if (!row || !PROC_CATS.includes(row.cat_l1)) return false;
  if (hasStepWord(row.title)) return true;
  if (!B || !isNum(B.PROC_MIN_SEC) || !isNum(B.PROC_MAX_SEC)) return false;
  return isNum(row.duration_s) && row.duration_s >= B.PROC_MIN_SEC && row.duration_s <= B.PROC_MAX_SEC;
}

/** 命中目标：类目在目标分布里，或标题命中目标关键词（词表来自 M10 的文本解析）。 */
function hits(row, goalDim, keywords) {
  if (!row) return false;
  if (goalDim && row.cat_l1 && goalDim.has(row.cat_l1)) return true;
  const kws = keywords ?? [];
  return kws.some((k) => typeof row.title === "string" && row.title.includes(k));
}

function motiveCard(id, reason, changes, extra = {}) {
  return { module: "M4", card: id, state: "applicable", reason, changes, ...extra };
}

// ---------- C1 放松 / 消磨 ----------
export function C1(ctx) {
  if (ctx.motive !== "relax") return { module: "M4", card: "C1", state: "not_applicable", reason: "not_relax" };
  // 只把「投入」的权重置 0，并关掉「时间 vs 投入」这一条：放松时低投入是目的本身。
  return motiveCard("C1", null, { w_invest: 0, time_vs_invest: "off" }, { hits_goal_cat: ctx.hitsGoalCat });
}

// ---------- C2 了解事件 ----------
export function C2(ctx) {
  if (ctx.motive !== "learn_event") return { module: "M4", card: "C2", state: "not_applicable", reason: "not_learn_event" };
  // 来源字段本版未采集：权重照抬，但不出任何"覆盖够了/不够"的判定（不许用出现次数冒充多来源）。
  return {
    module: "M4",
    card: "C2",
    state: "insufficient",
    reason: "no_source_field",
    changes: { w_cover: "+", w_recency: "+", w_dwell: 0 },
    coverage: null,
  };
}

// ---------- C3 学技能 ----------
export function C3(ctx) {
  if (ctx.motive !== "skill") return { module: "M4", card: "C3", state: "not_applicable", reason: "not_skill" };
  const rows = ctx.openedRows ?? [];
  const proc = rows.filter((r) => isProcedural(r, ctx.B));
  if (proc.length === 0) {
    return { module: "M4", card: "C3", state: "not_applicable", reason: "content_not_procedural" };
  }
  const completeAt = 1 - (ctx.B?.COMPLETE_TOLERANCE ?? 0.02);
  // 时长门与 isProcedural 用同一对 baseline 常数。以前这里引用的 PROC_DURATION 在 A23 搬阈值时
  // 被删掉了 —— 只因为 isProcedural 恒 false（PROC_* 没进 baseline.js 的 SPEC），这条分支从来没跑到，
  // 一修好阈值就会 ReferenceError。现在改成从 baseline 读，且两者永远同一个数。
  const procMin = isNum(ctx.B?.PROC_MIN_SEC) ? ctx.B.PROC_MIN_SEC : null;
  const procMax = isNum(ctx.B?.PROC_MAX_SEC) ? ctx.B.PROC_MAX_SEC : null;
  const items = proc
    .map((g) => {
      const complete = isNum(g.progress_ratio) && g.progress_ratio >= completeAt;
      const actionable = hasStepWord(g.title) && isNum(g.duration_s) && procMin !== null && procMax !== null && g.duration_s >= procMin && g.duration_s <= procMax;
      const state = !isNum(g.progress_ratio) ? "insufficient" : complete && actionable ? "consistent" : !complete ? "incomplete" : "insufficient";
      return { bvid: g.bvid, complete, actionable, state };
    })
    .sort((a, b) => (a.bvid < b.bvid ? -1 : a.bvid > b.bvid ? 1 : 0));
  return {
    module: "M4",
    card: "C3",
    state: "applicable",
    reason: null,
    changes: { w_complete: "+", w_actionable: "+", w_dwell: 0, w_cover: 0 },
    items,
  };
}

// ---------- C4 找特定内容 ----------
export function C4(ctx) {
  const directed = ctx.goal ? ctx.goal.exploration_level <= (ctx.B?.directed_max ?? 0.3) : false;
  if (!directed) return { module: "M4", card: "C4", state: "not_applicable", reason: "exploratory" };
  const keywords = ctx.keywords ?? [];
  const hitRate = ctx.feats?.hit?.rate ?? null;
  if (keywords.length === 0 && !(ctx.goalDim && ctx.goalDim.size > 0)) {
    return { module: "M4", card: "C4", state: "insufficient", reason: "no_keyword", changes: { w_hit: "+", w_diversity: 0 } };
  }
  const windowItems = ctx.cfg?.window?.items ?? 30;
  if ((ctx.feats?.open?.opened?.length ?? 0) < windowItems) {
    return {
      module: "M4",
      card: "C4",
      state: "insufficient",
      reason: "need_samples",
      changes: { w_hit: "+", w_diversity: 0 },
      hit_rate: hitRate,
    };
  }
  return {
    module: "M4",
    card: "C4",
    state: "applicable",
    reason: null,
    changes: { w_hit: "+", w_diversity: 0 },
    // 行为校正默认关闭（M4 §6.2）：阈值已冻结，但"用命中率反推模式"仍要等冲突率验证。
    judgement: null,
    hit_rate: hitRate,
  };
}

// ---------- C5 戒断 / 少看 ----------
export function C5(ctx) {
  if (ctx.goal?.reduce_time !== true) {
    return { module: "M4", card: "C5", state: "not_applicable", reason: "not_enabled" };
  }
  const medianDwell = ctx.feats?.dwell?.median_ms;
  const openedSet = ctx.openedSet ?? new Set();
  const items = [];
  for (const row of ctx.rows ?? []) {
    const related = hits(row, ctx.goalDim, ctx.keywords);
    const invested = isNum(medianDwell) && medianDwell > 0 && isNum(row.visible_ms) && row.visible_ms > medianDwell * (ctx.B?.invest_mult ?? 2);
    // 不做"总时长超标"：L-19/L-21 的效果有正有负、效应小且高度异质，个人阈值就是编数。
    if (!related && !invested) items.push({ bvid: row.bvid, advice: "skip", why: "unrelated_uninvested" });
    else if (invested || openedSet.has(row.bvid)) items.push({ bvid: row.bvid, advice: "finish", why: "invested" });
    else items.push({ bvid: row.bvid, advice: "none", why: null });
  }
  return {
    module: "M4",
    card: "C5",
    state: "applicable",
    reason: null,
    changes: {
      advice_scope: "reduce_unrelated",
      forbid: ["less_use", "over_limit", "willpower", "waste_time"],
    },
    items,
    time_fact: null, // 用户没设预算 → 不做任何时长对比
  };
}

// ---------- C6 只按我说的来 ----------
export function C6(ctx) {
  if (ctx.goal?.override !== true) return { module: "M4", card: "C6", state: "not_applicable", reason: "not_enabled" };
  const text = ctx.text ?? null;
  const conf = text?.conf ?? 0;
  const minConf = ctx.B?.override_min_conf ?? 0.6;
  if (conf >= minConf) {
    return {
      module: "M4",
      card: "C6",
      state: "applicable",
      reason: null,
      // 不变量：override 不修改 G.dim / intent_mode / exploration_level，输出里也不许出现推断式措辞。
      changes: { operator: "text_only" },
      rules: text
        ? {
            categories: text.categories ? Object.keys(text.categories).sort() : [],
            keywords: text.keywords ?? [],
            exclude: text.exclude ?? [],
            mode: text.mode ?? "exploratory",
          }
        : null,
    };
  }
  if (text?.partial && text?.mode === "directed") {
    return { module: "M4", card: "C6", state: "degraded", to: "C4", reason: "partial_text" };
  }
  return { module: "M4", card: "C6", state: "insufficient", reason: "no_text", output: "all_silent" };
}

const CARDS = [C1, C2, C3, C4, C5, C6];

/**
 * M4 唯一入口（M4 §2.2 决策顺序，不许各卡自行短路）。
 * @param {object} goal facts.goal
 * @param {object} B baseline
 * @param {object} [ctx] { feats, text, goalDim, rows, openedRows, openedSet, config }
 */
export function decideOptions(goal, B, ctx = {}) {
  const feats = ctx.feats ?? null;
  const text = ctx.text ?? null;
  const cfg = feats?.cfg ?? ctx.cfg ?? {};
  const rows = ctx.rows ?? [];
  const openedSet = new Set(ctx.openedSet ?? []);
  const goalDim = ctx.goalDim ?? null;
  const keywords = text?.keywords ?? [];

  const knownRate = feats?.quality?.known_rate ?? null;
  const override = goal?.override === true;
  const conf = text?.conf ?? 0;
  const overrideWins = override && conf >= (B?.override_min_conf ?? 0.6);

  // 1) 无目标 → 全部 insufficient(no_goal)
  // 2) 归类率不足 → 全部 insufficient(low_known_rate)
  // 3) override 成立 → C1–C5 全部 overridden
  let gate = { state: "ok", reason: null };
  if (!goal || !goal.present) gate = { state: "insufficient", reason: "no_goal" };
  else if (!(knownRate >= B.CAT_KNOWN_MIN)) gate = { state: "insufficient", reason: "low_known_rate" };

  const cards = {};
  if (gate.state !== "ok") {
    for (const id of ["C1", "C2", "C3", "C4", "C5", "C6"]) {
      cards[id] = { module: "M4", card: id, state: "insufficient", reason: gate.reason };
    }
    return {
      module: "M4",
      gate,
      motive: null,
      mode: goal?.exploration_level <= (B?.directed_max ?? 0.3) ? "directed" : "exploratory",
      directed: false,
      reduce_time: false,
      override: false,
      selected: [],
      changes: {},
      cards,
    };
  }

  // 动机只取一个（同一内容只能有一个主动机；副动机不进权重）。
  const mode = goal.intent_mode;
  const motive = mode === "relax" ? "relax" : mode === "learn_event" ? "learn_event" : mode === "skill" ? "skill" : null;

  const base = {
    ...ctx,
    goal,
    B,
    feats: { ...(feats ?? {}), cfg },
    text,
    goalDim,
    keywords,
    cfg,
    rows,
    openedSet,
    openedRows: ctx.openedRows ?? rows.filter((r) => openedSet.has(r.bvid) || r.played),
    motive,
    hitsGoalCat: rows.some((r) => hits(r, goalDim, keywords)),
  };

  if (overrideWins) {
    for (const id of ["C1", "C2", "C3", "C4", "C5"]) {
      cards[id] = { module: "M4", card: id, state: "overridden", reason: "override" };
    }
    cards.C6 = C6(base);
    return {
      module: "M4",
      gate,
      motive,
      mode: text?.mode ?? "exploratory",
      directed: text?.mode === "directed",
      reduce_time: goal.reduce_time === true,
      override: true,
      operator: "text_only",
      selected: ["C6"],
      changes: cards.C6.state === "applicable" ? { ...cards.C6.changes } : {},
      cards,
    };
  }

  for (const fn of CARDS) {
    const card = fn(base);
    cards[card.card] = card;
  }

  const selected = [];
  const changes = {};
  for (const id of ["C1", "C2", "C3"]) {
    if (cards[id].state === "applicable" || cards[id].state === "insufficient") {
      if (cards[id].changes) {
        selected.push(id);
        Object.assign(changes, cards[id].changes);
      }
    }
  }
  if (cards.C4.state === "applicable" || cards.C4.state === "insufficient") {
    selected.push("C4");
    Object.assign(changes, cards.C4.changes ?? {});
  }
  if (cards.C5.state === "applicable") {
    selected.push("C5");
    Object.assign(changes, cards.C5.changes ?? {});
  }
  if (cards.C6.state === "applicable") selected.push("C6");

  return {
    module: "M4",
    gate,
    motive,
    mode: cards.C4.state === "not_applicable" ? "exploratory" : "directed",
    directed: cards.C4.state !== "not_applicable",
    reduce_time: goal.reduce_time === true,
    override,
    selected,
    changes,
    cards,
  };
}
