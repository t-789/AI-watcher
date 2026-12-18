// 7 字完整短断言（如「长期喝咖啡致癌」）不应在抽取校验中被 too_short 丢掉。
import test from "node:test";
import assert from "node:assert/strict";
import { validateClaims, prepareClaimSources } from "../../src/server/ai.js";

test("7 字完整断言保留，6 字残句仍丢弃", () => {
  const sources = prepareClaimSources({ title: "健康说法核验", segments: [{ t: 1, text: "长期喝咖啡致癌" }, { t: 2, text: "咖啡致癌" }] });
  const out = validateClaims([{
    text: "长期喝咖啡致癌", kind: "causal", is_opinion: false, query: "咖啡 致癌",
    expression: "assertion", attitude: "endorsed", object_state: "resolved",
  }], sources, { limit: 8 });
  assert.equal(out.length, 1);
  assert.equal(out[0].text, "长期喝咖啡致癌");
  const short = validateClaims([{
    text: "咖啡致癌", kind: "causal", is_opinion: false, query: "咖啡 致癌",
    expression: "assertion", attitude: "endorsed", object_state: "resolved",
  }], sources, { limit: 8 });
  assert.equal(short.length, 0);
});
