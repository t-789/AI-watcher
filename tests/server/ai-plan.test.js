import test from "node:test";
import assert from "node:assert/strict";
import { createAI, planCacheKey, prepareClaimSources, validatePlanClaims } from "../../src/server/ai.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return ok(payload);
  };
  fn.calls = calls;
  return fn;
}

const SEGMENTS = [
  { t: 10, text: "下面说甲牌X2标准版" },
  { t: 12, text: "它最高支持65W充电" },
];
const INPUT = { title: "甲牌X2评测", desc: "充电实测", comments: [], segments: SEGMENTS };

test("planVerification：问题、锚点、查询逐字段回填；锚点来源由服务端核对", async () => {
  const fetchImpl = recordingFetch({ claims: [{
    text: "它最高支持65W充电", kind: "number", is_opinion: false,
    question: "甲牌X2标准版有线充电最高功率是多少", query: "甲牌X2标准版 充电功率 官方参数",
    evidence_needed: "官方参数", anchors: [{ quote: "甲牌X2标准版", kind: "model" }, { quote: "65W", kind: "unit" }],
  }], deferred: [] });
  const ai = createAI({ apiKey: "test", fetchImpl, cachePath: null });
  const out = await ai.planVerification(INPUT);
  assert.equal(out.degraded, false);
  assert.equal(out.plan_version, "1");
  assert.equal(out.claims.length, 1);
  const plan = out.claims[0].plan;
  assert.equal(plan.question, "甲牌X2标准版有线充电最高功率是多少");
  assert.equal(plan.query, "甲牌X2标准版 充电功率 官方参数");
  assert.equal(plan.query_source, "model");
  assert.deepEqual(plan.anchors.map((a) => [a.quote, a.kind, a.from, a.i]), [["甲牌X2标准版", "model", "line", 0], ["65W", "unit", "claim", null]]);
  // 旧字段保持不变：legacy 消费者照旧读 claim.query（确定性去重查询），agent 用 plan.query
  assert.match(out.claims[0].query, /甲牌X2标准版/);
});

test("planVerification：模型查询不合法时用确定性旧查询兜底并记下来源", async () => {
  const fetchImpl = recordingFetch({ claims: [{
    text: "它最高支持65W充电", kind: "number", query: "甲牌X2 65W 充电功率", anchors: [{ quote: "甲牌X2标准版", kind: "model" }],
  }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const plan = (await ai.planVerification(INPUT)).claims[0].plan;
  assert.equal(plan.query_source, "fallback");
  assert.equal(plan.problem, "lost_anchor");
  assert.match(plan.query, /65W/);
});

test("planVerification：指代不明进 deferred，而不是像 legacy 那样静默丢弃", async () => {
  const fetchImpl = recordingFetch({ claims: [
    { text: "它最高支持65W充电", kind: "number", query: "65W 充电" },
    { text: "下面说甲牌X2标准版", kind: "event", query: "甲牌X2标准版" },
  ], deferred: [{ quote: "下面说甲牌X2标准版", reason: "missing_condition", missing: "型号版本" }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const out = await ai.planVerification(INPUT);
  // 型号里带数字（X2）= 可检索的锚点，所以这条照旧进检索；指代不明的那条才进 deferred
  assert.deepEqual(out.claims.map((c) => c.text), ["下面说甲牌X2标准版"]);
  assert.equal(out.deferred[0].quote, "下面说甲牌X2标准版");
  assert.equal(out.deferred[0].reason, "missing_condition");
  assert.ok(out.deferred.some((d) => d.quote === "它最高支持65W充电" && d.reason === "ambiguous_entity"));
  assert.equal(out.deferred.length, 2);
});

test("planVerification：无 key 如实降级，不写缓存、不冒充没有断言", async () => {
  const dir = tempDir();
  try {
    const ai = createAI({ apiKey: "", fetchImpl: recordingFetch({}), cachePath: dir + "/cache.jsonl" });
    const out = await ai.planVerification(INPUT);
    assert.equal(out.degraded, true);
    assert.deepEqual(out.claims, []);
    assert.equal(ai.cacheSize(), 0);
  } finally { cleanup(dir); }
});

test("planVerification：同一输入第二次走缓存；计划缓存键与 legacy 抽取不同", async () => {
  const fetchImpl = recordingFetch({ claims: [{ text: "它最高支持65W充电", kind: "number", query: "甲牌X2 65W", anchors: [] }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const first = await ai.planVerification(INPUT);
  assert.equal(first.cached, false);
  const second = await ai.planVerification(INPUT);
  assert.equal(second.cached, true);
  assert.equal(fetchImpl.calls.length, 1);
  const sources = prepareClaimSources(INPUT);
  assert.match(planCacheKey(sources), /^[0-9a-f]{40}$/);
});

test("refineSearchPlan：只接受保留锚点的新查询；非法动作降级为 stop", async () => {
  const claim = { text: "它最高支持65W充电", kind: "number", context: { entity: "甲牌X2标准版" } };
  const plan = { question: "甲牌X2标准版充电功率", evidence_needed: "官方参数", anchors: [{ quote: "甲牌X2标准版", kind: "model" }], query: "甲牌X2标准版 充电功率" };
  const base = { claim, plan, gap: "no_sources", asked: ["甲牌X2标准版 充电功率"], sources: [{ source_id: "s1", title: "t", snippet: "s", site: "x", stance: "irrelevant" }] };

  const dup = createAI({ apiKey: "test", fetchImpl: recordingFetch({ action: "search", query: "甲牌X2标准版 充电功率", reason: "再查一次" }) });
  assert.deepEqual((await dup.refineSearchPlan(base)).action, "stop");

  const lost = createAI({ apiKey: "test", fetchImpl: recordingFetch({ action: "search", query: "充电功率 65W", reason: "x" }) });
  const lostOut = await lost.refineSearchPlan(base);
  assert.deepEqual([lostOut.action, lostOut.reason], ["stop", "lost_anchor"]);

  const good = createAI({ apiKey: "test", fetchImpl: recordingFetch({ action: "search", query: "甲牌X2标准版 有线充电 最高功率", reason: "换措辞" }) });
  const goodOut = await good.refineSearchPlan(base);
  assert.deepEqual([goodOut.action, goodOut.query], ["search", "甲牌X2标准版 有线充电 最高功率"]);

  const stop = createAI({ apiKey: "test", fetchImpl: recordingFetch({ action: "stop", query: "", reason: "没有更好的查询" }) });
  assert.deepEqual((await stop.refineSearchPlan(base)).action, "stop");
});

test("refineSearchPlan：请求失败如实降级，不冒充模型选择停止", async () => {
  const ai = createAI({ apiKey: "test", fetchImpl: async () => { throw new Error("network"); } });
  const out = await ai.refineSearchPlan({ claim: { text: "x" }, plan: {}, gap: "no_sources", asked: ["q"], sources: [] });
  assert.equal(out.degraded, true);
  assert.equal(out.action, "stop");
  assert.equal(ai.cacheSize(), 0);
});

test("validatePlanClaims：缺主语裸指标片段无有效实体锚点进 deferred，带具体局部实体锚点放行", () => {
  const sources = prepareClaimSources({
    title: "二〇二五年科技经费公报",
    desc: "",
    comments: [],
    segments: [
      { t: 56.5, text: "规模以上高技术制造业研发经费八千四百三十点七亿元" },
      { t: 59.9, text: "投入强度是百分之三点三八" },
    ],
  });
  const bareOnly = validatePlanClaims([
    {
      text: "投入强度是百分之三点三八",
      kind: "number",
      question: "投入强度是多少",
      query: "投入强度 3.38%",
      anchors: [{ quote: "投入强度", kind: "entity" }],
    },
  ], sources, []);
  assert.equal(bareOnly.claims.length, 0);
  assert.equal(bareOnly.dropped.subjectless_fragment, 1);
  assert.ok(bareOnly.deferred.some((d) => d.quote === "投入强度是百分之三点三八" && d.reason === "ambiguous_entity"));

  const resolved = validatePlanClaims([
    {
      text: "投入强度是百分之三点三八",
      kind: "number",
      question: "规模以上高技术制造业研发经费投入强度是多少",
      query: "规模以上高技术制造业研发经费 投入强度 3.38%",
      anchors: [{ quote: "规模以上高技术制造业研发经费", kind: "entity" }],
    },
  ], sources, []);
  assert.equal(resolved.claims.length, 1);
  assert.equal(resolved.claims[0].context.entity, "规模以上高技术制造业研发经费");
  assert.equal(resolved.claims[0].context.entity_source, "local");
});
