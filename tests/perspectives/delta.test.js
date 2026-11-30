import test from "node:test";
import assert from "node:assert/strict";
import { validateEvents, validateContext, validateViewpoints } from "../../src/features/perspectives/events.js";
import { NOW, setup } from "./helpers.mjs";

const entity = "甲市地铁";
const action = "调整末班车";
const date = "2026年11月18日";
const opening = `${date}，${entity}宣布${action}。`;
const claim = `我认为${entity}${action}后，应该优先服务夜班员工。`;
const duplicate = `${date}，${entity}发布了${action}的公告。`;
const followUp = `2026年11月19日，${entity}运营方回应将试行两周。`;
const link = `这是对${date}${entity}${action}的后续回应。`;
const opinion = "甲市通勤协会认为，甲市地铁调整末班车时应优先考虑换乘衔接，因为末班换乘窗口更短。";
const priorEvent = "2025年11月18日，甲市地铁宣布调整末班车。";
const recentSameYear = "2026年5月1日，甲市地铁宣布调整末班车。";
const src = (id, snippet, domain = "news.cn") => ({ source_id: id, title: `${entity}${action}`, snippet, url: `https://${domain}/${id}`, tier: 2 });
const notice = src("notice", duplicate);
const update = src("update", followUp + link, "people.com.cn");
const viewpoint = src("view", opinion, "chinanews.com.cn");
const older = src("older", priorEvent);
const sameYear = src("same-year", recentSameYear);
const seed = { title: opening, desc: "", passages: [{ id: "p0", text: opening + "\n" + claim, t_ms: 1000, end_ms: 4000 }] };
const rawEvent = { entity, action, kind: "event", qualifiers: [date], anchors: [{ from: "passage", passage_id: "p0", quote: opening }] };
const event = validateEvents({ events: [rawEvent], video_facts: [] }, seed)[0];
const item = (source, quote, novelty = "new", kind = "timeline", event_link = undefined) => ({
  kind, status: "reported", novelty, matched_event: true, evidence: [{ source_id: source.source_id, quote, event_link }],
});

test("事件身份不随定位引文改变；同主体其他日期拒绝，能回指原事件的后续保留", () => {
  const metadata = validateEvents({ events: [{ ...rawEvent, anchors: [{ from: "title", quote: opening }] }], video_facts: [] }, { ...seed, passages: [] })[0];
  assert.equal(metadata.id, event.id);
  assert.deepEqual(metadata.queries, event.queries);
  assert.equal(validateEvents({ events: [{ ...rawEvent, action: "编造的行动" }], video_facts: [] }, seed).length, 0);
  const context = validateContext({ context: [item(older, priorEvent), item(sameYear, recentSameYear), item(update, followUp, "new", "response", link)] },
    event, [older, sameYear, update], seed);
  assert.deepEqual(context.map(({ text }) => text), [followUp]);
  assert.equal(validateContext({ context: [item(update, followUp, "new", "response", "凭空回指")] }, event, [update], seed).length, 0);
});

test("过长的搜索关键词不能截掉原事件限定后继续检索", () => {
  const longEntity = "主体名称".repeat(12), longAction = "执行具体调整安排".repeat(5);
  const longTitle = `${longEntity}，${longAction}，${date}`;
  const anchored = { ...rawEvent, entity: longEntity, action: longAction, anchors: [{ from: "title", quote: longTitle }] };
  assert.deepEqual(validateEvents({ events: [anchored], video_facts: [] }, { ...seed, title: longTitle }), []);
});

test("无字幕只保留参考资料，有字幕时排除原文、复述和不确定的条目", () => {
  const identical = src("identical", opening);
  const context = { context: [item(identical, opening), item(notice, duplicate, "covered"), item(update, followUp, undefined, "response", link)] };
  delete context.context[2].novelty;
  const evidence = [identical, notice, update];
  assert.deepEqual(validateContext(context, event, evidence, seed).map((c) => c.novelty), ["covered", "covered", "uncertain"]);
  assert.deepEqual(validateContext(context, { ...event, input_basis: "metadata_only" }, evidence).map((c) => c.novelty), ["uncompared", "uncompared", "uncompared"]);
});

test("公开观点必须来自同事件、带有发言人，并且不是已讲过的观点", () => {
  const selected = { attitude: "endorsed", type: "recommendation", context_clear: true, focus: "优先服务夜班员工" };
  const raw = { speaker: "甲市通勤协会", quote: opinion, source_id: viewpoint.source_id, relation: "different_priority", novelty: "new", matched_event: true };
  const check = (v, c = selected, observed = seed) => validateViewpoints({ viewpoints: [v] }, event, c, [viewpoint], observed);
  assert.equal(check(raw)[0].speaker, "甲市通勤协会");
  assert.equal(check({ ...raw, speaker: "另一机构" }).length, 0);
  assert.equal(check({ ...raw, quote: raw.quote + "编造的句子" }).length, 0);
  assert.equal(check({ ...raw, novelty: "covered" }).length, 0);
  assert.equal(check(raw, { ...selected, attitude: "quoted" }).length, 0);
  assert.equal(check(raw, selected, { ...seed, facts: [{ quote: opinion }] }).length, 0);
});

test("单事件补充、观点定向检索和专家共用证据；后播内容重新分类但不重搜", async (t) => {
  const x = setup(t);
  x.store.patchItem("c1", { title: opening });
  x.store.upsertSegments("c1", [{ t: 10, t_end: 14, text: opening }, { t: 18, t_end: 20, text: claim }]);
  x.search.search = async (q) => {
    x.queries.push(q);
    return { ok: true, results: q.includes("各方观点") ? [viewpoint] : [notice, update], notes: { requests: 1, fetched_at: NOW } };
  };
  x.ai.perspective = async (stage, pack, opts) => {
    x.calls.push({ stage, pack });
    if (stage === "extract") {
      const p = pack.passages.find((p) => p.text.includes(opening));
      const c = pack.passages.find((p) => p.text.includes(claim));
      return { value: { events: [{ ...rawEvent, anchors: [{ ...rawEvent.anchors[0], passage_id: p.id }] }],
        video_facts: [{ quote: opening, passage_id: p.id, attitude: "described" }, { quote: "没有说过的内容", passage_id: p.id, attitude: "described" }],
        claims: [{ quote: claim, passage_id: c.id, entity, focus: "优先服务夜班员工", attitude: "endorsed", context_clear: true, type: "recommendation" }] } };
    }
    if (stage === "assess") {
      const source = (text) => pack.sources.find((s) => s.snippet.includes(text));
      return { value: { context: [item(source(duplicate), duplicate, "covered"), item(source(followUp), followUp, "new", "response", link)],
        viewpoints: [{ speaker: "甲市通勤协会", quote: opinion, source_id: source(opinion).source_id, relation: "different_priority", novelty: "new", matched_event: true }] } };
    }
    const role_id = opts.roles[0];
    if (stage === "experts") return { value: { cards: [{ role_id, facts: [{ text: "运营方宣布试行两周", evidence: [{ source_id: pack.sources.find((s) => s.snippet === followUp).source_id, quote: followUp }] }],
      evaluation: { text: role_id === "engineering" ? "试行要验证实际换乘窗口" : "试行要比较成本由谁承担", basis_fact_indices: [0] } }] } };
    return { value: { reviews: [{ role_id, valid: true, facts: [{ index: 0, result: "supported" }] }] } };
  };
  x.service.start("c1", { role_ids: ["engineering"], with_expert: true });
  await x.service.wait("c1");
  const first = x.service.peek("c1");
  assert.equal(first.context.filter((c) => c.novelty === "new")[0].text, followUp);
  assert.deepEqual(first.video_facts.map((f) => f.quote), [opening]);
  assert.equal(first.viewpoints[0].quote, opinion);
  assert.equal(first.viewpoint_status, "complete");
  assert.deepEqual(x.calls.find((c) => c.stage === "assess").pack.observed.facts.map((f) => f.quote), [opening]);
  assert.match(x.queries[2], /优先服务夜班员工 各方观点/);
  assert.match(first.expert_cards[0].evaluation.text, /换乘窗口/);
  x.service.start("c1", { scope: "experts", run_id: first.run_id, role_ids: ["economics"] });
  await x.service.wait("c1");
  assert.match(x.service.peek("c1").expert_cards[0].evaluation.text, /成本/);
  const expertInputs = x.calls.filter((c) => c.stage === "experts");
  assert.deepEqual(expertInputs[0].pack.sources, expertInputs[1].pack.sources);
  assert.ok(expertInputs[0].pack.sources.some((s) => s.snippet === duplicate), "视频已述的外部证据仍可供专家使用");

  x.store.upsertSegments("c1", [{ t: 22, t_end: 23, text: followUp }]);
  assert.equal(x.service.peek("c1").context.filter((c) => c.novelty === "new").length, 0, "完全相同的字幕可立即从补充里移除");
  x.service.start("c1", { force: true });
  await x.service.wait("c1");
  const second = x.service.peek("c1");
  assert.equal(second.context.filter((c) => c.novelty === "new").length, 0);
  assert.equal(second.requests.search, 0);
  assert.equal(x.queries.length, 3);
});
