import test from "node:test";
import assert from "node:assert/strict";
import { coverageRatio, gaps, mergeIntervals, watchedSeconds } from "../../src/core/coverage.js";

test("mergeIntervals：重叠、相邻（≤1.5s）合并，乱序输入排序", () => {
  assert.deepEqual(mergeIntervals([[10, 20], [0, 5], [4, 8], [20.5, 30]]), [[0, 8], [10, 30]]);
  assert.deepEqual(mergeIntervals([[0, 5], [6.4, 9]]), [[0, 9]], "间隔 1.4s ≤ 1.5s → 合并");
});

test("mergeIntervals：间隔恰好超过阈值不合并", () => {
  assert.deepEqual(mergeIntervals([[0, 5], [6.6, 9]]), [[0, 5], [6.6, 9]]);
  assert.deepEqual(mergeIntervals([[0, 5], [6.5, 9]]), [[0, 9]], "恰好 1.5s 视为相邻");
});

test("mergeIntervals：非法条目直接丢弃，不猜", () => {
  assert.deepEqual(mergeIntervals([[5, 5], [8, 3], [-1, 4], ["a", 2], null, [1], [2, NaN], [0, 3]]), [[0, 3]]);
  assert.deepEqual(mergeIntervals(null), []);
  assert.deepEqual(mergeIntervals(undefined), []);
});

test("mergeIntervals：输入顺序不影响结果，且不修改入参（确定性）", () => {
  const a = [[30, 40], [0, 10], [9, 12], [50, 60]];
  const snapshot = JSON.stringify(a);
  const forward = mergeIntervals(a);
  const backward = mergeIntervals([...a].reverse());
  assert.deepEqual(forward, backward);
  assert.equal(JSON.stringify(a), snapshot);
});

test("mergeIntervals：区间数有上限", () => {
  const many = Array.from({ length: 500 }, (_, i) => [i * 10, i * 10 + 1]);
  assert.equal(mergeIntervals(many).length, 200);
});

test("watchedSeconds / coverageRatio：按并集算，超出时长的部分截掉", () => {
  assert.equal(watchedSeconds([[0, 10], [5, 15]]), 15);
  assert.equal(coverageRatio([[0, 10], [5, 15]], 60), 0.25);
  assert.equal(coverageRatio([[0, 100]], 60), 1, "区间越过片尾不会超过 1");
  assert.equal(coverageRatio([[70, 80]], 60), 0, "整段在片尾之外 → 0");
});

test("coverageRatio / gaps：时长未知返回 null，不猜", () => {
  assert.equal(coverageRatio([[0, 10]], null), null);
  assert.equal(coverageRatio([[0, 10]], 0), null);
  assert.equal(gaps([[0, 10]], undefined), null);
});

test("gaps：返回没看过的区间，短于 minGap 的零碎忽略", () => {
  assert.deepEqual(gaps([[0, 10], [30, 40]], 60), [[10, 30], [40, 60]]);
  assert.deepEqual(gaps([[2, 58]], 60), [], "片头片尾各 2s 不算跳过");
  assert.deepEqual(gaps([], 60), [[0, 60]], "什么都没看过 → 整段都是空白");
  assert.deepEqual(gaps([[0, 60]], 60), []);
});
