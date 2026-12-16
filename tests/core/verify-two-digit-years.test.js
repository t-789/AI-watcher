import test from "node:test";
import assert from "node:assert/strict";
import {
  applyResolvedYears,
  bindQuote,
  findTwoDigitYearMentions,
  hasUnresolvedTwoDigitYear,
  resolveTwoDigitYears,
  scopeMatch,
  scopeReport,
} from "../../src/core/claim-context.js";
import { matchesFocusYear, yearChecks } from "../../src/core/claim-resolution.js";
import { lostAnchors, retrievalAnchors } from "../../src/core/verify-plan.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { createAI, prepareClaimSources, validatePlanClaims, validateStances } from "../../src/server/ai.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createStore } from "../../src/server/store.js";

test("两位年份识别排除明确古代公元/年号纪年与时长、序数、年代、完整年份", () => {
  const nonTwoDigit = [
    "公元24年刘秀称帝建立东汉",
    "公元前22年罗马爆发危机",
    "西元24年发生史料记载的事件",
    "民国24年进行了币制改革",
    "10年期美债收益率升至4.5%",
    "20年前该国启动了这项改革",
    "过去15年经济增长保持稳定",
    "这20年行业规模扩大三倍",
    "连续12年保持正增长",
    "长达10年的谈判最终结束",
    "第15年营收突破百亿元",
    "90年代通胀一度高企",
    "2024年增速为3.2%",
    "202年经济萎缩了1.4%",
  ];
  for (const text of nonTwoDigit) {
    assert.deepEqual(findTwoDigitYearMentions(text), [], text);
  }
  const hit = findTwoDigitYearMentions("据彭博社报道 他在22年和24年两次跟普京递交辞呈");
  assert.deepEqual(hit.map((m) => m.raw), ["22年", "24年"]);
  const mid = findTwoDigitYearMentions("23年中还不到3% 但到24年底已经攀升到了接近10%");
  assert.deepEqual(mid.map((m) => m.raw), ["23年", "24年"]);
});

test("按上下文分层判断世纪，支持跨世纪邻近与跨世纪歧义拦截", () => {
  // 21 世纪上下文（同视频较早字幕出现 2022年）
  const r21 = resolveTwoDigitYears("24年是3.2% 也是远低于市场的预期", {
    title: "【硬核】俄乌打了四年多，到底谁在买单？",
    neighbors: [{ t: 346.5, text: "那乌克兰这边的经济呢" }, { t: 354.3, text: "24年是3.2%" }],
    allLines: [
      { t: 50, text: "2022年2月24日 俄乌战争全面爆发" },
      { t: 180, text: "2022年 乌克兰的GDP增速是负的28.8%" },
      { t: 354.3, text: "24年是3.2%" },
    ],
    t: 354.3,
  });
  assert.deepEqual(r21.resolved, { "24年": "2024年" });
  assert.deepEqual(r21.unresolved, []);
  assert.deepEqual(r21.ambiguous, []);

  // 20 世纪上下文
  const r20 = resolveTwoDigitYears("98年亚洲多国经济增速大幅回落", {
    neighbors: [{ t: 10, text: "1997年爆发了亚洲金融危机" }],
  });
  assert.deepEqual(r20.resolved, { "98年": "1998年" });

  // 跨世纪邻近：2002 年上下文中提到 98 年 → 1998年；1998 年上下文中提到 02 年 → 2002年
  const crossBack = resolveTwoDigitYears("相比98年水平提高了不少", {
    neighbors: [{ t: 10, text: "2002年该国完成了财政重组" }],
  });
  assert.deepEqual(crossBack.resolved, { "98年": "1998年" });

  const crossFwd = resolveTwoDigitYears("到了02年才恢复到危机前水平", {
    neighbors: [{ t: 10, text: "1998年出现了严重衰退" }],
  });
  assert.deepEqual(crossFwd.resolved, { "02年": "2002年" });

  // 显式世纪词
  const explicit = resolveTwoDigitYears("24年产量创下新纪录", {
    title: "20世纪工业发展史",
  });
  assert.deepEqual(explicit.resolved, { "24年": "1924年" });

  // 跨世纪歧义：同层同时出现 1922年 与 2022年
  const amb = resolveTwoDigitYears("24年物价显著上涨", {
    neighbors: [{ t: 1, text: "对比1922年和2022年的两次危机" }],
    query: "物价 2024年",
  });
  assert.deepEqual(amb.ambiguous, ["24年"]);
  assert.deepEqual(amb.resolved, {});

  // 完全无上下文且无四位年份查询 → 无法判断
  const none = resolveTwoDigitYears("24年产量是3.2万吨", {
    neighbors: [{ t: 1, text: "某地公布了一份统计" }],
    query: "某地 24年 产量",
  });
  assert.deepEqual(none.unresolved, ["24年"]);
  assert.deepEqual(none.resolved, {});
});

test("已解析的两位年份在锚点、检索词、范围校验与计票中统一按四位年份对齐，不误报 24小 或丢失锚点", () => {
  const segments = [
    { t: 50, text: "2022年2月24日 俄乌战争全面爆发" },
    { t: 346.5, text: "那乌克兰这边的经济呢" },
    { t: 354.3, text: "24年是3.2% 也是远低于市场的预期" },
  ];
  const out = validatePlanClaims([{
    text: "24年是3.2% 也是远低于市场的预期",
    kind: "number",
    entity: "乌克兰",
    query: "乌克兰 2024 GDP 增速",
    question: "乌克兰2024年GDP增速是多少",
    anchors: [
      { kind: "entity", quote: "乌克兰" },
      { kind: "year", quote: "24年" },
    ],
    expression: "assertion",
    attitude: "endorsed",
    object_state: "resolved",
  }], prepareClaimSources({ title: "【硬核】俄乌打了四年多，到底谁在买单？", segments }));

  assert.equal(out.claims.length, 1);
  const claim = out.claims[0];
  assert.deepEqual(claim.context.resolved_years, { "24年": "2024年" });
  // 不应误判 lost_anchor，也不应把裸 "24年" 拼回 query
  assert.equal(claim.plan.problem, null);
  assert.equal(claim.plan.query_source, "model");
  assert.equal(claim.plan.query, "乌克兰 2024 GDP 增速");
  assert.equal(lostAnchors(claim.plan.query, claim.plan.anchors).length, 0);
  assert.equal(retrievalAnchors(claim.plan.anchors, claim.kind).find((a) => a.kind === "year").quote, "2024年");
  assert.equal(applyResolvedYears(claim.text, claim.context.resolved_years), "2024年是3.2% 也是远低于市场的预期");

  // scopeReport / scopeMatch：24年 归入 year 桶，匹配 2024年、拦下 2023年、绝不触发 24小 疑似转写
  const repMatch = scopeReport("乌克兰2024年实际GDP增长2.9%", claim.plan.anchors, { resolvedYears: claim.context.resolved_years });
  assert.deepEqual(repMatch.matched, ["乌克兰", "24年"]);
  assert.equal(repMatch.components.year[0].state, "matched");
  assert.equal(repMatch.components.value, undefined);

  const repWrongYear = scopeReport("乌克兰2023年GDP增长5.3%", claim.plan.anchors, { resolvedYears: claim.context.resolved_years });
  assert.deepEqual(repWrongYear.mismatched, ["24年"]);

  const repNoNear = scopeReport("24小时内发生多次空袭", claim.plan.anchors, { resolvedYears: claim.context.resolved_years });
  assert.equal(repNoNear.components.year[0].state, "unknown");
  assert.equal(repNoNear.components.year[0].near, undefined);
  assert.deepEqual(scopeMatch("乌克兰2024年GDP增长2.9%", claim.plan.anchors, { resolvedYears: claim.context.resolved_years }).matched, ["24年"]);

  // bindQuote 与 aggregateFactVerification：2024 年资料可反驳，2023 年资料被拦下
  const okBind = bindQuote({
    claimText: "乌克兰24年GDP增速是3.2%",
    claimContext: claim.context,
    anchors: claim.plan.anchors,
    subject: "乌克兰",
    quote: "乌克兰2024年GDP增速为2.9%",
    stance: "contradict",
    diff: "number",
    claimKind: "number",
  });
  assert.equal(okBind.ok, true);

  const wrongYearBind = bindQuote({
    claimText: "乌克兰24年GDP增速是3.2%",
    claimContext: claim.context,
    anchors: claim.plan.anchors,
    subject: "乌克兰",
    quote: "乌克兰2023年GDP增速为5.3%",
    stance: "contradict",
    diff: "number",
    claimKind: "number",
  });
  assert.equal(wrongYearBind.ok, false);
  assert.equal(wrongYearBind.reason, "condition_mismatch");
});

test("分年核验展开为完整四位 focus_year，拦下错世纪 1922年 报道", () => {
  const text = "据彭博社报道 他在22年和24年两次跟普京递交辞呈 就想辞职不干了 结果都被普京给拒绝了";
  const segments = [
    { t: 50, text: "2022年2月24日 俄乌战争全面爆发" },
    { t: 118.7, text: "就是他的央行行长叫做纳比乌林娜娜姐" },
    { t: 128.8, text },
  ];
  const [claim] = validatePlanClaims([{
    text,
    kind: "event",
    entity: "纳比乌林娜",
    query: "彭博社 纳比乌林娜 向普京递交辞呈 2022 2024",
    anchors: [
      { kind: "entity", quote: "纳比乌林娜" },
      { kind: "year", quote: "22年" },
      { kind: "year", quote: "24年" },
    ],
    expression: "assertion",
    attitude: "endorsed",
    object_state: "resolved",
  }], prepareClaimSources({ title: "【硬核】俄乌打了四年多，到底谁在买单？", segments })).claims;

  assert.deepEqual(claim.context.resolved_years, { "22年": "2022年", "24年": "2024年" });
  const parts = yearChecks(claim);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].context.focus_year, "2022年");
  assert.equal(parts[1].context.focus_year, "2024年");
  assert.ok(parts[0].query.includes("2022年") && !parts[0].query.includes("2024"));
  assert.ok(parts[1].query.includes("2024年") && !parts[1].query.includes("2022"));
  assert.equal(matchesFocusYear("2022年", "纳比乌林娜在2022年向普京递交辞呈"), true);
  assert.equal(matchesFocusYear("2022年", "该官员在1922年向领导人递交辞呈"), false);

  const stanceCheck = (quote) => validateStances(
    [{ source_id: "s1", quote, stance: "support", subject: "纳比乌林娜" }],
    [{ source_id: "s1", snippet: quote }],
    { claimText: parts[0].comparisonText, claimContext: parts[0].context, anchors: parts[0].plan.anchors },
  )[0];
  assert.equal(stanceCheck("据彭博社报道，纳比乌林娜在2022年向普京递交辞呈但被拒绝").stance, "support");
  assert.equal(stanceCheck("据报道，纳比乌林娜在1922年向普京递交辞呈被拒绝").stance, "irrelevant");
});

test("无法判断世纪的两位年份在规划阶段进入 deferred，编排层不发起外部检索，聚合层保留 year_uncertain", async (t) => {
  const text = "甲公司在24年实现净利润增长3.2%";
  const planned = validatePlanClaims([{
    text,
    kind: "number",
    entity: "甲公司",
    query: "甲公司 24年 净利润 增长",
    anchors: [{ kind: "entity", quote: "甲公司" }, { kind: "year", quote: "24年" }],
    expression: "assertion",
    attitude: "endorsed",
    object_state: "resolved",
  }], prepareClaimSources({ title: "企业财报解读", segments: [{ t: 2, text }] }));

  assert.equal(planned.claims.length, 0);
  assert.equal(planned.dropped.year_century_unresolved, 1);
  assert.equal(planned.deferred.some((d) => d.quote === text && d.reason === "missing_condition"), true);

  // 即使模型在 query 中擅自把无上下文的两位年份猜成 2024年，服务端仍必须拦下不核验
  const guessed = validatePlanClaims([{
    text: "清河县24年财政收入增速是3.2%",
    kind: "number",
    entity: "清河县",
    query: "清河县 2024年 财政收入 增速",
    anchors: [{ kind: "entity", quote: "清河县" }, { kind: "year", quote: "24年" }],
    expression: "assertion",
    attitude: "endorsed",
    object_state: "resolved",
  }], prepareClaimSources({ title: "地方财政数据复盘", segments: [{ t: 2, text: "清河县24年财政收入增速是3.2%" }] }));
  assert.equal(guessed.claims.length, 0);
  assert.equal(guessed.dropped.year_century_unresolved, 1);
  assert.equal(guessed.deferred.some((d) => d.quote === "清河县24年财政收入增速是3.2%" && d.reason === "missing_condition"), true);

  // 聚合兜底：即使直接传入未解析两位年份的 claim，也判 year_uncertain 且不计票
  const rawClaim = { text, kind: "number", query: "甲公司 24年 净利润", context: { entity: "甲公司", qualifiers: [] } };
  assert.equal(hasUnresolvedTwoDigitYear(rawClaim), true);
  const agg = aggregateFactVerification({
    claim: rawClaim,
    judged: [{
      url: "https://www.news.cn/a", title: "财报", quote: "甲公司2024年净利润增长3.2%",
      stance: "support", tier: 2, fact_source: { tier: 2, group: "新华网" },
    }],
  });
  assert.equal(agg.assessment, "undetermined");
  assert.equal(agg.assessment_reason, "year_uncertain");
  assert.equal(agg.auto_open_eligible, false);

  // 编排兜底：verifier 遇到未解析两位年份时绝不发外部搜索
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  store.upsertItem({
    content_id: "u1", title: "企业财报解读", origin: "synthetic",
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" },
  });
  store.upsertSegments("u1", [{ t: 2, text }]);
  let searchCalls = 0;
  const ai = createAI({ apiKey: "synthetic", fetchImpl: async () => Response.json({ choices: [{ message: { content: "{}" } }] }) });
  const verifier = createVerifier({
    store,
    strategy: "agent",
    search: { search: async () => { searchCalls += 1; return { ok: true, results: [] }; }, mode: "live" },
    ai: { ...ai, planVerification: async () => ({ claims: [rawClaim], deferred: [] }) },
  });
  await verifier.run("u1", { trigger: "manual" });
  assert.equal(searchCalls, 0);
  const [v] = store.getVerifications("u1");
  assert.equal(v.assessment, "undetermined");
  assert.equal(v.assessment_reason, "year_uncertain");
});

test("明确写明公元24年的古代历史断言不被两位年份规则拦截", () => {
  const text = "公元24年刘秀在河北正式起兵称帝";
  const out = validatePlanClaims([{
    text,
    kind: "event",
    entity: "刘秀",
    query: "公元24年 刘秀 称帝",
    anchors: [{ kind: "entity", quote: "刘秀" }, { kind: "year", quote: "公元24年" }],
    expression: "assertion",
    attitude: "endorsed",
    object_state: "resolved",
  }], prepareClaimSources({ title: "东汉建立史", segments: [{ t: 3, text }] }));

  assert.equal(out.claims.length, 1);
  assert.equal(out.claims[0].context.resolved_years, undefined);
  assert.equal(hasUnresolvedTwoDigitYear(out.claims[0]), false);
});
