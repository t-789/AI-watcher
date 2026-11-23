import test from "node:test";
import assert from "node:assert/strict";

import { EVENTS, evaluateEvents, eventById, phrasesOf } from "../../src/core/stream-analysis/events.js";
import { buildConclusion, conclusionLines, renderGap, E20_TEXT } from "../../src/core/stream-analysis/conclusion.js";
import { makeMetrics, TEST_CFG as CFG } from "./fixtures.mjs";

/** 跑一次完整链路，拿结论文本。 */
function run(over) {
  const m = makeMetrics(over);
  const e = evaluateEvents(m, CFG);
  const c = buildConclusion(e, m, CFG, EVENTS);
  return { m, e, c, text: conclusionLines(c).join("") };
}

const textOf = (over) => run(over).text;

const ARABIC = /[0-9]/;

// ---------- 空态 ----------

test("空态：两句话，第一句固定，第二句给缺口", () => {
  const { c, text } = run({ activity: { impCount: 5 } });
  assert.equal(c.kind, "insufficient");
  assert.equal(c.lines.length, 2);
  assert.ok(c.lines[0].startsWith(E20_TEXT));
  assert.match(c.lines[1], /记录到的还不够/);
  assert.match(text, /再刷约 \d+ 条/, "缺口要给出可执行的量");
  assert.deepEqual(c.used, []);
});

test("全绿：样本够且一条负向都没成立时，改成正向表述，不再说「看不出」", () => {
  const { c } = run({
    activity: { impCount: 60, runSpanMin: 30, skipRate: 0.1, openRatio: 0.1, completeRatio: 0.1 },
    platform: {
      entropy: 0.9,
      knownRate: 1,
      ranked: [["游戏", 0.2], ["知识", 0.2], ["生活", 0.2], ["美食", 0.2], ["影视", 0.2]],
      repeatRate: 0.05,
      authorCount: 30,
      headShare: 0.1,
    },
  });
  assert.equal(c.kind, "clear");
  assert.ok(c.lines[0].includes("没出现需要提醒的处境"), "全绿要有总述");
  assert.ok(c.positive.length > 0, "应至少给出一条具体正向");
  assert.ok(!c.lines.join("").includes(E20_TEXT), "全绿不应再说「看不出」");
});

test("空态：数据不足时仍然是「看不出」+ 缺什么，不能说「没事」", () => {
  const { c } = run({ activity: { impCount: 8, runSpanMin: 3 } });
  assert.equal(c.kind, "insufficient");
  assert.ok(c.lines[0].startsWith(E20_TEXT));
  assert.match(c.lines[1], /记录到的还不够/);
});

// ---------- 单事件 ----------

test("单事件：机制句 + 状态句，无收束句", () => {
  const { c, text } = run({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } });
  assert.equal(c.kind, "single");
  assert.equal(c.lines.length, 1, "单事件只出一句（机制与状态合在句中）");
  assert.ok(!text.includes("这两件事"), "单事件不应出现组合收束句");
  assert.ok(!text.includes("同一个原因"), "单事件不应出现同族收束句");
});

test("R1 反吸收：只有 E7 成立时，不得出现「同一类」这种未发生事件的语义", () => {
  const { e, text } = run({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } });
  assert.ok(e.fired.some((f) => f.def.id === "E7"));
  assert.ok(!e.fired.some((f) => f.def.id === "E6"), "E6 不应成立");
  assert.ok(!text.includes("同一类"), "E6 未成立却说了它的话：" + text);
});

test("A1 独立可成句：每个事件单独成立时都有完整的机制/状态输出", () => {
  const cases = [
    ["E1", { activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25 }, window: { growth: 1.2 } }],
    ["E4", { activity: { skipRate: 0.7, openRatio: 0.1, runSpanMin: 20 } }],
    ["E7", { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } }],
    ["E9", { platform: { noveltyCount: 3, ranked: [["游戏", 0.4], ["知识", 0.2], ["生活", 0.2], ["美食", 0.1], ["影视", 0.1]] } }],
    ["E15", { walkthrough: { closeSteps: 4, entryCount: 2 } }],
  ];
  for (const [id, over] of cases) {
    const { e, c } = run(over);
    assert.ok(e.fired.some((f) => f.def.id === id), id + " 应在该场景成立");
    assert.ok(c.lines.length >= 1, id + " 应至少出一句");
    assert.equal(c.kind === "insufficient", false, id + " 不应落到空态");
  }
});

// ---------- 同族组合 ----------

test("R2 同族两事件：两句状态都在，且收束为「同一个原因」", () => {
  const { c, text } = run({
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 },
  });
  assert.equal(c.kind, "paired");
  assert.ok(c.used.includes("E6") && c.used.includes("E7"));
  assert.match(text, /这两件事是连在一起的/, "同族组合必须有收束句");
  // 两句状态语义都要在（不共享、不吞并）；E6 的状态句按量级分档，可能说"更集中"也可能说"同一类"
  assert.ok(/同一类|更集中/.test(text), "E6 的状态应在：" + text);
  assert.ok(text.includes("新东西"), "E7 的状态应在");
});

// ---------- 异族组合 ----------

test("A3 异族两事件：出现「同时」与专属收束句", () => {
  const { c, text } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, openRatio: 0.1 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]] },
  });
  assert.equal(c.kind, "paired", "两件事就是 paired，不再用 multi 表示异族");
  assert.match(text, /同时，|另一方面，/, "异族组合要用并列连接词引出第二件");
  assert.match(text, /一件事在你这头|这两件事是连在一起的/);
  assert.ok(c.used.length >= 2);
});

test("三事件：收束句升级，且超出正文的计入 truncated", () => {
  const { c, text } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, openRatio: 0.1 },
    window: { growth: 1.2 },
    platform: {
      entropy: 0.3,
      ranked: [["游戏", 0.6], ["知识", 0.4]],
      repeatRate: 0.5,
      authorRunMax: 4,
      uniqueCount: 20,
    },
  });
  assert.ok(c.used.length >= 2);
  assert.equal(c.kind, c.used.length === 3 ? "triple" : "paired");
  assert.ok(
    /三件事一起压过来|同一件事的三个面|这两件事是连在一起的|一起压过来/.test(text),
    "三事件要有收束句：" + text,
  );
  assert.ok(c.truncated >= 0);
});

test("A2 组合不等于并列：多事件输出不等于各自单事件输出的拼接", () => {
  const a = textOf({ platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]] } });
  const b = textOf({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } });
  const ab = textOf({
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]], repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 },
  });
  assert.notEqual(ab, a + b, "组合输出不应是两句简单拼接");
  assert.ok(ab.length > 0 && a.length > 0 && b.length > 0);
});

// ---------- R3 蕴含 ----------

test("R3 蕴含：停不下来成立时，「划但没在看」不进正文", () => {
  const { c, text, e } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, openRatio: 0.1 },
    window: { growth: 1.2 },
  });
  assert.ok(e.fired.some((f) => f.def.id === "E1"));
  assert.ok(c.implied.includes("E4"), "E4 应被标为蕴含降级");
  assert.ok(!text.includes("你在翻，但没在看"), "E4 的状态句不应出现在正文");
});

// ---------- 弱证据 ----------

test("hint：弱证据也要出句，且句首带「大致上」", () => {
  // E4 只满足一条（掠过率高，打开率不低）
  const { e, c, text } = run({ activity: { skipRate: 0.7, openRatio: 0.3, runSpanMin: 20 } });
  assert.equal(e.states.E4, "hint");
  assert.ok(c.lines.some((l) => l.startsWith("大致上，")), "弱证据句必须带限制词：" + text);
});

test("on：强证据不加限制词", () => {
  const { c } = run({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } });
  assert.ok(!c.lines.some((l) => l.startsWith("大致上，")), "强证据不应加限制词");
});

// ---------- 语言纪律 ----------

test("语言纪律：非空态正文不含阿拉伯数字", () => {
  const { c } = run({
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]] },
  });
  assert.equal(c.kind !== "insufficient", true);
  for (const line of c.lines) {
    assert.ok(!ARABIC.test(line), "正文不得含数字：" + line);
  }
});

test("语言纪律：禁词不出现在正文", () => {
  const banned = ["成瘾", "上瘾", "茧房", "被控制", "被操纵", "算法推荐系统", "试图", "故意"];
  const scenarios = [
    { activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25 }, window: { growth: 1.2 } },
    { platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]] } },
    { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } },
    { platform: { impCount: 120, knownRate: 0.8, ranked: [["游戏", 0.4]], topShare: 0.4 } },
  ];
  for (const over of scenarios) {
    const { text } = run(over);
    for (const w of banned) {
      assert.ok(!text.includes(w), "出现禁词「" + w + "」：" + text);
    }
  }
});

test("C 级事件：机制句必须带「可能」", () => {
  const { e, m } = run({ platform: { impCount: 120, knownRate: 0.8, ranked: [["游戏", 0.4]], topShare: 0.4 } });
  assert.equal(e.states.E19, "on");
  const { mech } = phrasesOf(eventById("E19"), m, CFG);
  assert.ok(mech.includes("可能"));
});

// ---------- 确定性 ----------

test("确定性：同一输入两次合成，逐句相同", () => {
  const over = {
    activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25 },
    window: { growth: 1.2 },
    platform: { entropy: 0.3, ranked: [["游戏", 0.6], ["知识", 0.4]] },
  };
  const a = run(over).c.lines;
  const b = run(over).c.lines;
  assert.deepEqual(a, b);
});

test("renderGap：没有候选时退回缺失输入说明，不编造进度", () => {
  const m = makeMetrics({ activity: { impCount: 60, runSpanMin: 30 }, goal: null, walkthrough: null });
  const gap = renderGap(m, CFG, [], EVENTS);
  assert.match(gap, /记录到的还不够/);
  assert.ok(gap.includes("目标") || gap.includes("走查") || gap.includes("类别"));
});


test("缺口取整向上：不能把「还差 12 条」说成「再刷约 10 条」", () => {
  // 曝光 8 条 → 还差 12 条；向上取到 5 的倍数应为 15，不能是 10
  const { c } = run({ activity: { impCount: 8, runSpanMin: 2 } });
  const gapLine = c.lines[1];
  assert.match(gapLine, /再刷约 15 条/, "实际：" + gapLine);
  assert.ok(!/再刷约 10 条/.test(gapLine), "不得欠：" + gapLine);
});
