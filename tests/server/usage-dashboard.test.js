import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createUsageStore, beijingDayKey, recentBeijingDays, parseSearchDailyBudget } from "../../src/server/usage-store.js";
import { createStore } from "../../src/server/store.js";
import { createSearch } from "../../src/server/search.js";
import { createAI } from "../../src/server/ai.js";
import { createApp } from "../../src/server/app.js";
import { createFakeLabeler, startServer, callHttp, tempDir, cleanup } from "./_helpers.mjs";

test("beijingDayKey 与 recentBeijingDays 按北京时间（UTC+8）切日", () => {
  // 2026-12-12T15:59:59Z === 2026-12-12T23:59:59+08:00
  const beforeMidnight = Date.parse("2026-12-12T15:59:59Z");
  // 2026-12-12T16:00:00Z === 2026-12-13T00:00:00+08:00
  const atMidnight = Date.parse("2026-12-12T16:00:00Z");

  assert.equal(beijingDayKey(beforeMidnight), "2026-12-12");
  assert.equal(beijingDayKey(atMidnight), "2026-12-13");
  assert.deepEqual(recentBeijingDays(3, atMidnight), ["2026-12-11", "2026-12-12", "2026-12-13"]);
  assert.equal(parseSearchDailyBudget(0), 0);
  assert.equal(parseSearchDailyBudget(1000), 1000);
  assert.equal(parseSearchDailyBudget("250"), 250);
  assert.equal(parseSearchDailyBudget(-1), null);
  assert.equal(parseSearchDailyBudget(1.5), null);
  assert.equal(parseSearchDailyBudget(100001), null);
});

test("usage-store：建表、按日按模块累加、零填充查询与重启持久化", (t) => {
  const dir = tempDir("usage-store");
  t.after(() => cleanup(dir));
  const file = join(dir, "usage.db");
  const t1 = Date.parse("2026-12-12T10:00:00+08:00");
  const t2 = Date.parse("2026-12-13T09:00:00+08:00");

  const first = createUsageStore({ file, now: () => t1 });
  first.record({
    kind: "llm",
    feature: "verify",
    provider: "deepseek",
    model: "deepseek-flash",
    requests: 1,
    prompt_cache_hit_tokens: 100,
    prompt_cache_miss_tokens: 400,
    completion_tokens: 50,
    at: t1,
  });
  first.record({
    kind: "llm",
    feature: "label",
    provider: "deepseek",
    model: "deepseek-flash",
    requests: 1,
    prompt_cache_hit_tokens: 0,
    prompt_cache_miss_tokens: 200,
    completion_tokens: 40,
    at: t2,
  });
  first.record({
    kind: "search",
    feature: "verify",
    provider: "bocha",
    requests: 2,
    cache_hits: 1,
    at: t2,
  });
  first.close();

  const second = createUsageStore({ file, now: () => t2 });
  t.after(() => second.close());
  const report = second.query({ days: 3, nowMs: t2 });
  assert.equal(report.timezone, "Asia/Shanghai");
  assert.equal(report.days, 3);
  assert.equal(report.daily.length, 3);
  assert.deepEqual(report.daily.map((d) => d.day), ["2026-12-11", "2026-12-12", "2026-12-13"]);
  assert.equal(report.daily[0].llm.total_tokens, 0);
  assert.equal(report.daily[1].llm.total_tokens, 550);
  assert.equal(report.today.day, "2026-12-13");
  assert.equal(report.today.llm.total_tokens, 240);
  assert.equal(report.today.search.requests, 2);
  assert.equal(report.today.search.cache_hits, 1);
  assert.equal(report.totals.llm.total_tokens, 790);
  assert.equal(report.by_feature[0].feature, "verify");
  assert.equal(report.by_feature[1].feature, "label");
});

test("store.reset() 清空浏览数据时保留 search_daily_budget", (t) => {
  const dir = tempDir("usage-reset");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "aiwatcher.db") });
  t.after(() => store.close());

  store.setConfig("search_daily_budget", "2500");
  store.setConfig("display_text_size", "large");
  store.ensureItemForObservation({
    content_id: "c1",
    platform: "bilibili",
    canonical_key: "k1",
    title: "测试视频",
    url: "https://www.bilibili.com/video/BV1xx411c7mD",
    origin: "real",
  });
  store.reset();

  assert.equal(store.getConfig("search_daily_budget"), "2500");
  assert.equal(store.getConfig("display_text_size"), "large");
  assert.equal(store.counts().items, 0);
});

test("search.setDailyBudget 热生效、0 为不限、北京时间日切与 onUsage 归因", async (t) => {
  const dir = tempDir("search-budget");
  t.after(() => cleanup(dir));
  const usageStore = createUsageStore({ file: join(dir, "usage.db") });
  t.after(() => usageStore.close());

  let nowMs = Date.parse("2026-12-12T23:55:00+08:00");
  let callIndex = 0;
  const fetchImpl = async () => {
    callIndex += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 200,
        data: {
          webPages: {
            value: [
              { name: "结果 q" + callIndex, url: "https://example.com/" + callIndex, summary: "摘要 q" + callIndex },
            ],
          },
        },
      }),
    };
  };

  const search = createSearch({
    provider: "bocha",
    apiKey: "test-bocha-key",
    fetchImpl,
    now: () => nowMs,
    sleep: async () => {},
    onUsage: (entry) => usageStore.record(entry),
    dailyBudget: 1,
  });

  const r1 = await search.search("q1", { feature: "verify" });
  assert.equal(r1.ok, true);
  // 命中缓存应记 cache_hits=1 且不占外部请求
  const r1Cached = await search.search("q1", { feature: "verify" });
  assert.equal(r1Cached.notes.from_cache, true);

  // 已达上限 1，再次发新查询被拦截
  const blocked = await search.search("q2", { feature: "perspectives" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.notes.reason, "budget_exhausted");

  // 热调高到 2，立刻放行
  const updated = search.setDailyBudget(2);
  assert.deepEqual(updated, { day: "2026-12-12", used: 1, limit: 2, unlimited: false });
  const r2 = await search.search("q2", { feature: "perspectives" });
  assert.equal(r2.ok, true);

  // 设为 0 表示不设限制：继续发请求且照样记账
  const unlimited = search.setDailyBudget(0);
  assert.deepEqual(unlimited, { day: "2026-12-12", used: 2, limit: 0, unlimited: true });
  const r3 = await search.search("q3", { feature: "verify" });
  assert.equal(r3.ok, true);
  assert.equal(search.status().budget.used, 3);

  // 非法值直接抛出 RangeError
  assert.throws(() => search.setDailyBudget(-1), RangeError);
  assert.throws(() => search.setDailyBudget(1.5), RangeError);

  // 北京时间 00:05 跨天：2026-12-13 清零重新计数（注意此时 UTC 仍为 2026-12-12T16:05:00Z）
  nowMs = Date.parse("2026-12-13T00:05:00+08:00");
  assert.equal(search.status().budget.day, "2026-12-13");
  assert.equal(search.status().budget.used, 0);

  const report = usageStore.query({ days: 7, nowMs: Date.parse("2026-12-12T23:59:00+08:00") });
  assert.equal(report.today.search.requests, 3);
  assert.equal(report.today.search.cache_hits, 1);
  const byF = Object.fromEntries(report.by_feature.map((x) => [x.feature, x]));
  assert.equal(byF.verify.search.requests, 2);
  assert.equal(byF.verify.search.cache_hits, 1);
  assert.equal(byF.perspectives.search.requests, 1);
});

test("ai.js 各业务调用正确打上 feature 归因、兼容 OpenAI usage 且不泄露敏感信息", async (t) => {
  const dir = tempDir("ai-usage");
  t.after(() => cleanup(dir));
  const usageStore = createUsageStore({ file: join(dir, "usage.db") });
  t.after(() => usageStore.close());
  const nowMs = Date.parse("2026-12-12T14:00:00+08:00");

  const fetchImpl = async (_url, init) => {
    const reqBody = JSON.parse(init.body);
    const sys = reqBody.messages?.[0]?.content || "";
    if (sys.includes("内容标注器")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ results: [{ i: 0, topics: [{ t: "tech", w: 1 }], content_type: "评测", summary: "测试" }] }) } }],
          usage: { prompt_cache_hit_tokens: 10, prompt_cache_miss_tokens: 90, completion_tokens: 20 },
        }),
      };
    }
    if (sys.includes("推荐内容观察助手")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ narrative: "最近的推荐内容集中在科技测评方向。", suggestions: [], reasons: [] }) } }],
          usage: { prompt_tokens: 150, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens: 25 },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ ok: "OK" }) } }],
        usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 50, completion_tokens: 5 },
      }),
    };
  };

  const ai = createAI({
    apiKey: "sk-secret-key-for-test",
    cachePath: join(dir, "ai-cache.jsonl"),
    fetchImpl,
    now: () => nowMs,
    onUsage: (entry) => usageStore.record(entry),
  });

  await ai.label([{ content_id: "c1", title: "测试视频标题", desc: "简介", comments: [] }]);
  // 再次 label 应走本地缓存
  await ai.label([{ content_id: "c1", title: "测试视频标题", desc: "简介", comments: [] }]);
  await ai.narrative({ evidence: [], summary: {}, candidates: [] });
  await ai.rawChat("其他任务", "{}", { feature: "stream_analysis" });

  const report = usageStore.query({ days: 7, nowMs });
  assert.equal(report.today.llm.requests, 3);
  assert.equal(report.today.llm.cache_hits, 1);
  assert.equal(report.today.llm.prompt_cache_hit_tokens, 40); // 10 + 30 + 0
  assert.equal(report.today.llm.prompt_cache_miss_tokens, 260); // 90 + (150-30) + 50
  assert.equal(report.today.llm.completion_tokens, 50); // 20 + 25 + 5
  assert.equal(report.today.llm.total_tokens, 350);

  const features = new Set(report.by_feature.map((x) => x.feature));
  assert.deepEqual([...features].sort(), ["label", "narrative", "stream_analysis"]);
  assert.equal(JSON.stringify(report).includes("sk-secret-key-for-test"), false);
  assert.equal(JSON.stringify(report).includes("测试视频标题"), false);
});

test("HTTP /api/usage 与 /api/usage/settings 校验、持久化与即时生效", async (t) => {
  const dir = tempDir("usage-http");
  t.after(() => cleanup(dir));
  const nowMs = Date.parse("2026-12-12T22:00:00+08:00");
  const store = createStore({ file: join(dir, "aiwatcher.db") });
  const usageStore = createUsageStore({ file: join(dir, "usage.db"), now: () => nowMs });
  t.after(() => {
    usageStore.close();
    store.close();
  });

  const search = createSearch({
    provider: "bocha",
    apiKey: "test-key",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 200, data: { webPages: { value: [] } } }),
    }),
    now: () => nowMs,
    sleep: async () => {},
    onUsage: (entry) => usageStore.record(entry),
  });

  usageStore.record({
    kind: "llm",
    feature: "verify",
    provider: "deepseek",
    model: "deepseek-flash",
    requests: 2,
    prompt_cache_hit_tokens: 50,
    prompt_cache_miss_tokens: 200,
    completion_tokens: 30,
    at: nowMs,
  });

  const app = createApp({
    store,
    labeler: createFakeLabeler(),
    search,
    usageStore,
    clock: { now: () => nowMs },
  });
  const server = await startServer(app);
  t.after(() => server.close());

  // 默认查询
  const res7 = await callHttp(server.url, "GET", "/api/usage?days=7");
  assert.equal(res7.status, 200);
  assert.equal(res7.json.timezone, "Asia/Shanghai");
  assert.equal(res7.json.days, 7);
  assert.equal(res7.json.daily.length, 7);
  assert.equal(res7.json.today.llm.total_tokens, 280);
  assert.equal(res7.json.budget.limit, 1000);
  assert.equal(res7.json.budget.unlimited, false);
  assert.equal(res7.json.budget.source, "default");

  const res1 = await callHttp(server.url, "GET", "/api/usage?days=1");
  assert.equal(res1.status, 200);
  assert.equal(res1.json.daily.length, 1);

  const res30 = await callHttp(server.url, "GET", "/api/usage?days=30");
  assert.equal(res30.status, 200);
  assert.equal(res30.json.daily.length, 30);

  const badDays = await callHttp(server.url, "GET", "/api/usage?days=0");
  assert.equal(badDays.status, 400);
  assert.equal(badDays.json.error.code, "BAD_REQUEST");

  // 修改上限为 500，立即生效并落盘
  const set500 = await callHttp(server.url, "POST", "/api/usage/settings", { search_daily_budget: 500 });
  assert.equal(set500.status, 200);
  assert.equal(set500.json.settings.search_daily_budget, 500);
  assert.equal(set500.json.budget.limit, 500);
  assert.equal(set500.json.budget.source, "user");
  assert.equal(search.status().budget.limit, 500);
  assert.equal(store.getConfig("search_daily_budget"), "500");

  // 设为 0 表示不设限制
  const setZero = await callHttp(server.url, "POST", "/api/usage/settings", { search_daily_budget: 0 });
  assert.equal(setZero.status, 200);
  assert.equal(setZero.json.budget.limit, 0);
  assert.equal(setZero.json.budget.unlimited, true);
  assert.equal(search.status().budget.unlimited, true);

  // 非法输入：负数、小数、字符串、超上限均返回 400 BAD_REQUEST
  for (const invalid of [-1, 1.5, "100", 100001, null, true]) {
    const bad = await callHttp(server.url, "POST", "/api/usage/settings", { search_daily_budget: invalid });
    assert.equal(bad.status, 400, "应拒绝非法值: " + JSON.stringify(invalid));
    assert.equal(bad.json.error.code, "BAD_REQUEST");
  }
});
