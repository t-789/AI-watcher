import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { isTimelessAcademicClaim } from "../../src/core/verify.js";

const T0 = Date.parse("2026-12-17T08:00:00Z");
const URL = "https://www.bilibili.com/video/BV1homophone/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));

function seed(store) {
  store.upsertItem({
    content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), title: "有性生殖起源综述",
    url: URL, desc: "", comments: [], duration_s: 300,
    topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(ID, [{ t: 10, t_end: 12, text: "穆勒吉伦是一种演化机制" }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const claim = {
  text: "穆勒吉伦是一种演化机制", kind: "quote", source: "transcript", t: 10,
  query: "穆勒吉伦 演化机制",
  context: { entity: "穆勒吉伦", qualifiers: [], title: "有性生殖起源综述", lines: [] },
  plan: {
    question: "穆勒吉伦是一种什么样的演化机制", evidence_needed: "机制定义", query: "穆勒吉伦 演化机制",
    anchors: [{ quote: "穆勒吉伦", kind: "entity", from: "claim", i: null, t: null }],
    query_source: "model", problem: null,
  },
};

const R = (title, url, snippet, site) => ({ title, url, snippet, site, published_at: "2026-01-01", engines: ["bing"] });

function fakeAI(options = {}) {
  const calls = { refines: [] };
  return {
    calls,
    async planVerification() {
      return { claims: [claim], deferred: [], plan_version: "1", model: "fake", cached: false, degraded: false, truncated: false };
    },
    async refineSearchPlan(input) {
      calls.refines.push({ gap: input.gap, allowHomophone: input.allow_homophone_correction === true, verifiedAliases: input.verified_entity_aliases ?? null, query: input.claim?.query });
      return options.refine ? options.refine(input) : { action: "stop", query: "", reason: "model_stop", degraded: false };
    },
    async judgeStances({ claim: judgedClaim, sources }) {
      return {
        model: "fake", degraded: false,
        stances: sources.map((source) => ({
          source_id: source.source_id, stance: "support", quote: "穆勒棘轮是一种演化机制。", subject: "穆勒棘轮", diff: null,
        })),
      };
    },
  };
}

function fakeSearch(handler) {
  const queries = [];
  return {
    queries, provider: "bocha", mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: { day: "2026-12-17", used: queries.length, limit: 100 } }),
    async search(query, opts = {}) { queries.push(query); return handler(query, queries.length); },
  };
}

const empty = (query) => ({ ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 }, results: [], alternatives: [] });
const twoSources = (query) => ({
  ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 },
  results: [
    R("穆勒棘轮：一种演化机制", "https://www.news.cn/a/1", "穆勒棘轮是一种演化机制。", "news.cn"),
    R("穆勒棘轮 专题", "https://www.xinhuanet.com/a/2", "穆勒棘轮是一种演化机制。", "xinhuanet.com"),
  ],
  alternatives: [],
});

async function run({ refine, searchHandler = empty } = {}) {
  const store = createStore();
  seed(store);
  const ai = fakeAI({ refine });
  const search = fakeSearch((query, n) => (n === 1 ? searchHandler(query, n) : twoSources(query)));
  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "agent" });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  return { store, ai, search, out };
}

test("no_sources 触发同音兜底：不改写原句，二轮绑定并通过同音通道封顶 weak_support", async () => {
  const h = await run({
    refine: () => ({ action: "search", query: "穆勒棘轮 演化机制", reason: "同音字", homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" }, degraded: false }),
  });
  assert.equal(h.ai.calls.refines.length, 1);
  assert.equal(h.ai.calls.refines[0].allowHomophone, true);
  assert.equal(h.search.queries[1], "穆勒棘轮 演化机制");
  const verdict = h.store.getVerifications(ID)[0];
  assert.equal(verdict.claim.text, "穆勒吉伦是一种演化机制", "原句不得被改写");
  assert.deepEqual(verdict.claim.context.homophone_correction, { original: "穆勒吉伦", corrected: "穆勒棘轮" });
  assert.equal(verdict.assessment, "weak_support");
  assert.equal(verdict.standard_popup_suppressed, true);
  assert.deepEqual(verdict.homophone_correction, { original: "穆勒吉伦", corrected: "穆勒棘轮" });
});

test("首轮结果已出现原中文专名时不触发同音兜底", async () => {
  const lowTier = (query) => ({
    ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 },
    results: [R("穆勒吉伦 是什么", "https://zhidao.example.com/a/1", "穆勒吉伦是一种演化机制吗", "zhidao.example.com")],
    alternatives: [],
  });
  const h = await run({
    searchHandler: lowTier,
    refine: () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }),
  });
  assert.equal(h.ai.calls.refines.length, 1);
  assert.equal(h.ai.calls.refines[0].gap, "low_tier_only");
  assert.equal(h.ai.calls.refines[0].allowHomophone, false);
});

test("原专名零命中的 low_tier_only 也触发同音兜底", async () => {
  const unrelatedLowTier = (query) => ({
    ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 },
    results: [R("演化机制 相关讨论", "https://zhidao.example.com/a/2", "这是一些无关的低档讨论", "zhidao.example.com")],
    alternatives: [],
  });
  const h = await run({
    searchHandler: unrelatedLowTier,
    refine: () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }),
  });
  assert.equal(h.ai.calls.refines[0].gap, "low_tier_only");
  assert.equal(h.ai.calls.refines[0].allowHomophone, true);
});

test("科普视频的 videoMeta 经 runPipeline 进入非时效判定", () => {
  const store = createStore();
  seed(store);
  const item = store.getItem(ID);
  const meta = { title: item.title, topics: item.topics, value_notes: item.value_notes };
  assert.equal(isTimelessAcademicClaim(claim, meta, T0), true);
});

test("非时效科普 low_tier_only 且百科原文含英文学名时启用英文二轮并写入上下文别名", async () => {
  const englishClaim = {
    text: "中心硅藻的细胞分裂产生精子", kind: "quote", source: "transcript", t: 10,
    query: "中心硅藻 细胞分裂 精子",
    context: { entity: "中心硅藻", qualifiers: [], title: "有性生殖起源综述", lines: [] },
    plan: {
      question: "中心硅藻的细胞分裂会产生什么", evidence_needed: "定义与机制", query: "中心硅藻 细胞分裂 精子",
      anchors: [{ quote: "中心硅藻", kind: "entity", from: "claim", i: null, t: null }],
      query_source: "model", problem: null,
    },
  };
  const store = createStore();
  seed(store);
  let refineInput = null;
  const ai = {
    async planVerification() {
      return { claims: [englishClaim], deferred: [], plan_version: "1", model: "fake", cached: false, degraded: false, truncated: false };
    },
    async refineSearchPlan(input) {
      refineInput = input;
      return { action: "search", query: "Centric diatoms mitosis", reason: "英文学名", degraded: false };
    },
    async judgeStances({ sources }) {
      return { model: "fake", degraded: false, stances: sources.map((source) => ({
        source_id: source.source_id, stance: "support", quote: source.snippet, subject: "Centric diatoms", diff: null,
      })) };
    },
  };
  const queries = [];
  const search = {
    provider: "bocha", mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: { day: "2026-12-17", used: queries.length, limit: 100 } }),
    async search(query) {
      queries.push(query);
      if (queries.length === 1) {
        return { ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 },
          results: [R("中心硅藻（Centric diatoms）是什么", "https://baike.baidu.com/item/中心硅藻", "中心硅藻（Centric diatoms）是一类硅藻。", "baike.baidu.com")],
          alternatives: [] };
      }
      return { ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 },
        results: [
          R("Centric diatoms reproduction", "https://www.news.cn/en/1", "Centric diatoms reproduce by mitosis.", "news.cn"),
          R("Centric diatoms", "https://www.xinhuanet.com/en/2", "Centric diatoms reproduce by mitosis.", "xinhuanet.com"),
        ],
        alternatives: [] };
    },
  };
  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "agent" });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.status, "done");
  assert.ok(refineInput, "应进入补查规划");
  assert.equal(refineInput.allow_homophone_correction, undefined, "英文学名轮次与同音兜底互斥");
  assert.deepEqual(refineInput.verified_entity_aliases, { 中心硅藻: ["Centric diatoms"] });
  assert.ok(refineInput.claim.context.aliases.includes("Centric diatoms"));
  assert.equal(queries[1], "Centric diatoms mitosis");
  const verdict = store.getVerifications(ID)[0];
  assert.equal(verdict.claim.text, "中心硅藻的细胞分裂产生精子", "原句不得被改写");
  assert.ok(verdict.claim.context.aliases.includes("Centric diatoms"));
});
