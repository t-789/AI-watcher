// 正文补查接线（docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 第 4 步）。
// 全部用注入的 fetchImpl / pageReader：不联网、不读真实库、不碰 3789。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createAI } from "../../src/server/ai.js";
import { contentIdFor, canonicalizeUrl } from "../../src/server/app.js";
import { FETCH } from "../../src/core/constants.js";

const T0 = Date.parse("2026-11-21T08:00:00Z");
const URL = "https://www.bilibili.com/video/BVtestbody/";
const ID = contentIdFor("bilibili", canonicalizeUrl(URL));
const CLAIM = {
  text: "全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰",
  kind: "number", t: 6.2, query: "中国 2024年 954万 出生人口",
  context: { entity: "中国", qualifiers: ["2024年", "954万", "6.77‰"], title: "出生人口暴涨52万", lines: [] },
};
const SEARCH_RESULT = {
  title: "最新！2024年出生人口，数据公布！", url: "https://www.chinanews.com.cn/a/1",
  snippet: "国家统计局发布的数据显示 2024年全年出生人口 954万人 人口出生率为 6.77‰ 相比2023年 我国出生人口增加了 52万人!",
  site: "chinanews.com.cn", published_at: "2025-01-17", engines: ["bocha"],
};
const PARAGRAPH = "国家统计局今日公布数据：2024年全年出生人口954万人，人口出生率为6.77‰；相比2023年，我国出生人口增加了52万人。";
const BODY_SUPPORT_QUOTE = "2024年全年出生人口954万人，人口出生率为6.77‰";

function seed(claims = [CLAIM]) {
  const store = createStore();
  store.upsertItem({ content_id: ID, platform: "bilibili", canonical_key: canonicalizeUrl(URL), url: URL, title: "出生人口暴涨52万",
    origin: "synthetic", topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" }, comments: [], duration_s: 300 });
  store.upsertSegments(ID, claims.map((c, i) => ({ t: i * 15, text: c.text })));
  return store;
}
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
const fakeSearch = (results = [SEARCH_RESULT]) => ({
  provider: "fake", mode: "live", providerNames: ["fake"],
  status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
  search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results }),
});
// 模型按"这次有没有正文段落"给不同答案：摘要只能说无关，正文里才找得到支持。
function routedAI(claims, { summary, body }) {
  const calls = [];
  const fetchImpl = async (_, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    calls.push(payload.sources.map((s) => (s.paragraph ? "body" : "summary")));
    const hasBody = payload.sources.some((s) => typeof s.paragraph === "string");
    return ok(hasBody ? body(payload.sources) : summary(payload.sources));
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0 });
  ai.extractClaims = async () => ({ claims, degraded: false });
  return { ai, calls };
}
function fakePageReader(result) {
  const reads = [];
  return { reads, read: async (url) => { reads.push(url); return result; } };
}
const page = { ok: true, url: SEARCH_RESULT.url, final_url: SEARCH_RESULT.url, bytes: 2048, published_at: "2025-01-17", fetched_at: T0, elapsed_ms: 42,
  paragraphs: [{ index: 0, text: PARAGRAPH }, { index: 1, text: "另有一段无关的站内导航与编辑说明。" }] };

test("开关打开：摘要只说无关、模型指出缺日期 → 读一页正文并重判，同源替换为正文证据", async () => {
  const store = seed();
  const { ai, calls } = routedAI([CLAIM], {
    summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
    body: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", subject: "2024年全年出生人口", quote: BODY_SUPPORT_QUOTE })) }),
  });
  const reader = fakePageReader(page);
  const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(reader.reads, [SEARCH_RESULT.url]);
  assert.equal(out.last_round.body_fetch.enabled, true);
  assert.equal(out.last_round.body_fetch.pages, 1);
  assert.equal(out.last_round.body_fetch.changed, 1);
  const stored = store.getVerifications(ID)[0]; // getVerifications 直接返回结论对象
  assert.equal(stored.verdict, "undetermined");
  assert.equal(stored.reason, "single_source", "只有一条独立来源：不能因为补了正文就变成「一致」");
  assert.equal(stored.sources.length, 1, "同源只有一票，不因为多读了正文就多一个来源");
  const source = stored.sources[0];
  assert.equal(source.stance, "support");
  assert.equal(source.evidence, "web_body");
  assert.equal(source.paragraph.index, 0);
  assert.equal(source.paragraph.url, SEARCH_RESULT.url);
  assert.equal(source.quote, BODY_SUPPORT_QUOTE);
  assert.deepEqual(calls, [["summary"], ["body"]], "先摘要判定，再带正文重判一次");
});

test("落库的段号指向引文所在段落，不是定位排序第一的邻段（阶段 C 实测发现的偏差）", async () => {
  const store = seed();
  const lead = "2024年 出生人口 954万 6.77‰ 中国 统计公报 要点提示"; // 锚点/数值最密，定位排序第一，但不含引文原句
  const body = "国家统计局今日公布数据：2024年全年出生人口954万人，人口出生率为6.77‰；相比2023年，我国出生人口增加了52万人。";
  const { ai } = routedAI([CLAIM], {
    summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
    body: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", subject: "2024年全年出生人口", quote: BODY_SUPPORT_QUOTE })) }),
  });
  const reader = fakePageReader({ ...page, paragraphs: [{ index: 0, text: lead }, { index: 1, text: body }] });
  const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  const source = store.getVerifications(ID)[0].sources[0];
  assert.equal(source.evidence, "web_body");
  assert.equal(source.paragraph.index, 1, "引文在第 2 段，段号不能记成第 1 段");
  assert.ok(source.paragraph.clause.includes("2024年全年出生人口954万人"), "回指摘录必须是引文所在段");
  assert.equal(out.last_round.body_fetch.items[0].paragraph_index, 1);
});

test("开关默认关闭：不给 pageReader 就不读网页，模型也看不到正文段落", async () => {
  const store = seed();
  const { ai, calls } = routedAI([CLAIM], {
    summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
    body: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: BODY_SUPPORT_QUOTE })) }),
  });
  const verifier = createVerifier({ store, ai, search: fakeSearch(), now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.deepEqual(out.last_round.body_fetch, { enabled: false });
  assert.deepEqual(calls, [["summary"]], "没有正文补查就只发一次立场请求");
  const source = store.getVerifications(ID)[0].sources[0];
  assert.equal(source.evidence, undefined);
  // 没给票的来源要能在来源卡上说清"参与判断的材料是哪一段"：落库带上有界摘要
  assert.ok(source.snippet && source.snippet.length <= 200, "来源卡要能显示实际参与判断的摘要");
});

test("每轮页数预算为 4：三条都够条件时各读一页，不超过上限", async () => {
  const store = seed();
  const claims = [0, 1, 2].map((i) => ({ ...CLAIM, text: CLAIM.text + "（第" + (i + 1) + "条）", query: CLAIM.query + " " + i }));
  const { ai } = routedAI(claims, {
    summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
    body: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant" })) }),
  });
  const reader = fakePageReader(page);
  const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(reader.reads.length, 3, "三条断言各读一页");
  assert.ok(reader.reads.length <= FETCH.maxPagesPerRound, "未超过每轮 4 页上限");
  assert.equal(out.last_round.body_fetch.pages, 3);
  assert.equal(out.last_round.body_fetch.changed, 0, "正文也没找到对应证据时保留摘要判定");
});

test("正文与摘要说法矛盾：不据此给结论，记 evidence_conflict 并留两条痕迹", async () => {
  const store = seed();
  // 摘要判支持但缺条件（被降级为 scope_unknown，prior_stance=support），正文给出相反数字
  const { ai } = routedAI([CLAIM], {
    summary: () => ({ stances: [{ source_id: "s1", stance: "support", subject: "2024年全年出生人口", quote: "2024年全年出生人口 954万人", missing: "number" }] }),
    body: () => ({ stances: [{ source_id: "s1", stance: "contradict", subject: "2024年全年出生人口", quote: "2024年全年出生人口1043万人，人口出生率为6.77‰", diff: "number" }] }),
  });
  // 想办法让摘要先被降级：摘要里没有 52万 与 6.77‰，只写 954万 → scope_unknown(prior support)
  const sparse = { ...SEARCH_RESULT, snippet: "2024年全年出生人口 954万人" };
  // 正文给出**另一个数值**（1043万）才算数值反驳：同一数值的"反驳"现在会被判缺依据
  const reader = fakePageReader({ ...page, paragraphs: [{ index: 0, text: "国家统计局今日公布数据：2024年全年出生人口1043万人，人口出生率为6.77‰；相比2023年，我国出生人口增加了52万人。" }] });
  const verifier = createVerifier({ store, ai, search: fakeSearch([sparse]), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  const source = store.getVerifications(ID)[0].sources[0];
  assert.equal(out.last_round.body_fetch.changed, 0);
  assert.equal(source.stance, "irrelevant");
  assert.equal(source.downgraded, "evidence_conflict");
  assert.equal(source.prior_stance, "support");
  assert.equal(source.evidence, "web_body");
});

test("引文出自摘要而不是正文：不标「网页正文」，也不计入正文新增支持（11/21 审核 P1）", async () => {
  const store = seed();
  const summaryQuote = "2024年全年出生人口 954万人"; // 只在摘要里，正文段落里没有
  const { ai } = routedAI([CLAIM], {
    summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
    body: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", subject: "2024年全年出生人口", quote: summaryQuote })) }),
  });
  const reader = fakePageReader(page);
  const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: reader, now: () => T0 });
  const out = await verifier.run(ID, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
  assert.equal(reader.reads.length, 1, "确实读了正文");
  assert.equal(out.last_round.body_fetch.items[0].outcome, "quote_not_in_body");
  assert.equal(out.last_round.body_fetch.changed, 0, "没有可回指的正文段落就不算正文新增支持");
  const source = store.getVerifications(ID)[0].sources[0];
  assert.equal(source.stance, "irrelevant", "保留摘要判定");
  assert.equal(source.evidence, undefined, "不能把摘要引文署名成「网页正文」");
  assert.equal(source.paragraph, undefined);
});

test("读取失败或正文无相关段落：保留摘要判定，只记原因", async () => {
  for (const [result, outcome] of [
    [{ ok: false, reason: "restricted" }, "fetch_failed"],
    [{ ok: true, url: SEARCH_RESULT.url, paragraphs: [{ index: 0, text: "本站导航 首页 新闻 体育 娱乐" }], fetched_at: T0 }, "no_relevant_paragraph"],
  ]) {
    const store = seed();
    const { ai } = routedAI([CLAIM], {
      summary: (sources) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: "date" })) }),
      body: () => ({ stances: [{ source_id: "s1", stance: "support", quote: BODY_SUPPORT_QUOTE }] }),
    });
    const verifier = createVerifier({ store, ai, search: fakeSearch(), pageReader: fakePageReader(result), now: () => T0 });
    const out = await verifier.run(ID, { force: true, trigger: "manual" });
    assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
    assert.equal(out.last_round.body_fetch.items[0].outcome, outcome);
    assert.equal(out.last_round.body_fetch.changed, 0);
    assert.equal(store.getVerifications(ID)[0].sources[0].stance, "irrelevant");
  }
});
