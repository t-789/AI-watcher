// 检索查询与界面文案的禁用词分离：查询允许“谣言/辟谣/真的假的/不实”，仍拦污名化偏见词。
import test from "node:test";
import assert from "node:assert/strict";
import { bannedWordIn, queryBannedWordIn, validateKnowledgeQuery, queryProblem } from "../../src/core/verify-plan.js";

test("查询允许中性核验词，界面文案禁用词保持不变", () => {
  assert.equal(queryBannedWordIn("刮腋毛 乳腺癌 谣言 辟谣"), null);
  assert.equal(bannedWordIn("刮腋毛 乳腺癌 谣言 辟谣"), "谣言");
  assert.equal(validateKnowledgeQuery("刮腋毛 乳腺癌 谣言", {}), null);
  assert.equal(validateKnowledgeQuery("刮腋毛 乳腺癌 真的假的", {}), null);
  assert.equal(queryProblem("小米电视X2 不实参数", {}), null);
  assert.equal(validateKnowledgeQuery("meandering 造谣 instability", {}), "banned_word");
  assert.equal(queryProblem("小米电视X2 虚假参数", {}), "banned_word");
});