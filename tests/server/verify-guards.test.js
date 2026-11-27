import test from "node:test";
import assert from "node:assert/strict";
import { createAI, prepareClaimSources, validateClaims, validateStances } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";

// 核验改进（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §4–§8）的生产入口回归：
// 模型响应一律由 createAI({ apiKey, fetchImpl }) 注入，编排走真实 createVerifier。
const T0 = Date.parse("2026-11-18T08:00:00Z");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

// 按系统提示词分流：抽取 / 选择 / 立场。测试只提供它该回答的那几步，其余步骤调用即报错。
function routedAI({ claims, selection, stanceFor, selectionFails = false }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    const kind = system.includes("断言抽取器") ? "claims" : system.includes("来源比对器") ? "stance" : system.includes("核验对象筛选器") ? "select" : "other";
    calls.push({ kind, body });
    if (kind === "claims") return ok({ claims: typeof claims === "function" ? claims() : claims });
    if (kind === "select") {
      if (selectionFails) throw new Error("selector down");
      return ok(typeof selection === "function" ? selection() : selection);
    }
    if (kind === "stance") {
      const input = JSON.parse(body.messages[1].content);
      return ok({ stances: input.sources.map((source) => stanceFor(source, input.claim)) });
    }
    throw new Error("unexpected request: " + kind);
  };
  return { ai: createAI({ apiKey: "test", fetchImpl }), calls };
}

function seedStore(segments, { title = "荣耀WIN2上手体验" } = {}) {
  const store = createStore();
  store.upsertItem({ content_id: ID1, platform: "bilibili", canonical_key: canonicalizeUrl(URL1), title, url: URL1, desc: "", comments: [], duration_s: 600,
    topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai", model: "m", at: 1 } });
  store.upsertSegments(ID1, segments);
  return store;
}

function fakeSearch(results) {
  const queries = [];
  return {
    queries,
    provider: "fake",
    mode: "live",
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (query) => {
      queries.push(query);
      return { ok: true, provider: "fake", mode: "live", query, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1, unresponsive_engines: [] }, results };
    },
  };
}

// ---- A. 对象护栏 ----

test("A1 validateStances：引文讲的是同族另一款（X2 Pro / X20）时，support 与 contradict 对称拦截", () => {
  // 锁住的缺陷：只要数字在同一条摘要里，模型把另一款的参数归给这款也会被采信（真机误报"有出入"）
  const sources = [{ source_id: "s1", title: "X2 系列参数对比", snippet: "X2 配备5000mAh电池。X2 Pro 配备6000mAh电池；X20 配备5500mAh电池" }];
  const anchors = ["X2"];
  const contradictSuffix = validateStances([{ source_id: "s1", stance: "contradict", quote: "X2 Pro 配备6000mAh电池", subject: "X2 Pro", diff: "number" }], sources, { anchors });
  assert.deepEqual([contradictSuffix[0].stance, contradictSuffix[0].downgraded], ["irrelevant", "subject_mismatch"]);
  const supportSuffix = validateStances([{ source_id: "s1", stance: "support", quote: "X2 Pro 配备6000mAh电池", subject: "X2 Pro" }], sources, { anchors });
  assert.deepEqual([supportSuffix[0].stance, supportSuffix[0].downgraded], ["irrelevant", "subject_mismatch"]);
  const contradictNextModel = validateStances([{ source_id: "s1", stance: "contradict", quote: "X20 配备5500mAh电池", subject: "X20", diff: "number" }], sources, { anchors });
  assert.equal(contradictNextModel[0].downgraded, "subject_mismatch");
  // 同一个对象照样采信（护栏不是把所有反驳都拦掉）
  const correct = validateStances([{ source_id: "s1", stance: "contradict", quote: "X2 配备5000mAh电池", subject: "X2", diff: "number" }], sources, { anchors });
  assert.deepEqual([correct[0].stance, correct[0].diff, correct[0].subject], ["contradict", "number", "X2"]);
});

test("A2 validateStances：同一分句里还写着同族另一款 → ambiguous_subject，不猜是谁的数据", () => {
  const sources = [{ source_id: "s1", title: "X2 与 X2 Pro 对比", snippet: "X2 配备5000mAh电池，X2 Pro 配备6000mAh电池" }];
  const out = validateStances([{ source_id: "s1", stance: "contradict", quote: "X2 配备5000mAh电池，X2 Pro 配备6000mAh电池", subject: "X2", diff: "number" }], sources, { anchors: ["X2"] });
  assert.equal(out[0].stance, "irrelevant");
  assert.equal(out[0].downgraded, "ambiguous_subject");
  assert.equal(out[0].quote, null);
});

test("A3 validateStances：唯一对象的标题+参数摘要算同一个对象；只有年份不算对象匹配", () => {
  const sources = [{ source_id: "s1", title: "荣耀WIN2系列参数汇总", snippet: "荣耀WIN2内置10100mAh电池 官方参数页说明容量" }];
  const kept = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN2内置10100mAh电池", subject: "荣耀WIN2", diff: "number" }], sources, { anchors: [{ kind: "entity", quote: "荣耀WIN2" }] });
  assert.deepEqual([kept[0].stance, kept[0].subject], ["contradict", "荣耀WIN2"]);
  // 只有年份锚点：对象身份不参与校验，年份只记"出现/没出现"
  const yearOnly = validateStances([{ source_id: "s1", stance: "contradict", quote: "荣耀WIN2内置10100mAh电池", diff: "number" }], sources, { anchors: [{ kind: "year", quote: "2024年" }] });
  assert.equal(yearOnly[0].stance, "contradict");
  // scope 增补 components（2026-11-21 计划第 3 步要用分项状态决定来源卡文案）；判定口径不变。
  assert.deepEqual(yearOnly[0].scope, { matched: [], mismatched: [], unknown: ["2024年"], components: { year: [{ quote: "2024年", state: "unknown" }] } });
  // 审核 N01：标题辅助只能用**来源自己的标题**补对象（视频标题不算外部证据）
  const titleAssisted = validateStances(
    [{ source_id: "s1", stance: "contradict", quote: "配备10100mAh电池", subject: "荣耀WIN2", diff: "number" }],
    [{ source_id: "s1", title: "荣耀WIN2官方参数", snippet: "配备10100mAh电池 支持66W快充" }],
    { anchors: [{ kind: "entity", quote: "荣耀WIN2" }], claimText: "荣耀WIN2的电池容量是10100mAh" },
  );
  assert.deepEqual([titleAssisted[0].stance, titleAssisted[0].basis], ["contradict", "title"]);
});

test("A4 全链路：两条档位 2 来源都把另一款型号的反驳说成这款 → 不产生自动提示；换成同款引文才升级为 contradicted", async () => {
  // 锁住的缺陷（真机）：标题 WIN2、字幕讲 WIN RT2，摘要里两款写在同一条参数里 → 误报"有出入"并自动弹窗
  const SEGMENTS = [
    { t: 236.1, t_end: 236.5, text: "而WIN2的小兄弟" },
    { t: 238.1, t_end: 238.5, text: "WIN RT2则是更进一步" },
    { t: 240.7, t_end: 241.0, text: "用上了12070mAh电池" },
  ];
  const RESULTS = [
    { title: "荣耀WIN RT2首发12070mAh电池", url: "https://www.xinhuanet.com/a/1", snippet: "荣耀WIN RT2首发12070mAh电池 支持90W快充;荣耀WIN2内置10100mAh电池", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] },
    { title: "荣耀WIN2系列参数一览", url: "https://www.people.com.cn/b/2", snippet: "另一款荣耀WIN2内置10100mAh电池 官方参数页容量低于前者", site: "people.com.cn", published_at: "2026-11-02", engines: ["bing"] },
  ];
  const CLAIM = { text: "用上了12070mAh电池", kind: "number", entity: "荣耀WIN2", query: "荣耀WIN2 12070mAh", expression: "assertion", attitude: "endorsed", object_state: "resolved" };

  const misattributed = routedAI({
    claims: [CLAIM],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "contradict", quote: source.site === "xinhuanet.com" ? "荣耀WIN RT2首发12070mAh电池" : "荣耀WIN RT2 12070mAh", subject: "荣耀WIN RT2", diff: "number" }),
  });
  const store = seedStore(SEGMENTS);
  const verifier = createVerifier({ store, ai: misattributed.ai, search: fakeSearch(RESULTS), now: () => T0 });
  const bad = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(bad.last_round.status, "done");
  assert.equal(bad.last_round.claim_count, 1);
  assert.deepEqual(misattributed.calls.map((c) => c.kind), ["claims", "stance"], "单条候选不走选择器");
  assert.equal(bad.verifications[0].verdict, "undetermined");
  assert.equal(bad.verifications[0].reason, "no_relevant", "两条反驳都被降级成无关，不能算冲突");
  assert.deepEqual(bad.verifications[0].sources.map((s) => s.stance), ["irrelevant", "irrelevant"]);
  assert.equal(bad.popup, null, "自动提示绝不能因为另一款型号的参数出现");

  const sameObject = routedAI({
    claims: [CLAIM],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "contradict", quote: source.site === "xinhuanet.com" ? "荣耀WIN2内置10100mAh电池" : "另一款荣耀WIN2内置10100mAh电池", subject: "荣耀WIN2", diff: "number" }),
  });
  const store2 = seedStore(SEGMENTS);
  const verifier2 = createVerifier({ store: store2, ai: sameObject.ai, search: fakeSearch(RESULTS), now: () => T0 });
  const good = await verifier2.run(ID1, { force: true, trigger: "manual" });
  assert.equal(good.verifications[0].verdict, "contradicted", "引文讲的就是这款，两个独立高档来源的反驳要生效");
  assert.deepEqual(good.verifications[0].counts, { S: 0, C: 2, independent: 2 });
  assert.equal(good.popup, 0);
});

// ---- B. 语义护栏 ----

test("B1 createAI.extractClaims：问句/猜测/作者否定的引用/对象不明的句子都不进断言，正常主张照常抽出", async () => {
  // 锁住的缺陷：只要有数字就抽，于是"是不是有五千毫安时？""我猜会降价"被当成作者的断言去检索
  const SEGMENTS = [
    { t: 10, text: "这台机器的电池容量是不是有五千毫安时" },
    { t: 20, text: "我猜它明年可能会降到三千元左右吧" },
    { t: 30, text: "网上说它只有四千毫安时其实是五千毫安时" },
    { t: 40, text: "据说这个新款续航表现会更好一些" },
    { t: 50, text: "官方参数写着电池容量是五千毫安时" },
  ];
  const rawClaims = [
    { text: "这台机器的电池容量是不是有五千毫安时", kind: "number", expression: "question", query: "电池 五千毫安时" },
    { text: "我猜它明年可能会降到三千元左右吧", kind: "number", expression: "speculation", query: "降价 三千元" },
    { text: "网上说它只有四千毫安时其实是五千毫安时", kind: "number", attitude: "rejected", query: "电池 五千毫安时" },
    { text: "据说这个新款续航表现会更好一些", kind: "causal", object_state: "ambiguous", query: "续航 新款" },
    { text: "官方参数写着电池容量是五千毫安时", kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved", entity: "电池", query: "电池 五千毫安时" },
    { text: "这句话根本不存在于字幕里", kind: "number" },
    { text: "我觉得这台机器的续航特别厉害", kind: "number", is_opinion: true },
  ];
  const { ai } = routedAI({ claims: rawClaims });
  const out = await ai.extractClaims({ title: "电池评测", desc: "", comments: [], segments: SEGMENTS });
  assert.deepEqual(out.claims.map((claim) => claim.text), ["官方参数写着电池容量是五千毫安时"]);
  assert.deepEqual(out.claims[0].semantic, { expression: "assertion", attitude: "endorsed", object_state: "resolved" });
  assert.deepEqual(out.dropped, { not_assertion: 2, author_rejected: 1, ambiguous_object: 1, not_in_source: 1, opinion: 1 });
  assert.equal(out.raw_count, 7);
  // 问句、猜测与对象不明的句子都要留痕（用户能看到为什么没查），不是静默消失
  assert.deepEqual(out.deferred.map((entry) => [entry.quote, entry.reason, entry.missing, entry.t]), [
    ["这台机器的电池容量是不是有五千毫安时", "not_assertion", "原句是提问，不是作者主张", 10],
    ["我猜它明年可能会降到三千元左右吧", "not_assertion", "原句是猜测或假设", 20],
    ["据说这个新款续航表现会更好一些", "ambiguous_entity", "原句的对象没有解析出来", 40],
  ]);
});

test("B2 结论身份包含对象与语用语义：同一句换了 expression 就不能认领旧结论", async () => {
  // 锁住的缺陷：只按 claim.text 复用旧结论，句子抽对、说话方式变了仍当成"已核过"
  const SEGMENTS = [{ t: 10, t_end: 12, text: "官方参数写着电池容量是五千毫安时" }];
  const state = { expression: "assertion" };
  const { ai } = routedAI({
    claims: () => [{ text: "官方参数写着电池容量是五千毫安时", kind: "number", expression: state.expression, attitude: "endorsed", object_state: "resolved" }],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "support", quote: "官方参数页确认电池容量为五千毫安时整", subject: null, diff: null }),
  });
  const search = fakeSearch([{ title: "官方参数页 电池容量说明", url: "https://www.xinhuanet.com/a/1", snippet: "官方参数页确认电池容量为五千毫安时整", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] }]);
  const store = seedStore(SEGMENTS, { title: "电池评测" });
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const first = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(first.last_round.reused, 0);
  assert.equal(search.queries.length, 1);
  const same = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(same.last_round.reused, 1, "语用身份不变时复用旧结论，不再花检索");
  assert.equal(search.queries.length, 1);
  // 说话方式变成转述（换一个 createAI 实例，绕开抽取缓存）：同一句原话不能复用旧结论
  state.expression = "reported";
  const restated = routedAI({
    claims: () => [{ text: "官方参数写着电池容量是五千毫安时", kind: "number", expression: "reported", attitude: "endorsed", object_state: "resolved" }],
    stanceFor: (source) => ({ source_id: source.source_id, stance: "support", quote: "官方参数页确认电池容量为五千毫安时整", subject: null, diff: null }),
  });
  const changed = await createVerifier({ store, ai: restated.ai, search, now: () => T0 }).run(ID1, { trigger: "manual" });
  assert.equal(changed.last_round.reused, 0);
  assert.equal(search.queries.length, 2, "换了语用语义要重新核");
  assert.deepEqual(store.getVerifications(ID1)[0].claim.semantic, { expression: "reported", attitude: "endorsed", object_state: "resolved" });
  assert.equal(store.getVerifications(ID1).length, 1, "同一句原话仍是同一行结论（按 content_id+claim_text 更新）");
});

// ---- C. 候选上限 ----

test("C1 候选上限：抽取接口按 candidateClaims=8 返回，最终核验仍只核 maxClaims=3 条", async () => {
  // 锁住的缺陷：抽取入口截成 3 条，第 4–8 条重要事实永远不会被选择器看到
  const TEXTS = Array.from({ length: 10 }, (_, i) => ("官方参数写着电池容量是五千毫安时第" + i + "条").padEnd(30, "证"));
  const { ai } = routedAI({
    claims: TEXTS.map((text) => ({ text, kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved" })),
    selection: { picked: [{ i: 0, why: "官方参数" }, { i: 1, why: "重量" }, { i: 2, why: "充电" }], skipped_known: [] },
    stanceFor: (source) => ({ source_id: source.source_id, stance: "support", quote: "官方参数页列出了电池容量与充电功率的具体数值", subject: null, diff: null }),
  });
  const out = await ai.extractClaims({ title: "电池评测", desc: "", comments: [], segments: TEXTS.map((text, i) => ({ t: i * 10, text })) });
  assert.equal(out.claims.length, 8);
  assert.equal(out.raw_count, 10);
  assert.deepEqual(out.dropped, { over_candidate_limit: 2 });

  const store = seedStore(TEXTS.map((text, i) => ({ t: i * 10, t_end: i * 10 + 5, text })), { title: "电池评测" });
  const search = fakeSearch([{ title: "官方参数页 电池与充电规格", url: "https://www.xinhuanet.com/a/1", snippet: "官方参数页列出了电池容量与充电功率的具体数值", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] }]);
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const round = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(round.last_round.selection.candidate_count, 8, "选择器看到的是 8 条候选");
  assert.deepEqual(round.last_round.selection.picked, [0, 1, 2]);
  assert.equal(round.last_round.claim_count, 3);
  assert.equal(search.queries.length, 3);
  assert.deepEqual(store.getVerifications(ID1).map((v) => v.claim.text), TEXTS.slice(0, 3));
});

test("C2 选择器降级：保留原候选前 3 条照常核验，不因为筛选器挂了就少核", async () => {
  const TEXTS = ["官方参数写着电池容量是五千毫安时", "整机重量控制在一百八十九克左右", "充电功率标称六十六瓦有线快充", "屏幕刷新率最高支持一百二十赫兹", "起售价格定在两千九百九十九元"];
  const { ai } = routedAI({
    claims: TEXTS.map((text) => ({ text, kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved" })),
    selectionFails: true,
    stanceFor: (source) => ({ source_id: source.source_id, stance: "support", quote: "官方参数页列出了电池容量与充电功率的具体数值", subject: null, diff: null }),
  });
  const store = seedStore(TEXTS.map((text, i) => ({ t: i * 10, t_end: i * 10 + 5, text })));
  const search = fakeSearch([{ title: "官方参数页 电池与充电规格", url: "https://www.xinhuanet.com/a/1", snippet: "官方参数页列出了电池容量与充电功率的具体数值", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] }]);
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const round = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(round.last_round.selection.degraded, true);
  assert.equal(round.last_round.selection.candidate_count, 5);
  assert.equal(round.last_round.claim_count, 3);
  assert.deepEqual(store.getVerifications(ID1).map((v) => v.claim.text), TEXTS.slice(0, 3));
  assert.equal(search.queries.length, 3);
});

test("C3 validateClaims 的 stats 能区分 not_in_source / opinion / not_public_checkable / over_candidate_limit", () => {
  // 锁住的缺陷：丢弃原因一锅烩，诊断看不出"是编造的、是观点、还是私人作息、还是名额不够"
  const sources = prepareClaimSources({ title: "电池评测", segments: [
    { t: 10, text: "官方参数写着电池容量是五千毫安时" },
    { t: 20, text: "整机重量控制在一百八十九克左右" },
    { t: 30, text: "充电功率标称六十六瓦有线快充" },
    { t: 40, text: "我每天早上六点就会起床去跑步" },
  ] });
  const stats = {};
  const out = validateClaims([
    { text: "官方参数写着电池容量是五千毫安时", kind: "number" },
    { text: "整机重量控制在一百八十九克左右", kind: "number" },
    { text: "这句话根本不存在于字幕里", kind: "number" },
    { text: "充电功率标称六十六瓦有线快充", kind: "number", is_opinion: true },
    { text: "我每天早上六点就会起床去跑步", kind: "event" },
  ], sources, { limit: 1, stats });
  assert.deepEqual(out.map((claim) => claim.text), ["官方参数写着电池容量是五千毫安时"]);
  assert.deepEqual(stats, { not_in_source: 1, opinion: 1, not_public_checkable: 1, over_candidate_limit: 1 });
});

// ---- D. 常识回填与候选去向 ----

test("D1 常识回填：picked 优先于 skipped_known；带数量的候选立即回填空位；unselected 列出没选中的", async () => {
  // 锁住的缺陷：模型把带具体数值的候选标成"常识"后静默消失，正好漏掉最该核的那类
  const TEXTS = ["官方参数写着电池容量是五千毫安时", "整机重量控制在一百八十九克左右", "充电功率标称六十六瓦有线快充", "屏幕刷新率最高支持一百二十赫兹", "起售价格定在两千九百九十九元"];
  const claims = TEXTS.map((text) => ({ text, kind: "number" }));
  const { ai } = routedAI({
    claims: [],
    selection: { picked: [{ i: 0, why: "官方参数" }], skipped_known: [{ i: 0, why: "常识" }, { i: 3, why: "常识" }, { i: 4, why: "常识" }] },
  });
  const out = await ai.selectClaims({ title: "电池评测", claims });
  assert.deepEqual(out.picked, [0, 3, 4], "同一句既被 picked 又被标常识时 picked 优先；带数量的 3、4 回填两个空位");
  assert.deepEqual(out.skipped_known, [], "带具体数值的候选不能按常识跳过");
  assert.deepEqual(out.pending_budget, [], "有空位就不该进待办");
  assert.deepEqual(out.unselected, [1, 2], "没选中的候选要明确列出，不能既不核也不留痕");
});

test("D2 满额时的候选：进 pending_budget（deferred 留痕 + store 待办），不按常识丢掉", async () => {
  const TEXTS = ["官方参数写着电池容量是五千毫安时", "整机重量控制在一百八十九克左右", "充电功率标称六十六瓦有线快充", "屏幕刷新率最高支持一百二十赫兹", "起售价格定在两千九百九十九元"];
  const state = { selection: { picked: [{ i: 0, why: "官方参数" }, { i: 1, why: "重量" }, { i: 2, why: "充电" }], skipped_known: [{ i: 3, why: "常识" }, { i: 4, why: "常识" }] } };
  const { ai } = routedAI({
    claims: TEXTS.map((text) => ({ text, kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved" })),
    selection: () => state.selection,
    stanceFor: (source) => ({ source_id: source.source_id, stance: "support", quote: "官方参数页列出了电池容量与充电功率的具体数值", subject: null, diff: null }),
  });
  const store = seedStore(TEXTS.map((text, i) => ({ t: i * 10, t_end: i * 10 + 5, text })));
  const search = fakeSearch([{ title: "官方参数页 电池与充电规格", url: "https://www.xinhuanet.com/a/1", snippet: "官方参数页列出了电池容量与充电功率的具体数值", site: "xinhuanet.com", published_at: "2026-11-01", engines: ["bing"] }]);
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  const first = await verifier.run(ID1, { force: true, trigger: "manual" });
  assert.equal(first.last_round.claim_count, 3);
  assert.deepEqual(first.last_round.selection.pending_budget, [3, 4]);
  assert.deepEqual(first.last_round.selection.unselected, []);
  assert.deepEqual(first.deferred.map((entry) => [entry.reason, entry.quote]).sort(), [
    ["pending_budget", "屏幕刷新率最高支持一百二十赫兹"],
    ["pending_budget", "起售价格定在两千九百九十九元"],
  ]);
  assert.deepEqual(store.getVerifyProgress(ID1).pending.map((entry) => [entry.reason, entry.quote]), [
    ["pending_budget", "屏幕刷新率最高支持一百二十赫兹"],
    ["pending_budget", "起售价格定在两千九百九十九元"],
  ]);

  // 下一轮：待办候选排到候选前面，因此新的一号就是上一轮没排上的那条
  state.selection = { picked: [{ i: 0, why: "补核" }], skipped_known: [] };
  const second = await verifier.run(ID1, { trigger: "manual" });
  assert.equal(second.last_round.selection.candidate_count, 2, "上一轮已核的 3 条被摘掉");
  assert.equal(second.last_round.selection.skipped_verified, 3);
  assert.equal(second.last_round.checked, 1);
  assert.ok(store.getVerifications(ID1).some((v) => v.claim.text === "屏幕刷新率最高支持一百二十赫兹"), "待办候选要真的被核，而不是一直挂着");
});

test("B3 缺主语裸指标/增减片段护栏：未回填具体主体或仅填裸指标名时拦下进 deferred，带具体主体或原句自含主语时放行", async () => {
  const SEGMENTS = [
    { t: 56.5, text: "规模以上高技术制造业研发经费八千四百三十点七亿元" },
    { t: 58.2, text: "增长百分之九点九" },
    { t: 59.9, text: "投入强度是百分之三点三八" },
    { t: 62.0, text: "研发经费投入强度是百分之二点八零" },
    { t: 64.0, text: "比上年增加二千九百六十一点三亿元" },
  ];
  const sources = prepareClaimSources({ title: "二〇二五年科技经费公报", desc: "", comments: [], segments: SEGMENTS });
  const stats = {};
  const out = validateClaims([
    { text: "投入强度是百分之三点三八", kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    { text: "投入强度是百分之三点三八", kind: "number", entity: "投入强度", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    { text: "比上年增加二千九百六十一点三亿元", kind: "number", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    // 裸重复会走 duplicate，所以正例 1 用同一段落里的独立表述或单独调用验证
  ], sources, { limit: 8, stats });
  assert.equal(out.length, 0);
  // 注：第二条因与第一条 text 相同先命中 duplicate，拆开验证 entity="投入强度" 与无 entity 情况
  const bareEntityStats = {};
  const bareEntityOut = validateClaims([
    { text: "投入强度是百分之三点三八", kind: "number", entity: "投入强度", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  ], sources, { limit: 8, stats: bareEntityStats });
  assert.equal(bareEntityOut.length, 0);
  assert.deepEqual(bareEntityStats, { subjectless_fragment: 1 });
  assert.equal(stats.subjectless_fragment, 2);

  // 正例 1/2/3：局部实体回填、句内自含主语、跨行合并摘录均可正常通过
  const passed = validateClaims([
    { text: "投入强度是百分之三点三八", kind: "number", entity: "规模以上高技术制造业研发经费", query: "规模以上高技术制造业研发经费 投入强度 3.38%" },
    { text: "研发经费投入强度是百分之二点八零", kind: "number", query: "研发经费投入强度 2.80%" },
    { text: "规模以上高技术制造业研发经费八千四百三十点七亿元 增长百分之九点九", kind: "number", query: "规模以上高技术制造业研发经费 8430.7亿元" },
  ], sources, { limit: 8 });
  assert.equal(passed.length, 3);
  assert.equal(passed[0].context.entity, "规模以上高技术制造业研发经费");
  assert.equal(passed[0].context.entity_source, "local");

  // extractClaims 端到端：被拦下的裸指标片段进入 deferred（ambiguous_entity）并带时间戳
  const { ai } = routedAI({
    claims: [
      { text: "投入强度是百分之三点三八", kind: "number", entity: "投入强度", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
      { text: "研发经费投入强度是百分之二点八零", kind: "number", query: "研发经费投入强度 2.80%" },
    ],
  });
  const extracted = await ai.extractClaims({ title: "二〇二五年科技经费公报", desc: "", comments: [], segments: SEGMENTS });
  assert.deepEqual(extracted.claims.map((c) => c.text), ["研发经费投入强度是百分之二点八零"]);
  assert.equal(extracted.dropped.subjectless_fragment, 1);
  assert.deepEqual(extracted.deferred.map((d) => [d.quote, d.reason, d.t]), [
    ["投入强度是百分之三点三八", "ambiguous_entity", 59.9],
  ]);
});
