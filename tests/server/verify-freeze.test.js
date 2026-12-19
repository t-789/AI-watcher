import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createFakeLabeler, startServer, callHttp } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-06T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const CLAIM_A = { text: "原生刷新率提高到了180Hz", kind: "number", source: "transcript", t: 10, query: "小米电视 180Hz" };
const CLAIM_B = { text: "新款标称3744个控色分区", kind: "number", source: "transcript", t: 20, query: "小米电视 3744 控色分区" };

function seed(store) {
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "小米电视评测", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: CLAIM_A.text }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const R = (title, url, snippet, site) => ({ title, url, snippet, site, published_at: "2026-09-23", engines: ["bing"] });
const GOOD_RESULTS = [
  R("新华网：小米电视 180Hz 刷新率详解", "https://www.xinhuanet.com/a/1", "原生 180Hz 刷新率的详细参数说明与对比分析", "xinhuanet.com"),
  R("IT之家：小米电视 S Pro 上手", "https://www.ithome.com/b/2", "刷新率提升至 180Hz，新款标称 3744 个控色分区", "ithome.com"),
];

function fakeSearch({ fail = false, now = () => T0 } = {}) {
  const queries = [];
  return {
    queries, provider: "fake", mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    async search(q) {
      queries.push(q);
      if (fail) return { ok: false, provider: "fake", query: q, results: [], notes: { reason: "timeout" } };
      return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: now(), unresponsive_engines: [], dropped: {} }, results: GOOD_RESULTS };
    },
  };
}

function fakeAI(claimsRef) {
  const calls = { extract: 0, judge: 0 };
  return {
    calls, model: "fake",
    extractClaims: async () => { calls.extract += 1; return { claims: claimsRef.claims, model: "fake", degraded: false, truncated: false }; },
    judgeStances: async ({ sources }) => {
      calls.judge += 1;
      return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 6), diff: null })), model: "fake", degraded: false };
    },
  };
}

test("已核验断言跨有效期冻结：普通核验/自动入口不再检索或覆盖，force 重新核验才更新", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  seed(store);
  const clock = { t: T0 };
  const search = fakeSearch({ now: () => clock.t });
  const ai = fakeAI({ claims: [CLAIM_A] });
  const verifier = createVerifier({ store, ai, search, now: () => clock.t });
  const server = await startServer(createApp({ store, labeler: createFakeLabeler(), clock: { now: () => clock.t }, verifier }));
  t.after(() => server.close());

  const first = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(first.last_round.checked, 1);
  assert.ok(search.queries.length > 0);
  const before = structuredClone(store.getVerifications(ID1));
  assert.equal(before.length, 1);

  // 超过检索缓存有效期后，普通核验与入口都不再重跑这条已完成断言
  clock.t += 3 * 86400000 + 1000;
  const queriesBefore = search.queries.length;
  const again = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(again.last_round.checked, 0);
  assert.ok(again.last_round.reused >= 1);
  assert.equal(search.queries.length, queriesBefore, "过期后普通轮次仍不得重新检索");
  assert.deepEqual(store.getVerifications(ID1), before, "冻结结论不得被覆盖或改写");

  const started = await callHttp(server.url, "POST", "/api/verify", { content_id: ID1 });
  assert.equal(started.json.status, "done", "无新字幕时入口直接复用已冻结结论");
  assert.equal(search.queries.length, queriesBefore);

  // 只有 force（重新核验）才重跑并更新
  const forced = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(forced.last_round.checked, 1);
  assert.ok(search.queries.length > queriesBefore);
  const after = store.getVerifications(ID1);
  assert.equal(after.length, 1);
  assert.equal(after[0].checked_at, clock.t);
});

test("新字幕轮次只核新断言：已完成的旧断言记录保持不变", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  seed(store);
  const clock = { t: T0 };
  const search = fakeSearch();
  const claimsRef = { claims: [CLAIM_A] };
  const ai = fakeAI(claimsRef);
  const verifier = createVerifier({ store, ai, search, now: () => clock.t });

  await verifier.run(ID1, { trigger: "manual" });
  const beforeA = structuredClone(store.getVerifications(ID1).find((v) => v.claim.text === CLAIM_A.text));
  assert.ok(beforeA);

  clock.t += 60000;
  store.upsertSegments(ID1, [{ t: 20, t_end: 22, text: CLAIM_B.text }]);
  claimsRef.claims = [CLAIM_A, CLAIM_B];
  const round = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(round.last_round.checked, 1, "只核本轮新出现的断言");
  const after = store.getVerifications(ID1);
  assert.deepEqual(after.find((v) => v.claim.text === CLAIM_A.text), beforeA, "旧断言已冻结");
  assert.ok(after.find((v) => v.claim.text === CLAIM_B.text), "新断言正常核验落库");
});

test("已完成但策略版本较旧的结论同样冻结；force 重新核验才更新规则版本", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  seed(store);
  const clock = { t: T0 };
  const search = fakeSearch();
  const ai = fakeAI({ claims: [CLAIM_A] });
  const verifier = createVerifier({ store, ai, search, now: () => clock.t });

  await verifier.run(ID1, { trigger: "manual" });
  const current = store.getVerifications(ID1)[0];
  const old = { ...current, source_policy_version: "old-policy" };
  store.upsertVerification({ content_id: ID1, claim_text: old.claim.text, claim_kind: old.claim.kind, claim_t: old.claim.t, verdict: old.verdict, reason: old.reason, result: old, checked_at: old.checked_at });
  const frozen = structuredClone(store.getVerifications(ID1)[0]);

  clock.t += 3 * 86400000 + 1000;
  const queriesBefore = search.queries.length;
  const normal = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(normal.last_round.checked, 0);
  assert.equal(search.queries.length, queriesBefore, "旧策略已完成结论也不得被普通轮次重核");
  assert.deepEqual(store.getVerifications(ID1)[0], frozen);
  assert.equal(verifier.peek(ID1).verifications[0].needs_reverification, true, "仍需提示用户可重新核验");

  const forced = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(forced.last_round.checked, 1);
  assert.ok(search.queries.length > queriesBefore);
  assert.notEqual(store.getVerifications(ID1)[0].source_policy_version, "old-policy");
});

test("Jev 语义兜底救回的已冻结结论不会被后续普通轮次覆盖", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  seed(store);
  const clock = { t: T0 + 3 * 86400000 };
  const search = fakeSearch();
  const ai = fakeAI({ claims: [CLAIM_A] });
  const verifier = createVerifier({ store, ai, search, now: () => clock.t });
  const rescued = {
    claim: CLAIM_A, verdict: "undetermined", reason: "single_source", assessment: "weak_support", assessment_version: 1,
    assessment_label: "倾向正确", assessment_reason: "single_source", source_policy_version: "old-policy", strategy: "agent", checked_at: T0,
    sources: [{ url: "https://www.163.com/a", title: "来源支持", stance: "support", fact_source: { tier: 2 }, jev_rescue: { kind: "subject", score: 0.902 } }],
  };
  store.upsertVerification({ content_id: ID1, claim_text: CLAIM_A.text, claim_kind: CLAIM_A.kind, claim_t: CLAIM_A.t, verdict: rescued.verdict, reason: rescued.reason, result: rescued, checked_at: T0 });
  const frozen = structuredClone(store.getVerifications(ID1)[0]);

  const round = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(round.last_round.checked, 0);
  assert.equal(search.queries.length, 0, "已救回结论冻结，不再发起普通检索");
  assert.deepEqual(store.getVerifications(ID1)[0], frozen);
  assert.equal(store.getVerifications(ID1)[0].sources[0].jev_rescue.score, 0.902);

  const forced = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(forced.last_round.checked, 1);
  assert.ok(search.queries.length > 0);
});

test("临时故障（检索/判断不可用）不算审核完毕，下一轮仍会重试", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  seed(store);
  const clock = { t: T0 };
  const failing = fakeSearch({ fail: true });
  const ai = fakeAI({ claims: [CLAIM_A] });
  const verifier = createVerifier({ store, ai, search: failing, now: () => clock.t });
  await verifier.run(ID1, { trigger: "manual" });
  assert.ok(store.getVerifications(ID1).some((v) => v.assessment_reason === "search_unavailable" || v.reason === "search_unavailable"));
  const callsBefore = failing.queries.length;
  await verifier.run(ID1, { trigger: "manual" });
  assert.ok(failing.queries.length > callsBefore, "临时故障的断言不会被冻结，下一轮仍重试");
});
