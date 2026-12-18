// 视频播放结束收尾核验与调度（设计 §E）：ended 绕过冷却、放宽字数门槛、覆盖率兜底、24h 一次、无新字幕不重跑。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { VERIFY } from "../../src/core/constants.js";
import { segmentKey } from "../../src/core/transcript-window.js";

const NOW = Date.parse("2026-12-18T08:00:00Z");
const ID = "c-ended-schedule";
function makeStore({ segments, duration = 300, intervals = [[0, duration]], topics = [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }] } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: "https://video.example/ended", url: "https://video.example/ended",
    title: "科普讲解", desc: "", comments: [], duration_s: duration, topics,
    value_notes: { content_type: "教程", timeliness: "dated" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, segments);
  store.setCoverage({ content_id: ID, intervals, duration_s: duration, subtitle_seen: true });
  return store;
}
function harness(store, overrides = {}) {
  const calls = [];
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: [], deferred: [], degraded: false }),
    judgeStances: async ({ sources, claim }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: (s.snippet || s.title).slice(0, 4), subject: claim?.context?.entity || "" })), degraded: false }),
    ...overrides.ai,
  };
  const search = {
    provider: "fake", mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => { calls.push(query); return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: NOW, dropped: {}, requests: 1 }, results: [] }; },
  };
  return { verifier: createVerifier({ store, ai, search, now: () => NOW }), calls };
}
function previousAutoRound(store, patch = {}) {
  store.putDebug({ id: "r-prev", kind: "verify_round", content_id: ID, at: NOW - 1000, trigger: "auto", status: "done",
    input_policy_version: VERIFY.inputPolicyVersion, processed_input_keys: [], ...patch });
}

test("ended 绕过 cooldown 且 min_new_chars 放宽到 25（普通 auto 仍被拦）", async () => {
  const tail = "这是一段还没有处理过的结尾字幕内容，需要收尾核验来确认其中的可核对说法";
  assert.ok([...tail].length >= VERIFY.endedMinNewChars, "测试尾段必须达到 ended 新字数门槛");
  const store = makeStore({ segments: [{ t: 280, text: tail }] });
  previousAutoRound(store);
  const { verifier } = harness(store);
  const normal = await verifier.start(ID, { trigger: "auto" });
  assert.deepEqual([normal.status, normal.reason], ["waiting", "cooldown"]);
  const ended = await verifier.start(ID, { trigger: "auto", ended: true });
  assert.equal(ended.status, "running", JSON.stringify(ended));
  const out = await verifier.run(ID, { trigger: "auto", ended: true });
  assert.equal(out.last_round.ended, true);
  assert.equal(out.last_round.new_chars, tail.length);
  assert.equal(out.last_round.status, "no_claims");
  // 不传 ended 的自动轮次在小字数残段上仍需等待
  const store2 = makeStore({ segments: [{ t: 280, text: tail }] });
  previousAutoRound(store2, { id: "r-old", at: NOW - 120000 });
  const h2 = harness(store2);
  const needText = await h2.verifier.start(ID, { trigger: "auto" });
  assert.deepEqual([needText.status, needText.reason], ["waiting", "need_new_text"]);
});

test("ended 覆盖率 ≥ 0.85 时放行短视频 need_watch；普通 auto 仍等待", async () => {
  const store = makeStore({ segments: [{ t: 26, text: "结尾还留有一小段没有处理过的字幕内容，足够触发收尾核验" }], duration: 30, intervals: [[0, 26]] });
  const { verifier } = harness(store);
  const normal = await verifier.start(ID, { trigger: "auto" });
  assert.deepEqual([normal.status, normal.reason], ["waiting", "need_watch"]);
  const ended = await verifier.start(ID, { trigger: "auto", ended: true });
  assert.equal(ended.status, "running", JSON.stringify(ended));
  await verifier.run(ID, { trigger: "auto", ended: true });
});

test("同一内容 24 小时内最多 1 次 ended 收尾轮次", async () => {
  const store = makeStore({ segments: [{ t: 280, text: "收尾字幕仍在等待处理的文本内容" }] });
  previousAutoRound(store, { id: "r-ended", ended: true, at: NOW - 10000 });
  const { verifier } = harness(store);
  const again = await verifier.start(ID, { trigger: "auto", ended: true });
  assert.deepEqual([again.status, again.reason], ["waiting", "ended_used"]);
});

test("无未处理新字幕且无待办时 ended 直接返回上一轮状态，绝不重复跑", async () => {
  const segment = { t: 280, text: "已经处理过的结尾字幕文本" };
  const store = makeStore({ segments: [segment] });
  previousAutoRound(store, { status: "done" });
  store.putVerifyProgress(ID, { processed_keys: [segmentKey(segment)], pending: [], policy_version: VERIFY.inputPolicyVersion, at: NOW - 5000 });
  const { verifier, calls } = harness(store);
  const out = await verifier.start(ID, { trigger: "auto", ended: true });
  assert.deepEqual(out, { status: "done" });
  assert.equal(calls.length, 0, "不得发起检索");
  assert.equal(store.getDebug("verify_round", ID).length, 1, "不得新开轮次");
});

test("轮次诊断记录 ended 与各轨道计数", async () => {
  const segments = [
    { t: 10, text: "英国铁路一年累计晚点 4.7 万分钟" },
    { t: 30, text: "2006 年菲利帕凯恩用球盘摩擦试验机测量叶膜压力" },
  ];
  const store = makeStore({ segments });
  const claims = [
    { text: segments[0].text, kind: "number", context: { entity: "英国铁路", qualifiers: [], title: "混合断言讲解", lines: [] } },
    { text: segments[1].text, kind: "causal", context: { entity: "叶膜", qualifiers: [], title: "混合断言讲解", lines: [] } },
  ];
  const { verifier } = harness(store, { ai: { extractClaims: async () => ({ claims, deferred: [], degraded: false }) } });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.deepEqual(out.last_round.tracks, { slot: 1, knowledge: 1 });
  assert.equal(out.last_round.ended, undefined, "手动轮次不带 ended");
});
