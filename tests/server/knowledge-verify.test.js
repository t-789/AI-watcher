// Knowledge Track 双轨核验（设计 §B/C/D）：双语查询、学术 Tier1、跨语种正文补查、逐字引文、反驳二阶段复核。
import test from "node:test";
import assert from "node:assert/strict";
import { createAI, prepareClaimSources, validateClaims, validateKnowledgeStances, validatePlanClaims } from "../../src/server/ai.js";
import { validateKnowledgeQuery, queryProblem, validateRefine } from "../../src/core/verify-plan.js";
import { classifyVerificationTrack } from "../../src/core/verify-track.js";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BVknowledge001/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
const SCIENCE_META = { title: "落叶为何让火车打滑", topics: [{ t: "science", w: 0.7 }, { t: "study", w: 0.3 }], value_notes: { content_type: "教程", timeliness: "dated" } };

function systemKind(system) {
  if (system.includes("检索规划器")) return "plan";
  if (system.includes("核验对象筛选器")) return "select";
  if (system.includes("科学命题的证据比对器")) return "knowledge";
  if (system.includes("反驳票的独立复核器")) return "confirm";
  if (system.includes("来源比对器")) return "stance";
  if (system.includes("断言抽取器")) return "claims";
  return "other";
}

function seedStore({ title = SCIENCE_META.title, value_notes = SCIENCE_META.value_notes, topics = SCIENCE_META.topics } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title, url: URL1, desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics, value_notes, annotation: { status: "local", label_version: "local-13-v2" } });
  return store;
}

test("双语查询放行：knowledge 不要求中文锚点，slot 仍 lost_anchor；至少 2 个有效词", () => {
  const anchors = [{ kind: "entity", quote: "细流" }];
  assert.equal(queryProblem("meandering rivulet instability water flow", { anchors }), "lost_anchor");
  assert.equal(queryProblem("meandering rivulet instability water flow", { anchors, track: "knowledge" }), null);
  assert.equal(validateKnowledgeQuery("水龙头 视频", {}), "too_few_terms");
  assert.equal(validateKnowledgeQuery("https://example.com/a b", {}), "url_in_query");
  assert.equal(validateKnowledgeQuery("meandering 造谣 instability", {}), "banned_word");
  assert.equal(validateKnowledgeQuery("water flow", { seenQueries: ["water flow"] }), "duplicate_query");
  // 补查改写同样按 knowledge 规则校验
  const refined = validateRefine({ action: "search", query: "meandering rivulet instability" }, { anchors, track: "knowledge", seenQueries: [] });
  assert.equal(refined.action, "search");
  const slotRefine = validateRefine({ action: "search", query: "meandering rivulet instability" }, { anchors, seenQueries: [] });
  assert.equal(slotRefine.reason, "lost_anchor");
});

test("validatePlanClaims：track/proposition/query_en 透传校验，knowledge 查询无 lost_anchor，缺失可选字段不丢断言", () => {
  const text = "2006 年菲利帕凯恩用球盘摩擦试验机测量叶膜压力";
  const sources = prepareClaimSources({ title: SCIENCE_META.title, segments: [{ t: 0, text }] });
  const base = { text, kind: "causal", entity: "菲利帕凯恩", attitude: "endorsed", expression: "assertion", object_state: "resolved", query: "叶膜 摩擦 系数", anchors: [{ quote: "2006 年", kind: "year" }] };
  const out = validatePlanClaims([{ ...base, track: "knowledge", proposition: "叶膜压力会影响摩擦系数", query_en: "Philippa Cann wheel rail leaf film pressure" }], sources, [], 8, { videoMeta: SCIENCE_META, now: T0 });
  assert.equal(out.claims.length, 1);
  const claim = out.claims[0];
  assert.equal(claim.track, "knowledge");
  assert.equal(claim.proposition, "叶膜压力会影响摩擦系数");
  assert.equal(claim.plan.query_en, "Philippa Cann wheel rail leaf film pressure");
  assert.equal(claim.plan.query, "叶膜 摩擦 系数");
  assert.equal(claim.plan.query_source, "model");
  assert.equal(claim.plan.problem, null);
  // 可选字段非法只丢弃该字段，断言本身保留
  const bad = validatePlanClaims([{ ...base, track: "knowledge", proposition: "x".repeat(81), query_en: "叶膜 friction" }], sources, [], 8, { videoMeta: SCIENCE_META, now: T0 });
  assert.equal(bad.claims.length, 1);
  assert.equal(bad.claims[0].proposition, undefined);
  assert.equal(bad.claims[0].plan.query_en, undefined);
  assert.equal(bad.claims[0].track, "knowledge");
});

test("学术出版商与权威医学机构进入 Tier 1（含路径/检索页约束）", () => {
  const claim = { text: "叶膜会降低摩擦系数", context: { entity: "叶膜" } };
  const tierOf = (url, title = "Peer-reviewed article", snippet = "研究原文") => factSourceFor({ url, title, snippet }, claim, factSourceCatalog).tier;
  assert.equal(tierOf("https://pubs.rsc.org/en/content/articlelanding/2024/xx/d4xx"), 1);
  assert.equal(tierOf("https://royalsocietypublishing.org/doi/10.1098/rspa.2020.0001"), 1);
  assert.equal(tierOf("https://link.springer.com/article/10.1007/s00000"), 1);
  assert.equal(tierOf("https://pubs.acs.org/doi/10.1021/jacs.4b00001"), 1);
  assert.equal(tierOf("https://www.tandfonline.com/doi/full/10.1080/x"), 1);
  assert.equal(tierOf("https://ieeexplore.ieee.org/document/1234567"), 1);
  assert.equal(tierOf("https://www.cambridge.org/core/journals/x/article/abc"), 1);
  assert.equal(tierOf("https://pmc.ncbi.nlm.nih.gov/articles/PMC9086331/"), 1);
  assert.equal(tierOf("https://www.nhs.uk/conditions/contraception/"), 1);
  assert.equal(tierOf("https://www.who.int/news-room/fact-sheets/detail/contraception"), 1);
  assert.equal(tierOf("https://www.who.int/search?q=leaf"), 3);
  assert.equal(tierOf("https://www.bmj.com/content/385/bmj-2024-000001"), 1);
});

test("逐字引文强校验零豁免；支持方向的明确否定/悬殊数值降级；跨语种相关性与正文补查", () => {
  const source = {
    source_id: "s1", title: "Leaf film contamination and wheel-rail friction",
    snippet: "Leaf film contamination reduces friction at the wheel-rail interface. This study found leaf film is ineffective at increasing adhesion.",
    site: "nature.com", url: "https://www.nature.com/articles/s41586-022-00001-x", fact_source: { tier: 1 },
  };
  const baseOptions = {
    claimText: "叶膜会降低轮轨摩擦系数", claimQuery: "叶膜 轮轨 摩擦系数",
    claimContext: { entity: "叶膜", en_aliases: ["leaf film"], title: SCIENCE_META.title },
    queryEn: "leaf film friction wheel rail", anchors: [{ kind: "entity", quote: "叶膜" }],
  };
  const support = validateKnowledgeStances([{ source_id: "s1", stance: "support", quote: "Leaf film contamination reduces friction", rationale: "来源直接说明叶膜降低摩擦", conflict_type: null, missing: null }], [source], baseOptions)[0];
  assert.equal(support.stance, "support");
  assert.equal(support.quote, "Leaf film contamination reduces friction");
  assert.equal(support.relevant, true, "Tier 1 英文页面命中 ≥2 个英文查询实词 → relevant");
  assert.ok(support.rationale.includes("叶膜"));
  // 编造引文不在来源任何字段里 → 降级 irrelevant
  const fabricated = validateKnowledgeStances([{ source_id: "s1", stance: "support", quote: "Leaf film doubles friction" }], [source], baseOptions)[0];
  assert.equal(fabricated.stance, "irrelevant");
  assert.equal(fabricated.quote, null);
  // 支持票但引文明确否定（ineffective）→ 降级
  const negationClaim = "叶膜能有效提升轮轨摩擦系数";
  const negated = validateKnowledgeStances([{ source_id: "s1", stance: "support", quote: "leaf film is ineffective at increasing adhesion" }], [source], { ...baseOptions, claimText: negationClaim })[0];
  assert.equal(negated.stance, "irrelevant");
  assert.equal(negated.downgraded, "value_mismatch");
  // 非学术来源即使英文命中也不触发学术跨语种通道
  const blog = { ...source, url: "https://blog.example.com/leaf-film", fact_source: { tier: 3 } };
  const unrelated = validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [blog], baseOptions)[0];
  assert.notEqual(unrelated.relevant, true);
});

test("Knowledge Track 全链路：query_en 首查 + 跨语种正文补查 + 语义支持票", async () => {
  const claimText = "谢菲尔德大学 Roger Lewis 的叶膜实验降低了轮轨摩擦系数";
  const store = seedStore();
  store.upsertSegments(ID1, [{ t: 10, text: claimText }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  const queries = [];
  let knowledgeCalls = 0;
  const paragraphText = "Leaf film contamination reduces friction at the wheel-rail interface in field tests.";
  const fetchImpl = async (_, init) => {
    const body = JSON.parse(init.body);
    const kind = systemKind(body.messages[0].content);
    const user = JSON.parse(body.messages[1].content);
    if (kind === "plan") return ok({ claims: [{
      text: claimText, kind: "causal", entity: "叶膜", track: "knowledge",
      proposition: "叶膜会降低轮轨界面的摩擦系数", query: "叶膜 轮轨 摩擦系数", query_en: "Roger Lewis leaf film friction",
      question: "叶膜是否会降低轮轨摩擦系数", evidence_needed: "摩擦系数测试结果",
      anchors: [{ quote: "叶膜", kind: "entity" }], expression: "assertion", attitude: "endorsed", object_state: "resolved", role: "core_claim",
    }], deferred: [] });
    if (kind === "select") return ok({ picked: [{ i: 0, why: "核心机制" }], skipped_known: [] });
    if (kind === "knowledge") {
      knowledgeCalls += 1;
      const hasParagraph = user.sources.some((s) => typeof s.paragraph === "string");
      return ok({ stances: user.sources.map((s) => hasParagraph
        ? { source_id: s.source_id, stance: "support", quote: "Leaf film contamination reduces friction", rationale: "引文直接支持叶膜降低摩擦", conflict_type: null, missing: null }
        : { source_id: s.source_id, stance: "irrelevant", missing: "number" }) });
    }
    throw new Error("unexpected model call: " + kind);
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0 });
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => { queries.push(query); return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "Leaf film contamination and wheel-rail friction", url: "https://www.nature.com/articles/s41586-022-00001-x", snippet: "A field study of leaf films and wheel-rail friction in trains.", site: "nature.com", published_at: "2022-01-01", engines: ["bing"] },
    ] }; } };
  const paragraphList = [{ index: 0, text: paragraphText }, { index: 1, text: "Unrelated appendix text." }];
  const pageReader = { read: async (url) => ({ ok: true, url, final_url: url, bytes: 2000, published_at: "2022-01-01", fetched_at: T0, elapsed_ms: 20, paragraphs: paragraphList }) };
  const verifier = createVerifier({ store, ai, search, pageReader, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  // 有英文研究线索（Roger Lewis）且有合法 query_en → 首查直接走英文
  assert.equal(queries[0], "Roger Lewis leaf film friction");
  assert.ok(out.last_round.body_fetch.pages >= 1, "跨语种相关且 Tier 1 英文来源应触发正文补查");
  assert.equal(out.last_round.body_fetch.changed, 1);
  assert.ok(knowledgeCalls >= 2);
  const verdict = out.verifications[0];
  assert.equal(verdict.claim.track, "knowledge");
  assert.equal(verdict.assessment, "strong_support");
  assert.equal(verdict.sources[0].stance, "support");
  assert.equal(verdict.sources[0].evidence, "web_body");
  assert.equal(verdict.sources[0].basis, "cross_lang_academic");
  assert.ok(Array.isArray(out.last_round.steps));
});

test("Knowledge Track 纯中文命题：首查中文，首轮缺口二轮优先发 query_en", async () => {
  const claimText = "叶膜会降低轮轨摩擦系数";
  const store = seedStore();
  store.upsertSegments(ID1, [{ t: 10, text: claimText }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  const queries = [];
  const ai = {
    model: "fake",
    planVerification: async () => ({ claims: [{
      text: claimText, kind: "causal", track: "knowledge", proposition: "叶膜会降低轮轨摩擦系数",
      query: "叶膜 轮轨 摩擦系数", query_en: "leaf film friction wheel rail",
      question: "叶膜是否会降低摩擦", evidence_needed: "摩擦系数",
      context: { entity: "叶膜", qualifiers: [], title: SCIENCE_META.title, lines: [] },
      plan: { question: "叶膜是否会降低摩擦", evidence_needed: "摩擦系数", anchors: [{ kind: "entity", quote: "叶膜" }], query: "叶膜 轮轨 摩擦系数", query_source: "model", problem: null, query_en: "leaf film friction wheel rail" },
    }], deferred: [], degraded: false }),
  };
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => { queries.push(query); return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [] }; } };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(queries, ["叶膜 轮轨 摩擦系数", "leaf film friction wheel rail"]);
  assert.deepEqual(out.last_round.tracks, { slot: 0, knowledge: 1 });
});

test("反驳二阶段独立复核：三项未全为 true 的 contradict 票降级且不弹窗", async () => {
  const claimText = "叶膜会降低轮轨摩擦系数";
  const store = seedStore();
  store.upsertSegments(ID1, [{ t: 10, text: claimText }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  let confirmCalls = 0;
  const fetchImpl = async (_, init) => {
    const body = JSON.parse(init.body);
    const kind = systemKind(body.messages[0].content);
    if (kind === "knowledge") {
      const user = JSON.parse(body.messages[1].content);
      return ok({ stances: user.sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: "Leaf film increases wheel-rail friction", rationale: "来源给出相反结论", conflict_type: "mechanism", missing: null })) });
    }
    if (kind === "confirm") {
      confirmCalls += 1;
      const user = JSON.parse(body.messages[1].content);
      return ok({ confirmations: user.candidates.map((c) => ({ source_id: c.source_id, same_subject: true, substantive_conflict: false, quote_direct: true, reason: "属于不同工况下的合理波动" })) });
    }
    throw new Error("unexpected model call: " + kind);
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0 });
  ai.extractClaims = async () => ({ claims: [{ text: claimText, kind: "causal", context: { entity: "叶膜", qualifiers: [], title: SCIENCE_META.title, lines: [] }, plan: { query: "叶膜 摩擦", anchors: [{ kind: "entity", quote: "叶膜" }], question: "", evidence_needed: "" } }], deferred: [], degraded: false });
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => ({ ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "Leaf film friction study", url: "https://www.nature.com/articles/s41586-022-00002-x", snippet: "Leaf film increases wheel-rail friction in dry conditions.", site: "nature.com", published_at: "2022-01-01", engines: ["bing"] },
      { title: "Wheel-rail friction measurements", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9086331/", snippet: "Leaf film increases wheel-rail friction significantly.", site: "pmc.ncbi.nlm.nih.gov", published_at: "2022-02-01", engines: ["bing"] },
    ] }) };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.ok(confirmCalls >= 1, "出现 Tier 1 contradict 候选时必须触发二阶段复核");
  const verdict = out.verifications[0];
  assert.equal(verdict.assessment, "undetermined");
  for (const source of verdict.assessment_sources) {
    assert.equal(source.stance, "irrelevant");
    assert.equal(source.downgraded, "contradict_unconfirmed");
    assert.equal(source.prior_stance, "contradict");
  }
  assert.equal(out.popup, null, "未确认的反驳票不得弹窗");
});

test("confirmKnowledgeContradiction：三项全为 true 才确认；缓存键/解析稳定", async () => {
  let response = { confirmations: [{ source_id: "s1", same_subject: true, substantive_conflict: true, quote_direct: true, reason: "同一对象实质冲突" }] };
  const ai = createAI({ apiKey: "test-only", fetchImpl: async () => ok(response), now: () => T0 });
  const candidates = [{ source_id: "s1", title: "t", snippet: "s", quote: "q", rationale: "r", conflict_type: "mechanism" }];
  const first = await ai.confirmKnowledgeContradiction({ claimText: "叶膜会降低摩擦", candidates });
  assert.equal(first.confirmations[0].confirmed, true);
  const cached = await ai.confirmKnowledgeContradiction({ claimText: "叶膜会降低摩擦", candidates });
  assert.equal(cached.cached, true);
  const ai2 = createAI({ apiKey: "test-only", fetchImpl: async () => ok({ confirmations: [{ source_id: "s1", same_subject: true, substantive_conflict: true, quote_direct: false, reason: "引文只是未提及" }] }), now: () => T0 });
  const second = await ai2.confirmKnowledgeContradiction({ claimText: "叶膜会降低摩擦", candidates });
  assert.equal(second.confirmations[0].confirmed, false);
});

test("辟谣配额与画面描述：rejected 不占有效名额；画面现场描述标记 visual_scene_hint", () => {
  const lines = [];
  const raws = [];
  for (let i = 0; i < 9; i += 1) {
    const t = "谣言句子内容示例编号" + i + "事实并不成立";
    lines.push({ t: i * 2, text: t });
    raws.push({ text: t, kind: "causal", attitude: "rejected", expression: "assertion", object_state: "resolved", query: "x" });
  }
  const real = "99%的早期肺癌患者都能憋气30秒以上";
  lines.push({ t: 20, text: real });
  raws.push({ text: real, kind: "number", attitude: "endorsed", expression: "assertion", object_state: "resolved", query: real });
  const out = validateClaims(raws, prepareClaimSources({ title: "健康辟谣", segments: lines }), { limit: 8 });
  assert.equal(out.length, 1);
  assert.equal(out[0].text, real, "被批驳的谣言不占有效名额，作者纠偏结论仍能抽到");
  const visual = validateClaims([{ text: "视频中这个水龙头开的比较小", kind: "causal", entity: "水龙头", attitude: "endorsed", expression: "assertion", object_state: "resolved", query: "水龙头 流量" }], prepareClaimSources({ title: "水流", segments: [{ t: 0, text: "视频中这个水龙头开的比较小" }] }), { limit: 8 });
  assert.equal(visual[0].visual_scene_hint, true);
});

test("单候选知识断言仍进入 selectClaims，允许 picked: [] 淘汰", async () => {
  const claimText = "叶膜会降低轮轨摩擦系数";
  const store = seedStore();
  store.upsertSegments(ID1, [{ t: 10, text: claimText }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  let selectCalls = 0;
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: [{ text: claimText, kind: "causal", context: { entity: "叶膜", qualifiers: [], title: SCIENCE_META.title, lines: [] } }], deferred: [], degraded: false }),
    selectClaims: async () => { selectCalls += 1; return { picked: [], skipped_known: [], degraded: false, reasons: {} }; },
    judgeStances: async () => ({ stances: [], degraded: false, model: "fake" }),
  };
  const search = { provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }), search: async () => ({ ok: true, results: [] }) };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(selectCalls, 1);
  assert.equal(out.verifications.length, 0, "筛选器可以淘汰单条低价值/无效候选");
  assert.equal(out.last_round.claim_count, 0);
});
