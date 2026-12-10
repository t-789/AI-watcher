import assert from "node:assert/strict";
import test from "node:test";
import { regression } from "./reuse.mjs";
import { runCases, statusOf } from "./run-cases.mjs";

const probe = "tests/datasets/runner-probe.mjs";
test("回归适配器取得静态和动态具名结果，不采纳跳过或只有文件级的结果", async () => {
  const check = (...names) => regression("FIX-01-01", "合成运行器检查", probe, ...names).check();
  await check("普通测试名", "动态测试名 甲", "动态测试名 乙");
  await assert.rejects(() => check("不存在的测试名"), /回归用例无法执行.*不存在的测试名/);
  await assert.rejects(() => check("跳过的具名测试"), /回归用例无法执行.*跳过的具名测试/);
  await assert.rejects(() => check("嵌套失败"), { code: "ERR_ASSERTION" });
});

test("单例失败后继续运行并区分入口故障和环境阻塞", async () => {
  const actual = await runCases([
    { id: "fail", check: () => assert.fail("合成断言失败") },
    { id: "entry", check: () => { throw new Error("合成入口故障"); } },
    { id: "environment", check: () => { throw Object.assign(new Error("合成权限阻塞"), { code: "EPERM" }); } },
    { id: "passed", check: () => "完成" },
  ]);
  assert.deepEqual(actual.map((entry) => entry.status), ["FAIL", "ENTRY_ERROR", "BLOCKED", "PASS"]);
  assert.equal(statusOf({ code: "DATASET_NOT_RUN" }), "NOT_RUN");
});
