import test from "node:test";
import assert from "node:assert/strict";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { renderAssessmentBasis } from "../../src/core/verify-text.js";

const claim = { text: "暗反应的场所是叶绿体的基质", kind: "quote", context: { entity: "暗反应" } };

test("多学科来源类别透传：textbook / science_ref / course_platform", () => {
  const textbook = factSourceFor({ url: "https://moocs.unipus.cn/course/7758", title: "课程", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog);
  assert.equal(textbook.tier, 2);
  assert.equal(textbook.textbook, true);

  const science = factSourceFor({ url: "https://chinese.pku.edu.cn/xwgg/xwdt/" + "0".repeat(32) + ".htm", title: "学术动态", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog);
  assert.equal(science.tier, 2);
  assert.equal(science.science_ref, true);

  for (const url of ["https://www.icourse163.org/course/PKU-1207039818", "https://www.xuetangx.com/course/THU03051000444/31376253"]) {
    const platform = factSourceFor({ url, title: "在线课程", snippet: "暗反应的场所是叶绿体的基质" }, claim, catalog);
    assert.equal(platform.tier, 2, url);
    assert.equal(platform.course_platform, true, url);
    assert.equal(platform.textbook, undefined, url);
  }
});

test("science_ref 与 course_platform 按二档正常计票，不被 answer_bank 弱封顶", () => {
  const source = (url, group, extra) => ({
    source_id: url.slice(-1), title: "来源", url, site: "example.edu.cn", stance: "support",
    quote: "暗反应的场所是叶绿体的基质", fact_source: { tier: 2, group, ...extra },
  });
  const science = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://a.example.edu.cn/1", "a", { science_ref: true }), source("https://b.example.edu.cn/2", "b", { science_ref: true })],
  });
  assert.equal(science.assessment, "strong_support");
  assert.equal(renderAssessmentBasis(science), "2 份官方科研/科普机构支持这句。");

  const platform = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://www.icourse163.org/course/a", "中国大学MOOC", { course_platform: true }), source("https://www.xuetangx.com/course/b", "学堂在线", { course_platform: true })],
  });
  assert.equal(platform.assessment, "strong_support");
  assert.equal(renderAssessmentBasis(platform), "2 份在线课程平台支持这句。");

  const singlePlatform = aggregateFactVerification({
    claim, now: 1000,
    judged: [source("https://www.xuetangx.com/course/b", "学堂在线", { course_platform: true })],
  });
  assert.equal(singlePlatform.assessment, "weak_support");
});
