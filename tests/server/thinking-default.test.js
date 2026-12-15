import assert from "node:assert/strict";
import test from "node:test";
import { createAI } from "../../src/server/ai.js";

function okChatJson(payload) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: typeof payload === "string" ? payload : JSON.stringify(payload) } }],
    }),
  };
}

test("ai.js 全部 LLM 调用默认关闭思考（核验/测连用 reasoning_effort=none，其余用 thinking=disabled）", async () => {
  const sent = [];
  const ai = createAI({
    apiKey: "sk-test",
    baseUrl: "https://api.example.com/v1",
    model: "deepseek-chat",
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      const sys = body.messages[0].content;
      if (sys.includes("连通性检查器")) return okChatJson({ ok: "OK" });
      if (sys.includes("内容标注器")) return okChatJson({ results: [{ content_id: "c1", topics: [{ t: "tech", w: 1 }], content_type: "explainer" }] });
      if (sys.includes("目标解析")) return okChatJson({ topics: [{ t: "tech", w: 1 }], intent_mode: "skill", summary: "学习技术" });
      if (sys.includes("匹配")) return okChatJson({ grade: "match", reason: "与目标相关" });
      if (sys.includes("断言抽取器")) return okChatJson({ claims: [] });
      if (sys.includes("检索规划器")) return okChatJson({ claims: [], deferred: [] });
      if (sys.includes("核验对象筛选器")) return okChatJson({ picked: [{ i: 0, why: "关键" }], skipped_known: [] });
      if (sys.includes("来源比对器")) return okChatJson({ stances: [] });
      if (sys.includes("检索计划修订器")) return okChatJson({ action: "stop", query: "", reason: "ok" });
      return okChatJson({ narrative: "样本集中在科技主题。", suggestions: [], reasons: [] });
    },
  });

  // 1) 显式走 reasoning_effort=none 的调用
  await ai.testConnection();
  await ai.extractClaims({ title: "测试", segments: [{ t: 1, text: "2024年出生人口954万" }] });
  await ai.planVerification({ title: "测试", segments: [{ t: 1, text: "2024年出生人口954万" }] });
  await ai.selectClaims({
    title: "测试",
    claims: [
      { text: "2024年出生人口954万", kind: "number", context: { entity: "中国", qualifiers: ["2024年"] } },
      { text: "2023年结婚登记768.2万对", kind: "number", context: { entity: "中国", qualifiers: ["2023年"] } },
    ],
  });
  await ai.judgeStances({
    claim: { text: "2024年出生人口954万", kind: "number" },
    sources: [{ source_id: "s1", title: "公报", snippet: "2024年出生人口954万", site: "stats.gov.cn" }],
  });
  await ai.refineSearchPlan({
    claim: { text: "2024年出生人口954万", kind: "number" },
    plan: { question: "2024年出生人口", evidence_needed: "统计公报", anchors: [] },
    gap: "no_sources",
    asked: ["2024年 出生人口"],
    sources: [],
  });

  // 2) 默认走 thinking={type:"disabled"} 且不附 reasoning_effort 的调用
  await ai.label([{ content_id: "c1", title: "测试科技视频", desc: "", comments: [] }]);
  await ai.structureGoal({ text: "想学芯片设计", intentMode: "skill" });
  await ai.narrative({ summary: {}, evidence: [], goal: "", candidates: [] });
  await ai.judgeRecommendationFit({
    goal: "芯片设计",
    title: "芯片架构入门",
    topics: [{ t: "tech", w: 1 }],
  });
  await ai.rawChat("通用测试", "{}");

  assert.equal(sent.length, 11);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(sent[i].reasoning_effort, "none", `第 ${i + 1} 次请求应带 reasoning_effort=none`);
    assert.equal("thinking" in sent[i], false);
  }
  for (let i = 6; i < 11; i += 1) {
    assert.deepEqual(sent[i].thinking, { type: "disabled" }, `第 ${i + 1} 次请求应默认带 thinking.disabled`);
    assert.equal("reasoning_effort" in sent[i], false);
  }
});

test("显式开启思考参数（thinking 或 reasoningEffort）按调用方指定透传", async () => {
  const sent = [];
  const ai = createAI({
    apiKey: "sk-test",
    baseUrl: "https://api.example.com/v1",
    model: "deepseek-reasoner",
    fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return okChatJson({ ok: true });
    },
  });

  await ai.rawChat("测试1", "{}", { thinking: "enabled" });
  await ai.rawChat("测试2", "{}", { thinking: { type: "enabled", budget_tokens: 2048 } });
  await ai.rawChat("测试3", "{}", { reasoningEffort: "high" });
  await ai.rawChat("测试4", "{}", { reasoningEffort: "low" });

  assert.equal(sent.length, 4);
  assert.deepEqual(sent[0].thinking, { type: "enabled" });
  assert.equal("reasoning_effort" in sent[0], false);

  assert.deepEqual(sent[1].thinking, { type: "enabled", budget_tokens: 2048 });
  assert.equal("reasoning_effort" in sent[1], false);

  assert.equal(sent[2].reasoning_effort, "high");
  assert.equal("thinking" in sent[2], false);

  assert.equal(sent[3].reasoning_effort, "low");
  assert.equal("thinking" in sent[3], false);
});

test("默认关闭思考遇到 400 不支持时依次回退 reasoning_effort=none 与无参，且非参数 400 不盲目重试", async () => {
  const sent = [];
  const ai = createAI({
    apiKey: "sk-test",
    baseUrl: "https://fallback.example.com/v1",
    model: "custom-model",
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
      return okChatJson({ ok: true });
    },
  });

  const res = await ai.rawChat("回退测试", "{}");
  assert.deepEqual(res, { ok: true });
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0].thinking, { type: "disabled" });
  assert.equal(sent[1].reasoning_effort, "none");
  assert.equal("thinking" in sent[2], false);
  assert.equal("reasoning_effort" in sent[2], false);

  // 非参数错误 400 不重试
  let nonParamCalls = 0;
  const aiBad = createAI({
    apiKey: "sk-test",
    baseUrl: "https://bad.example.com/v1",
    model: "bad-model",
    fetchImpl: async () => {
      nonParamCalls += 1;
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: "Invalid model specified" } }),
      };
    },
  });
  await assert.rejects(() => aiBad.rawChat("非法模型", "{}"));
  assert.equal(nonParamCalls, 1);
});
