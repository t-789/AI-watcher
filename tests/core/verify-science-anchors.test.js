import test from "node:test";
import assert from "node:assert/strict";
import { buildPlan, lostAnchors, originalSourceQuery } from "../../src/core/verify-plan.js";
import { FETCH } from "../../src/core/constants.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createAI } from "../../src/server/ai.js";
import { validateStances } from "../../src/server/ai.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";

const INPUT = { claimText: "23亿多年前 地球发生了大氧化事件", title: "大氧化事件", desc: "", neighbors: [] };

test("buildPlan：非公历年份/时长降级为软锚点，具体四位年份保持 year", () => {
  const soft = buildPlan({ query: "大氧化事件 23亿多年前", anchors: [{ quote: "23亿多年前", kind: "year" }, { quote: "大氧化事件", kind: "entity" }] }, INPUT);
  assert.equal(soft.anchors.find((a) => a.quote === "23亿多年前").kind, "condition");
  assert.equal(soft.anchors.find((a) => a.quote === "大氧化事件").kind, "entity");
  assert.deepEqual(lostAnchors("大氧化事件 研究", soft.anchors), [], "降级后的时间锚点不再阻断二轮改写");
  for (const quote of ["300年前", "100年", "上世纪", "几万年前"]) {
    const plan = buildPlan({ query: "测试", anchors: [{ quote, kind: "year" }] }, { claimText: quote + "发生了某事", title: "", desc: "", neighbors: [] });
    assert.equal(plan.anchors[0].kind, "condition", quote);
  }
  const hard = buildPlan({ query: "2024年 大氧化事件", anchors: [{ quote: "2024年", kind: "year" }] }, { claimText: "2024年 大氧化事件", title: "", desc: "", neighbors: [] });
  assert.equal(hard.anchors[0].kind, "year");
  const resolved = buildPlan({ query: "2024年 大氧化事件", anchors: [{ quote: "24年", kind: "year", resolved: "2024年" }] }, { claimText: "24年 大氧化事件", title: "", desc: "", neighbors: [] });
  assert.equal(resolved.anchors[0].kind, "year");
  assert.equal(resolved.anchors[0].resolved, "2024年");
});

test("buildPlan：带描述结构的过长 entity 从句降级为 condition，机构全称保留 entity", () => {
  const long = "人类胚胎发育的最早阶段";
  const plan = buildPlan({ query: "人类胚胎 细胞分化", anchors: [{ quote: long, kind: "entity" }] }, { claimText: long + " 在受精后两周内完成", title: "", desc: "", neighbors: [] });
  assert.equal(plan.anchors[0].kind, "condition");
  assert.deepEqual(lostAnchors("人类胚胎 细胞分化", plan.anchors), []);
  const org = "中国科学院古生物研究所的早期";
  const orgPlan = buildPlan({ query: "中国科学院古生物研究所", anchors: [{ quote: org, kind: "entity" }] }, { claimText: org + " 参与了这项研究", title: "", desc: "", neighbors: [] });
  assert.equal(orgPlan.anchors[0].kind, "entity");
});

test("originalSourceQuery：科普按语义用 研究/原理/机制，不再拼教材或官方公告", () => {
  const science = [{ t: "science", w: 1 }];
  const research = originalSourceQuery("中心硅藻 起源", { kind: "quote" }, { topics: science, timeless: true });
  assert.ok(research.endsWith("研究"), research);
  assert.ok(!research.includes("官方公告"));
  assert.ok(!research.includes("教材"));
  const principle = originalSourceQuery("中心硅藻 量子隧穿原理", { kind: "quote" }, { topics: science, timeless: true });
  assert.ok(principle.endsWith("原理"), principle);
  const mechanism = originalSourceQuery("中心硅藻 代谢机制", { kind: "quote" }, { topics: science, timeless: true });
  assert.ok(mechanism.endsWith("机制"), mechanism);
  const eventQuery = originalSourceQuery("某事件 发生", { kind: "event" }, { topics: [] });
  assert.ok(eventQuery.endsWith("官方公告"));
});

test("originalSourceQuery：timeless 优先用简短英文学名回退，口语短语不拼进检索词", () => {
  const english = originalSourceQuery("中心硅藻 中心硅藻", { kind: "quote" }, { topics: [{ t: "science", w: 1 }], timeless: true, englishTerms: ["Centric diatoms", "origin", "evolution", "silica", "cell wall", "extra"] });
  assert.equal(english, "Centric diatoms origin evolution silica", "最多 5 词");
  const cleaned = originalSourceQuery("搞笑诺贝尔奖 就颁给了这四个人", { kind: "event" }, { topics: [{ t: "science", w: 1 }], timeless: true });
  assert.ok(!cleaned.includes("就颁给了这四个人"), cleaned);
  assert.ok(cleaned.includes("搞笑诺贝尔奖"), cleaned);
  assert.ok(cleaned.endsWith("研究"), cleaned);
});

const T0 = Date.parse("2026-12-17T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVtestscience/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));
const CLAIM = {
  text: "中心硅藻起源于约23亿年前的大氧化事件时期",
  kind: "quote", t: 0, query: "中心硅藻 大氧化事件 起源",
  context: { entity: "中心硅藻", qualifiers: [], title: "中心硅藻的起源", lines: [] },
};
const SEARCH_RESULT = {
  title: "中心硅藻 大氧化事件 研究进展", url: "https://www.nature.com/articles/test-origin",
  snippet: "中心硅藻起源与大氧化事件研究", site: "nature.com", published_at: "2022-01-01",
};

function fakeSearch(results = [SEARCH_RESULT]) {
  return { provider: "fake", mode: "live", providerNames: ["fake"], status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results }) };
}
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

function routedAI(claims, summary) {
  const fetchImpl = async (_, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    return ok(summary(payload.sources));
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0 });
  ai.extractClaims = async () => ({ claims, degraded: false });
  return ai;
}

test("正文补查失败页不消耗有效页预算：pages 为 0，attempts 如实记，且可顺延下一候选", async () => {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "中心硅藻的起源",
    origin: "synthetic", topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }], value_notes: { content_type: "资讯" },
    annotation: { status: "local", label_version: "local-13-v2" }, comments: [], duration_s: 300 });
  store.upsertSegments(ID, [{ t: 0, text: CLAIM.text }]);
  const ai = routedAI([CLAIM], (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }));
  const reads = [];
  const reader = { read: async (url) => { reads.push(url); return { ok: false, reason: "blocked", url, elapsed_ms: 3 }; } };
  const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  const ledger = out.last_round.body_fetch;
  assert.equal(ledger.enabled, true);
  assert.ok(reads.length >= 1, "确有正文读取尝试");
  assert.equal(ledger.pages, 0, "失败页不占有效页预算");
  assert.ok(ledger.attempts >= 1, "尝试次数如实记录");
  assert.ok(ledger.attempts <= FETCH.maxAttemptsPerRound);
  assert.equal(ledger.items[0].outcome, "fetch_failed");
  assert.equal(ledger.limit_pages, FETCH.maxPagesPerRound);
});


test("validateStances：中文 entity + en_aliases 命中 Tier1 英文论文记 cross_lang_academic，非学术来源不放行", () => {
  const claimContext = { entity: "中心硅藻", en_aliases: ["Centric diatoms"] };
  const source = {
    source_id: "s1", title: "The origin of centric diatoms",
    snippet: "Centric diatoms diversified during the Great Oxidation Event.", site: "nature.com",
    fact_source: { tier: 1, science_ref: true },
  };
  const raw = [{ source_id: "s1", stance: "support", subject: "Centric diatoms", quote: "Centric diatoms diversified during the Great Oxidation Event" }];
  const options = { anchors: [{ kind: "entity", quote: "中心硅藻" }], claimText: "中心硅藻在大氧化事件后繁盛", claimContext };
  const [vote] = validateStances(raw, [source], options);
  assert.equal(vote.stance, "support");
  assert.equal(vote.basis, "cross_lang_academic");
  const [blocked] = validateStances(raw, [{ ...source, fact_source: { tier: 2 } }], options);
  assert.equal(blocked.stance, "irrelevant");
  assert.equal(blocked.downgraded, "subject_mismatch");
});

const T0_LATIN = Date.parse("2026-12-17T08:00:00Z");
const URL_LATIN = "https://www.bilibili.com/video/BVtestscience2/";
const ID_LATIN = contentIdFor("bilibili", canonicalizeUrl(URL_LATIN));
const CLAIM_LATIN = {
  text: "中心硅藻利用硅酸盐构建细胞壁", kind: "quote", t: 0, query: "centric diatoms silica cell wall",
  context: { entity: "中心硅藻", en_aliases: ["Centric diatoms"], qualifiers: [], title: "中心硅藻的起源", lines: [] },
  plan: { question: "How do centric diatoms build their silica cell walls?", evidence_needed: "silica cell wall",
    anchors: [{ kind: "entity", quote: "中心硅藻" }], query: "centric diatoms silica cell wall" },
};
const RESULT_LATIN = {
  title: "Silica cell wall formation in centric diatoms", url: "https://www.nature.com/articles/s41586-022-00001-x",
  snippet: "A study of centric diatoms and their silica walls.", site: "nature.com", published_at: "2022-01-01",
};

test("bodyLocator 英文关键词命中：英文段落被定位并送正文复判，跨语言通道记 cause", async () => {
  const store = createStore();
  store.upsertItem({ content_id: ID_LATIN, platform: "bilibili", canonical_key: canonicalizeUrl(URL_LATIN), url: URL_LATIN,
    title: "中心硅藻的起源", origin: "synthetic", topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }],
    value_notes: { content_type: "资讯" }, annotation: { status: "local", label_version: "local-13-v2" },
    comments: [], duration_s: 300 });
  store.upsertSegments(ID_LATIN, [{ t: 0, text: CLAIM_LATIN.text }]);
  const fetchImpl = async (_, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    const hasBody = payload.sources.some((s) => typeof s.paragraph === "string");
    if (!hasBody) return ok({ stances: payload.sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) });
    return ok({ stances: payload.sources.map((s) => ({ source_id: s.source_id, stance: "support", subject: "Centric diatoms", quote: "Centric diatoms build silica cell walls from silicic acid" })) });
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0_LATIN });
  ai.extractClaims = async () => ({ claims: [CLAIM_LATIN], degraded: false });
  const search = { provider: "fake", mode: "live", providerNames: ["fake"],
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0_LATIN, dropped: {}, requests: 1 }, results: [RESULT_LATIN] }) };
  const paragraphs = [
    { index: 0, text: "Introduction: Centric diatoms build silica cell walls from silicic acid in the ocean." },
    { index: 1, text: "Solutions in unrelated fields are not discussed here." },
  ];
  const reader = { read: async (url) => ({ ok: true, url, final_url: url, bytes: 2000, published_at: "2022-01-01", fetched_at: T0_LATIN, elapsed_ms: 30, paragraphs }) };
  const verifier = createVerifier({ store, ai, search, pageReader: reader, now: () => T0_LATIN });
  const out = await verifier.run(ID_LATIN, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  const ledger = out.last_round.body_fetch;
  assert.equal(ledger.enabled, true);
  assert.ok(ledger.pages >= 1, "有效页计入预算");
  assert.equal(ledger.items[0].paragraph_index, 0, "英文字段被 bodyLocator 定位到第 0 段");
  assert.equal(ledger.changed, 1, "英文正文引文被采信为 web_body 证据");
  const source = store.getVerifications(ID_LATIN)[0].sources[0];
  assert.equal(source.stance, "support");
  assert.equal(source.evidence, "web_body");
  assert.equal(source.basis, "cross_lang_academic");
});