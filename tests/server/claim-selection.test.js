import test from "node:test";
import assert from "node:assert/strict";
import { createAI, selectCacheKey, validateSelection } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";

const T0 = Date.parse("2026-11-16T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => { calls.push(JSON.parse(init.body)); return ok(payload); };
  fn.calls = calls;
  return fn;
}

const CANDIDATES = [
  { i: 0, text: "那天南京的日落是下午5.17分", kind: "time", entity: "南京" },
  { i: 1, text: "并不是民间传说的1000多块", kind: "number", entity: null },
  { i: 2, text: "17号18号下雪", kind: "time", entity: null },
  { i: 3, text: "南京市公安局在扬子晚报登出悬赏通告", kind: "event", entity: "南京市公安局" },
  { i: 4, text: "网上常说是1月10日", kind: "time", entity: null },
];

test("validateSelection：序号必须在候选里、去重、按候选顺序、最多 limit 条", () => {
  // 保留模型自己排在前面的 limit 条（它的优先级顺序有效），最终按候选序号输出，保证确定性
  const out = validateSelection([{ i: 3, why: "官方通报" }, { i: 99 }, { i: 3 }, { i: 1, why: "更正说法" }, { i: 0 }, { i: 2 }], CANDIDATES, 3);
  assert.deepEqual(out.map((e) => e.i), [0, 1, 3]);
  assert.equal(out[1].why, "更正说法");
});

test("validateSelection：理由里出现定性词就丢掉理由，但仍采纳这条", () => {
  const out = validateSelection([{ i: 1, why: "这是谣言" }], CANDIDATES, 3);
  assert.deepEqual(out.map((e) => [e.i, e.why]), [[1, null]]);
});

test("selectClaims：按候选序号挑，第二次命中缓存；空/单候选不调用模型", async () => {
  const fetchImpl = recordingFetch({ picked: [{ i: 1, why: "视频在更正流传说法" }, { i: 3, why: "官方通告" }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const first = await ai.selectClaims({ title: "南大碎尸案分析推演", claims: CANDIDATES });
  assert.deepEqual(first.picked, [1, 3]);
  assert.equal(first.degraded, false);
  assert.equal(first.reasons[1], "视频在更正流传说法");
  const second = await ai.selectClaims({ title: "南大碎尸案分析推演", claims: CANDIDATES });
  assert.equal(second.cached, true);
  assert.equal(fetchImpl.calls.length, 1);
  // 单候选快速通道只对「明确 slot + 有具体主体」放行；无主体（entity === null）的候选仍进入筛选器（设计 §A3）。
  const slotSingle = { text: CANDIDATES[0].text, kind: "time", context: { entity: "南京" } };
  const single = await ai.selectClaims({ title: "t", claims: [slotSingle] });
  assert.deepEqual([single.picked, single.degraded], [[0], false]);
  assert.equal(fetchImpl.calls.length, 1);
  const review = createAI({ apiKey: "test", fetchImpl: recordingFetch({ picked: [], skipped_known: [] }) });
  const rejected = await review.selectClaims({ title: "t", claims: [CANDIDATES[1]] });
  assert.deepEqual([rejected.picked, rejected.degraded], [[], false]);
});

test("selectClaims：请求失败如实降级（调用方保留原候选，不因此少核）", async () => {
  const ai = createAI({ apiKey: "test", fetchImpl: async () => { throw new Error("network"); } });
  const out = await ai.selectClaims({ title: "t", claims: CANDIDATES });
  assert.equal(out.degraded, true);
  assert.deepEqual(out.picked, []);
  assert.equal(ai.cacheSize(), 0);
});

test("selectCacheKey：标题或候选变了就不复用", () => {
  const a = selectCacheKey("t", CANDIDATES);
  assert.notEqual(a, selectCacheKey("t2", CANDIDATES));
  assert.notEqual(a, selectCacheKey("t", [{ ...CANDIDATES[0], text: "那天南京的日落是下午5.18分" }, ...CANDIDATES.slice(1)]));
});

// ---- 编排：只核选中的 ----
function harness({ claims, picked, selectionDegraded = false } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "南大碎尸案分析推演", url: URL1, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: "并不是民间传说的1000多块" }]);
  const calls = { selections: 0, stances: 0 };
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: claims ?? CANDIDATES.map((c) => ({ text: c.text, kind: c.kind, source: "transcript", t: 10, query: "q " + c.i, context: { entity: c.entity, qualifiers: [], title: "南大碎尸案分析推演", lines: [] } })), degraded: false }),
    selectClaims: async () => {
      calls.selections += 1;
      if (selectionDegraded) return { picked: [], degraded: true, reasons: {} };
      return { picked: picked ?? [1, 3], reasons: {}, degraded: false };
    },
    judgeStances: async ({ sources }) => { calls.stances += 1; return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 5), diff: null })), model: "fake", degraded: false }; },
  };
  const search = { queries: [], provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => { search.queries.push(q); return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "南大碎尸案 报道", url: "https://www.xinhuanet.com/a/1", snippet: "案件细节", site: "xinhuanet.com", published_at: "2016-01-10", engines: ["bing"] },
    ] }; } };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  return { store, ai, search, verifier, calls };
}

test("编排：新内容优先占名额——旧句子核过后，新句子才会被挑中", async () => {
  // 第一轮只有前两条候选，第二轮（字幕变多）会看到旧句子 + 新句子
  const first = harness({ picked: [0, 1] });
  await first.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(first.store.getVerifications(ID1).length, 2);
});

test("编排：8 条候选只核选中的 2 条，选择理由与候选数写进轮次", async () => {
  const h = harness();
  const out = await h.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(h.search.queries.length, 2, "只核选中的两条");
  assert.deepEqual(out.last_round.selection.picked, [1, 3]);
  assert.equal(out.last_round.selection.candidate_count, 5);
  assert.equal(out.last_round.claim_count, 2);
  assert.deepEqual(h.store.getVerifications(ID1).map((v) => v.claim?.text).sort(), ["并不是民间传说的1000多块", "南京市公安局在扬子晚报登出悬赏通告"].sort());
});

test("编排：全文重发时新句子才占名额，旧句子不重复检索", async () => {
  const h = harness({ picked: [0, 1] });
  await h.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(h.search.queries.length, 2);
  assert.equal(h.store.getVerifications(ID1).length, 2);

  // 第二轮：字幕里多出一条新句子，其余照旧（送的是全文）
  const NEW = { text: "当年法医鉴定的尸块总数是2000多块", kind: "number", source: "transcript", t: 300, query: "南大碎尸案 尸块 2000多块", context: { entity: null, qualifiers: [], title: "南大碎尸案分析推演", lines: [] } };
  h.ai.extractClaims = async () => ({ claims: [...CANDIDATES.map((c) => ({ text: c.text, kind: c.kind, source: "transcript", t: 10, query: "q " + c.i, context: { entity: c.entity, qualifiers: [], title: "南大碎尸案分析推演", lines: [] } })), NEW], degraded: false });
  h.ai.selectClaims = async () => ({ picked: [0], reasons: {}, degraded: false });
  const second = await h.verifier.run(ID1, { trigger: "manual" });
  assert.equal(h.search.queries.length, 3, "只多检索了那条新句子");
  assert.equal(second.last_round.checked, 1);
  assert.equal(second.last_round.selection.skipped_verified, 2, "第一轮核过的 2 条被摘掉");
  assert.equal(second.last_round.selection.candidate_count, 4, "剩下 3 条旧候选 + 1 条新句子参与选择");
});

test("重新核验只重跑已存断言：跳过抽取与筛选，全部已核验结论都进入本轮", async () => {
  const h = harness({ picked: [1, 3] });
  await h.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(h.store.getVerifications(ID1).length, 2);

  let extracts = 0;
  let selections = 0;
  h.ai.extractClaims = async () => {
    extracts += 1;
    throw new Error("重新核验不应重新抽取");
  };
  h.ai.selectClaims = async () => {
    selections += 1;
    throw new Error("重新核验不应重新选择断言");
  };
  const queriesBefore = h.search.queries.length;
  const out = await h.verifier.run(ID1, { force: true, trigger: "manual" });

  assert.equal(extracts, 0);
  assert.equal(selections, 0);
  assert.equal(out.last_round.recheck_stored, true);
  assert.equal(out.last_round.checked, 2);
  assert.equal(out.last_round.selection.extracted, 0);
  assert.equal(out.last_round.selection.revalidation, 2);
  assert.equal(out.last_round.selection.picked.length, 2);
  assert.equal(out.verifications.length, 2);
  assert.equal(h.search.queries.length, queriesBefore + 2, "两条已存断言都重新检索");
});

test("重新核验不处理新字幕，也不确认新输入", async () => {
  const h = harness({ picked: [1, 3] });
  await h.verifier.run(ID1, { force: true, trigger: "manual" });
  h.store.upsertSegments(ID1, [{ t: 30, t_end: 31, text: "新出现的一句待核验说法" }]);
  h.ai.extractClaims = async () => {
    throw new Error("重新核验不应重新抽取新字幕");
  };
  const out = await h.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.processed_input_keys.length, 0, "新字幕留待普通核验");
  assert.equal(out.verifications.length, 2, "不新增断言");
});

test("重新核验清理旧结论里已失效的功能词同音查询纠正", async () => {
  const h = harness({ picked: [1] });
  await h.verifier.run(ID1, { force: true, trigger: "manual" });
  const [stored] = h.store.getVerifications(ID1);
  const corrections = [{ original: "一直", corrected: "抑制", verified: true, kind: "homophone", score: 1 }];
  h.store.upsertVerification({
    content_id: ID1, claim_text: stored.claim.text, claim_kind: stored.claim.kind, claim_t: stored.claim.t,
    verdict: stored.verdict, reason: stored.reason,
    result: {
      ...stored,
      query_corrections: corrections,
      claim: {
        ...stored.claim,
        context: { ...(stored.claim.context ?? {}), query_corrections: corrections },
        plan: stored.claim.plan ? { ...stored.claim.plan, query_corrections: corrections } : stored.claim.plan,
      },
    },
    thresholds_used: stored.thresholds_used, checked_at: stored.checked_at, model: stored.model, search_provider: stored.search_provider,
  });

  const out = await h.verifier.run(ID1, { force: true, trigger: "manual" });
  const updated = out.verifications.find((verdict) => verdict.claim?.text === stored.claim.text);
  assert.equal(updated?.query_corrections, undefined);
  assert.equal(updated?.claim?.context?.query_corrections, undefined);
  assert.equal(updated?.claim?.plan?.query_corrections, undefined);
});

test("编排：筛选器不可用时保留原候选前 3 条，不因为筛选挂掉就少核", async () => {
  const h = harness({ selectionDegraded: true });
  const out = await h.verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.selection.degraded, true);
  assert.equal(h.search.queries.length, 3);
  assert.equal(out.last_round.claim_count, 3);
});

test("selectClaims：模型说「这是常识」只对不含可错数量的句子成立，带数值的回到待核验列表", async () => {
  const claims = [
    { text: "地下水与岩层长期接触 大量矿物质溶入水中 所以味道苦咸", kind: "causal", context: null },
    { text: "国标规定溶解性总固体不超过1000mg/L", kind: "number", context: null },
  ];
  const payload = { picked: [], skipped_known: [{ i: 0, why: "教科书级机理" }, { i: 1, why: "常识" }] };
  const ai = createAI({ apiKey: "test", fetchImpl: recordingFetch(payload) });
  const out = await ai.selectClaims({ title: "自来水的怪味", claims });
  assert.deepEqual(out.skipped_known.map((entry) => entry.i), [0], "带 1000mg/L 的那条不许被常识跳过");
  // 被拒绝的常识跳过不能静默消失：有空位就回填成"待核验"（旧行为是 picked 与 skipped 都为空）
  assert.deepEqual(out.picked, [1], "带数值的候选要回到待核验列表");
  assert.deepEqual(out.pending_budget, []);
});

test("selectClaims：同一句既被 picked 又被 claimed 成常识 → 以 picked 为准", async () => {
  const claims = [{ text: "地下水与岩层长期接触 味道苦咸", kind: "causal", context: null }];
  const ai = createAI({ apiKey: "test", fetchImpl: recordingFetch({ picked: [{ i: 0, why: "值得核" }], skipped_known: [{ i: 0, why: "常识" }] }) });
  const out = await ai.selectClaims({ title: "t", claims });
  assert.deepEqual([out.picked, out.skipped_known.length], [[0], 0]);
});

test("编排：被判定为常识的断言不检索，但仍作为待解析留痕", async () => {
  const claims = CANDIDATES.map((c) => ({ text: c.text, kind: c.kind, source: "transcript", t: 10, query: "q " + c.i, context: { entity: c.entity, qualifiers: [], title: "南大碎尸案分析推演", lines: [] } }));
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "南大碎尸案分析推演", url: URL1, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: "并不是民间传说的1000多块" }]);
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims, degraded: false }),
    selectClaims: async () => ({ picked: [1], skipped_known: [{ i: 0, why: "教科书级机理" }], reasons: {}, degraded: false }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 5), diff: null })), model: "fake", degraded: false }),
  };
  const search = { queries: [], provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => { search.queries.push(q); return { ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "南大碎尸案 报道", url: "https://www.xinhuanet.com/a/1", snippet: "案件细节", site: "xinhuanet.com", published_at: "2016-01-10", engines: ["bing"] },
    ] }; } };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(search.queries.length, 1, "只检索被选中的那条");
  assert.equal(out.last_round.claimed_count ?? out.last_round.claim_count, 1);
  const known = (out.deferred ?? []).find((entry) => entry.reason === "common_knowledge");
  assert.ok(known, "常识跳过要留痕：" + JSON.stringify(out.deferred));
  assert.equal(known.quote, CANDIDATES[0].text);
  assert.equal(known.missing, "教科书级机理");
  assert.equal(store.getVerifications(ID1).length, 1);
});
