import test from "node:test";
import assert from "node:assert/strict";
import { setup, NOW } from "./helpers.mjs";
import { rankReferences } from "../../src/features/perspectives/core.js";
import { createAI } from "../../src/server/ai.js";

const title = "星河公司调整夜班补贴";
const source = { title, snippet: "星河公司夜班补贴方案正在协商。", url: "https://news.cn/shift" };
function scenario(t, options) {
  const x = setup(t, options);
  x.store.upsertItem({ title, content_id: "v", platform: "bilibili", canonical_key: "v", origin: "synthetic", topics: [] });
  x.store.upsertSegments("v", [{ t: 1, t_end: 4, text: title }]);
  x.store.setCoverage({ content_id: "v", intervals: [[0, 30]], updated_at: NOW });
  x.search.search = async q => {
    x.queries.push(q);
    return { ok: true, results: [source], notes: { fetched_at: NOW, requests: 1 } };
  };
  return x;
}

test("标题资料保留至后续轮次，超时不复投同一输入，不伪装成已核对事件", async t => {
  let clock = NOW;
  const x = scenario(t, { now: () => clock });
  let calls = 0;
  x.ai.perspective = async () => { calls++; return { degraded: true, reason: "model_timeout" }; };
  const activity = { foreground: true, watched_s: 30 };
  x.service.auto("v", activity);
  await x.service.wait("v");
  const first = x.service.peek("v");
  assert.equal(first.note_source_id, first.references[0].source_id);
  assert.match(first.expert_notes.law_policy, /协商/);
  assert.match(first.expert_notes.economics, /补贴/);
  clock += 125000;
  assert.equal(x.service.auto("v", activity).automatic.scheduled, false);
  assert.equal(calls, 1);
  x.search.mode = "disabled";
  x.service.start("v", { force: true });
  await x.service.wait("v");
  const next = x.service.peek("v");
  assert.deepEqual(next.previous_result.references, first.references);
  assert.deepEqual(next.evidence, []);
  assert.equal(next.expert_available, false);
});

test("按角色复用已复核卡片，原字幕随快照提供，切换时不重查", async t => {
  const x = scenario(t);
  const stages = [];
  x.ai.perspective = async (stage, input, opts) => {
    stages.push(stage);
    const role_id = opts.roles[0];
    if (stage === "extract") return { value: { events: [], claims: [] } };
    if (stage === "review") return { value: { reviews: [{ role_id, valid: true, facts: [{ index: 0, result: "supported" }] }] } };
    assert.equal(input.passages[0].text, title);
    assert.equal(input.topic, title);
    const fact = { text: source.snippet, evidence: [{ source_id: input.sources[0].source_id, quote: source.snippet }] };
    return { value: { cards: [{ role_id, facts: [fact], evaluation: { text: "适用条件尚未确定", basis_fact_indices: [0] } }] } };
  };
  for (const role of ["law_policy", "economics", "law_policy"]) {
    x.service.start("v", { role_ids: [role], with_expert: true });
    await x.service.wait("v");
    assert.equal(x.service.peek("v").expert_cards[0].role_id, role);
  }
  assert.equal(x.queries.length, 1);
  assert.deepEqual(stages, ["extract", "experts", "review", "experts", "review"]);
});

test("无关结果和镜像不入首屏，低档来源不能作为初步解读出处", async t => {
  const low = { ...source, url: "https://example.invalid/post" };
  assert.equal(rankReferences([source, low, { title: "明日天气", snippet: "北城晴天", url: "https://example.org/" }], title).length, 1);
  const x = scenario(t);
  x.search.search = async () => ({ ok: true, results: [low], notes: { fetched_at: NOW } });
  x.ai.mode = "degraded";
  x.service.start("v");
  await x.service.wait("v");
  const snapshot = x.service.peek("v");
  assert.equal(snapshot.references[0].tier, 4);
  assert.equal(snapshot.expert_notes, null);
});

test("标题、无观点对照、角色生成和复核分别限制输出，关闭思考", async () => {
  const bodies = [];
  const ai = createAI({ apiKey: "test", fetchImpl: async (_, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: false, status: 503 };
  } });
  for (const stage of ["extract", "assess", "experts", "review"]) await ai.perspective(stage, { title });
  assert.deepEqual(bodies.map(b => b.max_tokens), [400, 800, 560, 180]);
  assert.ok(bodies.every(b => b.thinking.type === "disabled"));
});
