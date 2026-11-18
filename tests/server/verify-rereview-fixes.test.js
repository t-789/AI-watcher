import test from "node:test";
import assert from "node:assert/strict";
import { createAI, validateStances } from "../../src/server/ai.js";
import { scopeMatch } from "../../src/core/claim-context.js";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";

// 第二轮审核 VERIFY-IMPLEMENTATION-REREVIEW-2026-11-18 的 N01–N07 回归。
const T0 = Date.parse("2026-11-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BVrereview20261118/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

function seedStore(segments, { title = "青岚X2上手体验" } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title, url: URL1, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, segments);
  return store;
}

function fakeSearch(results, { ok: searchOk = true, reason = null } = {}) {
  const queries = [];
  return {
    queries, provider: "fake", mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => {
      queries.push(query);
      if (!searchOk) return { ok: false, provider: "fake", mode: "live", query, notes: { reason: reason ?? "unreachable", requests: 1 }, results: [] };
      return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1, unresponsive_engines: [] }, results };
    },
  };
}

test("N01 对象出处只能是来源自己的标题：视频标题里的对象不能替来源证明", () => {
  // 反例：来源讲的是白鹭Z9，模型把 subject 写成视频标题里的青岚X1
  const wrong = validateStances(
    [{ source_id: "s1", stance: "support", quote: "白鹭Z9配备5100mAh电池", subject: "青岚X1" }],
    [{ source_id: "s1", title: "白鹭Z9配置", snippet: "白鹭Z9配备5100mAh电池" }],
    { anchors: [{ kind: "entity", quote: "青岚X1" }], claimText: "青岚X1的电池容量是5100mAh", claimTitle: "青岚X1参数对比" },
  );
  assert.deepEqual([wrong[0].stance, wrong[0].downgraded], ["irrelevant", "subject_mismatch"]);
  // 正例：来源自己的标题写明了对象，摘要只给参数
  const right = validateStances(
    [{ source_id: "s1", stance: "support", quote: "配备5000mAh电池", subject: "青岚X2" }],
    [{ source_id: "s1", title: "青岚X2官方参数", snippet: "配备5000mAh电池 支持65W快充" }],
    { anchors: [{ kind: "entity", quote: "青岚X2" }], claimText: "青岚X2的电池容量是5000mAh" },
  );
  assert.deepEqual([right[0].stance, right[0].basis], ["support", "title"]);
});

test("N02 宽松别名的替代：AX2 / 青春版 / Pro 都不算同一个对象", () => {
  const sources = [{ source_id: "s1", title: "青岚X2 参数", snippet: "AX2容量6000mAh；青岚X2青春版容量4500mAh；青岚X2 Pro容量6000mAh" }];
  for (const [subject, quote] of [["AX2", "AX2容量6000mAh"], ["青岚X2青春版", "青岚X2青春版容量4500mAh"], ["青岚X2 Pro", "青岚X2 Pro容量6000mAh"]]) {
    const out = validateStances([{ source_id: "s1", stance: "contradict", quote, subject, diff: "number" }], sources, { anchors: [{ kind: "entity", quote: "青岚X2" }] });
    assert.equal(out[0].stance, "irrelevant", subject + " 不能被当成青岚X2");
  }
});

test("N03 容量/价格里的四位数字不算时点：不该判成条件冲突", () => {
  assert.deepEqual(scopeMatch("青岚X1的电池容量为2000mAh", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: [], unknown: ["2024"] });
  assert.deepEqual(scopeMatch("1999元起售，2025年上市", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: ["2024"], unknown: [] }, "真有年份冲突时仍要判出来");
  assert.deepEqual(scopeMatch("1999元起售", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: [], unknown: ["2024"] });
  // 型号里的数字也不能当时点
  assert.deepEqual(scopeMatch("X2000 的参数", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: [], unknown: ["2024"] });
});

test("N04 检索暂时故障不释放待办，也不把失败结论当成已核过", async () => {
  const SEGMENTS = [
    { t: 10, t_end: 12, text: "青岚X2的电池容量是5000mAh" },
    { t: 20, t_end: 22, text: "青岚X2支持一百二十瓦快充" },
    { t: 30, t_end: 32, text: "青岚X2的重量是二百一十克" },
    { t: 40, t_end: 42, text: "青岚X2的屏幕尺寸是六点七英寸" },
  ];
  const claimOf = (seg) => ({ text: seg.text, kind: "number", entity: "青岚X2", query: seg.text + " 参数", context: { entity: "青岚X2", qualifiers: [], title: "青岚X2上手体验", lines: [] } });
  const NEW = { t: 50, t_end: 52, text: "青岚X2的充电功率是六十五瓦" };
  let extracted = SEGMENTS.map(claimOf);
  const store = seedStore(SEGMENTS);
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: extracted, degraded: false }),
    selectClaims: async ({ claims }) => ({
      picked: claims.slice(0, 3).map((_, i) => i),
      // 真实的 createAI.selectClaims 会把"排满后没安排上"的候选记为 pending_budget
      pending_budget: claims.slice(3).map((_, i) => ({ i: i + 3, reason: "pending_budget" })),
      reasons: {}, degraded: false,
    }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 4) })), model: "fake", degraded: false }),
  };
  const results = [
    { title: "青岚X2 参数", url: "https://www.xinhuanet.com/a/1", snippet: "青岚X2 参数说明", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
  ];
  let search = fakeSearch(results);
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(store.getVerifyProgress(ID1).pending.length, 1, "第四条进待办");

  // 第二轮：新字幕到来，但检索不可达
  store.upsertSegments(ID1, [NEW]);
  extracted = [claimOf(NEW)];
  const broken = createVerifier({ store, ai, search: fakeSearch([], { ok: false }), now: () => T0 });
  const second = await broken.run(ID1, { trigger: "manual" });
  assert.equal(second.last_round.status, "failed");
  assert.equal(second.last_round.selection.candidate_count, 2, "待办候选仍被恢复进候选集");
  assert.equal(store.getVerifyProgress(ID1).pending.length, 1, "暂时故障不能释放待办：" + JSON.stringify(store.getVerifyProgress(ID1).pending));
});

test("N05 待办与新候选合并超过八条时，尾部候选有明确去向（不静默丢）", async () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ t: 10 + i * 10, t_end: 12 + i * 10, text: "青岚X" + (i + 1) + "的电池容量是" + (4000 + i * 100) + "mAh" }));
  const claimOf = (seg) => ({ text: seg.text, kind: "number", entity: "青岚X2", query: seg.text + " 参数", context: { entity: "青岚X2", qualifiers: [], title: "青岚X2上手体验", lines: [] } });
  let extracted = many.map(claimOf);
  const store = seedStore(many);
  const ai = {
    model: "fake",
    extractClaims: async () => ({ claims: extracted, degraded: false }),
    selectClaims: async ({ claims }) => ({
      picked: claims.slice(0, 3).map((_, i) => i),
      // 真实的 createAI.selectClaims 会把"排满后没安排上"的候选记为 pending_budget
      pending_budget: claims.slice(3).map((_, i) => ({ i: i + 3, reason: "pending_budget" })),
      reasons: {}, degraded: false,
    }),
    judgeStances: async ({ sources }) => ({ stances: sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title.slice(0, 4) })), model: "fake", degraded: false }),
  };
  const results = [
    { title: "青岚 参数", url: "https://www.xinhuanet.com/a/1", snippet: "参数说明", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
  ];
  const verifier = createVerifier({ store, ai, search: fakeSearch(results), now: () => T0 });
  await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(store.getVerifyProgress(ID1).pending.length, 5, "首轮剩五条待办");

  // 第二轮：又来八条新候选 → 合并 13 条，只能送八条
  const fresh8 = Array.from({ length: 8 }, (_, i) => ({ t: 200 + i * 10, t_end: 202 + i * 10, text: "青岚Z" + (i + 1) + "的电池容量是" + (5000 + i * 100) + "mAh" }));
  store.upsertSegments(ID1, fresh8);
  extracted = fresh8.map(claimOf);
  const second = await verifier.run(ID1, { trigger: "manual" });
  const selection = second.last_round.selection;
  assert.equal(selection.candidate_count, 8, "选择器一轮只送八条");
  assert.equal(selection.overflow, 5, "溢出的候选数要记下来");
  assert.equal(second.last_round.claim_count, 3, "每轮仍最多核三条");
  const pendingReasons = (second.deferred ?? []).filter((entry) => entry.reason === "pending_budget");
  assert.ok(pendingReasons.length > 0, "溢出候选要在 deferred 里有去向");
  assert.ok(store.getVerifyProgress(ID1).pending.length >= 5, "溢出的候选留在待办里，下轮还能补");
});

test("N07 合法的 agent 候选（含 plan/锚点，约 1KB）能整体存进待办并恢复", () => {
  const store = createStore();
  const claim = {
    text: "青岚X2的电池容量是5000mAh", kind: "number", query: "青岚X2 5000mAh 电池容量",
    t: 10, source: "transcript",
    context: { entity: "青岚X2", qualifiers: ["2025款", "标准版"], title: "青岚X2上手体验与参数详解" },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    plan: {
      question: "青岚X2标准版的电池容量是多少", evidence_needed: "官方参数页给出的标称容量",
      anchors: [
        { quote: "青岚X2", kind: "model", from: "title", i: null, t: null },
        { quote: "5000mAh", kind: "unit", from: "claim", i: null, t: null },
        { quote: "2025款", kind: "year", from: "line", i: 3, t: 9 },
        { quote: "标准版", kind: "condition", from: "line", i: 2, t: 6 },
      ],
      query: "青岚X2 电池容量 5000mAh 官方参数", query_source: "model", problem: null,
    },
  };
  store.putVerifyProgress("cid-1", { pending: [{ key: "k1", quote: claim.text, reason: "pending_budget", at: 1, policy_version: "2026-11-18a", claim }], at: 1 });
  const entry = store.getVerifyProgress("cid-1").pending[0];
  assert.equal(entry.claim_state, "full", "合法候选必须完整保存：" + JSON.stringify(Object.keys(entry)));
  assert.equal(entry.claim.plan.anchors.length, 4);
  // 超过上限的（异常）输入：明确标 unsaved，条目本身不丢
  const huge = { ...claim, text: "长".repeat(4000) };
  store.putVerifyProgress("cid-1", { pending: [{ key: "k2", quote: "超长候选", reason: "pending_budget", at: 2, claim: huge }], pending_replace: true, at: 2 });
  const hugeEntry = store.getVerifyProgress("cid-1").pending[0];
  assert.equal(hugeEntry.claim_state === "full", false, "超限时不能假装保存成功");
  assert.equal(hugeEntry.key, "k2", "条目本身要保留，界面才能说明未保存");
});