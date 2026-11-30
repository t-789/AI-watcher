import test from "node:test";
import assert from "node:assert/strict";

import {
  EVENTS,
  EVENT_IDS,
  FAMILIES,
  IMPLIES,
  EXCLUSIVE,
  eventById,
  triState,
  strengthOf,
  evaluateEvents,
  gapOf,
  phrasesOf,
  resolveExclusive,
} from "../../src/core/stream-analysis/events.js";
import { makeMetrics, TEST_CFG as CFG } from "./fixtures.mjs";

const st = (over, id = null) => {
  const m = makeMetrics(over);
  if (id) return triState(eventById(id), m, CFG);
  return evaluateEvents(m, CFG);
};

// ---------- 结构 ----------

test("事件表：20 个事件、7 个族、1 条蕴含、2 对互斥", () => {
  assert.equal(EVENTS.length, 20);
  assert.equal(new Set(EVENT_IDS).size, 20, "id 不得重复");
  assert.equal(Object.keys(FAMILIES).length, 7);
  assert.equal(IMPLIES.length, 1);
  assert.equal(EXCLUSIVE.length, 2);
});

test("事件表：每个事件都有状态句，机制句可空；族成员一致", () => {
  const familyMembers = new Set(Object.values(FAMILIES).flatMap((f) => f.members));
  for (const def of EVENTS) {
    if (def.fallback) continue;
    assert.ok(familyMembers.has(def.id), def.id + " 不在任何机制族里");
    const { state } = phrasesOf(def, makeMetrics(), CFG);
    assert.ok(state.length > 0, def.id + " 缺状态句");
    assert.ok(["A", "B", "C"].includes(def.tier), def.id + " tier 非法");
  }
});

test("机制族：成员都在事件表里", () => {
  for (const [key, fam] of Object.entries(FAMILIES)) {
    for (const id of fam.members) {
      assert.ok(eventById(id), key + " 引用了不存在的事件 " + id);
    }
  }
});

test("基线：中性场景下没有任何事件成立", () => {
  const m = makeMetrics();
  const { fired, states } = evaluateEvents(m, CFG);
  assert.deepEqual(fired, []);
  for (const [id, s] of Object.entries(states)) {
    assert.equal(s, "off", id + " 不应在基线里成立");
  }
});

test("兜底事件 E20 不参与判定", () => {
  assert.equal(triState(eventById("E20"), makeMetrics(), CFG), "off");
  const { states } = evaluateEvents(makeMetrics(), CFG);
  assert.equal(states.E20, undefined);
});

// ---------- 逐事件：on / hint / off ----------

test("E1 停不下来：满判据成立，反例可挡住", () => {
  const on = { activity: { skipRate: 0.8, continuousMin: 45 }, window: { growth: 1.2 } };
  const ev = st(on);
  assert.equal(ev.states.E1, "on");
  // 反例：打开率高 → 高效筛选，不是停不下来
  assert.equal(st({ ...on, activity: { ...on.activity, openRatio: 0.4 } }).states.E1, "off");
  // hint：三条款满足两条
  assert.equal(st({ ...on, window: { growth: 0.9 } }).states.E1, "hint");
});

test("E2 放松：成立与反例（刷太久）", () => {
  const on = { activity: { completeRatio: 0.6, openRatio: 0.35, skipRate: 0.4 } };
  assert.equal(st(on).states.E2, "on");
  assert.equal(st({ activity: { ...on.activity, continuousMin: 70 } }).states.E2, "off");
  assert.equal(st({ activity: { ...on.activity, skipRate: 0.6 } }).states.E2, "hint");
});

test("E3 快速挑选：挑但看得进去算另一件事", () => {
  const on = { activity: { skipRate: 0.6, openRatio: 0.35, completeRatio: 0.3 } };
  assert.equal(st(on).states.E3, "on");
  assert.equal(st({ activity: { ...on.activity, completeRatio: 0.1 } }).states.E3, "off");
  assert.equal(st({ activity: { ...on.activity, openRatio: 0.1 } }).states.E3, "hint");
});

test("E4 划但没在看：时间太短不算", () => {
  const on = { activity: { skipRate: 0.7, openRatio: 0.1, runSpanMin: 20 } };
  assert.equal(st(on).states.E4, "on");
  assert.equal(st({ activity: { ...on.activity, runSpanMin: 5 } }).states.E4, "off");
  assert.equal(st({ activity: { ...on.activity, openRatio: 0.3 } }).states.E4, "hint");
});

test("E5 供给快过观看", () => {
  const on = { activity: { paceMedianSec: 10, openRatio: 0.1, skipRate: 0.5 } };
  assert.equal(st(on).states.E5, "on");
  assert.equal(st({ activity: { ...on.activity, skipRate: 0.3 } }).states.E5, "off");
  assert.equal(st({ activity: { ...on.activity, openRatio: 0.3 } }).states.E5, "hint");
});

test("E6 只给一类：搜索占比高时不算平台收窄", () => {
  const tight = [
    ["游戏", 0.6],
    ["知识", 0.4],
  ];
  const on = { platform: { entropy: 0.3, ranked: tight, topShare: 0.6, ctx_counts: { home: 40, search: 0, video_related: 0 } } };
  const p = st(on);
  assert.equal(p.states.E6, "on", "三条款全满足应成立，实际：" + JSON.stringify(p.states));
  assert.equal(st({ ...on, platform: { ...on.platform, ctx_counts: { home: 24, search: 16, video_related: 0 } } }).states.E6, "off");
  // hint：熵低 + 首位高，但类目数超限
  const wide = { platform: { ...on.platform, ranked: [["游戏", 0.6], ["知识", 0.1], ["生活", 0.1], ["美食", 0.1], ["影视", 0.1]] } };
  assert.equal(st(wide).states.E6, "hint");
});

test("E7 重复端上来：样本太小时反例生效", () => {
  const on = { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } };
  assert.equal(st(on).states.E7, "on");
  assert.equal(st({ platform: { ...on.platform, uniqueCount: 3 } }).states.E7, "off");
  assert.equal(st({ platform: { ...on.platform, authorRunMax: 1 } }).states.E7, "hint");
});

test("E8 单一来源：作者足够多时反例生效", () => {
  const on = { platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 5 } };
  assert.equal(st(on).states.E8, "on");
  assert.equal(st({ platform: { ...on.platform, authorCount: 25 } }).states.E8, "off");
  assert.equal(st({ platform: { ...on.platform, topAuthorShare: 0.2 } }).states.E8, "hint");
});

test("E9 换方向试探：自己搜来的新类目不算试探", () => {
  const on = { platform: { noveltyCount: 3, ranked: [["游戏", 0.4], ["知识", 0.2], ["生活", 0.2], ["美食", 0.1], ["影视", 0.1]] } };
  assert.equal(st(on).states.E9, "on");
  assert.equal(st({ ...on, platform: { ...on.platform, ctx_counts: { home: 40, search: 1, video_related: 0 } } }).states.E9, "off");
  // 新类目占比不足 → hint
  const many = { platform: { ...on.platform, ranked: Array.from({ length: 20 }, (_, i) => ["c" + i, 0.05]) } };
  assert.equal(st(many).states.E9, "hint");
});

test("E10 只给大爆款", () => {
  const on = { platform: { headShare: 0.7, freshKnown: 40, impCount: 40 } };
  assert.equal(st(on).states.E10, "on");
  assert.equal(st({ platform: { ...on.platform, impCount: 10, freshKnown: 10 } }).states.E10, "off");
  assert.equal(st({ platform: { ...on.platform, freshKnown: 10 } }).states.E10, "hint");
});

test("E11 和想看的对不上：没有目标就不判定", () => {
  assert.equal(st({ goal: { present: true, drift: 0.5 } }).states.E11, "on");
  assert.equal(st({ goal: null }).states.E11, "off");
  assert.equal(st({ goal: { present: true, drift: 0.5 }, platform: { knownRate: 0.5 } }).states.E11, "hint");
});

test("E12 基本对得上：与 E11 数值互斥", () => {
  assert.equal(st({ goal: { present: true, drift: 0.1 } }).states.E12, "on");
  assert.equal(st({ goal: null }).states.E12, "off");
  assert.equal(st({ goal: { present: true, drift: 0.1 }, platform: { knownRate: 0.5 } }).states.E12, "hint");
});

test("E13 注意力换向：注视样本不足不判定", () => {
  const on = { attention: { knownGaze: 50 }, attentionShift: 0.3 };
  assert.equal(st(on).states.E13, "on");
  assert.equal(st({ attention: { knownGaze: 10 }, attentionShift: 0.3 }).states.E13, "off");
  assert.equal(st({ attention: { knownGaze: 50, knownRate: 0.5 }, attentionShift: 0.3 }).states.E13, "hint");
});

test("E14 越刷越急：节奏没加快就不说", () => {
  assert.equal(st({ activity: { rhythmShift: -1 } }).states.E14, "on");
  assert.equal(st({ activity: { rhythmShift: 0 } }).states.E14, "off");
  assert.equal(st({ activity: { rhythmShift: 1 } }).states.E14, "off");
});

test("E15 想关不容易：没有走查数据就不说", () => {
  assert.equal(st({ walkthrough: { closeSteps: 4, entryCount: 2 } }).states.E15, "on");
  assert.equal(st({ walkthrough: { closeSteps: 2, entryCount: 2 } }).states.E15, "off");
  assert.equal(st({ walkthrough: null }).states.E15, "off");
});

test("E16 入口很少", () => {
  assert.equal(st({ walkthrough: { closeSteps: 1, entryCount: 2 } }).states.E16, "on");
  assert.equal(st({ walkthrough: { closeSteps: 1, entryCount: 5 } }).states.E16, "off");
});

test("E17 跨天反复：天数不够不判定", () => {
  assert.equal(st({ history: { daysActive: 4, recurStreak: 3 } }).states.E17, "on");
  assert.equal(st({ history: { daysActive: 2, recurStreak: 3 } }).states.E17, "off");
  assert.equal(st({ history: { daysActive: 4, recurStreak: 1 } }).states.E17, "off");
});

test("E18 一次比一次久：记录不足不判定", () => {
  assert.equal(st({ history: { prevDurations: [10, 12, 11] }, activity: { runSpanMin: 20 } }).states.E18, "on");
  assert.equal(st({ history: { prevDurations: [10, 12, 11] }, activity: { runSpanMin: 12 } }).states.E18, "off");
  assert.equal(st({ history: { prevDurations: [10, 12] }, activity: { runSpanMin: 40 } }).states.E18, "off");
});

test("E19 曝光量、已归类比例和头部类目份额分别达标才成立", () => {
  const platform = { impCount: 100, knownRate: 0.5, ranked: [["游戏", 0.3]] };
  assert.equal(st({ platform }).states.E19, "on", "三个条件恰好达标");
  for (const [field, value] of [["impCount", 99], ["knownRate", 0.49], ["ranked", [["游戏", 0.29]]], ["ranked", []]]) {
    assert.equal(st({ platform: { ...platform, [field]: value } }).states.E19, "off",
      "其他条件不变，单独降低或移除 " + field + "：" + JSON.stringify(value));
  }
});

// ---------- 互斥 / 蕴含 / 强度 / 缺口 ----------

test("互斥：停不下来与放松在真实判据下永不同时成立", () => {
  // 两张互斥表在数值上已互斥（E1 要求 skip>0.6，E2 要求 skip<0.5；E11/E12 的 drift 区间不重叠），
  // 所以这里断言的是"不变量"，而不是冲突裁决被触发。
  const m = makeMetrics({
    activity: { skipRate: 0.8, continuousMin: 45, openRatio: 0.5, completeRatio: 0.6, runSpanMin: 20 },
    window: { growth: 1.2 },
  });
  const { states } = evaluateEvents(m, CFG);
  assert.ok(!(states.E1 !== "off" && states.E2 !== "off"), "E1 与 E2 不得同时成立");
  assert.ok(!(states.E11 !== "off" && states.E12 !== "off"), "E11 与 E12 不得同时成立");
});

test("互斥裁决：resolveExclusive 能剔除弱的一方并记录原因", () => {
  // 直接构造候选集，验证防御性分支（真实场景触发不到）
  const meta = new Map([
    ["E1", { def: eventById("E1"), state: "on", strength: 0.9 }],
    ["E2", { def: eventById("E2"), state: "hint", strength: 0.5 }],
  ]);
  const conflicts = resolveExclusive(meta);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].reason, "exclusive");
  assert.equal(conflicts[0].kept, "E1");
  assert.equal(conflicts[0].dropped, "E2");
  assert.equal(meta.has("E2"), false, "被裁决的一方应从候选集移除");
});

test("互斥裁决：peer 不存在时不动手", () => {
  const meta = new Map([["E1", { def: eventById("E1"), state: "on", strength: 0.9 }]]);
  assert.deepEqual(resolveExclusive(meta), []);
  assert.equal(meta.has("E1"), true);
});

test("蕴含表：停不下来成立时，划但没在看降级", () => {
  const pair = IMPLIES.find(([up]) => up === "E1");
  assert.deepEqual(pair, ["E1", "E4"]);
});

test("强度：条件越充分强度越高，且落在 0..1", () => {
  const low = strengthOf(eventById("E1"), makeMetrics({ activity: { skipRate: 0.61, continuousMin: 30 }, window: { growth: 1.0 } }), CFG);
  const high = strengthOf(eventById("E1"), makeMetrics({ activity: { skipRate: 0.95, continuousMin: 120 }, window: { growth: 2.0 } }), CFG);
  assert.ok(low >= 0 && low <= 1);
  assert.ok(high >= 0 && high <= 1);
  assert.ok(high > low, "更充分的证据应给出更高强度：" + low + " vs " + high);
});

test("缺口：样本不足时给出可执行的还差多少", () => {
  const g = gapOf(eventById("E1"), makeMetrics({ activity: { impCount: 5 } }), CFG);
  assert.ok(g, "应给出缺口");
  assert.equal(g.code, "need_samples");
  assert.equal(g.need, 15);
  assert.equal(g.unit, "条");
});

test("缺口：条件差一项时给出项数缺口", () => {
  const g = gapOf(
    eventById("E1"),
    makeMetrics({ activity: { impCount: 40, skipRate: 0.8, continuousMin: 45, runSpanMin: 30 }, window: { growth: 0.8 } }),
    CFG,
  );
  assert.ok(g);
  assert.equal(g.code, "need_conditions");
  assert.ok(g.need >= 1);
});

test("候选排序：证据等级优先，其次 on→hint，再次 prior", () => {
  const RANK = { A: 0, B: 1, C: 2 };
  const m = makeMetrics({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 20, impCount: 120 },
    window: { growth: 1.2 },
    platform: { impCount: 120, knownRate: 0.8, ranked: [["游戏", 0.4]], topShare: 0.4 },
    walkthrough: { closeSteps: 4, entryCount: 5 },
  });
  const { fired } = evaluateEvents(m, CFG);
  assert.ok(fired.length >= 3, "该场景应有多个事件");
  for (let i = 1; i < fired.length; i += 1) {
    const prev = fired[i - 1];
    const cur = fired[i];
    const tp = RANK[prev.def.tier];
    const tc = RANK[cur.def.tier];
    // 同一档内先比 on/hint，再比 strength 与 prior；这里只断言前两层，避免把阈值细节写进断言
    const ok = tp < tc || (tp === tc && !(prev.state === "hint" && cur.state === "on"));
    assert.ok(ok, "排序不符合 tier→on：" + prev.def.id + "/" + prev.def.tier + "/" + prev.state + " vs " + cur.def.id + "/" + cur.def.tier + "/" + cur.state);
  }
});

test("候选排序：A 级直接观测排在 C 级推断之前", () => {
  const m = makeMetrics({
    activity: { impCount: 120 },
    platform: {
      impCount: 120,
      knownRate: 0.8,
      ranked: [["游戏", 0.4]],
      topShare: 0.4,
      repeatRate: 0.5,
      authorRunMax: 4,
      uniqueCount: 20,
    },
  });
  const { fired } = evaluateEvents(m, CFG);
  const ids = fired.map((f) => f.def.id);
  assert.ok(ids.includes("E7") && ids.includes("E19"), "两个事件都应成立：" + ids.join(","));
  assert.ok(ids.indexOf("E7") < ids.indexOf("E19"), "E7(A) 应排在 E19(C) 之前：" + ids.join(","));
});


test("短语：每个事件都能给出状态句，机制句可空但不得为空串", () => {
  const m = makeMetrics();
  for (const def of EVENTS) {
    const { mech, state } = phrasesOf(def, m, CFG);
    assert.ok(typeof state === "string" && state.length > 0, def.id + " 缺状态句");
    assert.ok(mech === null || (typeof mech === "string" && mech.length > 0), def.id + " 机制句既不是 null 也不是有效字符串");
  }
});
