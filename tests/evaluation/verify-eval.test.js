import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readCases, validateClaimCases, validateStanceCases, validateRuleCases, scoreClaims, summarizeClaims } from "../../tools/lib/verify-eval.mjs";
import { aggregateVerdict, pickPopup } from "../../src/core/verify.js";
const dir = fileURLToPath(new URL("../../fixtures/verify-eval/", import.meta.url));

test("评测数据非空，预期原句可溯源，模拟来源不能冒充真实网址", () => {
  assert.equal(validateClaimCases(readCases(dir)).length, 32);
  assert.equal(validateStanceCases(readCases(join(dir, "stances"))).length, 24);
  assert.equal(validateRuleCases(readCases(join(dir, "rules"))).length, 14);
});
test("评测校验拒绝空数据、非法 JSON、重复 id", () => {
  const temp = mkdtempSync(join(tmpdir(), "ai-watcher-eval-"));
  try {
    assert.throws(() => readCases(temp), /没有评测数据/);
    writeFileSync(join(temp, "a.jsonl"), "{oops\n");
    assert.throws(() => readCases(temp), /合法 JSON/);
    writeFileSync(join(temp, "a.jsonl"), '{"id":"same"}\n{"id":"same"}\n');
    assert.throws(() => readCases(temp), /重复/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
test("严格匹配不能让残句或重复输出刷高命中；模型失败保留分母", () => {
  const row = readCases(dir)[0];
  const incomplete = scoreClaims(row, { claims: [{ text: "5000mAh" }], degraded: false });
  assert.equal(incomplete.hits, 0);
  const duplicate = scoreClaims(row, { claims: [{ text: row.expected_claims[0] }, { text: row.expected_claims[0] }] });
  assert.equal(duplicate.hits, 1);
  assert.equal(duplicate.exact, false);
  const failed = scoreClaims(row, { claims: [], degraded: true });
  const sum = summarizeClaims([{ score: failed }, { score: duplicate }]);
  assert.equal(sum.expected, 2);
  assert.equal(sum.hits, 1);
  assert.equal(sum.degraded, 1);
});
test("校验拒绝不在原文的标注、跨种子划分泄漏和未知来源标签", () => {
  const row = readCases(dir)[0];
  assert.throws(() => validateClaimCases([{ ...row, expected_claims: ["凭空编造的句子"] }]), /原文/);
  assert.throws(() => validateClaimCases([row, { ...row, id: "another", split: "holdout" }]), /泄漏/);
  const stance = readCases(join(dir, "stances"))[0];
  assert.throws(() => validateStanceCases([{ ...stance, expected_stances: { unknown: "support" } }]), /标签/);
  assert.throws(() => validateRuleCases([{ id: "bad", tiers_stances: [[9, "support"]] }]), /不合法/);
});
for (const row of readCases(join(dir, "rules"))) {
  test(`固定聚合用例 ${row.id}：${row.expected_verdict}`, () => {
    const all = row.tiers_stances.map(([tier, stance], i) => ({ tier, stance, title: "模拟资料", url: `https://source${i}.example/test`, site: `source${i}.example` }));
    const result = aggregateVerdict({ claim: { text: "模拟事实", kind: "number" }, judged: all.filter((s) => s.tier <= 3), related: all.filter((s) => s.tier === 4), search: { ok: row.search_ok }, judgeOk: row.judge_ok, now: 0 });
    assert.equal(result.verdict, row.expected_verdict);
    assert.equal(result.reason, row.expected_reason);
    assert.equal(pickPopup([result]) !== null, ["contradicted", "partially_off"].includes(row.expected_verdict));
  });
}
