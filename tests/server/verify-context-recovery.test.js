import test from "node:test";
import assert from "node:assert/strict";
import { bindQuote, bindStatistic, claimValues } from "../../src/core/claim-context.js";
import { yearChecks, mergeContinuations, restoreClaim } from "../../src/core/claim-resolution.js";
import { validatePlanClaims, prepareClaimSources, createAI, validateStances } from "../../src/server/ai.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createStore } from "../../src/server/store.js";

test("有符号增长率按变化方向和幅度绑定，仍要求单位、基期、报告期一致", () => {
  const subject = "2021年甲国国内生产总值(GDP)";
  const quote = subject + "按照不变价格计算为1200亿元，比上一年下降12.7%";
  const anchors = [{ kind: "entity", quote: "甲国" }, { kind: "year", quote: "2021年" }];
  for (const phrase of ["增速是负的12.7%", "增长率为-12.7%", "同比增长−12.7%", "负增长12.7%", "增长率为负百分之十二点七", "同比下降12.7%"]) {
    const claimText = "2021年甲国GDP" + phrase;
    const check = (q, stance = "support") => bindQuote({ claimText, anchors, subject, quote: q, stance, diff: "number", claimKind: "number" }).ok;
    assert.ok(check(quote), phrase);
    assert.ok(!check(quote, "contradict"), phrase);
    assert.ok(check(quote.replace("12.7", "12.9"), "contradict"), phrase);
    assert.ok(check(quote.replace("下降", "增长"), "contradict"), phrase);
    assert.ok(!check(quote.replace("下降", "增长")), phrase);
    assert.ok(!check(quote.replace("%", "个百分点")), phrase);
    assert.ok(!check(quote.replace("2021", "2020"), "contradict"), phrase);
  }
  assert.equal(claimValues("负的3.6%")[0].number, "-3.6");
  for (const claimText of ["营收同比增长率为-3%", "营收下降-3%", "营收并未下降3%"]) {
    assert.equal(bindStatistic({ claimText, text: "营收环比下降3%" }).ok, false, claimText);
  }
});

const name = "云松研究院";
const short = "云松院";
const text = "该机构在2021年和2023年两次举办研讨会";
const lines = [{ t: 3, text: name + "（简称云松院）发布了年报" }, { t: 6, text }];
const row = { text, kind: "event", query: "研讨会 2021年 2023年", question: "研讨会在哪两年举行", anchors: [
  { kind: "year", quote: "2021年" }, { kind: "entity", quote: name }, { kind: "year", quote: "2023年" },
] };
const extract = (raw, segments = lines) => validatePlanClaims(raw, prepareClaimSources({ segments }));
test("邻行机构全称和明确简称贯穿计划与立场，年份、跨段、其他人不得顶替", () => {
  const [c] = extract([row]).claims;
  assert.equal(c.context.entity, name);
  assert.deepEqual(c.context.aliases, [short]);
  assert.ok(c.plan.query.includes(name));
  assert.deepEqual(restoreClaim(c).plan, c.plan);
  const older = { ...c, plan: undefined, context: { ...c.context, entity: "2021年" } };
  assert.equal(restoreClaim(older, c.plan).context.entity, name);
  const wrong = extract([{ ...row, anchors: row.anchors.slice(0, 1) }]);
  assert.equal(wrong.claims.length, 0);
  assert.equal(wrong.deferred[0].reason, "ambiguous_entity");
  assert.equal(extract([row], [lines[0], { t: 30, text }]).claims.length, 0);
  const q = "云松院与青山院在2021年举办研讨会";
  const check = (subject) => validateStances([{ source_id: "s1", quote: q, stance: "support", subject }],
    [{ source_id: "s1", snippet: q }], { claimText: "该机构在2021年举办研讨会", claimContext: c.context,
      anchors: [name, short].map((quote) => ({ kind: "entity", quote })) })[0];
  assert.equal(check(short).stance, "support");
  assert.equal(check("青山院").stance, "irrelevant");
});

test("同一时点保留完整续句，不合并不同人物或不同时间，不拆分合计、跨期比较", () => {
  const c = extract([row]).claims[0];
  const longer = { ...c, text: text + " 结果都被取消了" };
  assert.deepEqual(mergeContinuations([c, longer]), [longer]);
  assert.equal(mergeContinuations([c, { ...longer, t: 8 }]).length, 2);
  assert.equal(mergeContinuations([c, { ...longer, context: { entity: "另一家" } }]).length, 2);
  assert.equal(yearChecks({ ...c, text: text.replace("两次", "合计两次") }).length, 0);
  assert.equal(yearChecks({ ...c, text: text + "的支出相比增长了10%" }).length, 0);
});

function setup(t, claims, search) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  store.upsertItem({ content_id: "demo", title: name, origin: "synthetic", topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  store.upsertSegments("demo", lines);
  const ai = createAI({ apiKey: "synthetic", fetchImpl: async (_url, init) => {
    const data = JSON.parse(JSON.parse(init.body).messages[1].content);
    const result = data.gap ? { action: "stop" } : { stances: data.sources.map((s) =>
      ({ source_id: s.source_id, subject: short, quote: s.snippet, stance: "support" })) };
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  } });
  const verifier = createVerifier({ store, strategy: "agent", search: { search, mode: "live" },
    ai: { ...ai, planVerification: async () => ({ claims }) } });
  return { store, verifier };
}
const found = { ok: true, results: [{ title: "研讨会记录", snippet: "云松院在2021年举办研讨会", url: "https://www.news.cn/demo" }] };
test("同一原句分年首查，单年材料不得跨年计票，分项引文随结果持久化", async (t) => {
  const queries = [];
  const { store, verifier } = setup(t, extract([row]).claims, async (q) => { queries.push(q); return found; });
  await verifier.run("demo", { trigger: "manual" });
  const [v] = store.getVerifications("demo");
  assert.equal(queries.length, 2);
  assert.ok(queries.every((q) => q.includes(name)));
  assert.ok(!queries[0].includes("2023") && !queries[1].includes("2021"));
  assert.equal(v.claim.text, text);
  assert.equal(v.assessment, "undetermined");
  assert.deepEqual(v.parts.map((p) => p.assessment), ["weak_support", "undetermined"]);
  assert.equal(v.parts[0].sources[0].fact_vote, true);
  assert.equal(verifier.peek("demo").popup, null);
});

test("旧结果从检索诊断恢复计划，临时故障重试保留邻行和原问题", async (t) => {
  const c = extract([row]).claims[0];
  let fail = true;
  const { store, verifier } = setup(t, [], async () => fail ? { ok: false, notes: { reason: "timeout" } } : found);
  store.upsertVerification({ content_id: "demo", claim_text: c.text, result: {
    claim: { ...c, plan: undefined }, search_notes: { plan: c.plan }, source_policy_version: "old" } });
  await verifier.run("demo", { trigger: "manual" });
  assert.equal(store.getVerifications("demo")[0].assessment_reason, "search_unavailable");
  fail = false;
  await verifier.run("demo", { trigger: "manual", retryFailed: true });
  const [v] = store.getVerifications("demo");
  assert.deepEqual(v.claim.plan, c.plan);
  assert.deepEqual(v.claim.context.lines, c.context.lines);
  assert.equal(v.parts[0].assessment, "weak_support");
});

test("两个独立事件各自绑定年份和动作，保留连续原句", () => {
  const text = "2020年云松研究院成立，2021年云松研究院举办年会";
  const input = { ...row, text, expression: "assertion", attitude: "endorsed", object_state: "resolved" };
  const out = extract([input], [{ t: 1, text }]);
  assert.deepEqual(out.claims.map((c) => c.text), text.split("，"));
  assert.ok(out.claims[0].plan.query.includes("成立") && !out.claims[0].plan.query.includes("举办"));
  assert.ok(out.claims[1].plan.query.includes("举办") && !out.claims[1].plan.query.includes("成立"));
});

test("人物指代和两位年份可分项核验，保留结果条件，意愿不能证明递交与被拒", () => {
  const text = "据通讯社报道 她在21年和23年两次向董事会递交辞呈 结果都被拒绝了";
  const entity = "周明远";
  const segments = [{ t: 5.01, text: "主要负责人是周明远" }, { t: 7.04, text }];
  const [claim] = extract([{ text, entity, kind: "event", query: "周明远 2021 2023 递交辞呈 董事会" }], segments).claims;
  const parts = yearChecks(claim);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].query.includes("2021") && !parts[0].query.includes("2023"));
  const check = (quote) => validateStances([{ source_id: "s1", quote, stance: "support", subject: entity }],
    [{ source_id: "s1", snippet: quote }], { claimText: parts[0].comparisonText, claimContext: parts[0].context, anchors: parts[0].plan.anchors })[0];
  assert.equal(check("周明远在2021年想要辞职").stance, "irrelevant");
  assert.equal(check("周明远在2021年向董事会递交辞呈被拒绝").stance, "support");
  assert.equal(check("周明远在2023年向董事会递交辞呈被拒绝").stance, "irrelevant");
});
