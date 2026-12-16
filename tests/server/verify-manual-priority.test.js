import test from "node:test";
import assert from "node:assert/strict";
import { createAI, prepareClaimSources, validatePlanClaims } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { VERIFY } from "../../src/core/constants.js";

const entity = "青竹研究院";
const old = "该机构在2020年正式对外开放";
const lines = [entity + "开始筹建", "当时还有一段插曲", "接着到了下一阶段", "后来有了进展", old]
  .map((text, i) => ({ text, t: 1 + 2 * i }));
const claims = Array.from({ length: 20 }, (_, i) => {
  const text = "第" + (i + 1) + "号场馆正式对外开放";
  return { text, kind: "event", query: text };
});

function setup(t, segments, respond) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  store.upsertItem({ content_id: "sample", title: "合成场馆资料", origin: "synthetic",
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  store.upsertSegments("sample", segments);
  const ai = createAI({ apiKey: "synthetic", fetchImpl: async (_, init) => {
    const messages = JSON.parse(init.body).messages;
    const result = respond(JSON.parse(messages[1].content));
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  } });
  const searches = [];
  const verifier = createVerifier({ store, ai, strategy: "agent", manualLimit: VERIFY.manualTestLimit,
    search: { mode: "live", async search(query) {
      searches.push(query);
      return { ok: true, results: [{ title: "场馆报道", snippet: query + "对外开放", url: "https://www.news.cn/demo" }] };
    } } });
  return { verifier, store, searches };
}

test("未再次抽到旧句也会单独找回前第四行的主体，先核旧句再核新内容", async (t) => {
  const segments = [...lines, { t: 12, text: claims[0].text }];
  const { verifier, store, searches } = setup(t, segments, (input) => {
    if (input.lines) return { entity };
    if (input.passages) return { claims: [claims[0]] };
    return input.gap ? { action: "stop" } : { stances: [] };
  });
  const claim = { text: old, kind: "event", query: "2020年 开放", t: 9, context: { entity: null, lines: lines.slice(1) } };
  store.upsertVerification({ content_id: "sample", claim_text: old, claim_t: 9,
    result: { claim, source_policy_version: "old" } });
  const result = await verifier.run("sample", { trigger: "manual" });
  assert.equal(result.last_round.checked, 2);
  assert.ok(searches[0].includes(entity));
  assert.equal(searches[1], claims[0].text);
  const updated = result.verifications.find((v) => v.claim.text === old);
  assert.equal(updated.needs_reverification, false);
  assert.equal(updated.claim.context.entity, entity);
  assert.ok(updated.claim.plan.anchors.some((a) => a.quote === entity));
});

test("新断言也能回看更远的前文，跳播断点和超时前文不提供主体", () => {
  const check = (segments) => validatePlanClaims([{ text: old, kind: "event", entity, query: entity + " 开放" }],
    prepareClaimSources({ segments })).claims.length;
  assert.equal(check(lines), 1);
  assert.equal(check(lines.map((l, i) => i ? { ...l, t: l.t + 15 } : l)), 0);
  const spaced = Array.from({ length: 8 }, (_, i) => ({ t: i * 10, text: i === 0 ? entity : i === 7 ? old : "片段" + i }));
  assert.equal(check(spaced), 0);
  assert.equal(check(Array.from({ length: 22 }, (_, i) => ({ t: i + 1, text: i === 0 ? entity : i === 21 ? old : "片段" + i }))), 0);
});

test("手动批次能从抽取经筛选到实际检索和判断二十条", async (t) => {
  const judged = [];
  const { verifier, searches } = setup(t, claims.map((c, i) => ({ text: c.text, t: i + 1 })), (input) => {
    if (input.passages) return { claims };
    if (input.candidates) return { picked: input.candidates.map(({ i }) => ({ i })) };
    if (input.gap) return { action: "stop" };
    judged.push(input.claim);
    return { stances: [] };
  });
  const r = await verifier.run("sample", { trigger: "manual" });
  assert.equal(r.last_round.checked, 20);
  assert.equal(searches.length, 20);
  assert.equal(judged.length, 20);
  assert.equal(judged.at(-1), claims.at(-1).text);
  assert.equal(r.last_round.errors.length, 0);
});

test("超过二十条的旧结果先跑满一批，下一批继续，自动模式仍按三条调度", async (t) => {
  const { verifier, store, searches } = setup(t, lines, (input) => input.passages ? { claims: [] }
    : input.gap ? { action: "stop" } : { stances: [] });
  for (let i = 0; i < 24; i++) {
    const text = "合成场馆编号" + i + "正式开放";
    store.upsertVerification({ content_id: "sample", claim_text: text, claim_t: i,
      result: { claim: { text, kind: "event", t: i, query: text }, source_policy_version: "old" } });
  }
  const batch = await verifier.run("sample", { trigger: "manual" });
  assert.equal(batch.last_round.checked, 20);
  assert.equal(batch.last_round.processed_input_keys.length, 0);
  assert.equal(batch.verifications.filter((v) => v.needs_reverification).length, 4);
  const auto = await verifier.run("sample", { trigger: "auto" });
  assert.equal(auto.last_round.checked, 3);
  const last = await verifier.run("sample", { trigger: "manual" });
  assert.equal(last.last_round.checked, 1);
  assert.equal(new Set(searches).size, 24);
});
