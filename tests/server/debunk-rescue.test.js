// 辟谣长谣言清单：首轮 accepted=0 且有 rejected 时，只在纠偏线索窗口补抽一次作者自己的结论。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";

const T0 = Date.parse("2026-12-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BVdebunkr001/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const SEGMENTS = [
  { t: 0, text: "第100 吃猪尾巴能治疗腰椎间盘突出啊" },
  { t: 2, text: "打屁股能够刺激肾上腺素分泌 让孩子变得聪明" },
  { t: 4, text: "把口香糖吃进去 要7年才被消化" },
  { t: 6, text: "耳洞刺激穴位能够预防近视" },
  { t: 8, text: "其实99%的早期肺癌患者" },
  { t: 10, text: "都能够憋气30秒" },
  { t: 12, text: "事实上细菌几毫秒就污染了" },
  { t: 14, text: "长期喝咖啡致癌" },
];
const CORRECTION = "其实99%的早期肺癌患者 都能够憋气30秒";

function seed(title) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title, url: URL1, desc: "", comments: [], duration_s: 300,
    origin: "synthetic", topics: [{ t: "science", w: 0.6 }, { t: "study", w: 0.4 }], value_notes: { content_type: "教程" }, annotation: { status: "local", label_version: "local-13-v2" } });
  store.upsertSegments(ID1, SEGMENTS);
  store.setCoverage({ content_id: ID1, intervals: [[0, 300]], duration_s: 300, subtitle_seen: true });
  return store;
}

function claim() {
  return {
    text: CORRECTION, kind: "causal", t: 8, query: "早期肺癌 憋气 30秒",
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved", role: "debunk" },
    context: { entity: "早期肺癌", qualifiers: [], title: "转给长辈最靠谱的100条健康辟谣帖" },
    plan: { question: "早期肺癌患者能否憋气30秒", evidence_needed: "肺癌与憋气时长的临床资料", anchors: [{ kind: "entity", quote: "早期肺癌" }], query: "早期肺癌 憋气 30秒", query_source: "model", problem: null },
  };
}

function searchStub() {
  return { mode: "live", providerNames: ["fake"], status: () => ({ mode: "live", providers: [{ mode: "live" }] }),
    search: async () => ({ ok: true, results: [], notes: { requests: 1 } }) };
}

test("辟谣视频首轮只输出 rejected 谣言时，触发一次定向补抽并采用作者纠偏结论", async () => {
  const store = seed("转给长辈最靠谱的100条健康辟谣帖！别再搞错了！");
  const calls = [];
  const ai = {
    planVerification: async (input) => {
      calls.push(input);
      if (input.focus === "debunk") return { claims: [claim()], deferred: [], degraded: false };
      return { claims: [], deferred: [], degraded: false, dropped: { author_rejected: 7, too_short: 1 } };
    },
    refineSearchPlan: async () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }),
  };
  const verifier = createVerifier({ store, ai, search: searchStub(), strategy: "agent", now: () => T0 });
  const out = await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].focus, undefined);
  assert.equal(calls[1].focus, "debunk");
  assert.ok(calls[1].segments.length < calls[0].segments.length, "补抽只看纠偏线索窗口");
  assert.equal(out.verifications.length, 1);
  assert.equal(out.verifications[0].claim.text, CORRECTION);
  assert.equal(out.verifications[0].claim.semantic?.role, "debunk");
});

test("非辟谣视频首轮无断言时不触发额外模型调用", async () => {
  const store = seed("普通科普视频：一些常见说法");
  let calls = 0;
  const ai = { planVerification: async () => { calls += 1; return { claims: [], deferred: [], degraded: false, dropped: { too_short: 1 } }; }, refineSearchPlan: async () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }) };
  const verifier = createVerifier({ store, ai, search: searchStub(), strategy: "agent", now: () => T0 });
  await verifier.run(ID1, { trigger: "manual", force: true });
  assert.equal(calls, 1);
});
