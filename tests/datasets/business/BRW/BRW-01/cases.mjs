import { regression, script } from "../../../reuse.mjs";

export const cases = [
  regression("BRW-01-01", "FUN-05 首页重复、同一 UP 连出与两侧证据可回指", "tests/stream-analysis/display.test.js",
    "it.run：同一 UP 连出多条时单独成行（一行一件事）",
    "D1b：数据区每一行都能追溯到已成立的事件",
    "D2：同一事件的「你」「它」两栏行号相同"),
  regression("BRW-01-02", "FUN-05 优先首页、纯相关推荐回退、搜索单列和两侧口径一致", "tests/stream-analysis/core.test.js",
    "上下文：平台侧分布只算主上下文（默认首页）",
    "上下文：只刷了视频页时，主上下文退化为 video_related",
    "搜索曝光只计数，不进推荐分布",
    "口径：两栏同分母——「你」的注意力只算首页，不含视频页相关推荐"),
  regression("BRW-01-03", "FUN-05 主动搜索对照与追更边界", "tests/stream-analysis/events.test.js",
    "E9 换方向试探：自己搜来的新类目不算试探"),
  regression("BRW-01-04", "FUN-05 真实上报路径回查曝光、事件与导出", "tests/stream-analysis/server.test.js",
    "端到端：上报 → profile 出句子 → 状态/导出/重置"),
];

import assert from "node:assert/strict";
import { buildStreamAnalysisProfile } from "../../../../../src/core/stream-analysis/index.js";
import { loadStreamAnalysisConfig } from "../../../../../src/server/stream-analysis/config.js";
import { caseOf } from "../../../reuse.mjs";

function browseTrace({ series, category, searchOnly }) {
  const start = Date.parse("2026-11-20T10:00:00Z");
  const n = 24;
  const items = Array.from({ length: n }, (_, index) => ({
    bvid: "BVbrwcase" + index, title: series + (index + 1), cat_l1: category,
    up_mid: "333", up_name: "合成系列作者", duration_s: 600, view_count: 3000,
    pubdate_ts: start - 86_400_000,
  }));
  const observations = items.map(({ bvid }, index) => ({
    bvid, session_id: "brw-case", page_context: "search", at: start + index * 1000,
    visible_ratio: 0.85, visible_ms: 800, gazed: true, focused: true,
  }));
  const impressions = searchOnly ? observations : [
    ...observations.slice(0, 6),
    ...observations.slice(6).map((row) => ({ ...row, page_context: "video_related" })),
  ];
  const loaded = loadStreamAnalysisConfig();
  return buildStreamAnalysisProfile({
    items, impressions, cfg: { ...loaded.cfg, taxonomyVersion: loaded.taxonomyVersion },
    opens: [{ bvid: items[0].bvid, at: start + 500 }],
    plays: [{ bvid: items[0].bvid, at: start + 900, play_seconds: 600, progress_ratio: 1 }],
    searches: [{ at: start, query: series }],
    run: { runId: "brw-fixed", startedAt: start, now: start + 60_000 },
  });
}

cases.push(
  caseOf("BRW-01-05", "FUN-05 正常追更主动搜同一作者的系列，不进入推荐分布", () => {
    const profile = browseTrace({ series: "纪录片剪辑课", category: "影视", searchOnly: true });
    assert.equal(profile.samples.search_impressions, 24);
    assert.equal(profile.samples.impressions, 0);
    assert.ok(!profile.events.some(({ id }) => ["E6", "E7", "E8", "E9", "E19"].includes(id)));
  }),
  caseOf("BRW-01-06", "FUN-05 holdout 独立烘焙素材中搜索与相关推荐保持不同分母", () => {
    const profile = browseTrace({ series: "面包发酵实验", category: "美食", searchOnly: false });
    assert.equal(profile.diagnostics.platform.main_context, "video_related");
    assert.equal(profile.samples.impressions, 18);
    assert.equal(profile.samples.search_impressions, 6);
    assert.equal(profile.diagnostics.platform.ctx_counts.home, 0);
    assert.ok(!profile.events.some(({ id }) => id === "E9"));
  }, { split: "holdout" }),
  script("BRW-01-07", "FUN-05 逐事件矩阵核对成立的可达性及反例", "tests/stream-analysis/events-matrix.mjs"),
);
