import assert from "node:assert/strict";
import test from "node:test";

test("普通测试名", () => { console.log("合成测试的普通日志"); });
for (const suffix of ["甲", "乙"]) test("动态测试名 " + suffix, () => {});
test("跳过的具名测试", { skip: true }, () => assert.fail());
test("嵌套失败", async (t) => {
  await t.test("子测试断言不成立", () => assert.fail("合成断言失败"));
});
