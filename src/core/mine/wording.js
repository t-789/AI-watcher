// mine 句子层：32 条模板 + 闸门 + 互斥 + 排序 + 截断（counter/06 §3、counter/07 §4.5、counter/08 §4）。
// 属 src/core/mine：纯函数。
//
// 六条硬规则（counter/07 §3.2）：
//   1. 一句话只说一件事
//   2. 闸门不过就不出句（不是输出"暂无数据"）
//   3. 例外：整体空态必须有一句
//   4. 每句的 vars 必须能反算出句中每个数字
//   5. 同一 key 只出现一次；同输入同文本（逐字节确定）
//   6. 类别未知率过高时，所有依赖类目的句子闭嘴（只留 known_gap）

import { pct, secs, mins, count, entropy as fmtEntropy, clip } from "./format.js";

export const BLOCKS = [
  { id: "A", title: "这次我看了什么", limit: 6 },
  { id: "B", title: "这次的注意力", limit: 5 },
  { id: "C", title: "平台在给你什么", limit: 6 },
];

// C 块标题随主上下文变化：只有首页推荐才叫"平台在给你什么"。
// 只刷了搜索结果却说"平台在给你什么/推荐"，是把分母说错了（组员审查 P1-3）。
const BLOCK_C_TITLE = {
  home: "平台在给你什么",
  video_related: "相关推荐里有什么",
  search: "搜索结果里有什么",
};

/** 主上下文对应的"内容"叫法，用于句子里的名词。 */
function contentNoun(ctx) {
  const m = ctx?.platform?.main_context;
  if (m === "search") return "搜索结果";
  if (m === "video_related") return "相关推荐";
  return "推荐";
}

const BLOCK_RANK = new Map(BLOCKS.map((b, i) => [b.id, i]));

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const has = (...vals) => vals.every((v) => v != null && v !== "");

/** 句子定义：group 用于互斥（同组只出第一条通过的）。 */
const SENTENCES = [
  // ============ A 这次我看了什么 ============
  {
    key: "imp_count", block: "A", prio: 0, level: 0,
    gate: (c) => c.activity.impCount >= 1,
    build: (c) => ({ text: `这次一共出现 ${count(c.activity.impCount)} 条${contentNoun(c)}。`, vars: { n: c.activity.impCount } }),
  },
  {
    key: "gaze_ratio", block: "A", prio: 1, level: 0,
    gate: (c) => c.activity.impCount >= (c.cfg.gates.impression_min ?? 20) && c.activity.gazeCount >= 1,
    build: (c) => ({
      text: `其中你真正看了 ${pct(c.activity.gazeRatio)}%。`,
      vars: { gaze: c.activity.gazeCount, imp: c.activity.impCount, ratio: c.activity.gazeRatio },
    }),
  },
  {
    key: "low_engage_continue", block: "A", prio: 2, level: 0,
    gate: (c) => c.window.rows.length >= 20 && isNum(c.window.skipRate) && c.window.skipRate > (c.cfg.structure.short_ratio_high ?? 0.6),
    build: (c) => ({
      text: `最近 ${count(c.window.rows.length)} 条里 ${pct(c.window.skipRate)}% 是 ${secs((c.cfg.structure.short_stay_ms ?? 3000) / 1000)} 秒内划过的，但还在继续。`,
      reading: "可能有点身不由己。",
      vars: { n: c.window.rows.length, ratio: c.window.skipRate, shortStayMs: c.cfg.structure.short_stay_ms ?? 3000 },
    }),
  },
  {
    key: "continuous_minutes", block: "A", prio: 3, level: 0,
    gate: (c) => isNum(c.activity.continuousMin) && c.activity.continuousMin >= (c.cfg.structure.continuous_min_minutes ?? 30),
    build: (c) => ({
      text: `这次连续刷了 ${mins(c.activity.continuousMin)} 分钟，中间没有超过 ${mins(c.cfg.structure.pause_gap_minutes ?? 3)} 分钟的停顿。`,
      reading: "可能有点停不下来。",
      vars: { minutes: c.activity.continuousMin, pauseMin: c.cfg.structure.pause_gap_minutes ?? 3 },
    }),
  },
  {
    key: "open_ratio", block: "A", prio: 4, level: 0,
    gate: (c) => c.activity.impCount >= (c.cfg.gates.impression_min ?? 20) && c.activity.openCount >= 1,
    build: (c) => ({
      text: `点开了 ${count(c.activity.openCount)} 条，占 ${pct(c.activity.openRatio)}%。`,
      vars: { open: c.activity.openCount, imp: c.activity.impCount, ratio: c.activity.openRatio },
    }),
  },
  {
    key: "card_dwell_longest", block: "A", prio: 5, level: 0,
    gate: (c) => c.activity.gazeCount >= (c.cfg.gates.dwell_min ?? 10) && has(c.activity.cardDwellLongest?.title),
    build: (c) => ({
      text: `卡片上停得最久的一条是「${clip(c.activity.cardDwellLongest.title)}」，${secs(c.activity.cardDwellLongest.ms / 1000)} 秒。`,
      vars: { seconds: c.activity.cardDwellLongest.ms / 1000, bvid: c.activity.cardDwellLongest.bvid },
    }),
  },
  {
    key: "play_median", block: "A", prio: 6, level: 0,
    gate: (c) => c.activity.playCount >= (c.cfg.gates.play_min ?? 5) && isNum(c.activity.playMedianS),
    build: (c) => ({
      text: `点开的视频里，中位数看了 ${secs(c.activity.playMedianS)} 秒。`,
      vars: { seconds: c.activity.playMedianS, play: c.activity.playCount },
    }),
  },
  {
    key: "complete_ratio", block: "A", prio: 7, level: 0,
    gate: (c) => c.activity.playCount >= (c.cfg.gates.play_min ?? 5) && isNum(c.activity.completeRatio),
    build: (c) => ({
      text: `有 ${pct(c.activity.completeRatio)}% 看完了。`,
      vars: { ratio: c.activity.completeRatio, play: c.activity.playCount },
    }),
  },
  {
    key: "session_count", block: "A", prio: 8, level: 0,
    gate: (c) => c.activity.sessionCount >= (c.cfg.gates.session_min ?? 2),
    build: (c) => ({
      text: `这次分成 ${count(c.activity.sessionCount)} 段浏览，最长 ${mins(c.activity.longestSessionMin)} 分钟。`,
      vars: { sessions: c.activity.sessionCount, longest: c.activity.longestSessionMin },
    }),
  },
  {
    key: "pace_median", block: "A", prio: 9, level: 0,
    gate: (c) => c.activity.impCount >= (c.cfg.gates.pace_min ?? 50) && isNum(c.activity.paceMedianSec) && c.activity.paceMedianSec >= 1,
    build: (c) => ({
      text: `这次平均每 ${secs(c.activity.paceMedianSec)} 秒换一条。`,
      reading: c.activity.paceMedianSec <= 8 ? "节奏偏快。" : null,
      vars: { seconds: c.activity.paceMedianSec },
    }),
  },
  {
    key: "rhythm_shift", block: "A", prio: 10, level: 1,
    gate: (c) => c.situation.shift === "faster" || c.situation.shift === "slower",
    build: (c) => ({
      text: `后半段比前半段${c.situation.shift === "faster" ? "快了" : "慢了"}。`,
      vars: { dir: c.situation.shift },
    }),
  },

  // ============ B 这次的注意力 ============
  {
    key: "attention_top", block: "B", prio: 1, level: 0, needsCategory: true,
    gate: (c) => c.attention.knownGaze >= (c.cfg.gates.known_min ?? 20) && c.attention.top && c.attention.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => ({
      text: `这次注意力主要给了「${c.attention.top[0]}」（${pct(c.attention.top[1])}%）。`,
      vars: { cat: c.attention.top[0], share: c.attention.top[1] },
    }),
  },
  {
    key: "attention_level", block: "B", prio: 2, level: 0, needsCategory: true,
    gate: (c) => c.attention.knownGaze >= (c.cfg.gates.known_min ?? 20) && c.attention.top && c.attention.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => {
      const share = c.attention.top[1];
      const strong = share >= (c.cfg.structure.attention_strong ?? 0.25);
      const weak = share < (c.cfg.structure.attention_weak ?? 0.1);
      const level = strong ? "最强" : weak ? "最弱" : "居中";
      return { text: `「${c.attention.top[0]}」是这次${level}的落点。`, vars: { cat: c.attention.top[0], share, level } };
    },
  },
  {
    key: "attention_second", block: "B", prio: 3, level: 0, needsCategory: true,
    gate: (c) => c.attention.knownGaze >= (c.cfg.gates.known_min ?? 20) && c.attention.second && c.attention.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => ({
      text: `其次是「${c.attention.second[0]}」（${pct(c.attention.second[1])}%）。`,
      vars: { cat: c.attention.second[0], share: c.attention.second[1] },
    }),
  },
  {
    key: "dist_diff", block: "B", prio: 4, level: 1, needsCategory: true,
    gate: (c) =>
      buildDistDiff(c) != null
      && (c.attentionMain ?? c.attention).knownGaze >= (c.cfg.gates.dist_diff_gaze_min ?? 10)
      && (c.attentionMain ?? c.attention).knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6)
      && c.platform.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => {
      const d = buildDistDiff(c);
      return {
        text: `平台推「${d.cat}」${pct(d.p)}%，你实际看的是 ${pct(d.u)}%。`,
        vars: { cat: d.cat, platform: d.p, user: d.u, diff: d.diff },
      };
    },
  },
  {
    key: "shift_session", block: "B", prio: 5, level: 1, needsCategory: true,
    gate: (c) => isNum(c.attentionShift) && c.attentionShift >= (c.cfg.structure.shift_session ?? 0.15) && c.attention.knownGaze >= 40,
    build: (c) => ({
      text: `这次后半段的类别分布和前半段差 ${pct(c.attentionShift)} 个百分点（差异度 ${c.attentionShift.toFixed(2)}）。`,
      vars: { diff: c.attentionShift },
    }),
  },

  // ============ C 平台在给你什么 ============
  {
    key: "repeat_heavy", block: "C", prio: 0, level: 0, group: "repeat",
    gate: (c) => c.situation.rep === "heavy",
    build: (c) => ({
      text: `${count(c.platform.impCount)} 条里有 ${count(c.platform.impCount - c.platform.uniqueCount)} 条是重复出现的，重复率 ${pct(c.platform.repeatRate)}%。`,
      vars: { total: c.platform.impCount, unique: c.platform.uniqueCount, rate: c.platform.repeatRate },
    }),
  },
  {
    key: "repeat_rate", block: "C", prio: 1, level: 0, group: "repeat",
    gate: (c) => c.situation.rep === "light",
    build: (c) => ({
      text: `重复率 ${pct(c.platform.repeatRate)}%（${count(c.platform.impCount)} 条里有 ${count(c.platform.impCount - c.platform.uniqueCount)} 条是重样的）。`,
      vars: { total: c.platform.impCount, unique: c.platform.uniqueCount, rate: c.platform.repeatRate },
    }),
  },
  {
    key: "repeat_none", block: "C", prio: 2, level: 0, group: "repeat",
    gate: (c) => c.situation.rep === "none",
    build: (c) => ({
      text: `${count(c.platform.impCount)} 条里没有重复出现的内容。`,
      vars: { total: c.platform.impCount, unique: c.platform.uniqueCount },
    }),
  },
  {
    key: "author_run", block: "C", prio: 3, level: 1, group: "author",
    gate: (c) => c.situation.auth === "run" && has(c.platform.authorRunName),
    build: (c) => ({
      text: `有连续 ${count(c.platform.authorRunMax)} 条是同一个 UP 主「${clip(c.platform.authorRunName, 14)}」。`,
      vars: { run: c.platform.authorRunMax, name: c.platform.authorRunName },
    }),
  },
  {
    key: "author_one", block: "C", prio: 4, level: 1, group: "author",
    gate: (c) => c.situation.auth === "concentrated" && isNum(c.platform.topAuthorShare),
    build: (c) => ({
      text: `${pct(c.platform.topAuthorShare)}% 的推荐来自同一个 UP 主。`,
      vars: { share: c.platform.topAuthorShare },
    }),
  },
  {
    key: "author_many", block: "C", prio: 5, level: 0, group: "author",
    gate: (c) => c.situation.auth === "spread" && c.platform.impCount >= (c.cfg.gates.structural_min ?? 30),
    build: (c) => ({
      text: `内容来自 ${count(c.platform.authorCount)} 个不同的 UP 主。`,
      vars: { authors: c.platform.authorCount },
    }),
  },
  {
    // 视频页相关推荐：只报告"有多少条"，不进主分布（counter/09 §2）
    key: "related_count", block: "C", prio: 6, level: 0,
    gate: (c) => (c.platform.other_contexts ?? []).some((x) => x.context === "video_related" && x.count >= 5),
    build: (c) => {
      const hit = (c.platform.other_contexts ?? []).find((x) => x.context === "video_related");
      return {
        text: `另外在视频页的相关推荐里看到 ${count(hit.count)} 条，单独计数、不计入上面的分布。`,
        vars: { n: hit.count },
      };
    },
  },
  {
    key: "attention_drag", block: "C", prio: 6.5, level: 0,
    gate: (c) => c.window.rows.length >= 20 && isNum(c.window.skipRate) && c.window.skipRate > (c.cfg.structure.short_ratio_high ?? 0.6),
    build: (c) => ({
      text: `最近 ${count(c.window.rows.length)} 条里 ${pct(c.window.skipRate)}% 是 ${secs((c.cfg.structure.short_stay_ms ?? 3000) / 1000)} 秒内划过的。`,
      reading: "内容一直在出现，但你大多没在看。",
      vars: { n: c.window.rows.length, ratio: c.window.skipRate, shortStayMs: c.cfg.structure.short_stay_ms ?? 3000 },
    }),
  },
  {
    key: "fresh_24h", block: "C", prio: 7, level: 0, group: "fresh",
    gate: (c) => c.situation.fresh === "new",
    build: (c) => ({
      text: `${pct(c.platform.fresh24Share)}% 是 ${count(c.cfg.structure.fresh_24h_hours ?? 24)} 小时内发布的。`,
      vars: { share: c.platform.fresh24Share, hours: c.cfg.structure.fresh_24h_hours ?? 24 },
    }),
  },
  {
    key: "fresh_old", block: "C", prio: 8, level: 0, group: "fresh",
    gate: (c) => c.situation.fresh === "old",
    build: (c) => ({
      text: `${pct(c.platform.freshOldShare)}% 发布超过 ${count((c.cfg.structure.fresh_old_days ?? 7))} 天。`,
      vars: { share: c.platform.freshOldShare, days: c.cfg.structure.fresh_old_days ?? 7 },
    }),
  },
  {
    key: "headiness", block: "C", prio: 9, level: 1,
    gate: (c) => c.situation.head === "high",
    build: (c) => ({
      text: `${pct(c.platform.headShare)}% 来自播放量前 ${pct(c.cfg.structure.head_top_pct ?? 0.1)}% 的视频。`,
      vars: { share: c.platform.headShare, topPct: c.cfg.structure.head_top_pct ?? 0.1 },
    }),
  },
  {
    key: "gap_k", block: "C", prio: 10, level: 2, needsCategory: true,
    gate: (c) => c.platform.impCount >= (c.cfg.gates.structural_min ?? 30) && isNum(c.platform.gapK) && c.platform.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => ({
      text: `同类内容大约每 ${count(Math.round(c.platform.gapK) + 1)} 条出现一次。`,
      vars: { gap: c.platform.gapK, every: Math.round(c.platform.gapK) + 1 },
    }),
  },
  {
    key: "persona", block: "C", prio: 11, level: 2, needsCategory: true,
    gate: (c) => c.platform.impCount >= (c.cfg.persona.impression_min ?? 100) && c.platform.knownRate >= (c.cfg.persona.known_rate_min ?? 0.5) && c.platform.persona && c.platform.persona.share >= (c.cfg.persona.share_min ?? 0.3),
    build: (c) => ({
      text: `平台可能把你归到「${c.platform.persona.cat}」人群（占 ${pct(c.platform.persona.share)}%）。`,
      vars: { cat: c.platform.persona.cat, share: c.platform.persona.share },
    }),
  },
  {
    key: "gap_ad", block: "C", prio: 12, level: 1,
    gate: (c) => c.platform.adCount >= 1,
    build: (c) => ({
      text: c.platform.adCount === 1
        ? `这次出现 ${count(c.platform.adCount)} 条广告。`
        : `大约每 ${count(Math.round(c.platform.adGap ?? 0) + 1)} 条里有一条广告（共 ${count(c.platform.adCount)} 条）。`,
      vars: { ads: c.platform.adCount, gap: c.platform.adGap, every: Math.round(c.platform.adGap ?? 0) + 1 },
    }),
  },
  {
    key: "novelty", block: "C", prio: 13, level: 2, needsCategory: true,
    gate: (c) => isNum(c.platform.noveltyCount) && c.platform.noveltyCount > 0 && c.platform.knownRate >= (c.cfg.gates.known_rate_floor ?? 0.6),
    build: (c) => ({
      text: `后半段新出现了 ${count(c.platform.noveltyCount)} 个前半段没有的类目。`,
      vars: { n: c.platform.noveltyCount },
    }),
  },
  {
    key: "night_span", block: "C", prio: 14, level: 1,
    gate: (c) => c.activity.impCount >= (c.cfg.gates.night_min_impressions ?? 30) && isNum(c.activity.nightRatio) && c.activity.nightRatio >= (c.cfg.structure.night_ratio_min ?? 0.1),
    build: (c) => ({
      text: `这次有 ${pct(c.activity.nightRatio)}% 的内容是在 0–6 点之间看到的。`,
      reading: "可能有点晚。",
      vars: { ratio: c.activity.nightRatio, fromHour: 0, toHour: 6 },
    }),
  },
  {
    key: "structure_steps", block: "C", prio: 15, level: 2, fromWalkthrough: true,
    gate: (c) => isNum(c.walkthrough?.closeSteps),
    build: (c) => ({
      text: `要关掉个性化推荐需要 ${count(c.walkthrough.closeSteps)} 步。`,
      reading: "选项不算显眼。",
      vars: { steps: c.walkthrough.closeSteps },
    }),
  },
  {
    key: "options_count", block: "C", prio: 16, level: 2, fromWalkthrough: true,
    gate: (c) => isNum(c.walkthrough?.entryCount) && c.walkthrough.entryCount < 3,
    build: (c) => ({
      text: `可用的内容入口有 ${count(c.walkthrough.entryCount)} 个。`,
      reading: "路比默认少一些。",
      vars: { entries: c.walkthrough.entryCount },
    }),
  },
];

/** 空态那一句：唯一允许"没有数据也说话"的地方。 */
export const EMPTY_SENTENCE = Object.freeze({
  key: "empty_state",
  block: "A",
  level: 0,
  text: "还没攒够样本，先刷几分钟再说。",
  vars: {},
});

/** 找出行差异最大的那一个类目（平台 vs 你的注意力）。 */
function buildDistDiff(ctx) {
  const p = ctx.platform?.dist;
  // 对比必须同口径：平台侧是主上下文（默认首页），所以注意力也用主上下文那份
  const u = (ctx.attentionMain ?? ctx.attention)?.dist;
  if (!p || !u || p.size === 0 || u.size === 0) return null;
  const keys = new Set([...p.keys(), ...u.keys()]);
  let best = null;
  for (const cat of keys) {
    const pv = p.get(cat) ?? 0;
    const uv = u.get(cat) ?? 0;
    const diff = Math.abs(pv - uv);
    if (!best || diff > best.diff || (diff === best.diff && cat < best.cat)) {
      best = { cat, p: pv, u: uv, diff };
    }
  }
  return best && best.diff > 0 ? best : null;
}

/**
 * 生成句子。
 * @param {object} ctx {activity, attention, platform, situation, window, attentionShift, walkthrough, cfg, run}
 * @returns {{blocks: Array, all: Array, dropped: Array}}
 */
export function buildSentences(ctx) {
  const situation = ctx.situation ?? {};
  const blind = situation.K === "K0";

  if (situation.S === "S0") {
    return { blocks: [], all: [{ ...EMPTY_SENTENCE }], dropped: [] };
  }

  const emitted = [];
  const dropped = [];
  const seenGroups = new Set();
  const seenKeys = new Set();

  for (const def of SENTENCES) {
    if (seenKeys.has(def.key)) continue;
    // 类别瞎的时候，依赖类目的句子一律不出（counter/07 §4.3）
    if (blind && def.needsCategory) {
      dropped.push({ key: def.key, reason: "known_rate_low" });
      continue;
    }
    if (def.group && seenGroups.has(def.group)) {
      dropped.push({ key: def.key, reason: "mutex" });
      continue;
    }
    let pass = false;
    try {
      pass = !!def.gate(ctx);
    } catch {
      pass = false;
    }
    if (!pass) {
      dropped.push({ key: def.key, reason: "gate" });
      continue;
    }
    let built;
    try {
      built = def.build(ctx);
    } catch {
      dropped.push({ key: def.key, reason: "build_error" });
      continue;
    }
    if (!built || !built.text) {
      dropped.push({ key: def.key, reason: "empty_text" });
      continue;
    }
    if (def.group) seenGroups.add(def.group);
    seenKeys.add(def.key);
    emitted.push({
      key: def.key,
      block: def.block,
      level: def.level,
      prio: def.prio,
      text: built.text,
      reading: built.reading ?? null,
      vars: built.vars ?? {},
    });
  }

  // 排序：块 → prio；同 key 天然唯一，无需再兜底排序，但保留确定性
  emitted.sort((a, b) => (BLOCK_RANK.get(a.block) - BLOCK_RANK.get(b.block)) || (a.prio - b.prio) || a.key.localeCompare(b.key));

  // 分块 + 截断
  const blocks = BLOCKS.map((b) => {
    const list = emitted.filter((s) => s.block === b.id);
    const kept = list.slice(0, b.limit);
    for (const s of list.slice(b.limit)) dropped.push({ key: s.key, reason: "truncated" });
    const title = b.id === "C" ? (BLOCK_C_TITLE[ctx?.platform?.main_context] ?? BLOCK_C_TITLE.home) : b.title;
    return { id: b.id, title, sentences: kept };
  }).filter((b) => b.sentences.length > 0);

  return { blocks, all: emitted, dropped };
}

/** 供测试与调试：列出全部模板 key。 */
export function sentenceKeys() {
  return SENTENCES.map((s) => s.key);
}
