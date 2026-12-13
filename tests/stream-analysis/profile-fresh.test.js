// 浏览分析的取数口径（2026-12-14）：打开一次算一次，别让"数字抖一下"变成"再调一次模型"。
//
// 用户报的现象：面板开着不动，过一小会儿后端又调一次模型，写出来的话几乎一样。
// 成因是后台任务按**整张事实单的哈希**判身份，而事实单里的数字随时钟和数据落库小幅变动。
// 现在的口径：
//   · `fresh=true`（打开面板 / 点刷新）→ 作废旧结论、重新生成；
//   · 不带 fresh → 实质内容没变就复用（签名见 profile.js `signatureOf`）；
//   · 已经有一个生成任务在跑 → 不再开第二个。
//
// 这里用桩库 + 桩表述层直接数"表述层被叫了几次"，不联网、不写库。
import test from "node:test";
import assert from "node:assert/strict";
import { createProfileService } from "../../src/server/stream-analysis/profile.js";

const DAY = 86400000;
const NOW = 1800000000000;
const RUN = "r1";
const CLASSES = ["游戏", "知识", "美食", "音乐", "生活", "影视"];

const mkItem = (b, cat, up, vc) => ({
  bvid: b, title: "t-" + b, cat_l1: cat, cat_source: "tag", cat_conf: 0.8,
  up_mid: up, up_name: up, duration_s: 300, view_count: vc, pubdate_ts: NOW - 10 * DAY, is_ad: false,
});
const mkImp = (b, at) => ({
  bvid: b, session_id: "s1", page_context: "home", at,
  visible_ms: 4000, visible_ratio: 1, gazed: true, focused: true, rank: 0, entry_index: 0,
});

/** 一批稳定能判出结论的数据：游戏多、其余少，点开的是冷门的两类。 */
function baseRows() {
  const items = [];
  const impressions = [];
  const opens = [];
  const plays = [];
  const push = (b, cat, up, vc, at) => {
    items.push(mkItem(b, cat, up, vc));
    impressions.push(mkImp(b, at));
  };
  for (let i = 0; i < 14; i += 1) push("G" + i, "游戏", "upA", 1.2e6, NOW - 2 * DAY + i * 1000);
  for (let i = 0; i < 6; i += 1) push("K" + i, "知识", "u2", 1e5, NOW - 2 * DAY + 30000 + i * 1000);
  for (let i = 0; i < 4; i += 1) push("F" + i, "美食", "u3", 1e5, NOW - 2 * DAY + 60000 + i * 1000);
  for (let i = 0; i < 5; i += 1) push("M" + i, "音乐", "u4", 3e5, NOW - 10 * DAY + i * 1000);
  for (const b of ["K0", "K1", "K2", "F0", "F1"]) {
    opens.push({ bvid: b, session_id: "s1", page_context: "home", at: NOW - 2 * DAY + 80000 });
    plays.push({ bvid: b, session_id: "s1", at: NOW - 2 * DAY + 90000, play_seconds: 120, progress_ratio: 0.6 });
  }
  return { items, impressions, opens, plays, searches: [] };
}

function makeStore(getRows) {
  return {
    getRun: () => ({ run_id: RUN, started_at: NOW - 20 * DAY }),
    getItems: () => getRows().items,
    getImpressions: () => getRows().impressions,
    getEvents: (_run, kind) => (kind === "open" ? getRows().opens : kind === "search" ? getRows().searches : []),
    getPlays: () => getRows().plays,
    metaGet: () => null,
    recordGoalHistory: () => {},
    getGoalHistory: () => [],
  };
}

/** 桩表述层：只数被叫了几次，返回一份"可用"的结果。 */
function makeExpress() {
  const state = { calls: 0, concurrent: 0, peak: 0, invalidated: 0, delay: 0 };
  return {
    state,
    available: true,
    model: "stub",
    async express() {
      state.calls += 1;
      state.concurrent += 1;
      state.peak = Math.max(state.peak, state.concurrent);
      try {
        if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
        return {
          available: true, reason: "ok", readout: ["一", "二", "三", "四"],
          evidence: [{ claim_id: "F1", text: "占位依据" }], overview: { headline: "占位" },
          dropped: [], coverageMissing: [], judgementMissing: [],
        };
      } finally {
        state.concurrent -= 1;
      }
    },
    invalidate() { state.invalidated += 1; },
  };
}

function makeService() {
  let rows = baseRows();
  const express = makeExpress();
  const service = createProfileService({
    store: makeStore(() => rows),
    cfg: { classes: CLASSES },
    configHash: "h",
    taxonomyVersion: "v",
    express,
    now: () => NOW,
    log: () => {},
    getGoal: () => ({ intent: "放松", updated_at: NOW - 5 * DAY }),
    baseline: null,
  });
  return { service, express, setRows: (next) => { rows = next; } };
}

test("打开一次只调一次模型，之后同一份数据反复请求不再调", async () => {
  const { service, express } = makeService();
  const first = await service.buildProfile(RUN, { fresh: true });
  assert.equal(express.state.calls, 1);
  assert.equal(first.expression.available, true);
  await service.buildProfile(RUN);
  await service.buildProfile(RUN);
  assert.equal(express.state.calls, 1, "数据没变时反复请求不该再调模型");
});

test("数字小抖（同一批结论、只是条数变了）不重新调模型", async () => {
  const { service, express, setRows } = makeService();
  await service.buildProfile(RUN, { fresh: true });
  const rows = baseRows();
  rows.items.push(mkItem("G99", "游戏", "upA", 1.2e6));
  rows.impressions.push(mkImp("G99", NOW - 2 * DAY + 95000));
  setRows(rows);
  await service.buildProfile(RUN);
  assert.equal(express.state.calls, 1, "只是数字变了，应当复用上一次的结论");
});

test("实质变化（冒出一类一直推荐、一次没点开的内容）才重新调模型", async () => {
  const { service, express, setRows } = makeService();
  await service.buildProfile(RUN, { fresh: true });
  const rows = baseRows();
  for (let i = 0; i < 6; i += 1) {
    rows.items.push(mkItem("S" + i, "体育", "u9", 2e5));
    rows.impressions.push(mkImp("S" + i, NOW - 2 * DAY + 120000 + i * 1000));
  }
  setRows(rows);
  await service.buildProfile(RUN);
  assert.equal(express.state.calls, 2, "结论集合变了就该重算");
});

test("fresh 会作废旧结论并重新生成", async () => {
  const { service, express } = makeService();
  await service.buildProfile(RUN, { fresh: true });
  await service.buildProfile(RUN, { fresh: true });
  assert.equal(express.state.calls, 2, "用户点刷新就该重新生成");
  assert.ok(express.state.invalidated >= 1, "重新生成前要先作废表述层的缓存");
});

test("生成还没回来时并发请求，不会同时开第二个任务", async () => {
  const { service, express } = makeService();
  express.state.delay = 60;
  express.state.peak = 0;
  const rows = baseRows();
  rows.items.push(mkItem("G98", "游戏", "upA", 1.2e6));
  rows.impressions.push(mkImp("G98", NOW - 2 * DAY + 97000));
  await Promise.all([
    service.buildProfile(RUN, { fresh: true }),
    service.buildProfile(RUN),
    service.buildProfile(RUN),
    service.buildProfile(RUN),
  ]);
  assert.ok(express.state.peak <= 1, "同时最多一个生成任务，实测 peak=" + express.state.peak);
});
