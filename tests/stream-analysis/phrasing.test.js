import test from "node:test";
import assert from "node:assert/strict";

import {
  GRADE,
  closerFor,
  connectorFor,
  evaluatePositive,
  gradeOf,
  stateOf,
} from "../../src/core/stream-analysis/phrasing.js";
import { EVENTS, evaluateEvents } from "../../src/core/stream-analysis/events.js";
import { buildConclusion } from "../../src/core/stream-analysis/conclusion.js";
import { makeMetrics, TEST_CFG as CFG } from "./fixtures.mjs";

// 词表里出现阿拉伯数字就违反"主结论不含数字"的硬规则
const ARABIC = /[0-9]/;

/** 直接构造一个只关心占比的平台侧指标。 */
const withShare = (share, cats = 2) =>
  makeMetrics({ platform: { ranked: Array.from({ length: cats }, (_, i) => [i === 0 ? "游戏" : "知识" + i, i === 0 ? share : (1 - share) / (cats - 1)]) } });

// ---------- C0 档位 ----------

test("档位：同一事件在轻/中/重三档给出三句不同的话", () => {
  const ids = EVENTS.filter((e) => !e.fallback).map((e) => e.id);
  let differ = 0;
  for (const id of ids) {
    const a = stateOf(id, GRADE.LIGHT);
    const b = stateOf(id, GRADE.MID);
    const c = stateOf(id, GRADE.HEAVY);
    assert.ok(b, id + " 中档必须有词");
    // 至少有两档说法不同，否则这个事件等于没分档
    const distinct = new Set([a, b, c].filter(Boolean)).size;
    assert.ok(distinct >= 2, id + " 三档里至少要有两种说法");
    if (distinct >= 3) differ += 1;
  }
  assert.ok(differ >= 10, "多数事件应该有三种说法，实际 " + differ);
});

test("档位：状态句不含阿拉伯数字（主结论语言纪律）", () => {
  for (const def of EVENTS) {
    for (const g of [GRADE.LIGHT, GRADE.MID, GRADE.HEAVY]) {
      const s = stateOf(def.id, g);
      if (s) assert.ok(!ARABIC.test(s), def.id + " 档位句含数字：" + s);
    }
  }
});

test("档位：E6 按首位占比分档，50% 不能说成「几乎看不到别的」", () => {
  const light = gradeOf("E6", withShare(0.52, 2), CFG, 1);
  const heavy = gradeOf("E6", withShare(0.95, 1), CFG, 1);
  assert.equal(light, GRADE.LIGHT, "50% 附近应为轻档");
  assert.equal(heavy, GRADE.HEAVY, "95% 且只有一个类目应为重档");
  assert.notEqual(stateOf("E6", light), stateOf("E6", heavy));
  assert.ok(!stateOf("E6", light).includes("几乎看不到"), "轻档不许说「几乎看不到」");
});

test("档位：指标缺失时按判定强度兜底，不会返回 undefined", () => {
  const m = makeMetrics({});
  for (const def of EVENTS) {
    if (def.fallback) continue;
    const g = gradeOf(def.id, m, CFG, 0.6);
    assert.ok([1, 2, 3].includes(g), def.id + " 档位非法：" + g);
  }
});

// ---------- C3 收束 ----------

test("收束：同族与异族说不同的话，且事件数决定句式", () => {
  const both = new Set(["you", "it"]);
  const twoSame = closerFor({ count: 2, families: 1, sides: both, crossDay: false, goal: null });
  const twoCross = closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: null });
  const threeCross = closerFor({ count: 3, families: 2, sides: both, crossDay: false, goal: null });
  assert.notEqual(twoSame, twoCross);
  assert.notEqual(twoCross, threeCross);
  assert.match(twoSame, /连在一起/);
  assert.match(twoCross, /这头/);
  assert.match(threeCross, /压过来/);
});

test("收束：事件全在同一侧时不许说「一件事在你这头」", () => {
  const onlyIt = new Set(["it"]);
  const s2 = closerFor({ count: 2, families: 2, sides: onlyIt, crossDay: false, goal: null });
  assert.ok(!s2.includes("这头"), "全在它那侧却说分成两头：" + s2);
  assert.match(s2, /同时出现/);
  const s3 = closerFor({ count: 3, families: 2, sides: onlyIt, crossDay: false, goal: null });
  assert.ok(!s3.includes("这头"), "三件全在同一侧却说两头：" + s3);
});

test("收束：跨天与目标只加一个修饰，不会叠两句", () => {
  const s = closerFor({ count: 3, families: 2, crossDay: true, goal: "drift" });
  const marks = [/不是今天才有/, /对不上/, /一致/].filter((r) => r.test(s)).length;
  assert.equal(marks, 1, "最多只能带一个修饰：" + s);
  assert.equal((s.match(/。/g) ?? []).length, 1, "收束只能有一句");
});

test("收束：只有一件事时不出收束句", () => {
  assert.equal(closerFor({ count: 1, families: 1, crossDay: false, goal: null }), null);
});

// ---------- C2 连接词 ----------

test("连接词：首句不带连接词，同族用递进，异族用并列，用过的换词", () => {
  assert.equal(connectorFor(0, false, 0, 0), "");
  assert.match(connectorFor(1, true, 0, 0), /而且/);
  assert.match(connectorFor(1, false, 0, 0), /同时/);
  // 同一类连接词第二次出现要换词，否则一段里会连着两个"而且，"
  assert.match(connectorFor(2, true, 1, 0), /更明显的是/);
  assert.match(connectorFor(2, false, 0, 1), /另一方面/);
  assert.notEqual(connectorFor(1, true, 0, 0), connectorFor(2, true, 1, 0));
});

// ---------- 机制 D：正向 ----------

test("正向：全绿数据能给出具体好事，而不是空安慰", () => {
  const m = makeMetrics({
    activity: { impCount: 80, skipRate: 0.1, openRatio: 0.4, completeRatio: 0.8 },
    platform: {
      ranked: [["游戏", 0.2], ["知识", 0.2], ["生活", 0.2], ["美食", 0.2], ["影视", 0.2]],
      repeatRate: 0.05,
      authorCount: 30,
      authorHhi: 0.1,
      knownRate: 1,
    },
  });
  const pos = evaluatePositive(m);
  assert.ok(pos.length > 0, "应当有正向表述");
  assert.ok(pos.length <= 2, "最多两条");
  for (const p of pos) {
    assert.ok(!ARABIC.test(p.text), "正向句也不许有数字：" + p.text);
    assert.ok(!/你很好|很棒|健康|继续保持/.test(p.text), "正向不许评价或建议");
  }
});

test("正向：数据不好时一条都不给（不许硬凑）", () => {
  const m = makeMetrics({
    activity: { impCount: 80, skipRate: 0.9, openRatio: 0.05, completeRatio: 0.05 },
    platform: {
      ranked: [["游戏", 0.95], ["知识", 0.05]],
      repeatRate: 0.8,
      authorCount: 3,
      authorHhi: 0.9,
      knownRate: 1,
    },
  });
  assert.deepEqual(evaluatePositive(m), []);
});

test("词表：状态句不得含绝对化词、建议口吻与预设句式", () => {
  // 防回归：E11 的重档曾经写成"它给的完全不是你想看的"，"完全"属禁用的绝对化词。
  // 抽样工具能抓到，但单测要更快地抓到。
  const BANNED = /一定|肯定|必然|完全|绝对|建议你|你应该|最好少|不要再|你其实|不是.*而是/;
  for (const def of EVENTS) {
    for (const g of [GRADE.LIGHT, GRADE.MID, GRADE.HEAVY]) {
      const text = stateOf(def.id, g);
      if (!text) continue;
      assert.ok(!BANNED.test(text), def.id + " 第 " + g + " 档含禁用词：" + text);
    }
  }
});

test("正向：每一项都能在真实的「全绿」分支里出现（防死分支）", () => {
  // 只测 evaluatePositive 不够——它可能在"有负向"时根本不会被调用。
  // 这里必须走完整链路，确认 kind=clear 且该正向出现在结论里。
  const cases = {
    P2: { platform: { ranked: [["游戏", 0.2], ["知识", 0.2], ["生活", 0.2], ["美食", 0.2], ["影视", 0.2], ["音乐", 0.2]] } },
    P3: { platform: { repeatRate: 0.05 } },
    P4: { platform: { authorCount: 30, authorHhi: 0.1 } },
    P5: { activity: { impCount: 40, skipRate: 0.1, openRatio: 0.1, completeRatio: 0.1 } },
    P7: { walkthrough: { closeSteps: 2, entryCount: 4 } },
  };
  for (const [id, over] of Object.entries(cases)) {
    const m = makeMetrics({
      activity: { impCount: 40, skipRate: 0.5, openRatio: 0.1, completeRatio: 0.1, continuousMin: 5, runSpanMin: 5, ...(over.activity ?? {}) },
      platform: { knownRate: 1, entropy: 0.95, ranked: [["游戏", 0.3], ["知识", 0.3], ["生活", 0.4]], repeatRate: 0.05, authorRunMax: 1, uniqueCount: 40, authorCount: 5, authorHhi: 0.3, headShare: 0.1, noveltyCount: 0, ...(over.platform ?? {}) },
      walkthrough: over.walkthrough ?? null,
      goal: null,
      history: { daysActive: 0, recurStreak: 0, prevDurations: [] },
    });
    const e = evaluateEvents(m, CFG);
    const c = buildConclusion(e, m, CFG, EVENTS);
    assert.equal(c.kind, "clear", id + " 应落到全绿分支，实际 " + c.kind + "，命中 " + e.fired.map((f) => f.def.id).join(","));
    assert.ok((c.positive ?? []).includes(id), id + " 未出现在全绿正向里：" + JSON.stringify(c.positive));
  }
});

test("收束：六种基本句式与三种修饰都能生成，且互不重复", () => {
  const both = new Set(["you", "it"]);
  const one = new Set(["it"]);
  const base = [
    closerFor({ count: 2, families: 1, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 2, families: 2, sides: one, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 1, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 2, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 2, sides: one, crossDay: false, goal: null }),
  ];
  for (const b of base) assert.ok(b && b.length > 0, "六种基本收束都必须能生成");
  assert.equal(new Set(base).size, 6, "六种基本收束必须互不相同：" + JSON.stringify(base));

  const mods = [
    closerFor({ count: 2, families: 2, sides: both, crossDay: true, goal: null }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: "drift" }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: "aligned" }),
  ];
  for (const m of mods) assert.ok(m && m.length > 0, "三种修饰都必须能生成");
  assert.equal(new Set(mods).size, 3, "三种修饰必须互不相同");
  for (const m of mods) {
    assert.ok(!base.includes(m), "带修饰的收束不应和基本句式相同");
    assert.equal((m.match(/。/g) ?? []).length, 1, "收束只能一句：" + m);
  }
});
