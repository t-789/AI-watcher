import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SOURCE_CLASS, SOURCE_CLASS_ORDER, SOURCE_WHY, MISMATCH_CODES, CLAUSE_CODES, MISSING_LABEL, SHORT_STANCE } from "../../src/core/verify-text.js";

// 浮层是经典脚本，不能 import src/core（MV3 content script 没有模块），所以四类文案是抄过去的。
// 这里把两份锁在一起：措辞、降级码、分组顺序一漂移，npm test 直接失败。
const PANEL = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");

test("浮层抄走的四类文案与服务端真源逐字一致", () => {
  for (const label of Object.values(SOURCE_CLASS)) {
    assert.ok(PANEL.includes('"' + label + '"'), "浮层缺少分类文案：" + label);
  }
});

test("浮层的判据短句与服务端真源逐字一致", () => {
  for (const text of Object.values(SOURCE_WHY)) {
    assert.ok(PANEL.includes('"' + text + '"'), "浮层缺少判据短句：" + text);
  }
});

test("浮层的缺口标签与立场简称与服务端真源逐字一致", () => {
  for (const label of [...Object.values(MISSING_LABEL), ...Object.values(SHORT_STANCE)]) {
    assert.ok(PANEL.includes('"' + label + '"'), "浮层缺少措辞：" + label);
  }
  const scopeCodes = PANEL.match(/const SCOPE_CODES = \[([^\]]*)\]/);
  assert.ok(scopeCodes, "浮层缺少 SCOPE_CODES");
  assert.deepEqual([...scopeCodes[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), ["scope_unknown", "partial_coverage", "evidence_conflict"]);
});

test("两侧用同一套判据结构（转写差异、段落号、缺哪一类）", () => {
  const CORE = readFileSync(new URL("../../src/core/verify-text.js", import.meta.url), "utf8");
  const literals = ["字幕写「", "」，", "来源写「", "，疑似转写差异", "第 ", " 段", "（缺：", "suspected_transcription"];
  for (const literal of literals) assert.ok(PANEL.includes(literal), "浮层缺少结构：" + literal);
  for (const literal of literals) assert.ok(CORE.includes(literal), "服务端真源缺少结构：" + literal);
});

test("浮层的降级码与分组顺序与服务端真源一致", () => {
  const codes = PANEL.match(/const MISMATCH_CODES = \[([^\]]*)\]/);
  assert.ok(codes, "浮层缺少 MISMATCH_CODES");
  assert.deepEqual([...codes[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), [...MISMATCH_CODES]);
  const order = PANEL.match(/const SOURCE_CLASS_ORDER = \[([^\]]*)\]/);
  assert.ok(order, "浮层缺少 SOURCE_CLASS_ORDER");
  assert.deepEqual([...order[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), [...SOURCE_CLASS_ORDER]);
  // 顺序断言用 kind 判断，浮层里不能只按 stance 二分
  assert.ok(/data-class/.test(PANEL) && /function classifySource\(source, entity/.test(PANEL), "浮层未按四类标注来源");
});

test("浮层只读服务端字段：不自己发外部请求、也不替用户点平台按钮", () => {
  assert.doesNotMatch(PANEL, /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/, "浮层不得自己发请求（唯一出口是 background.js）");
  assert.doesNotMatch(PANEL, /\.click\(\)/, "浮层不得代用户点平台按钮");
  assert.ok(PANEL.includes("按标题查找"), "保留按标题定位原件的入口");
  assert.doesNotMatch(PANEL, /检查链接|打不开|记录问题|判错了|已标记判错/);
});

test("分句绑定的四个降级码与排除原因，浮层都有对应文案", () => {
  // 真源是 src/core/verify-text.js 的 CLAUSE_CODES / SOURCE_WHY；措辞已由上面的逐字对比锁定，
  // 这里再确认浮层确实认这四个码（否则会退化成「当前材料不足」），并带上排除原因的说明。
  for (const code of Object.keys(CLAUSE_CODES)) {
    assert.ok(new RegExp("\\s" + code + ": ").test(PANEL), "浮层缺少降级码：" + code);
  }
  const map = PANEL.match(/const CLAUSE_CODES = \{([^}]*)\}/);
  assert.ok(map, "浮层缺少 CLAUSE_CODES");
  assert.deepEqual(Object.fromEntries([...map[1].matchAll(/([a-z_]+): "([a-z_]+)"/g)].map((m) => [m[1], m[2]])), { ...CLAUSE_CODES });
  // 支持只覆盖部分子句时，来源卡按 fact_exclusion 显示「比较基期不同」
  assert.ok(PANEL.includes('base_period_mismatch: "引文的比较基期与这句不同"'), "浮层缺少 base_period_mismatch 的排除说明");
});

