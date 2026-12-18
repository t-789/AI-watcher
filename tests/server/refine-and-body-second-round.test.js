// 二轮路由与正文补查回归：REFINE 先于 query_en 兜底；同一断言二轮新来源仍可补查正文。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVissuefix/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));

function seedStore({ title = "落叶为何让火车打滑", topics = [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }], contentType = "教程", text } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title, desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics, value_notes: { content_type: contentType }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, [{ t: 10, text }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  return store;
}

const emptySearch = (queries, resultsFor = () => []) => ({
  provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
  search: async (query) => {
    queries.push(query);
    return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: resultsFor(query, queries.length) };
  },
});

function knowledgeClaim() {
  return {
    text: "叶膜会降低轮轨摩擦系数", kind: "causal", t: 10,
    context: { entity: "叶膜", qualifiers: [], title: "落叶为何让火车打滑", lines: [] },
    plan: { question: "叶膜是否会降低轮轨摩擦系数", evidence_needed: "摩擦系数", query: "叶膜 轮轨 摩擦系数", query_source: "model", query_en: "leaf film friction wheel rail",
      anchors: [{ kind: "entity", quote: "叶膜", from: "claim", i: null, t: null }], problem: null },
  };
}

function knowledgeAI(claim, refine) {
  let refineCalls = 0;
  return {
    ai: {
      model: "fake",
      planVerification: async () => ({ claims: [claim], deferred: [], degraded: false }),
      refineSearchPlan: async (input) => { refineCalls += 1; return refine(input); },
      judgeKnowledgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "number" })), degraded: false, model: "fake" }),
    },
    calls: () => refineCalls,
  };
}

test("Knowledge 二轮先走 REFINE 证伪改写，不再被 query_en 直接短路", async () => {
  const claim = knowledgeClaim();
  const store = seedStore({ text: claim.text });
  const queries = [];
  const { ai, calls } = knowledgeAI(claim, () => ({ action: "search", query: "叶膜 摩擦系数 辟谣", degraded: false }));
  const verifier = createVerifier({ store, ai, search: emptySearch(queries), strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "叶膜 摩擦系数 辟谣"]);
  assert.equal(calls(), 1);
  const verdict = out.verifications[0];
  assert.equal(verdict.search_notes.refine.query, "叶膜 摩擦系数 辟谣");
  assert.equal(verdict.search_notes.refine.knowledge_query_en, undefined);
  assert.equal(out.last_round.requests.refines["0"], 1, "REFINE 槽位使用要计入预算诊断");
});

test("REFINE 停止时才回退 query_en 兜底，并记录改写槽位", async () => {
  const claim = knowledgeClaim();
  const store = seedStore({ text: claim.text });
  const queries = [];
  const { ai, calls } = knowledgeAI(claim, () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }));
  const verifier = createVerifier({ store, ai, search: emptySearch(queries), strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "leaf film friction wheel rail"]);
  assert.equal(calls(), 1);
  const verdict = out.verifications[0];
  assert.equal(verdict.search_notes.refine.knowledge_query_en, true);
  assert.equal(out.last_round.requests.refines["0"], 1);
});

test("模型预算不够改写时仍可用 query_en 兜底且不调用改写模型", async () => {
  const claim = knowledgeClaim();
  const store = seedStore({ text: claim.text });
  const queries = [];
  const { ai, calls } = knowledgeAI(claim, () => ({ action: "search", query: "不应该用到", degraded: false }));
  const verifier = createVerifier({ store, ai, search: emptySearch(queries), strategy: "agent", planBudgets: { maxModelCallsPerRound: 1 }, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "leaf film friction wheel rail"]);
  assert.equal(calls(), 0);
  assert.equal(out.verifications[0].search_notes.refine.knowledge_query_en, true);
  assert.equal(out.last_round.requests.refines["0"], 1, "query_en 兜底同样使用改写槽位");
});

test("二轮新来源可继续补查正文：不再被首轮已补查锁死", async () => {
  const claim = {
    text: "全年出生人口是954万人", kind: "number", t: 10, query: "中国 2024年 出生人口",
    context: { entity: "中国", qualifiers: ["2024年"], title: "出生人口数据", lines: [] },
    plan: { question: "2024年中国出生人口是多少", evidence_needed: "出生人口统计", query: "中国 2024年 出生人口", query_source: "model",
      anchors: [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }], problem: null },
  };
  const A = { title: "Population data study A", url: "https://www.nature.com/articles/a1", snippet: "2024 population data report A.", site: "nature.com", published_at: "2025-01-17", engines: ["bing"] };
  const B = { title: "WHO population report B", url: "https://www.who.int/news-room/detail/b1", snippet: "Global population data report B.", site: "who.int", published_at: "2025-01-18", engines: ["bing"] };
  const queries = [];
  const paragraphA = "中国 2024年 全年出生人口 954万人，人口出生率 6.77‰。";
  const paragraphB = "中国 2024年 全年出生人口 954万人，统计公报更新。";
  const reader = { reads: [], read: async (url) => { reader.reads.push(url); return { ok: true, url, final_url: url, bytes: 2048, published_at: "2025-01-17", fetched_at: T0, elapsed_ms: 20,
    paragraphs: [{ index: 0, text: url === A.url ? paragraphA : paragraphB }] }; } };
  let bodyJudgeCalls = 0;
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [claim], deferred: [], degraded: false }),
    refineSearchPlan: async () => ({ action: "search", query: "中国 出生人口 统计公报", degraded: false }),
    judgeStances: async ({ sources }) => {
      if (sources.some((s) => typeof s.body === "string")) bodyJudgeCalls += 1;
      return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", relevant: true, missing: "date" })), degraded: false, model: "fake" };
    },
  };
  const store = seedStore({ title: "出生人口数据", topics: [{ t: "news", w: 1 }], contentType: "资讯", text: claim.text });
  const verifier = createVerifier({ store, ai, search: emptySearch(queries, (q, n) => (n === 1 ? [A] : [B])), pageReader: reader, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(reader.reads, [A.url, B.url], "首轮和补查后的新来源都要能进入正文补查");
  assert.equal(out.last_round.body_fetch.attempts, 2);
  assert.equal(out.last_round.body_fetch.pages, 2);
  assert.equal(bodyJudgeCalls, 2, "每次正文补查各复判一次");
  assert.equal(out.verifications.length, 1);
});
