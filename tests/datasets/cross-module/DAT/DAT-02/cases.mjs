import { regression } from "../../../reuse.mjs";

export const cases = [
  regression("DAT-02-01", "BND-08 模型错误、超时与恢复不冒充成功", "tests/perspectives/service.test.js",
    "模型失败不缓存成功，手动重试可恢复",
    "硬期限取消等待，不会继续检索或永久 running"),
  regression("DAT-02-02", "BND-08 核验检索失败与正常完成区分，再试可以恢复", "tests/server/verify-flow.test.js",
    "检索不可用（额度耗尽/服务不可达/未启用）→ undetermined + 原因，且不调用立场判断",
    "临时故障不当作已核验：第一次检索失败，再点核验会重试并得到真结论"),
  regression("DAT-02-03", "BND-08 清空后释放在途专业视角任务不会回填", "tests/perspectives/service.test.js",
    "取消最后消费者终止；reset 不被迟到结果重新填充"),
  regression("DAT-02-04", "BND-08 浏览分析 AI 改写失败回退且不缓存失败", "tests/stream-analysis/server.test.js",
    "AI：默认关闭；开启但无 key 仍然降级为模板段",
    "P2-2 AI 改写：模型输出含禁用短语时整段丢弃，且不写缓存"),
  regression("DAT-02-06", "BND-08 专业视角两个消费者合用一次分析，退出一方后另一方仍完成", "tests/perspectives/service.test.js",
    "同内容双消费者只分析一次，取消一方不取消另一方"),
];

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { caseOf } from "../../../reuse.mjs";
import { getProfile, setGoal, videos, withScenario } from "../../../pilot-fixture.mjs";

cases.push(caseOf("DAT-02-05", "BND-08 清空后释放在途目标分析不会重新写入目标", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await withScenario({ items: [videos.kernel], deps: { structureGoal: () => pending } }, async ({ request }) => {
    const goal = await setGoal(request, { goal_text: "想学内核", intent_mode: "skill", defer_analysis: true });
    assert.equal(goal.analysis_pending, true);
    const reset = await request("POST", "/api/reset", { confirm: true });
    assert.equal(reset.status, 200);
    release({ topics: [{ t: "tech", w: 1 }] });
    await setImmediate();
    const profile = await getProfile(request);
    assert.equal(profile.goal.present, false);
    assert.equal(profile.window.exposure_count, 0);
    assert.equal(profile.recommendations.length, 0);
  });
}));
