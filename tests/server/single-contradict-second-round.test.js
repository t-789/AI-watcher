// 单源反驳二轮补查：weak/单票 strong 在标准模式补第二个独立源，达到双源后正常弹窗。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVsinglecontradict/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));
const TEXT = "叶膜会降低轮轨摩擦系数";
const A = { title: "叶膜摩擦实验", url: "https://www.kepuchina.cn/article/leaf-1", snippet: "实验显示叶膜增加轮轨摩擦系数。", site: "kepuchina.cn", published_at: "2024-01-01", engines: ["bing"] };
const B = { title: "Leaf film friction", url: "https://www.who.int/news-room/fact-sheets/detail/leaf-film", snippet: "Leaf film increases wheel-rail friction.", site: "who.int", published_at: "2024-02-01", engines: ["bing"] };
const E = { title: "Leaf film friction study", url: "https://www.nature.com/articles/contrast-1", snippet: "Leaf film increases wheel-rail friction significantly.", site: "nature.com", published_at: "2024-03-01", engines: ["bing"] };

function seed() {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "落叶为何让火车打滑", desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics: [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }], value_notes: { content_type: "教程" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, [{ t: 10, text: TEXT }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  return store;
}

function claim({ queryEn = null } = {}) {
  return {
    text: TEXT, kind: "causal", t: 10,
    context: { entity: "叶膜", qualifiers: [], title: "落叶为何让火车打滑", lines: [] },
    plan: { question: "叶膜是否会降低轮轨摩擦系数", evidence_needed: "摩擦系数", query: "叶膜 轮轨 摩擦系数", query_source: "model",
      ...(queryEn ? { query_en: queryEn } : {}), anchors: [{ kind: "entity", quote: "叶膜", from: "claim", i: null, t: null }], problem: null },
  };
}

function fakeAi(theClaim, refine) {
  const state = { refineCalls: 0, refineInputs: [] };
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [theClaim], deferred: [], degraded: false }),
    refineSearchPlan: async (input) => { state.refineCalls += 1; state.refineInputs.push(input); return refine(input, state.refineCalls); },
    judgeKnowledgeStances: async ({ sources }) => ({
      stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: s.snippet, rationale: "来源给出相反结论", conflict_type: "mechanism", missing: null })),
      degraded: false, model: "fake",
    }),
  };
  return { ai, state };
}

function fakeSearch(allResults) {
  const queries = [];
  return { queries, search: { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => { queries.push(query); return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: allResults(query, queries.length) }; } } };
}

test("中文单源反驳 + query_en：直接用英文补第二独立源并升级 strong_contradict", async () => {
  const store = seed();
  const { ai, state } = fakeAi(claim({ queryEn: "leaf film friction wheel rail" }), () => ({ action: "stop", query: "", reason: "unused", degraded: false }));
  const { queries, search } = fakeSearch((q, n) => (n === 1 ? [A] : [B]));
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "leaf film friction wheel rail"]);
  assert.equal(state.refineCalls, 0, "中文单源反驳直接走已验证英文查询，不花改写模型");
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "strong_contradict");
  assert.deepEqual(verdict.assessment_counts.contradict, { tier1: 1, tier2: 1 });
  assert.equal(out.last_round.gaps[0].gap, "single_contradict");
  assert.equal(verdict.search_notes.refine.mode, "query_en_direct");
  assert.equal(verdict.search_notes.refine.knowledge_query_en, true);
  assert.equal(verdict.search_notes.refine.single_contradict, true);
  assert.equal(out.last_round.requests.refines["0"], 1);
  assert.equal(out.popup, 0, "双独立源反驳在 standard 模式应进入自动展开候选");
});

test("中文单源反驳无 query_en：REFINE 以 single_contradict 缺口补中文查询", async () => {
  const store = seed();
  const { ai, state } = fakeAi(claim(), () => ({ action: "search", query: "叶膜 摩擦系数 辟谣", degraded: false }));
  const { queries, search } = fakeSearch((q, n) => (n === 1 ? [A] : [B]));
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "叶膜 摩擦系数 辟谣"]);
  assert.equal(state.refineCalls, 1);
  assert.equal(state.refineInputs[0].gap, "single_contradict");
  assert.equal(state.refineInputs[0].query_en_candidate, undefined);
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "strong_contradict");
  assert.equal(verdict.search_notes.refine.mode, "refine_zh");
  assert.equal(verdict.search_notes.refine.single_contradict, true);
  assert.equal(out.popup, 0);
});

test("首轮英文反驳源不直接重发 query_en，交给 REFINE 补中文/独立英文源", async () => {
  const store = seed();
  const { ai, state } = fakeAi(claim({ queryEn: "leaf film friction wheel rail" }), () => ({ action: "search", query: "叶膜 摩擦系数 独立 复核", degraded: false }));
  const { queries, search } = fakeSearch((q, n) => (n === 1 ? [E] : []));
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "叶膜 摩擦系数 独立 复核"]);
  assert.equal(state.refineCalls, 1);
  assert.equal(state.refineInputs[0].gap, "single_contradict");
  assert.equal(out.verifications[0].search_notes.refine.mode, "refine_zh");
});

test("首轮已有两个独立反驳源时不额外补查", async () => {
  const store = seed();
  const { ai, state } = fakeAi(claim({ queryEn: "leaf film friction wheel rail" }), () => ({ action: "search", query: "不应使用", degraded: false }));
  const { queries, search } = fakeSearch(() => [A, B]);
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数"]);
  assert.equal(state.refineCalls, 0);
  assert.equal(out.verifications[0].assessment, "strong_contradict");
  assert.equal(out.last_round.requests.external, 1);
  assert.equal(out.popup, 0);
});