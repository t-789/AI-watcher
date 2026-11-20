// mine 摘要层：10 个预设故事，按固定顺序选一个（counter/07 §5 + counter/08 §4）。
// 属 src/core/stream-analysis：纯函数。
//
// 为什么是"选故事"而不是"拼句子"：
//   1. 摘要必须稳定（同数据同故事），LLM 只能改写，不能换故事；
//   2. 故事集合有限，所以每条都能单独测；
//   3. 用户读到的是一段完整的话，不是句子的机械拼接。

import { pct, mins, count, secs } from "./format.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * 故事定义（顺序即优先级）。
 * gate 只看情形标签与少量数值，保证可测。
 */
export const STORIES = [
  {
    id: "empty",
    gate: (c) => c.situation.S === "S0",
    build: (c) => ({
      text: c.platform?.ctx_counts?.search > 0 ? "本次已有搜索结果记录，推荐样本暂不足。" : "本次推荐样本暂不足。",
      vars: {},
    }),
  },
  {
    id: "blind",
    gate: (c) => c.situation.K === "K0" && isNum(c.platform?.knownRate),
    build: (c) => ({
      text: `这次有 ${pct(1 - c.platform.knownRate)}% 的内容没法归类，下面的分布只算能归类的部分。`,
      vars: { unknown: 1 - c.platform.knownRate },
    }),
  },
  {
    id: "narrow_repeat",
    gate: (c) => (c.situation.cat === "dominant" || c.situation.cat === "single") && c.situation.rep === "heavy" && c.platform?.ranked?.length,
    build: (c) => ({
      text: `平台主要在「${c.platform.ranked[0][0]}」这一个方向上推（${pct(c.platform.ranked[0][1])}%），而且 ${pct(c.platform.repeatRate)}% 是重复出现的。`,
      vars: { cat: c.platform.ranked[0][0], share: c.platform.ranked[0][1], repeat: c.platform.repeatRate },
    }),
  },
  {
    id: "narrow_fresh",
    gate: (c) => (c.situation.cat === "dominant" || c.situation.cat === "single") && c.situation.fresh === "new" && c.platform?.ranked?.length,
    build: (c) => ({
      text: `范围集中在「${c.platform.ranked[0][0]}」（${pct(c.platform.ranked[0][1])}%），但内容大多是新的。`,
      vars: { cat: c.platform.ranked[0][0], share: c.platform.ranked[0][1] },
    }),
  },
  {
    id: "hot",
    gate: (c) => c.situation.fresh === "new" && c.situation.S === "S3" && isNum(c.platform?.fresh24Share),
    build: (c) => ({
      text: `这次推给你的 ${pct(c.platform.fresh24Share)}% 是 24 小时内发布的。`,
      vars: { share: c.platform.fresh24Share },
    }),
  },
  {
    id: "head_only",
    gate: (c) => c.situation.head === "high" && isNum(c.platform?.headShare),
    build: (c) => ({
      text: `${pct(c.platform.headShare)}% 来自播放量前 ${pct(c.cfg?.structure?.head_top_pct ?? 0.1)}% 的视频。`,
      vars: { share: c.platform.headShare, topPct: c.cfg?.structure?.head_top_pct ?? 0.1 },
    }),
  },
  {
    id: "stuck",
    gate: (c) => isNum(c.activity?.continuousMin) && c.activity.continuousMin >= 60 && isNum(c.window?.skipRate) && c.window.skipRate > (c.cfg?.structure?.short_ratio_high ?? 0.6) && c.window.rows.length >= 20,
    build: (c) => ({
      text: `这次连续刷了 ${mins(c.activity.continuousMin)} 分钟，最近 ${count(c.window.rows.length)} 条里 ${pct(c.window.skipRate)}% 是 ${secs((c.cfg?.structure?.short_stay_ms ?? 3000) / 1000)} 秒内划过的。`,
      vars: { minutes: c.activity.continuousMin, n: c.window.rows.length, skip: c.window.skipRate, shortStayMs: c.cfg?.structure?.short_stay_ms ?? 3000, pauseMin: c.cfg?.structure?.pause_gap_minutes ?? 3 },
    }),
  },
  {
    id: "pushed",
    gate: (c) => c.situation.conv === "low" && isNum(c.window?.skipRate) && c.window.skipRate > (c.cfg?.structure?.short_ratio_high ?? 0.6) && (isNum(c.walkthrough?.closeSteps) || (isNum(c.walkthrough?.entryCount) && c.walkthrough.entryCount < 3)),
    build: (c) => ({
      text: `这些内容你大多没在看（${pct(c.window.skipRate)}% 是 ${secs((c.cfg?.structure?.short_stay_ms ?? 3000) / 1000)} 秒内划过的），但它们一直在出现。`,
      vars: { skip: c.window.skipRate, shortStayMs: c.cfg?.structure?.short_stay_ms ?? 3000 },
    }),
  },
  {
    id: "quick_skip",
    gate: (c) => c.situation.dwell === "short" && isNum(c.activity?.skipRate) && c.activity.skipRate > (c.cfg?.structure?.short_ratio_high ?? 0.6),
    build: (c) => ({
      text: `大多数内容你只是掠过：${pct(c.activity.skipRate)}% 在 ${secs((c.cfg?.structure?.short_stay_ms ?? 3000) / 1000)} 秒内划过。`,
      vars: { skip: c.activity.skipRate, shortStayMs: c.cfg?.structure?.short_stay_ms ?? 3000 },
    }),
  },
  {
    id: "normal",
    gate: () => true,
    build: (c) => {
      const top = c.platform?.ranked?.[0];
      if (top) {
        return {
          text: `这次没有明显偏向：占比最高的是「${top[0]}」（${pct(top[1])}%）。`,
          vars: { cat: top[0], share: top[1] },
        };
      }
      return { text: `这次一共 ${count(c.activity?.impCount ?? 0)} 条推荐，暂时看不出明显偏向。`, vars: { n: c.activity?.impCount ?? 0 } };
    },
  },
];

/**
 * 选一个故事。
 * @returns {{id:string, text:string, vars:object}}
 */
export function pickStory(ctx) {
  for (const story of STORIES) {
    let pass = false;
    try {
      pass = !!story.gate(ctx);
    } catch {
      pass = false;
    }
    if (!pass) continue;
    try {
      const built = story.build(ctx);
      if (built && built.text) return { id: story.id, text: built.text, vars: built.vars ?? {} };
    } catch {
      continue;
    }
  }
  return { id: "normal", text: "这次没有明显偏向。", vars: {} };
}

/** 供测试：故事 id 列表（顺序即优先级）。 */
export function storyIds() {
  return STORIES.map((s) => s.id);
}
