// 开发侧回归：全部使用合成字幕与注入的上游响应。
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createPageReader, createVerificationSearch, postProcess } from "../../src/server/search.js";
import { prepareClaimSources, validatePlanClaims } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { cleanup, tempDir } from "./_helpers.mjs";

const text = "2024年全国出生人口为954万人";
const query = "2024年 全国出生人口";
const row = { title: "2024年全国出生人口", url: "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html", summary: text };
const bocha = (rows) => Response.json({ webPages: { value: rows.map((s) => ({ ...s, name: s.title })) } });

test("正文读取对首个地址和重定向都排除平台页面", async () => {
  const hosts = [];
  const reader = createPageReader({
    lookupImpl: async (host) => { hosts.push(host); return [{ address: "93.184.216.34", family: 4 }]; },
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://m.bilibili.com./video/example" } }),
  });
  for (const url of ["https://b23.tv/example", "https://www.bilibili.com/", "https://example.org/news"]) {
    assert.equal((await reader.read(url)).reason, "blocked");
  }
  assert.deepEqual(hosts, ["example.org"]);
});

test("中文长词不因待核数字不同被排除，纯年份、泛词和型号碎片不够", () => {
  const out = postProcess([row, { title: "2024年全国同比增长", url: "https://example.org/a" }], "2024年全国出生人口为980万人");
  assert.equal(out.recovered, 1);
  assert.equal(out.results[0].url, row.url);
  assert.equal(out.results.length, 1);
  assert.equal(postProcess([{ title: "新款设备屏", url: row.url }], "设备屏幕 X2").results.length, 0);
});

test("主检索与补查共享串行队列和跨重启额度，缓存及用量区分供应商", async (t) => {
  const dir = tempDir("shared-search");
  t.after(() => cleanup(dir));
  const calls = [];
  let active = 0;
  const make = () => createVerificationSearch({
    dailyBudget: 2, minIntervalMs: 0,
    primary: { apiKey: "first", cachePath: join(dir, "a") },
    supplement: { apiKey: "second", cachePath: join(dir, "b") },
    async fetchImpl(url, init) {
      active++;
      assert.equal(active, 1);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      calls.push([url, init.headers.authorization, JSON.parse(init.body)]);
      return url.includes("deepseek") ? Response.json({ results: [{ ...row, date: "2025-03-01T00:00:00Z" }] }) : bocha([row]);
    },
  });
  const s = make();
  const [a, b] = await Promise.all([s.search(query), s.supplement.search(query)]);
  assert.equal(a.provider, "bocha");
  assert.equal(b.provider, "deepseek");
  assert.equal(b.results[0].published_at, "2025-03-01");
  assert.equal(b.results[0].snippet, text);
  assert.equal(calls[0][1], "Bearer first");
  assert.deepEqual(calls[1], ["https://api.deepseek.com/v1/tools/search", "Bearer second", { query, count: 16, need_content: false }]);
  const restored = make();
  assert.equal(restored.status().budget.used, 2);
  assert.equal((await restored.supplement.search(query)).notes.from_cache, true);
  assert.equal((await restored.search("新问题")).notes.reason, "budget_exhausted");
  assert.equal((await restored.supplement.search("另一问题")).notes.reason, "budget_exhausted");
  assert.equal(calls.length, 2);
});

test("规划拆分保留连续原句与时间，伪造、漏掉否定或错序的子项不替代父句", () => {
  const other = "2024年全国死亡人口为1093万人";
  const parts = [text, other].map((line) => ({ text: line, kind: "number", query: line,
    anchors: [{ quote: line.slice(5, 11), kind: "entity" }, { quote: "2024年", kind: "year" }] }));
  const parent = { text: text + "，" + other, kind: "number", query, expression: "assertion", attitude: "endorsed", object_state: "resolved", parts };
  const plan = (entry) => validatePlanClaims([entry], prepareClaimSources({ segments: [{ t: 42, text: entry.text }] })).claims;
  assert.deepEqual(plan(parent).map((c) => [c.text, c.t]), [[text, 42], [other, 42]]);
  for (const entry of [{ ...parent, parts: [...parts].reverse() }, { ...parent, text: "并非" + parent.text },
    { ...parent, parts: [parts[0], { ...parts[1], text: "来源没有出现这一句话" }] }]) {
    assert.ok(plan(entry).every((c) => c.text === entry.text));
  }
});

async function run(t, { first = [], second = [row], enabled = true, failure = false, body = false, budget = 6, firstFailure = false, stop = false } = {}) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = "retrieval";
  store.upsertItem({ content_id: id, title: text, origin: "synthetic", topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  store.upsertSegments(id, [{ t: 1, text }]);
  const calls = [];
  const search = createVerificationSearch({
    primary: { apiKey: "primary" }, supplement: { apiKey: enabled ? "supplement" : "" }, minIntervalMs: 0,
    async fetchImpl(url, init) {
      const ds = url.includes("deepseek");
      calls.push([ds ? "deepseek" : "bocha", JSON.parse(init.body).query]);
      if (calls.length === 1) return firstFailure ? new Response("", { status: 500 }) : bocha(first);
      if (failure) return new Response("", { status: 429 });
      return ds ? Response.json({ results: second }) : bocha(second);
    },
  });
  const ai = {
    async planVerification() { return { claims: [{ text, kind: "number", t: 1, query, plan: { query, anchors: [] } }] }; },
    async refineSearchPlan() { return stop ? { action: "stop" } : { action: "search", query: query + " 公报" }; },
    async judgeStances({ sources }) {
      return { stances: sources.map((s) => s.body || s.snippet.includes("954")
        ? { source_id: s.source_id, stance: "support", quote: text, evidence: s.body ? "web_body" : "search_snippet" }
        : { source_id: s.source_id, stance: "irrelevant", relevant: true, missing: "number" }) };
    },
  };
  let pages = 0;
  const pageReader = body ? { async read(url) {
    pages++;
    return { ok: true, url, paragraphs: [{ index: 0, text: "国家统计局公布：" + text + "，全年人口统计情况详见公报。" }] };
  } } : null;
  const verifier = createVerifier({ store, search, ai, pageReader, strategy: "agent", planBudgets: { maxExternalRequestsPerRound: budget } });
  const out = await verifier.run(id, { trigger: "manual" });
  return { calls, pages, v: store.getVerifications(id)[0], out };
}

test("博查首查有方向就停，正文能补足时也不调用第二家", async (t) => {
  const a = await run(t, { first: [row] });
  assert.equal(a.calls.length, 1);
  assert.equal(a.v.assessment, "strong_support");
  const b = await run(t, { first: [{ ...row, summary: "2024年全国出生人口待查" }], body: true });
  assert.equal(b.pages, 1);
  assert.equal(b.calls.length, 1);
  assert.equal(b.v.assessment_sources[0].evidence, "web_body");
});

test("参考链接不计票，博查证据不足才问第二家，保留两次检索与首查诊断", async (t) => {
  const h = await run(t, { first: [{ ...row, url: "https://unknown.example.org/item" }], stop: true });
  assert.deepEqual(h.calls, [["bocha", query], ["deepseek", query + " 统计公报"]]);
  assert.equal(h.v.search_notes.first_pass.reason, "only_low_tier");
  assert.deepEqual(h.v.search_notes.search_runs.map((r) => r.provider), ["bocha", "deepseek"]);
  assert.equal(h.v.search_notes.refine.added, 1);
  assert.equal(h.v.assessment, "strong_support");
  assert.equal(h.out.last_round.requests.external, 2);
});

test("无补查配置时使用博查改词，首查服务失败或预算耗尽不会转发", async (t) => {
  const h = await run(t, { enabled: false });
  assert.deepEqual(h.calls, [["bocha", query], ["bocha", query + " 公报"]]);
  assert.equal((await run(t, { budget: 1 })).calls.length, 1);
  assert.equal((await run(t, { firstFailure: true })).calls.length, 1);
});

test("第二家限流、重复 URL 均保留首轮缺口与摘要", async (t) => {
  for (const failure of [true, false]) {
    const h = await run(t, { first: [{ ...row, summary: "全国出生人口缺少数据" }], failure });
    assert.equal(h.v.assessment, "undetermined");
    assert.equal(h.v.search_notes.stop_reason, failure ? "refine_failed" : "no_added_evidence");
    assert.deepEqual(h.v.search_notes.missing, ["number"]);
    assert.equal(h.v.assessment_sources[0].url, row.url);
  }
});
