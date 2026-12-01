// stream-analysis 核心入口：把事件与内容装配成"可以直接渲染的 profile"。
// 属 src/core/stream-analysis：纯函数（不读文件、不读时钟、不联网、不写 console）。
//
// 分层（counter/10、counter/11）：
//   指标 metrics → 情形 situation → 事件 events → 两套输出
//                                                   ├ 机制 B conclusion（处境的判定，不含数字）
//                                                   └ 机制 A display（证据，含数字）
//
// 本文件只做装配与口径声明，判断逻辑都在 events.js。

import {
  computeActivity,
  computeAttention,
  computePlatform,
  takeDecisionWindow,
  toDistribution,
  variationDistance,
  median,
  windowGrowth,
} from "./metrics.js";
import { describeSituation, isEmptySituation } from "./situation.js";
import { EVENTS, evaluateEvents, phrasesOf } from "./events.js";
import { buildConclusion } from "./conclusion.js";
import { buildDisplay } from "./display.js";
import { buildHistory } from "./history.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);

/**
 * 主模块的 10 个主题 → 本模块的 12 个类目。
 * 两组口径不同，必须映射后才能算"目标与供给的距离"。
 */
const GOAL_TOPIC_MAP = {
  tech: "科技",
  science: "知识",
  study: "知识",
  game: "游戏",
  anime: "动画",
  film_tv: "影视",
  music: "音乐",
  life: "生活",
  sports: "资讯",
  news: "资讯",
};

/** 把内容元数据挂到事件上（事件只有 bvid，指标需要 cat/up/时效/播放量）。 */
export function joinItems(impressions, items) {
  const byId = new Map();
  for (const it of items ?? []) byId.set(String(it.bvid ?? it.content_id), it);
  const rows = [];
  for (const e of impressions ?? []) {
    const it = byId.get(String(e.bvid));
    if (!it) continue;
    rows.push({
      ...e,
      cat_l1: it.cat_l1 ?? null,
      cat_source: it.cat_source ?? "unknown",
      up_mid: it.up_mid ?? null,
      up_name: it.up_name ?? null,
      pubdate_ts: it.pubdate_ts ?? null,
      view_count: it.view_count ?? null,
      is_ad: !!it.is_ad,
      title: it.title ?? null,
      duration_s: it.duration_s ?? null,
    });
  }
  return rows;
}

/** 平台侧优先使用首页推荐，只有相关推荐时单独用相关推荐。 */
function pickMainContext(counts, cfg) {
  const preferred = cfg?.context?.main;
  if ((preferred === "home" || preferred === "video_related") && counts[preferred] > 0) return preferred;
  if (counts.home > 0) return "home";
  if (counts.video_related > 0) return "video_related";
  return null;
}

/** 前半段 vs 后半段的注意力分布差异（TV 距离）；样本不足返回 null。 */
function attentionShiftOf(gazeImps) {
  if (gazeImps.length < 40) return null;
  const half = Math.floor(gazeImps.length / 2);
  const build = (list) => {
    const m = new Map();
    for (const e of list) {
      if (!e.cat_l1) continue;
      const w = isNum(e.visible_ms) && e.visible_ms > 0 ? e.visible_ms : 1;
      m.set(e.cat_l1, (m.get(e.cat_l1) ?? 0) + w);
    }
    return toDistribution(m);
  };
  const a = build(gazeImps.slice(0, half));
  const b = build(gazeImps.slice(half));
  if (a.size === 0 || b.size === 0) return null;
  return variationDistance(a, b);
}

/** 决策窗口内的掠过率（3 秒内划过的比例）。 */
function windowSkipRate(rows, cfg) {
  const shortMs = cfg?.structure?.short_stay_ms ?? 3000;
  const withDwell = rows.filter((e) => isNum(e.visible_ms));
  if (withDwell.length === 0) return null;
  return withDwell.filter((e) => e.visible_ms < shortMs).length / withDwell.length;
}

/**
 * 目标分布：把主模块的 10 主题映射到本模块 12 类目。
 * 兼容多种存储形态（数组 / 对象 / JSON 字符串），拿不到就返回 null。
 */
export function goalDistribution(goal, classes) {
  if (!goal) return null;
  const raw = goal.goal_topics ?? goal.topics ?? null;
  let list = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const acc = new Map();
  const add = (topic, weight) => {
    if (typeof topic !== "string") return;
    const cls = GOAL_TOPIC_MAP[topic.toLowerCase()];
    if (!cls) return;
    if (Array.isArray(classes) && classes.length > 0 && !classes.includes(cls)) return;
    acc.set(cls, (acc.get(cls) ?? 0) + Math.max(0, num(weight, 1)));
  };

  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item) continue;
      if (typeof item === "string") add(item, 1);
      else add(item.t ?? item.topic ?? item.name ?? item.label, item.w ?? item.weight ?? 1);
    }
  } else if (list && typeof list === "object") {
    for (const [k, v] of Object.entries(list)) add(k, v);
  }
  if (acc.size === 0) return null;
  return toDistribution(acc);
}

/**
 * 生成 profile。
 * @param {object} input
 *   items        内容元数据数组
 *   impressions  曝光事件（至少含 bvid/at/visible_ms/gazed/session_id）
 *   opens/plays/searches  行为事件
 *   run          { runId, startedAt, now }
 *   cfg          thresholds.json 内容（合并 window 与 events 后）
 *   walkthrough  界面结构走查结果（可空）
 *   history      buildHistory 的结果（可空）
 *   goal         主模块 goal 行（可空）
 */
export function buildStreamAnalysisProfile(input) {
  const cfg = input.cfg ?? {};
  const K = cfg.categoryCount ?? 12;
  const run = input.run ?? { runId: null, startedAt: null, now: null };

  const observed = joinItems(input.impressions ?? [], input.items ?? []);
  const impressions = observed.filter((e) => !e.page_context || e.page_context === "home" || e.page_context === "video_related");
  const opens = (input.opens ?? []).map((o) => {
    const it = (input.items ?? []).find((x) => String(x.bvid) === String(o.bvid));
    return { ...o, cat_l1: it?.cat_l1 ?? null, up_mid: it?.up_mid ?? null, up_name: it?.up_name ?? null };
  });
  const plays = input.plays ?? [];
  const searches = input.searches ?? [];

  // 平台侧口径：只统计"主上下文"（默认首页推荐）。
  // 视频页的相关推荐不混进来——它是"你选了这条之后平台追加的"，混算会让分布失真。
  const ctxCounts = { home: 0, search: 0, video_related: 0 };
  for (const e of observed) {
    const c = e.page_context || "home";
    if (Object.hasOwn(ctxCounts, c)) ctxCounts[c] += 1;
  }
  const mainContext = pickMainContext(ctxCounts, cfg);
  const mainImps = impressions.filter((e) => (e.page_context || "home") === mainContext);

  const activity = computeActivity({ impressions, opens, plays, searches, run, cfg });
  // 注意力分两份：全部推荐上下文、与平台侧使用同一上下文的样本。
  const attention = computeAttention({ impressions }, K);
  const attentionMain = computeAttention({ impressions: mainImps }, K);
  const platform = computePlatform({ impressions: mainImps, run, cfg }, K);
  platform.ctx_counts = ctxCounts;
  platform.main_context = mainContext;
  platform.other_contexts = Object.entries(ctxCounts)
    .filter(([k, v]) => k !== mainContext && v > 0)
    .map(([k, v]) => ({ context: k, count: v }));

  const win = takeDecisionWindow(impressions, cfg);
  const window = {
    ...win,
    skipRate: windowSkipRate(win.rows, cfg),
    rows: win.rows,
    growth: windowGrowth(win.rows),
  };

  const gazeImps = impressions.filter((e) => e.gazed);
  const attentionShift = attentionShiftOf(gazeImps);

  // 目标：映射到 12 类目后与平台分布比距离（总变差距离）
  const goalDist = goalDistribution(input.goal, cfg.classes);
  const goal = goalDist
    ? {
        present: true,
        dist: goalDist,
        drift: variationDistance(goalDist, platform.dist),
        mode: input.goal?.intent_mode ?? null,
      }
    : { present: false, dist: null, drift: null, mode: null };

  const history = input.history ?? buildHistory([], run.now ?? 0);

  const situation = describeSituation({ activity, attention, platform, cfg });
  const ctx = {
    activity,
    attention,
    attentionMain,
    platform,
    situation,
    window,
    attentionShift,
    walkthrough: input.walkthrough ?? null,
    history,
    goal,
    cfg,
    run,
  };

  // ---------- 事件层与两套输出 ----------
  const evaluated = evaluateEvents(ctx, cfg);
  // 带上运行标识：同一 run 内结果确定，换一次运行换一种说法（变体池见 variety.js）
  const conclusion = buildConclusion(evaluated, ctx, cfg, EVENTS, { seed: String(run?.runId ?? "") });
  const display = buildDisplay(evaluated, ctx, cfg);

  const events = evaluated.fired.map((f) => {
    const { mech, state } = phrasesOf(f.def, ctx, cfg);
    return {
      id: f.def.id,
      name: f.def.name,
      family: f.def.family,
      tier: f.def.tier,
      state: f.state,
      strength: f.strength,
      mech,
      state_text: state,
    };
  });

  const notes = buildNotes(ctx);
  const empty = isEmptySituation(situation);
  const blockers = buildBlockers(ctx, evaluated, activity);

  return {
    ok: true,
    generator: "stream-analysis/v5",
    run: {
      id: run.runId ?? null,
      started_at: run.startedAt ?? null,
      now: run.now ?? null,
      span_min: activity.runSpanMin,
    },
    samples: {
      impressions: activity.impCount,
      gazed: activity.gazeCount,
      opens: activity.openCount,
      plays: activity.playCount,
      searches: activity.searchCount,
      search_impressions: ctxCounts.search,
      unique_contents: platform.uniqueCount,
      known_rate: platform.knownRate,
      sessions: activity.sessionCount,
      empty,
    },
    situation,

    // 机制 B：处境的判定（不含数字）
    conclusion,

    // 机制 A：证据（含数字）
    display,

    // 判定明细（依据区展开用）
    events,
    notes,
    blockers,

    diagnostics: {
      window: {
        items: window.rows.length,
        span_min: window.spanMin,
        skip_rate: window.skipRate,
        growth: window.growth,
        truncated_by: window.truncatedBy,
      },
      attention_shift: attentionShift,
      goal: { present: goal.present, drift: goal.drift },
      history: {
        days_active: history.daysActive,
        prev_durations: history.prevDurations.length,
        recur_streak: history.recurStreak,
      },
      events: { fired: evaluated.fired.length, off: evaluated.off.length, conflicts: evaluated.conflicts },
      platform: {
        main_context: platform.main_context,
        ctx_counts: platform.ctx_counts,
        entropy: platform.entropy,
        repeat_rate: platform.repeatRate,
        author_hhi: platform.authorHhi,
        author_run: platform.authorRunMax,
        head_share: platform.headShare,
        gap_k: platform.gapK,
        ad_count: platform.adCount,
      },
      attention: {
        entropy: attention.entropy,
        top: attention.top,
        known_rate: attention.knownRate,
        median_gaze_ms: median(gazeImps.map((e) => e.visible_ms)),
      },
      missing_evidence: display.missing,
      thresholds_used: {
        short_stay_ms: cfg?.structure?.short_stay_ms ?? 3000,
        short_ratio_high: cfg?.structure?.short_ratio_high ?? 0.6,
        known_rate_floor: cfg?.gates?.known_rate_floor ?? 0.6,
        continuous_min_minutes: cfg?.structure?.continuous_min_minutes ?? 30,
        window_items: cfg?.window?.items ?? 30,
        hint_ratio: cfg?.events?.hint_ratio ?? 0.6,
      },
      calibration_tier: "T0",
    },
  };
}

const CTX_LABEL = { home: "首页推荐", search: "搜索结果", video_related: "视频页相关推荐" };
function ctxLabel(key) {
  return CTX_LABEL[key] ?? "首页推荐";
}

/** 缺什么：给界面一个结构化的"为什么现在只能说这些"。 */
function buildBlockers(ctx, evaluated, activity) {
  const blockers = [];
  if (num(activity.impCount, 0) < 20) {
    blockers.push({ code: "need_samples", text: "曝光样本还不够，再刷一些会更准", need: 20 - num(activity.impCount, 0) });
  }
  if (!evaluated.fired.some((f) => f.def.family === "G4")) {
    blockers.push({ code: "needs_goal", text: "没有设过想看什么，所以判断不了方向对不对", need: null });
  }
  if (!evaluated.fired.some((f) => f.def.family === "G6")) {
    blockers.push({ code: "needs_walkthrough", text: "还没做界面走查，所以判断不了退出与切换的成本", need: null });
  }
  if (num(ctx.platform?.knownRate, 0) < 0.6) {
    blockers.push({ code: "low_known_rate", text: "类别识别不足，分布只在能归类的那部分上估", need: null });
  }
  return blockers;
}

/** 常显的说明性文字：这些不是结论，但必须一直在。 */
function buildNotes(ctx) {
  const notes = [
    {
      key: "scope_note",
      text: "只统计你屏幕上实际出现过的内容，不是平台下发的全部。",
    },
    {
      key: "calibration_note",
      text: "判定用的是本次运行的数据；参数还没用真实数据校准，所以措辞留了余地。",
    },
    {
      key: "boundary_note",
      text: "这一页只说你的处境与依据，不判断内容本身对不对。",
    },
  ];
  const main = ctx.platform.main_context;
  const searchCount = ctx.platform.ctx_counts.search;
  if (main) {
    notes.push({ key: "context_note", text: "平台侧分布只统计" + ctxLabel(main) + "。" });
  }
  if (searchCount > 0) {
    notes.push({ key: "search_count", text: `另记录了 ${searchCount} 次搜索结果曝光，搜索结果单独计数。` });
  }
  // 「你」那栏含首页与相关推荐，「它」那栏只算首页 —— 差多少要说清楚，否则两列看着对不上
  const relCount = ctx.platform.other_contexts?.find?.((c) => c.context === "video_related")?.count ?? 0;
  if (relCount > 0) {
    notes.push({
      key: "other_context_note",
      text: `其中 ${relCount} 条来自视频页相关推荐，不计入平台侧分布；两栏的百分比都只看首页推荐。`,
    });
  }
  if (isNum(ctx.platform?.inferredRate) && ctx.platform.inferredRate > 0.4) {
    notes.push({
      key: "inferred_note",
      text: "有相当一部分类别是从标题猜出来的，可能有偏差。",
    });
  }
  if (main && (ctx.situation.K === "K0" || (isNum(ctx.platform?.knownRate) && ctx.platform.knownRate < (ctx.cfg?.gates?.known_rate_high ?? 0.8)))) {
    notes.push({
      key: "known_note",
      text: "类别来自分区号 + 标题推断，冷门类更容易缺；分布只在能归类的那部分上估。",
    });
  }
  return notes;
}
