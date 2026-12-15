// 观察窗口：最近 30 天、跨 run（2026-12-14）。
//
// 为什么要有这条测试：原来的读取是 `WHERE run_id = ?`，而 run 是**每次启动服务**开一个新的。
// 真实库里 13 个 run、最大的一个只有 112 条曝光、0 点开——按 run 算，面板永远只能说"记录还太少"。
//
// 这里不走 HTTP：直接起两次服务（两个 run）把行写进同一个库，再用 `createProfileService` 读一次。
// 验证三件事：
//   ① 两个 run 的曝光会被合起来算；
//   ② 超出 30 天的旧记录不算（判定层要三个窗：now 7 + prev 7 + ref 7 = 21 天，取 30 天留余量）；
//   ③ "清空"之后真的什么都看不到（否则清完还能看到别的 run 的数据）。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStreamAnalysis } from "../../src/server/stream-analysis/index.js";
import { createProfileService } from "../../src/server/stream-analysis/profile.js";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = 1_800_000_000_000;

const mkItems = (n, at) => Array.from({ length: n }, (_, i) => ({
  bvid: "BVw" + String(at % 1000) + String(i).padStart(4, "0"),
  url: "https://www.bilibili.com/video/BVw" + i,
  title: "内容 " + i,
  up_mid: String(i % 3),
  up_name: "UP" + (i % 3),
  duration_s: 300,
  view_count: 1000 + i,
  danmaku_count: 5,
  is_ad: false,
  cat_l1: i % 2 ? "游戏" : "知识",
  cat_source: "tag",
  cat_conf: 0.8,
  pubdate_ts: at - 30 * DAY,
}));

const mkImpressions = (list, base, sessionId) => list.map((it, i) => ({
  bvid: it.bvid,
  session_id: sessionId,
  page_context: "home",
  at: base + i * 15000,
  visible_ms: 5000,
  visible_ratio: 1,
  gazed: true,
  focused: true,
  rank: i + 1,
  entry_index: 0,
}));

/** 用真 store 写一批观测（绕过 HTTP 与分类：直接给已分类好的行）。
 *  注意 `addEvents` 要求行自带 `event_id` 与 `run_id`（生产链路由 normalize 生成），
 *  这里按 run + 会话 + 序号造稳定 id。 */
function writeBatch(mine, list, base, sessionId) {
  mine.store.upsertItems(list, base);
  const runId = mine.runId;
  mine.store.addEvents(mkImpressions(list, base, sessionId).map((row, i) => ({
    ...row,
    run_id: runId,
    event_id: runId + ":" + sessionId + ":imp:" + i,
    kind: "impression",
  })));
}

/** 用生产代码读一次 profile，只看窗口里的曝光数。 */
async function exposuresOf(mine, at) {
  const service = createProfileService({
    store: mine.store,
    cfg: mine.cfg,
    configHash: "test",
    taxonomyVersion: "test",
    express: null,
    now: () => at,
    log: () => {},
    getGoal: () => null,
    baseline: null,
  });
  const profile = await service.buildProfile(mine.runId);
  return profile?.facts?.window?.exposures ?? 0;
}

test("两个 run 的记录会合起来算，超过 30 天的旧记录不算，清空后归零", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aw-window-"));
  let first = null;
  let second = null;
  try {
    // run A：写 10 条首页曝光，但按首页 top6 口径只有 rank 1..6 进入供给
    first = createStreamAnalysis({ dataDir: dir, now: () => T0 + 30 * MIN });
    const listA = mkItems(10, T0);
    writeBatch(first, listA, T0, "s-a");
    assert.equal(await exposuresOf(first, T0 + 30 * MIN), 6, "第一个 run 按首页 top6 口径应当看到 6 条");
    first.close();
    first = null;

    // run B：服务重启 → 新 run，再写 6 条（全部是 top6）
    second = createStreamAnalysis({ dataDir: dir, now: () => T0 + 2 * HOUR });
    const listB = mkItems(6, T0 + HOUR);
    writeBatch(second, listB, T0 + HOUR, "s-b");

    // 跨 run：A 的 6 + B 的 6 = 12（按 run 算只会看到 6）
    assert.equal(await exposuresOf(second, T0 + 2 * HOUR), 12, "应当把两个 run 的首页 top6 曝光合起来");

    // 40 天前：不进窗口（窗口取 30 天）
    const listOld = mkItems(4, T0 - 40 * DAY);
    writeBatch(second, listOld, T0 - 40 * DAY, "s-old");
    assert.equal(await exposuresOf(second, T0 + 2 * HOUR), 12, "40 天前的记录不该进窗口");

    // 清空：面板必须什么都看不到
    second.store.resetAllObservations();
    assert.equal(await exposuresOf(second, T0 + 2 * HOUR), 0, "清空之后不应当还能看到任何 run 的记录");
  } finally {
    try { first?.close(); } catch { /* 已关 */ }
    try { second?.close(); } catch { /* 已关 */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
