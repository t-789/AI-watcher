// 单源反驳缺口 single_contradict 与标准/强护航门槛对齐。
import test from "node:test";
import assert from "node:assert/strict";
import { ASSESSMENT_VERSION } from "../../src/core/verify.js";
import { GAPS, REFINABLE_GAPS, gapOf } from "../../src/core/verify-plan.js";

const verdict = (assessment, contradict = { tier1: 0, tier2: 0 }) => ({
  assessment_version: ASSESSMENT_VERSION, assessment, assessment_reason: null,
  assessment_counts: { support: { tier1: 0, tier2: 0 }, contradict },
});

test("weak_contradict 与单票 strong_contradict 返回 single_contradict；双票 strong 返回 null", () => {
  assert.equal(gapOf(verdict("weak_contradict", { tier1: 0, tier2: 1 })), "single_contradict");
  assert.equal(gapOf(verdict("strong_contradict", { tier1: 1, tier2: 0 })), "single_contradict");
  assert.equal(gapOf(verdict("strong_contradict", { tier1: 1, tier2: 1 })), null);
  assert.equal(gapOf(verdict("strong_contradict", { tier1: 0, tier2: 2 })), null);
  assert.equal(gapOf(verdict("weak_support")), null);
  assert.equal(gapOf(verdict("conflicting", { tier1: 1, tier2: 0 })), null);
  assert.ok(GAPS.includes("single_contradict"));
  assert.ok(REFINABLE_GAPS.includes("single_contradict"));
});

test("按护航档位对齐：guardian 单源错误已自动展开，不再产生补查缺口", () => {
  assert.equal(gapOf(verdict("weak_contradict", { tier1: 0, tier2: 1 }), { minContradict: 1, autoOpensWeak: true }), null);
  assert.equal(gapOf(verdict("strong_contradict", { tier1: 1, tier2: 0 }), { minContradict: 1, autoOpensWeak: true }), null);
});