import test from "node:test";
import assert from "node:assert/strict";
import { WINDOW_LIMITS, segmentKey, windowSegments } from "../../src/core/transcript-window.js";

// 送模型的字幕窗口（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §5）。
// 锁住的缺陷：按全文开头截断（新字幕永远送不出去）、跨段拼接（把两句话拼成一句去核）、
// 以及"送出去了就算处理过"（没送出去的尾部被永久丢进度）。

const seg = (i, length = 100) => ({ t: i * 10, text: ("第" + i + "句").padEnd(length, "字") });
const totalChars = (list) => list.reduce((n, s) => n + s.text.length, 0);

test("segmentKey：同一段字幕得到同一个键；文本或时间变了就是另一段；调用方给的键优先", () => {
  assert.equal(segmentKey({ t: 10, text: "用上了12070mAh电池" }), segmentKey({ t: 10, text: "用上了12070mAh电池" }));
  assert.notEqual(segmentKey({ t: 10, text: "用上了12070mAh电池" }), segmentKey({ t: 11, text: "用上了12070mAh电池" }));
  assert.notEqual(segmentKey({ t: 10, text: "用上了12070mAh电池" }), segmentKey({ t: 10, text: "用上了10100mAh电池" }));
  const out = windowSegments({ segments: [{ t: 5, text: "自定义键", key: "my-key" }] });
  assert.deepEqual(out.sent_keys, ["my-key"]);
  assert.equal(out.batch_new_chars, 4);
  assert.deepEqual(WINDOW_LIMITS, { newChars: 3300, maxChars: 12000 });
});

test("新字幕优先占预算：几百条旧上下文也不会把新字幕挤出窗口", () => {
  // 锁住的缺陷：从全文开头截 12000 字，最新的一批字幕永远在窗口之外，进度也就永远不推进
  const old = Array.from({ length: 40 }, (_, i) => seg(i, 300));
  const fresh = [{ t: 9000, text: "新句甲".padEnd(500, "字") }, { t: 9010, text: "新句乙".padEnd(500, "字") }];
  const out = windowSegments({ segments: [...old, ...fresh], processedKeys: old.map((s) => segmentKey(s)) });
  assert.deepEqual(out.fresh_keys, fresh.map((s) => segmentKey(s)));
  assert.equal(out.batch_new_chars, 1000);
  assert.equal(out.pending_total_chars, 1000);
  assert.equal(out.dropped_pending_chars, 0);
  // 剩余预算按"离新字幕最近"顺序补了 36 条旧上下文，再往外的一条都放不下
  assert.equal(out.segments.length, 38);
  assert.equal(totalChars(out.segments), 11800);
  assert.equal(out.omitted_context_chars, 1200);
  assert.equal(out.truncation_reason, "transcript_budget");
});

test("上下文从紧邻的新句开始向两侧扩散：先近后远，超出预算的从最远处丢", () => {
  // 锁住的缺陷：把"片段上下文"取成文档开头/固定 ±3 行，讲的对象其实不在附近
  const all = Array.from({ length: 7 }, (_, i) => seg(i, 100));
  const out = windowSegments({ segments: all, processedKeys: all.filter((_, i) => i !== 3).map((s) => segmentKey(s)), limits: { newChars: 150, maxChars: 350 } });
  assert.deepEqual(out.fresh.map((s) => s.t), [30]);
  assert.deepEqual(out.segments.map((s) => s.t), [20, 30, 40]);
  assert.deepEqual(out.segments.map((s) => s.is_new), [false, true, false]);
  assert.equal(out.omitted_context_chars, 400);
  assert.equal(out.truncation_reason, "transcript_budget");
});

test("总预算边界：恰好 12000 字全送；超过 12000 字只丢最远的上下文并写明原因", () => {
  const old = (count) => Array.from({ length: count }, (_, i) => seg(i, 990));
  const fresh = { t: 9000, text: "新句".padEnd(120, "字") };
  const exact = windowSegments({ segments: [...old(12), fresh], processedKeys: old(12).map((s) => segmentKey(s)) });
  assert.equal(exact.segments.length, 13);
  assert.equal(totalChars(exact.segments), 12000);
  assert.equal(exact.omitted_context_chars, 0);
  assert.equal(exact.truncation_reason, null);
  const over = windowSegments({ segments: [...old(13), fresh], processedKeys: old(13).map((s) => segmentKey(s)) });
  assert.equal(over.segments.length, 13);
  assert.equal(totalChars(over.segments), 12000);
  assert.equal(over.omitted_context_chars, 990);
  assert.equal(over.truncation_reason, "transcript_budget");
});

test("跨段不拼接：每个输入段在窗口里仍是独立一段，顺序按时间升序", () => {
  // 锁住的缺陷：把相邻字幕直接拼成一句，跨 12 秒跳转的两句话会被当成一条可核事实
  const a = seg(1, 40);
  const b = seg(0, 40);
  const out = windowSegments({ segments: [a, b] });
  assert.deepEqual(out.segments.map((s) => s.text), [b.text, a.text]);
  assert.equal(out.segments.length, 2);
  assert.equal(new Set(out.sent_keys).size, 2);
  assert.equal(out.batch_new_chars, 80);
});

test("空字幕与不可用段：返回空窗口，不产生批次、不编造截断原因", () => {
  const empty = windowSegments({ segments: [] });
  assert.deepEqual(empty, {
    segments: [],
    fresh: [],
    sent_keys: [],
    fresh_keys: [],
    batch_new_chars: 0,
    pending_total_chars: 0,
    omitted_context_chars: 0,
    dropped_pending_chars: 0,
    truncation_reason: null,
    retry: false,
    pending_count: 0,
  });
  // 没有文本、没有时间戳的段都不算可用输入
  const blank = windowSegments({ segments: [{ t: 1, text: "" }, { t: 2 }, { text: "没有时间戳" }] });
  assert.equal(blank.sent_keys.length, 0);
  assert.equal(blank.pending_count, 0);
});

test("单条新字幕超预算：至少送一条（否则永远卡住），并如实披露 new_over_budget", () => {
  const huge = { t: 0, text: "巨".padEnd(4000, "型") };
  const tail = { t: 10, text: "小".padEnd(3000, "句") };
  const out = windowSegments({ segments: [huge, tail] });
  assert.deepEqual(out.fresh_keys, [segmentKey(huge)]);
  assert.equal(out.batch_new_chars, 4000);
  assert.equal(out.dropped_pending_chars, 3000);
  assert.equal(out.pending_total_chars, 7000);
  assert.equal(out.truncation_reason, "new_over_budget");
  assert.equal(out.pending_count, 2);
});

test("retry：只有确认过的批次才在「没有新字幕」时回放，新字幕仍在时不去补旧账", () => {
  const all = [seg(0), seg(1), seg(2)];
  const processedAll = windowSegments({ segments: all, processedKeys: all.map((s) => segmentKey(s)), retryKeys: [segmentKey(all[1])] });
  assert.equal(processedAll.retry, true);
  assert.deepEqual(processedAll.fresh_keys, [segmentKey(all[1])]);
  assert.equal(processedAll.batch_new_chars, 100);
  const stillPending = windowSegments({ segments: all, processedKeys: [segmentKey(all[0])], retryKeys: [segmentKey(all[1])] });
  assert.equal(stillPending.retry, false);
  assert.deepEqual(stillPending.fresh.map((s) => s.t), [10, 20]);
  assert.equal(stillPending.pending_total_chars, 200);
});
