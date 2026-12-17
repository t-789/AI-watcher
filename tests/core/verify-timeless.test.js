import test from "node:test";
import assert from "node:assert/strict";
import { factSourceFor, selectFactSources } from "../../src/core/fact-sources.js";
import { aggregateFactVerification, isTimelessAcademicClaim, pickPopup } from "../../src/core/verify.js";
import { renderAssessmentBasis } from "../../src/core/verify-text.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";

const NOW = Date.parse("2026-12-17T10:00:00Z");
const VIDEO = {
  title: "有性生殖是怎么起源的",
  topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }],
  value_notes: { content_type: "资讯" },
};
const claim = { text: "有性生殖是真核生物的一种繁殖方式", kind: "quote", context: { entity: "有性生殖" } };
const wiki = (url, title = "有性生殖", snippet = "有性生殖是真核生物的一种繁殖方式。") => ({
  url, title, snippet,
});

test("非时效学科/科普判定：科学学习类且无时效词才成立", () => {
  assert.equal(isTimelessAcademicClaim(claim, VIDEO, NOW), true);
  // 主题含 news 权重则拒绝
  assert.equal(isTimelessAcademicClaim(claim, { ...VIDEO, topics: [{ t: "science", w: 1 }, { t: "news", w: 0.1 }] }, NOW), false);
  // 评测类型、近期 timeliness 拒绝
  assert.equal(isTimelessAcademicClaim(claim, { ...VIDEO, value_notes: { content_type: "评测" } }, NOW), false);
  assert.equal(isTimelessAcademicClaim(claim, { ...VIDEO, value_notes: { content_type: "资讯", timeliness: "recent" } }, NOW), false);
  // 标题强时效词
  assert.equal(isTimelessAcademicClaim(claim, { ...VIDEO, title: "2026年最新统计" }, NOW), false);
  // 断言含近 2–3 年裸年份
  assert.equal(isTimelessAcademicClaim({ ...claim, text: "2025年有性生殖研究进展" }, VIDEO, NOW), false);
  // 中文口播近两年年份同样拒绝
  assert.equal(isTimelessAcademicClaim({ ...claim, text: "二零二五年有性生殖研究进展" }, VIDEO, NOW), false);
  // 多主题分摊：science 与 study 合计 ≥ 0.4 即可
  assert.equal(isTimelessAcademicClaim(claim, { ...VIDEO, topics: [{ t: "science", w: 0.35 }, { t: "study", w: 0.35 }] }, NOW), true);
  // 限定或已解析年份里的时间词同样拒绝
  assert.equal(isTimelessAcademicClaim({ ...claim, context: { qualifiers: ["2026-03"] } }, VIDEO, NOW), false);
  // 硬件型号锚点、软件版本号、强时效词
  assert.equal(isTimelessAcademicClaim({ ...claim, plan: { anchors: [{ kind: "model", quote: "X2" }] } }, VIDEO, NOW), false);
  assert.equal(isTimelessAcademicClaim({ ...claim, text: "Python 3.12 引入该语法" }, VIDEO, NOW), false);
  assert.equal(isTimelessAcademicClaim({ ...claim, text: "最新研究说明有性生殖" }, VIDEO, NOW), false);
  // 缺失 now / videoMeta 时保守拒绝
  assert.equal(isTimelessAcademicClaim(claim, VIDEO, null), false);
  assert.equal(isTimelessAcademicClaim(claim, null, NOW), false);
});

test("编审制百科归二档并带 encyclopedia 标记；维基百科仅正文条目在非时效科普下条件升档", () => {
  const zgbk = factSourceFor(wiki("https://www.zgbk.com/ecph/words?ID=1", "有性生殖", "有性生殖是真核生物的一种繁殖方式。"), claim, catalog);
  assert.equal(zgbk.tier, 2);
  assert.equal(zgbk.encyclopedia, true);
  const britannica = factSourceFor(wiki("https://www.britannica.com/science/reproduction-biology", "Reproduction", "有性生殖是真核生物的一种繁殖方式。"), claim, catalog);
  assert.equal(britannica.tier, 2);
  assert.equal(britannica.encyclopedia, true);
  const britannicaQuiz = factSourceFor(wiki("https://www.britannica.com/quiz/reproduction", "Reproduction quiz", "有性生殖是真核生物的一种繁殖方式。"), claim, catalog);
  assert.equal(britannicaQuiz.tier, 3);

  const article = wiki("https://zh.wikipedia.org/wiki/有性生殖");
  assert.equal(factSourceFor(article, claim, catalog, { timeless: false }).tier, 3);
  const upgraded = factSourceFor(article, claim, catalog, { timeless: true });
  assert.equal(upgraded.tier, 2);
  assert.equal(upgraded.conditional_encyclopedia, true);
  for (const path of ["/wiki/Talk:有性生殖", "/wiki/User:Someone", "/wiki/Category:生物学", "/wiki/分类:生物学", "/w/index.php?title=X"]) {
    const source = factSourceFor(wiki("https://zh.wikipedia.org" + path), claim, catalog, { timeless: true });
    assert.equal(source.tier, 3, path + " 不应升档");
  }
  // 百度百科不参与自动计票
  assert.equal(factSourceFor(wiki("https://baike.baidu.com/item/有性生殖"), claim, catalog, { timeless: true }).tier, 3);
});

function assess(claimValue, judged, options = {}) {
  return aggregateFactVerification({
    claim: claimValue, judged, now: NOW, videoMeta: VIDEO, mode: "standard",
    judgeOk: true, search: { ok: true }, ...options,
  });
}
const source = (url, stance, extra = {}) => ({
  source_id: url.slice(-1), title: "有性生殖", url, site: "zh.wikipedia.org", stance,
  quote: "有性生殖是真核生物的一种繁殖方式。", fact_source: { tier: 2, group: url, conditional_encyclopedia: true, encyclopedia: true },
  ...extra,
});

test("条件百科成票封顶 weak_*，一档或两条独立非条件来源才升强结论；标准模式不弹窗，强护航允许", () => {
  const conditional = [source("https://zh.wikipedia.org/wiki/A", "support"), source("https://zh.wikipedia.org/wiki/B", "support")];
  const weak = assess(claim, conditional);
  assert.equal(weak.assessment, "weak_support");
  assert.equal(weak.standard_popup_suppressed, true);

  const strong = assess(claim, [...conditional, { ...source("https://www.gov.cn/gongbao/1", "support"), fact_source: { tier: 1, group: "gov" } }]);
  assert.equal(strong.assessment, "strong_support");

  const conflicting = assess(claim, [
    source("https://zh.wikipedia.org/wiki/A", "support"),
    source("https://zh.wikipedia.org/wiki/B", "contradict"),
  ]);
  assert.equal(conflicting.assessment, "conflicting");
  assert.equal(conflicting.standard_popup_suppressed, true);
  assert.equal(pickPopup([conflicting], "standard"), null, "标准模式不应为条件百科参与的矛盾弹窗");
  assert.equal(pickPopup([conflicting], "guardian"), 0, "强护航按既有策略允许提醒");

  const weakContradict = assess(claim, [source("https://zh.wikipedia.org/wiki/A", "contradict")]);
  assert.equal(weakContradict.assessment, "weak_contradict");
  assert.equal(pickPopup([weakContradict], "guardian"), 0);
  assert.equal(pickPopup([weakContradict], "standard"), null);

  // 标记与核验模式解耦：即使结论在未指定模式时生成，标准模式弹窗层仍能拦截
  const noMode = aggregateFactVerification({ claim, judged: conditional, now: NOW, videoMeta: VIDEO });
  assert.equal(noMode.standard_popup_suppressed, true);
  const switched = { ...conflicting, mode: undefined };
  delete switched.standard_popup_suppressed;
  assert.equal(pickPopup([switched], "standard"), null, "切到标准模式后按现有票重新判断");
});

test("同音纠错通道封顶 weak_* 且标准模式不弹窗；评估依据把百科票称为百科参考条目", () => {
  const homophoneClaim = { ...claim, context: { ...claim.context, homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" } } };
  const result = assess(homophoneClaim, [
    { ...source("https://www.gov.cn/gongbao/1", "support"), fact_source: { tier: 1, group: "gov" } },
    { ...source("https://www.gov.cn/gongbao/2", "support"), fact_source: { tier: 1, group: "gov2" } },
  ]);
  assert.equal(result.assessment, "weak_support");
  assert.deepEqual(result.homophone_correction, { original: "穆勒吉伦", corrected: "穆勒棘轮" });
  assert.equal(result.standard_popup_suppressed, true);

  const encyclopediaOnly = assess(claim, [
    { ...source("https://www.zgbk.com/a", "support"), fact_source: { tier: 2, group: "zgbk", encyclopedia: true } },
    { ...source("https://www.zgbk.com/b", "support"), fact_source: { tier: 2, group: "zgbk2", encyclopedia: true } },
  ]);
  assert.equal(encyclopediaOnly.assessment, "strong_support");
  assert.equal(renderAssessmentBasis(encyclopediaOnly), "2 份百科参考条目支持这句。");
});
