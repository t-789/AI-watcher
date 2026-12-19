import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { validateStances, revalidateStanceWithJevRescue, semanticRescueConflict } from "../../src/server/ai.js";
import { aggregateFactVerification } from "../../src/core/verify.js";

// Jev 语义兜底回归：不修改既有测试与固定 fixtures，全部使用合成断言与公开事实来源域名。
const T0 = Date.parse("2026-12-17T08:00:00Z");
const VIDEO_TITLE = "某视频标题（不得进入 Jev 证据侧）";
const URL = "https://www.bilibili.com/video/BV1jevfallback/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));

function seed(store, text) {
  store.upsertItem({
    content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), title: VIDEO_TITLE,
    url: URL, desc: "", comments: [], duration_s: 300,
    topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "local", model: "local", at: 1, label_version: "x" },
  });
  store.upsertSegments(ID, [{ t: 10, t_end: 12, text }]);
  store.setCoverage({ content_id: ID, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

function sourceRow(title, url, snippet) {
  return { title, url, snippet, site: "news.cn", published_at: "2026-01-01", engines: ["bing"] };
}

// 用真实的 validateStances 复现 ai.judgeStances 的逐字校验/降级，不调用模型。
function makeAI(claim, rawStance) {
  return {
    async planVerification() {
      return { claims: [claim], deferred: [], plan_version: "1", model: "fake", cached: false, degraded: false, truncated: false };
    },
    async refineSearchPlan() {
      return { action: "stop", query: "", reason: "model_stop", degraded: false };
    },
    async judgeStances({ claim: judged, sources, anchors }) {
      const stanceFor = typeof rawStance === "function" ? rawStance : () => rawStance;
      const raw = sources.map((source) => ({ source_id: source.source_id, ...stanceFor(source) }));
      const stances = validateStances(raw, sources, {
        anchors,
        claimText: judged.comparisonText ?? judged.text,
        claimKind: judged.kind,
        claimContext: judged.context,
        claimQuery: judged.query,
        track: judged.track ?? null,
        queryEn: judged.plan?.query_en ?? null,
      });
      return { model: "fake", degraded: false, stances };
    },
  };
}

function makeSearch(results) {
  return {
    provider: "bocha", mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: { day: "2026-12-17", used: 0, limit: 100 } }),
    async search(query) {
      return { ok: true, provider: "bocha", mode: "live", query, notes: { requests: 1, from_cache: false, fetched_at: T0 }, results, alternatives: [] };
    },
  };
}

function fakeJev(noul, overrides = {}) {
  const calls = { same: [], semantic: [] };
  return {
    enabled: overrides.enabled ?? true,
    calls,
    async checkSameSubject(input) {
      calls.same.push(input);
      return { ok: true, noul };
    },
    async checkSemanticMatch(input) {
      calls.semantic.push(input);
      return { ok: true, noul };
    },
  };
}

async function runCase({ claim, rawStance, results, jev = null }) {
  const store = createStore();
  seed(store, claim.text);
  const verifier = createVerifier({ store, ai: makeAI(claim, rawStance), search: makeSearch(results), jev, now: () => T0, strategy: "agent" });
  await verifier.run(ID, { force: true, trigger: "manual" });
  const verdict = store.getVerifications(ID)[0];
  return {
    verdict,
    assessment: verdict?.assessment,
    sources: verdict?.assessment_sources ?? [],
  };
}

const CLAIM_SUBJECT = {
  text: "梁杰才已经获释", kind: "event", source: "transcript", t: 10,
  query: "梁杰才 获释",
  context: { entity: "梁杰才", qualifiers: [], title: VIDEO_TITLE, lines: [] },
  plan: {
    question: "梁杰才是否已经获释", evidence_needed: "获释结果", query: "梁杰才 获释",
    anchors: [{ quote: "梁杰才", kind: "entity", from: "claim", i: null, t: null }],
    query_source: "model", problem: null,
  },
};
const STANCE_SUBJECT = { stance: "support", quote: "15岁女嫌犯梁杰财已获释", subject: "梁杰财", diff: null };
const RESULTS_SUBJECT = [sourceRow("15岁女嫌犯梁杰财获释", "https://www.news.cn/a/1", "15岁女嫌犯梁杰财已获释")];

const CLAIM_SEMANTIC = {
  text: "张某被判处有期徒刑三年", kind: "event", source: "transcript", t: 10,
  query: "张某 判处",
  context: { entity: "张某", qualifiers: [], title: VIDEO_TITLE, lines: [] },
  plan: {
    question: "张某被判几年", evidence_needed: "刑期", query: "张某 判处",
    anchors: [{ quote: "张某", kind: "entity", from: "claim", i: null, t: null }],
    query_source: "model", problem: null,
  },
};
const STANCE_SEMANTIC = { stance: "support", quote: "张某获刑三年", subject: "张某", diff: null };
const RESULTS_SEMANTIC = [sourceRow("张某获刑三年", "https://www.news.cn/b/1", "张某获刑三年")];

const CLAIM_MODEL = {
  text: "iPhone 16 的电池容量是 3582mAh", kind: "number", source: "transcript", t: 10,
  query: "iPhone 16 电池",
  context: { entity: "iPhone 16", qualifiers: [], title: VIDEO_TITLE, lines: [] },
  plan: {
    question: "iPhone 16 电池容量", evidence_needed: "容量", query: "iPhone 16 电池",
    anchors: [
      { quote: "iPhone 16", kind: "entity", from: "claim", i: null, t: null },
      { quote: "iPhone 16", kind: "model", from: "claim", i: null, t: null },
    ],
    query_source: "model", problem: null,
  },
};
const STANCE_MODEL = { stance: "support", quote: "iPhone 16 Pro 的电池容量为 3582mAh", subject: "iPhone 16 Pro", diff: null };
const RESULTS_MODEL = [sourceRow("iPhone 16 Pro 规格", "https://www.news.cn/d/1", "iPhone 16 Pro 的电池容量为 3582mAh")];

test("兜底点 A：subject_mismatch 经 Jev 主体对齐恢复支持票，输入不带视频标题", async () => {
  const jev = fakeJev(0.97);
  const out = await runCase({ claim: CLAIM_SUBJECT, rawStance: STANCE_SUBJECT, results: RESULTS_SUBJECT, jev });
  assert.equal(out.assessment, "weak_support");
  const source = out.sources[0];
  assert.equal(source.stance, "support");
  assert.equal(source.quote, "15岁女嫌犯梁杰财已获释");
  assert.equal(source.fact_vote, true);
  assert.deepEqual(source.jev_rescue, { kind: "subject", score: 0.97 });
  assert.equal(jev.calls.same.length, 1);
  assert.equal(jev.calls.semantic.length, 0);
  const input = jev.calls.same[0];
  assert.equal(input.claimEntity, "梁杰才");
  assert.equal(input.sourceSubject, "梁杰财");
  assert.equal(input.sourceTitle, "15岁女嫌犯梁杰财获释");
  // 视频标题只属于视频主题，不得进入 Jev 证据侧（防标题自证污染）。
  assert.ok(!JSON.stringify(input).includes(VIDEO_TITLE));
  assert.ok(!Object.hasOwn(input, "videoTitle"));
});

test("兜底点 A：Jev 缺失或 noul 低于 0.85 时不恢复，原 subject_mismatch 降级保持", async () => {
  const none = await runCase({ claim: CLAIM_SUBJECT, rawStance: STANCE_SUBJECT, results: RESULTS_SUBJECT, jev: null });
  assert.equal(none.assessment, "undetermined");
  assert.equal(none.sources[0].stance, "irrelevant");
  assert.equal(none.sources[0].downgraded, "subject_mismatch");
  assert.equal(none.sources[0].jev_rescue, undefined);

  const lowJev = fakeJev(0.849);
  const low = await runCase({ claim: CLAIM_SUBJECT, rawStance: STANCE_SUBJECT, results: RESULTS_SUBJECT, jev: lowJev });
  assert.equal(low.assessment, "undetermined");
  assert.equal(low.sources[0].downgraded, "subject_mismatch");
  assert.equal(low.sources[0].jev_rescue, undefined);
  assert.equal(lowJev.calls.same.length, 1);

  const disabledJev = fakeJev(0.99, { enabled: false });
  const disabled = await runCase({ claim: CLAIM_SUBJECT, rawStance: STANCE_SUBJECT, results: RESULTS_SUBJECT, jev: disabledJev });
  assert.equal(disabled.assessment, "undetermined");
  assert.equal(disabledJev.calls.same.length, 0, "Jev 停用时不应发起调用");
});

test("兜底点 B：partial_coverage 经 Jev 语义等价恢复支持票（判刑↔获刑），输入不带视频标题", async () => {
  const jev = fakeJev(0.96);
  const out = await runCase({ claim: CLAIM_SEMANTIC, rawStance: STANCE_SEMANTIC, results: RESULTS_SEMANTIC, jev });
  assert.equal(out.assessment, "weak_support");
  const source = out.sources[0];
  assert.equal(source.stance, "support");
  assert.equal(source.quote, "张某获刑三年");
  assert.equal(source.fact_vote, true);
  assert.deepEqual(source.jev_rescue, { kind: "semantic", score: 0.96 });
  assert.equal(jev.calls.semantic.length, 1);
  assert.equal(jev.calls.same.length, 0);
  const input = jev.calls.semantic[0];
  assert.equal(input.claimText, "张某被判处有期徒刑三年");
  assert.equal(input.sourceTitle, "张某获刑三年");
  assert.ok(!JSON.stringify(input).includes(VIDEO_TITLE));

  const off = await runCase({ claim: CLAIM_SEMANTIC, rawStance: STANCE_SEMANTIC, results: RESULTS_SEMANTIC, jev: null });
  assert.equal(off.assessment, "undetermined");
  assert.equal(off.sources[0].downgraded, "partial_coverage");
});

test("硬负例：数值冲突不进入 Jev（5000 元 vs 3000 元），本地冲突检查先拦截", async () => {
  const claim = { ...CLAIM_SEMANTIC, text: "张某被判处有期徒刑三年，罚金5000元" };
  const jev = fakeJev(0.99);
  const out = await runCase({
    claim,
    rawStance: { stance: "support", quote: "张某获刑三年，罚金3000元", subject: "张某", diff: null },
    results: [sourceRow("张某获刑三年，罚金3000元", "https://www.news.cn/c/1", "张某获刑三年，罚金3000元")],
    jev,
  });
  assert.notEqual(out.assessment, "weak_support");
  assert.notEqual(out.assessment, "strong_support");
  assert.equal(jev.calls.semantic.length, 0, "存在数值冲突时不应把来源交给 Jev");
  assert.equal(out.sources[0].jev_rescue, undefined);

  // 直接验证重校验辅助：即使构造 partial_coverage 候选，硬冲突也会拒绝恢复。
  const candidate = {
    source_id: "s1", downgraded: "partial_coverage", prior_stance: "support",
    rejected_quote: "张某获刑三年，罚金3000元", subject: "张某",
  };
  const conflict = semanticRescueConflict({
    claim, source: { title: "张某获刑三年，罚金3000元", snippet: "张某获刑三年，罚金3000元" },
    anchors: [{ kind: "entity", quote: "张某" }], quote: candidate.rejected_quote, subject: "张某",
  });
  assert.ok(conflict, "数值冲突必须被本地硬检查识别");
  assert.equal(revalidateStanceWithJevRescue({
    claim, source: { source_id: "s1", title: "张某获刑三年，罚金3000元", snippet: "张某获刑三年，罚金3000元" },
    anchors: [{ kind: "entity", quote: "张某" }], candidate, kind: "semantic",
  }), null);
});

test("硬负例：同族不同型号（iPhone 16 vs iPhone 16 Pro）即使 Jev 给高分也不放行", async () => {
  const jev = fakeJev(0.99);
  const out = await runCase({ claim: CLAIM_MODEL, rawStance: STANCE_MODEL, results: RESULTS_MODEL, jev });
  assert.notEqual(out.assessment, "weak_support");
  assert.notEqual(out.assessment, "strong_support");
  assert.equal(out.sources[0].stance, "irrelevant");
  assert.equal(out.sources[0].jev_rescue, undefined);
  assert.equal(out.sources[0].downgraded, "subject_mismatch");
  assert.equal(jev.calls.same.length, 1, "应经过 Jev，但由本地型号硬校验拒绝放行");
  assert.equal(revalidateStanceWithJevRescue({
    claim: CLAIM_MODEL, source: RESULTS_MODEL[0],
    anchors: [{ kind: "entity", quote: "iPhone 16" }, { kind: "model", quote: "iPhone 16" }],
    candidate: { downgraded: "subject_mismatch", prior_stance: "support", rejected_quote: STANCE_MODEL.quote, raw_subject: "iPhone 16 Pro" },
    kind: "subject",
  }), null);
});

test("硬负例：Jev 判定低分或失败时保持原降级（否定/无关摘要不放行）", async () => {
  const jev = fakeJev(0.4);
  const out = await runCase({ claim: CLAIM_SEMANTIC, rawStance: STANCE_SEMANTIC, results: RESULTS_SEMANTIC, jev });
  assert.equal(out.assessment, "undetermined");
  assert.equal(out.sources[0].downgraded, "partial_coverage");
  assert.equal(jev.calls.semantic.length, 1);

  const failing = {
    enabled: true,
    calls: { same: 0, semantic: 0 },
    async checkSameSubject() { this.calls.same += 1; return { ok: false, reason: "timeout" }; },
    async checkSemanticMatch() { this.calls.semantic += 1; return { ok: false, reason: "timeout" }; },
  };
  const failed = await runCase({ claim: CLAIM_SUBJECT, rawStance: STANCE_SUBJECT, results: RESULTS_SUBJECT, jev: failing });
  assert.equal(failed.assessment, "undetermined");
  assert.equal(failed.sources[0].downgraded, "subject_mismatch");
  assert.equal(failed.sources[0].jev_rescue, undefined);
});

test("真实场景复现：三条二档来源（她/其/姓名）均经 Jev 主体对齐恢复，达到 strong_support", async () => {
  const claim = {
    text: "梁杰才已被准许获释", kind: "event", source: "transcript", t: 10,
    query: "梁杰才 获释",
    context: { entity: "梁杰才", qualifiers: [], title: VIDEO_TITLE, lines: [] },
    plan: {
      question: "梁杰才是否获准获释", evidence_needed: "结果", query: "梁杰才 获释",
      anchors: [{ quote: "梁杰才", kind: "entity", from: "claim", i: null, t: null }],
      query_source: "model", problem: null,
    },
  };
  const results = [
    {
      title: "梁杰财案：女嫌犯获准回家", url: "https://www.news.cn/a/1",
      snippet: "梁杰财案中15岁的女嫌犯亚娜·杰克逊被准许获释回家。她的辩护律师表示，家属已在机场等候，案件仍将继续审理。当地媒体对此进行了报道。",
      site: "news.cn", published_at: "2026-01-01", engines: ["bing"],
    },
    {
      title: "海外媒体关注亚娜·杰克逊一案进展", url: "https://www.chinanews.com.cn/a/2",
      snippet: "据当地法院文件，梁杰财案中15岁女嫌犯亚娜·杰克逊获准回家，其家人已接到通知。辩护团队认为保释条件合理，并计划下周提交新证据。",
      site: "chinanews.com.cn", published_at: "2026-01-01", engines: ["bing"],
    },
    {
      title: "案件追踪：获释决定引发讨论", url: "https://www.thepaper.cn/a/3",
      snippet: "梁杰财案中15岁女嫌犯亚娜·杰克逊被准许获释，代理律师称将关注后续程序。法律界人士分析称，该决定与量刑考量有关，社会舆论持续关注。",
      site: "thepaper.cn", published_at: "2026-01-01", engines: ["bing"],
    },
  ];
  const stanceByHost = (source) => {
    if (source.url.includes("news.cn")) {
      // “她”只出现在摘要后文、不在引文中：不再要求主体字面出现在引文。
      return { stance: "support", quote: "梁杰财案中15岁的女嫌犯亚娜·杰克逊被准许获释回家", subject: "她", diff: null };
    }
    if (source.url.includes("thepaper.cn")) {
      // “其”完全不在来源文本中。
      return { stance: "support", quote: "梁杰财案中15岁女嫌犯亚娜·杰克逊被准许获释", subject: "其", diff: null };
    }
    return { stance: "support", quote: "梁杰财案中15岁女嫌犯亚娜·杰克逊获准回家", subject: "亚娜·杰克逊", diff: null };
  };
  const jev = fakeJev(0.95);
  const out = await runCase({ claim, rawStance: stanceByHost, results, jev });
  assert.equal(out.assessment, "strong_support");
  assert.equal(out.sources.length, 3);
  assert.deepEqual(out.sources.map((s) => s.fact_vote), [true, true, true]);
  assert.deepEqual(out.sources.map((s) => s.jev_rescue?.kind), ["subject", "subject", "subject"]);
  assert.equal(jev.calls.same.length, 3);
  assert.equal(jev.calls.semantic.length, 0);
});

test("主体 → 语义链式兜底：同音主体与谓词改写同时命中时恢复支持票", async () => {
  const claim = {
    text: "梁杰才被判处有期徒刑三年", kind: "event", source: "transcript", t: 10,
    query: "梁杰才 判处",
    context: { entity: "梁杰才", qualifiers: [], title: VIDEO_TITLE, lines: [] },
    plan: {
      question: "梁杰才被判几年", evidence_needed: "刑期", query: "梁杰才 判处",
      anchors: [{ quote: "梁杰才", kind: "entity", from: "claim", i: null, t: null }],
      query_source: "model", problem: null,
    },
  };
  const jev = fakeJev(0.96);
  const out = await runCase({
    claim,
    rawStance: { stance: "support", quote: "梁杰财获刑三年", subject: "梁杰财", diff: null },
    results: [sourceRow("梁杰财获刑三年", "https://www.news.cn/b/1", "梁杰财获刑三年")],
    jev,
  });
  assert.equal(out.assessment, "weak_support");
  assert.equal(out.sources[0].stance, "support");
  assert.equal(out.sources[0].fact_vote, true);
  assert.deepEqual(out.sources[0].jev_rescue, { kind: "semantic", score: 0.96 });
  assert.equal(jev.calls.same.length, 1, "先过主体对齐");
  assert.equal(jev.calls.semantic.length, 1, "再走语义等价兜底");
});

test("复合断言 semantic 兜底后经 aggregateFactVerification 仍计为有效票（不二次剔除）", () => {
  const claim = {
    text: "甲公司关闭了海外工厂，同时取消了年度分红", kind: "event",
    context: { entity: "甲公司", qualifiers: [], title: VIDEO_TITLE, lines: [] },
    plan: { anchors: [{ quote: "甲公司", kind: "entity" }] },
  };
  const quote = "甲公司已停运境外生产基地，并决定今年不派发股息。";
  const agg = aggregateFactVerification({
    claim,
    judged: [{
      source_id: "s1", title: "甲公司停运海外工厂", url: "https://www.news.cn/c/2", snippet: quote,
      tier: 2, fact_source: { tier: 2, group: "新华社／新华网" },
      stance: "support", quote, subject: "甲公司", jev_rescue: { kind: "semantic", score: 0.96 },
    }],
    related: [], search: { ok: true }, judgeOk: true, now: T0, checkedAt: T0,
  });
  assert.equal(agg.assessment, "weak_support");
  assert.equal(agg.assessment_sources[0].stance, "support");
  assert.equal(agg.assessment_sources[0].fact_vote, true);
  assert.equal(agg.assessment_sources[0].fact_exclusion, undefined);
  assert.deepEqual(agg.assessment_sources[0].jev_rescue, { kind: "semantic", score: 0.96 });
});

test("语义兜底恢复的 targetAttainment 缺口不再被聚合二次剔除（端到端 fact_vote）", async () => {
  const claim = {
    text: "甲公司提前完成年度预算目标", kind: "event", source: "transcript", t: 10,
    query: "甲公司 年度预算目标",
    context: { entity: "甲公司", qualifiers: [], title: VIDEO_TITLE, lines: [] },
    plan: {
      question: "甲公司是否完成预算目标", evidence_needed: "目标达成", query: "甲公司 年度预算目标",
      anchors: [{ quote: "甲公司", kind: "entity", from: "claim", i: null, t: null }],
      query_source: "model", problem: null,
    },
  };
  const quote = "甲公司今年实现营收增长，市场表现稳健。";
  const jev = fakeJev(0.96);
  const out = await runCase({
    claim,
    rawStance: { stance: "support", quote, subject: "甲公司", diff: null },
    results: [sourceRow("甲公司年度观察", "https://www.news.cn/c/1", quote)],
    jev,
  });
  assert.equal(out.assessment, "weak_support");
  assert.equal(out.sources[0].jev_rescue?.kind, "semantic");
  assert.equal(out.sources[0].fact_vote, true);
  assert.equal(out.sources[0].fact_exclusion, undefined);
  assert.equal(jev.calls.semantic.length, 1);
});

test("硬负例：代词主体 + 引文含同族另一型号（该机 / iPhone 16 Pro）不放行", async () => {
  const jev = fakeJev(0.99);
  const out = await runCase({
    claim: CLAIM_MODEL,
    rawStance: { stance: "support", quote: "iPhone 16 Pro 的电池容量为 3582mAh", subject: "该机", diff: null },
    results: RESULTS_MODEL,
    jev,
  });
  assert.notEqual(out.assessment, "weak_support");
  assert.notEqual(out.assessment, "strong_support");
  assert.equal(out.sources[0].stance, "irrelevant");
  assert.equal(out.sources[0].jev_rescue, undefined);
  assert.equal(out.sources[0].downgraded, "subject_mismatch");
  assert.equal(jev.calls.same.length, 1, "Jev 被调用，但本地引文同族型号校验拒绝放行");
});

test("semantic 重校验不跳过无主体时的数值/量词绑定防线", () => {
  const claim = {
    text: "2024年销量增长50%", kind: "number",
    context: { title: VIDEO_TITLE, qualifiers: [], lines: [] },
    plan: { anchors: [{ quote: "2024年", kind: "year" }, { quote: "销量增长50%", kind: "condition" }] },
  };
  const source = { source_id: "s1", title: "销量观察", snippet: "销量增长50%", url: "https://www.news.cn/e/1" };
  const candidate = {
    downgraded: "partial_coverage", prior_stance: "support",
    rejected_quote: "销量增长50%",
  };
  assert.equal(revalidateStanceWithJevRescue({ claim, source, anchors: claim.plan.anchors, candidate, kind: "semantic" }), null);
});
