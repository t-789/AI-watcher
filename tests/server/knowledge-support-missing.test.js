// Knowledge Track 支持票最小缺口护栏：模型自报缺少数值/条件/指标时不得计为支持。
import test from "node:test";
import assert from "node:assert/strict";
import { validateKnowledgeStances } from "../../src/server/ai.js";

const source = {
  source_id: "s1",
  title: "Leaf film contamination and wheel-rail friction",
  snippet: "Leaf film contamination reduces friction at the wheel-rail interface.",
  site: "nature.com",
  url: "https://www.nature.com/articles/s41586-022-00001-x",
  fact_source: { tier: 1 },
};
const options = {
  claimText: "叶膜使轮轨摩擦系数下降近九成",
  claimQuery: "叶膜 轮轨 摩擦系数",
  claimContext: { entity: "叶膜", en_aliases: ["leaf film"], title: "落叶为何让火车打滑" },
  queryEn: "leaf film friction wheel rail",
  anchors: [{ kind: "entity", quote: "叶膜" }],
};

test("Knowledge 支持票带 missing 缺口时降级为相关但缺证据，不计票", () => {
  const out = validateKnowledgeStances([
    { source_id: "s1", stance: "support", quote: "Leaf film contamination reduces friction", rationale: "只支持方向，没有数值", conflict_type: null, missing: "number" },
  ], [source], options)[0];
  assert.equal(out.stance, "irrelevant");
  assert.equal(out.quote, null);
  assert.equal(out.downgraded, "scope_unknown");
  assert.equal(out.prior_stance, "support");
  assert.equal(out.relevant, true);
  assert.equal(out.missing, "number");
});

test("Knowledge 支持票没有 missing 时仍可计票", () => {
  const out = validateKnowledgeStances([
    { source_id: "s1", stance: "support", quote: "Leaf film contamination reduces friction", rationale: "来源直接支持叶膜降低摩擦", conflict_type: null, missing: null },
  ], [source], { ...options, claimText: "叶膜会降低轮轨摩擦系数" })[0];
  assert.equal(out.stance, "support");
  assert.equal(out.quote, "Leaf film contamination reduces friction");
});
