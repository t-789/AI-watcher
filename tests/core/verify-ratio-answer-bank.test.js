import test from "node:test";
import assert from "node:assert/strict";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";
import { aggregateFactVerification, pickPopup } from "../../src/core/verify.js";
import { renderAssessmentBasis, renderGuardianSummary } from "../../src/core/verify-text.js";
import { validateStances } from "../../src/server/ai.js";

const ratioClaimText = "叶绿素的含量是比较多的 占3/4";
const ratioContext = {
  entity: "叶绿素",
  lines: [
    { t: 35.8, text: "那么色素一共分为两大类" },
    { t: 37.5, text: "分别是叶绿素" },
    { t: 38.9, text: "还有类胡萝卜素" },
    { t: 42.4, text: "真的叶绿素的含量是比较多的" },
    { t: 44.1, text: "占3/4" },
  ],
};

function ratioStance(quote) {
  const sources = [{ source_id: "s1", title: "叶绿素的含量", snippet: quote }];
  const raw = [{ source_id: "s1", stance: "support", quote, subject: "叶绿素" }];
  return validateStances(raw, sources, {
    claimText: ratioClaimText, claimKind: "number", claimContext: ratioContext,
    anchors: [{ kind: "entity", quote: "叶绿素" }],
  })[0];
}

test("受控比例等价：3/4 可匹配 3 倍、75%、3:1，但缺少两个组成部分/总量时不支持", () => {
  assert.equal(ratioStance("叶绿素的含量大约是类胡萝卜素的3倍。").basis, "ratio_equivalent");
  assert.equal(ratioStance("叶绿素占光合色素总量的75%，类胡萝卜素占25%。").basis, "ratio_equivalent");
  assert.equal(ratioStance("叶绿素与类胡萝卜素的比例是3:1。").basis, "ratio_equivalent");
  const missingContext = validateStances(
    [{ source_id: "s1", stance: "support", quote: "叶绿素是类胡萝卜素的3倍。", subject: "叶绿素" }],
    [{ source_id: "s1", title: "叶绿素", snippet: "叶绿素是类胡萝卜素的3倍。" }],
    { claimText: ratioClaimText, claimKind: "number", claimContext: { entity: "叶绿素", lines: [] }, anchors: [{ kind: "entity", quote: "叶绿素" }] },
  )[0];
  assert.notEqual(missingContext.stance, "support");
  const wrongFactor = ratioStance("叶绿素的含量大约是类胡萝卜素的2倍。");
  assert.notEqual(wrongFactor.stance, "support");
  // 新抽取可能把实体设成更宽泛的“绿色植物”，比例对象仍由来源 subject / 上下文中的组成部分确定
  const broadEntity = validateStances(
    [{ source_id: "s1", stance: "support", quote: "叶绿素的含量大约是类胡萝卜素的3倍。", subject: "叶绿素" }],
    [{ source_id: "s1", title: "叶绿素的含量", snippet: "叶绿素的含量大约是类胡萝卜素的3倍。" }],
    { claimText: ratioClaimText, claimKind: "number", claimContext: { ...ratioContext, entity: "绿色植物" },
      anchors: [{ kind: "entity", quote: "绿色植物" }, { kind: "entity", quote: "叶绿素" }, { kind: "entity", quote: "类胡萝卜素" }] },
  )[0];
  assert.equal(broadEntity.basis, "ratio_equivalent");
  const broadSubject = validateStances(
    [{ source_id: "s1", stance: "support", quote: "高等植物叶绿体色素的含量：叶绿素：类胡萝卜素=3：1 叶绿素a：叶绿素b=3：1", subject: "高等植物叶绿体色素" }],
    [{ source_id: "s1", title: "第四章 植物的光合作用", snippet: "高等植物叶绿体色素的含量：叶绿素：类胡萝卜素=3：1 叶绿素a：叶绿素b=3：1" }],
    { claimText: ratioClaimText, claimKind: "number", claimContext: { ...ratioContext, entity: "绿色植物" },
      anchors: [{ kind: "entity", quote: "绿色植物" }, { kind: "entity", quote: "叶绿素" }, { kind: "entity", quote: "类胡萝卜素" }] },
  )[0];
  assert.equal(broadSubject.stance, "support");
});

test("题库解析与教材来源分类、聚合封顶与文案", () => {
  const claim = { text: "暗反应的场所是叶绿体的基质", kind: "quote", context: { entity: "暗反应" } };
  const q = (url) => factSourceFor({ url, title: "题库", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog);
  assert.equal(q("https://www.zybang.com/question/1").answer_bank, true);
  assert.equal(q("https://qb.zuoyebang.com/xfe-question/question/2").answer_bank, true);
  assert.equal(q("https://www.zybang.com/other/1").tier, 3);
  assert.equal(factSourceFor({ url: "https://www.pep.com.cn/jxzy/xzzq/a.pdf", title: "教材", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog).textbook, true);
  assert.equal(factSourceFor({ url: "https://basic.smartedu.cn/syncClassroom/a", title: "课程", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog).textbook, true);

  const source = (url, stance, fact_source) => ({
    source_id: url.slice(-1), title: "暗反应场所", url, site: "zybang.com", stance,
    quote: "暗反应的场所是叶绿体的基质", fact_source,
  });
  const answerBankOnly = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://www.zybang.com/question/1", "support", { tier: 2, group: "作业帮", answer_bank: true }),
      source("https://qb.zuoyebang.com/xfe-question/question/2", "support", { tier: 2, group: "作业帮2", answer_bank: true })],
  });
  assert.equal(answerBankOnly.assessment, "weak_support");
  assert.equal(answerBankOnly.standard_popup_suppressed, true);
  assert.equal(renderAssessmentBasis(answerBankOnly), "2 份题库解析支持这句。");
  assert.equal(renderGuardianSummary(answerBankOnly).reason, "有题库解析提到了相同说法。");

  const textbook = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://www.pep.com.cn/jxzy/xzzq/a.pdf", "support", { tier: 2, group: "人民教育出版社", textbook: true }),
      source("https://www.news.cn/a/2", "support", { tier: 2, group: "新华网" })],
  });
  assert.equal(textbook.assessment, "strong_support");
  assert.ok(renderAssessmentBasis(textbook).includes("官方教材/课程资料"));
  assert.ok(renderAssessmentBasis(textbook).includes("独立报道或实测"));

  const conflict = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://www.zybang.com/question/1", "support", { tier: 2, group: "作业帮", answer_bank: true }),
      source("https://qb.zuoyebang.com/xfe-question/question/2", "contradict", { tier: 2, group: "作业帮2", answer_bank: true })],
  });
  assert.equal(conflict.assessment, "conflicting");
  assert.equal(pickPopup([conflict], "standard"), null);
  assert.equal(pickPopup([conflict], "guardian"), 0);
});
