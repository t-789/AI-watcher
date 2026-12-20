import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createSearch } from "../../src/server/search.js";
import { createVerifier } from "../../src/server/verifier.js";

const T0 = Date.parse("2026-12-20T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1recheck01/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

function seed(store, id = ID1) {
  store.upsertItem({
    content_id: id,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(URL1),
    title: "重核保护与续跑回归测试视频",
    url: URL1,
    desc: "简介",
    comments: [],
    duration_s: 300,
    topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(id, [{ t: 10, t_end: 14, text: "年度数据核对测试字幕" }]);
  store.setCoverage({ content_id: id, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const makeClaim = (idx) => ({
  text: `核验测试断言第${idx}条的数值为${idx * 100}万`,
  kind: "number",
  source: "transcript",
  t: idx * 10,
  query: `测试查询 ${idx}`,
  context: { entity: `对象${idx}`, qualifiers: [], title: "重核保护与续跑回归测试视频", lines: [] },
  plan: { question: `对象${idx}数值是多少`, evidence_needed: "官方统计", anchors: [], query: `测试查询 ${idx}`, query_source: "model", problem: null },
});

const R = (title, url, snippet, site) => ({
  title,
  url,
  snippet,
  site,
  published_at: "2026-10-01",
  engines: ["bocha"],
});

function seedVerdict(store, claim, { assessment = "strong_contradict", verdict = "contradicted", policy = "2026-12-16e", checkedAt = T0 - 86400000 } = {}) {
  const result = {
    claim,
    verdict,
    reason: null,
    assessment,
    assessment_version: 1,
    assessment_label: assessment === "strong_contradict" ? "错误" : assessment === "strong_support" ? "正确" : "待补证",
    assessment_reason: null,
    source_policy_version: policy,
    strategy: "agent",
    checked_at: checkedAt,
    sources: [
      { url: `https://www.xinhuanet.com/old/${claim.t}`, title: "旧来源一", stance: assessment.includes("contradict") ? "contradict" : "support", fact_vote: true, fact_source: { tier: 1 } },
      { url: `https://www.people.com.cn/old/${claim.t}`, title: "旧来源二", stance: assessment.includes("contradict") ? "contradict" : "support", fact_vote: true, fact_source: { tier: 1 } },
    ],
    assessment_sources: [
      { url: `https://www.xinhuanet.com/old/${claim.t}`, title: "旧来源一", stance: assessment.includes("contradict") ? "contradict" : "support", fact_vote: true, fact_source: { tier: 1 } },
      { url: `https://www.people.com.cn/old/${claim.t}`, title: "旧来源二", stance: assessment.includes("contradict") ? "contradict" : "support", fact_vote: true, fact_source: { tier: 1 } },
    ],
    assessment_counts: assessment.includes("contradict")
      ? { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 2, tier2: 0 } }
      : { support: { tier1: 2, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } },
  };
  store.upsertVerification({
    content_id: ID1,
    claim_text: claim.text,
    claim_kind: claim.kind,
    claim_t: claim.t,
    verdict,
    reason: null,
    result,
    checked_at: checkedAt,
    model: "old-model",
    search_provider: "bocha",
  });
  return result;
}

test("旧结论重新核验遇临时故障时不覆盖为待补证，且 retryFailed 只继续核验未完成项", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  const c1 = makeClaim(1);
  const c2 = makeClaim(2);
  const c3 = makeClaim(3);
  seedVerdict(store, c1, { assessment: "strong_support", verdict: "consistent" });
  const oldC2 = seedVerdict(store, c2, { assessment: "strong_contradict", verdict: "contradicted" });
  const oldC3 = seedVerdict(store, c3, { assessment: "strong_contradict", verdict: "contradicted" });

  let failIds = new Set(["2", "3"]);
  let judgeFailId = null;
  let planCalls = 0;
  const queried = [];

  const ai = {
    model: "fake",
    async planVerification() {
      planCalls += 1;
      throw new Error("重核与续跑均不应重新抽取字幕");
    },
    async refineSearchPlan() {
      return { action: "stop", reason: "model_stop" };
    },
    async judgeStances({ claim, sources }) {
      if (judgeFailId && claim.text.includes(`第${judgeFailId}条`)) {
        return { stances: [], degraded: true, model: "fake" };
      }
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 6) })),
        model: "fake",
        degraded: false,
      };
    },
  };
  const search = {
    provider: "bocha",
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    async search(query) {
      queried.push(query);
      const id = query.slice(-1);
      if (failIds.has(id)) {
        return { ok: false, provider: "bocha", mode: "live", query, results: [], notes: { reason: "timeout", requests: 1 } };
      }
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query,
        notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 },
        results: [
          R("新华网：最新核实", `https://www.xinhuanet.com/new/${id}`, `对象${id}数据核实`, "xinhuanet.com"),
          R("人民网：最新核实", `https://www.people.com.cn/new/${id}`, `对象${id}数据核实二`, "people.com.cn"),
        ],
      };
    },
  };

  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "agent" });

  // 第 1 轮：force 重新核验 3 条，c1 成功，c2/c3 检索超时失败
  const rechecked = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(rechecked.last_round.recheck_stored, true);
  assert.equal(rechecked.last_round.status, "failed");
  assert.equal(rechecked.last_round.failed_claim_keys.length, 2, "c2 与 c3 应记入未完成清单");
  assert.equal(planCalls, 0);

  const afterRecheck = store.getVerifications(ID1);
  const v1 = afterRecheck.find((v) => v.claim.text === c1.text);
  const v2 = afterRecheck.find((v) => v.claim.text === c2.text);
  const v3 = afterRecheck.find((v) => v.claim.text === c3.text);
  assert.equal(v1.checked_at, T0, "c1 成功更新为新结论");
  assert.equal(v2.assessment, "strong_contradict", "c2 检索失败时必须保留旧结论，不能变成待补证");
  assert.equal(v2.checked_at, oldC2.checked_at);
  assert.equal(v3.assessment, "strong_contradict", "c3 检索失败时必须保留旧结论，不能变成待补证");
  assert.equal(v3.checked_at, oldC3.checked_at);

  // 第 2 轮：retryFailed 恢复 c2、但让 c3 判断降级（judge_unavailable）
  queried.length = 0;
  failIds = new Set();
  judgeFailId = "3";
  const retry1 = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retry1.last_round.retry_failed, true);
  assert.equal(retry1.last_round.status, "failed");
  assert.equal(retry1.last_round.reused, 1, "已成功的 c1 应直接复用");
  assert.equal(retry1.last_round.checked, 2, "只重跑上次失败的 c2 与 c3");
  assert.deepEqual(queried, ["对象2 测试查询 2", "对象3 测试查询 3"]);
  assert.equal(retry1.last_round.failed_claim_keys.length, 1, "仅剩 c3 未完成");
  assert.equal(planCalls, 0);

  const afterRetry1 = store.getVerifications(ID1);
  assert.equal(afterRetry1.find((v) => v.claim.text === c2.text).assessment, "strong_support", "c2 续跑成功并更新");
  assert.equal(afterRetry1.find((v) => v.claim.text === c3.text).assessment, "strong_contradict", "c3 判断降级仍保留旧结论");

  // 第 3 轮：retryFailed 恢复 c3，只跑最后 1 条
  queried.length = 0;
  judgeFailId = null;
  const retry2 = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retry2.last_round.status, "done");
  assert.equal(retry2.last_round.reused, 2, "c1、c2 均直接复用");
  assert.equal(retry2.last_round.checked, 1, "只重跑最后未完成的 c3");
  assert.deepEqual(queried, ["对象3 测试查询 3"]);
  assert.deepEqual(retry2.last_round.failed_claim_keys, []);
  assert.equal(store.getVerifications(ID1).find((v) => v.claim.text === c3.text).assessment, "strong_support");
  assert.equal(planCalls, 0);
  store.close();
});

test("recheckStored 触发 deadline 中断后，未触达的旧结论保留且 retryFailed 从断点继续", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  const c1 = makeClaim(1);
  const c2 = makeClaim(2);
  seedVerdict(store, c1, { assessment: "strong_support", verdict: "consistent" });
  const oldC2 = seedVerdict(store, c2, { assessment: "strong_contradict", verdict: "contradicted" });

  let clock = T0;
  const queried = [];
  const ai = {
    model: "fake",
    async planVerification() {
      throw new Error("不应重新抽取");
    },
    async refineSearchPlan() {
      return { action: "stop", reason: "model_stop" };
    },
    async judgeStances({ claim, sources }) {
      if (claim.text.includes("第1条")) clock += 250000; // 第 1 条完成立场判断后越过截止时间，令第 2 条未触达
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 6) })),
        model: "fake",
        degraded: false,
      };
    },
  };
  const search = {
    provider: "bocha",
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    async search(query) {
      queried.push(query);
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query,
        notes: { from_cache: false, fetched_at: clock, dropped: {}, requests: 1 },
        results: [
          R("新华网：核实", `https://www.xinhuanet.com/d/${query.slice(-1)}`, `数据核实`, "xinhuanet.com"),
          R("人民网：核实", `https://www.people.com.cn/d/${query.slice(-1)}`, `数据核实二`, "people.com.cn"),
        ],
      };
    },
  };

  const verifier = createVerifier({
    store,
    ai,
    search,
    now: () => clock,
    strategy: "agent",
    retryDeadlineBaseMs: 120000,
    retryDeadlinePerClaimMs: 30000,
  });

  const first = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(first.last_round.status, "failed");
  assert.equal(first.last_round.deadline_exceeded, true);
  assert.equal(first.last_round.checked, 1);
  assert.equal(first.last_round.failed_claim_keys.length, 1);
  assert.equal(store.getVerifications(ID1).find((v) => v.claim.text === c2.text).checked_at, oldC2.checked_at);

  queried.length = 0;
  const retried = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retried.last_round.status, "done");
  assert.equal(retried.last_round.reused, 1);
  assert.equal(retried.last_round.checked, 1);
  assert.deepEqual(queried, ["对象2 测试查询 2"]);
  assert.equal(store.getVerifications(ID1).find((v) => v.claim.text === c2.text).assessment, "strong_support");
  store.close();
});

test("search.js 解析 429 retry_after_s 并缩短熔断时间；批量重核与重试遇限流等待后自动完成", async () => {
  let clock = T0;
  const sleepCalls = [];
  const fakeSleep = async (ms) => {
    sleepCalls.push(ms);
    clock += ms;
  };
  let callNum = 0;
  const fetchImpl = async (_url, init) => {
    callNum += 1;
    const body = JSON.parse(init.body);
    // 第 2 次请求模拟中转站返回 429 + retry_after_s: 4
    if (callNum === 2) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => null },
        json: async () => ({ ok: false, error: { code: "rate_limited", retry_after_s: 4 } }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: "200",
        data: {
          webPages: {
            value: [
              { name: `新华网 ${body.query}`, url: `https://www.xinhuanet.com/r/${callNum}`, summary: `${body.query} 官方统计核实数据`, siteName: "新华网", datePublished: "2026-10-01" },
              { name: `人民网 ${body.query}`, url: `https://www.people.com.cn/r/${callNum}`, summary: `${body.query} 权威发布核实数据`, siteName: "人民网", datePublished: "2026-10-01" },
            ],
          },
        },
      }),
    };
  };

  const search = createSearch({
    provider: "bocha",
    apiKey: "sk-test",
    minIntervalMs: 0,
    now: () => clock,
    sleep: fakeSleep,
    fetchImpl,
  });

  const store = createStore({ file: ":memory:" });
  seed(store);
  const c1 = makeClaim(1);
  const c2 = makeClaim(2);
  seedVerdict(store, c1, { assessment: "strong_support", verdict: "consistent" });
  seedVerdict(store, c2, { assessment: "strong_contradict", verdict: "contradicted" });

  const ai = {
    model: "fake",
    async refineSearchPlan() { return { action: "stop", reason: "model_stop" }; },
    async judgeStances({ sources }) {
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 8) })),
        model: "fake",
        degraded: false,
      };
    },
  };

  const verifier = createVerifier({
    store,
    ai,
    search,
    now: () => clock,
    sleep: fakeSleep,
    strategy: "agent",
  });

  const out = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(out.last_round.status, "done");
  assert.equal(out.last_round.checked, 2);
  assert.deepEqual(out.last_round.failed_claim_keys, []);
  assert.ok(sleepCalls.includes(4250), `应按 4s retry_after_s + 250ms 缓冲等待，实际: ${JSON.stringify(sleepCalls)}`);
  assert.equal(callNum, 3, "第 2 次 429 后等待 4.25s 重试并成功");
  assert.equal(store.getVerifications(ID1).find((v) => v.claim.text === c2.text).assessment, "strong_support");
  store.close();
});

test("熔断期内触发 retryFailed 自动等待冷却后继续核验，且等待期间支持立即取消", async () => {
  let clock = T0;
  const sleeps = [];
  const fakeSleep = async (ms, signal) => {
    sleeps.push(ms);
    if (signal?.aborted) return;
    clock += ms;
  };
  let callNum = 0;
  const search = createSearch({
    provider: "bocha",
    apiKey: "sk-test",
    minIntervalMs: 0,
    now: () => clock,
    sleep: fakeSleep,
    fetchImpl: async (_url, init) => {
      callNum += 1;
      const body = JSON.parse(init.body);
      if (callNum === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => "10" },
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: "200",
          data: {
            webPages: {
              value: [
                { name: `新华网 ${body.query}`, url: `https://www.xinhuanet.com/b/${callNum}`, summary: `${body.query} 官方统计核实`, siteName: "新华网", datePublished: "2026-10-01" },
                { name: `人民网 ${body.query}`, url: `https://www.people.com.cn/b/${callNum}`, summary: `${body.query} 权威数据核实`, siteName: "人民网", datePublished: "2026-10-01" },
              ],
            },
          },
        }),
      };
    },
  });

  // 先触发一次 429，使 search 处于 10s 熔断期内（还剩 7s）
  const firstFail = await search.search("预热查询");
  assert.equal(firstFail.ok, false);
  assert.equal(firstFail.notes.reason, "rate_limited");
  assert.equal(firstFail.notes.retry_after_ms, 10000);
  clock += 3000;

  const store = createStore({ file: ":memory:" });
  seed(store);
  const c1 = makeClaim(1);
  // 写入一条 search_unavailable 待重试记录
  store.upsertVerification({
    content_id: ID1,
    claim_text: c1.text,
    claim_kind: c1.kind,
    claim_t: c1.t,
    verdict: "undetermined",
    reason: "search_unavailable",
    result: {
      claim: c1,
      verdict: "undetermined",
      reason: "search_unavailable",
      assessment: "undetermined",
      assessment_version: 1,
      assessment_label: "待补证",
      assessment_reason: "search_unavailable",
      source_policy_version: "2026-12-19a",
      strategy: "agent",
      checked_at: T0,
    },
    checked_at: T0,
  });

  const ai = {
    model: "fake",
    async refineSearchPlan() { return { action: "stop", reason: "model_stop" }; },
    async judgeStances({ sources }) {
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 8) })),
        model: "fake",
        degraded: false,
      };
    },
  };

  const verifier = createVerifier({ store, ai, search, now: () => clock, sleep: fakeSleep, strategy: "agent" });
  const retried = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retried.last_round.status, "done");
  assert.equal(retried.last_round.checked, 1);
  assert.ok(sleeps.includes(7250), `应等待剩余 7s 冷却 + 250ms 缓冲，实际: ${JSON.stringify(sleeps)}`);
  assert.equal(store.getVerifications(ID1)[0].assessment, "strong_support");

  // 验证等待期间 cancel 可立即释放，不阻塞
  let releaseCalled = false;
  const slowSearch = {
    provider: "bocha",
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {}, blocked: { reason: "rate_limited", until: clock + 30000 } }),
    async search(query) {
      return { ok: false, provider: "bocha", mode: "live", query, results: [], notes: { reason: "rate_limited", retry_after_ms: 30000, requests: 0 } };
    },
  };
  let startedSleepResolve = null;
  const startedSleep = new Promise((resolve) => { startedSleepResolve = resolve; });
  const cancellableVerifier = createVerifier({
    store,
    ai,
    search: slowSearch,
    now: () => clock,
    sleep: (_ms, signal) => new Promise((resolve) => {
      startedSleepResolve();
      signal?.addEventListener("abort", () => { releaseCalled = true; resolve(); }, { once: true });
    }),
    strategy: "agent",
  });
  const pendingRun = cancellableVerifier.run(ID1, { trigger: "manual", force: true });
  await startedSleep;
  const cancelled = cancellableVerifier.cancel(ID1);
  assert.equal(cancelled.cancelled, true);
  const runOut = await pendingRun;
  assert.equal(releaseCalled, true);
  assert.equal(runOut.status, "cancelled");
  store.close();
});

