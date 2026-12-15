import test from "node:test";
import assert from "node:assert/strict";
import { expertSources } from "../../src/features/perspectives/events.js";
import { validateCards } from "../../src/features/perspectives/core.js";
import { ROLES } from "../../src/features/perspectives/roles.js";
import { promptFor } from "../../src/features/perspectives/prompts.js";
import { setup } from "./helpers.mjs";

test("同一报道的不同进展分别标记和引用，不能跨段拼成一句", () => {
  const quotes = ["公司称将调整安排。", "员工代表随后提出异议。"];
  const sources = expertSources({
    evidence: [{ source_id: "s1", tier: 2, site: "news.cn" }],
    context: quotes.map((quote, i) => ({
      kind: i ? "response" : "background", status: i ? "reported" : "party_statement",
      novelty: i ? "new" : "covered", evidence: [{ source_id: "s1", quote }],
    })),
  }, { excerptsOnly: true });
  assert.deepEqual(sources.map(s => [s.status, s.novelty]), [["party_statement", "covered"], ["reported", "new"]]);
  const check = quote => validateCards({ cards: [{ role_id: "law_policy",
    facts: [{ text: "代表有异议", evidence: [{ source_id: "s1", quote }] }] }] }, ["law_policy"], sources);
  assert.equal(check(quotes[1]).length, 1);
  assert.equal(check(quotes.join("\n")).length, 0);
});

test("角色升级复用原事件资料，生成和复核使用同一指定视角", async t => {
  const { service, store, queries, calls } = setup(t);
  const role = "economics";
  service.start("c1", { role_ids: [role] });
  await service.wait("c1");
  const count = queries.length;
  const old = store.getPerspectiveRuns("c1")[0];
  const card = { role_id: role };
  old.role_versions[role] = "old";
  old.expert_status = "done";
  old.expert_cards = [card];
  old.expert_cache = { [role]: { version: "old", card, checked_at: old.checked_at } };
  store.putPerspectiveRun(old);
  assert.deepEqual(service.peek("c1").expert_cards, []);
  service.start("c1", { role_ids: [role], with_expert: true });
  await service.wait("c1");
  assert.equal(queries.length, count);
  assert.equal(calls.at(-1).stage, "experts");
  assert.ok(calls.at(-1).input.sources.some(s => s.kind && s.status));
  for (const stage of ["experts", "review"]) {
    const prompt = promptFor(stage, [role]);
    assert.ok(prompt.includes(ROLES[role].instructions));
    assert.ok(!prompt.includes(ROLES.law_policy.instructions));
  }
});
