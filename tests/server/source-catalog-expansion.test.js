// 官方健康来源扩容回归：覆盖国际卫生机构、医学社团/医院、中国省级卫健委与辟谣平台。
import test from "node:test";
import assert from "node:assert/strict";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";

const claim = { text: "某机构发布的健康参考", context: { entity: "健康" } };
const info = (url, title = "Health information", snippet = "General health reference.") => factSourceFor({ url, title, snippet }, claim, factSourceCatalog);

test("国际官方卫生机构：子域继承 Tier 1，检索/非健康路径仍拒绝", () => {
  assert.equal(info("https://www.nhlbi.nih.gov/health/health-topics").tier, 1);
  assert.equal(info("https://wwwnc.cdc.gov/travel/yellowbook").tier, 1);
  assert.equal(info("https://accessdata.fda.gov/drugsatfda_docs/label/2024/x.pdf").tier, 1);
  assert.equal(info("https://prevention.cancer.gov/healthy-living").tier, 1);
  assert.equal(info("https://www.nice.org.uk/guidance/ng123").tier, 1);
  assert.equal(info("https://www.nice.org.uk/search?q=health").tier, 3);
  assert.equal(info("https://www.ecdc.europa.eu/en/health-topics").tier, 1);
  assert.equal(info("https://www.canada.ca/en/health-canada/services/healthy-living.html").tier, 1);
  assert.equal(info("https://www.canada.ca/en/other-department.html").tier, 3);
  assert.equal(info("https://odphp.health.gov/health-topics").tier, 1);
  assert.equal(info("https://health.gov/other").tier, 3);
});

test("国际医学机构/社团/医院与医学核查来源：允许路径计 Tier 2 science_ref，拒绝路径回落", () => {
  const allowed = [
    "https://www.healthdirect.gov.au/conditions/cancer",
    "https://www.hopkinsmedicine.org/health/conditions-and-diseases",
    "https://www.cedars-sinai.org/health-library/conditions",
    "https://www.heart.org/en/health-topics/high-blood-pressure",
    "https://www.diabetes.org/about-diabetes/a1c",
    "https://www.lung.org/lung-health-diseases/lung-disease-lookup",
    "https://www.alz.org/alzheimers-dementia/what-is-alzheimers",
    "https://familydoctor.org/condition/acl-injury/",
    "https://www.acog.org/womens-health/experts-and-stories/ask-acog",
    "https://www.nhsinform.scot/healthy-living/",
    "https://science.feedback.org/health-feedback/claim-review",
  ];
  for (const url of allowed) {
    const fs = info(url);
    assert.equal(fs.tier, 2, url);
    assert.equal(fs.science_ref, true, url);
  }
  for (const url of [
    "https://www.healthdirect.gov.au/search?q=x",
    "https://www.hopkinsmedicine.org/about",
    "https://www.heart.org/en/search",
    "https://www.acog.org/womens-health/find-an-ob-gyn",
    "https://science.feedback.org/wp-admin/",
  ]) assert.equal(info(url).tier, 3, url);
});

test("中国医院科普子栏、科普中国与省级卫健委官方来源", () => {
  const allowed = [
    "https://www.rjh.com.cn/2018RJPortal/main/rjcz/jknw/index_27.shtml",
    "https://www.rjh.com.cn/2013ruijin/ruijin2017/rjcz/jknw/24498.shtml",
    "https://www.puh3.net.cn/info/2451/147221.htm",
    "https://www.zs-hospital.sh.cn/jiuyi/content/5356.html",
    "https://www.zs-hospital.sh.cn/jiuyi/channel/5252.html",
    "https://piyao.kepuchina.cn/article/detail/123",
    "https://wsjkw.sh.gov.cn/jthl/2026/abc.html",
    "https://wjw.beijing.gov.cn/zwgk/health/123.html",
    "https://wsjkw.gd.gov.cn/jkkp/jplm/zbj/index_18.html",
  ];
  for (const url of allowed) {
    const fs = info(url);
    assert.equal(fs.tier, 2, url);
    assert.equal(fs.science_ref, true, url);
  }
  for (const url of [
    "https://www.rjh.com.cn/2018RJPortal/main/other/index.html",
    "https://www.puh3.net.cn/info/9999/1.htm",
    "https://www.zs-hospital.sh.cn/jiuyi/channel/5025.html",
    "https://wsjkw.sh.gov.cn/search/abc.html",
    "https://wsjkw.sh.gov.cn/hdjl/abc.html",
  ]) assert.equal(info(url).tier, 3, url);
});

test("扩容后规则 id 无重复，关键主机不产生重复条目", () => {
  const ids = factSourceCatalog.rules.map((rule) => rule.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(factSourceCatalog.rules.filter((rule) => rule.host === "nhs.uk").length, 1);
  assert.equal(factSourceCatalog.rules.filter((rule) => rule.host === "who.int" && rule.suffix === true).length, 1);
});