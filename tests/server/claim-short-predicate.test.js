// 5–6 字带明确因果/功效谓词的健康短句是完整断言；纯名词/4 字残句仍按 7 字下限丢弃。
import test from "node:test";
import assert from "node:assert/strict";
import { validateClaims, prepareClaimSources } from "../../src/server/ai.js";

function count(text) {
  const sources = prepareClaimSources({ title: "健康说法核验", segments: [{ t: 1, text }] });
  return validateClaims([{ text, kind: "causal", is_opinion: false, query: text, expression: "assertion", attitude: "endorsed", object_state: "resolved" }], sources, { limit: 8 }).length;
}

test("5–6 字健康因果/功效短句保留，4 字与纯名词仍丢弃", () => {
  for (const text of ["味精会致癌", "隔夜菜会致癌", "喝咖啡会致癌"]) assert.equal(count(text), 1, text);
  for (const text of ["咖啡致癌", "优质牛奶", "食品安全"]) assert.equal(count(text), 0, text);
});