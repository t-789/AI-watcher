// 权威医学/辟谣来源补齐与 Tier 2 英文相关性通道：让权威医学反驳票可计票、可触达正文补查。
import test from "node:test";
import assert from "node:assert/strict";
import { validateKnowledgeStances } from "../../src/server/ai.js";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";

const claim = { text: "咖啡不会致癌", context: { entity: "咖啡" } };
const sourceTier = (url, title = "Health information", snippet = "Coffee and cancer risk") =>
  factSourceFor({ url, title, snippet }, claim, factSourceCatalog);

test("NHS 规则合并、WHO 含子域、NCI 为一档，医学/辟谣站进入二档并标记 science_ref", () => {
  assert.equal(factSourceCatalog.rules.filter((rule) => rule.host === "nhs.uk").length, 1, "NHS 只保留一条规则");
  assert.equal(sourceTier("https://www.nhs.uk/conditions/contraception/").tier, 1);
  assert.equal(sourceTier("https://www.nhs.uk/live-well/eat-well/").tier, 1);
  assert.equal(sourceTier("https://www.who.int/news-room/fact-sheets/detail/coffee").tier, 1);
  assert.equal(sourceTier("https://iarc.who.int/news-and-events/coffee/").tier, 1);
  assert.equal(sourceTier("https://www.cancer.gov/types/breast-cancer").tier, 1);
  for (const url of [
    "https://www.cancer.org/cancer/types/breast-cancer.html",
    "https://www.cancerresearchuk.org/about-cancer/breast-cancer",
    "https://www.mayoclinic.org/diseases-conditions/breast-cancer/symptoms-causes/syc-20352470",
    "https://my.clevelandclinic.org/health/diseases/breast-cancer",
    "https://www.msdmanuals.com/home/cancer/overview-of-cancer",
    "https://www.msdmanuals.cn/home/cancer/overview-of-cancer",
  ]) {
    const fs = sourceTier(url);
    assert.equal(fs.tier, 2, url);
    assert.equal(fs.science_ref, true, url);
  }
});

test("联合辟谣平台按原文出处/发布机构归组", () => {
  const credited = sourceTier("https://www.piyao.org.cn/2026-12/18/c_123.htm", "咖啡致癌？专家回应", "来源：国家卫生健康委 专家指出咖啡不会致癌");
  assert.equal(credited.tier, 2);
  assert.equal(credited.group, "国家卫生健康委员会");
  const uncited = sourceTier("https://www.piyao.org.cn/2026-12/18/c_124.htm", "咖啡致癌？", "网传喝咖啡会致癌");
  assert.equal(uncited.tier, 3, "无可追溯出处时不当作独立权威票");
});

test("Tier 2 权威医学来源命中英文实词即可判 relevant，Tier 3 仍不触发", () => {
  const options = {
    claimText: "咖啡不会致癌",
    claimQuery: "咖啡 致癌",
    claimContext: { entity: "咖啡", en_aliases: ["coffee"], title: "健康说法" },
    queryEn: "coffee cancer risk",
    anchors: [{ kind: "entity", quote: "咖啡" }],
  };
  const tier2 = { source_id: "s1", title: "Coffee and cancer risk", snippet: "Evidence shows coffee does not increase cancer risk.", url: "https://www.cancer.org/healthy/coffee", fact_source: { tier: 2, science_ref: true } };
  const relevant = validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [tier2], options)[0];
  assert.equal(relevant.relevant, true);
  const wiki = { ...tier2, url: "https://en.wikipedia.org/wiki/Coffee", fact_source: { tier: 2, conditional_encyclopedia: true } };
  const wikiOut = validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [wiki], options)[0];
  assert.equal(wikiOut.relevant, true);
  const blog = { ...tier2, url: "https://blog.example.com/coffee", fact_source: { tier: 3 } };
  const blogOut = validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [blog], options)[0];
  assert.notEqual(blogOut.relevant, true);
});