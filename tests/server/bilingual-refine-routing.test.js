// 双语二轮路由：query_en 作为候选交给 REFINE 选择；中文偏方/民俗拒绝纯英文改写并回退中文。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createAI, refineCacheKey } from "../../src/server/ai.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVbilingualroute/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));

function seed(text) {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "健康说法核验", desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics: [{ t: "science", w: 0.5 }, { t: "life", w: 0.5 }], value_notes: { content_type: "教程" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, [{ t: 10, text }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  return store;
}

function claim(text, query, queryEn) {
  return {
    text, kind: "causal", t: 10,
    context: { entity: text.includes("咖啡") ? "咖啡" : "猪尾巴", qualifiers: [], title: "健康说法核验", lines: [] },
    plan: { question: "这个说法是否成立", evidence_needed: "权威医学资料", query, query_source: "model",
      ...(queryEn ? { query_en: queryEn } : {}), anchors: [], problem: null },
  };
}

function runCase({ text, query, queryEn, refineResult }) {
  const store = seed(text);
  const queries = [];
  const refineInputs = [];
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [claim(text, query, queryEn)], deferred: [], degraded: false }),
    refineSearchPlan: async (input) => { refineInputs.push(input); return refineResult; },
    judgeKnowledgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "number" })), degraded: false, model: "fake" }),
  };
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => { queries.push(q); return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [] }; } };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  return verifier.run(ID, { force: true, trigger: "manual" }).then((out) => ({ out, queries, refineInputs }));
}

test("国际医学常识型断言：REFINE 收到 query_en_candidate 并可采用英文证伪查询", async () => {
  const { out, queries, refineInputs } = await runCase({
    text: "长期喝咖啡致癌", query: "咖啡 致癌", queryEn: "coffee cancer evidence",
    refineResult: { action: "search", query: "coffee cancer myth evidence", degraded: false },
  });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(refineInputs.length, 1);
  assert.equal(refineInputs[0].query_en_candidate, "coffee cancer evidence");
  assert.deepEqual(queries, ["咖啡 致癌", "coffee cancer myth evidence"]);
  const verdict = out.verifications[0];
  assert.equal(verdict.search_notes.refine.mode, "refine_en");
  assert.equal(verdict.search_notes.refine.knowledge_query_en, undefined, "不是兜底，是模型选择的英文改写");
});

test("中文偏方/食疗语境：模型给出纯英文改写时拒绝，回退中文查询", async () => {
  const { out, queries, refineInputs } = await runCase({
    text: "吃猪尾巴治腰椎间盘突出", query: "猪尾巴 腰椎间盘突出", queryEn: "pig tail lumbar disc",
    refineResult: { action: "search", query: "pig tail lumbar disc myth", degraded: false },
  });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(refineInputs.length, 1);
  assert.equal(refineInputs[0].query_en_candidate, undefined, "偏方语境不把英文候选交给改写器");
  assert.equal(queries.length, 2);
  assert.ok(/[\u3400-\u9fff]/.test(queries[1]), "第二轮必须是中文查询");
  assert.ok(queries[1].includes("猪尾巴"));
  const verdict = out.verifications[0];
  assert.equal(verdict.search_notes.refine.mode, "fallback");
  assert.equal(verdict.search_notes.refine.query, queries[1]);
});

test("中文偏方/食疗语境：模型给出中文证伪查询时正常采用", async () => {
  const { out, queries } = await runCase({
    text: "吃猪尾巴治腰椎间盘突出", query: "猪尾巴 腰椎间盘突出", queryEn: "pig tail lumbar disc",
    refineResult: { action: "search", query: "猪尾巴 腰椎间盘突出 辟谣", degraded: false },
  });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["猪尾巴 腰椎间盘突出", "猪尾巴 腰椎间盘突出 辟谣"]);
  assert.equal(out.verifications[0].search_notes.refine.mode, "refine_zh");
});

test("refineCacheKey 包含 query_en_candidate：候选变化不会命中旧改写缓存", () => {
  const base = { claim: { text: "长期喝咖啡致癌", kind: "causal", context: null }, plan: { anchors: [] }, gap: "no_sources", missing: [], asked: [], sources: [], leads: [] };
  assert.notEqual(refineCacheKey({ ...base, queryEnCandidate: "coffee cancer evidence" }), refineCacheKey({ ...base, queryEnCandidate: null }));
});