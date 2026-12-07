import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SEARCH, VERIFY_MODES, VERIFY_PROFILES } from "../../src/core/constants.js";
import { aggregateFactVerification, gateVerification, pickPopup } from "../../src/core/verify.js";
import {
  GUARDIAN_BADGE,
  GUARDIAN_BANNER,
  GUARDIAN_REASON,
  TEMPLATE_STRINGS,
  findBannedWord,
  renderGuardianSummary,
} from "../../src/core/verify-text.js";
import {
  ADAPTIVE_COOLDOWN_MS,
  ADAPTIVE_QUEUE_CAPACITY,
  nextCooldownUntil,
  recordAdaptiveEvent,
  suggestVerifyMode,
} from "../../src/core/verify-adaptive.js";

const item = (topics, contentType, status = "ai") => ({
  topics: topics.map((t) => ({ t, w: 1 / topics.length })),
  value_notes: contentType ? { content_type: contentType } : null,
  annotation: { status },
});

const claim = { text: "2025年中国出生人口为950万人", kind: "number", t: 45, context: { entity: "中国", qualifiers: ["2025年"] } };
const tier1Contradict = {
  source_id: "s1",
  url: "https://stats.gov.cn/sj/tjgb/1",
  title: "统计公报",
  site: "stats.gov.cn",
  tier: 1,
  stance: "contradict",
  diff: "number",
  quote: "2025年中国出生人口为900万人。",
  fact_source: { tier: 1, publisher: "国家统计局", group: "NBS" },
};
const tier2ContradictA = {
  source_id: "s2",
  url: "https://xinhuanet.com/a/1",
  title: "新华网报道",
  site: "xinhuanet.com",
  tier: 2,
  stance: "contradict",
  diff: "number",
  quote: "2025年中国出生人口为900万人。",
  fact_source: { tier: 2, publisher: "新华网", group: "Xinhua" },
};
const tier2ContradictB = {
  source_id: "s3",
  url: "https://thepaper.cn/b/2",
  title: "澎湃报道",
  site: "thepaper.cn",
  tier: 2,
  stance: "contradict",
  diff: "number",
  quote: "2025年中国出生人口为900万人。",
  fact_source: { tier: 2, publisher: "澎湃新闻", group: "ThePaper" },
};
const tier1Support = {
  source_id: "s4",
  url: "https://stats.gov.cn/sj/tjgb/2",
  title: "统计公报原文",
  site: "stats.gov.cn",
  tier: 1,
  stance: "support",
  quote: "2025年中国出生人口为950万人。",
  fact_source: { tier: 1, publisher: "国家统计局", group: "NBS" },
};

test("单调性不变量：light → standard → guardian 门槛与冷却递减、预算递增且受全局额度约束", () => {
  assert.deepEqual([...VERIFY_MODES], ["light", "standard", "guardian"]);
  const [L, S, G] = VERIFY_MODES.map((m) => VERIFY_PROFILES[m]);

  assert.ok(L.schedule.fraction > S.schedule.fraction && S.schedule.fraction > G.schedule.fraction);
  assert.ok(L.schedule.min_seconds > S.schedule.min_seconds && S.schedule.min_seconds > G.schedule.min_seconds);
  assert.ok(L.schedule.max_seconds >= S.schedule.max_seconds && S.schedule.max_seconds > G.schedule.max_seconds);
  assert.ok(L.schedule.cooldown_ms > S.schedule.cooldown_ms && S.schedule.cooldown_ms > G.schedule.cooldown_ms);
  assert.ok(L.schedule.min_new_chars > S.schedule.min_new_chars && S.schedule.min_new_chars > G.schedule.min_new_chars);

  assert.ok(L.budget.maxClaims < S.budget.maxClaims && S.budget.maxClaims < G.budget.maxClaims);
  assert.ok(
    L.budget.maxExternalRequestsPerRound < S.budget.maxExternalRequestsPerRound
      && S.budget.maxExternalRequestsPerRound < G.budget.maxExternalRequestsPerRound,
  );
  for (const profile of [L, S, G]) {
    assert.ok(profile.budget.maxExternalRequestsPerRound <= SEARCH.dailyBudget.bocha);
  }
});

test("判定恒定性：同一组 judged 来源在三挡下 aggregateFactVerification 输出完全一致", () => {
  const inputs = [
    [tier1Contradict],
    [tier2ContradictA],
    [tier2ContradictA, tier2ContradictB],
    [tier1Support, tier2ContradictA],
    [tier1Support],
  ];
  for (const judged of inputs) {
    const outputs = VERIFY_MODES.map(() => aggregateFactVerification({ claim, judged, now: 1000 }));
    for (let i = 1; i < outputs.length; i += 1) {
      assert.equal(outputs[i].assessment, outputs[0].assessment);
      assert.deepEqual(outputs[i].assessment_counts, outputs[0].assessment_counts);
      assert.equal(outputs[i].assessment_reason, outputs[0].assessment_reason);
    }
  }
});

test("门控矩阵：三挡主题与内容类型梯度放行（light 严格、standard 放开观点/vlog、guardian 不限类型）", () => {
  assert.equal(gateVerification(item(["news"], "资讯"), "light").status, "eligible");
  assert.equal(gateVerification(item(["science"], "评测"), "light").status, "eligible");
  assert.equal(gateVerification(item(["news"], "观点"), "light").status, "not_applicable");
  assert.equal(gateVerification(item(["news"], "vlog"), "light").status, "not_applicable");
  assert.equal(gateVerification(item(["news"], "娱乐"), "light").status, "not_applicable");
  assert.equal(gateVerification(item(["tech"], "资讯"), "light").status, "not_applicable");
  assert.equal(gateVerification(item(["study"], "教程"), "light").status, "not_applicable");

  assert.equal(gateVerification(item(["tech"], "资讯"), "standard").status, "eligible");
  assert.equal(gateVerification(item(["study"], "教程"), "standard").status, "eligible");
  assert.equal(gateVerification(item(["news"], "观点"), "standard").status, "eligible");
  assert.equal(gateVerification(item(["tech"], "vlog"), "standard").status, "eligible");
  assert.equal(gateVerification(item(["news"], "娱乐"), "standard").status, "not_applicable");
  assert.equal(gateVerification(item(["life"], "评测"), "standard").status, "not_applicable");

  assert.equal(gateVerification(item(["life"], "评测"), "guardian").status, "eligible");
  assert.equal(gateVerification(item(["life"], null), "guardian").status, "eligible");
  assert.equal(gateVerification(item(["life"], "vlog"), "guardian").status, "eligible");
  assert.equal(gateVerification(item(["life"], "娱乐"), "guardian").status, "eligible");
  assert.equal(gateVerification(item(["science"], null), "guardian").status, "eligible");
  assert.equal(gateVerification(item(["game"], "资讯"), "guardian").status, "not_applicable");
});

test("自动展开矩阵：light 永不弹、standard 严守双源、guardian 放行单源一档与 weak_contradict 且继续拦截越门控/判错", () => {
  const singleTier1 = aggregateFactVerification({ claim, judged: [tier1Contradict], now: 1000 });
  const weakCon = aggregateFactVerification({ claim, judged: [tier2ContradictA], now: 1000 });
  const twoTier2 = aggregateFactVerification({ claim, judged: [tier2ContradictA, tier2ContradictB], now: 1000 });
  const conflicting = aggregateFactVerification({ claim, judged: [tier1Support, tier2ContradictA], now: 1000 });

  assert.equal(pickPopup([twoTier2, conflicting, singleTier1], "light"), null);

  assert.equal(pickPopup([singleTier1], "standard"), null);
  assert.equal(pickPopup([weakCon], "standard"), null);
  assert.equal(pickPopup([twoTier2], "standard"), 0);
  assert.equal(pickPopup([conflicting], "standard"), 0);

  assert.equal(pickPopup([singleTier1], "guardian"), 0);
  assert.equal(pickPopup([weakCon], "guardian"), 0);
  assert.equal(pickPopup([conflicting], "guardian"), 0);
  assert.equal(pickPopup([{ ...singleTier1, gate_override: true }], "guardian"), null);
  assert.equal(pickPopup([{ ...singleTier1, user_disputed: true }], "guardian"), null);
  assert.equal(pickPopup([{ ...singleTier1, needs_reverification: true }], "guardian"), null);
});

test("文案安全：renderGuardianSummary 全部分支、TEMPLATE_STRINGS 与 verify-panel.js 不含禁用词", () => {
  const singleTier1 = aggregateFactVerification({ claim, judged: [tier1Contradict], now: 1000 });
  const samples = [
    singleTier1,
    { assessment: "strong_contradict", diffs: ["time"] },
    { assessment: "strong_contradict", diffs: ["scope"] },
    { assessment: "strong_contradict", diffs: [] },
    { assessment: "weak_contradict" },
    { assessment: "conflicting" },
    { assessment: "strong_support" },
    { assessment: "weak_support" },
    { assessment: "undetermined", assessment_reason: "search_unavailable" },
    { assessment: "undetermined", assessment_reason: "no_sources" },
    { verdict: "contradicted" },
    { verdict: "partially_off" },
    { verdict: "consistent" },
  ];
  assert.equal(renderGuardianSummary(singleTier1).reason, GUARDIAN_REASON.strong_contradict_number);
  assert.equal(renderGuardianSummary(samples[1]).reason, GUARDIAN_REASON.strong_contradict_time);
  assert.equal(renderGuardianSummary(samples[2]).reason, GUARDIAN_REASON.strong_contradict_scope);
  assert.equal(renderGuardianSummary(samples[3]).reason, GUARDIAN_REASON.strong_contradict_other);
  assert.equal(renderGuardianSummary(samples[8]).reason, GUARDIAN_REASON.undetermined_search);
  assert.equal(renderGuardianSummary(samples[9]).reason, GUARDIAN_REASON.undetermined_other);

  for (const s of samples) {
    const out = renderGuardianSummary(s);
    assert.equal(findBannedWord(out.badge), null);
    assert.equal(findBannedWord(out.banner || ""), null);
    assert.equal(findBannedWord(out.reason), null);
  }
  for (const text of [...Object.values(GUARDIAN_BADGE), ...Object.values(GUARDIAN_BANNER), ...Object.values(GUARDIAN_REASON)]) {
    assert.ok(TEMPLATE_STRINGS.includes(text), "新模板未进入 TEMPLATE_STRINGS：" + text);
  }
  for (const text of TEMPLATE_STRINGS) {
    assert.equal(findBannedWord(text), null, "TEMPLATE_STRINGS 含禁用词：" + text);
  }
  const panelSrc = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
  assert.equal(findBannedWord(panelSrc), null, "verify-panel.js 不得含禁用词");
});

test("隐式切换建议边界：样本门槛、7天冷却、高关注升档与连续快关/静音降档", () => {
  const T = 1_795_000_000_000;
  let events = [];
  for (let i = 0; i < 4; i += 1) events = recordAdaptiveEvent(events, { kind: "manual_trigger", at: T + i });
  assert.equal(suggestVerifyMode(events, "standard", T + 10, 0), null, "不足 5 条不建议");

  events = recordAdaptiveEvent(events, { kind: "expand_sources", at: T + 4 });
  assert.deepEqual(suggestVerifyMode(events, "standard", T + 10, 0), { target: "guardian", reason: "high_engagement" });
  assert.deepEqual(suggestVerifyMode(events, "light", T + 10, 0), { target: "guardian", reason: "high_engagement" });
  assert.equal(suggestVerifyMode(events, "guardian", T + 10, 0), null, "已在强护航时不重复升档");
  assert.equal(suggestVerifyMode(events, "standard", T + 10, nextCooldownUntil(T + 5)), null, "7 天冷却期内不建议");

  let dismissQueue = [];
  for (let i = 0; i < 3; i += 1) dismissQueue = recordAdaptiveEvent(dismissQueue, { kind: "expand_sources", at: T + i });
  dismissQueue = recordAdaptiveEvent(dismissQueue, { kind: "quick_dismiss_popup", at: T + 10 });
  dismissQueue = recordAdaptiveEvent(dismissQueue, { kind: "quick_dismiss_popup", at: T + 20 });
  assert.deepEqual(suggestVerifyMode(dismissQueue, "guardian", T + 30, 0), { target: "light", reason: "low_disturbance" });
  assert.deepEqual(suggestVerifyMode(dismissQueue, "standard", T + 30, 0), { target: "light", reason: "low_disturbance" });
  assert.equal(suggestVerifyMode(dismissQueue, "light", T + 30, 0), null);

  let muteQueue = [];
  for (let i = 0; i < 3; i += 1) muteQueue = recordAdaptiveEvent(muteQueue, { kind: "manual_trigger", at: T + i });
  muteQueue = recordAdaptiveEvent(muteQueue, { kind: "mute_kind", at: T + 100 });
  muteQueue = recordAdaptiveEvent(muteQueue, { kind: "mute_kind", at: T + 200 });
  assert.deepEqual(suggestVerifyMode(muteQueue, "guardian", T + 300, 0), { target: "light", reason: "low_disturbance" });
  assert.equal(suggestVerifyMode(muteQueue, "guardian", T + ADAPTIVE_COOLDOWN_MS + 1000, 0), null, "超过 7 天的静音不再触发降档");

  const snapshot = JSON.stringify(muteQueue);
  let capped = muteQueue;
  for (let i = 0; i < 25; i += 1) capped = recordAdaptiveEvent(capped, { kind: "click_source_link", at: T + 1000 + i });
  assert.equal(JSON.stringify(muteQueue), snapshot, "recordAdaptiveEvent 不得修改入参");
  assert.equal(capped.length, ADAPTIVE_QUEUE_CAPACITY, "事件队列容量封顶为 20");
});
