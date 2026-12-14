// 事实核验抽屉主按钮悬停样式回归测试：
// 防止 .vp-btn:hover:not(:disabled) 的浅灰背景覆盖主按钮蓝底导致白字消失。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");

function extractStyleBlock(src) {
  const m = src.match(/const STYLE = `([\s\S]*?)`;/);
  assert.ok(m, "应能在 verify-panel.js 中找到 STYLE 常量");
  return m[1];
}

function findRuleDeclarations(css, targetSelector) {
  const decls = {};
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(ruleRe)) {
    const selectors = match[1].split(",").map((s) => s.trim());
    if (!selectors.includes(targetSelector)) continue;
    for (const part of match[2].split(";")) {
      const idx = part.indexOf(":");
      if (idx === -1) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (prop) decls[prop] = val;
    }
  }
  return decls;
}

test("主按钮与建议确认按钮在悬停态显式保持深色背景和白色文字", () => {
  const css = extractStyleBlock(PANEL_SRC);
  for (const selector of [
    '.vp-btn[data-primary="1"]:hover:not(:disabled)',
    ".vp-btn.vp-suggest-accept:hover:not(:disabled)",
  ]) {
    const decls = findRuleDeclarations(css, selector);
    assert.ok(decls.background, `${selector} 必须显式声明 background，避免回落到 .vp-btn:hover 的浅灰背景`);
    assert.notEqual(decls.background, "var(--aw-hover)", `${selector} 不得使用浅灰 var(--aw-hover)`);
    assert.equal(decls.color, "#fff", `${selector} 应保持白色文字 #fff`);
  }
});
