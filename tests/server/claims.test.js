import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildPassages, createAI, prepareClaimSources, validateClaims } from "../../src/server/ai.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return ok(payload);
  };
  fn.calls = calls;
  return fn;
}

const SEGMENTS = [
  { t: 12, text: "据统计 2024 年全国新能源车销量达到 1000 万辆" },
  { t: 3, text: "大家好今天聊聊新能源车" },
  { t: 40, text: "我认为明年会更好" },
];
const INPUT = { title: "新能源车销量盘点", desc: "整理数据", comments: ["第一条评论"], segments: SEGMENTS };

test("prepareClaimSources：字幕按时间排序，总长受限并标 truncated", () => {
  const s = prepareClaimSources(INPUT);
  assert.deepEqual(s.lines.map((l) => l.t), [3, 12, 40]);
  // 上限现在是 12000 字（送整条视频的字幕）
  const big = { ...INPUT, segments: Array.from({ length: 600 }, (_, i) => ({ t: i, text: String(i).padEnd(30, "字") })) };
  const b = prepareClaimSources(big);
  assert.equal(b.truncated, true);
  assert.ok(b.lines.reduce((a, l) => a + l.text.length, 0) <= 12000);
});

test("validateClaims：原文子串才收；t 由服务端按字幕位置回填，不信模型给的 t", () => {
  const sources = prepareClaimSources(INPUT);
  const out = validateClaims([
    { text: "2024 年全国新能源车销量达到 1000 万辆", kind: "number", t: 999, query: "新能源车 销量 2024" },
    { text: "新能源车销量盘点", kind: "event" },
  ], sources);
  assert.equal(out.length, 2);
  assert.equal(out[0].source, "transcript");
  assert.equal(out[0].t, 12);
  assert.equal(out[1].source, "title");
  assert.equal(out[1].t, null);
});

test("validateClaims：编造的原文、观点、非法 kind、重复、过长 全部丢弃", () => {
  const sources = prepareClaimSources(INPUT);
  const out = validateClaims([
    { text: "全国新能源车销量达到 2000 万辆", kind: "number" }, // 数字被改写 → 不是原文
    { text: "我认为明年会更好", kind: "event", is_opinion: true },
    { text: "我认为明年会更好", kind: "guess" }, // kind 非法
    { text: "据统计 2024 年全国新能源车销量达到 1000 万辆", kind: "number" },
    { text: "据统计 2024 年全国新能源车销量达到 1000 万辆", kind: "number" }, // 重复
    { text: "x".repeat(300), kind: "number" },
    null,
    "字符串",
  ], sources);
  assert.deepEqual(out.map((c) => c.text), ["据统计 2024 年全国新能源车销量达到 1000 万辆"]);
});

test("validateClaims：过短的残句/名词（<8 字）丢弃", () => {
  const sources = prepareClaimSources({ title: "t", segments: [{ t: 1, text: "骁龙888" }, { t: 5, text: "销量同比增长了百分之三十" }] });
  const out = validateClaims([{ text: "骁龙888", kind: "event" }, { text: "销量同比增长了百分之三十", kind: "number" }], sources);
  assert.deepEqual(out.map((c) => c.text), ["销量同比增长了百分之三十"]);
});

test("validateClaims：跨相邻两行的摘录（空格连接）能匹配，t 取起始行", () => {
  const sources = prepareClaimSources({ title: "t", segments: [{ t: 10, text: "2024年全国新能源车销量" }, { t: 12, text: "达到了一千万辆" }] });
  const out = validateClaims([{ text: "2024年全国新能源车销量 达到了一千万辆", kind: "number" }], sources);
  assert.equal(out.length, 1);
  assert.equal(out[0].t, 10);
});

test("validateClaims：最多 3 条", () => {
  const segments = Array.from({ length: 6 }, (_, i) => ({ t: i, text: "第" + i + "个数字是" + i * 11 }));
  const sources = prepareClaimSources({ title: "t", segments });
  const out = validateClaims(segments.map((s) => ({ text: s.text, kind: "number" })), sources);
  assert.equal(out.length, 3);
});

test("extractClaims：成功 → 校验后返回；同样输入第二次命中缓存，不再请求", async () => {
  const fetchImpl = recordingFetch({ claims: [{ text: "据统计 2024 年全国新能源车销量达到 1000 万辆", kind: "number", is_opinion: false, query: "销量" }] });
  const ai = createAI({ apiKey: "k", fetchImpl });
  const first = await ai.extractClaims(INPUT);
  assert.equal(first.degraded, false);
  assert.equal(first.cached, false);
  assert.equal(first.claims[0].t, 12);
  const second = await ai.extractClaims(INPUT);
  assert.equal(second.cached, true);
  assert.deepEqual(second.claims, first.claims);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(ai.stats().requests, 1);
});

test("extractClaims：发给模型的是按时间相邻拼好的段落，且不含 URL/UP 主等多余字段", async () => {
  const fetchImpl = recordingFetch({ claims: [] });
  const ai = createAI({ apiKey: "k", fetchImpl });
  await ai.extractClaims(INPUT);
  const user = JSON.parse(fetchImpl.calls[0].messages[1].content);
  assert.deepEqual(Object.keys(user).sort(), ["comments", "desc", "passages", "title"]);
  // 3s 与 12s 相隔 9 秒 → 同一段；40s 与 12s 相隔 28 秒 → 另起一段（跨跳转不拼）
  assert.deepEqual(user.passages.map((p) => [p.i, p.t, p.text]), [
    [0, 3, "大家好今天聊聊新能源车 据统计 2024 年全国新能源车销量达到 1000 万辆"],
    [1, 40, "我认为明年会更好"],
  ]);
});

test("buildPassages：只按时间相邻拼段，跨 12 秒分开；标出段落里有没有新内容", async () => {
  const passages = buildPassages([
    { t: 10, text: "前十秒" },
    { t: 12, text: "十二秒", is_new: true },
    { t: 30, text: "三十秒" },
  ]);
  assert.deepEqual(passages.map((p) => p.text), ["前十秒 十二秒", "三十秒"]);
  assert.deepEqual(passages.map((p) => p.is_new), [true, false]);
});

test("extractClaims：模型合法地返回「没有断言」→ 缓存这个结果（它不是降级）", async () => {
  const fetchImpl = recordingFetch({ claims: [] });
  const ai = createAI({ apiKey: "k", fetchImpl });
  const first = await ai.extractClaims(INPUT);
  assert.equal(first.degraded, false);
  assert.deepEqual(first.claims, []);
  await ai.extractClaims(INPUT);
  assert.equal(fetchImpl.calls.length, 1);
});

test("extractClaims：无 key → degraded，不发请求、不写缓存", async () => {
  const dir = tempDir("claims-nokey");
  try {
    const cachePath = join(dir, "ai-cache.jsonl");
    const fetchImpl = recordingFetch({ claims: [] });
    const ai = createAI({ apiKey: "", fetchImpl, cachePath });
    const out = await ai.extractClaims(INPUT);
    assert.equal(out.degraded, true);
    assert.deepEqual(out.claims, []);
    assert.equal(fetchImpl.calls.length, 0);
    assert.equal(existsSync(cachePath) && readFileSync(cachePath, "utf8").length > 0, false);
  } finally {
    cleanup(dir);
  }
});

test("extractClaims：请求失败/返回乱码 → degraded 且不缓存，之后可重试", async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    if (n === 1) return { ok: false, status: 400, json: async () => ({}) };
    if (n === 2) return ok({ not_claims: 1 });
    return ok({ claims: [] });
  };
  const ai = createAI({ apiKey: "k", fetchImpl });
  assert.equal((await ai.extractClaims(INPUT)).degraded, true);
  assert.equal((await ai.extractClaims(INPUT)).degraded, true);
  assert.equal((await ai.extractClaims(INPUT)).degraded, false);
});

test("extractClaims：没有任何文本 → 不发请求，也不算降级", async () => {
  const fetchImpl = recordingFetch({ claims: [] });
  const ai = createAI({ apiKey: "k", fetchImpl });
  const out = await ai.extractClaims({ title: "", desc: "", comments: [], segments: [] });
  assert.equal(out.degraded, false);
  assert.equal(fetchImpl.calls.length, 0);
});

// ---- content_type 落库（核验门控依赖它；此前打标有产出但没存）----
import { createStore } from "../../src/server/store.js";
import { createLabeler } from "../../src/server/labeler.js";
import { gateVerification } from "../../src/core/verify.js";

test("打标后 content_type 并入 value_notes 落库，门控据此放行/拦截", async () => {
  const store = createStore();
  const mk = (id, title) => ({ content_id: id, platform: "bilibili", canonical_key: id, title, url: "u" + id, desc: "", comments: [], annotation: { status: "pending" } });
  store.upsertItem(mk("a", "新闻盘点"));
  store.upsertItem(mk("b", "搞笑日常"));
  const ai = {
    model: "m",
    label: async (items) => items.map((item) => ({
      content_id: item.content_id,
      source: "ai",
      model: "m",
      topics: [{ t: "news", w: 1 }],
      content_type: item.content_id === "a" ? "资讯" : "娱乐",
      value_notes: item.content_id === "a" ? { evidence: "strong" } : undefined,
    })),
  };
  const labeler = createLabeler({ store, ai, clock: { now: () => 1 } });
  await labeler.labelNow([store.getItem("a"), store.getItem("b")]);
  assert.deepEqual(store.getItem("a").value_notes, { evidence: "strong", content_type: "资讯" }, "与已有 value_notes 合并而不是覆盖");
  assert.deepEqual(store.getItem("b").value_notes, { content_type: "娱乐" });
  assert.equal(gateVerification(store.getItem("a")).status, "eligible");
  assert.equal(gateVerification(store.getItem("b")).status, "not_applicable");
});

test("检索关键词去重，保留对象、条件和完整指标词，避免重复词占满预算", async () => {
  const { buildClaimQuery } = await import("../../src/server/ai.js");
  const query = buildClaimQuery("M6", ["NPU", "FP16", "53.8TOPs"], "Mac mini M6 NPU FP16 算力 53.8TOPs");
  assert.equal(query, "M6 NPU FP16 53.8TOPs Mac mini 算力");
  assert.equal(query.match(/M6/g).length, 1);
  const long = buildClaimQuery("设备", ["年份", "条件"], "长词".repeat(30) + " 测试");
  assert.ok(long.length <= 60);
  assert.match(long, /测试$/);
});
