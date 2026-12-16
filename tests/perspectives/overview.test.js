import test from "node:test";
import assert from "node:assert/strict";
import { validateOverview, reviewedOverview } from "../../src/features/perspectives/core.js";
import { setup, results, NOW } from "./helpers.mjs";

test("综述逐段拒绝拼接、低档来源和复核缺失或冲突", () => {
  const s = { ...results[0], source_id: "s1", tier: 2 };
  const paragraph = { text: "测试以编译为主。", evidence: [{ source_id: "s1", quote: s.snippet }] };
  const invalid = { ...paragraph, evidence: [{ source_id: "s1", quote: "不存在的引文" }] };
  const raw = { overview: [paragraph, invalid] };
  assert.deepEqual(validateOverview(raw, [s]), [paragraph]);
  assert.deepEqual(validateOverview(raw, [{ ...s, tier: 4 }]), []);
  assert.deepEqual(reviewedOverview([paragraph], {}), []);
  const verdict = { index: 0, valid: true };
  assert.deepEqual(reviewedOverview([paragraph], { overview_reviews: [verdict, verdict] }), []);
});

test("第三条定向资料可参与综述与专业卡；角色切换复用综述及原始检索", async t => {
  const x = setup(t);
  const extra = { title: "星河电脑的维修成本", snippet: "星河电脑提供零件更换报价。", url: "https://people.com.cn/cost" };
  let searches = 0;
  x.search.search = async () => {
    searches++;
    return { ok: true, results: [...results, extra], notes: { fetched_at: NOW, requests: 1 } };
  };
  const original = x.ai.perspective;
  const packs = [];
  x.ai.perspective = async (stage, input, options) => {
    if (stage === "assess") return { value: { context: [] } };
    if (stage === "experts") {
      packs.push(input);
      const ref = input.sources.find(s => s.snippet === extra.snippet);
      const evidence = [{ source_id: ref.source_id, quote: extra.snippet }];
      return { value: {
        overview: input.write_overview ? [{ text: "据相关报道，厂商提供零件更换报价。", evidence }] : [],
        cards: [{ role_id: options.roles[0], facts: [{ text: extra.snippet, evidence }],
          evaluation: { text: "报价只能解释部分维护成本。", basis_fact_indices: [0] },
          analysis: [{ text: "更换频率决定实际支出。".repeat(10), basis_fact_indices: [0] }] }],
      } };
    }
    if (stage === "review") return { value: { overview_reviews: [{ index: 0, valid: true }],
      reviews: [{ role_id: options.roles[0], valid: true, facts: [{ index: 0, result: "supported" }] }] } };
    return original(stage, input, options);
  };
  x.service.start("c1", { with_expert: true, role_ids: ["economics"] });
  await x.service.wait("c1");
  const first = x.service.peek("c1");
  assert.equal(first.overview.length, 1);
  assert.ok(first.expert_cards[0].analysis[0].text.length > 100);
  assert.ok(packs[0].sources.length >= 3);
  const count = searches;
  x.service.start("c1", { scope: "experts", run_id: first.run_id, role_ids: ["engineering"] });
  await x.service.wait("c1");
  assert.deepEqual(x.service.peek("c1").overview, first.overview);
  assert.deepEqual(packs.map(p => p.write_overview), [true, false]);
  assert.equal(searches, count);
});
