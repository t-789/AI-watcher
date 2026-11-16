import test from "node:test";
import assert from "node:assert/strict";
import { createAI, prepareClaimSources, validateClaims, validateStances } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { diagnosticReport } from "../../src/server/diagnostics.js";
import { createFakeLabeler, startServer, callHttp } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-16T08:00:00Z");
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => { calls.push(JSON.parse(init.body)); return ok(payload); };
  fn.calls = calls;
  return fn;
}

// 真机样本：字幕 238.1s「WIN RT2则是更进一步」+ 240.7s「用上了12070mAh电池」，标题是荣耀WIN2。
const SEGMENTS = [
  { t: 236.1, text: "而WIN2的小兄弟" },
  { t: 238.1, text: "WIN RT2则是更进一步" },
  { t: 240.7, text: "用上了12070mAh电池" },
  { t: 247.8, text: "测试了一下这两位媒体机的续航" },
];

test("相邻重复字幕只合并不足 1 秒的同文本，不给上下文窗口灌重复行", () => {
  const dup = prepareClaimSources({ title: "t", segments: [
    { t: 238.1, text: "WIN RT2则是更进一步" },
    { t: 238.2, text: "WIN RT2则是更进一步" },
    { t: 240.3, text: "用上了12070mAh电池" },
    { t: 240.7, text: "用上了12070mAh电池" },
    { t: 250.0, text: "用上了12070mAh电池" },
  ] });
  assert.deepEqual(dup.lines.map((l) => l.t), [238.1, 240.3, 250]);
});

test("entity 只在标题里时记 entity_source=title，来自邻近字幕记 local", () => {
  const sources = prepareClaimSources({ title: "荣耀WIN2上手体验", segments: SEGMENTS });
  const titleOnly = validateClaims([{ text: "用上了12070mAh电池", kind: "number", entity: "荣耀WIN2", query: "荣耀WIN2 12070mAh" }], sources);
  assert.equal(titleOnly[0].context.entity, "荣耀WIN2");
  assert.equal(titleOnly[0].context.entity_source, "title");
  const local = validateClaims([{ text: "用上了12070mAh电池", kind: "number", entity: "WIN RT2", query: "WIN RT2 12070mAh" }], sources);
  assert.equal(local[0].context.entity, "WIN RT2");
  assert.equal(local[0].context.entity_source, "local");
});

test("validateStances：引文讲的是另一款型号 → 判无关并记 subject_mismatch", () => {
  const sources = [{ source_id: "s1", title: "12070mAh电池塞进手机?荣耀WIN2系列今日登场", site: "ifeng.com",
    snippet: "荣耀WIN RT2首发12070mAh电池,支持90W快充,搭载骁龙8E5处理器;荣耀WIN2则内置10100mAh电池" }];
  const out = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN RT2首发12070mAh电池", subject: "荣耀WIN RT2", diff: "number" }], sources, { anchors: ["荣耀WIN2"] });
  assert.equal(out[0].stance, "irrelevant");
  assert.equal(out[0].downgraded, "subject_mismatch");
  // 同一个对象才算数
  const same = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN2则内置10100mAh电池", subject: "荣耀WIN2", diff: "number" }], sources, { anchors: ["荣耀WIN2"] });
  assert.equal(same[0].stance, "contradict");
  assert.equal(same[0].diff, "number");
  assert.equal(same[0].subject, "荣耀WIN2");
  // 有对象但给不出 subject：保守降级（与 quote 同一条规则）
  const missing = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN2则内置10100mAh电池", diff: "number" }], sources, { anchors: ["荣耀WIN2"] });
  assert.equal(missing[0].stance, "irrelevant");
  // 断言没有可核对对象时不启用这道校验
  const free = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN2则内置10100mAh电池", diff: "number" }], sources, { anchors: [] });
  assert.equal(free[0].stance, "contradict");
});

test("judgeStances 把锚点透传到校验：模型说反驳也会被降级", async () => {
  const fetchImpl = recordingFetch({ stances: [{ source_id: "s1", stance: "contradict", quote: "荣耀WIN RT2首发12070mAh电池", subject: "荣耀WIN RT2", diff: "number" }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const out = await ai.judgeStances({
    claim: { text: "用上了12070mAh电池", kind: "number", context: { entity: "荣耀WIN2" } },
    sources: [{ source_id: "s1", title: "参数汇总", snippet: "荣耀WIN RT2首发12070mAh电池,支持90W快充;荣耀WIN2则内置10100mAh电池", site: "ifeng.com" }],
    anchors: ["荣耀WIN2"],
  });
  assert.equal(out.stances[0].stance, "irrelevant");
  assert.equal(out.degraded, false);
});

test("判错了：结论标 user_disputed、不再自动弹、诊断单列", async () => {
  const url = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
  const id = contentIdFor("bilibili", canonicalizeUrl(url));
  const store = createStore();
  store.upsertItem({ content_id: id, platform: "bilibili", canonical_key: canonicalizeUrl(url), title: "荣耀WIN2上手体验", url, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(id, SEGMENTS);
  const claim = { text: "用上了12070mAh电池", kind: "number", source: "transcript", t: 240.7, query: "荣耀WIN2 12070mAh",
    context: { entity: "荣耀WIN2", entity_source: "title", qualifiers: ["12070mAh"], title: "荣耀WIN2上手体验", lines: [] } };
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: [claim], degraded: false }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "contradict", quote: s.title.slice(0, 6), diff: "number" })), degraded: false, model: "fake" }),
  };
  const search = { queries: [], provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "参数汇总 WIN2", url: "https://www.ifeng.com/a/1", snippet: "荣耀WIN2内置10100mAh电池", site: "ifeng.com", published_at: "2026-09-23", engines: ["bing"] },
      { title: "参数汇总 WIN2 二", url: "https://www.163.com/b/2", snippet: "荣耀WIN2电池容量 10100mAh 说明", site: "163.com", published_at: "2026-09-23", engines: ["bing"] },
    ] }) };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const app = createApp({ store, labeler: createFakeLabeler(), clock: { now: () => T0 }, verifier });
  const server = await startServer(app);
  try {
    const out = await verifier.run(id, { force: true, trigger: "manual" });
    assert.equal(out.last_round.status, "done", JSON.stringify(out.last_round.errors));
    assert.notEqual(out.popup, null, "先有一条会自动弹的结论");
    const res = await callHttp(server.url, "POST", "/api/verify/feedback", { content_id: id, claim_text: claim.text, kind: "wrong" });
    assert.equal(res.status, 200);
    const stored = store.getVerifications(id);
    assert.equal(stored[0].user_disputed, true);
    assert.ok(["contradicted", "partially_off"].includes(stored[0].verdict), "结论本身不改写（两个来源都是档位 3 时按规则落 partially_off）");
    assert.equal(verifier.peek(id).popup, null, "标记过判错了就不再自动弹");
    const report = diagnosticReport({ items: [], records: [], verifications: store.getVerifications() });
    assert.match(report, /用户标记「判错了」\(1 条\)/);
  } finally { await server.close(); }
});
