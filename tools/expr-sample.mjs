// 表达层抽样检查（counter/13 §7 验收 1/4/5/10 的执行器）
//
// 用法：node tools/expr-sample.mjs [样本数，默认 2000]
//
// 做四件事：
//   ① 随机造指标 → 跑真实判定与合成，统计 kind 分布与文本多样性
//   ② 禁词/数字/句数/句长/连接词重复/重复句 等语言纪律检查
//   ③ 单射检查：不同的「正文可见元组」不得产出同一段文字
//   ④ 有问题时打印样例，便于定位是哪条词表或哪条规则
//
// 只读：不建库、不起服务、不写文件。纯函数调用，可随时并入 CI。

import { EVENTS, evaluateEvents, phrasesOf } from "../src/core/stream-analysis/events.js";
import { buildConclusion, conclusionLines } from "../src/core/stream-analysis/conclusion.js";
import { checkLanguage } from "../src/core/stream-analysis/language.js";
import { gradeOf, closerFor, stateOf, POSITIVE_IDS } from "../src/core/stream-analysis/phrasing.js";
import { makeMetrics, TEST_CFG as CFG } from "../tests/stream-analysis/fixtures.mjs";

const N = Number(process.argv[2] ?? 2000);
if (!Number.isInteger(N) || N <= 0) {
  console.error("样本数必须是正整数");
  process.exit(2);
}

let seed = 20261122;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

const CATS = ["游戏", "知识", "生活", "美食", "影视", "音乐", "动画", "科技", "体育", "汽车"];

/** 随机造一组「看起来像真的」指标：在每条判据门槛的两侧都撒点。 */
function randomMetrics() {
  const imp = pick([5, 12, 20, 35, 60, 120, 200, 400, 800]);
  const cats = int(1, 6);
  const top = pick([0.25, 0.35, 0.5, 0.55, 0.62, 0.72, 0.85, 0.95, 1]);
  const rest = (1 - top) / Math.max(1, cats - 1);
  const ranked = Array.from({ length: cats }, (_, i) => [CATS[i % CATS.length], i === 0 ? top : rest]);
  const openRatio = pick([0.02, 0.1, 0.2, 0.3, 0.45, 0.6]);
  return makeMetrics({
    activity: {
      impCount: imp,
      openCount: Math.round(imp * openRatio),
      openRatio,
      completeRatio: pick([0, 0.1, 0.3, 0.5, 0.7, 0.95]),
      skipRate: pick([0.1, 0.3, 0.45, 0.55, 0.7, 0.9]),
      continuousMin: pick([0, 5, 20, 26, 35, 50, 80, 120]),
      runSpanMin: pick([2, 8, 12, 25, 45, 70, 120, 160]),
      playCount: int(0, 40),
      playMedianS: pick([0, 5, 20, 45, 90, 200]),
      paceMedianSec: pick([4, 7, 10, 13, 15, 25, 40, 90]),
      rhythmShift: pick([0.2, 0.05, -0.05, -0.2, -0.4]),
      cardDwellLongest: { bvid: "BVtest", ms: pick([800, 3000, 9000, 30000]), title: "样" },
    },
    platform: {
      impCount: imp,
      uniqueCount: Math.max(1, Math.round(imp * pick([0.1, 0.4, 0.7, 1]))),
      repeatRate: pick([0, 0.1, 0.3, 0.4, 0.6, 0.9]),
      knownRate: pick([0.2, 0.5, 0.65, 0.9, 1]),
      entropy: pick([0.1, 0.3, 0.44, 0.6, 0.9]),
      ranked,
      authorCount: pick([1, 3, 8, 20, 60]),
      authorHhi: pick([0.1, 0.25, 0.45, 0.7]),
      topAuthorShare: pick([0.1, 0.3, 0.45, 0.62, 0.85]),
      topAuthorName: pick(["某个 UP", null]),
      authorRunMax: pick([1, 2, 4, 8]),
      headShare: pick([0.1, 0.3, 0.5, 0.62, 0.7, 0.78, 0.9]),
      noveltyCount: int(0, 5),
    },
    window: { growth: pick([0, 0.5, 1.2, 3]) },
    // E13 读顶层 attentionShift，以及注视口径的 knownGaze / knownRate
    attentionShift: pick([0, 0.05, 0.15, 0.25, 0.4, 0.6]),
    attention: { knownGaze: pick([0, 10, 25, 50, 120]), knownRate: pick([0.3, 0.6, 0.8, 1]) },
    attentionMain: { knownGaze: pick([0, 10, 25, 50, 120]), knownRate: pick([0.3, 0.6, 0.8, 1]) },
    history: {
      daysActive: int(0, 6),
      recurStreak: int(0, 7),
      visitsToday: int(0, 4),
      prevDurations: pick([[], [10], [10, 15], [10, 15, 20], [8, 12, 16], [20, 30, 40]]),
    },
    // E11/E12 读的是 goal.drift：>0.3 判对不上，<=0.2 判对得上
    goal: pick([null, { present: true, drift: pick([0, 0.1, 0.2, 0.35, 0.5, 0.8]) }]),
    walkthrough: pick([null, { closeSteps: int(1, 8), entryCount: int(1, 5) }]),
  });
}


const problems = [];
const firstLines = new Map();
let sampled = 0;
const firedIds = new Set();
const gradePairs = new Set();
const closerTexts = new Set();
const positiveIds = new Set();
const stateTexts = new Set();
const note = (kind, detail, lines) => problems.push({ kind, detail, lines });
const kinds = {};
const seen = new Map();
const tupleToText = new Map();
const textToTuple = new Map();
const collisions = [];

for (let i = 0; i < N; i += 1) {
  const m = randomMetrics();
  const e = evaluateEvents(m, CFG);
  const c = buildConclusion(e, m, CFG, EVENTS, { seed: "run-" + i });
  const lines = conclusionLines(c);
  if (lines.length > 0) {
    sampled += 1;
    firstLines.set(lines[0], (firstLines.get(lines[0]) ?? 0) + 1);
  }
  kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
  for (const f of e.fired) {
    firedIds.add(f.def.id);
    const { state } = phrasesOf(f.def, m, CFG);
    if (state) stateTexts.add(state);
    gradePairs.add(f.def.id + "@" + gradeOf(f.def.id, m, CFG, f.strength));
  }
  if ((c.used ?? []).length >= 2 && c.lines.length > 0) closerTexts.add(c.lines[c.lines.length - 1]);
  for (const p of c.positive ?? []) positiveIds.add(p);

  if (lines.length === 0) note("空结论", "没出任何句子", []);
  if (lines.length > 4) note("句数超限", lines.length + " 句", lines);

  for (const line of lines) {
    if (!line.endsWith("。")) note("缺句号", line, lines);
    if (line.length > 70) note("过长", line.length + " 字", lines);
    // 空态的缺口句允许出现数字："再刷约 10 条"是可执行建议，不是结论断言
    const isGap = /记录到的还不够/.test(line);
    // 空态的缺口句允许出现数字（"再刷约 10 条"是可执行建议，不是结论断言）
    const v = checkLanguage(isGap ? line.replace(/[0-9]/g, "") : line);
    if (v) note("语言：" + v.rule + "「" + v.hit + "」", line, lines);
    if (/^(的|在|看|划|给|和)/.test(line)) note("疑似缺主语", line, lines);
  }

  const text = lines.join("");
  for (const conn of ["同时，", "另一方面，", "而且，", "更明显的是，"]) {
    const n = text.split(conn).length - 1;
    if (n > 1) note("连接词重复", conn + " ×" + n, lines);
  }
  if (new Set(lines).size !== lines.length) note("同段重复句", "", lines);

  // ---------- 单射检查 ----------
  // 「正文可见元组」= 选中事件 + 各自档位 + on/hint + 关系量 + 分支。
  // 两个可见元组不同却说出同一段话，就是表达层覆盖不足。
  const tuple =
    c.kind === "clear"
      ? "clear|" + (c.positive ?? []).join(",")
      : c.kind === "insufficient"
        ? null // 空态的可见内容是缺口本身，与事件无关，不适用
        : (c.used ?? []).map((id) => id + "@" + (c.grades?.[id] ?? "?") + "@" + (e.states?.[id] ?? "?")).join("|") +
          "|" + c.kind + "|" + JSON.stringify(c.relation ?? {});

  seen.set(text, (seen.get(text) ?? 0) + 1);
  if (tuple === null) continue;
  // 变体池上线后，同一处境可以有不同的说法（tuple→text 是一对多，正常）。
  // 真正要守的是反方向：同一段文字不能对应两个不同处境，否则读者无法从文字判断发生了什么。
  const prevTuple = textToTuple.get(text);
  if (prevTuple === undefined) textToTuple.set(text, tuple);
  else if (prevTuple !== tuple) collisions.push({ text, a: prevTuple, b: tuple });
  if (!tupleToText.has(tuple)) tupleToText.set(tuple, text);
}

console.log("抽样 " + N + " 组；kind 分布 " + JSON.stringify(kinds));
console.log("不同文本 " + seen.size + " 段；元组 " + tupleToText.size + " 个");
const judgeable = EVENTS.filter((x) => !x.fallback).map((x) => x.id);
const neverFired = judgeable.filter((id) => !firedIds.has(id));
console.log("抽样命中事件 " + firedIds.size + "/" + judgeable.length + (neverFired.length ? "；未出现：" + neverFired.join(",") : "；全部出现过"));

const byKind = {};
for (const p of problems) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
const topFirst = [...firstLines.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
console.log("首句种类 " + firstLines.size + "／样本 " + sampled + "；最高频占比 " + ((topFirst[0]?.[1] ?? 0) / Math.max(1, sampled) * 100).toFixed(1) + "%；前两句合计 " + (((topFirst[0]?.[1] ?? 0) + (topFirst[1]?.[1] ?? 0)) / Math.max(1, sampled) * 100).toFixed(1) + "%");
console.log("问题：" + JSON.stringify(byKind) + "；单射冲突：" + collisions.length);

// 分支覆盖：表达层一共有多少种"可以说出来的东西"，抽样覆盖了多少
// 按"状态句文本"统计覆盖：两级档位的事件（E16）不会被误算成缺档
const ALL_TEXTS = new Map();
for (const def of EVENTS) {
  if (def.fallback) continue;
  for (const g of [1, 2, 3]) {
    const text = stateOf(def.id, g);
    if (text && !ALL_TEXTS.has(text)) ALL_TEXTS.set(text, def.id + "@" + g);
  }
}
const seenTexts = new Set();
for (const k of Object.keys(kinds)) { /* noop */ }
for (const t of stateTexts) seenTexts.add(t);
const missTexts = [...ALL_TEXTS.entries()].filter(([text]) => !seenTexts.has(text));
console.log("状态句覆盖 " + (ALL_TEXTS.size - missTexts.length) + "/" + ALL_TEXTS.size + (missTexts.length ? "；未出现：" + missTexts.map(([_, k]) => k).join(",") : "；全覆盖"));
const missClosers = [...closerTexts].length;
console.log("收束句抽样出现 " + missClosers + " 种（六种基本句式 + 三种修饰的可达性由单测保证）");
console.log("正向表述抽样出现 " + positiveIds.size + "/" + POSITIVE_IDS.length + "（未出现的只说明抽样没撞到；每一项的可达性由 phrasing.test.js 的针对性用例保证）");
const kindsSeen = Object.keys(kinds).sort().join(",");
console.log("分支 kind：" + kindsSeen);

const shown = new Set();
for (const p of problems) {
  const n = (shown.get?.(p.kind) ?? 0) + 1;
  shown.add(p.kind);
  if (n <= 3) console.log("  [" + p.kind + "] " + p.detail + "\n      " + p.lines.join(" "));
}
for (const c of collisions.slice(0, 3)) {
  console.log("  [单射冲突] 元组 " + c.tuple + "\n      A: " + c.a + "\n      B: " + c.b);
}

process.exitCode = problems.length === 0 && collisions.length === 0 ? 0 : 1;
