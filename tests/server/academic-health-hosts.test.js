// Tier 1 英文官方健康机构（无 science_ref 标记）也能用英文实词判主题相关。
import test from "node:test";
import assert from "node:assert/strict";
import { validateKnowledgeStances } from "../../src/server/ai.js";

const options = {
  claimText: "咖啡不会致癌", claimQuery: "咖啡 致癌",
  claimContext: { entity: "咖啡", en_aliases: ["coffee"], title: "健康说法" },
  queryEn: "coffee cancer risk", anchors: [{ kind: "entity", quote: "咖啡" }],
};

test("新增五个 Tier 1 官方健康域名可命中英文实词相关性", () => {
  const urls = [
    "https://www.fda.gov/food/coffee-cancer-risk",
    "https://www.nice.org.uk/guidance/coffee-cancer-risk",
    "https://www.ecdc.europa.eu/en/coffee-cancer-risk",
    "https://www.canada.ca/en/health-canada/services/coffee-cancer-risk.html",
    "https://odphp.health.gov/health-topics/coffee-cancer-risk",
  ];
  for (const url of urls) {
    const source = { source_id: "s1", title: "Coffee and cancer risk", snippet: "Evidence shows coffee does not increase cancer risk.", url, fact_source: { tier: 1 } };
    const out = validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [source], options)[0];
    assert.equal(out.relevant, true, url);
  }
  const tier3 = { source_id: "s1", title: "Coffee and cancer risk", snippet: "Evidence shows coffee does not increase cancer risk.", url: "https://blog.example.com/coffee", fact_source: { tier: 3 } };
  assert.notEqual(validateKnowledgeStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [tier3], options)[0].relevant, true);
});