// 事件矩阵（手动工具）：20 个事件 × 若干场景，打印 on/hint/off，并检查可达性与反例有效性。
//
// 用途：
//   1. 调阈值时看"哪些事件永远不触发"（防止把设计做死）
//   2. 验收 §10 第 6、7 项
//
// 运行：node tests/stream-analysis/events-matrix.mjs

import {
  EVENTS,
  EVENT_IDS,
  evaluateEvents,
  triState,
  eventById,
  phrasesOf,
} from "../../src/core/stream-analysis/events.js";
import { makeMetrics, TEST_CFG as CFG } from "./fixtures.mjs";

const TIGHT = [
  ["游戏", 0.6],
  ["知识", 0.4],
];

/** 每个场景：名称 + 覆盖 + 覆盖后应成立的事件。 */
const SCENARIOS = [
  { name: "基线（什么都不到）", over: {}, expect: [] },
  {
    name: "长时间低参与",
    over: {
      activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25 },
      window: { growth: 1.2 },
    },
    expect: ["E1"],
  },
  {
    name: "放松（看得进去）",
    over: { activity: { completeRatio: 0.6, openRatio: 0.35, skipRate: 0.4 } },
    expect: ["E2"],
  },
  {
    name: "快速挑选（挑中了）",
    over: { activity: { skipRate: 0.6, openRatio: 0.35, completeRatio: 0.3 } },
    expect: ["E3"],
  },
  {
    name: "划但没在看",
    over: { activity: { skipRate: 0.7, openRatio: 0.1, runSpanMin: 20 } },
    expect: ["E4"],
  },
  {
    name: "供给快过观看",
    over: { activity: { paceMedianSec: 10, openRatio: 0.1, skipRate: 0.5 } },
    expect: ["E5"],
  },
  {
    name: "供给收窄",
    over: { platform: { entropy: 0.3, ranked: TIGHT } },
    expect: ["E6"],
  },
  {
    name: "重复端上来",
    over: { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } },
    expect: ["E7"],
  },
  {
    name: "单一来源",
    over: { platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 5 } },
    expect: ["E8"],
  },
  {
    name: "换方向试探",
    over: {
      platform: {
        noveltyCount: 3,
        ranked: [
          ["游戏", 0.4],
          ["知识", 0.2],
          ["生活", 0.2],
          ["美食", 0.1],
          ["影视", 0.1],
        ],
      },
    },
    expect: ["E9"],
  },
  {
    name: "只给大爆款",
    over: { platform: { headShare: 0.7, freshKnown: 40, impCount: 40 } },
    expect: ["E10"],
  },
  {
    name: "目标不符",
    over: { goal: { present: true, drift: 0.5 } },
    expect: ["E11"],
  },
  {
    name: "目标相符",
    over: { goal: { present: true, drift: 0.1 } },
    expect: ["E12"],
  },
  {
    name: "注意力换向",
    over: { attention: { knownGaze: 50 }, attentionShift: 0.3 },
    expect: ["E13"],
  },
  {
    name: "越刷越急",
    over: { activity: { rhythmShift: -1 } },
    expect: ["E14"],
  },
  {
    name: "结构难退",
    over: { walkthrough: { closeSteps: 4, entryCount: 2 } },
    expect: ["E15", "E16"],
  },
  {
    name: "跨天反复",
    over: { history: { daysActive: 4, recurStreak: 3 } },
    expect: ["E17"],
  },
  {
    name: "一次比一次久",
    over: { history: { prevDurations: [10, 12, 11] }, activity: { runSpanMin: 20 } },
    expect: ["E18"],
  },
  {
    name: "可能被归类",
    over: {
      platform: { impCount: 120, knownRate: 0.8, ranked: [["游戏", 0.4]], topShare: 0.4 },
    },
    expect: ["E19"],
  },
];

/** 反例：每个事件给一个"应该被挡住"的场景。 */
const COUNTERS = [
  { id: "E1", over: { activity: { skipRate: 0.8, continuousMin: 45, openRatio: 0.4 }, window: { growth: 1.2 } } },
  { id: "E2", over: { activity: { completeRatio: 0.6, openRatio: 0.35, skipRate: 0.4, continuousMin: 70 } } },
  { id: "E3", over: { activity: { skipRate: 0.6, openRatio: 0.35, completeRatio: 0.1 } } },
  { id: "E4", over: { activity: { skipRate: 0.7, openRatio: 0.1, runSpanMin: 5 } } },
  { id: "E5", over: { activity: { paceMedianSec: 10, openRatio: 0.1, skipRate: 0.3 } } },
  { id: "E6", over: { platform: { entropy: 0.3, ranked: TIGHT, ctx_counts: { home: 20, search: 20, video_related: 0 } } } },
  { id: "E7", over: { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 3 } } },
  { id: "E8", over: { platform: { authorHhi: 0.5, topAuthorShare: 0.4, authorCount: 25 } } },
  { id: "E9", over: { platform: { noveltyCount: 3, ctx_counts: { home: 40, search: 1, video_related: 0 } } } },
  { id: "E10", over: { platform: { headShare: 0.7, freshKnown: 40 }, activity: { openRatio: 0.45 } } },
  { id: "E11", over: { goal: null } },
  { id: "E12", over: { goal: null } },
  { id: "E13", over: { attention: { knownGaze: 10 }, attentionShift: 0.3 } },
  { id: "E14", over: { activity: { rhythmShift: 0 } } },
  { id: "E15", over: { walkthrough: { closeSteps: 2, entryCount: 2 } } },
  { id: "E16", over: { walkthrough: { closeSteps: 1, entryCount: 5 } } },
  { id: "E17", over: { history: { daysActive: 2, recurStreak: 3 } } },
  { id: "E18", over: { history: { prevDurations: [10, 12] }, activity: { runSpanMin: 40 } } },
  { id: "E19", over: { platform: { impCount: 40 } } },
];

const MARK = { on: "●", hint: "○", off: "·" };

console.log("\n=== 事件 × 场景矩阵（● on / ○ hint / · off）===\n");
const header = "场景".padEnd(18) + EVENT_IDS.filter((id) => id !== "E20").map((id) => id.replace("E", "").padStart(3)).join("");
console.log(header);
console.log("-".repeat(header.length));

const reached = new Map(EVENT_IDS.filter((id) => id !== "E20").map((id) => [id, "off"]));
const rank = { off: 0, hint: 1, on: 2 };
const mismatches = [];

for (const sc of SCENARIOS) {
  const m = makeMetrics(sc.over);
  const { states } = evaluateEvents(m, CFG);
  const cells = EVENT_IDS.filter((id) => id !== "E20").map((id) => MARK[states[id] ?? "off"].padStart(3));
  console.log(sc.name.padEnd(18) + cells.join(""));
  for (const [id, s] of Object.entries(states)) {
    if (rank[s] > rank[reached.get(id)]) reached.set(id, s);
  }
  for (const want of sc.expect) {
    if (states[want] === "off") mismatches.push(sc.name + " 期望 " + want + " 成立，实际 off");
  }
}

console.log("\n=== 反例有效性（应全部被挡成 off）===\n");
const badCounters = [];
for (const c of COUNTERS) {
  const m = makeMetrics(c.over);
  const s = triState(eventById(c.id), m, CFG);
  if (s !== "off") badCounters.push(c.id + " 反例未生效（=" + s + "）");
}

const never = [...reached.entries()].filter(([, s]) => s === "off").map(([id]) => id);
const onlyHint = [...reached.entries()].filter(([, s]) => s === "hint").map(([id]) => id);

console.log("可达性：");
console.log("  从未成立（需检查阈值是否过死）：" + (never.length ? never.join(", ") : "无"));
console.log("  只到 hint（未能 on）：" + (onlyHint.length ? onlyHint.join(", ") : "无"));
console.log("反例：" + (badCounters.length ? "未生效 → " + badCounters.join("; ") : "19 个事件的反例全部生效"));
console.log("场景期望不符：" + (mismatches.length ? mismatches.join("; ") : "无"));

// 顺带打印一条完整措辞，便于人读
const sample = makeMetrics(SCENARIOS[1].over);
const one = evaluateEvents(sample, CFG);
const first = one.fired[0];
if (first) {
  const { mech, state } = phrasesOf(first.def, sample, CFG);
  console.log("\n示例（" + first.def.name + "）：");
  if (mech) console.log("  机制句：" + mech);
  console.log("  状态句：" + state);
}

const fail = never.length > 0 || badCounters.length > 0 || mismatches.length > 0;
process.exitCode = fail ? 1 : 0;
