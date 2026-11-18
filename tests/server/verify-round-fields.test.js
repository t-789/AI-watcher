import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";

const T0 = Date.parse("2026-11-18T08:00:00Z");
const ID = "c-round-fields";
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
const SEGMENTS = [
  { t: 10, text: "青岚X2的电池容量是6000mAh" },
  { t: 20, text: "青岚X2支持一百二十瓦快充" },
];
// 四个都带可错的量：三条排满后，第四条必须进待办而不是消失
const FOUR = [
  ...SEGMENTS,
  { t: 30, text: "青岚X2的屏幕尺寸是六点七英寸" },
  { t: 40, text: "青岚X2的重量是二百一十克" },
];

function harness(fetchPayload, selectClaims) {
  const store = createStore();
  store.upsertItem({
    content_id: ID, platform: "bilibili", canonical_key: "https://video.example/x", url: "https://video.example/x",
    title: "青岚产品讲解", desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(ID, SEGMENTS);
  const realAI = createAI({ apiKey: "test-only", fetchImpl: async () => ok(fetchPayload) });
  const ai = {
    model: "fake",
    extractClaims: realAI.extractClaims,
    ...(selectClaims ? { selectClaims } : {}),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 4) })), model: "fake", degraded: false }),
  };
  const search = {
    provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "青岚X2 参数", url: "https://example.com/a", snippet: "青岚X2电池容量6000mAh", site: "example.com", published_at: "2026-09-01", engines: ["bing"] },
      { title: "青岚X2 快充", url: "https://example.org/b", snippet: "青岚X2支持一百二十瓦快充", site: "example.org", published_at: "2026-09-02", engines: ["bing"] },
    ] }),
  };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  return { store, verifier };
}

test("抽取层的丢弃原因、原始条数与实际接受的输入都写进轮次（进度只确认真正送出去的字幕）", async () => {
  const { store, verifier } = harness({
    claims: [
      { text: "青岚X2的电池容量是6000mAh", kind: "number", entity: "青岚X2", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
      { text: "青岚X2支持一百二十瓦快充", kind: "number", entity: "青岚X2", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
      { text: "我觉得这款设备非常漂亮", kind: "event", is_opinion: true },
    ],
  });
  const out = await verifier.run(ID, { trigger: "manual" });
  const round = out.last_round;
  // opinion 被丢弃、原始 3 条、被接受的是送出去的那两条字幕
  assert.equal(round.extract_dropped?.opinion, 1, JSON.stringify(round.extract_dropped) + "／" + JSON.stringify(round.errors));
  assert.equal(round.extract_raw_count, 3);
  assert.equal(round.accepted_keys == null, true, "轮次里记的是 processed/sent，不是 ai 层原始字段");
  assert.deepEqual([...round.processed_input_keys].sort(), [...round.fresh_input_keys].sort());
  assert.equal(store.getVerifyProgress(ID).processed_keys.length, round.fresh_input_keys.length);
});

test("被拒绝的常识跳过进待办：下一轮优先核，核完从待办里移除", async () => {
  const payload = { picked: [{ i: 0, why: "参数可查" }, { i: 1, why: "参数可查" }, { i: 2, why: "参数可查" }], skipped_known: [{ i: 3, why: "常识" }] };
  const calls = [];
  const store = createStore();
  store.upsertItem({
    content_id: ID, platform: "bilibili", canonical_key: "https://video.example/y", url: "https://video.example/y",
    title: "青岚产品讲解", desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(ID, FOUR);
  // 两个注入点：抽取用一套固定响应，选择器用另一套（走的都是真实的 createAI 校验与回填逻辑）
  const extractAI = createAI({
    apiKey: "test-only",
    fetchImpl: async () => ok({ claims: FOUR.map((seg) => ({ text: seg.text, kind: "number", entity: "青岚X2" })) }),
  });
  const selectAI = createAI({ apiKey: "test-only", fetchImpl: async () => ok(payload) });
  const ai = {
    model: "fake",
    extractClaims: extractAI.extractClaims,
    selectClaims: async (input) => { calls.push(1); return await selectAI.selectClaims(input); },
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 4) })), model: "fake", degraded: false }),
  };
  const search = {
    provider: "fake", mode: "live", status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results: [
      { title: "青岚X2 参数", url: "https://example.com/a", snippet: "青岚X2电池容量6000mAh", site: "example.com", published_at: "2026-09-01", engines: ["bing"] },
      { title: "青岚X2 快充", url: "https://example.org/b", snippet: "青岚X2支持一百二十瓦快充", site: "example.org", published_at: "2026-09-02", engines: ["bing"] },
    ] }),
  };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  await verifier.run(ID, { trigger: "manual" });
  // 带中文数量的候选不能被"常识"跳过：满额记 pending_budget，并进有界待办
  const first = store.getVerifyProgress(ID);
  assert.equal(first.pending.length, 1, "待办里要有那条被拒绝跳过的候选");
  assert.match(first.pending[0].quote, /二百一十克/);
  const out = await verifier.run(ID, { trigger: "manual" });
  const round = out.last_round;
  assert.equal(store.getVerifyProgress(ID).pending.length, 0, "核完的候选要从待办里移除");
  assert.equal(round.claim_count, 1);
  assert.ok((out.verifications ?? []).some((v) => v.claim?.text === "青岚X2的重量是二百一十克"), "待办里的候选真的被核了");
});
