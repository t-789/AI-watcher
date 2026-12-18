// 结论文案：有 assessment 时以它为准，不再被旧四档兼容投影的“资料不足”覆盖。
import test from "node:test";
import assert from "node:assert/strict";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { renderVerdict, findBannedWord } from "../../src/core/verify-text.js";

const NOW = Date.parse("2026-12-18T08:00:00Z");
const claim = { text: "叶膜会降低轮轨摩擦系数", kind: "causal", context: { entity: "叶膜" } };
const source = { source_id: "s1", title: "Leaf film friction study", url: "https://example.org/leaf", site: "example.org", tier: 4, stance: "support", quote: "Leaf film reduces friction", fact_source: { tier: 1, group: "g1" } };

test("renderVerdict：存在 assessment 时以 assessment 为准，不再沿用旧投影的待补证文案", () => {
  const v = aggregateFactVerification({ claim, judged: [source], now: NOW });
  assert.equal(v.assessment, "strong_support");
  assert.equal(v.verdict, "undetermined", "旧兼容投影仍按旧档位计算");
  assert.equal(v.reason, "only_low_tier");
  const text = renderVerdict(v, {});
  assert.match(text, /已有来源支持这句说法/);
  assert.match(text, /1 份一手记录支持这句/);
  assert.match(text, /· \[支持这句\] example\.org/);
  assert.doesNotMatch(text, /资料不足|不足以作为判断依据/);
  assert.equal(findBannedWord(text), null);
});

test("renderVerdict：旧记录没有 assessment 时沿用旧四档文案", () => {
  const text = renderVerdict({ claim: { text: "旧断言" }, verdict: "undetermined", reason: "only_low_tier", sources: [] }, {});
  assert.match(text, /找到的来源尚不足以作为判断依据/);
});
