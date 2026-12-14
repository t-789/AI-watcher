// 推荐侧叙述：没有目标时不许替用户安一个方向（2026-12-14）。
//
// 用户真机报的原话：目标框里写的是「无」，叙述先说「你这次没有明确想看什么」，
// 紧接着又说「浏览目标偏向音乐和游戏」——两句自相矛盾。
//
// 两侧都要挡：
//   · 请求侧：没有目标（空 / 空白 /「无 / 没有 / 都行」这类写法）时 payload 送 `has_goal:false`、`goal:""`；
//   · 落地侧：没有目标时叙述里出现「目标」，整句作废（上层退回本地模板，模板只说分布现象）。
// 用注入的 fetch 抓 payload，不联网。
import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";

function makeAI(reply) {
  const sent = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push({
      system: body?.messages?.[0]?.content ?? "",
      user: body?.messages?.find((m) => m.role === "user")?.content ?? "",
    });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(reply()) } }],
        usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 0, completion_tokens: 0 },
      }),
    };
  };
  // 注入 Key 只为拿到 live 通道；请求全部由上面的桩接住，不会发出去。
  const ai = createAI({ apiKey: "sk-test-not-a-real-key", fetchImpl });
  return { ai, sent, payload: () => JSON.parse(sent[sent.length - 1]?.user ?? "{}") };
}

const plain = { narrative: "推给你的多是音乐和游戏，隔几条就出现同一类。", suggestions: [], reasons: [] };

test("没有目标时，payload 里 has_goal 为 false 且 goal 送空", async () => {
  for (const goal of ["", "   ", "无", "没有", "都行", "还没想好"]) {
    const { ai, payload } = makeAI(() => plain);
    await ai.narrative({ summary: {}, evidence: [], goal, candidates: [] });
    const sent = payload();
    assert.equal(sent.has_goal, false, "goal=" + JSON.stringify(goal));
    assert.equal(sent.goal, "", "goal=" + JSON.stringify(goal));
  }
});

test("真写了目标时原样带上，has_goal 为 true", async () => {
  const { ai, payload } = makeAI(() => plain);
  await ai.narrative({ summary: {}, evidence: [], goal: "这周想多看看游戏", candidates: [] });
  const sent = payload();
  assert.equal(sent.has_goal, true);
  assert.equal(sent.goal, "这周想多看看游戏");
});

test("提示词写明了 has_goal 为 false 时的禁令", async () => {
  const { ai, sent } = makeAI(() => plain);
  await ai.narrative({ summary: {}, evidence: [], goal: "无", candidates: [] });
  const system = sent[sent.length - 1].system;
  assert.ok(system.includes("has_goal"));
  assert.ok(system.includes("浏览目标"));
});

test("没有目标却写「浏览目标」→ 整句叙述作废", async () => {
  const { ai } = makeAI(() => ({ narrative: "你这次没有明确想看什么。浏览目标偏向音乐和游戏。", suggestions: [], reasons: [] }));
  const out = await ai.narrative({ summary: {}, evidence: [], goal: "无", candidates: [] });
  assert.equal(out.narrative, "");
});

test("没有目标却写「你写下的目标」→ 同样作废", async () => {
  const { ai } = makeAI(() => ({ narrative: "最近的推荐和你写下的目标有些不同。", suggestions: [], reasons: [] }));
  const out = await ai.narrative({ summary: {}, evidence: [], goal: "无", candidates: [] });
  assert.equal(out.narrative, "");
});

test("没有目标时的普通分布说法不被误杀", async () => {
  const { ai } = makeAI(() => plain);
  const out = await ai.narrative({ summary: {}, evidence: [], goal: "无", candidates: [] });
  assert.ok(out.narrative.length > 0);
});

test("有目标时提到目标的句子一律保留", async () => {
  for (const narrative of ["你的目标里最看重游戏，推给你的却多是音乐。", "最近的推荐和你写下的目标有些不同。"]) {
    const { ai } = makeAI(() => ({ narrative, suggestions: [], reasons: [] }));
    const out = await ai.narrative({ summary: {}, evidence: [], goal: "这周想多看看游戏", candidates: [] });
    assert.ok(out.narrative.length > 0, narrative);
  }
});
