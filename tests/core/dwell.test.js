import test from "node:test";
import assert from "node:assert/strict";
import { describeDwell } from "../../src/core/dwell.js";
import { buildSnapshot } from "../../src/core/index.js";
import { DWELL, PROFILE_TONE } from "../../src/core/constants.js";

const NOW = Date.parse("2026-11-09T12:00:00Z");
const MIN = 60 * 1000;
const v = (i, watched, duration, at, session = "s" + i) => ({ session_id: session, content_id: "c" + i, watched_s: watched, duration_s: duration, first_at: at, last_at: at + Math.round(watched * 1000) });

test("没有播放记录 → null；snapshot.dwell 同样为 null（合成回放不受影响）", () => {
  assert.equal(describeDwell({ visits: [], now: NOW }), null);
  assert.equal(describeDwell({ now: NOW }), null);
  assert.equal(buildSnapshot({ now: NOW, items: [], exposures: [], actions: [] }).dwell, null);
});

test("少于 minVideos 个视频：不描述，写明还差多少", () => {
  const visits = [v(1, 5, 60, NOW - 10 * MIN), v(2, 50, 60, NOW - 5 * MIN)];
  const d = describeDwell({ visits, now: NOW });
  assert.equal(d.available, false);
  assert.ok(d.reason.includes("2") && d.reason.includes(String(DWELL.minVideos)));
  assert.equal(d.recent, null);
});

test("中位数、短播放计数、完播率；时长未知的视频不参与完播率", () => {
  const visits = [
    v(1, 3, 60, NOW - 50 * MIN), v(2, 4, 120, NOW - 49 * MIN), v(3, 6, null, NOW - 48 * MIN),
    v(4, 30, 60, NOW - 47 * MIN), v(5, 600, 600, NOW - 46 * MIN),
  ];
  const d = describeDwell({ visits, now: NOW });
  assert.equal(d.available, true);
  assert.deepEqual(d.window, { videos: 5, short_count: 3, median_watched_s: 6, median_completion: 0.275 });
  assert.equal(d.recent.videos, 5);
  assert.deepEqual(d.thresholds_used, { shortSeconds: DWELL.shortSeconds, gapMinutes: 30, minVideos: DWELL.minVideos });
});

test("最近一段连续浏览：间隔超过 30 分钟就切开；窗口外的不算", () => {
  const old = [1, 2, 3].map((i) => v(i, 300, 300, NOW - 3 * 60 * MIN + i * MIN));
  const recent = [4, 5, 6].map((i) => v(i, 2, 300, NOW - 20 * MIN + i * MIN));
  const outside = v(9, 100, 100, NOW - 9 * 24 * 60 * MIN);
  const d = describeDwell({ visits: [...recent, outside, ...old], now: NOW, windowDays: 7 });
  assert.equal(d.window.videos, 6);
  assert.equal(d.recent.videos, 3);
  assert.equal(d.recent.short_count, 3);
  assert.equal(d.recent.start, recent[0].first_at);
});

test("输入顺序打乱结果不变；非法记录丢弃", () => {
  const visits = [1, 2, 3, 4, 5, 6].map((i) => v(i, i * 7, 100, NOW - (10 - i) * MIN));
  const base = JSON.stringify(describeDwell({ visits, now: NOW }));
  const shuffled = [visits[3], visits[0], visits[5], { content_id: 1 }, null, { content_id: "x", watched_s: 0, first_at: NOW - MIN }, visits[2], visits[4], visits[1]];
  assert.equal(JSON.stringify(describeDwell({ visits: shuffled, now: NOW })), base);
});

test("snapshot 带 visits 时输出 dwell 块；文案相关字段不含禁用短语", () => {
  const visits = [1, 2, 3, 4, 5].map((i) => v(i, 5, 60, NOW - (10 - i) * MIN));
  const s = buildSnapshot({ now: NOW, items: [], exposures: [], actions: [], visits });
  assert.equal(s.dwell.available, true);
  const few = buildSnapshot({ now: NOW, items: [], exposures: [], actions: [], visits: visits.slice(0, 2) });
  assert.equal(PROFILE_TONE.bannedPhrases.find((w) => few.dwell.reason.includes(w)), undefined);
});
