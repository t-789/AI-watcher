import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { segmentKey } from "../../src/core/transcript-window.js";
import { VERIFY } from "../../src/core/constants.js";

// 字幕进度（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §5）：
// 只有真正送模型、且抽取成功的那一批才推进进度；没送出去的尾部永远留在 pending。
const T0 = Date.parse("2026-11-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

function seed(segments) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title: "电池评测", url: URL1, desc: "", comments: [], duration_s: 3600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, segments);
  return store;
}

// 假 AI：只关心抽取是否降级（这一层测的是进度，不是抽取质量）
function fakeAI(state) {
  return {
    model: "fake",
    extractClaims: async () => ({ claims: [], deferred: [], degraded: state.degraded === true }),
    selectClaims: async () => ({ picked: [], degraded: false }),
    judgeStances: async () => ({ stances: [], degraded: false }),
  };
}

// P1-13 起显式传 search: LIVE_SEARCH 会在前置检查直接返回 search_unavailable；这些用例只测字幕进度，给一个可用检索桩。
const LIVE_SEARCH = { status: () => ({ mode: "live" }), search: async () => ({ ok: false, results: [], notes: { reason: "unreachable" } }) };
const tenSegments = () => Array.from({ length: 10 }, (_, i) => ({ t: i * 10, t_end: i * 10 + 5, text: ("第" + i + "句").padEnd(500, "字") }));
const segLengths = (store) => (store.getSegments(ID1) ?? []).map((seg) => seg.text.length);

test("多批新字幕：一轮只确认送出去的那批，尾部留在 pending_total_chars 里", async () => {
  // 锁住的缺陷：轮次结束就把"收到过的全部字幕"记成已处理，没送模型的尾部永久丢进度
  const store = seed(tenSegments());
  const state = { degraded: false };
  const verifier = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 });
  const first = await verifier.run(ID1, { force: true, trigger: "manual" });
  const round = first.last_round;
  assert.equal(round.status, "no_claims");
  assert.equal(round.input_policy_version, VERIFY.inputPolicyVersion);
  assert.equal(round.new_chars, 3000, "新字幕预算 3300 字，装得下 6 条 500 字的句子");
  assert.equal(round.fresh_input_keys.length, 6);
  assert.equal(round.sent_input_keys.length, 10, "其余 4 条作为上下文一起送出，但不算新");
  assert.equal(round.pending_total_chars, 5000, "全部剩余量（含这一批）");
  assert.equal(round.truncation_reason, "new_over_budget");
  assert.equal(round.omitted_context_chars, 0);
  assert.deepEqual(round.processed_input_keys, round.fresh_input_keys, "确认的只能是送出去的那批");
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 6);
  assert.equal(store.getVerifyProgress(ID1).policy_version, VERIFY.inputPolicyVersion);

  const peeked = verifier.peek(ID1);
  assert.equal(peeked.pending_chars, 2000, "下一批多大");
  assert.equal(peeked.pending_total_chars, 2000, "还剩多少没处理");

  const second = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(second.last_round.status, "no_claims");
  assert.equal(second.last_round.fresh_input_keys.length, 4);
  assert.deepEqual(second.last_round.processed_input_keys, second.last_round.fresh_input_keys);
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 10, "10 条全部确认，不重复");
  assert.equal(verifier.peek(ID1).pending_chars, 0);
  assert.equal(verifier.peek(ID1).pending_total_chars, 0);
});

test("字幕总预算：恰好 12000 字全部送出；超过 12000 字只丢最远的上下文并写明 truncation_reason", async () => {
  // 锁住的缺陷：预算按"全文开头"截，最新的一批反而被挤掉
  const build = (count) => ({
    old: Array.from({ length: count }, (_, i) => ({ t: i * 10, t_end: i * 10 + 5, text: ("旧" + i + "。").padEnd(990, "字") })),
    fresh: { t: 9000, t_end: 9005, text: "新句".padEnd(120, "字") },
  });
  for (const [count, expected] of [[12, { omitted: 0, truncation: null }], [13, { omitted: 990, truncation: "transcript_budget" }]]) {
    const { old, fresh } = build(count);
    const store = seed([...old, fresh]);
    // 上一轮已经确认了全部旧上下文：这一轮只剩一条新字幕
    store.putVerifyProgress(ID1, { processed_keys: old.map((seg) => segmentKey({ t: seg.t, text: seg.text })), policy_version: VERIFY.inputPolicyVersion, at: 1 });
    const verifier = createVerifier({ store, ai: fakeAI({ degraded: false }), search: LIVE_SEARCH, now: () => T0 });
    assert.equal(verifier.peek(ID1).pending_chars, 120, count + " 条旧句的情况下下一批只有新的一条");
    const round = (await verifier.run(ID1, { trigger: "manual" })).last_round;
    assert.equal(round.transcript_chars, 12000, "送模型的总字数上限");
    assert.equal(round.sent_input_keys.length, 13);
    assert.equal(round.omitted_context_chars, expected.omitted);
    assert.equal(round.truncation_reason, expected.truncation);
    assert.equal(round.fresh_input_keys.length, 1);
    assert.equal(round.pending_total_chars, 120);
    assert.equal(store.getVerifyProgress(ID1).processed_keys.length, count + 1);
  }
});

test("模型失败不推进进度：抽取降级的一轮不算确认，已确认的进度也不受影响", async () => {
  // 锁住的缺陷：降级轮次也被当成"这批字幕已经看过"，模型恢复后这批根本不会再送
  const store = seed(tenSegments());
  const state = { degraded: false };
  const ok = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 });
  await ok.run(ID1, { force: true, trigger: "manual" });
  const confirmed = store.getVerifyProgress(ID1).processed_keys;
  assert.equal(confirmed.length, 6);

  state.degraded = true;
  const failed = (await ok.run(ID1, { force: true, trigger: "manual" })).last_round;
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.errors, ["extract_unavailable"]);
  assert.deepEqual(failed.processed_input_keys ?? [], [], "失败轮次不确认任何输入");
  assert.deepEqual(store.getVerifyProgress(ID1).processed_keys, confirmed, "已确认的 6 条不变");
  assert.equal(failed.fresh_input_keys.length, 4, "失败前这一批（剩下 4 条）确实送出过");

  // 全新库里第一次就失败：进度表里根本不该出现记录
  const emptyStore = seed(tenSegments());
  const broken = createVerifier({ store: emptyStore, ai: fakeAI({ degraded: true }), search: LIVE_SEARCH, now: () => T0 });
  const brokenRound = (await broken.run(ID1, { force: true, trigger: "manual" })).last_round;
  assert.equal(brokenRound.status, "failed");
  assert.equal(emptyStore.getVerifyProgress(ID1), null);
  assert.equal(broken.peek(ID1).pending_total_chars, 5000);
});

test("失败后重试确认同一批：恢复后的第一轮送的就是上一轮失败的那批", async () => {
  const store = seed(tenSegments());
  const state = { degraded: true };
  const verifier = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 });
  const failed = (await verifier.run(ID1, { force: true, trigger: "manual" })).last_round;
  state.degraded = false;
  const retry = (await verifier.run(ID1, { trigger: "manual" })).last_round;
  assert.equal(retry.status, "no_claims");
  assert.deepEqual(retry.fresh_input_keys, failed.fresh_input_keys, "同一批字幕重新送，不跳过也不换批");
  assert.equal(retry.input_retry, false, "还有新字幕时不需要回放已确认批次");
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 6);
  assert.equal(retry.pending_total_chars, 5000);
});

test("进程重启：新建 createVerifier 接同一 store，进度照旧（不重送已确认的字幕）", async () => {
  const store = seed(tenSegments());
  const state = { degraded: false };
  await createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 }).run(ID1, { force: true, trigger: "manual" });
  const restarted = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 });
  assert.equal(restarted.peek(ID1).pending_chars, 2000);
  assert.equal(restarted.peek(ID1).pending_total_chars, 2000);
  const round = (await restarted.run(ID1, { trigger: "manual" })).last_round;
  assert.equal(round.fresh_input_keys.length, 4, "重启后从第 7 条继续，不从头再来");
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 10);
});

test("调试记录被淘汰后进度仍在：进度表独立于有界的 verify_round 记录", async () => {
  // 锁住的缺陷：进度只靠轮次诊断记录推算，诊断一淘汰，用户就被重新抽一遍全片
  let clock = T0;
  const store = seed(tenSegments());
  const state = { degraded: false };
  await createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => clock }).run(ID1, { force: true, trigger: "manual" });
  assert.equal(store.getDebug("verify_round", ID1).length, 1);
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 6);

  for (let i = 0; i < 2005; i += 1) store.putDebug({ id: "evict-" + i, kind: "verify_round", content_id: "other", at: T0 + 1000 + i, status: "done" });
  assert.equal(store.getDebug("verify_round", ID1).length, 0, "调试记录被上限淘汰干净");
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 6, "进度记录不受影响");

  clock = T0 + 200000;
  const restarted = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => clock });
  assert.equal(restarted.peek(ID1).rounds, 0, "诊断里已经看不到轮次");
  assert.equal(restarted.peek(ID1).pending_chars, 2000);
  assert.equal(restarted.peek(ID1).pending_total_chars, 2000);
  const round = (await restarted.run(ID1, { trigger: "manual" })).last_round;
  assert.equal(round.status, "no_claims");
  assert.equal(round.fresh_input_keys.length, 4);
  assert.equal(store.getVerifyProgress(ID1).processed_keys.length, 10);
});

test("force 重核不影响已确认进度：回放不新增键、不丢键，也不重复确认", async () => {
  const store = seed(tenSegments());
  const state = { degraded: false };
  const verifier = createVerifier({ store, ai: fakeAI(state), search: LIVE_SEARCH, now: () => T0 });
  await verifier.run(ID1, { force: true, trigger: "manual" });
  await verifier.run(ID1, { trigger: "manual" });
  const before = store.getVerifyProgress(ID1).processed_keys;
  assert.equal(before.length, 10, "两轮把 10 条字幕全部确认");
  // 全部确认后再点一次「重新核验」（force）：回放上一批，进度不变
  const forced = (await verifier.run(ID1, { force: true, trigger: "manual" })).last_round;
  const after = store.getVerifyProgress(ID1).processed_keys;
  assert.equal(forced.input_retry, true, "没有新字幕时才回放上一批");
  assert.equal(forced.fresh_input_keys.length, 6);
  assert.ok(forced.processed_input_keys.every((key) => before.includes(key)), "回放确认的都在已确认集合里");
  assert.deepEqual(after, before, "进度既不推进也不回退");
  assert.equal(new Set(after).size, after.length);
  assert.equal(verifier.peek(ID1).pending_chars, 0);
  assert.equal(verifier.peek(ID1).pending_total_chars, 0);
});
