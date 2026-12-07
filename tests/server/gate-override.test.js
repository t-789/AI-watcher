import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createFakeLabeler, createFakeStore, startServer, callHttp } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-16T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

// 「娱乐」类内容：默认门控不可核验
function seed(store, type = "娱乐") {
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "时事评论：年轻人摆烂", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: type }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: "原生刷新率提高到了180Hz" }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}
const CLAIM = { text: "原生刷新率提高到了180Hz", kind: "number", source: "transcript", t: 10, query: "小米电视 180Hz", context: { entity: "小米电视", qualifiers: [], title: "时事评论：年轻人摆烂", lines: [] } };

function fakeAI(options = {}) {
  const calls = { claims: 0 };
  return {
    calls, model: "fake",
    extractClaims: async () => { calls.claims += 1; return { claims: options.claims ?? [CLAIM], model: "fake", degraded: false }; },
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: s.title.slice(0, 5), diff: "number" })), model: "fake", degraded: false }),
  };
}
const R = (t, u, s, site) => ({ title: t, url: u, snippet: s, site, published_at: "2026-09-23", engines: ["bing"] });
function fakeSearch() {
  const queries = [];
  return { queries, provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => { queries.push(q); return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      R("新华网：参数说明", "https://www.xinhuanet.com/a/1", "刷新率 165Hz", "xinhuanet.com"),
      R("人民网：参数说明", "https://www.people.com.cn/b/2", "刷新率 165Hz 且峰值不同", "people.com.cn"),
    ] }; } };
}

function build(store, options = {}) {
  const clock = { t: T0 };
  const ai = options.ai ?? fakeAI();
  const search = options.search ?? fakeSearch();
  const verifier = createVerifier({ store, ai, search, now: () => clock.t, strategy: options.strategy ?? "legacy" });
  return { store, clock, ai, search, verifier };
}

test("门控默认仍然拒绝：不越过就不调模型、不检索、轮次记 not_applicable", async () => {
  const store = createStore();
  seed(store);
  const h = build(store);
  const out = await h.verifier.run(ID1, { trigger: "manual" });
  assert.equal(out.last_round.status, "not_applicable");
  assert.equal(h.ai.calls.claims, 0);
  assert.equal(h.search.queries.length, 0);
});

test("手动越过门控：跑出结论、结论与轮次都打 gate_override、永不进自动弹窗", async () => {
  const store = createStore();
  seed(store);
  const h = build(store);
  const out = await h.verifier.run(ID1, { trigger: "manual", overrideGate: true });
  assert.equal(out.last_round.status, "done");
  assert.equal(out.last_round.gate_override, true);
  const stored = store.getVerifications(ID1);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].verdict, "contradicted");
  assert.equal(stored[0].gate_override, true);
  assert.equal(out.popup, null, "越过门控的结论不弹");
  assert.equal(h.verifier.peek(ID1).popup, null);
});

test("agent 策略下同样打 gate_override；门控判定本身不变（gate 原样返回）", async () => {
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [{ ...CLAIM, plan: { question: "刷新率是多少", evidence_needed: "官方参数", anchors: [], query: "小米电视 180Hz 参数", query_source: "model", problem: null } }], deferred: [], plan_version: "1", degraded: false }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: s.title.slice(0, 5), diff: "number" })), model: "fake", degraded: false }),
  };
  const verifier = createVerifier({ store, ai, search: fakeSearch(), now: () => clock.t, strategy: "agent" });
  const out = await verifier.run(ID1, { trigger: "manual", overrideGate: true });
  const stored = store.getVerifications(ID1);
  assert.equal(stored[0].gate_override, true);
  assert.equal(stored[0].strategy, "agent");
  assert.equal(out.popup, null);
  const peeked = verifier.peek(ID1);
  assert.equal(peeked.gate.status, "not_applicable", "门控判定没变，只是这一轮被用户越过");
  assert.equal(peeked.last_round.gate_override, true);
});

test("POST /api/verify：只有手动触发才接受 override_gate；自动轮次一律忽略", async () => {
  const store = createFakeStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "时事评论", url: URL1, desc: "", comments: [], topics: [{ t: "news", w: 1 }], value_notes: { content_type: "娱乐" }, annotation: { status: "ai" } });
  const seen = [];
  const verifier = {
    start: async (id, options) => { seen.push(options); return { status: "running" }; },
    verify: async () => ({}),
    peek: () => ({}),
    isRunning: () => false,
  };
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => T0 }, verifier });
  const server = await startServer(app);
  try {
    await callHttp(server.url, "POST", "/api/verify", { content_id: ID1, trigger: "manual", override_gate: true });
    await callHttp(server.url, "POST", "/api/verify", { content_id: ID1, trigger: "auto", override_gate: true });
    await callHttp(server.url, "POST", "/api/verify", { content_id: ID1, trigger: "manual" });
    assert.deepEqual(seen.map((o) => [o.trigger, o.overrideGate]), [["manual", true], ["auto", false], ["manual", false]]);
  } finally { await server.close(); }
});
