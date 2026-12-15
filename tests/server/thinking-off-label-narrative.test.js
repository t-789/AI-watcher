import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";

function captureAI() {
  const bodies = [];
  const ai = createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "sk-test",
      baseUrl: "https://llm.example.com/v1",
      model: "deepseek-flash",
    }),
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({ narrative: "测试叙述", suggestions: [], reasons: [] }) } }] }),
      };
    },
    cachePath: null,
  });
  return { ai, bodies };
}

test("叙述调用显式关闭思考，且仍不附 reasoning_effort（兼容旧接口）", async () => {
  const { ai, bodies } = captureAI();
  await ai.narrative({ summary: {}, evidence: [], goal: "", candidates: [] });
  assert.equal(bodies.length, 1);
  assert.deepEqual(bodies[0].thinking, { type: "disabled" });
  assert.equal(Object.hasOwn(bodies[0], "reasoning_effort"), false);
});
