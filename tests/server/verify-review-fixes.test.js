import test from "node:test";
import assert from "node:assert/strict";
import { claimCacheKey, createAI, planCacheKey, prepareClaimSources } from "../../src/server/ai.js";
import { sameObjectStrict } from "../../src/core/claim-context.js";
import { VERIFY } from "../../src/core/constants.js";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";

// 审核 VERIFY-IMPLEMENTATION-REVIEW-2026-11-18 的 F01–F10 回归（生产入口）：
// 模型响应由 createAI({ apiKey, fetchImpl }) 注入，编排走真实 createVerifier，检索用假 search。
const T0 = Date.parse("2026-11-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BVreview20261118/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

function routedAI({ claims, selection, stanceFor }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    const kind = system.includes("断言抽取器") ? "claims" : system.includes("来源比对器") ? "stance" : system.includes("核验对象筛选器") ? "select" : "other";
    calls.push({ kind, body });
    if (kind === "claims") return ok({ claims: typeof claims === "function" ? claims() : claims });
    if (kind === "select") return ok(selection);
    if (kind === "stance") {
      const input = JSON.parse(body.messages[1].content);
      return ok({ stances: input.sources.map((source) => stanceFor(source, input.claim)) });
    }
    throw new Error("unexpected request: " + kind);
  };
  return { ai: createAI({ apiKey: "test", fetchImpl }), calls };
}

function seedStore(segments, { title = "青岚X2上手体验" } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title, url: URL1, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, segments);
  return store;
}

function fakeSearch(results) {
  const queries = [];
  return {
    queries, provider: "fake", mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => {
      queries.push(query);
      return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1, unresponsive_engines: [] }, results };
    },
  };
}

const TWO_TIER2 = [
  { title: "青岚X2 参数页", url: "https://www.xinhuanet.com/a/1", snippet: "青岚X2 Pro容量6000mAh，青岚X2容量5000mAh", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
  { title: "青岚X2 官方说明", url: "https://www.people.com.cn/b/2", snippet: "实际配置信息：青岚X2 Pro搭载6000mAh电池，青岚X2标称5000mAh，供电参数由制造商公布。", site: "people.com.cn", published_at: "2026-11-02", engines: ["bing"] },
];

test("F01 全链路：多对象整段（竞争对象写在前面）不能把另一款的参数算成本款的反驳", async () => {
  const SEGMENTS = [{ t: 10, t_end: 12, text: "青岚X2的电池容量是5000mAh" }];
  const CLAIM = { text: "青岚X2的电池容量是5000mAh", kind: "number", entity: "青岚X2", query: "青岚X2 5000mAh", expression: "assertion", attitude: "endorsed", object_state: "resolved" };
  const { ai } = routedAI({
    claims: [CLAIM],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "contradict", quote: source.snippet, subject: "青岚X2", diff: "number" }),
  });
  const store = seedStore(SEGMENTS);
  const verifier = createVerifier({ store, ai, search: fakeSearch(TWO_TIER2), now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done");
  assert.equal(out.verifications[0].verdict, "undetermined", "整段多对象不能采信成反驳：" + JSON.stringify(out.verifications[0].sources.map((s) => s.stance)));
  assert.equal(out.verifications[0].reason, "no_relevant");
  assert.equal(out.popup, null, "不能因此自动弹窗");
});

test("F05 全链路：来源写了另一个年份 → condition_mismatch，不计票", async () => {
  const SEGMENTS = [{ t: 10, t_end: 12, text: "云港市2024年人口是280万人" }];
  // 模型输出形状：限定在顶层 qualifiers（context 由服务端回填）
  const CLAIM = { text: "云港市2024年人口是280万人", kind: "number", entity: "云港市", qualifiers: ["2024"], query: "云港市 2024 人口",
    expression: "assertion", attitude: "endorsed", object_state: "resolved" };
  const RESULTS = [
    { title: "云港市统计年鉴", url: "https://www.xinhuanet.com/a/1", snippet: "云港市2023年人口为280万人", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
    { title: "云港市人口数据", url: "https://www.people.com.cn/b/2", snippet: "云港市2023年人口为280万人，数据来自统计公报", site: "people.com.cn", published_at: "2026-11-02", engines: ["bing"] },
  ];
  const { ai } = routedAI({
    claims: [CLAIM],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "contradict", quote: source.snippet, subject: "云港市", diff: "time" }),
  });
  const store = seedStore(SEGMENTS, { title: "云港市人口讲解" });
  const verifier = createVerifier({ store, ai, search: fakeSearch(RESULTS), now: () => T0 });
  const out = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.deepEqual(out.verifications[0].sources.map((s) => s.stance), ["irrelevant", "irrelevant"], "另一个年份不能拿来反驳今年");
  assert.equal(out.verifications[0].verdict, "undetermined");
  assert.equal(out.popup, null);
});

test("F03 缓存键必须包含抽取/规划校验版本（规则变了旧缓存自动失效）", () => {
  const sources = prepareClaimSources({ title: "青岚X2", desc: "", comments: [], segments: [{ t: 1, text: "青岚X2的电池容量是5000mAh" }] });
  assert.notEqual(claimCacheKey(sources, "v7"), claimCacheKey(sources), "旧版本的抽取缓存键必须不同");
  assert.notEqual(planCacheKey(sources, "v4"), planCacheKey(sources), "旧版本的规划缓存键必须不同");
});

test("F04 peek：旧规则版本/缺版本的结论可以查看，但不进入自动提示；popup 索引仍对应返回数组", async () => {
  const store = seedStore([{ t: 10, t_end: 12, text: "青岚X2的电池容量是5000mAh" }]);
  const legacyVerdict = (text, t, version) => ({
    content_id: ID1, claim_text: text, claim_kind: "number", claim_t: t, verdict: "contradicted", reason: null, thresholds_used: {},
    checked_at: T0, model: null, search_provider: null,
    result: { verdict: "contradicted", reason: null, source_policy_version: version, checked_at: T0, claim: { text, kind: "number", t }, sources: [], counts: { S: 0, C: 2, independent: 2 } },
  });
  store.upsertVerification(legacyVerdict("旧规则版本", 10, "2026-11-16b"));
  store.upsertVerification(legacyVerdict("缺版本", 20, undefined));
  const ai = { extractClaims: async () => ({ claims: [], degraded: false }) };
  const verifier = createVerifier({ store, ai, now: () => T0 });
  const peeked = verifier.peek(ID1);
  assert.equal(peeked.verifications.length, 2, "结论仍然可以查看");
  assert.equal(peeked.popup, null, "旧版本/缺版本不能自动弹");
  // 审核 N06：紧邻本轮的上一版（2026-11-18b）同样不能弹——本轮又改了立场规则
  store.upsertVerification(legacyVerdict("上一轮版本", 25, "2026-11-18b"));
  assert.equal(verifier.peek(ID1).popup, null, "上一轮版本的结论同样不能自动弹");
  // 当前版本的结论加入后，popup 索引必须指向它在返回数组里的真实位置
  const current = legacyVerdict("新版结论", 30, VERIFY.sourcePolicyVersion);
  store.upsertVerification(current);
  assert.equal(verifier.peek(ID1).popup, null, "缺新结论字段仍按旧结果处理");
  store.upsertVerification({ ...current, result: { ...current.result,
    assessment_version: 1, assessment: "strong_contradict", auto_open_eligible: true } });
  const after = verifier.peek(ID1);
  const index = after.popup;
  assert.equal(Number.isInteger(index), true, "有新版结论时应当能选出提示项");
  assert.equal(after.verifications[index]?.claim?.text, "新版结论");
});

test("F06 待办能在新字幕轮次恢复补核（不靠重新从旧字幕抽到它）", async () => {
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
  const selectPayload = { picked: [{ i: 0, why: "参数可查" }, { i: 1, why: "参数可查" }, { i: 2, why: "参数可查" }], skipped_known: [{ i: 3, why: "常识" }] };
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    if (system.includes("断言抽取器")) return ok({ claims: extracted });
    if (system.includes("核验对象筛选器")) return ok(selectPayload);
    if (system.includes("来源比对器")) {
      const input = JSON.parse(body.messages[1].content);
      return ok({ stances: input.sources.map((source) => ({ source_id: source.source_id, stance: "support", quote: source.title.slice(0, 4) })) });
    }
    throw new Error("unexpected request");
  };
  const ai = createAI({ apiKey: "test", fetchImpl });
  const search = fakeSearch([
    { title: "青岚X2 参数", url: "https://www.xinhuanet.com/a/1", snippet: "青岚X2 参数说明", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
    { title: "青岚X2 规格", url: "https://www.people.com.cn/b/2", snippet: "青岚X2 规格说明", site: "people.com.cn", published_at: "2026-11-01", engines: ["bing"] },
  ]);
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const first = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(first.last_round.claim_count, 3, "本轮只核三条");
  assert.deepEqual(store.getVerifyProgress(ID1).pending.map((entry) => entry.quote), [SEGMENTS[3].text], "第四条进待办");

  // 新字幕到来：抽取只返回新句子（旧句子按规则不再算新证据），待办里的第四条必须能恢复补核
  store.upsertSegments(ID1, [NEW]);
  extracted = [claimOf(NEW)];
  const second = await verifier.run(ID1, { trigger: "manual" });
  const verified = store.getVerifications(ID1).map((v) => v.claim.text);
  assert.ok(verified.includes(SEGMENTS[3].text), "待办候选在新字幕轮次被补核：" + JSON.stringify(verified));
  assert.equal(second.last_round.selection.candidate_count, 2, "新候选 + 恢复的待办候选");
  assert.deepEqual(store.getVerifyProgress(ID1).pending, [], "核完即释放，不再挂待办");
});

test("F07 被 1 秒内同文本去重掉的原帧也算处理完（不会永远留在待处理集合）", async () => {
  const SEGMENTS = [
    { t: 10.0, t_end: 10.2, text: "青岚X2的电池容量是5000mAh" },
    { t: 10.2, t_end: 10.4, text: "青岚X2的电池容量是5000mAh" },
    { t: 20.0, t_end: 20.2, text: "青岚X2支持一百二十瓦快充" },
  ];
  const store = seedStore(SEGMENTS);
  const ai = createAI({ apiKey: "test", fetchImpl: async () => ok({ claims: [] }) });
  const verifier = createVerifier({ store, ai, now: () => T0 });
  await verifier.run(ID1, { trigger: "manual" });
  const peeked = verifier.peek(ID1);
  assert.equal(peeked.pending_total_chars, 0, "重复帧不能留下永久待处理：" + JSON.stringify(store.getVerifyProgress(ID1)));
  const second = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(second.last_round.pending_total_chars, 0, "重跑也不能把被去重的帧再当成待处理内容");
  assert.equal(second.last_round.input_retry, true, "没有新字幕时按重试处理上一批，而不是又发现新内容");
});

test("F08 规划缓存命中也要回传当前准备结果的 accepted_keys", async () => {
  const ai = createAI({ apiKey: "test", fetchImpl: async () => ok({ claims: [], deferred: [] }) });
  const input = { title: "t", desc: "", comments: [], segments: [{ t: 1, text: "青岚X2的电池容量是5000mAh" }] };
  const first = await ai.planVerification(input);
  const second = await ai.planVerification(input);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.deepEqual(second.accepted_keys, first.accepted_keys);
});
test("F02 规划：同一依据既有未解歧义又有已确定 claim → 暂缓这条 claim；泛指对象不算解析完成", async () => {
  const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
  const segments = [{ t: 10, text: "青岚X2和青岚X2 Pro两款机型发布" }, { t: 20, text: "它的电池容量是6000mAh" }];
  const conflicting = createAI({ apiKey: "t", fetchImpl: async () => ok({ claims: [
    { text: "它的电池容量是6000mAh", kind: "number", entity: "青岚X2", expression: "assertion", attitude: "endorsed", object_state: "resolved", anchors: [{ quote: "青岚X2", kind: "entity" }] },
  ], deferred: [{ quote: "它的电池容量是6000mAh", reason: "ambiguous_entity", missing: "指的是哪一款" }] }) });
  const planned = await conflicting.planVerification({ title: "两款新机", desc: "", comments: [], segments });
  assert.equal(planned.claims.length, 0, "模型自相矛盾时暂缓这条 claim，不检索");
  assert.equal(planned.dropped?.ambiguous_conflict, 1);
  assert.ok((planned.deferred ?? []).some((entry) => entry.reason === "ambiguous_entity"));

  // 泛指对象：模型填"这款设备"并自称 resolved，也不能当成已解析的对象
  const generic = createAI({ apiKey: "t", fetchImpl: async () => ok({ claims: [
    { text: "它的电池容量是6000mAh", kind: "number", entity: "这款设备", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  ], deferred: [] }) });
  const genericOut = await generic.planVerification({ title: "两款新机", desc: "", comments: [], segments });
  assert.equal(genericOut.claims.length, 0);
  assert.ok((genericOut.deferred ?? []).some((entry) => entry.reason === "ambiguous_entity"));
});
test("受控别名（审核 N02）：只接受品牌前缀省略，其余任何多余字符都不算同一个对象", () => {
  assert.equal(sameObjectStrict("荣耀WIN2", "WIN2"), true, "品牌前缀省略是同指");
  assert.equal(sameObjectStrict("X2", "AX2"), false, "多出拉丁字母不是同指");
  assert.equal(sameObjectStrict("青岚X2", "青岚X2青春版"), false, "中文版本后缀是另一款");
  assert.equal(sameObjectStrict("青岚X2", "青岚X2 Pro"), false, "型号后缀是另一款");
  assert.equal(sameObjectStrict("X2", "X20"), false, "更大编号是另一款");
  // 同名的不同产品无法从文字上区分：这是已知限制，按同一对象处理
  assert.equal(sameObjectStrict("青岚X2", "青岚X2"), true);
});