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
  // P1-13：未配置检索（显式 search: null）时前置拦截，不调用模型，直接返回 search_unavailable
  const none = await harness({ search: null });
  t.after(() => none.close());
  const blockedStart = await post(none);
  assert.equal(blockedStart.json.status, "search_unavailable");
  assert.equal(blockedStart.json.search.mode, "disabled");
  const peeked = (await callHttp(none.url, "GET", "/api/verify?peek=1&content_id=" + ID1)).json;
  assert.equal(peeked.status, "search_unavailable");
  assert.equal(peeked.last_round.status, "search_unavailable");
  assert.equal(peeked.search.mode, "disabled");
  assert.equal(none.ai.calls.claims, 0, "未配置检索服务时不先抽取断言");
  assert.equal(none.ai.calls.stances.length, 0);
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

test("已有结论 → POST 直接 done 不再检索；force 重跑；超过有效期仍冻结不重跑", async (t) => {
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
  assert.equal((await post(h)).json.status, "done", "过期后不点重新核验不重跑");
  assert.equal(search.queries.length, 4, "已审核完毕的断言冻结，不再重新检索");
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

// ---- 结论不确定时补问另一家服务商（两家覆盖互补，见 docs/PLAN-VERIFY.md「博查与备用链」）----
// 假备用链：不带 only 时只问博查；带 only 时问指定的家。记录每次调用。
function fakeChain(handlers) {
  const calls = [];
  return {
    calls,
    provider: "bocha>deepseek",
    providerNames: ["bocha", "deepseek"],
    mode: "live",
    status: () => ({ mode: "live", provider: "bocha>deepseek", reason: null, budget: { day: "2026-11-06", used: calls.length, limit: 50 } }),
    search: async (q, options = {}) => {
      const names = options.only ?? ["bocha"];
      calls.push({ q, only: options.only ?? null });
      const name = names[0];
      const out = handlers[name](q);
      return { ...out, provider: name, notes: { ...out.notes, attempts: [{ provider: name, ok: out.ok, results: out.results?.length ?? 0 }] } };
    },
  };
}
const res = (items) => ({ ok: true, query: "q", results: items, notes: { from_cache: false, fetched_at: T0, unresponsive_engines: [], dropped: {} } });
const BOCHA_JUNK = () => res([
  R("门户甲：电视选购指南与价格", "https://www.people.com.cn/a", "各种电视的选购建议与价格走势，与具体参数无关的泛泛介绍内容", "people.com.cn"),
  R("门户乙：2026 年电视市场回顾", "https://www.chinanews.com.cn/b", "全年电视出货量与品牌格局的回顾分析，没有提到任何具体型号", "chinanews.com.cn"),
]);
const SEARX_FACTS = () => res([
  R("新华网：小米电视 S Pro 参数披露", "https://www.xinhuanet.com/c", "官方披露的详细参数包括控色分区数量与刷新率等关键指标说明", "xinhuanet.com"),
  R("IT之家：小米电视 S Pro 上手评测", "https://www.ithome.com/d", "上手体验与实测数据，包含背光分区与峰值亮度的测试结果记录", "ithome.com"),
]);
const oneClaim = [{ text: "新款标称3744个控色分区", kind: "number", source: "transcript", t: 107.4, query: "小米电视 3744 控色分区" }];

test("补问：博查的结果都与断言无关 → 结论 no_relevant → 补问另一家，合并后重判；记录来源与补问过程", async (t) => {
  const search = fakeChain({ bocha: BOCHA_JUNK, deepseek: SEARX_FACTS });
  const ai = fakeAI({ claims: oneClaim, stanceFor: (c, s) => (["xinhuanet.com", "ithome.com"].includes(s.site) ? "support" : "irrelevant") });
  const h = await harness({ search, ai });
  t.after(() => h.close());
  await post(h);
  const v = (await settled(h)).claims[0].verification;
  assert.equal(v.verdict, "consistent", "补问后拿到 2 个独立支持");
  assert.deepEqual(search.calls, [{ q: "小米电视 3744 控色分区", only: null }, { q: "小米电视 3744 控色分区", only: ["deepseek"] }]);
  assert.equal(ai.calls.stances.length, 2, "第一轮 + 合并后的第二轮各判断一次");
  assert.equal(v.search_provider, "bocha+deepseek");
  assert.deepEqual(v.search_notes.search_runs.map(({ step, provider, ok }) => [step, provider, ok]),
    [["search", "bocha", true], ["escalation", "deepseek", true]]);
  assert.deepEqual([v.search_notes.escalation.asked, v.search_notes.escalation.added, v.search_notes.escalation.before_reason], [["deepseek"], 2, "no_relevant"]);
  assert.deepEqual(ai.calls.stances[1].ids.length, 4, "第二轮看到的是合并后的 4 个来源");
});

test("一个二档反驳结束本轮；旧客户端仍收到单方异议且不弹窗", async (t) => {
  const bochaOne = () => res([R("新华网：参数公告", "https://www.xinhuanet.com/x", "公告中列明的分区数量与视频所说的不同，数量更少一些的说明文字", "xinhuanet.com"), ...BOCHA_JUNK().results]);
  const search = fakeChain({ bocha: bochaOne, deepseek: SEARX_FACTS });
  const ai = fakeAI({ claims: oneClaim, stanceFor: (c, s) => (["xinhuanet.com", "ithome.com"].includes(s.site) ? "contradict" : "irrelevant") });
  const h = await harness({ search, ai });
  t.after(() => h.close());
  await post(h);
  const out = await settled(h);
  const result = out.claims[0].verification;
  assert.equal(result.assessment, "weak_contradict");
  assert.deepEqual([result.verdict, result.reason], ["undetermined", "conflict_unclear"]);
  assert.equal(out.popup, null);
  assert.equal(search.calls.length, 1);
});

test("不补问：结论已经确定（consistent / contradicted / partially_off）只检索一次", async (t) => {
  const search = fakeChain({ bocha: SEARX_FACTS, deepseek: () => { throw new Error("不应被调用"); } });
  const h = await harness({ search, ai: fakeAI({ claims: oneClaim, stanceFor: () => "support" }) });
  t.after(() => h.close());
  await post(h);
  assert.equal((await settled(h)).claims[0].verification.verdict, "consistent");
  assert.equal(search.calls.length, 1);
});

test("不补问：备用链已经问过两家（主服务商失败/空 → 兜底已用过），或服务不可用（search_unavailable）", async (t) => {
  const asked = fakeChain({ bocha: BOCHA_JUNK, deepseek: SEARX_FACTS });
  const original = asked.search;
  asked.search = async (q, o) => { const out = await original(q, o); return { ...out, notes: { ...out.notes, attempts: [{ provider: "bocha", ok: true, results: 0 }, { provider: "deepseek", ok: true, results: 2 }] } }; };
  const h = await harness({ search: asked, ai: fakeAI({ claims: oneClaim, stanceFor: () => "irrelevant" }) });
  t.after(() => h.close());
  await post(h);
  assert.equal((await settled(h)).claims[0].verification.reason, "no_relevant");
  assert.equal(asked.calls.length, 1, "两家都问过了，没有可补问的");

  const down = fakeChain({ bocha: (q) => ({ ok: false, query: q, results: [], notes: { reason: "quota_exhausted" } }), deepseek: SEARX_FACTS });
  const h2 = await harness({ search: down, ai: fakeAI({ claims: oneClaim }) });
  t.after(() => h2.close());
  await post(h2);
  assert.equal((await settled(h2)).claims[0].verification.reason, "search_unavailable");
  assert.equal(down.calls.length, 1, "服务故障不走补问（故障由备用链自己处理）");
});

test("补问失败或没有结果 → 保留原结论，记录补问情况，不多花一次判断", async (t) => {
  const search = fakeChain({ bocha: BOCHA_JUNK, deepseek: (q) => ({ ok: false, query: q, results: [], notes: { reason: "unreachable" } }) });
  const ai = fakeAI({ claims: oneClaim, stanceFor: () => "irrelevant" });
  const h = await harness({ search, ai });
  t.after(() => h.close());
  await post(h);
  const v = (await settled(h)).claims[0].verification;
  assert.equal(v.reason, "no_relevant");
  assert.equal(v.search_provider, "bocha");
  assert.deepEqual([v.search_notes.escalation.added, v.search_notes.escalation.reason], [0, "unreachable"]);
  assert.equal(ai.calls.stances.length, 1);
});

test("只有一个检索服务商（没有 providerNames）时不补问", async (t) => {
  const search = fakeSearch((q) => goodResults(q));
  const h = await harness({ search, ai: fakeAI({ claims: oneClaim, stanceFor: () => "irrelevant" }) });
  t.after(() => h.close());
  await post(h);
  assert.equal((await settled(h)).claims[0].verification.reason, "no_relevant");
  assert.equal(search.queries.length, 1);
});

test("浮层用：url 代替 content_id 定位内容；peek=1 只读已存结论，不调模型、不检索", async (t) => {
  const search = fakeSearch((q) => goodResults(q));
  const h = await harness({ search });
  t.after(() => h.close());
  const pageUrl = "https://www.bilibili.com/video/BV1wcxi6zEsG/?spm_id_from=333.788&vd_source=x";
  const peekPath = "/api/verify?peek=1&url=" + encodeURIComponent(pageUrl);

  const before = await callHttp(h.url, "GET", peekPath);
  assert.equal(before.status, 200);
  assert.equal(before.json.content_id, ID1, "带参数的页面地址按入库同一套规范化定位");
  assert.equal(before.json.gate.status, "eligible");
  assert.equal(before.json.status, "idle");
  assert.deepEqual(before.json.verifications, []);
  assert.equal(before.json.transcript.subtitle_seen, true);
  assert.equal(h.ai.calls.claims, 0, "peek 不抽断言");

  const started = await callHttp(h.url, "POST", "/api/verify", { url: pageUrl });
  assert.equal(started.json.content_id, ID1);
  await settled(h);
  const claimCalls = h.ai.calls.claims;
  const after = await callHttp(h.url, "GET", peekPath);
  assert.equal(after.json.status, "done");
  assert.equal(after.json.verifications.length, 2);
  assert.equal(after.json.popup, null);
  assert.equal(h.ai.calls.claims, claimCalls, "peek 不抽断言");
  assert.equal(search.queries.length, 2, "peek 不检索");

  const fb = await callHttp(h.url, "POST", "/api/verify/feedback", { url: pageUrl, claim_text: CLAIMS[0].text, kind: "wrong" });
  assert.equal(fb.status, 200);
  assert.equal((await callHttp(h.url, "GET", "/api/verify?peek=1")).status, 400, "既没有 content_id 也没有 url → 400");
  assert.equal((await callHttp(h.url, "GET", "/api/verify?peek=1&url=" + encodeURIComponent("https://www.bilibili.com/video/BVnope/"))).status, 404);
});

test("来源分级规则更新后，普通核验仍冻结旧策略结论，force 才按新策略重核", async (t) => {
  const search = fakeSearch((q) => goodResults(q));
  const h = await harness({ search });
  t.after(() => h.close());
  await post(h); await settled(h);
  for (const result of h.store.getVerifications(ID1)) {
    const old = { ...result, source_policy_version: "old-policy" };
    h.store.upsertVerification({ content_id: ID1, claim_text: old.claim.text, result: old, checked_at: old.checked_at });
  }
  const before = search.queries.length;
  assert.equal((await post(h)).json.status, "done", "旧策略已完成结论冻结，普通核验不重跑");
  assert.ok(h.store.getVerifications(ID1).every((v) => v.source_policy_version === "old-policy"));
  assert.equal(search.queries.length, before, "普通核验不发起新检索");
  assert.equal((await post(h, { content_id: ID1, force: true })).json.status, "running", "重新核验才按新策略重跑");
  await settled(h);
  assert.ok(search.queries.length > before);
  assert.ok(h.store.getVerifications(ID1).every((v) => v.source_policy_version !== "old-policy"));
});

test("peek：后续轮次没抽到新断言时，已有结论仍算 done，不能退回「没有可核验的说法」", async () => {
  const store = createStore();
  seed(store);
  const options = {};
  const ai = fakeAI(options);
  const clock = { t: T0 };
  const verifier = createVerifier({ store, ai, search: fakeSearch(goodResults), now: () => clock.t });
  await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(verifier.peek(ID1).status, "done");
  // 新字幕进来，但这一轮抽不出新的可核验陈述
  store.upsertSegments(ID1, [{ t: 40, t_end: 42, text: "这里是一句新字幕但没有可核验的具体陈述" }]);
  options.claims = [];
  await verifier.run(ID1, { trigger: "manual" });
  const out = verifier.peek(ID1);
  assert.equal(out.last_round.status, "no_claims", "最后一轮确实没抽到新断言");
  assert.equal(out.verifications.length, 2);
  assert.equal(out.status, "done", "但已有结论还在，界面不能说「没有可核验的说法」");
});
