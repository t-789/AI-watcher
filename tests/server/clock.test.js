import { test } from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../src/server/clock.js";

test("演示时钟不受 fixture 比真实日期早或晚影响，且包含最后一毫秒", () => {
  const latest = Date.parse("2026-11-15T05:07:16.965Z");
  for (const day of ["2020-01-01", "2026-11-16", "2040-01-01"]) {
    const clock = createClock({ mode: "dataset", latest, realNow: () => Date.parse(day) });
    assert.equal(clock.now(), latest + 1);
    assert.equal(clock.now(), clock.now());
  }
});

test("真实时钟会前进，未来数据不能将真实窗口推到未来", () => {
  let current = 1000;
  const clock = createClock({ latest: Date.parse("2099-01-01"), realNow: () => current });
  assert.equal(clock.now(), 1000);
  current += 5000;
  assert.equal(clock.now(), 6000);
});

test("无时间戳不能启用演示时钟，无效模式直接拒绝", () => {
  assert.throws(() => createClock({ mode: "dataset" }), /请先/);
  assert.throws(() => createClock({ mode: "dataset", latest: NaN }), /请先/);
  assert.throws(() => createClock({ mode: "auto" }), /real 或 dataset/);
});
