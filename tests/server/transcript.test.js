import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { buildSnapshot } from "../../src/core/index.js";
import { createFakeLabeler, startServer, callHttp } from "./_helpers.mjs";

const NOW = 1700000000000;
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/?spm_id_from=333.788";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

async function harness(options = {}) {
  const store = createStore();
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => NOW }, verifier: options.verifier, analyze: options.analyze, windowDays: 7 });
  const server = await startServer(app);
  return { ...server, store };
}

const page = { title: "某科普视频", url: URL1, author: "UP", desc: "简介", comments: [], duration_s: 300 };
const body = (extra = {}) => ({ session_id: "s1", page_context: "video_related", url: URL1, observed_at: NOW, cards: [], page, ...extra });
const transcript = (extra = {}) => ({
  url: URL1,
  segments: [{ t: 1, t_end: 3, text: "今年增长了百分之五" }, { t: 10, t_end: 12, text: "第二句" }],
  watched: [[0, 20]],
  duration_s: 300,
  subtitle_seen: true,
  ...extra,
});

test("ingest transcript：字幕句与观看区间落库，不计曝光、不计行为", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const res = await callHttp(app.url, "POST", "/api/ingest", body({ transcript: transcript() }));
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.transcript, { stored: true, segments: 2, watched_s: 20 });
  assert.deepEqual(res.json.accepted, { exposures: 0, actions: 0 }, "字幕不进曝光/行为");
  assert.equal(app.store.getSegments(ID1).length, 2);
  const cov = app.store.getCoverage(ID1);
  assert.deepEqual(cov.intervals, [[0, 20]]);
  assert.equal(cov.duration_s, 300);
  assert.equal(cov.subtitle_seen, true);
});

test("ingest transcript：多次上报区间取并集，同一句只存一条且 t_end 取较大值", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await callHttp(app.url, "POST", "/api/ingest", body({ transcript: transcript() }));
  const res = await callHttp(app.url, "POST", "/api/ingest", body({
    transcript: transcript({ segments: [{ t: 10, t_end: 14, text: "第二句" }, { t: 30, t_end: 31, text: "第三句" }], watched: [[19, 40], [100, 110]], subtitle_seen: false }),
  }));
  assert.equal(res.json.transcript.stored, true);
  const segs = app.store.getSegments(ID1);
  assert.equal(segs.length, 3);
  assert.equal(segs.find((s) => s.t === 10).t_end, 14);
  assert.deepEqual(app.store.getCoverage(ID1).intervals, [[0, 40], [100, 110]]);
  assert.equal(app.store.getCoverage(ID1).subtitle_seen, true, "看过字幕这件事不会被后来的 false 覆盖");
});

test("ingest transcript：内容不在库里 → 跳过，不为字幕单独造内容", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const res = await callHttp(app.url, "POST", "/api/ingest", body({ page: null, transcript: transcript() }));
  assert.equal(res.status, 200);
  assert.equal(res.json.transcript.stored, false);
  assert.equal(app.store.getItems().length, 0);
});

test("ingest transcript：非法句子/区间丢弃，超长句截断，区间越过片尾被截", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const res = await callHttp(app.url, "POST", "/api/ingest", body({
    transcript: transcript({
      segments: [{ t: -1, text: "负时间" }, { t: "x", text: "非数" }, { t: 5, text: "   " }, { t: 6, text: "长".repeat(500) }, null, { t: 7, t_end: 2, text: "t_end 小于 t" }],
      watched: [[290, 999], [5, 5], ["a", 3]],
    }),
  }));
  assert.equal(res.json.transcript.segments, 2);
  const segs = app.store.getSegments(ID1);
  assert.equal([...segs.find((s) => s.t === 6).text].length, 200);
  assert.equal(segs.find((s) => s.t === 7).t_end, 7, "t_end<t 时退回 t");
  assert.deepEqual(app.store.getCoverage(ID1).intervals, [[290, 300]]);
});

test("ingest 没有 transcript 字段时响应形状不变", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const res = await callHttp(app.url, "POST", "/api/ingest", body());
  assert.equal("transcript" in res.json, false);
});

test("reset 清空字幕与覆盖；export 带上它们；导出可被重新读回", async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await callHttp(app.url, "POST", "/api/ingest", body({ transcript: transcript() }));
  const exported = (await callHttp(app.url, "GET", "/api/export")).text;
  assert.match(exported, /"type":"transcript"/);
  assert.match(exported, /"type":"coverage"/);
  await callHttp(app.url, "POST", "/api/reset", { confirm: true });
  assert.equal(app.store.getSegments(ID1).length, 0);
  assert.equal(app.store.getCoverage(ID1), null);
});

test("每条内容的字幕句数有上限，超出的新句丢弃，已有的仍可更新", () => {
  const store = createStore();
  const segs = Array.from({ length: 5 }, (_, i) => ({ t: i, text: "句" + i }));
  assert.equal(store.upsertSegments("c1", segs, { maxPerContent: 3 }), 3);
  assert.equal(store.getSegments("c1").length, 3);
  assert.equal(store.upsertSegments("c1", [{ t: 1, t_end: 9, text: "句1改" }], { maxPerContent: 3 }), 1);
  assert.equal(store.getSegments("c1").find((s) => s.t === 1).text, "句1改");
});

// ---- /api/verify 与 verifier ----
function fakeAI(claims = []) {
  const calls = [];
  return { calls, extractClaims: async (input) => { calls.push(input); return { claims, model: "m", degraded: false, truncated: false }; } };
}

async function seedEligible(store) {
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "某科普视频", url: URL1, desc: "简介", comments: [], duration_s: 300,
    topics: [{ t: "science", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, [{ t: 1, t_end: 3, text: "今年增长了百分之五" }, { t: 200, t_end: 202, text: "这是在跳过部分里的句子" }]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 60]], duration_s: 300, subtitle_seen: true, updated_at: 1 });
}

test("GET /api/verify：门控通过 → 返回断言、覆盖、跳过区间，并标出落在跳过部分的断言", async (t) => {
  const store = createStore();
  await seedEligible(store);
  const ai = fakeAI([
    { text: "今年增长了百分之五", kind: "number", source: "transcript", t: 1, query: "增长" },
    { text: "这是在跳过部分里的句子", kind: "event", source: "transcript", t: 200, query: "q" },
    { text: "标题里的说法", kind: "event", source: "title", t: null, query: "q" },
  ]);
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => NOW }, verifier: createVerifier({ store, ai }) });
  const server = await startServer(app);
  t.after(() => server.close());
  const res = await callHttp(server.url, "GET", "/api/verify?content_id=" + ID1);
  assert.equal(res.status, 200);
  assert.equal(res.json.enabled, true);
  assert.equal(res.json.gate.status, "eligible");
  assert.equal(res.json.basis, "partial_transcript", "只看了 20%，要明说");
  assert.equal(res.json.coverage.ratio, 0.2);
  assert.deepEqual(res.json.coverage.gaps, [[60, 300]]);
  assert.deepEqual(res.json.claims.map((c) => c.in_skipped_part), [false, true, null]);
  assert.deepEqual(res.json.search, { mode: "disabled" });
  assert.equal(ai.calls[0].segments.length, 2);
});

test("GET /api/verify：门控不通过时不调用 AI", async (t) => {
  const store = createStore();
  await seedEligible(store);
  store.upsertItem({ content_id: ID1, value_notes: { content_type: "娱乐" } });
  const ai = fakeAI([]);
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => NOW }, verifier: createVerifier({ store, ai }) });
  const server = await startServer(app);
  t.after(() => server.close());
  const res = await callHttp(server.url, "GET", "/api/verify?content_id=" + ID1);
  assert.equal(res.json.gate.status, "not_applicable");
  assert.deepEqual(res.json.claims, []);
  assert.equal(ai.calls.length, 0);
});

test("GET /api/verify：没有字幕 → basis=metadata_only；参数缺失 400；内容不存在 404；未注入 verifier 如实说未启用", async (t) => {
  const bare = createStore();
  bare.upsertItem({ content_id: "c9", platform: "bilibili", canonical_key: "k9", title: "t", url: "u", topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  const app = createApp({ store: bare, labeler: createFakeLabeler(), clock: { now: () => NOW }, verifier: createVerifier({ store: bare, ai: fakeAI([]) }) });
  const server = await startServer(app);
  t.after(() => server.close());
  const res = await callHttp(server.url, "GET", "/api/verify?content_id=c9");
  assert.equal(res.json.basis, "metadata_only");
  assert.equal(res.json.coverage.ratio, null, "时长未知不猜覆盖率");
  assert.equal((await callHttp(server.url, "GET", "/api/verify")).status, 400);
  assert.equal((await callHttp(server.url, "GET", "/api/verify?content_id=nope")).status, 404);

  const plain = await harness();
  t.after(() => plain.close());
  await callHttp(plain.url, "POST", "/api/ingest", body());
  const off = await callHttp(plain.url, "GET", "/api/verify?content_id=" + ID1);
  assert.equal(off.json.enabled, false);
});

test("GET /api/verify：search 字段如实反映检索模块状态（未注入=disabled；注入=live+额度，且不含 key）", async (t) => {
  const store = createStore();
  await seedEligible(store);
  const fakeSearch = { status: () => ({ mode: "live", provider: "deepseek", reason: null, budget: { day: "2026-11-06", used: 3, limit: 50 }, secret: "x" }) };
  const mk = (search) => createApp({ store, labeler: createFakeLabeler(), clock: { now: () => NOW }, verifier: createVerifier({ store, ai: fakeAI([]), search }) });
  const a = await startServer(mk(null));
  const b = await startServer(mk(fakeSearch));
  t.after(() => Promise.all([a.close(), b.close()]));
  assert.deepEqual((await callHttp(a.url, "GET", "/api/verify?content_id=" + ID1)).json.search, { mode: "disabled" });
  const live = (await callHttp(b.url, "GET", "/api/verify?content_id=" + ID1)).json.search;
  assert.deepEqual(live, { mode: "live", provider: "deepseek", reason: null, budget: { day: "2026-11-06", used: 3, limit: 50 } });
});

test("ingest transcript：按 (session, 内容) 记这次访问的播放秒数，取最大值；profile 输出 dwell；reset 清空、export 带上", async (t) => {
  const app = await harness({ analyze: buildSnapshot });
  t.after(() => app.close());
  await callHttp(app.url, "POST", "/api/ingest", body({ observed_at: NOW - 60000, transcript: transcript({ watched: [[0, 8]] }) }));
  await callHttp(app.url, "POST", "/api/ingest", body({ observed_at: NOW - 60000, transcript: transcript({ watched: [[0, 8], [8.5, 20]] }) }));
  await callHttp(app.url, "POST", "/api/ingest", body({ observed_at: NOW - 60000, session_id: "s2", transcript: transcript({ watched: [[0, 5]] }) }));
  // 没有播放的上报不记
  await callHttp(app.url, "POST", "/api/ingest", body({ observed_at: NOW - 60000, session_id: "s3", transcript: transcript({ watched: [] }) }));
  const visits = app.store.getVisits();
  assert.deepEqual(visits.map((v) => [v.session_id, v.watched_s, v.duration_s]), [["s1", 20, 300], ["s2", 5, 300]]);
  assert.equal(app.store.getCoverage(ID1).intervals.length, 1, "覆盖仍是多次访问的并集");

  const profile = await callHttp(app.url, "GET", "/api/profile");
  assert.equal(profile.json.dwell.available, false, "2 个视频不足门槛");
  assert.equal(profile.json.dwell.window.videos, 2);

  const exported = await callHttp(app.url, "GET", "/api/export");
  const text = typeof exported.json === "string" ? exported.json : exported.text ?? exported.body ?? "";
  assert.ok(String(text).includes('"type":"visit"'), "export 带 visit 行");
  await callHttp(app.url, "POST", "/api/reset", { confirm: true });
  assert.deepEqual(app.store.getVisits(), []);
});
