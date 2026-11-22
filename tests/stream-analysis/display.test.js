import test from "node:test";
import assert from "node:assert/strict";

import { EVENTS, evaluateEvents } from "../../src/core/stream-analysis/events.js";
import {
  buildDisplay,
  isEmptyDisplay,
  metaLine,
  renderRow,
  SLOT_SIDE,
  SLOT_VERBS,
} from "../../src/core/stream-analysis/display.js";
import { makeMetrics, TEST_CFG } from "./fixtures.mjs";

const CFG = { ...TEST_CFG, structure: { head_top_pct: 0.1 } };

function run(over) {
  const m = makeMetrics(over);
  const e = evaluateEvents(m, CFG);
  const d = buildDisplay(e, m, CFG);
  return { m, e, d, rows: [...d.you, ...d.it] };
}

const UNITS = ["条", "秒", "个", "%", "分钟"];

// ---------- D1 从属 ----------

test("D1：每个成立事件都能在数据区找到落点（或有明确诊断）", () => {
  const { e, d } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  });
  const firedIds = e.fired.map((f) => f.def.id);
  assert.ok(firedIds.length >= 2);
  const shown = new Set([...d.you, ...d.it].map((r) => r.eventId));
  for (const id of firedIds) {
    const accounted = shown.has(id) || d.covered.includes(id) || d.missing.includes(id);
    assert.ok(accounted, id + " 既没进数据区，也没被记入 more/missing");
  }
  assert.deepEqual(d.missing, [], "不应有「成立但一条证据都渲染不出」的事件");
});

test("D1b：数据区每一行都能追溯到已成立的事件", () => {
  const { e, d, rows } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  });
  const firedIds = new Set(e.fired.map((f) => f.def.id));
  for (const r of rows) {
    assert.ok(firedIds.has(r.eventId), "孤儿行：" + r.text + " ← " + r.eventId);
  }
  assert.equal(d.orphan, 0);
});

// ---------- D2 配对 ----------

test("D2：同一事件的「你」「它」两栏行号相同", () => {
  const { d, rows } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  });
  const byEvent = new Map();
  for (const r of rows) {
    if (!byEvent.has(r.eventId)) byEvent.set(r.eventId, new Set());
    byEvent.get(r.eventId).add(r.idx);
  }
  for (const [id, idxs] of byEvent) {
    assert.equal(idxs.size, 1, id + " 的行号不统一：" + [...idxs].join(","));
  }
  assert.ok(d.you.length > 0 && d.it.length > 0);
});

// ---------- D3 一行一件事 ----------

test("D3：一行之内不分句，也不混用两种单位", () => {
  const cases = [
    { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } },
    { activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 }, window: { growth: 1.2 } },
    { platform: { headShare: 0.7, freshKnown: 40, impCount: 40 } },
    { walkthrough: { closeSteps: 4, entryCount: 2 } },
  ];
  for (const over of cases) {
    const { rows } = run(over);
    for (const r of rows) {
      assert.ok(!r.text.includes("；"), "一行里出现分号：" + r.text);
      const used = UNITS.filter((u) => r.text.includes(u));
      assert.ok(used.length <= 1, "一行里混用了单位 " + used.join("/") + "：" + r.text);
    }
  }
});

// ---------- D4 容量与词表 ----------

test("D4a：每侧不超过 6 行", () => {
  const { d } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 120, openRatio: 0.1 },
    window: { growth: 1.2 },
    platform: {
      impCount: 120,
      entropy: 0.3,
      ranked: [["游戏", 0.6], ["知识", 0.4]],
      repeatRate: 0.5,
      authorRunMax: 4,
      uniqueCount: 60,
      authorHhi: 0.5,
      topAuthorShare: 0.4,
      authorCount: 5,
      headShare: 0.7,
      freshKnown: 120,
      knownRate: 0.9,
      noveltyCount: 3,
    },
  });
  assert.ok(d.you.length <= 6, "你侧超限：" + d.you.length);
  assert.ok(d.it.length <= 6, "它侧超限：" + d.it.length);
});

test("D4b：所有动词都在十槽位白名单内", () => {
  const { rows } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  });
  for (const r of rows) {
    const verbs = SLOT_VERBS[r.slot];
    assert.ok(Array.isArray(verbs), "未登记的槽位：" + r.slot);
    if (verbs.length === 0) continue; // ev.* 事件专属行
    assert.ok(
      verbs.some((v) => r.text.includes(v)),
      "动词不在白名单：" + r.text + "（槽位 " + r.slot + "，" + verbs.join("/") + "）",
    );
  }
});

// ---------- D5 / D7 语言纪律 ----------

test("D5：没有数据就不出行，绝不写「暂无」", () => {
  const { rows } = run({ activity: { impCount: 8, runSpanMin: 2 }, platform: { impCount: 8 } });
  assert.equal(rows.length, 0, "样本不足时不应有数据行");
  for (const r of rows) assert.ok(!/暂无|N\/A/.test(r.text));
});

test("D7：数据区不出现内部字段名", () => {
  const internal = ["熵", "HHI", "归一化", "D(G,P)", "曝光率", "占比率"];
  const cases = [
    { platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 } },
    { platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 5 } },
    { activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 }, window: { growth: 1.2 } },
  ];
  for (const over of cases) {
    for (const r of run(over).rows) {
      for (const w of internal) assert.ok(!r.text.includes(w), "出现内部字段名「" + w + "」：" + r.text);
    }
  }
});

// ---------- D9 空态 ----------

test("D9：空态两栏都没有行，但观察条件仍在", () => {
  const { d } = run({ activity: { impCount: 8, runSpanMin: 2 }, platform: { impCount: 8 } });
  assert.equal(isEmptyDisplay(d), true);
  assert.equal(d.you.length, 0);
  assert.equal(d.it.length, 0);
  assert.equal(d.meta.impressions, 8);
  assert.match(metaLine(d), /本次曝光 8 条/);
  assert.match(metaLine(d), /不足 1 分钟|2 分钟/);
  assert.match(metaLine(d), /校准 T0/);
});

test("metaLine：归类率缺失时用 — 占位（全篇唯一允许的占位符）", () => {
  const { d } = run({ platform: { knownRate: null } });
  assert.match(metaLine(d), /归类率 —/);
});

// ---------- D10 确定性 ----------

test("D10：同一输入两次合成，行内容与顺序一致", () => {
  const over = {
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  };
  const a = run(over).rows.map((r) => r.idx + "|" + r.text);
  const b = run(over).rows.map((r) => r.idx + "|" + r.text);
  assert.deepEqual(a, b);
});

// ---------- 去重与 more ----------

test("去重：同一件事不在两栏里重复出现", () => {
  const { rows } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 45 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], impCount: 45 },
  });
  const seen = new Set();
  for (const r of rows) {
    const key = r.side + "|" + r.text;
    assert.ok(!seen.has(key), "重复行：" + r.text);
    seen.add(key);
  }
});

test("more：因容量/去重没进数据区的事件会计数", () => {
  const { e, d } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, impCount: 120, openRatio: 0.1 },
    window: { growth: 1.2 },
    platform: {
      impCount: 120,
      entropy: 0.3,
      ranked: [["游戏", 0.6], ["知识", 0.4]],
      repeatRate: 0.5,
      authorRunMax: 4,
      uniqueCount: 60,
      headShare: 0.7,
      freshKnown: 120,
      noveltyCount: 3,
    },
  });
  const shown = new Set([...d.you, ...d.it].map((r) => r.eventId));
  const unshown = e.fired.filter((f) => !shown.has(f.def.id)).length;
  assert.ok(d.more <= unshown, "more 不应大于未展示的事件数");
  assert.ok(d.more >= 0);
});

// ---------- 渲染细节 ----------

test("renderRow：缺数据的证据返回 null（不编造）", () => {
  assert.equal(renderRow({ slot: "you.skip", value: null }, makeMetrics(), CFG), null);
  assert.equal(renderRow({ slot: "you.attention", cat: null, share: 0.3 }, makeMetrics(), CFG), null);
  assert.equal(renderRow({ slot: "it.narrow", to: null }, makeMetrics({ window: { rows: [] } }), CFG), null);
  assert.equal(renderRow({ slot: "unknown.slot", value: 1 }, makeMetrics(), CFG), null);
});

test("renderRow：收窄优先用前后半段，避免两个来源混算", () => {
  const m = makeMetrics();
  const row = renderRow({ slot: "it.narrow", from: null, to: 2 }, m, CFG);
  assert.ok(row, "应渲染出行");
  assert.ok(row.text.includes("类目"), row.text);
  // 夹具窗口内全是同一类，因此 from=to=1，应输出单值形态而非箭头
  assert.ok(!row.text.includes("→"), "同数不应出箭头：" + row.text);
});

test("十槽位表完整：每个槽位都登记了所属侧", () => {
  const slots = Object.keys(SLOT_SIDE);
  for (const s of slots) {
    assert.ok(["you", "it"].includes(SLOT_SIDE[s]), s + " 的侧别非法");
    assert.ok(Array.isArray(SLOT_VERBS[s]), s + " 缺少动词白名单");
  }
  assert.ok(slots.filter((s) => s.startsWith("you.")).length === 5, "你侧应恰好 5 槽");
  assert.ok(slots.filter((s) => s.startsWith("it.")).length === 6, "它侧应为 5 槽 + 1 个连击派生槽");
});

test("事件表引用的槽位都真实存在", () => {
  for (const def of EVENTS) {
    if (def.fallback) continue;
    let items = [];
    try {
      items = def.evidence?.(makeMetrics({ platform: { impCount: 40 }, walkthrough: { closeSteps: 4, entryCount: 2 }, goal: { present: true, drift: 0.5 }, history: { daysActive: 4, recurStreak: 3, prevDurations: [1, 2, 3] } }), CFG) ?? [];
    } catch {
      items = [];
    }
    for (const it of items) {
      assert.ok(SLOT_SIDE[it.slot], def.id + " 引用了未登记的槽位 " + it.slot);
    }
  }
});


test("it.run：同一 UP 连出多条时单独成行（一行一件事）", () => {
  const { rows } = run({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20, authorRunName: "UP1" } });
  const runRow = rows.find((r) => r.slot === "it.run");
  assert.ok(runRow, "应有连击行");
  assert.match(runRow.text, /连出 4 条/);
  const repeatRow = rows.find((r) => r.slot === "it.repeat");
  assert.ok(repeatRow, "应有重复行");
  assert.ok(!repeatRow.text.includes("连出"), "重复行不应混入连击信息：" + repeatRow.text);
});

test("作者行：有昵称就说昵称，没昵称就说「同一个 UP 主」，绝不显示数字 id", () => {
  // 有昵称
  const withName = run({ platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 5, topAuthorName: "老番茄" } });
  const rowNamed = [...withName.d.you, ...withName.d.it].find((r) => r.slot === "it.bias");
  assert.ok(rowNamed, "应有作者行");
  assert.match(rowNamed.text, /「老番茄」占 40%/);

  // 没有昵称（只有 mid）→ 中性说法
  const noName = run({ platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 5, topAuthorName: null } });
  const rowAnon = [...noName.d.you, ...noName.d.it].find((r) => r.slot === "it.bias");
  assert.ok(rowAnon, "应有作者行");
  assert.equal(rowAnon.text, "同一个 UP 主占 40%");
  assert.ok(!/「\d+」/.test(rowAnon.text), "不得把数字 id 当名字：" + rowAnon.text);
});
test("you.depth：有播放但一条没看完时，说中位观看时长而不是「看完 0%」", () => {
  const a = renderRow({ slot: "you.depth", medianSec: 60, completeRatio: 0 }, makeMetrics(), CFG);
  assert.ok(a, "应渲染");
  assert.match(a.text, /中位看 60 秒/, "实际：" + a.text);
  const b = renderRow({ slot: "you.depth", medianSec: 60, completeRatio: 0.3 }, makeMetrics(), CFG);
  assert.match(b.text, /看完 30%/);
  const c = renderRow({ slot: "you.depth", medianSec: null, completeRatio: 0 }, makeMetrics(), CFG);
  assert.match(c.text, /看完 0%/);
});