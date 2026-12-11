import assert from "node:assert/strict";
import test from "node:test";
import { createAI } from "../../src/server/ai.js";

function chatJson(content) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  };
}

test("testConnection：对 DeepSeek 附带 reasoning_effort=none 且预留足够 max_tokens，不支持时 400 自动回退", async () => {
  const bodies = [];
  const ai = createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "sk-test",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-flash",
    }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if ("reasoning_effort" in body) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }),
        };
      }
      return chatJson('{"ok":"OK"}');
    },
    cachePath: null,
  });

  const res = await ai.testConnection();
  assert.equal(res.ok, true);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning_effort, "none");
  assert.equal(bodies[0].max_tokens >= 256, true);
  assert.equal("reasoning_effort" in bodies[1], false);
  assert.equal(bodies[1].max_tokens >= 256, true);
});

test("testConnection：兼容布尔 ok:true 与内联 <think> 标签，仍拒绝非约定值", async () => {
  const runWith = (content) => createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "sk-test",
      baseUrl: "https://llm.example.com/v1",
      model: "qwen3-plus",
    }),
    fetchImpl: async () => chatJson(content),
    cachePath: null,
  }).testConnection();

  assert.equal((await runWith('{"ok":true}')).ok, true);
  assert.equal((await runWith('<think>用户让我输出 {"ok":"OK"} 即可</think>\n{"ok":"OK"}')).ok, true);
  assert.equal((await runWith('{"ok":"SURE"}')).reason, "unexpected_output");
  assert.equal((await runWith("")).reason, "unexpected_output");
});
