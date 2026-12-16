// 回归：真实 SQLite 行形状下的 gazed、跨会话播放配对、D9 平台侧归因与 C28 数值。
// 这些用例只保护本次只读分析层修复，不改既有测试或固定 fixture。
import assert from "node:assert/strict";
import test from "node:test";
import { buildLedgers } from "../../src/core/stream-analysis/newlogic/02_ledger.mjs";
import { classifyItem } from "../../src/core/stream-analysis/newlogic/01_events.mjs";
import { runModels } from "../../src/core/stream-analysis/newlogic/index.mjs";
import { buildFactSheet } from "../../src/core/stream-analysis/expression/facts.js";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

function item(bvid, cat, up = "up-a") {
  return {
    bvid,
    title: "视频 " + bvid,
    cat_l1: cat,
    cat_source: "local",
    cat_conf: 1,
    up_mid: up,
    up_name: up,
    duration_s: 300,
    view_count: 10_000,
    pubdate_ts: NOW - 3 * DAY,
    is_ad: false,
  };
}

function impression(bvid, sessionId, at, gazed = 0) {
  return {
    bvid,
    session_id: sessionId,
    page_context: "home",
    at,
    visible_ms: 4000,
    visible_ratio: 1,
    gazed,
    focused: 1,
    rank: 1,
    entry_index: 0,
  };
}

test("真实 0/1 的 gazed 仍识别为注视，不会全部落成 weak_reject", () => {
  const bvid = "BVgazed00001";
  const it = item(bvid, "游戏");
  const rows = [impression(bvid, "s1", NOW - 10_000, 1)];
  const ledgers = buildLedgers({ items: [it], impressions: rows, opens: [], plays: [], now: NOW });
  const ledger = ledgers.items.get(bvid);
  assert.equal(ledger.responses.delay, 1);
  assert.equal(ledger.responses.weak_reject, 0);
  assert.equal(ledger.exposures[0].gazed, true);
  assert.equal(ledgers.sessions[0].delay, 1);

  const one = classifyItem({ impressions: rows, opens: [], plays: [], sessionId: "s1", now: NOW });
  assert.equal(one.type, "delay");
});

test("跨会话播放不能配到当前会话的打开上", () => {
  const bvid = "BVcross00001";
  const it = item(bvid, "游戏");
  const impressions = [impression(bvid, "s1", NOW - 10_000, 0)];
  const opens = [{ bvid, session_id: "s1", at: NOW - 9000 }];
  const plays = [{ bvid, session_id: "s2", at: NOW - 8000, play_seconds: 2, progress_ratio: 0.01 }];
  const ledgers = buildLedgers({ items: [it], impressions, opens, plays, now: NOW });
  const ledger = ledgers.items.get(bvid);
  assert.equal(ledger.responses.accept, 1, "本会话的打开应判为接受");
  assert.equal(ledger.responses.strong_reject, 0, "另一个会话的短播不应把本会话打开判成强拒绝");
  assert.equal(ledgers.sessions[0].strong_reject, 0, "会话统计同样按会话配对");
  assert.equal(ledger.plays[0].session_id, "s2", "账本保留播放的会话标识");
});

test("D9 归因能拿到平台 C15，C28 的 value 和精确统计不丢失", () => {
  const items = [];
  const impressions = [];
  const plays = [];
  const prevCats = ["游戏", "知识", "美食"];

  for (let i = 0; i < 20; i += 1) {
    const bvid = "BVcur" + String(i).padStart(7, "0");
    items.push(item(bvid, "游戏", "up-cur-" + i));
    impressions.push(impression(bvid, "s1", NOW - DAY - i * 60_000, 1));
    if (i < 6) {
      plays.push({ bvid, session_id: "s1", at: NOW - DAY + (i + 1) * 1000, play_seconds: 120, progress_ratio: 0.5 });
    }
  }
  for (let i = 0; i < 20; i += 1) {
    const bvid = "BVprev" + String(i).padStart(6, "0");
    items.push(item(bvid, prevCats[i % prevCats.length], "up-prev-" + i));
    impressions.push(impression(bvid, "s1", NOW - 8 * DAY - i * 60_000, 1));
    if (i < 7) {
      plays.push({ bvid, session_id: "s1", at: NOW - 8 * DAY + (i + 1) * 1000, play_seconds: 120, progress_ratio: 0.5 });
    }
  }

  const goal = { goal_text: "只想看游戏", intent_mode: "relax", updated_at: NOW - 3 * DAY, version: 1 };
  const result = runModels({
    items,
    impressions,
    opens: [],
    plays,
    searches: [],
    goal,
    goalHistory: [{ version: 1, effective_from: goal.updated_at }],
    now: NOW,
    cfg: { classes: Array.from({ length: 13 }, (_, i) => "c" + i) },
  });

  const platform = result.platform.find((c) => c.id === "C15");
  assert.equal(platform?.state, "on", "测试数据应判出平台供给收窄");
  assert.equal(result.intentForm?.state, "on", "测试数据应判出 D9");
  assert.ok(result.attribution?.platform?.some((p) => p.id === "C15"), "归因平台侧应包含 C15");
  for (const entry of result.attribution?.platform ?? []) {
    const source = result.platform.find((c) => c.id === entry.id) ?? result.claims.find((c) => c.id === entry.id);
    assert.equal(source?.state, "on", "归因平台侧只能取已判为 on 的结论");
  }

  const c28 = result.claims.find((c) => c.id === "C28");
  assert.equal(c28?.state, "on", "测试数据应判出 C28");
  assert.equal(c28.value?.richness_now, 1);
  assert.equal(c28.value?.richness_prev, 3);
  const fact = buildFactSheet(result)?.claims?.find((c) => c.id === "C28");
  assert.ok(fact?.stats?.some((s) => s.id === "C28.cats"), "C28 事实应保留精确类目数");
});
