import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";
import { LIMITS } from "../../src/features/perspectives/config.js";

test("多视角阶段总时限预留两轮模型调用与检索余量", () => {
  assert.ok(LIMITS.coreMs >= 90000, `coreMs 应 >= 90000，实际为 ${LIMITS.coreMs}`);
  assert.ok(LIMITS.expertsMs >= 75000, `expertsMs 应 >= 75000，实际为 ${LIMITS.expertsMs}`);
});

test("多视角带资料与卡片场景放宽输出上限，避免 JSON 截断误报不可用", async () => {
  const bodies = [];
  const ai = createAI({
    apiKey: "test",
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok: false, status: 503 };
    },
  });
  const source = { source_id: "s1", title: "测试报道", snippet: "测试报道摘要" };
  await ai.perspective("extract", { title: "测试标题", passages: [{ id: "p1", text: "这是一段测试字幕" }] });
  await ai.perspective("assess", { sources: [source] });
  await ai.perspective("assess", { sources: [source], claim: { quote: "测试断言" } });
  await ai.perspective("experts", { sources: [source], write_overview: false });
  await ai.perspective("experts", { sources: [source], write_overview: true });
  await ai.perspective("review", { cards: [{ role_id: "society_stakeholders" }], overview: [] });
  await ai.perspective("review", { cards: [{ role_id: "society_stakeholders" }], overview: [{ text: "综述" }] });
  assert.deepEqual(
    bodies.map((b) => b.max_tokens),
    [1400, 1600, 2000, 1800, 2800, 600, 800],
  );
});

test("多视角单次模型超时上限放宽至 35 秒，15 秒内不会提前中止", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let requestSignal;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const ai = createAI({
    apiKey: "test",
    fetchImpl: async (_url, init) => {
      requestSignal = init.signal;
      markStarted();
      return new Promise(() => {});
    },
  });
  const pending = ai.perspective("experts", { sources: [{ source_id: "s1", snippet: "摘要" }] });
  await started;
  t.mock.timers.tick(15_000);
  assert.equal(requestSignal.aborted, false, "15 秒时尚不应被单次超时中止");
  t.mock.timers.tick(20_000);
  const result = await pending;
  assert.equal(requestSignal.aborted, true);
  assert.equal(result.degraded, true);
  assert.equal(result.reason, "model_timeout");
});

test("底层 TimeoutError 归类为 model_timeout 而非 model_unavailable", async () => {
  const ai = createAI({
    apiKey: "test",
    fetchImpl: async () => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    },
  });
  const result = await ai.perspective("experts", { sources: [{ source_id: "s1", snippet: "摘要" }] });
  assert.equal(result.degraded, true);
  assert.equal(result.reason, "model_timeout");
});
