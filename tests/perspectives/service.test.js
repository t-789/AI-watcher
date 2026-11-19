import test from "node:test";
import assert from "node:assert/strict";
import { setup, extraction, NOW, results, relations } from "./helpers.mjs";

test("核心先完成，专业分析按需；同输入重用且 GET 零副作用", async (t) => {
  const { service, calls, queries } = setup(t);
  service.start("c1"); await service.wait("c1");
  const core = service.peek("c1");
  assert.equal(core.assessment, "event_context"); assert.equal(core.claim_assessment.assessment, "limited_scope"); assert.equal(core.core_status, "done");
  assert.deepEqual(calls.map((c) => c.stage), ["extract", "assess"]);
  assert.equal(service.start("c1").cached, true);
  service.peek("c1"); service.peek("c1"); assert.equal(calls.length, 2); assert.equal(queries.length, 2);
  service.start("c1", { scope: "experts", run_id: core.run_id }); await service.wait("c1");
  assert.equal(service.peek("c1").status, "partial");
  assert.equal(service.peek("c1").assessment, "event_context");
  assert.equal(queries.length, 2, "展开专业视角不重新检索");
});
test("成功专业卡复核后发布，不同角色失败互相隔离", async (t) => {
  const { service, ai } = setup(t);
  const original = ai.perspective;
  ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") return { value: { cards: opts.roles.map((id) => ({ role_id: id, focus: "测试边界", facts: [{ text: "测试任务有限", evidence: [{ source_id: input.sources[0].source_id, quote: input.sources[0].snippet }] }],
      evaluation: { text: "现有材料仅支持有限任务下的评价。", basis_fact_indices: [0], value_premises: ["以实际任务适用性为标准"], assumptions: [] } })) } };
    if (stage === "review") return { value: { reviews: input.cards.map((c, i) => ({ role_id: c.role_id, valid: i === 0, facts: [{ index: 0, result: "supported" }] })) } };
    return original(stage, input, opts);
  };
  service.start("c1"); await service.wait("c1");
  const core = service.peek("c1"); service.start("c1", { scope: "experts", run_id: core.run_id }); await service.wait("c1");
  assert.equal(service.peek("c1").expert_cards.length, 1);
  assert.equal(service.peek("c1").core_status, "done");
});
test("没有任何材料本地结束，无事件提取后零检索", async (t) => {
  const x = setup(t); x.store.upsertItem({ content_id: "empty", platform: "bilibili", canonical_key: "empty" });
  x.service.start("empty"); await x.service.wait("empty");
  assert.equal(x.service.peek("empty").eligibility, "needs_context"); assert.equal(x.calls.length, 0);
  x.ai.perspective = async () => ({ value: { claims: [], reason: "no_claim" } });
  x.service.start("c1"); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").eligibility, "not_applicable"); assert.equal(x.queries.length, 0);
});
for (const type of ["value", "experience"]) test(type + "单独出现且没有事件时不强行检索", async (t) => {
  const x = setup(t); x.ai.perspective = async () => ({ value: { events: [], claims: [], reason: "no_event", private_expression: type } });
  x.service.start("c1"); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").eligibility, "not_applicable"); assert.equal(x.queries.length, 0);
});
test("模型失败不缓存成功，手动重试可恢复", async (t) => {
  const x = setup(t); const original = x.ai.perspective;
  x.ai.perspective = async () => ({ value: null, degraded: true });
  x.service.start("c1"); await x.service.wait("c1"); assert.equal(x.service.peek("c1").status, "degraded");
  x.ai.perspective = original; assert.notEqual(x.service.start("c1").cached, true);
  await x.service.wait("c1"); assert.equal(x.service.peek("c1").assessment, "event_context");
});
test("检索失败或过期不伪装为没有局限，实际兜底请求守预算", async (t) => {
  const x = setup(t);
  x.search.search = async () => ({ ok: true, results, notes: { requests: 3, fetched_at: NOW - 2 * 86400000 } });
  x.service.start("c1"); await x.service.wait("c1");
  const r = x.service.peek("c1"); assert.equal(r.requests.search, 3); assert.equal(r.assessment, "insufficient_evidence"); assert.equal(r.status, "degraded");
});
test("漏评来源不能给严格结论", async (t) => {
  const x = setup(t); const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => stage === "assess" ? { value: { ...relations(input.sources), relations: relations(input.sources).relations.slice(0, 1) } } : original(stage, input, opts);
  x.service.start("c1"); await x.service.wait("c1"); assert.notEqual(x.service.peek("c1").claim_assessment.assessment, "limited_scope");
});
test("硬期限取消等待，不会继续检索或永久 running", async (t) => {
  const x = setup(t, { limits: { coreMs: 15 } });
  x.ai.perspective = () => new Promise(() => {});
  x.service.start("c1"); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").status, "degraded"); assert.deepEqual(x.service.peek("c1").reason_codes, ["deadline"]); assert.equal(x.queries.length, 0);
});
test("同内容双消费者只分析一次，取消一方不取消另一方", async (t) => {
  const x = setup(t); let release; const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => { if (stage === "extract") await new Promise((r) => { release = r; }); return original(stage, input, opts); };
  const a = x.service.start("c1", { consumer_id: "a" });
  const b = x.service.start("c1", { consumer_id: "b" }); assert.equal(a.run_id, b.run_id);
  x.service.cancel("c1", a.run_id, "a"); release(); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").status, "done"); assert.equal(x.calls.filter((c) => c.stage === "extract").length, 1);
});
test("取消最后消费者终止；reset 不被迟到结果重新填充", async (t) => {
  const x = setup(t); let release;
  x.ai.perspective = () => new Promise((r) => { release = r; });
  const r = x.service.start("c1"); const done = x.service.wait("c1");
  x.service.cancel("c1", r.run_id); await done; assert.equal(x.service.peek("c1").status, "cancelled");
  x.service.start("c1", { force: true }); const done2 = x.service.wait("c1");
  x.service.reset(); x.store.reset(); release({ value: extraction }); await done2;
  assert.deepEqual(x.store.exportPerspectives(), []);
});
test("GET 不自动重跑，新字幕标记范围变化；仍可评价当前显示事件的既有资料", async (t) => {
  const x = setup(t); x.service.start("c1"); await x.service.wait("c1"); const core = x.service.peek("c1");
  x.store.upsertSegments("c1", [{ t: 40, text: "不过预算较低的用户不适合，前面只是引用。" }]);
  assert.equal(x.service.peek("c1").stale, true); assert.equal(x.calls.length, 2);
  assert.doesNotThrow(() => x.service.start("c1", { scope: "experts", run_id: core.run_id }));
  await x.service.wait("c1"); assert.equal(x.service.peek("c1").stale, true);
});
