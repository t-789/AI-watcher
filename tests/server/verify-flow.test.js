import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { findBannedWord } from "../../src/core/verify-text.js";
import { createFakeLabeler, startServer, callHttp } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-06T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

function seed(store, { type = "资讯", topic = "tech" } = {}) {
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "小米电视评测", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: topic, w: 1 }], value_notes: { content_type: type }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 10, t_end: 12, text: "原生刷新率提高到了180Hz" }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 150]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

const CLAIMS = [
  { text: "原生刷新率提高到了180Hz", kind: "number", source: "transcript", t: 97.4, query: "小米电视 180Hz" },
  { text: "新款标称3744个控色分区", kind: "number", source: "transcript", t: 107.4, query: "小米电视 3744 控色分区" },
];

// 假 AI：断言固定；立场由 stanceFor(claim, sources) 决定
function fakeAI(options = {}) {
  const calls = { claims: 0, stances: [] };
  return {
    calls,
    model: "fake",
    extractClaims: async () => {
      calls.claims += 1;
      return { claims: options.claims ?? CLAIMS, model: "fake", degraded: false, truncated: false };
    },
    judgeStances: async ({ claim, sources }) => {
      calls.stances.push({ claim: claim.text, ids: sources.map((s) => s.source_id) });
      if (options.degraded) return { stances: [], model: "fake", degraded: true };
      const pick = options.stanceFor ?? (() => "support");
      return { stances: sources.map((s) => ({ source_id: s.source_id, stance: pick(claim, s), quote: pick(claim, s) === "irrelevant" ? null : s.title.slice(0, 6), diff: pick(claim, s) === "contradict" ? "number" : null })), model: "fake", degraded: false };
    },
  };
}

const R = (title, url, snippet, site) => ({ title, url, snippet, site, published_at: "2026-09-23", engines: ["bing"] });
// 假检索：按 handler 返回；记录收到的查询
function fakeSearch(handler) {
  const queries = [];
  return {
    queries,
    provider: "fake",
    mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: { day: "2026-11-06", used: queries.length, limit: 50 } }),
    search: async (q) => {
      queries.push(q);
      return handler(q, queries.length);
    },
  };
}
const goodResults = (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [], dropped: {} }, results: [
  R("新华网：小米电视 180Hz 刷新率详解", "https://www.xinhuanet.com/a/1", "原生 180Hz 刷新率的详细参数说明与对比分析", "xinhuanet.com"),
  R("IT之家：小米电视 S Pro 上手", "https://www.ithome.com/b/2", "刷新率提升至 180Hz，竞技模式下可达更高水平测试", "ithome.com"),
  R("知乎：180Hz 有必要吗", "https://zhuanlan.zhihu.com/p/3", "我个人觉得对大多数人没有意义的讨论帖子内容", "zhihu.com"),
] });

async function harness({ search, ai, now } = {}) {
  const store = createStore();
  seed(store);
  const clock = { t: T0 };
  const theAI = ai ?? fakeAI();
  const verifier = createVerifier({ store, ai: theAI, search, now: now ?? (() => clock.t) });
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => clock.t }, verifier });
  const server = await startServer(app);
  return { ...server, store, clock, ai: theAI, verifier };
}

async function post(h, body = { content_id: ID1 }) {
  return callHttp(h.url, "POST", "/api/verify", body);
}
async function settled(h) {
  for (let i = 0; i < 200; i += 1) {
    const res = await callHttp(h.url, "GET", "/api/verify?content_id=" + ID1);
    if (res.json.status !== "running") return res.json;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("核验一直在 running");
}

test("POST→GET：每条断言经 检索→选来源→立场→聚合 得到结论并落库；档位 4 只作相关链接，不送去判断", async (t) => {
  const search = fakeSearch((q) => goodResults(q));
  const h = await harness({ search });
  t.after(() => h.close());
  const started = await post(h);
  assert.equal(started.status, 200);
  assert.equal(started.json.status, "running");
  const out = await settled(h);
  assert.equal(out.status, "done");
  assert.equal(out.claims.length, 2);
  const v = out.claims[0].verification;
  assert.equal(v.verdict, "consistent");
  assert.deepEqual(v.counts, { S: 2, C: 0, independent: 2 });
  assert.deepEqual(v.sources.map((s) => s.site), ["xinhuanet.com", "ithome.com"]);
  assert.deepEqual(v.related.map((s) => s.site), ["zhihu.com"]);
  assert.ok(v.text.includes("视频中的这句话：「原生刷新率提高到了180Hz」") && v.text.includes("依据范围"));
  assert.equal(findBannedWord(v.text), null);
  assert.equal(v.search_provider, "fake");
  assert.equal(h.ai.calls.stances.length, 2, "每条断言 1 次立场判断");
  assert.ok(h.ai.calls.stances.every((c) => c.ids.length === 2), "知乎（档位 4）没有被送去判断");
  assert.deepEqual(search.queries, ["小米电视 180Hz", "小米电视 3744 控色分区"], "检索只用断言的 query 字段");
  assert.equal(h.store.getVerifications(ID1).length, 2);
  assert.equal(out.popup, null, "consistent 不主动弹出");
});

test("严：来源里只有 1 个反驳 → undetermined，不弹窗；2 个独立有效反驳（含档位 2）→ contradicted 并弹窗", async (t) => {
  const mixed = fakeSearch((q) => goodResults(q));
  const one = await harness({ search: mixed, ai: fakeAI({ stanceFor: (c, s) => (s.site === "xinhuanet.com" ? "contradict" : "irrelevant") }) });
  t.after(() => one.close());
  await post(one);
  const a = await settled(one);
  assert.equal(a.claims[0].verification.verdict, "undetermined");
  assert.equal(a.claims[0].verification.reason, "conflict_unclear");
  assert.equal(a.popup, null);

  const two = await harness({ search: fakeSearch((q) => goodResults(q)), ai: fakeAI({ stanceFor: (c) => (c.text.includes("180Hz") ? "contradict" : "support") }) });
  t.after(() => two.close());
  await post(two);
  const b = await settled(two);
  assert.equal(b.claims[0].verification.verdict, "contradicted");
  assert.equal(b.claims[1].verification.verdict, "consistent");
  assert.equal(b.popup, 0, "弹出的是 contradicted 的那一条");
  assert.equal(findBannedWord(b.claims[0].verification.text), null);
});

test("检索不可用（额度耗尽/服务不可达/未启用）→ undetermined + 原因，且不调用立场判断", async (t) => {
  for (const [reason, detail] of [["budget_exhausted", "budget_exhausted"], ["unreachable", "unreachable"], ["no_api_key", "disabled"]]) {
    const h = await harness({ search: fakeSearch((q) => ({ ok: false, query: q, results: [], notes: { reason } })) });
    await post(h);
    const out = await settled(h);
    const v = out.claims[0].verification;
    assert.deepEqual([v.verdict, v.reason, v.detail], ["undetermined", "search_unavailable", detail], reason);
    assert.equal(h.ai.calls.stances.length, 0);
    await h.close();
  }
  const none = await harness({ search: null });
  t.after(() => none.close());
  await post(none);
  assert.equal((await settled(none)).claims[0].verification.detail, "disabled");
});

test("引擎失败 ≠ 没搜到：结果 0 条（没有被过滤丢弃）且有引擎无响应 → search_unavailable，不说「没有检索到相关来源」，且下次会重试", async (t) => {
  let call = 0;
  const empty = (q) => ({ ok: true, query: q, results: [], notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [{ engine: "bing", reason: "HTTP connection error" }], dropped: { google: 0, duplicate: 0, irrelevant: 0, invalid: 0 } } });
  const search = fakeSearch((q) => (++call <= 2 ? empty(q) : goodResults(q)));
  const h = await harness({ search });
  t.after(() => h.close());
  await post(h);
  const v = (await settled(h)).claims[0].verification;
  assert.deepEqual([v.verdict, v.reason, v.detail], ["undetermined", "search_unavailable", "engines_unresponsive"]);
  assert.match(v.text, /部分检索引擎暂时无响应/);
  assert.doesNotMatch(v.text, /没有检索到相关来源/);
  assert.equal((await post(h)).json.status, "running", "临时故障，下次点核验要重试");
  assert.equal((await settled(h)).claims[0].verification.verdict, "consistent");
});

test("真的搜到了但都被相关度过滤掉 → 仍是 no_sources（那是「搜到了但都不相关」）", async (t) => {
  const search = fakeSearch((q) => ({ ok: true, query: q, results: [], notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [{ engine: "bing", reason: "x" }], dropped: { irrelevant: 7 } } }));
  const h = await harness({ search });
  t.after(() => h.close());
  await post(h);
  assert.equal((await settled(h)).claims[0].verification.reason, "no_sources");
});

test("立场判断降级（无 key/失败）→ undetermined/judge_unavailable", async (t) => {
  const h = await harness({ search: fakeSearch((q) => goodResults(q)), ai: fakeAI({ degraded: true }) });
  t.after(() => h.close());
  await post(h);
  const v = (await settled(h)).claims[0].verification;
  assert.deepEqual([v.verdict, v.reason], ["undetermined", "judge_unavailable"]);
});

test("临时故障不当作已核验：第一次检索失败，再点核验会重试并得到真结论", async (t) => {
  let call = 0;
  const search = fakeSearch((q) => (++call <= 2 ? { ok: false, query: q, results: [], notes: { reason: "timeout" } } : goodResults(q)));
  const h = await harness({ search });
  t.after(() => h.close());
  await post(h);
  assert.equal((await settled(h)).claims[0].verification.reason, "search_unavailable");
  const again = await post(h);
  assert.equal(again.json.status, "running", "不是 done：临时故障要重试");
  assert.equal((await settled(h)).claims[0].verification.verdict, "consistent");
});

test("已有未过期结论 → POST 直接 done 不再检索；force 重跑；超过有效期也重跑", async (t) => {
  const search = fakeSearch((q) => goodResults(q));
  const h = await harness({ search });
  t.after(() => h.close());
  await post(h);
  await settled(h);
  assert.equal(search.queries.length, 2);
  assert.equal((await post(h)).json.status, "done");
  assert.equal(search.queries.length, 2);
  await post(h, { content_id: ID1, force: true });
  await settled(h);
  assert.equal(search.queries.length, 4);
  h.clock.t += 3 * 86400000 + 1000;
  assert.equal((await post(h)).json.status, "running", "过期后重跑");
  await settled(h);
  assert.equal(search.queries.length, 6);
});

test("并发：同一内容同时 POST 两次只跑一遍", async (t) => {
  const search = fakeSearch(async (q) => {
    await new Promise((r) => setTimeout(r, 20));
    return goodResults(q);
  });
  const h = await harness({ search });
  t.after(() => h.close());
  const [a, b] = await Promise.all([post(h), post(h)]);
  assert.equal(a.json.status, "running");
  assert.equal(b.json.status, "running");
  await settled(h);
  assert.equal(search.queries.length, 2);
});

test("门控不通过（娱乐类）→ 不检索、不判断、不落库", async (t) => {
  const store = createStore();
  seed(store, { type: "娱乐" });
  const search = fakeSearch((q) => goodResults(q));
  const ai = fakeAI();
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const server = await startServer(createApp({ store, labeler: createFakeLabeler(), clock: { now: () => T0 }, verifier }));
  t.after(() => server.close());
  await callHttp(server.url, "POST", "/api/verify", { content_id: ID1 });
  const res = await callHttp(server.url, "GET", "/api/verify?content_id=" + ID1);
  assert.equal(res.json.gate.status, "not_applicable");
  assert.equal(search.queries.length, 0);
  assert.equal(ai.calls.stances.length, 0);
  assert.equal(store.getVerifications(ID1).length, 0);
});

test("接口校验：缺 content_id 400、不存在 404、未注入 verifier 如实说未启用", async (t) => {
  const h = await harness({ search: fakeSearch((q) => goodResults(q)) });
  t.after(() => h.close());
  assert.equal((await callHttp(h.url, "POST", "/api/verify", {})).status, 400);
  assert.equal((await callHttp(h.url, "POST", "/api/verify", { content_id: "nope" })).status, 404);
  const store = createStore();
  seed(store);
  const bare = await startServer(createApp({ store, labeler: createFakeLabeler(), clock: { now: () => T0 } }));
  t.after(() => bare.close());
  const off = await callHttp(bare.url, "POST", "/api/verify", { content_id: ID1 });
  assert.equal(off.json.enabled, false);
});

test("POST /api/verify/feedback：wrong/mute 落库；非法 kind 400；没有该内容/断言 404", async (t) => {
  const h = await harness({ search: fakeSearch((q) => goodResults(q)) });
  t.after(() => h.close());
  await post(h);
  await settled(h);
  const fb = (body) => callHttp(h.url, "POST", "/api/verify/feedback", body);
  const claim_text = CLAIMS[0].text;
  assert.equal((await fb({ content_id: ID1, claim_text, kind: "wrong" })).status, 200);
  assert.equal((await fb({ content_id: ID1, claim_text, kind: "mute" })).status, 200);
  assert.deepEqual(h.store.getVerifyFeedback(ID1).map((f) => f.kind), ["wrong", "mute"]);
  assert.equal((await fb({ content_id: ID1, claim_text, kind: "bad" })).status, 400);
  assert.equal((await fb({ content_id: "nope", claim_text, kind: "wrong" })).status, 404);
  assert.equal((await fb({ content_id: ID1, claim_text: "没核验过的断言", kind: "wrong" })).status, 404);
  assert.equal((await fb({ content_id: ID1, kind: "wrong" })).status, 400);
});

test("reset 清空核验结论与反馈；export 带上它们；GET 的阶段 1 字段形状保持不变", async (t) => {
  const h = await harness({ search: fakeSearch((q) => goodResults(q)) });
  t.after(() => h.close());
  await post(h);
  const out = await settled(h);
  for (const key of ["gate", "coverage", "transcript", "basis", "claims", "search", "degraded"]) assert.ok(key in out, key);
  await callHttp(h.url, "POST", "/api/verify/feedback", { content_id: ID1, claim_text: CLAIMS[0].text, kind: "wrong" });
  const exported = (await callHttp(h.url, "GET", "/api/export")).text;
  assert.match(exported, /"type":"verification"/);
  assert.match(exported, /"type":"verify_feedback"/);
  await callHttp(h.url, "POST", "/api/reset", { confirm: true });
  assert.equal(h.store.getVerifications(ID1).length, 0);
  assert.equal(h.store.getVerifyFeedback().length, 0);
});

test("store：核验结论按 (content_id, claim_text) 更新而不是重复；按 t 排序；往返不丢字段", () => {
  const store = createStore();
  const row = (text, t, verdict) => ({ content_id: "c1", claim_text: text, claim_kind: "number", claim_t: t, verdict, reason: null, result: { claim: { text }, verdict, nested: { a: [1, 2] } }, thresholds_used: { x: 1 }, checked_at: 5, model: "m", search_provider: "p" });
  store.upsertVerification(row("后", 50, "consistent"));
  store.upsertVerification(row("先", 10, "undetermined"));
  store.upsertVerification(row("后", 50, "contradicted"));
  const got = store.getVerifications("c1");
  assert.deepEqual(got.map((v) => [v.claim.text, v.verdict]), [["先", "undetermined"], ["后", "contradicted"]]);
  assert.deepEqual(got[1].nested, { a: [1, 2] });
});
