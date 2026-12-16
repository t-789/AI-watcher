import test from "node:test";
import assert from "node:assert/strict";
import { mergeContinuations, restoreClaim } from "../../src/core/claim-resolution.js";
import { bindQuote } from "../../src/core/claim-context.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { createAI, prepareClaimSources, validatePlanClaims, validateStances } from "../../src/server/ai.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createStore } from "../../src/server/store.js";

const date = "2022年2月24日";
const text = date + "俄乌战争全面爆发";
const extract = (entry, lines = [{ t: 1, text: entry.text }]) =>
  validatePlanClaims([{ kind: "event", ...entry }], prepareClaimSources({ segments: lines })).claims[0];

function judge(claim, quote, stance = "support", subject) {
  return validateStances([{ source_id: "s1", stance, subject, quote }], [{ source_id: "s1", snippet: quote }],
    { claimText: claim.text, claimContext: claim.context, claimKind: claim.kind, anchors: claim.plan?.anchors })[0];
}

test("同句的三种抽取和旧记录重核都保留原文，检索对象和日期一致", () => {
  for (const entity of [date, null, "俄乌战争全面爆发"]) {
    const anchors = entity ? [{ kind: "entity", quote: entity }] : [];
    const c = extract({ text, entity, anchors });
    const old = restoreClaim({ text, kind: "time", context: { entity } }, { anchors });
    for (const claim of [c, old]) {
      assert.equal(claim.context.entity, "俄乌战争");
      assert.equal(claim.context.event.action, "全面爆发");
      assert.equal(claim.plan.query, "俄乌战争 2022年2月24日 全面爆发");
      assert.equal(claim.text, text);
      assert.equal(judge(claim, "俄乌战争于2022年2月24日全面爆发", "support", "俄乌战争").stance, "support");
    }
    assert.ok(bindQuote({ claimText: text, anchors, quote: "俄乌战争于2022年2月24日全面爆发", subject: "俄乌战争" }).ok);
  }
});

test("同一阶段允许近义表述，起点、相邻分句、否定和时间精度不足均不计票", () => {
  const claim = extract({ text });
  const alias = judge(claim, "俄乌冲突于2022年2月24日全面升级");
  assert.equal(alias.subject, "俄乌冲突");
  assert.equal(alias.stance, "support");
  for (const quote of [
    "俄乌冲突于2014年爆发", "俄乌战争于2022年2月24日爆发", "俄乌战争于2022年2月24日并未全面爆发",
    "俄乌战争于2022年全面爆发", "俄乌战争于2022年2月24日持续，其他冲突全面爆发",
    "俄乌战争继续。2022年2月24日其他战争全面爆发", "俄乌战争消息。2022年2月24日，全面爆发",
    "俄乌战争于2022年2月24日局部升级", "2022年2月24日俄乌战争全面爆发周年纪念",
  ]) {
    for (const stance of ["support", "contradict"]) {
      assert.equal(judge(claim, quote, stance).stance, "irrelevant", quote);
      const result = aggregateFactVerification({ claim, judged: [{ quote, stance, tier: 2, fact_source: { tier: 2 }, url: "https://example.org" }] });
      assert.equal(result.assessment, "undetermined", quote);
    }
  }
});

test("未枚举的谓语按不同语序逐字定位，不能调换日期、主体、宾语或阶段", () => {
  for (const [name, action] of [["云海剧院", "加演夜场"], ["青石邮局", "换发纪念戳"], ["山南水库", "下调汛限水位"]]) {
    const claim = extract({ text: name + "于" + date + action });
    const reverse = extract({ text: date + "，" + name + action, action });
    assert.equal(reverse.context.entity, name);
    assert.equal(judge(claim, reverse.text).stance, "support");
    assert.equal(judge(reverse, claim.text).stance, "support");
    assert.equal(judge(claim, name + "于二〇二二年二月二十四日" + action).stance, "support");
    assert.equal(judge(claim, name + "于2022年2月25日" + action, "contradict").stance, "contradict");
    assert.equal(judge(claim, name + "于当地时间2022年2月25日" + action, "contradict").stance, "irrelevant");
    for (const other of ["另一个机构于" + date + action, name + "于" + date + "宣布" + action,
      name + "于" + date + action.slice(0, 2) + "其他项目", name + "于" + date + "举行仪式，次日" + action]) {
      assert.equal(judge(claim, other).stance, "irrelevant", other);
    }
    const different = { ...claim, text: claim.text.replace("24日", "25日") };
    const qualified = { ...claim, context: { ...claim.context, qualifiers: ["市区范围"] } };
    const reported = { ...claim, semantic: { expression: "reported" } };
    assert.deepEqual(mergeContinuations([claim, { ...reverse, t: 90 }, different, qualified, reported]),
      [claim, different, qualified, reported]);
  }
});

test("重核降级保留最近一对证据，跨轮复述只查一次，重新支持不引用历史票", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = "demo";
  const first = extract({ text });
  const next = extract({ text: "俄乌战争于2022年2月24日全面爆发" });
  store.upsertItem({ content_id: id, title: text, origin: "synthetic", topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  store.upsertSegments(id, [{ t: 1, text }]);
  let quote = next.text;
  let count = 0;
  let claims = [first, next];
  const ai = createAI({ apiKey: "synthetic", fetchImpl: async (_url, init) => {
    const data = JSON.parse(JSON.parse(init.body).messages[1].content);
    const result = data.gap ? { action: "stop" } : { stances: data.sources.map((s) =>
      ({ source_id: s.source_id, quote: s.snippet, subject: "俄乌战争", stance: "support" })) };
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  } });
  const verifier = createVerifier({ store, strategy: "agent", ai: { ...ai, planVerification: async () => ({ claims }) },
    search: { mode: "live", async search() {
      count++;
      return { ok: true, results: [{ title: "事件时间线", snippet: quote, url: "https://www.news.cn/demo" }] };
    } } });
  const run = (force) => verifier.run(id, { trigger: "manual", force });
  await run(false);
  assert.equal(store.getVerifications(id)[0].assessment, "weak_support");
  claims = [next];
  await run(false);
  assert.equal(count, 1);
  quote = "俄乌战争于2022年2月24日持续";
  await run(true);
  const [current] = verifier.peek(id).verifications;
  assert.equal(current.assessment, "undetermined");
  assert.equal(current.last_downgrade.before.sources[0].quote, next.text);
  assert.equal(current.last_downgrade.before.sources[0].fact_vote, true);
  assert.equal(current.last_downgrade.after.sources[0].rejected_quote, quote);
  assert.equal(current.last_downgrade.after.sources[0].downgraded, "event_date_mismatch");
  assert.equal(current.last_downgrade.after.sources[0].fact_vote, false);
  quote = next.text;
  await run(true);
  const peek = verifier.peek(id);
  assert.equal(peek.verifications.length, 1);
  assert.equal(peek.verifications[0].assessment, "weak_support");
  assert.deepEqual(peek.verifications[0].last_downgrade, current.last_downgrade);
});

test("近义阶段只能补充支持，不能自动合并或用来判错。明确简称可用在任意领域", () => {
  const claim = extract({ text });
  const other = extract({ text: "俄乌冲突于2022年2月24日全面升级" });
  assert.equal(mergeContinuations([claim, other]).length, 2);
  assert.equal(judge(claim, other.text.replace("24日", "25日"), "contradict").stance, "irrelevant");
  assert.equal(judge(claim, "俄乌战争于2022年2月24日全面爆发，俄乌战争于2022年2月25日全面爆发").stance, "irrelevant");
  const entry = { text: "云海大剧院于2023年9月1日加演夜场" };
  const named = extract(entry, [{ t: 1, text: "云海大剧院（简称云剧）" }, { t: 2, text: entry.text }]);
  assert.equal(judge(named, "云剧于2023年9月1日加演夜场").stance, "support");
  assert.equal(judge(extract(entry), "云剧于2023年9月1日加演夜场").stance, "irrelevant");
});
