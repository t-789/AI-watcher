import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { diagnosticReport } from "../../src/server/diagnostics.js";
import { createFakeLabeler, startServer, callHttp } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-16T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

function seed(store) {
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "小米电视S Pro评测", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: "原生刷新率提高到了180Hz" }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const plan = (query, extra = {}) => ({
  question: "小米电视S Pro原生刷新率是多少",
  evidence_needed: "官方参数",
  anchors: [{ quote: "小米电视S Pro", kind: "model", from: "title", i: null, t: null }],
  query,
  query_source: "model",
  problem: null,
  ...extra,
});

const plannedClaim = (overrides = {}) => ({
  text: "原生刷新率提高到了180Hz", kind: "number", source: "transcript", t: 10,
  query: "小米电视S Pro 180Hz", context: { entity: "小米电视S Pro", qualifiers: [], title: "小米电视S Pro评测", lines: [] },
  plan: plan("小米电视S Pro 原生刷新率 官方参数"),
  ...overrides,
});

function fakeAI(options = {}) {
  const calls = { plans: 0, stances: 0, refines: [], judged: [] };
  return {
    calls,
    model: "fake",
    planVerification: async () => {
      calls.plans += 1;
      if (options.planDegraded) return { claims: [], deferred: [], degraded: true, model: "fake", cached: false };
      return { claims: options.claims ?? [plannedClaim()], deferred: options.deferred ?? [], plan_version: "1", model: "fake", cached: false, degraded: false, truncated: false };
    },
    refineSearchPlan: async (input) => {
      calls.refines.push({ gap: input.gap, asked: input.asked, plan: input.plan?.query, sources: (input.sources ?? []).map((s) => s.source_id) });
      return (options.refine ?? (() => ({ action: "stop", query: "", reason: "model_stop", degraded: false })))(input);
    },
    judgeStances: async ({ claim, sources }) => {
      calls.stances += 1;
      calls.judged.push(sources.map((s) => s.source_id));
      if (options.degraded) return { stances: [], model: "fake", degraded: true };
      const pick = options.stanceFor ?? (() => "support");
      return { stances: sources.map((s) => {
        const stance = pick(claim, s);
        return { source_id: s.source_id, stance, quote: stance === "irrelevant" ? null : s.title.slice(0, 6), diff: stance === "contradict" ? "number" : null };
      }), model: "fake", degraded: false };
    },
  };
}

const R = (title, url, snippet, site) => ({ title, url, snippet, site, published_at: "2026-09-23", engines: ["bing"] });
const good = (q) => ({ ok: true, provider: "bocha", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [], dropped: {}, requests: 1 }, results: [
  R("新华网：小米电视S Pro 180Hz 详解", "https://www.xinhuanet.com/a/1", "原生 180Hz 刷新率的参数说明", "xinhuanet.com"),
  R("IT之家：小米电视 S Pro 上手", "https://www.ithome.com/b/2", "刷新率提升至 180Hz 的参数与测试说明", "ithome.com"),
  R("中关村在线：S Pro 评测", "https://www.zol.com.cn/c/3", "面板原生 180Hz，另有竞技模式参数说明", "zol.com.cn"),
] });
const none = (q) => ({ ok: true, provider: "bocha", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [], dropped: {}, requests: 1 }, results: [] });
const broken = (q) => ({ ok: false, provider: "bocha", mode: "live", query: q, results: [], notes: { reason: "unreachable", requests: 1 } });

function fakeSearch(handler) {
  const queries = [];
  return {
    queries,
    provider: "bocha",
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: { day: "2026-11-16", used: queries.length, limit: 100 } }),
    search: async (q, opts = {}) => {
      queries.push({ query: q, maxRequests: opts.maxRequests ?? null });
      return handler(q, queries.length);
    },
  };
}

async function run({ ai = fakeAI(), search = fakeSearch(good), planBudgets, now } = {}) {
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const clockNow = now ?? (() => clock.t);
  const verifier = createVerifier({ store, ai, search, now: clockNow, strategy: "agent", planBudgets });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  return { store, ai, search, clock, verifier, out };
}

test("agent：明确对象形成有效查询，检索一次并落库，计划与步骤写进结论", async () => {
  const h = await run();
  assert.equal(h.search.queries.length, 1);
  assert.equal(h.search.queries[0].query, "小米电视S Pro 原生刷新率 官方参数");
  assert.equal(h.out.status, "done");
  const round = h.out.last_round;
  assert.equal(round.strategy, "agent");
  assert.equal(round.requests.external, 1);
  const stored = h.store.getVerifications(ID1);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].verdict, "consistent");
  assert.equal(stored[0].strategy, "agent");
  assert.equal(stored[0].search_notes.strategy, "agent");
  assert.equal(stored[0].search_notes.plan.query_source, "model");
  assert.equal(stored[0].search_notes.escalation, null, "agent 不叠加旧的补问另一家");
  assert.deepEqual(stored[0].search_notes.steps.map((s) => s.step), ["search"]);
  assert.deepEqual(round.gaps, [{ claim: 0, gap: null, stop_reason: "not_refinable", queries: ["小米电视S Pro 原生刷新率 官方参数"] }]);
});

test("agent：指代不明确时不猜也不检索，记为待解析并暴露给浮层", async () => {
  const h = await run({
    ai: fakeAI({ claims: [], deferred: [{ quote: "它最高支持65W充电", reason: "ambiguous_entity", missing: "指代对象", from: "line", i: 4, t: 12 }] }),
  });
  assert.equal(h.search.queries.length, 0);
  assert.equal(h.out.status, "no_claims");
  assert.deepEqual(h.out.deferred.map((d) => d.quote), ["它最高支持65W充电"]);
  assert.equal(h.out.last_round.deferred[0].reason, "ambiguous_entity");
  assert.equal(h.out.strategy, "agent");
});

test("agent：检索服务故障如实落 undetermined 且不补查（不是『没搜到』）", async () => {
  const h = await run({ search: fakeSearch(broken) });
  assert.equal(h.ai.calls.refines.length, 0);
  const stored = h.store.getVerifications(ID1)[0];
  assert.equal(stored.verdict, "undetermined");
  assert.equal(stored.reason, "search_unavailable");
  assert.equal(stored.search_notes.gap, "service_failure");
  assert.equal(stored.search_notes.stop_reason, "not_refinable");
  assert.equal(h.out.status, "failed");
});

test("agent：首次没有来源 → 改写一次 → 合并去重后重新判断，外部请求记 2 次", async () => {
  const search = fakeSearch((q, n) => (n === 1 ? none(q) : good(q)));
  const ai = fakeAI({ refine: () => ({ action: "search", query: "小米电视S Pro 180Hz 参数 评测", reason: "换个说法", degraded: false }) });
  const h = await run({ ai, search });
  assert.deepEqual(search.queries.map((q) => q.query), ["小米电视S Pro 原生刷新率 官方参数", "小米电视S Pro 180Hz 参数 评测"]);
  assert.equal(h.ai.calls.refines.length, 1);
  assert.equal(h.ai.calls.refines[0].gap, "no_sources");
  const stored = h.store.getVerifications(ID1)[0];
  assert.equal(stored.verdict, "consistent");
  assert.equal(stored.search_notes.refine.added, 3);
  assert.equal(stored.search_notes.refine.before_reason, "no_sources");
  assert.equal(stored.search_notes.requests.external, 2);
  assert.deepEqual(stored.search_notes.search_runs.map(({ step, ok, provider, results }) => [step, ok, provider, results]),
    [["search", true, "bocha", 0], ["refine_search", true, "bocha", 3]]);
  assert.deepEqual(stored.search_notes.steps.map((s) => s.step), ["search", "refine", "refine_search", "merge"]);
  assert.equal(stored.search_notes.stop_reason, null);
  assert.equal(h.out.last_round.requests.external, 2);
});

test("agent：补查没有新结果时保留首次证据与结论，只记录降级", async () => {
  const search = fakeSearch((q, n) => (n === 1 ? good(q) : none(q)));
  const ai = fakeAI({
    stanceFor: () => "irrelevant", // 首次来源都与断言无关 → undetermined/no_relevant，值得补查
    refine: () => ({ action: "search", query: "小米电视S Pro 180Hz 官方参数", reason: "x", degraded: false }),
  });
  const h = await run({ ai, search });
  const stored = h.store.getVerifications(ID1)[0];
  assert.equal(stored.verdict, "undetermined");
  assert.equal(stored.reason, "no_relevant", "补查没结果不改写首次结论");
  assert.equal(stored.search_notes.stop_reason, "no_added_evidence");
  assert.equal(h.ai.calls.stances, 1, "没有新结果就不多花一次判断");
  assert.equal(stored.search_notes.requests.external, 2);
});

test("agent：模型给的动作越界（任意 URL / 未知动作）一律不执行", async () => {
  const search = fakeSearch(() => none("q"));
  const ai = fakeAI({ refine: () => ({ action: "open_url", query: "https://evil.example/x", reason: null, degraded: false }) });
  const h = await run({ ai, search });
  assert.equal(search.queries.length, 1);
  const stored = h.store.getVerifications(ID1)[0];
  assert.equal(stored.search_notes.stop_reason, "model_stop");
});

test("agent：改写预算每条 1 次，用完即停；模型调用失败如实降级", async () => {
  const search = fakeSearch(() => none("q"));
  const ai = fakeAI({ refine: () => ({ action: "stop", query: "", reason: "model_stop", degraded: true }) });
  const h = await run({ ai, search });
  assert.equal(h.store.getVerifications(ID1)[0].search_notes.stop_reason, "model_unavailable");
});

test("agent：每轮最多核 3 条断言，且外部请求不超过 6 次", async () => {
  const claims = [0, 1, 2, 3].map((i) => plannedClaim({
    text: "第" + i + "条原生刷新率提高到了180Hz", query: "小米电视S Pro 180Hz 第" + i + "条",
    context: { entity: "小米电视S Pro", qualifiers: [], title: "小米电视S Pro评测", lines: [] },
    plan: plan("小米电视S Pro 原生刷新率 第" + i + "条"),
  }));
  const search = fakeSearch(() => none("q"));
  const ai = fakeAI({ claims, refine: () => ({ action: "search", query: "小米电视S Pro 180Hz 改查", reason: "x", degraded: false }) });
  const h = await run({ ai, search });
  // 每轮最终核验上限 3 条（第四条候选不进入核验），每条最多 2 次外部请求 → 上限正好 6
  assert.equal(h.out.last_round.claim_count, 3);
  assert.ok(search.queries.length <= 6, "外部请求不超过 6 次，实际 " + search.queries.length);
  const round = h.out.last_round;
  assert.ok(round.requests.external <= 6);
  assert.equal(round.gaps.length, 3);
});

test("agent：总期限到了就不再发起新请求，轮次记失败而不是核验成功", async () => {
  const claims = [0, 1].map((i) => plannedClaim({
    text: "第" + i + "条原生刷新率提高到了180Hz", query: "小米电视S Pro 180Hz 第" + i + "条",
    context: { entity: "小米电视S Pro", qualifiers: [], title: "小米电视S Pro评测", lines: [] },
    plan: plan("小米电视S Pro 原生刷新率 第" + i + "条"),
  }));
  const clock = { t: T0 };
  const search = fakeSearch((q) => { clock.t += 130000; return good(q); });
  const ai = fakeAI({ claims });
  const h = await run({ ai, search, now: () => clock.t, planBudgets: { roundDeadlineMs: 120000 } });
  assert.equal(search.queries.length, 1, "第二条断言不再检索");
  assert.equal(h.out.last_round.deadline_exceeded, true);
  assert.equal(h.out.status, "failed");
  assert.ok(h.out.last_round.errors.includes("deadline"));
  assert.equal(h.out.last_round.checked, 1);
});

test("agent：规划不可用时轮次失败，绝不冒充『没有可核验事实』", async () => {
  const h = await run({ ai: fakeAI({ planDegraded: true }) });
  assert.equal(h.out.status, "failed");
  assert.ok(h.out.last_round.errors.includes("plan_unavailable"));
  assert.notEqual(h.out.status, "no_claims");
  assert.equal(h.search.queries.length, 0);
});

test("策略冻结：普通轮次沿用已完成结论不因策略切换重核，force 才按当前策略重跑", async () => {
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const search = fakeSearch(good);
  const legacyAI = {
    model: "fake",
    extractClaims: async () => ({ claims: [{ text: "原生刷新率提高到了180Hz", kind: "number", source: "transcript", t: 10, query: "小米电视S Pro 180Hz", context: { entity: "小米电视S Pro", qualifiers: [], title: "小米电视S Pro评测", lines: [] } }], degraded: false }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 6), diff: null })), degraded: false, model: "fake" }),
  };
  const legacy = createVerifier({ store, ai: legacyAI, search, now: () => clock.t, strategy: "legacy" });
  await legacy.run(ID1, { force: true });
  assert.equal(store.getVerifications(ID1)[0].strategy, undefined);

  const agentVerifier = createVerifier({ store, ai: fakeAI(), search, now: () => clock.t, strategy: "agent" });
  const agentOut = await agentVerifier.run(ID1, { trigger: "manual" });
  assert.equal(agentOut.last_round.strategy, "agent");
  assert.equal(agentOut.last_round.reused, 1, "已完成结论冻结，agent 普通轮次直接复用");
  assert.equal(agentOut.last_round.checked, 0);
  assert.equal(store.getVerifications(ID1)[0].strategy, undefined, "普通轮次不覆盖旧策略结论");

  const agentForced = await agentVerifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(agentForced.last_round.reused, 0, "重新核验按当前策略重跑");
  assert.equal(agentForced.last_round.checked, 1);
  assert.equal(store.getVerifications(ID1)[0].strategy, "agent");

  const back = await legacy.run(ID1, { trigger: "manual" });
  assert.equal(back.last_round.reused, 1, "切回 legacy 的普通轮次同样冻结复用");
  assert.equal(back.last_round.checked, 0);
  assert.equal(store.getVerifications(ID1)[0].strategy, "agent", "不因切回 legacy 覆盖已完成结论");
});

test("运行中：步骤逐条落库，peek 能看到「正在查找资料…」而不是空白", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const search = {
    queries: [], provider: "bocha", mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    search: async (q) => { search.queries.push(q); await gate; return good(q); },
  };
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const verifier = createVerifier({ store, ai: fakeAI(), search, now: () => clock.t, strategy: "agent" });
  const job = verifier.run(ID1, { force: true, trigger: "manual" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const mid = verifier.peek(ID1);
  assert.equal(mid.status, "running");
  assert.equal(mid.last_round.strategy, "agent");
  assert.deepEqual([mid.last_round.steps[0].step, mid.last_round.steps[0].ok], ["search", null]);
  release();
  await job;
  const after = verifier.peek(ID1);
  assert.equal(after.last_round.status, "done");
  assert.equal(after.last_round.steps[0].ok, true);
  assert.equal(after.last_round.steps.length, 1, "同一条步骤只记一次，发起与完成合并成一条");
});

test("诊断报告：agent 轮次带策略、外部请求和缺口/停止原因，待解析记录单列", () => {
  const report = diagnosticReport({ records: [{
    kind: "verify_round", content_id: ID1, at: T0, trigger: "manual", status: "failed", strategy: "agent",
    gaps: [{ claim: 0, gap: "no_sources", stop_reason: "over_budget" }],
    requests: { external: 6, cached: 1 },
    plan_limits: { maxExternalRequestsPerRound: 6, roundDeadlineMs: 120000 },
    deferred: [{ quote: "它最高支持65W充电", reason: "ambiguous_entity", missing: "指代对象" }],
  }] });
  assert.match(report, /检索计划与缺口（agent 策略）/);
  assert.match(report, /6（缓存 1）/);
  assert.match(report, /#0 no_sources\/over_budget/);
  assert.match(report, /它最高支持65W充电/);
});

test("peek 只读：agent 模式下也不调模型、不检索，并暴露策略与待解析记录", async () => {
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const ai = fakeAI({ claims: [], deferred: [{ quote: "它最高支持65W充电", reason: "ambiguous_entity", missing: null }] });
  const search = fakeSearch(good);
  const verifier = createVerifier({ store, ai, search, now: () => clock.t, strategy: "agent" });
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => clock.t }, verifier });
  const server = await startServer(app);
  try {
    await verifier.run(ID1, { force: true });
    const before = { plans: ai.calls.plans, queries: search.queries.length };
    const out = await callHttp(server.url, "GET", "/api/verify?peek=1&content_id=" + encodeURIComponent(ID1));
    assert.equal(out.json.strategy, "agent");
    assert.equal(out.json.peek, true);
    assert.deepEqual(out.json.deferred.map((d) => d.quote), ["它最高支持65W充电"]);
    assert.equal(ai.calls.plans, before.plans);
    assert.equal(search.queries.length, before.queries);
  } finally { await server.close(); }
});
