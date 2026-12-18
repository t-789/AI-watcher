import test from "node:test";
import assert from "node:assert/strict";
import {
  PLAN_VERSION, buildPlan, buildDeferred, mergeDeferred, gapOf, lostAnchors, normaliseQuery,
  createBudget, budgetCheck, budgetSpend, refineStopReason, validateRefine,
} from "../../src/core/verify-plan.js";

const INPUT = {
  claimText: "它最高支持65W充电",
  title: "小米电视S Pro评测",
  desc: "简介",
  neighbors: [{ i: 3, t: 12.5, text: "下面说小米电视X2标准版" }, { i: 4, t: 15.5, text: "它最高支持65W充电" }],
};

test("buildPlan：锚点回填来源与时间，模型给的 from 不可信", () => {
  const plan = buildPlan({ question: "小米电视X2标准版有线充电功率是多少", query: "小米电视X2标准版 充电功率 官方参数",
    evidence_needed: "官方参数", anchors: [{ quote: "小米电视X2标准版", kind: "model", from: "title" }, "65W"] }, INPUT);
  assert.equal(plan.question, "小米电视X2标准版有线充电功率是多少");
  assert.equal(plan.evidence_needed, "官方参数");
  assert.equal(plan.problem, null);
  assert.deepEqual(plan.anchors, [
    { quote: "小米电视X2标准版", kind: "model", from: "line", i: 3, t: 12.5 },
    { quote: "65W", kind: "condition", from: "claim", i: null, t: null }, // 没标种类的锚点按软锚点处理
  ]);
});

test("buildPlan：回不到输入的锚点丢弃，不猜", () => {
  const plan = buildPlan({ query: "小米电视X2标准版 65W", anchors: [{ quote: "甲牌X3", kind: "model" }] }, INPUT);
  assert.deepEqual(plan.anchors, []);
});

test("buildPlan：查询逐条拒绝（空/网址/定性词/丢硬锚点）", () => {
  assert.equal(buildPlan({ query: "http://example.com/a" }, INPUT).problem, "url_in_query");
  assert.equal(buildPlan({ query: "  " }, INPUT).problem, "empty_query");
  assert.equal(buildPlan({ query: "小米电视X2造谣参数" }, INPUT).problem, "banned_word");
  const anchors = [{ quote: "小米电视X2标准版", kind: "model", from: "line", i: 3 }];
  assert.equal(buildPlan({ query: "充电功率 官方参数", anchors }, INPUT).problem, "lost_anchor");
  assert.equal(buildPlan({ query: "小米电视X2标准版 充电功率", anchors }, INPUT).problem, null);
});

test("buildPlan：单位和条件锚点允许在改写时省略，对象/型号/年份不行", () => {
  const anchors = [{ quote: "65W", kind: "unit" }, { quote: "小米电视X2标准版", kind: "model" }];
  assert.deepEqual(lostAnchors("小米电视x2标准版 功率", anchors), []);
  assert.deepEqual(lostAnchors("充电功率", anchors), ["小米电视X2标准版"]);
});

test("buildPlan：问题或证据要求含定性词时整字段丢弃，不替换", () => {
  const plan = buildPlan({ question: "这个说法是不是谣言", evidence_needed: "官方不实参数", query: "小米电视X2标准版" }, INPUT);
  assert.equal(plan.question, null);
  assert.equal(plan.evidence_needed, null);
});

test("normaliseQuery：合并空白并按字数截断", () => {
  assert.equal(normaliseQuery("  小米   电视  "), "小米 电视");
  assert.equal([...normaliseQuery("啊".repeat(120))].length, 60);
});

test("buildDeferred：原因白名单、原文校验、单轮上限", () => {
  const deferred = buildDeferred([
    { quote: "它最高支持65W充电", reason: "ambiguous_entity", missing: "指代对象" },
    { quote: "它最高支持65W充电", reason: "ambiguous_entity" },
    { quote: "它最高支持65W充电", reason: "other" },
    { quote: "原文里没有这句", reason: "missing_condition" },
    { quote: "下面说小米电视X2标准版", reason: "missing_condition" },
    { quote: "小米电视S Pro评测", reason: "ambiguous_entity" },
    { quote: "简介", reason: "ambiguous_entity" },
  ], INPUT);
  assert.equal(deferred.length, 3);
  assert.equal(deferred[0].reason, "ambiguous_entity");
  assert.equal(deferred[2].from, "title");
});

test("mergeDeferred：同一句只留一条，新的在前，总数有界", () => {
  const merged = mergeDeferred([{ quote: "旧句", reason: "missing_condition" }], [
    { quote: "新句", reason: "ambiguous_entity" }, { quote: "新句", reason: "ambiguous_entity" }, { quote: "旧句", reason: "ambiguous_entity" },
  ]);
  // 同一句以本轮新输入的判定为准（旧记录只补足本轮没提到的）
  assert.deepEqual(merged.map((d) => [d.quote, d.reason]), [["新句", "ambiguous_entity"], ["旧句", "ambiguous_entity"]]);
  const capped = mergeDeferred(Array.from({ length: 20 }, (_, i) => ({ quote: "句" + i, reason: "ambiguous_entity" })), []);
  assert.equal(capped.length, 10);
});

test("gapOf：只有 undetermined 有缺口码；服务故障与判断失败可区分", () => {
  assert.equal(gapOf({ verdict: "consistent", reason: null }), null);
  assert.equal(gapOf({ verdict: "undetermined", reason: "single_source" }), "single_source");
  assert.equal(gapOf({ verdict: "undetermined", reason: "search_unavailable" }), "service_failure");
  assert.equal(gapOf({ verdict: "undetermined", reason: "judge_unavailable" }), "judge_failure");
});

test("budget：每轮 6 次、每条 2 次、总期限 120 秒", () => {
  const budget = createBudget({ startedAt: 1000 });
  for (let i = 0; i < 2; i += 1) {
    assert.equal(budgetCheck(budget, { kind: "search", claimIndex: 0, nowMs: 2000 }).ok, true);
    budgetSpend(budget, { kind: "search", claimIndex: 0 });
  }
  assert.deepEqual(budgetCheck(budget, { kind: "search", claimIndex: 0, nowMs: 2000 }), { ok: false, reason: "over_budget" });
  assert.equal(budgetCheck(budget, { kind: "search", claimIndex: 1, nowMs: 2000 }).ok, true);
  assert.equal(budget.external, 2);
  assert.deepEqual(budgetCheck(budget, { kind: "search", claimIndex: 2, nowMs: 1000 + 120000 }), { ok: false, reason: "deadline" });
});

test("budget：缓存命中计入逻辑步数但不占外部请求；模型调用有独立上限", () => {
  const budget = createBudget({ limits: { maxModelCallsPerRound: 1 } });
  budgetSpend(budget, { kind: "cache" });
  assert.equal(budget.external, 0);
  assert.equal(budget.cached, 1);
  budgetSpend(budget, { kind: "model" });
  assert.equal(budgetCheck(budget, { kind: "model" }).ok, false);
});

test("refineStopReason：不可补查的缺口、已改写、超预算、超期限都直接停", () => {
  const budget = createBudget({ startedAt: 0 });
  assert.equal(refineStopReason({ gap: "service_failure", budget, nowMs: 1 }), "not_refinable");
  assert.equal(refineStopReason({ gap: "judge_failure", budget, nowMs: 1 }), "not_refinable");
  assert.equal(refineStopReason({ gap: "single_source", budget, nowMs: 1 }), null);
  assert.equal(refineStopReason({ gap: "single_source", budget, nowMs: 120001 }), "deadline");
  budgetSpend(budget, { kind: "refine" });
  assert.equal(refineStopReason({ gap: "single_source", budget, nowMs: 1 }), "rewrite_used");
});

test("validateRefine：非法动作与重复查询一律降级为 stop，不执行模型动作", () => {
  const seen = ["小米电视X2标准版 充电功率 官方参数"];
  const anchors = [{ quote: "小米电视X2标准版", kind: "model" }];
  assert.deepEqual(validateRefine({ action: "open_url", query: "x" }, { anchors, seenQueries: seen }), { action: "stop", query: "", reason: "model_stop" });
  assert.equal(validateRefine({ action: "search", query: "小米电视X2标准版 充电功率 官方参数" }, { anchors, seenQueries: seen }).reason, "duplicate_query");
  assert.equal(validateRefine({ action: "search", query: "充电功率" }, { anchors, seenQueries: seen }).reason, "lost_anchor");
  assert.deepEqual(validateRefine({ action: "search", query: "小米电视X2标准版 有线充电 最高功率" }, { anchors, seenQueries: seen }),
    { action: "search", query: "小米电视X2标准版 有线充电 最高功率", reason: null });
});

test("plan_version 随常量走，缓存与诊断用它区分口径", () => {
  assert.equal(PLAN_VERSION, "1");
});
