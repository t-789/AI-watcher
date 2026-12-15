// 2026-12-15 审核修复回归测试：按需推荐准入（#01 / #02 / #03）与真实曝光次数（#09）。
import test from "node:test";
import assert from "node:assert/strict";
import { classifyRecommendations, demandTerms, naturalExclusions } from "../../src/core/recommend-fit.js";
import { rankRecommendations } from "../../src/core/recommend.js";

const NOW = Date.parse("2026-12-15T20:00:00+08:00");
const T1 = NOW - 60_000;

function makeItem(id, title, topics, desc = "") {
  return {
    content_id: id,
    title,
    desc,
    url: `https://www.bilibili.com/video/${id}`,
    source_id: "up_" + id,
    source_name: "UP_" + id,
    topics: topics.map((t) => ({ t, w: 1 / topics.length })),
  };
}

function makeExposure(id, extra = {}) {
  return {
    exposure_id: "exp_" + id + "_" + Math.random().toString(36).slice(2, 6),
    content_id: id,
    page_context: "home",
    exposed_at: T1,
    origin: "real",
    ...extra,
  };
}

test("#01 默认 relax 意图不得覆盖具体内容需求；明确写放松词时才放行娱乐组", () => {
  const items = [
    makeItem("BV1linux00001", "Linux 内核入门教程", ["tech"]),
    makeItem("BV1game000001", "今日游戏精彩集锦", ["game"]),
    makeItem("BV1anime00001", "热门动画盘点", ["anime"]),
  ];
  const exposures = items.map((it) => makeExposure(it.content_id));

  const strictGoal = {
    goal_text: "只看 Linux 内核入门",
    intent_mode: "relax",
    goal_topics: [{ t: "tech", w: 0.6 }, { t: "game", w: 0.2 }, { t: "anime", w: 0.2 }],
  };
  const strictRes = classifyRecommendations({ items, exposures, actions: [], goal: strictGoal, now: NOW, windowDays: 7 });
  assert.deepEqual(strictRes.eligible, ["BV1linux00001"]);

  const relaxGoal = {
    goal_text: "放松一下，顺便看点 Linux",
    intent_mode: "relax",
    goal_topics: [{ t: "tech", w: 0.6 }, { t: "game", w: 0.2 }, { t: "anime", w: 0.2 }],
  };
  const relaxRes = classifyRecommendations({ items, exposures, actions: [], goal: relaxGoal, now: NOW, windowDays: 7 });
  assert.deepEqual(relaxRes.eligible.sort(), ["BV1anime00001", "BV1game000001", "BV1linux00001"]);
});

test("#02 自然语言排除支持「或/或者」拆分，且同句正向需求不被整句丢弃", () => {
  assert.deepEqual(naturalExclusions("想看 Linux 内核，不要卖课或带货"), ["卖课", "带货"]);
  assert.deepEqual(naturalExclusions("想看 Linux 内核，不要卖课或者带货"), ["卖课", "带货"]);

  const terms = demandTerms("想看 Linux 内核但不要卖课");
  assert.ok(terms.includes("linux"), "应保留正向需求词 linux");
  assert.ok(terms.includes("内核"), "应保留正向需求词 内核");
  assert.ok(!terms.includes("卖课"), "不应把排除词混入正向需求词");

  const items = [
    makeItem("BV1k100000001", "Linux 内核入门精讲", ["tech"]),
    makeItem("BV1k200000002", "Linux 内核卖课广告", ["tech"]),
    makeItem("BV1k300000003", "Linux 内核带货实录", ["tech"]),
  ];
  const exposures = items.map((it) => makeExposure(it.content_id));
  const goal = {
    goal_text: "想看 Linux 内核但不要卖课或带货",
    intent_mode: "skill",
    goal_topics: [{ t: "tech", w: 1 }],
  };
  const res = classifyRecommendations({ items, exposures, actions: [], goal, now: NOW, windowDays: 7 });
  assert.deepEqual(res.eligible, ["BV1k100000001"]);
});

test("#03 库内有部分词命中时保留完整分母防止宽泛匹配；全库零词面命中时保留主题回退", () => {
  const narrowItems = [
    makeItem("BV1pc00000001", "Linux 电脑装机指南", ["tech"]),
  ];
  const narrowExposures = [makeExposure("BV1pc00000001")];
  const specificGoal = {
    goal_text: "想看 Linux 内核调度",
    intent_mode: "skill",
    goal_topics: [{ t: "tech", w: 1 }],
  };
  const narrowRes = classifyRecommendations({
    items: narrowItems,
    exposures: narrowExposures,
    actions: [],
    goal: specificGoal,
    now: NOW,
    windowDays: 7,
  });
  assert.deepEqual(narrowRes.eligible, []);
  assert.equal(narrowRes.state, "empty_unrelated");

  // 全库零词面命中时，仍保留退回主题匹配的兼容行为
  const cookItems = [
    makeItem("BV1cook000001", "十分钟家常菜小炒教程", ["life"]),
  ];
  const cookExposures = [makeExposure("BV1cook000001")];
  const cookGoal = {
    goal_text: "想学做饭",
    intent_mode: "skill",
    goal_topics: [{ t: "life", w: 1 }],
  };
  const cookRes = classifyRecommendations({
    items: cookItems,
    exposures: cookExposures,
    actions: [],
    goal: cookGoal,
    now: NOW,
    windowDays: 7,
  });
  assert.deepEqual(cookRes.eligible, ["BV1cook000001"]);
});

test("#09 rankRecommendations 返回真实 exposure_count 供前端区分首次与较少刷到", () => {
  const items = [
    makeItem("BV1once000001", "单次曝光视频", ["tech"]),
    makeItem("BV1three00002", "三次曝光视频", ["tech"]),
    makeItem("BV1ten0000003", "高频曝光视频", ["tech"]),
  ];
  const exposures = [
    makeExposure("BV1once000001"),
    makeExposure("BV1three00002"),
    makeExposure("BV1three00002"),
    makeExposure("BV1three00002"),
    ...Array.from({ length: 10 }, () => makeExposure("BV1ten0000003")),
  ];
  const ranked = rankRecommendations({ items, exposures, actions: [], goal: null, now: NOW, windowDays: 7 }, 3);
  const byId = new Map(ranked.map((r) => [r.content_id, r]));
  assert.equal(byId.get("BV1once000001")?.exposure_count, 1);
  assert.equal(byId.get("BV1three00002")?.exposure_count, 3);
  assert.ok((byId.get("BV1three00002")?.basis?.novelty ?? 0) >= 0.6, "相对 novelty >= 0.6 但真实曝光为 3 次");
});
