import test from "node:test";
import assert from "node:assert/strict";

import { buildHistory, dayKey } from "../../src/core/stream-analysis/history.js";

const DAY = 86400000;
const T0 = new Date(2026, 10, 20, 21, 0, 0).getTime(); // 2026-11-20 21:00 本地

const run = (id, dayOffset, minutes, events = [], endedOffsetMin = null) => {
  const started = T0 + dayOffset * DAY;
  const ended = started + (endedOffsetMin ?? minutes) * 60000;
  return {
    run_id: id,
    started_at: started,
    ended_at: ended,
    summary: events.length || events.main ? JSON.stringify({ v: 4, events, main: null }) : null,
  };
};

test("dayKey 用本地日期，跨天边界正确", () => {
  const late = new Date(2026, 10, 20, 23, 59, 0).getTime();
  const early = new Date(2026, 10, 21, 0, 1, 0).getTime();
  assert.equal(dayKey(late), "2026-11-20");
  assert.equal(dayKey(early), "2026-11-21");
});

test("空历史：所有量都给安全默认值", () => {
  const h = buildHistory([], T0);
  assert.equal(h.daysActive, 0);
  assert.equal(h.visitsToday, 0);
  assert.equal(h.sinceLastMin, null);
  assert.deepEqual(h.prevDurations, []);
  assert.equal(h.recurStreak, 0);
  assert.equal(h.recurEvent, null);
});

test("daysActive 按自然日去重，visitsToday 只数今天", () => {
  const runs = [run("a", -2, 20), run("b", -1, 25), run("c", -1, 30), run("d", 0, 15), run("e", 1, 10)];
  const h = buildHistory(runs, T0 + DAY);
  assert.equal(h.daysActive, 4, "四天有记录（-2/-1/0/+1）");
  assert.equal(h.visitsToday, 1, "今天（+1 那天）只有 e 一次");
});

test("sinceLastMin 取最近一次开始的间隔", () => {
  const runs = [run("a", -1, 20), run("b", 0, 30)];
  const h = buildHistory(runs, T0 + 5 * 60000);
  assert.equal(h.sinceLastMin, 5);
});

test("prevDurations：只收有结束时间的，最近在前", () => {
  const runs = [
    run("a", -3, 20),
    run("b", -2, 40),
    { run_id: "c", started_at: T0 - DAY, ended_at: null, summary: null },
  ];
  const h = buildHistory(runs, T0);
  assert.deepEqual(h.prevDurations, [40, 20]);
});

test("recurStreak：同一事件连续三天出现即计 3", () => {
  const runs = [run("a", -2, 20, ["E1"]), run("b", -1, 20, ["E1"]), run("c", 0, 20, ["E1"])];
  const h = buildHistory(runs, T0);
  assert.equal(h.recurStreak, 3);
  assert.equal(h.recurEvent, "E1");
});

test("recurStreak：中间断一天就断链", () => {
  const runs = [run("a", -3, 20, ["E1"]), run("b", -2, 20, ["E1"]), run("d", 0, 20, ["E1"])];
  const h = buildHistory(runs, T0);
  assert.equal(h.recurStreak, 2, "第 -1 天缺失，链在第 0 天断");
});

test("recurStreak：不同事件不合并计数", () => {
  const runs = [run("a", -2, 20, ["E1"]), run("b", -1, 20, ["E6"]), run("c", 0, 20, ["E1"])];
  const h = buildHistory(runs, T0);
  assert.ok(h.recurStreak <= 1, "交替出现不构成连续，实际：" + h.recurStreak);
});

test("旧记录 summary 为 null：不炸，事件为空", () => {
  const runs = [{ run_id: "old", started_at: T0 - DAY, ended_at: T0 - DAY + 600000, summary: null }];
  const h = buildHistory(runs, T0);
  assert.equal(h.records.length, 1);
  assert.deepEqual(h.records[0].events, []);
  assert.equal(h.records[0].durationMin, 10);
});

test("坏 JSON 不炸", () => {
  const runs = [{ run_id: "bad", started_at: T0 - DAY, ended_at: T0, summary: "{not json" }];
  const h = buildHistory(runs, T0);
  assert.deepEqual(h.records[0].events, []);
});

test("excludeRunId 排除当前运行，keep 限制条数", () => {
  const runs = [run("a", -2, 20), run("b", -1, 20), run("cur", 0, 20)];
  const h = buildHistory(runs, T0, { excludeRunId: "cur", keep: 2 });
  assert.deepEqual(
    h.records.map((r) => r.runId),
    ["b", "a"],
  );
});
