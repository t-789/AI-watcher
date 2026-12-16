import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";
import { setup } from "./helpers.mjs";

test("中转错误分类可读，不泄露上游正文，不重发请求", async t => {
  for (const [status, code, reason, message] of [
    [401, "invalid_token", "model_auth_failed", /身份验证/],
    [402, "", "model_quota_exhausted", /积分/],
    [403, "quota_exhausted", "model_quota_exhausted", /积分/],
    [403, "user_disabled", "model_account_disabled", /停用/],
    [403, "forbidden", "model_forbidden", /权限/],
    [429, "rate_limited", "model_rate_limited", /频繁/],
  ]) {
    let requests = 0;
    const ai = createAI({ apiKey: "test", fetchImpl: async () => {
      requests++;
      return Response.json({ error: { code, message: "PRIVATE_DETAIL" } }, { status });
    } });
    const { service } = setup(t, { ai });
    service.start("c1", { with_expert: true });
    await service.wait("c1");
    const r = service.peek("c1");
    assert.equal(requests, 1);
    assert.deepEqual(r.reason_codes, [reason]);
    assert.match(r.summary, message);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_DETAIL/);
  }
});

test("专业解读额度耗尽时保留事件、来源和初步提示", async t => {
  const { ai, service } = setup(t);
  const original = ai.perspective;
  ai.perspective = (stage, ...args) => stage === "experts"
    ? { degraded: true, reason: "model_quota_exhausted" } : original(stage, ...args);
  service.start("c1", { with_expert: true });
  await service.wait("c1");
  const result = service.peek("c1");
  assert.equal(result.core_status, "done");
  assert.ok(result.context.length && result.evidence.length && result.expert_notes);
  assert.match(result.model_notice, /积分/);
});
