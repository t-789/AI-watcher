// mine 核心入口：把事件与内容组装成"可以直接渲染的 profile"。
// 属 src/core/stream-analysis：纯函数（不读文件、不读时钟、不联网、不写 console）。
//
// 分层（counter/07 §2）：
//   指标 metrics → 情形 situation → 句子 wording → 故事 story
// 本文件只做组装与口径声明，不含任何判断逻辑。

import { computeActivity, computeAttention, computePlatform, takeDecisionWindow, toDistribution, variationDistance, median } from "./metrics.js";
import { describeSituation, isEmptySituation } from "./situation.js";
import { buildSentences } from "./wording.js";
import { pickStory } from "./story.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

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
 * 生成 profile。
 * @param {object} input
 *   items        内容元数据数组
 *   impressions  曝光事件（至少含 bvid/at/visible_ms/gazed/session_id）
 *   opens/plays/searches  行为事件
 *   run          { runId, startedAt, now }
 *   cfg          thresholds.json 内容（合并 window 后）
 *   walkthrough  界面结构五项走查结果（可空）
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
  const window = { ...win, skipRate: windowSkipRate(win.rows, cfg), rows: win.rows };

  const gazeImps = impressions.filter((e) => e.gazed);
  const attentionShift = attentionShiftOf(gazeImps);

  const situation = describeSituation({ activity, attention, platform, cfg });
  const ctx = { activity, attention, attentionMain, platform, situation, window, attentionShift, walkthrough: input.walkthrough ?? null, cfg, run };

  const { blocks, all, dropped } = buildSentences(ctx);
  const story = pickStory(ctx);

  const notes = buildNotes(ctx);
  const empty = isEmptySituation(situation);

  return {
    ok: true,
    generator: "mine/v1",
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
    blocks,
    sentences: all,
    summary: { story: story.id, text: story.text, vars: story.vars, source: "template" },
    notes,
    diagnostics: {
      dropped,
      window: { items: window.rows.length, span_min: window.spanMin, skip_rate: window.skipRate, truncated_by: window.truncatedBy },
      attention_shift: attentionShift,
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
      thresholds_used: {
        short_stay_ms: cfg?.structure?.short_stay_ms ?? 3000,
        short_ratio_high: cfg?.structure?.short_ratio_high ?? 0.6,
        known_rate_floor: cfg?.gates?.known_rate_floor ?? 0.6,
        continuous_min_minutes: cfg?.structure?.continuous_min_minutes ?? 30,
        window_items: cfg?.window?.items ?? 30,
      },
      calibration_tier: "T0",
    },
  };
}

const CTX_LABEL = { home: "首页推荐", search: "搜索结果", video_related: "视频页相关推荐" };
function ctxLabel(key) {
  return CTX_LABEL[key] ?? "首页推荐";
}

/** 常显的说明性文字：这些不是"句子"，但必须一直在。 */
function buildNotes(ctx) {
  const notes = [
    {
      key: "scope_note",
      text: "只统计你屏幕上实际出现过的内容，不是平台下发的全部。",
    },
    {
      key: "calibration_note",
      text: "结论依据的是本次运行的数据；参数还没用真实数据校准，所以只做描述、不做判断。",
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
