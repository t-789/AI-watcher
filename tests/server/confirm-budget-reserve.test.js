// 反驳二阶段复核使用独立预算余量：常规模型额度耗尽仍能确认；余量耗尽如实留痕而非静默降级。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVconfirmbudget/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));

function setup(extra) {
  const claim = {
    text: "叶膜会降低轮轨摩擦系数", kind: "causal", t: 10,
    context: { entity: "叶膜", qualifiers: [], title: "落叶为何让火车打滑", lines: [] },
    plan: { question: "叶膜是否会降低轮轨摩擦系数", evidence_needed: "摩擦系数", query: "叶膜 轮轨 摩擦系数", query_source: "model",
      anchors: [{ kind: "entity", quote: "叶膜", from: "claim", i: null, t: null }], problem: null },
  };
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "落叶为何让火车打滑", desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics: [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }], value_notes: { content_type: "教程" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID, [{ t: 10, text: claim.text }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  let confirmCalls = 0;
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [claim], deferred: [], degraded: false }),
    judgeKnowledgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: "Leaf film increases wheel-rail friction in dry conditions.", rationale: "来源给出相反结论", conflict_type: "mechanism", missing: null })), degraded: false, model: "fake" }),
    confirmKnowledgeContradiction: async ({ candidates }) => { confirmCalls += 1; return { confirmations: candidates.map((c) => ({ source_id: c.source_id, confirmed: true, same_subject: true, substantive_conflict: true, quote_direct: true, reason: "同一对象存在实质冲突" })) }; },
  };
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => ({ ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "Leaf film friction study", url: "https://www.nature.com/articles/conflict-1", snippet: "Leaf film increases wheel-rail friction in dry conditions.", site: "nature.com", published_at: "2022-01-01", engines: ["bing"] },
    ] }) };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", planBudgets: extra, now: () => T0 });
  return { verifier, calls: () => confirmCalls };
}

test("常规模型预算用尽时，反驳复核仍使用独立余量完成确认", async () => {
  const { verifier, calls } = setup({ maxModelCallsPerRound: 2 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(calls(), 1, "常规模型额度 2 用满后仍应执行复核");
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "strong_contradict");
  assert.equal(out.last_round.requests.model, 3, "plan 1 + judge 1 + confirm 1（confirm 记入模型总账）");
  assert.equal(out.last_round.requests.confirm, 1);
});

test("复核独立余量本身用尽时降级并保留 confirm_skipped 诊断", async () => {
  const { verifier, calls } = setup({ maxModelCallsPerRound: 2, maxConfirmCallsPerRound: 0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(calls(), 0);
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "undetermined");
  const source = verdict.assessment_sources.find((s) => s.stance === "irrelevant");
  assert.ok(source);
  assert.equal(source.downgraded, "contradict_unconfirmed");
  assert.equal(source.prior_stance, "contradict");
  assert.equal(source.confirm_skipped, "over_budget");
});