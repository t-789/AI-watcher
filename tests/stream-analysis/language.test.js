import test from "node:test";
import assert from "node:assert/strict";

import { checkLanguage, passesLanguage, soften } from "../../src/core/stream-analysis/language.js";
import { EVENTS, evaluateEvents } from "../../src/core/stream-analysis/events.js";
import { buildConclusion, conclusionLines } from "../../src/core/stream-analysis/conclusion.js";
import { gradeOf, stateOf, closerFor } from "../../src/core/stream-analysis/phrasing.js";
import { makeMetrics, TEST_CFG as CFG } from "./fixtures.mjs";

// ---------- 检查器：该挡的挡 ----------

test("检查器：数字、黑话、评价用户、建议、预设句式、绝对断言都能识别", () => {
  const cases = [
    ["我们给了 12 条", "数字"],
    ["这就是信息茧房", "黑话"],
    ["你沉迷了", "评价用户"],
    ["你应该少刷点", "建议口吻"],
    ["不是你想看而是平台想给", "预设句式"],
    ["你一定停不下来", "绝对断言"],
    ["它完全不给别的", "绝对断言"],
  ];
  for (const [text, rule] of cases) {
    const v = checkLanguage(text);
    assert.ok(v, "应当被识别：" + text);
    assert.equal(v.rule, rule, text + " 应归到「" + rule + "」，实际「" + v.rule + "」");
  }
});

test("检查器：让步说法必须放行（不能连「不一定」一起毙掉）", () => {
  for (const text of ["不一定能停下来", "不完全是这样", "未必会继续", "不总是同一类"]) {
    assert.equal(checkLanguage(text), null, "让步说法被误挡：" + text);
  }
});

// ---------- 软化：改措辞，不丢句 ----------

test("软化：绝对说法被改写成留余地的说法，且改写后合格", () => {
  const pairs = [
    ["它给的完全不是你想看的", "它给的几乎不是你想看的"],
    ["你一定会继续刷", "你多半会继续刷"],
    ["它肯定会这样", "它很可能会这样"],
    ["你必然停不下来", "你多半停不下来"],
    ["这绝对是问题", "这基本是问题"],
  ];
  for (const [raw, want] of pairs) {
    assert.equal(soften(raw), want);
    assert.equal(checkLanguage(soften(raw)), null, "软化后仍不合格：" + soften(raw));
  }
});

test("软化：让步说法不被改动，且幂等", () => {
  for (const text of ["不一定能停下来", "不完全是这样"]) {
    assert.equal(soften(text), text, "让步说法被改动：" + text);
  }
  const once = soften("你完全停不下来");
  assert.equal(soften(once), once, "软化必须幂等");
});

test("软化：词表里没有任何一条需要软化（源头就写委婉，而不是事后补救）", () => {
  const needSoften = [];
  for (const def of EVENTS) {
    if (def.fallback) continue;
    for (const g of [1, 2, 3]) {
      const text = stateOf(def.id, g);
      if (text && soften(text) !== text) needSoften.push(def.id + "@" + g + " " + text);
    }
  }
  assert.deepEqual(needSoften, [], "这些词表条目本身就带绝对说法，应在源头改写：" + needSoften.join("；"));
});

// ---------- 结论层：不会因为语言规则丢句 ----------

test("结论：语言规则只软化措辞，绝不减少句子（不丢情况）", () => {
  const cases = [
    { platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } },
    { activity: { skipRate: 0.8, continuousMin: 45, runSpanMin: 25, openRatio: 0.1 }, window: { growth: 1.2 }, platform: { entropy: 0.3, ranked: [["游戏", 0.9], ["知识", 0.1]] } },
    { activity: { impCount: 200, skipRate: 0.7, openRatio: 0.1, continuousMin: 60 }, platform: { repeatRate: 0.6, uniqueCount: 5, authorRunMax: 6 } },
    { walkthrough: { closeSteps: 6, entryCount: 1 }, platform: { ranked: [["游戏", 0.9], ["知识", 0.1]], entropy: 0.3 } },
  ];
  for (const over of cases) {
    const m = makeMetrics(over);
    const e = evaluateEvents(m, CFG);
    const c = buildConclusion(e, m, CFG, EVENTS);
    const lines = conclusionLines(c);
    // 一句都不许少：每个进正文的事件至少落一行
    assert.ok(lines.length >= Math.min(c.used?.length ?? 1, 3), "句子数少于事件数，说明有句子被丢掉：" + JSON.stringify(lines));
    for (const line of lines) {
      // 缺口句允许数字；其余必须合格
      if (/记录到的还不够/.test(line)) continue;
      assert.equal(checkLanguage(line), null, "结论里有不合格的句子（说明绕过软化或规则失效）：" + line);
    }
  }
});

test("结论：同一输入两次合成完全一致（软化不引入随机性）", () => {
  const m = makeMetrics({ platform: { repeatRate: 0.5, authorRunMax: 4, uniqueCount: 20 } });
  const a = buildConclusion(evaluateEvents(m, CFG), m, CFG, EVENTS);
  const b = buildConclusion(evaluateEvents(m, CFG), m, CFG, EVENTS);
  assert.deepEqual(a.lines, b.lines);
});

// ---------- 收束句也必须合格 ----------

test("收束句：六种基本句式与三种修饰都通过语言检查", () => {
  const both = new Set(["you", "it"]);
  const one = new Set(["it"]);
  const all = [
    closerFor({ count: 2, families: 1, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 2, families: 2, sides: one, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 1, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 2, sides: both, crossDay: false, goal: null }),
    closerFor({ count: 3, families: 2, sides: one, crossDay: false, goal: null }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: true, goal: null }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: "drift" }),
    closerFor({ count: 2, families: 2, sides: both, crossDay: false, goal: "aligned" }),
  ];
  for (const c of all) {
    assert.ok(passesLanguage(c), "收束句不合格：" + c);
  }
});
