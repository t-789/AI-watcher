import assert from "node:assert/strict";
import { buildSnapshot } from "../../../../../src/core/index.js";
import { action, exposure, kernelGoal, NOW, videos } from "../../../pilot-fixture.mjs";

function fixture() {
  const { kernel, game, news } = videos;
  return {
    now: NOW,
    windowDays: 7,
    items: [kernel, game, news],
    exposures: [
      ...Array.from({ length: 12 }, (_, index) => exposure(kernel, index)),
      ...Array.from({ length: 8 }, (_, index) => exposure(game, 12 + index)),
      exposure(news, 20, "search"),
    ],
    actions: [action(kernel, "open", 1), action(kernel, "watch", 2)],
    goal: kernelGoal,
  };
}

function checkReplay() {
  const input = fixture();
  const baseline = JSON.stringify(buildSnapshot(input));
  assert.equal(JSON.stringify(buildSnapshot(input)), baseline);
  const reversed = {
    ...input,
    items: input.items.toReversed(),
    exposures: input.exposures.toReversed(),
    actions: input.actions.toReversed(),
  };
  assert.equal(JSON.stringify(buildSnapshot(reversed)), baseline);
}

function checkReferenceValues() {
  const snapshot = buildSnapshot(fixture());
  assert.equal(snapshot.window.exposure_count, 20);
  assert.equal(snapshot.window.search_pull_count, 1);
  assert.equal(snapshot.exposure.available, true);
  assert.deepEqual(snapshot.exposure.topics, [
    { t: "tech", w: 0.6, n: 12 },
    { t: "game", w: 0.4, n: 8 },
  ]);
  assert.equal(snapshot.window.action_count, 2);
  assert.equal(snapshot.behavior.sample_n, 1);
  assert.deepEqual(snapshot.behavior.topics, [{ t: "tech", w: 1, n: 1 }]);
  assert.equal(snapshot.behavior.available, false);
  assert.equal(snapshot.behavior_cmp, null);
  assert.deepEqual(snapshot.goal.topics, [{ t: "tech", w: 1 }]);
  assert.equal(snapshot.goal_cmp.D, 0.4);
}

export const cases = [
  { id: "DET-01-01", title: "ENG-02 固定输入重复计算与反序复算", check: checkReplay },
  { id: "DET-01-02", title: "ENG-02 手算 P/U/G、搜索归属与距离门槛", check: checkReferenceValues },
];

import { regression } from "../../../reuse.mjs";
import { rankRecommendations } from "../../../../../src/core/index.js";

cases.push(
  {
    id: "DET-01-03",
    title: "ENG-02 固定时钟下推荐 ID 与次序逐次一致",
    check() {
      const input = { ...fixture(), actions: [] };
      const ids = (value) => rankRecommendations(value).map(({ content_id }) => content_id);
      // 手算首轮：仅搜索可见的时事 0.5875、内核 0.58、游戏 0.32。
      const expected = [videos.news.content_id, videos.kernel.content_id, videos.game.content_id];
      assert.deepEqual(ids(input), expected);
      assert.deepEqual(ids({ ...input, exposures: input.exposures.toReversed() }), expected);
    },
  },
  regression("DET-01-04", "ENG-02 环形队列与逐条扫描逐步一致", "tests/core/ring.test.js",
    "10^4 条随机操作：环形队列与朴素全量重扫逐步一致"),
  regression("DET-01-05", "ENG-02 小根堆与稳定全排序一致", "tests/core/heap.test.js",
    "10^3 组随机用例：与全排序前 k 完全一致（含 k=0、k>C、同分）"),
  regression("DET-01-06", "ENG-02 六条提醒逐条验证门槛、参考值与依据", "tests/core/alerts.test.js"),
);
