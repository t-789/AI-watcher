import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createSearch, createSearchChain } from "../../src/server/search.js";
import { createVerifier } from "../../src/server/verifier.js";
import { callHandler } from "../datasets/offline-http.mjs";

const T0 = Date.parse("2026-12-10T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1retry0001/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

function seed(store, id = ID1) {
  store.upsertItem({
    content_id: id,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(URL1),
    title: "年度数据核对测试视频",
    url: URL1,
    desc: "简介",
    comments: [],
    duration_s: 300,
    topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(id, [{ t: 10, t_end: 14, text: "年度数据一二三四五" }]);
  store.setCoverage({ content_id: id, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const makeClaim = (idx) => ({
  text: `测试说法第${idx}条的数值为${idx * 10}万`,
  kind: "number",
  source: "transcript",
  t: idx * 10,
  query: `测试查询 ${idx}`,
  context: { entity: `对象${idx}`, qualifiers: [], title: "年度数据核对测试视频", lines: [] },
});

const R = (title, url, snippet, site) => ({
  title,
  url,
  snippet,
  site,
  published_at: "2026-10-01",
  engines: ["bocha"],
});

test("retry_failed：只重试失败项，不重跑已成功的 fresh 断言（跳过冗余抽取）", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  const c1 = makeClaim(1);
  const c2 = makeClaim(2);
  let extractCalls = 0;
  let searchFailC2 = true;
  const searchQueries = [];
  const searchTimeouts = [];
  const judgedClaims = [];

  const ai = {
    model: "fake",
    async extractClaims() {
      extractCalls += 1;
      return { claims: [c1, c2], model: "fake", degraded: false };
    },
    async judgeStances({ claim, sources }) {
      judgedClaims.push(claim.text);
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
    async search(query, opts = {}) {
      searchQueries.push(query);
      searchTimeouts.push(opts.timeoutMs ?? null);
      if (query.includes("2") && searchFailC2) {
        return { ok: false, provider: "bocha", mode: "live", query, results: [], notes: { reason: "timeout", requests: 1 } };
      }
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query,
        notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 },
        results: [
          R("新华网：核实报道", `https://www.xinhuanet.com/n/${query.slice(-1)}`, `对象核实数据`, "xinhuanet.com"),
          R("人民网：核实报道", `https://www.people.com.cn/n/${query.slice(-1)}`, `对象核实数据二`, "people.com.cn"),
        ],
      };
    },
  };

  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "legacy" });
  const first = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(first.last_round.status, "failed");
  assert.equal(extractCalls, 1);
  assert.equal(first.verifications.find((v) => v.claim.text === c1.text).assessment, "strong_support");
  assert.equal(first.verifications.find((v) => v.claim.text === c2.text).assessment_reason, "search_unavailable");

  // 恢复查询 2，发起 retry_failed
  searchQueries.length = 0;
  searchTimeouts.length = 0;
  judgedClaims.length = 0;
  searchFailC2 = false;

  const retried = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retried.last_round.retry_failed, true);
  assert.equal(retried.last_round.status, "done");
  assert.equal(retried.last_round.reused, 1, "已成功的 c1 应直接复用");
  assert.equal(retried.last_round.checked, 1, "只重跑失败的 c2");
  assert.equal(extractCalls, 1, "纯 TRANSIENT 失败重试不重复调用 extractClaims");
  assert.deepEqual(searchQueries, ["测试查询 2"], "只对失败的 c2 发起检索");
  assert.deepEqual(searchTimeouts, [15000], "重试模式检索超时应放宽至 15000ms");
  assert.deepEqual(judgedClaims, [c2.text], "只对失败的 c2 进行立场判断");
  assert.equal(retried.verifications.find((v) => v.claim.text === c2.text).assessment, "strong_support");
  store.close();
});

test("retry_failed：超过 maxClaims（5 条）一次全部跑完，并解除 agent 单轮外部检索门槛与按条数线性放宽超时", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  const claims = [1, 2, 3, 4, 5].map((i) => ({
    ...makeClaim(i),
    plan: { question: `问题${i}`, evidence_needed: "官方数据", anchors: [], query: `测试查询 ${i}`, query_source: "model", problem: null },
  }));

  // 先让首轮部分失败且留下 pending_budget（默认 standard maxClaims=3，共 5 条会留 2 条到 pending）
  let failPhase = true;
  const queries = [];
  const timeouts = [];
  const ai = {
    model: "fake",
    async planVerification() {
      return { claims, deferred: [], plan_version: "1", degraded: false };
    },
    async selectClaims({ claims: cands }) {
      return {
        picked: [0, 1, 2],
        pending_budget: [{ i: 3 }, { i: 4 }],
        skipped_known: [],
        unselected: [],
        degraded: false,
      };
    },
    async refineSearchPlan() {
      return { action: "stop", reason: "model_stop" };
    },
    async judgeStances({ sources }) {
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 5) })),
        model: "fake",
        degraded: false,
      };
    },
  };
  const search = {
    provider: "bocha",
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    async search(query, opts = {}) {
      queries.push(query);
      timeouts.push(opts.timeoutMs ?? null);
      if (failPhase && (query.includes("2") || query.includes("3"))) {
        return { ok: false, provider: "bocha", mode: "live", query, results: [], notes: { reason: "timeout", requests: 1 } };
      }
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query,
        notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 },
        results: [
          R("新华网：核实", `https://www.xinhuanet.com/k/${query.slice(-1)}`, `数据核实`, "xinhuanet.com"),
          R("人民网：核实", `https://www.people.com.cn/k/${query.slice(-1)}`, `数据核实二`, "people.com.cn"),
        ],
      };
    },
  };

  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "agent" });
  const first = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(first.last_round.status, "failed");
  assert.equal(first.verifications.length, 3);

  // 恢复检索，现在待重试共 4 条：c2(failed), c3(failed), c4(pending), c5(pending)
  failPhase = false;
  queries.length = 0;
  timeouts.length = 0;
  const retried = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retried.last_round.status, "done");
  assert.equal(retried.last_round.reused, 1, "c1 应被复用");
  assert.equal(retried.last_round.checked, 4, "4 条失败/待办项应不受 maxClaims=3 限制一次跑完");
  assert.equal(queries.length, 4);
  assert.ok(timeouts.every((t) => t === 15000), "每条重试检索超时均为 15000ms");
  // 120000 + 4 * 30000 = 240000
  assert.equal(retried.last_round.plan_limits.roundDeadlineMs, 240000);
  assert.equal(retried.last_round.plan_limits.maxExternalRequestsPerRound, null, "解除单轮外部请求门槛");
  assert.equal(retried.verifications.length, 5);
  assert.ok(retried.verifications.every((v) => v.assessment === "strong_support"));
  store.close();
});

test("retry_failed：上一轮抽取失败（extract_unavailable）时重新执行抽取并完成核验", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  let extractFailed = true;
  const c1 = makeClaim(1);
  const ai = {
    model: "fake",
    async extractClaims() {
      if (extractFailed) return { claims: [], model: "fake", degraded: true };
      return { claims: [c1], model: "fake", degraded: false };
    },
    async judgeStances({ sources }) {
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.snippet.slice(0, 5) })),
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
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query,
        notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 },
        results: [
          R("新华网：核实", "https://www.xinhuanet.com/e/1", "核实数据", "xinhuanet.com"),
          R("人民网：核实", "https://www.people.com.cn/e/1", "核实数据二", "people.com.cn"),
        ],
      };
    },
  };
  const verifier = createVerifier({ store, ai, search, now: () => T0, strategy: "legacy" });
  const first = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(first.last_round.status, "failed");
  assert.deepEqual(first.last_round.errors, ["extract_unavailable"]);

  extractFailed = false;
  const retried = await verifier.run(ID1, { trigger: "manual", retryFailed: true });
  assert.equal(retried.last_round.status, "done");
  assert.equal(retried.last_round.checked, 1);
  assert.equal(retried.verifications.length, 1);
  store.close();
});

test("search.js：单次 search() 与 createSearchChain() 透传 timeoutMs 覆盖", async () => {
  let seenSignalAbortedAfter = null;
  const s = createSearch({
    provider: "bocha",
    apiKey: "test-key",
    timeoutMs: 100,
    minIntervalMs: 0,
    fetchImpl: async (_url, init) => {
      await new Promise((resolve) => {
        if (init.signal.aborted) return resolve();
        init.signal.addEventListener("abort", () => {
          seenSignalAbortedAfter = init.signal.reason?.name || "aborted";
          resolve();
        }, { once: true });
        setTimeout(resolve, 60);
      });
      if (init.signal.aborted) {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: "200",
          data: { webPages: { value: [{ name: "测试标题", url: "https://example.com/1", summary: "测试摘要 测试查询" }] } },
        }),
      };
    },
  });
  const chain = createSearchChain([s]);
  // 设成 25ms：60ms 响应前就会触发 TimeoutError
  const shortFail = await chain.search("测试查询", { timeoutMs: 25 });
  assert.equal(shortFail.ok, false);
  assert.equal(shortFail.notes.reason, "timeout");
  assert.equal(seenSignalAbortedAfter, "TimeoutError");

  // 设成 200ms：60ms 响应成功
  const longOk = await chain.search("测试查询", { timeoutMs: 200 });
  assert.equal(longOk.ok, true);
});

test("POST /api/verify：仅手动触发接受 retry_failed，自动触发忽略", async () => {
  const store = createStore({ file: ":memory:" });
  seed(store);
  const received = [];
  const verifier = {
    async start(contentId, opts) {
      received.push({ contentId, opts });
      return { status: "running" };
    },
    async verify() { return { claims: [] }; },
    peek() { return { status: "idle" }; },
  };
  const app = createApp({ store, verifier, clock: { now: () => T0 } });

  const autoRes = await callHandler(app, "POST", "/api/verify", { url: URL1, trigger: "auto", retry_failed: true });
  assert.equal(autoRes.status, 200);
  assert.equal(received[0].opts.retryFailed, false);

  const manualRes = await callHandler(app, "POST", "/api/verify", { url: URL1, trigger: "manual", retry_failed: true });
  assert.equal(manualRes.status, 200);
  assert.equal(received[1].opts.retryFailed, true);
  store.close();
});
