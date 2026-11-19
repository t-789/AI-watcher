import test from "node:test";
import assert from "node:assert/strict";
import { makePassages, validateClaims, selectSources, validateRelations, aggregate, validateCards, reviewedCards } from "../../src/features/perspectives/core.js";
import { registrableDomain } from "../../src/server/search.js";
import { ROLES, chooseRoles } from "../../src/features/perspectives/roles.js";
import { promptFor } from "../../src/features/perspectives/prompts.js";
import { rankRelated } from "../../src/features/perspectives/related.js";
import { QUOTE, extraction, results, relations } from "./helpers.mjs";
const passages = makePassages([{ t: 1, t_end: 3, text: QUOTE }]).passages;
const claim = validateClaims(extraction, passages)[0];
const sources = selectSources(results, claim, registrableDomain);
const judged = validateRelations(relations(sources), claim, sources);

test("字幕秒制正确转换，采集缺口不拼接，裁剪披露", () => {
  assert.equal(passages[0].t_ms, 1000);
  const w = makePassages([{ t: 0, text: "前句" }, { t: 30, text: "后句" }]);
  assert.equal(w.passages.length, 2); assert.equal(w.gaps, true);
  assert.equal(makePassages([{ t: 0, text: "字".repeat(1200) }]).truncated, true);
});
test("发明原句、评论归属、非法类型与无锚点查询不能通过", () => {
  assert.equal(validateClaims({ claims: [{ ...extraction.claims[0], quote: "不存在的主张" }] }, passages).length, 0);
  const c = validateClaims({ claims: [{ ...extraction.claims[0], queries: ["负面新闻", "https://example.com/星河电脑"] }] }, passages)[0];
  assert.deepEqual(c.queries, []);
  assert.equal(validateClaims({ claims: [{ ...extraction.claims[0], type: "truth" }] }, passages).length, 0);
});
test("同站、相似转载与相同原报告不能算独立来源", () => {
  assert.equal(selectSources([results[0], { ...results[1], url: "https://sub.nature.com/other" }], claim, registrableDomain).length, 1);
  assert.equal(selectSources(results.map((s) => ({ ...s, snippet: s.snippet + "《电脑使用报告2026》" })), claim, registrableDomain).length, 1);
});
test("严格局限必须同时有原句范围、条件、独立来源及充分上下文", () => {
  assert.equal(aggregate(claim, judged, sources).assessment, "limited_scope");
  for (const patch of [{ qualified: true }, { type: "value" }, { attitude: "quoted" }, { scope: "bounded" }, { context_clear: false }]) {
    assert.notEqual(aggregate({ ...claim, ...patch }, judged, sources).assessment, "limited_scope");
  }
  for (const opts of [{ complete: false }, { contextGaps: true }]) assert.notEqual(aggregate(claim, judged, sources, opts).assessment, "limited_scope");
  assert.notEqual(aggregate(claim, judged.slice(0, 1), sources).assessment, "limited_scope");
  assert.deepEqual(aggregate(claim, judged.toReversed(), sources.toReversed()), aggregate(claim, judged, sources));
});
test("无证据、未知关系、漏评不能报告没有局限", () => {
  assert.equal(aggregate(claim, [], []).assessment, "insufficient_evidence");
  assert.equal(aggregate(claim, [{ relation: "unclear" }], sources).assessment, "insufficient_evidence");
});
test("厂商自述不满足严格局限独立来源要求", () => {
  assert.notEqual(aggregate(claim, judged, sources.map((s) => ({ ...s, interested: true }))).assessment, "limited_scope");
});
test("非法引文、错对象和错条件不能支持局限", () => {
  for (const patch of [{ quote: "模型编造的引文" }, { matched_entity: false }, { matched_conditions: false }]) {
    const out = validateRelations({ relations: relations(sources).relations.map((r) => ({ ...r, ...patch })) }, claim, sources);
    assert.ok(out.every((r) => r.relation === "unclear"));
  }
});
test("专业卡不能引用外来 id，复核必须覆盖全部事实", () => {
  const raw = { cards: [{ role_id: "engineering", focus: "测试条件", facts: [{ text: "测试只覆盖部分任务", evidence: [{ source_id: "s1", quote: sources[0].snippet }] }], analysis: [] }] };
  const cards = validateCards(raw, ["engineering"], sources); assert.equal(cards.length, 1);
  assert.equal(reviewedCards(cards, { reviews: [{ role_id: "engineering", valid: true, facts: [] }] }).length, 0);
  assert.equal(reviewedCards(cards, { reviews: [{ role_id: "engineering", valid: true, facts: [{ index: 0, result: "supported" }] }] }).length, 1);
  raw.cards[0].facts[0].evidence[0].source_id = "invented";
  assert.deepEqual(validateCards(raw, ["engineering"], sources), []);
});
test("八个版本化角色模板存在，非法角色不进入提示词", () => {
  assert.equal(Object.keys(ROLES).length, 8);
  for (const role of Object.keys(ROLES)) assert.ok(promptFor("experts", [role]).includes(ROLES[role].instructions));
  assert.deepEqual(chooseRoles([{ t: "tech" }], ["invented"]), ["engineering", "economics"]);
  assert.throws(() => promptFor("invented"));
});
test("本地推荐只取已记录未观看的同主题内容，不伪造其他立场", () => {
  const anchor = { content_id: "a", topics: [{ t: "tech", w: 1 }] };
  const items = ["b", "c"].map((id) => ({ content_id: id, title: id, url: "https://bilibili.com/video/" + id, topics: anchor.topics }));
  const exposures = items.map((i) => ({ content_id: i.content_id, page_context: "video_related" }));
  assert.deepEqual(rankRelated(anchor, items, exposures, [{ content_id: "b", action_type: "watch" }]).map((i) => i.content_id), ["c"]);
});
