import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createAI } from "../../src/server/ai.js";
import { createSearch, createPageReader } from "../../src/server/search.js";
import { createLabeler } from "../../src/server/labeler.js";
import { mergeSearchResults } from "../../src/core/fact-sources.js";
import { VERIFY, VERIFY_PROFILES } from "../../src/core/constants.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const T0 = Date.parse("2026-12-16T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";

function seedItem(store, id = "sample", overrides = {}) {
  store.upsertItem({
    content_id: id, platform: "bilibili", canonical_key: id, title: "合成核验资料", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 }, ...overrides,
  });
  store.upsertSegments(id, [{ t: 10, t_end: 12, text: "合成字幕内容用于核验测试" }]);
  return id;
}

async function waitFor(predicate, { timeout = 500, step = 5 } = {}) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timeout");
    await delay(step);
  }
}

// ---------- P0-1 ----------
test("P0-1：manualTestLimit 恢复 null，手动核验按护航档位限额且不再写死 20 上限", async (t) => {
  assert.equal(VERIFY.manualTestLimit, null);
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "p01");
  const claims = Array.from({ length: 5 }, (_, i) => ({ text: "第" + (i + 1) + "项场馆数据于2024年正式公布", kind: "number", t: 10, query: "场馆数据" + i, context: { entity: "某研究院" } }));
  const ai = {
    planVerification: async () => ({ claims, deferred: [] }),
    refineSearchPlan: async () => ({ action: "stop", reason: "model_stop" }),
    judgeStances: async () => ({ stances: [], degraded: false }),
  };
  const search = { status: () => ({ mode: "live" }), search: async () => ({ ok: true, results: [], notes: { requests: 1 } }) };
  // 生产注入 manualLimit: VERIFY.manualTestLimit === null → 用 standard 档位（3 条 / 6 次）
  const verifier = createVerifier({ store, ai, search, strategy: "agent", manualLimit: VERIFY.manualTestLimit, now: () => T0 });
  const out = await verifier.run(id, { trigger: "manual", force: true });
  assert.equal(out.last_round.checked, VERIFY_PROFILES.standard.budget.maxClaims);
  assert.equal(out.last_round.plan_limits.maxExternalRequestsPerRound, VERIFY_PROFILES.standard.budget.maxExternalRequestsPerRound);
  assert.equal(out.last_round.plan_limits.roundDeadlineMs, 120000);

  // 显式 manualLimit 不再被 20 截断（25 条就按 25 条限额）
  const many = Array.from({ length: 25 }, (_, i) => ({ text: "第" + (i + 1) + "项指标于2024年正式公布", kind: "number", t: 10, query: "指标" + i, context: { entity: "某研究院" } }));
  const wideStore = createStore({ file: ":memory:" });
  t.after(() => wideStore.close());
  const wideId = seedItem(wideStore, "p01-wide");
  const wideAi = { ...ai, planVerification: async () => ({ claims: many, deferred: [] }) };
  const wide = createVerifier({ store: wideStore, ai: wideAi, search, strategy: "agent", manualLimit: 25, now: () => T0 });
  const wideOut = await wide.run(wideId, { trigger: "manual", force: true });
  assert.equal(wideOut.last_round.plan_limits.maxExternalRequestsPerRound, 50);
  assert.equal(wideOut.last_round.checked, 25, "manualLimit 25 不再被 20 硬上限截断");
});

// ---------- P0-8 ----------
test("P0-8：常识判定把待办从 pending 移除，下一轮不再重复送审", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "p08", { topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" } });
  const c1 = { text: "某研究院于2024年正式开放", kind: "event", t: 10, query: "某研究院 开放", context: { entity: "某研究院" } };
  const c2 = { text: "某研究院共有三个园区", kind: "event", t: 11, query: "某研究院 园区数量", context: { entity: "某研究院" } };
  let planCalls = 0;
  const selectionInputs = [];
  const ai = {
    planVerification: async () => {
      planCalls += 1;
      if (planCalls === 1) return { claims: [c1, c2], deferred: [] };
      if (planCalls === 2) return { claims: [c1], deferred: [] };
      return { claims: [], deferred: [] };
    },
    selectClaims: async (input) => {
      selectionInputs.push(input.claims.map((c) => c.text));
      if (selectionInputs.length === 1) return { picked: [0], skipped_known: [], pending_budget: [{ i: 1 }], degraded: false };
      return { picked: [], skipped_known: [{ i: 0, why: "这是常识" }], pending_budget: [], degraded: false };
    },
    refineSearchPlan: async () => ({ action: "stop", reason: "model_stop" }),
    judgeStances: async () => ({ stances: [], degraded: false }),
  };
  const search = { status: () => ({ mode: "live" }), search: async () => ({ ok: true, results: [], notes: { requests: 1 } }) };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", manualLimit: 1, now: () => T0 });
  await verifier.run(id, { trigger: "manual", force: true });
  const afterFirst = store.getVerifyProgress(id);
  assert.equal(afterFirst.pending.length, 1, "没排上的候选进入待办");
  assert.equal(afterFirst.pending[0].quote, c2.text);

  // force 现在只重跑已核验断言；继续处理待办需要普通手动轮。
  await verifier.run(id, { trigger: "manual" });
  const afterSecond = store.getVerifyProgress(id);
  assert.deepEqual(afterSecond.pending, [], "被判为常识的待办必须从 pending 移除");
  assert.equal(selectionInputs.length, 2);
  assert.ok(selectionInputs[1].includes(c2.text), "第二轮待办被送进选择器");

  await verifier.run(id, { trigger: "manual" });
  assert.equal(planCalls, 3);
  assert.equal(selectionInputs.length, 2, "待办清掉后下一轮不再重复送审");
  assert.equal(store.getVerifyProgress(id).pending.length, 0);
});

// ---------- P0-9 ----------
test("P0-9：五个核验模型方法接受 signal，取消时在途 fetch 收到 abort", async () => {
  const cases = [
    ["extractClaims", { title: "合成标题", desc: "", comments: [], segments: [{ t: 1, text: "某机构在2024年正式开放" }] }],
    ["planVerification", { title: "合成标题", desc: "", comments: [], segments: [{ t: 1, text: "某机构在2024年正式开放" }] }],
    ["judgeStances", { claim: { text: "某机构在2024年正式开放", kind: "event" }, sources: [{ source_id: "s1", title: "某报道", snippet: "某机构在2024年正式开放" }] }],
    ["refineSearchPlan", { claim: { text: "某机构在2024年正式开放", kind: "event" }, plan: { anchors: [] }, gap: "no_sources", asked: ["某机构"], sources: [] }],
    ["selectClaims", { title: "合成标题", claims: [{ text: "某机构在2024年正式开放", kind: "event", context: { entity: "某机构" } }, { text: "某机构在2025年正式开放", kind: "event", context: { entity: "某机构" } }] }],
  ];
  for (const [name, input] of cases) {
    const controller = new AbortController();
    let seen = null;
    const ai = createAI({
      apiKey: "synthetic",
      fetchImpl: (_url, init) => {
        seen = init.signal;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
        });
      },
    });
    const pending = ai[name](input, { signal: controller.signal });
    await waitFor(() => Boolean(seen));
    controller.abort();
    await pending;
    assert.equal(seen.aborted, true, name + " 的在途 fetch 收到 abort");
  }
});

test("P0-9：pageReader.read 把调用方 signal 与单页超时合并，取消时中止读取", async () => {
  let seen = null;
  const reader = createPageReader({
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    limits: { timeoutMs: 5000 },
    fetchImpl: (_url, init) => {
      seen = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
      });
    },
  });
  const controller = new AbortController();
  const pending = reader.read("https://example.com/article", { signal: controller.signal });
  await waitFor(() => Boolean(seen));
  controller.abort();
  const page = await pending;
  assert.equal(page.ok, false);
  assert.equal(page.reason, "timeout");
  assert.equal(seen.aborted, true);
});

test("P0-9：取消核验后不再发起新的检索/模型调用，收到的 signal 被 abort", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "p09");
  const claims = [
    { text: "某设施在2024年建成投用", kind: "event", t: 10, query: "某设施 2024 投用", context: { entity: "某设施" } },
    { text: "某设施在2025年扩建完成", kind: "event", t: 11, query: "某设施 2025 扩建", context: { entity: "某设施" } },
  ];
  let searchCalls = 0;
  let judgeCalls = 0;
  let seenSignal = null;
  const search = {
    mode: "live",
    status: () => ({ mode: "live" }),
    search: (query, options = {}) => new Promise((resolve) => {
      searchCalls += 1;
      seenSignal = options.signal;
      options.signal.addEventListener("abort", () => resolve({ ok: false, results: [], notes: { reason: "cancelled", requests: 0 } }), { once: true });
    }),
  };
  const ai = {
    planVerification: async () => ({ claims, deferred: [] }),
    refineSearchPlan: async () => ({ action: "stop", reason: "model_stop" }),
    judgeStances: async () => { judgeCalls += 1; return { stances: [], degraded: false }; },
  };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const job = verifier.run(id, { trigger: "manual", force: true });
  await waitFor(() => searchCalls === 1);
  const canceled = verifier.cancel(id);
  assert.equal(canceled.cancelled, true);
  const out = await job;
  assert.equal(seenSignal.aborted, true, "检索收到的 signal 被 abort");
  assert.equal(searchCalls, 1, "取消后不再为下一条断言发起检索");
  assert.equal(judgeCalls, 0);
  assert.equal(out.status, "cancelled");
});

// ---------- P0-10 ----------
test("P0-10：mergeSearchResults 保留内容参数、仅去掉追踪参数", () => {
  const sameHostDifferentId = mergeSearchResults(
    [{ url: "https://www.news.cn/article?id=101", title: "A" }],
    [{ url: "https://news.cn/article?id=102", title: "B" }],
  );
  assert.equal(sameHostDifferentId.length, 2, "同 host 不同 ?id= 是两篇独立文章");

  const trackingOnly = mergeSearchResults(
    [{ url: "https://www.news.cn/article?id=101&utm_source=weibo", title: "A" }],
    [{ url: "https://news.cn/article?utm_medium=x&id=101&from=timeline&spm=1", title: "A2" }],
  );
  assert.equal(trackingOnly.length, 1, "仅追踪参数不同仍视为同一篇");

  const ordered = mergeSearchResults(
    [{ url: "https://example.com/a?b=2&a=1", title: "A" }],
    [{ url: "https://example.com/a?a=1&b=2", title: "B" }],
  );
  assert.equal(ordered.length, 1, "参数顺序不同仍去重");

  const paged = mergeSearchResults(
    [{ url: "https://example.com/list?page=1", title: "A" }],
    [{ url: "https://example.com/list?page=2", title: "B" }],
  );
  assert.equal(paged.length, 2, "分页参数保留");
});

function tvStore(t) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "tv", { title: "小米电视评测" });
  store.upsertSegments(id, [{ t: 10, t_end: 12, text: "小米电视原生刷新率提高到了180Hz，屏幕亮度达到了1000尼特" }]);
  return { store, id };
}

const TV_COMPOUND = {
  text: "小米电视原生刷新率提高到了180Hz，屏幕亮度达到了1000尼特",
  kind: "number", t: 10, query: "小米电视 刷新率 亮度", context: { entity: "小米电视" },
  semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
};

const TV_180 = [
  { title: "新华网：小米电视 180Hz 刷新率实测", url: "https://www.xinhuanet.com/a/180", snippet: "实测显示，小米电视原生刷新率为120Hz，并非180Hz", site: "xinhuanet.com" },
  { title: "IT之家：小米电视刷新率评测", url: "https://www.ithome.com/b/180", snippet: "小米电视刷新率实测为120Hz，未达到180Hz", site: "ithome.com" },
];
const BRIGHTNESS_XINHUA = [{ title: "新华网：小米电视亮度评测", url: "https://www.xinhuanet.com/a/1000", snippet: "实测屏幕亮度为800尼特，未达到1000尼特", site: "xinhuanet.com" }];
const BRIGHTNESS_ITHOME = [{ title: "IT之家：小米电视屏幕亮度评测", url: "https://www.ithome.com/b/1000", snippet: "屏幕亮度实测为800尼特，未达到1000尼特", site: "ithome.com" }];

function tvVerifier(store, resultsFor) {
  const search = {
    mode: "live", provider: "fake",
    status: () => ({ mode: "live" }),
    search: async (query) => ({ ok: true, provider: "fake", results: resultsFor(query), notes: { from_cache: false, fetched_at: T0 } }),
  };
  const ai = {
    planVerification: async () => ({ claims: [TV_COMPOUND], deferred: [] }),
    refineSearchPlan: async () => ({ action: "stop", reason: "model_stop" }),
    judgeStances: async ({ sources }) => ({ model: "fake", degraded: false, stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: s.title.slice(0, 6), diff: "number" })) }),
  };
  return createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
}

test("P0-10：复合断言 2 源门槛——两个独立来源反驳才算 2 票并具备自动展开资格", async (t) => {
  const { store, id } = tvStore(t);
  const verifier = tvVerifier(store, (query) => (/180|刷新/.test(query) ? TV_180 : []));
  const out = await verifier.run(id, { trigger: "manual", force: true });
  const v = out.verifications.find((x) => x.claim.text === TV_COMPOUND.text);
  assert.ok(v, "复合断言落库");
  assert.equal(v.parts[0].assessment, "strong_contradict", "两个独立来源反驳");
  assert.equal(v.assessment, "strong_contradict");
  assert.equal(v.assessment_counts.contradict.tier1 + v.assessment_counts.contradict.tier2, 2, "按独立来源计 2 票");
  assert.equal(v.auto_open_eligible, true, "达到 2 源门槛可自动展开");
});

test("P0-10：复合断言 2 源门槛——同一原件跨子项只算一票，不触发 2 源自动展开", async (t) => {
  const { store, id } = tvStore(t);
  const verifier = tvVerifier(store, (query) => (/180|刷新/.test(query) ? [TV_180[0]] : BRIGHTNESS_XINHUA));
  const out = await verifier.run(id, { trigger: "manual", force: true });
  const v = out.verifications.find((x) => x.claim.text === TV_COMPOUND.text);
  assert.ok(v);
  assert.equal(v.assessment, "weak_contradict");
  const votes = v.assessment_counts.contradict.tier1 + v.assessment_counts.contradict.tier2;
  assert.equal(votes, 1, "两个子项各有一篇新华网报道，同一原件只算一票");
  assert.equal(v.auto_open_eligible, false, "不足 2 源不自动展开");
});

test("P0-10：复合断言子项共用父断言的 per-claim 检索预算，不饿死后续断言", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "p010-budget", { topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" } });
  const compound = {
    text: "A公司2024年营收增长了10%，净利润增长了20%，用户规模增长了30%",
    kind: "number", t: 10, query: "A公司 2024 营收", context: { entity: "A公司" },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  };
  const other = {
    text: "B公司2024年营收增长了5%", kind: "number", t: 11, query: "B公司 2024 营收增长", context: { entity: "B公司" },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  };
  const queries = [];
  const search = {
    mode: "live", provider: "fake", status: () => ({ mode: "live" }),
    search: async (query) => { queries.push(query); return { ok: true, provider: "fake", results: [], notes: { from_cache: false, fetched_at: T0, requests: 1 } }; },
  };
  const ai = {
    planVerification: async () => ({ claims: [compound, other], deferred: [] }),
    refineSearchPlan: async () => ({ action: "stop", reason: "model_stop" }),
    judgeStances: async () => ({ stances: [], degraded: false }),
  };
  const verifier = createVerifier({ store, ai, search, strategy: "agent", now: () => T0 });
  const out = await verifier.run(id, { trigger: "manual", force: true });
  assert.equal(queries.length, 3, "3 个子项被 per-claim 预算 2 截住，但后续断言仍得到 1 次检索");
  assert.equal(queries.filter((q) => q.includes("B公司")).length, 1, "后续断言没有被饿死");
  assert.equal(out.last_round.requests.external, 3);
  const otherVerdict = out.verifications.find((v) => v.claim.text === other.text);
  assert.ok(otherVerdict, "后续断言正常落库");
  assert.equal(otherVerdict.assessment_reason, "no_sources");
});

// ---------- P1-2 ----------
test("P1-2：模型测连 403 映射 quota_exhausted（401 仍 auth_failed）", async () => {
  const withFetch = (status) => createAI({
    resolveConfig: async () => ({ version: 1, key: "sk", baseUrl: "https://llm.example.com/v1", model: "m" }),
    fetchImpl: async () => ({ ok: false, status, json: async () => ({}) }),
  });
  const forbidden = await withFetch(403).testConnection();
  assert.deepEqual([forbidden.ok, forbidden.reason, forbidden.status], [false, "quota_exhausted", 403]);
  const unauthorized = await withFetch(401).testConnection();
  assert.deepEqual([unauthorized.ok, unauthorized.reason, unauthorized.status], [false, "auth_failed", 401]);
});

test("P1-2：search 返回 403 quota_exhausted 后不设 1 小时熔断（下一次直接重试）", async () => {
  let calls = 0;
  const search = createSearch({
    provider: "bocha", apiKey: "sk-test",
    fetchImpl: async () => (++calls === 1
      ? ({ ok: false, status: 403, json: async () => ({ code: "403", message: "no money" }) })
      : ({ ok: true, status: 200, json: async () => ({ code: 200, data: { webPages: { value: [{ name: "q 标题", url: "https://example.com/1", snippet: "q 摘要", summary: "q 摘要", siteName: "示例", datePublished: "2026-12-01" }] } } }) })),
  });
  assert.equal((await search.search("q1")).notes.reason, "quota_exhausted");
  assert.equal(search.status().blocked, null);
  const again = await search.search("q2");
  assert.equal(again.ok, true);
  assert.equal(calls, 2, "未配置熔断，下一次调用立即重试");
});

// ---------- P1-5 ----------
test("P1-5：模型慢响应时 narrative 在期限内降级为本地模板", async (t) => {
  // Node 22 的 AbortSignal.timeout 定时器是 unref 的；本用例没有监听中的服务器，
  // 需要一个 ref 的定时器撑住事件循环，直到 80ms 超时触发。
  const keepAlive = setTimeout(() => {}, 3000);
  t.after(() => clearTimeout(keepAlive));
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const slow = createAI({
    apiKey: "synthetic",
    narrativeTimeoutMs: 80,
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), { once: true });
    }),
  });
  const labeler = createLabeler({ store, ai: slow, log: () => {} });
  const started = Date.now();
  const result = await labeler.narrative({ window: { days: 14, exposure_count: 0, unique_items: 0, action_count: 0 }, exposure: { available: false }, alerts: [] }, null, [], { exposures: [] });
  assert.ok(Date.now() - started < 2000, "期限到即返回，不拖过扩展 35s 超时");
  assert.equal(result.degraded, true);
  assert.ok(typeof result.narrative === "string" && result.narrative.length > 0, "失败走本地模板");
});

// ---------- P1-13 ----------
test("P1-13：检索未配置/disabled 时 start/run/peek 返回 search_unavailable 且不调用模型", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = seedItem(store, "p113");
  let modelCalls = 0;
  const ai = {
    planVerification: async () => { modelCalls += 1; return { claims: [{ text: "某机构在2024年正式开放", kind: "event", t: 10, query: "某机构" }], deferred: [] }; },
    extractClaims: async () => { modelCalls += 1; return { claims: [], deferred: [] }; },
    judgeStances: async () => { modelCalls += 1; return { stances: [], degraded: false }; },
    refineSearchPlan: async () => { modelCalls += 1; return { action: "stop" }; },
  };
  const disabledSearch = { status: () => ({ mode: "disabled", provider: "bocha", reason: "no_api_key", budget: { day: "2026-12-16", used: 0, limit: 1000, unlimited: false } }), search: async () => assert.fail("不应检索") };
  const verifier = createVerifier({ store, ai, search: disabledSearch, strategy: "agent", now: () => T0 });
  const started = await verifier.start(id, { trigger: "manual" });
  assert.equal(started.status, "search_unavailable");
  assert.equal(started.search.mode, "disabled");
  assert.equal(started.search.reason, "no_api_key");
  const peeked = verifier.peek(id);
  assert.equal(peeked.status, "search_unavailable");
  assert.equal(peeked.last_round.status, "search_unavailable");
  assert.equal(peeked.search.mode, "disabled");
  assert.equal(modelCalls, 0, "未配置检索服务时不调用任何模型");

  const runOut = await verifier.run(id, { trigger: "manual", force: true });
  assert.equal(runOut.status, "search_unavailable");
  assert.equal(runOut.search.mode, "disabled");
  assert.equal(modelCalls, 0);

  // 检索为 null（SEARCH_PROVIDER=none）同样前置拦截
  const none = createVerifier({ store, ai, search: null, strategy: "agent", now: () => T0 });
  const noneStart = await none.start(id, { trigger: "manual" });
  assert.equal(noneStart.status, "search_unavailable");
  assert.equal(noneStart.search.mode, "disabled");
  assert.equal(modelCalls, 0);
});

// ---------- P1-4 / P1-7（spawn main.js） ----------
async function spawnMain(t, extraEnv = {}) {
  const dir = tempDir("audit-server");
  const admin = "audit-fixes-admin-token";
  const child = spawn(process.execPath, ["src/server/main.js", "--port", "0", "--data-dir", dir], {
    env: { PATH: process.env.PATH, APP_ADMIN_TOKEN: admin, PERSPECTIVES_ENABLED: "0", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) {
      const stopped = once(child, "exit");
      child.kill("SIGKILL");
      await stopped;
    }
    cleanup(dir);
  });
  const port = await new Promise((resolve, reject) => {
    let log = "";
    child.stdout.on("data", (chunk) => {
      log += chunk;
      const match = log.match(/port: (\d+)/);
      if (match) resolve(Number(match[1]));
    });
    child.once("exit", () => reject(new Error("隔离服务提前退出: " + stderr)));
  });
  return { child, port, admin, dir };
}

async function internalPost(port, admin, path, body) {
  const res = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ai-watcher-admin-token": admin },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  return res.json();
}

test("P1-4：relay 草稿与当前连接测试都会实际测一次 DeepSeek 补查", { timeout: 20000 }, async (t) => {
  const hits = [];
  const stub = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      hits.push({ url: req.url, auth: req.headers.authorization });
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/tools/search") res.end(JSON.stringify({ results: [] }));
      else if (req.url === "/v1/chat/completions") res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ok: "OK" }) } }] }));
      else res.end(JSON.stringify({ ok: true, code: 200, data: { webPages: { value: [] } } }));
    });
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => stub.close(resolve)));
  const stubUrl = "http://127.0.0.1:" + stub.address().port;
  const { port, admin } = await spawnMain(t);

  const probe = await internalPost(port, admin, "internal/test-connection", { model: { key: "" }, search: { key: "" } });
  assert.equal(probe.supplement, null, "未配置时仍返回 null");

  const draft = await internalPost(port, admin, "internal/test-connection", {
    model: { baseUrl: stubUrl + "/v1", model: "deepseek-flash", key: "model-token" },
    search: { baseUrl: stubUrl + "/v1/web-search", key: "relay-token" },
    deepseekSearchEnabled: true,
  });
  assert.equal(draft.supplement.ok, true, "relay 草稿也测 DeepSeek 补查");
  assert.ok(Number.isFinite(draft.supplement.latency_ms));
  assert.deepEqual(hits.filter((h) => h.url === "/v1/tools/search").map((h) => h.auth), ["Bearer relay-token"]);

  const runtime = await internalPost(port, admin, "internal/runtime-config", {
    mode: "relay", deepseekSearchEnabled: true,
    model: { baseUrl: stubUrl + "/v1", model: "deepseek-flash", key: "relay-token" },
    search: { baseUrl: stubUrl + "/v1/web-search", key: "relay-token" },
    account: { username: "tester", role: "user" },
  });
  assert.equal(runtime.ok, true);
  const before = hits.filter((h) => h.url === "/v1/tools/search").length;
  const current = await internalPost(port, admin, "internal/test-connection", {});
  assert.equal(current.supplement?.ok, true, "测试当前连接会经 resolveConfig 解出共享密钥并测补查");
  assert.equal(hits.filter((h) => h.url === "/v1/tools/search").length, before + 1);
});

test("P1-7：SIGTERM 优雅停机——空闲 keep-alive 立即关、在途请求 1 秒后强制断开并退出", {
  timeout: 15000,
  // Windows 没有 POSIX SIGTERM 语义（kill 会直接终止进程），优雅停机由 POSIX 环境验证。
  skip: process.platform === "win32" ? "Windows 无 POSIX SIGTERM" : false,
}, async (t) => {
  const { child, port } = await spawnMain(t);
  // 一条尚未收完请求体的在途请求（不结束 body）
  const socket = connect(port, "127.0.0.1");
  await once(socket, "connect");
  socket.write("POST /api/ingest HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{");
  await delay(80);
  // 一条空闲 keep-alive 连接
  const idle = await fetch("http://127.0.0.1:" + port + "/api/status", { headers: { connection: "keep-alive" } });
  await idle.json();
  const started = Date.now();
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  const [code] = await Promise.race([exited, delay(4000).then(() => { throw new Error("优雅停机超时"); })]);
  const elapsed = Date.now() - started;
  assert.equal(code, 0);
  assert.ok(elapsed < 2500, "在途请求最多等 1 秒强制断开，SIGTERM 后应快速退出（实际 " + elapsed + "ms）");
  socket.destroy();
});
