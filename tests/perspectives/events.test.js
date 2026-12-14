import test from "node:test";
import assert from "node:assert/strict";
import { validateEvents, validateContext, summarizeContext } from "../../src/features/perspectives/events.js";
import { validateCards } from "../../src/features/perspectives/core.js";
import { setup, extraction, NOW, relations } from "./helpers.mjs";
const TEXT = "2026年11月18日，星河公司宣布调整夜班安排，员工代表表示正在沟通。";
const input = { title: "星河公司夜班安排调整", desc: "", passages: [{ id: "p0", text: TEXT, t_ms: 0 }] };
const eventRaw = { entity: "星河公司", kind: "event", qualifiers: ["夜班"], anchors: [{ from: "passage", passage_id: "p0", quote: TEXT }], queries: ["星河公司 夜班 背景经过", "星河公司 夜班 员工回应后续"] };
const event = validateEvents({ events: [eventRaw] }, input)[0];
const sourceResults = [
  { url: "https://news.cn/synthetic-shift", title: "星河公司夜班安排公告", snippet: "2026年11月18日，星河公司公告夜班安排将在协商后实施。" },
  { url: "https://people.com.cn/synthetic-shift", title: "星河公司夜班沟通进展", snippet: "2026年11月19日，星河公司员工代表就夜班安排提交反馈，协商仍在进行。" },
];
const sources = sourceResults.map((s, i) => ({ ...s, source_id: "s" + i, tier: 2, published_at: "2026-11-20" }));
const contextRaw = { context: sources.map((s, i) => ({ kind: i ? "response" : "timeline", status: "party_statement", matched_event: true,
  time: i ? null : "2026年11月18日", evidence: [{ source_id: s.source_id, quote: s.snippet }] })) };
function eventSetup(t) {
  const x = setup(t);
  x.store.upsertItem({ content_id: "event", platform: "bilibili", canonical_key: "event", title: input.title, topics: [{ t: "news", w: 1 }], origin: "synthetic" });
  x.store.upsertSegments("event", [{ t: 0, t_end: 8, text: TEXT }]);
  x.ai.perspective = async (stage, pack, opts) => {
    x.calls.push({ stage, input: pack, opts });
    if (stage === "extract") return { value: { events: [eventRaw], claims: [] } };
    if (stage === "assess") return { value: { context: pack.sources.map((s) => ({ kind: "response", status: "party_statement", matched_event: true,
      evidence: [{ source_id: s.source_id, quote: s.snippet }] })), relations: [] } };
    if (stage === "experts") return { value: { cards: opts.roles.map((role_id) => ({ role_id, focus: "协商与影响", facts: [{ text: "报道提及协商尚在进行", evidence: [{ source_id: pack.sources[0].source_id, quote: pack.sources[0].snippet }] }],
      analysis: [{ text: "实际影响需要结合最终安排判断", basis_fact_indices: [0], assumptions: ["安排尚未明确实施"] }],
      evaluation: { text: "目前宜保留对最终效果的判断，并关注受影响人员的参与。", basis_fact_indices: [0], value_premises: ["重视程序参与"], assumptions: ["协商尚未完成"] } })) } };
    return { value: { reviews: pack.cards.map((c) => ({ role_id: c.role_id, valid: true, facts: [{ index: 0, result: "supported" }] })) } };
  };
  x.search.search = async (q, opts) => { x.queries.push({ q, opts }); return { ok: true, results: sourceResults, notes: { requests: 1, fetched_at: NOW } }; };
  return x;
}
test("没有作者观点仍可定位事件，查询坏了从已定位身份构造中性查询", () => {
  assert.equal(event.anchors[0].quote, TEXT);
  assert.equal(validateEvents({ events: [{ ...eventRaw, entity: "未出现的公司" }] }, input).length, 0);
  assert.equal(validateEvents({ events: [{ ...eventRaw, anchors: [{ from: "passage", passage_id: "p0", quote: "编造事件原句" }] }] }, input).length, 0);
  const repaired = validateEvents({ events: [{ ...eventRaw, queries: ["星河公司 https://example.com", "另一家公司夜班"] }] }, input)[0];
  assert.deepEqual(repaired.queries, ["星河公司 夜班 背景 经过", "星河公司 夜班 各方回应 后续"]);
});
test("标题可定位主题但披露没有字幕，泛指身份拒绝", () => {
  const titleOnly = validateEvents({ events: [{ ...eventRaw, anchors: [{ from: "title", quote: input.title }] }] }, { ...input, passages: [] })[0];
  assert.equal(titleOnly.input_basis, "metadata_only");
  assert.equal(validateEvents({ events: [{ ...eventRaw, entity: "这件事" }] }, input).length, 0);
});
test("事件补充拒绝同主体其他事件、伪造引文和低档来源，不把概括写成事实", () => {
  const valid = validateContext(contextRaw, event, sources);
  assert.equal(valid.length, 2); assert.equal(valid[0].text, sources[0].snippet); assert.equal(valid[0].at, "2026-11-18");
  const c = contextRaw.context[0];
  for (const patch of [{ matched_event: false }, { evidence: [{ source_id: "invented", quote: sources[0].snippet }] }, { evidence: [{ source_id: "s0", quote: "编造的具体情况" }] }]) {
    assert.equal(validateContext({ context: [{ ...c, ...patch }] }, event, sources).length, 0);
  }
  assert.equal(validateContext({ context: [c] }, event, [{ ...sources[0], snippet: "星河公司去年调整了食堂菜单。", title: "星河公司食堂" }]).length, 0);
  assert.equal(validateContext(contextRaw, event, sources.map((s) => ({ ...s, tier: 4 }))).length, 0);
});
test("事件日期不能挪用发布日期，无日期或非法日期如实保留未知，时间线按明确日期排序", () => {
  const c = contextRaw.context[0];
  const noDate = validateContext({ context: [{ ...c, time: "2026-11-20" }] }, event, sources)[0];
  assert.equal(noDate.at, null);
  const dated = validateContext({ context: [
    { ...c, evidence: [{ source_id: "s1", quote: sources[1].snippet }], time: "2026年11月19日" }, c,
  ] }, event, sources);
  assert.deepEqual(dated.map((c) => c.at), ["2026-11-18", "2026-11-19"]);
  const invalid = { ...sources[0], snippet: "2026年02月31日，星河公司讨论夜班安排。" };
  assert.equal(validateContext({ context: [{ ...c, time: "2026年02月31日", evidence: [{ source_id: "s0", quote: invalid.snippet }] }] }, event, [invalid])[0].at, null);
});
test("事件后续只写回应日期也可补充，不要求重复首发日期", () => {
  const datedEvent = { ...event, qualifiers: ["夜班", "2026年11月18日"] };
  const subsequent = { ...contextRaw.context[1], kind: "timeline", time: "2026年11月19日" };
  const context = validateContext({ context: [subsequent] }, datedEvent, sources);
  assert.equal(context.length, 1); assert.equal(context[0].at, "2026-11-19");
});
test("单方说法保留身份、争议保留待核实；通用背景不能充当事件已知信息", () => {
  const generic = { source_id: "g", title: "协商的一般原则", snippet: "人员参与是协商安排需要考虑的一项因素。", tier: 2 };
  const raw = { context: [{ kind: "background", status: "general_context", evidence: [{ source_id: "g", quote: generic.snippet }] }] };
  const context = validateContext(raw, event, [generic]);
  assert.equal(context.length, 1); assert.equal(summarizeContext(context).assessment, "insufficient_evidence");
  assert.deepEqual(summarizeContext(context).coverage.covered, []);
  const disputed = validateContext({ context: [{ ...contextRaw.context[0], status: "disputed" }] }, event, sources);
  assert.equal(disputed[0].status, "disputed"); assert.match(summarizeContext(disputed).open_questions[0], /分歧/);
});
test("新闻转述、没有观点归属：先补事件，再按模板提供有依据的专业评价", async (t) => {
  const x = eventSetup(t);
  x.service.start("event"); await x.service.wait("event");
  const core = x.service.peek("event");
  assert.equal(core.claim, null); assert.equal(core.assessment, "event_context"); assert.equal(core.context.length, 2);
  assert.equal(core.context[0].status, "party_statement"); assert.equal(core.expert_cards.length, 0);
  assert.deepEqual(x.calls.map((c) => c.stage), ["extract", "assess"]); assert.equal(x.queries.length, 3);
  assert.ok(core.open_questions.length); assert.equal(core.claim_assessment, null);
  x.service.start("event", { scope: "experts", run_id: core.run_id }); await x.service.wait("event");
  const full = x.service.peek("event"); assert.equal(full.expert_cards.length, 1);
  assert.match(full.expert_cards[0].evaluation.text, /保留/); assert.ok(full.expert_cards[0].evaluation.value_premises.length);
  assert.equal(x.queries.length, 3, "专家继续复用事件资料"); assert.equal(x.calls[2].input.event.entity, "星河公司");
  assert.ok(x.calls[2].input.references.length);
});
test("首批标题资料先于识别发布，定向检索继续更新资料", async (t) => {
  const x = eventSetup(t), originalModel = x.ai.perspective, originalSearch = x.search.search;
  let release;
  x.ai.perspective = async (stage, ...args) => {
    if (stage === "extract") await new Promise((resolve) => { release = resolve; });
    return originalModel(stage, ...args);
  };
  const mirror = { ...sourceResults[0], url: "https://example.org/repost" };
  x.search.search = (q, opts) => q === input.title
    ? Promise.resolve({ ok: true, results: [sourceResults[0], mirror], notes: { requests: 1, fetched_at: NOW } }) : originalSearch(q, opts);
  x.service.start("event");
  await new Promise(setImmediate);
  const early = x.service.peek("event");
  assert.equal(early.event, null);
  assert.equal(early.references.length, 1);
  assert.ok(early.expert_notes.law_policy);
  assert.equal(early.evidence.length, 0);
  release();
  await x.service.wait("event");
  const final = x.service.peek("event");
  assert.ok(final.result_version > early.result_version);
  assert.equal(final.references.length, 2);
  assert.equal(final.requests.search, 3);
  assert.ok(final.context.length);
});
test("未定位事件时使用有出处的标题资料生成限于材料的专业解读", async (t) => {
  const x = eventSetup(t), original = x.ai.perspective;
  x.ai.perspective = async (stage, ...args) => stage === "extract" ? { value: { events: [], claims: [] } } : original(stage, ...args);
  x.service.start("event", { with_expert: true });
  await x.service.wait("event");
  const result = x.service.peek("event");
  assert.equal(result.event, null);
  assert.equal(result.expert_cards[0].reference_scope, "title_only");
  const sourceId = result.expert_cards[0].facts[0].evidence[0].source_id;
  assert.ok(result.references.some((s) => s.source_id === sourceId && s.from_title));
  assert.equal(x.queries.length, 1);
});
for (const attitude of ["quoted", "ambiguous", "questioned", "rejected"]) test(attitude + "的内容仍能提供事件信息，不依赖作者认同", async (t) => {
  const x = setup(t); const original = x.ai.perspective;
  x.ai.perspective = async (stage, pack, opts) => stage === "extract" ? { value: { claims: [{ ...extraction.claims[0], attitude }] } } : original(stage, pack, opts);
  x.service.start("c1"); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").assessment, "event_context"); assert.equal(x.service.peek("c1").claim, null);
});
test("事实叙述可补充事件，核验仅为可选入口", async (t) => {
  const x = setup(t); const original = x.ai.perspective;
  x.ai.perspective = async (stage, pack, opts) => stage === "extract" ? { value: { claims: [{ ...extraction.claims[0], type: "factual" }] } } : original(stage, pack, opts);
  x.service.start("c1"); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").assessment, "event_context"); assert.equal(x.service.peek("c1").next_action, "verify");
  assert.equal(x.queries.length, 2);
});
test("未采到字幕但标题明确，也能补充事件信息", async (t) => {
  const x = eventSetup(t);
  x.store.upsertItem({ content_id: "titleonly", platform: "bilibili", canonical_key: "titleonly", title: input.title, origin: "synthetic" });
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, pack, opts) => stage === "extract" ? { value: { events: [{ ...eventRaw, anchors: [{ from: "title", quote: input.title }] }], claims: [] } } : original(stage, pack, opts);
  x.service.start("titleonly"); await x.service.wait("titleonly");
  const r = x.service.peek("titleonly"); assert.equal(r.assessment, "event_context"); assert.equal(r.event.input_basis, "metadata_only");
  assert.equal(r.claim_assessment, null);
});
test("一条检索失败仍可保留有出处的补充，并允许按需专业评价", async (t) => {
  const x = eventSetup(t); let requests = 0; const original = x.search.search;
  x.search.search = async (...args) => ++requests === 2 ? { ok: false, results: [], notes: { requests: 1, reason: "unreachable" } } : original(...args);
  x.service.start("event"); await x.service.wait("event");
  const core = x.service.peek("event"); assert.equal(core.status, "partial"); assert.equal(core.core_status, "done");
  assert.equal(core.coverage.search_complete, false); assert.equal(core.context.length, 2);
  x.service.start("event", { scope: "experts", run_id: core.run_id }); await x.service.wait("event"); assert.equal(x.service.peek("event").expert_cards.length, 1);
});
test("只有通用背景时不生成事件评价；角色评价不得指向不存在的事实", async (t) => {
  const x = eventSetup(t); const original = x.ai.perspective;
  x.ai.perspective = async (stage, pack, opts) => stage === "assess" ? { value: { context: [{ kind: "background", status: "general_context",
    evidence: [{ source_id: pack.sources[0].source_id, quote: pack.sources[0].snippet }] }] } } : original(stage, pack, opts);
  x.service.start("event", { with_expert: true }); await x.service.wait("event"); const core = x.service.peek("event");
  assert.equal(core.assessment, "insufficient_evidence");
  assert.equal(core.expert_cards[0].reference_scope, "title_only");
  const c = { role_id: "economics", facts: [{ text: "协商中", evidence: [{ source_id: "s0", quote: sources[0].snippet }] }], evaluation: { text: "应等待安排明确", basis_fact_indices: [7] } };
  assert.equal(validateCards({ cards: [c] }, ["economics"], sources)[0].evaluation, null);
});
test("坏的事件输出不记成功缓存，指定不存在的事件不会偷偷分析另一件事", async (t) => {
  const x = eventSetup(t);
  x.service.start("event", { event_id: "unknown" }); await x.service.wait("event");
  assert.equal(x.service.peek("event").eligibility, "needs_context"); assert.equal(x.queries.length, 0);
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, pack, opts) => stage === "assess" ? { value: { relations: [] } } : original(stage, pack, opts);
  x.service.start("event", { force: true }); await x.service.wait("event"); assert.equal(x.service.peek("event").core_status, "degraded");
  x.ai.perspective = original; assert.notEqual(x.service.start("event").cached, true); await x.service.wait("event");
  assert.equal(x.service.peek("event").assessment, "event_context");
});
