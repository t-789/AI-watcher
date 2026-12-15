import assert from "node:assert/strict";
import test from "node:test";
import { createAI } from "../../src/server/ai.js";
import { checkLlmStartup } from "../../relay/src/upstream.js";

function okChatJson(payload) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: typeof payload === "string" ? payload : JSON.stringify(payload) } }] }),
  };
}

test("reasoning_effort 不再限制模型名：非 DeepSeek 模型在核验与测连中均附带 none，不支持时 400 自动降级并记忆", async () => {
  const sent = [];
  const ai = createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "sk-custom",
      baseUrl: "https://llm.example.com/v1",
      model: "qwen3-plus",
    }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      if ("reasoning_effort" in body) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "Unrecognized request argument supplied: reasoning_effort" } }),
        };
      }
      if (body.messages[0].content.includes("连通性检查器")) return okChatJson({ ok: "OK" });
      return okChatJson({ claims: [] });
    },
    cachePath: null,
  });

  const ping = await ai.testConnection();
  assert.equal(ping.ok, true);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].reasoning_effort, "none");
  assert.equal("reasoning_effort" in sent[1], false);

  // 同一 identity 的后续核验调用不再重复发送 reasoning_effort
  const extracted = await ai.extractClaims({ title: "非 DeepSeek 核验", segments: [{ t: 1, text: "2024年全国出生人口954万人" }] });
  assert.equal(extracted.degraded, false);
  assert.equal(sent.length, 3);
  assert.equal("reasoning_effort" in sent[2], false);
});

test("perspective 不再限制 DeepSeek 域名：自定义端点先发 thinking.disabled，400 不支持时依次降级为 reasoning_effort=none 和无参", async () => {
  const sent = [];
  const ai = createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "sk-relay",
      baseUrl: "https://relay.example.com/v1",
      model: "gpt-5-mini",
    }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      if ("thinking" in body) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "Unknown parameter: thinking" } }),
        };
      }
      if ("reasoning_effort" in body) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }),
        };
      }
      return okChatJson({ events: [], video_facts: [], claims: [] });
    },
    cachePath: null,
  });

  const first = await ai.perspective("extract", { title: "测试标题", desc: "", passages: [] });
  assert.equal(first.degraded, false);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0].thinking, { type: "disabled" });
  assert.equal("reasoning_effort" in sent[0], false);
  assert.equal("thinking" in sent[1], false);
  assert.equal(sent[1].reasoning_effort, "none");
  assert.equal("thinking" in sent[2], false);
  assert.equal("reasoning_effort" in sent[2], false);

  // 后续同一 identity 直接无参发送，不再反复试错
  const second = await ai.perspective("extract", { title: "测试标题2", desc: "", passages: [] });
  assert.equal(second.degraded, false);
  assert.equal(sent.length, 4);
  assert.equal("thinking" in sent[3], false);
  assert.equal("reasoning_effort" in sent[3], false);
});

test("relay checkLlmStartup：默认关闭思考（reasoning_effort=none）且放宽 max_tokens，不支持时 400 回退一次", async () => {
  const cfg = {
    llmProvider: "custom",
    llmBaseUrl: "https://llm.example.com/v1",
    llmApiKey: "sk-test",
    llmModel: "qwen3-plus",
    llmStartupCheckTimeoutMs: 5000,
  };

  // 1) 上游直接支持 reasoning_effort=none
  const okBodies = [];
  const okRes = await checkLlmStartup(cfg, async (_url, init) => {
    okBodies.push(JSON.parse(init.body));
    return okChatJson("OK");
  });
  assert.equal(okRes.ok, true);
  assert.equal(okBodies.length, 1);
  assert.equal(okBodies[0].reasoning_effort, "none");
  assert.equal(okBodies[0].max_tokens >= 64, true);

  // 2) 上游不支持 reasoning_effort 返回 400：去掉该字段重试一次并成功
  const fallbackBodies = [];
  const fallbackRes = await checkLlmStartup(cfg, async (_url, init) => {
    const body = JSON.parse(init.body);
    fallbackBodies.push(body);
    if ("reasoning_effort" in body) {
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }),
      };
    }
    return okChatJson("OK");
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackBodies.length, 2);
  assert.equal(fallbackBodies[0].reasoning_effort, "none");
  assert.equal("reasoning_effort" in fallbackBodies[1], false);

  // 3) 非字段拒绝类 400（如非法模型名）：不重试，如实返回错误详情
  let badModelCalls = 0;
  const badModelRes = await checkLlmStartup(cfg, async () => {
    badModelCalls += 1;
    return {
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: "Invalid model name" } }),
    };
  });
  assert.equal(badModelRes.ok, false);
  assert.equal(badModelCalls, 1);
  assert.match(badModelRes.reason, /Invalid model name/);
});
