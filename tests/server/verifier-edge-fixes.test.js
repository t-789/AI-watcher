// 发版前小边界回归：single_contradict 二轮可补查正文、模型预算耗尽不白搜、偏方模型 stop 不强造回退查询。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVedgefixes/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));
const TEXT = "叶膜会降低轮轨摩擦系数";
const A = { title: "叶膜摩擦实验", url: "https://www.kepuchina.cn/article/leaf-1", snippet: "实验显示叶膜增加轮轨摩擦系数。", site: "kepuchina.cn", published_at: "2024-01-01", engines: ["bing"] };
const B = { title: "Leaf film friction evidence", url: "https://www.who.int/news-room/fact-sheets/detail/leaf-film-evidence", snippet: "Summary page about leaf film friction.", site: "who.int", published_at: "2024-02-01", engines: ["bing"] };
const PAGE_TEXT = "研究发现叶膜并不会降低轮轨摩擦系数，反而增加摩擦。";

function seed(text = TEXT) {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "落叶为何让火车打滑", desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics: [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }], value_notes: { content_type: "教程" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, [{ t: 10, text }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  return store;
}

function claim({ text = TEXT, query = "叶膜 轮轨 摩擦系数", queryEn = "leaf film friction wheel rail", local = false } = {}) {
  return {
    text, kind: "causal", t: 10,
    context: { entity: local ? "猪尾巴" : "叶膜", qualifiers: [], title: local ? "健康说法核验" : "落叶为何让火车打滑", lines: [] },
    plan: { question: "这个说法是否成立", evidence_needed: "实验结果", query, query_source: "model",
      ...(queryEn ? { query_en: queryEn } : {}), anchors: local ? [] : [{ kind: "entity", quote: "叶膜", from: "claim", i: null, t: null }], problem: null },
  };
}

function searchOf(queries, resultsFor) {
  return { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => { queries.push(q); return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: resultsFor(q, queries.length) }; } };
}

test("single_contradict 二轮新来源摘要缺口触发正文补查并升级 strong_contradict", async () => {
  const store = seed();
  const queries = [];
  let bodyCalls = 0;
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [claim()], deferred: [], degraded: false }),
    refineSearchPlan: async () => ({ action: "stop", query: "", reason: "unused", degraded: false }),
    judgeKnowledgeStances: async ({ sources }) => {
      if (sources.some((s) => typeof s.body === "string")) {
        bodyCalls += 1;
        return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: "叶膜并不会降低轮轨摩擦系数", rationale: "正文明确否定", conflict_type: "mechanism", missing: null, evidence: "web_body" })), degraded: false, model: "fake" };
      }
      return { stances: sources.map((s) => s.url === A.url
        ? ({ source_id: s.source_id, stance: "contradict", quote: A.snippet, rationale: "摘要给出相反结论", conflict_type: "mechanism", missing: null })
        : ({ source_id: s.source_id, stance: "irrelevant", relevant: true, missing: "condition" })), degraded: false, model: "fake" };
    },
  };
  const reader = { reads: [], read: async (url) => { reader.reads.push(url); return { ok: true, url, final_url: url, bytes: 2048, published_at: "2024-02-01", fetched_at: T0, elapsed_ms: 20, paragraphs: [{ index: 0, text: PAGE_TEXT }] }; } };
  const verifier = createVerifier({ store, ai, search: searchOf(queries, (q, n) => (n === 1 ? [A] : [B])), pageReader: reader, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "leaf film friction wheel rail"]);
  assert.deepEqual(reader.reads, [B.url], "二轮新来源应进入正文补查，首轮已判反驳的来源不重复读");
  assert.equal(bodyCalls, 1);
  assert.equal(out.last_round.body_fetch.changed, 1);
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "strong_contradict");
  assert.deepEqual(verdict.assessment_counts.contradict, { tier1: 1, tier2: 1 });
  assert.equal(out.popup, 0);
});

test("常规模型预算已满时，single_contradict 不白发第二次外部检索", async () => {
  const store = seed();
  const queries = [];
  let refineCalls = 0;
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [claim()], deferred: [], degraded: false }),
    refineSearchPlan: async () => { refineCalls += 1; return { action: "stop", query: "", reason: "model_stop", degraded: false }; },
    judgeKnowledgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: A.snippet, rationale: "相反", conflict_type: "mechanism", missing: null })), degraded: false, model: "fake" }),
  };
  const verifier = createVerifier({ store, ai, search: searchOf(queries, () => [A]), strategy: "agent", planBudgets: { maxModelCallsPerRound: 2 }, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数"]);
  assert.equal(refineCalls, 0);
  assert.equal(out.last_round.requests.external, 1);
  assert.equal(out.verifications[0].assessment, "weak_contradict");
});

test("偏方语境 REFINE 正常 stop 时不强行追加中文回退查询", async () => {
  const text = "吃猪尾巴治腰椎间盘突出";
  const store = seed(text);
  const queries = [];
  const theClaim = claim({ text, query: "猪尾巴 腰椎间盘突出", queryEn: "pig tail lumbar disc", local: true });
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [theClaim], deferred: [], degraded: false }),
    refineSearchPlan: async () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }),
    judgeKnowledgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "number" })), degraded: false, model: "fake" }),
  };
  const verifier = createVerifier({ store, ai, search: searchOf(queries, () => []), strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["猪尾巴 腰椎间盘突出"], "模型正常 stop 不应被 localRemedy 强推 originalSourceQuery");
  assert.equal(out.verifications[0].assessment, "undetermined");
});
