import test from "node:test";
import assert from "node:assert/strict";
import { scoreAuthoredDataset } from "../../tools/score-authored-dataset.mjs";

const gold = new Map([
  ["CASE0001", {
    case_id: "CASE0001",
    layer: "hard_case",
    main_claim_id: "C1",
    candidates: [
      ...Array.from({ length: 10 }, (_, idx) => ({
        claim_id: "C" + (idx + 1),
        kind: "extract",
        quote: idx === 0 ? "投入强度是百分之三点三八" : "第" + (idx + 1) + "条事实陈述",
        resolution_expectation: idx === 0 ? "resolve_entity" : idx === 1 ? "defer_ambiguous" : undefined,
        resolved_entity: idx === 0 ? "规模以上高技术制造业" : undefined,
      })),
      { claim_id: "R1", kind: "reject", quote: "以后可能会更好" },
    ],
  }],
  ["CASE0002", {
    case_id: "CASE0002",
    layer: "natural",
    main_claim_id: "C1",
    candidates: [
      { claim_id: "C1", kind: "extract", quote: "2024年全国出生人口是900万人" },
      { claim_id: "C2", kind: "extract", quote: "这是一个保护性模糊说法" },
    ],
  }],
]);

const listTasks = new Map([
  ["CASE0001/C1/S-1", {
    task_id: "CASE0001/C1/S-1",
    case_id: "CASE0001",
    claim_id: "C1",
    is_main: true,
    purpose: "main_claim",
    claim_text: "投入强度是百分之三点三八",
    context_mode: "standard",
    body_sufficiency: "body_fills_gap",
    auto_open_target: false,
    expected_snippet: "abstain",
    expected_body: "true",
  }],
  ["CASE0002/C1/S-2", {
    task_id: "CASE0002/C1/S-2",
    case_id: "CASE0002",
    claim_id: "C1",
    is_main: true,
    purpose: "main_claim",
    claim_text: "2024年全国出生人口是900万人",
    context_mode: "standard",
    body_sufficiency: "snippet_sufficient",
    auto_open_target: true,
    expected_snippet: "false",
    expected_body: "false",
  }],
  ["CASE0002/C2/S-3", {
    task_id: "CASE0002/C2/S-3",
    case_id: "CASE0002",
    claim_id: "C2",
    is_main: false,
    purpose: "supplementary",
    claim_text: "这是一个保护性模糊说法",
    context_mode: "truncated",
    body_sufficiency: "insufficient_even_with_body",
    auto_open_target: false,
    expected_snippet: "abstain",
    expected_body: "abstain",
  }],
]);

test("score-authored-dataset：Recall@8、deferred_accuracy、双模式、auto_open_recall 与 truncated 分账", () => {
  const makeReport = (bodyFetch) => ({
    dataset: "authored-bocha-v2",
    split: "dev",
    model: "deepseek-flash",
    policy: "2026-11-29a",
    offline_check: false,
    body_fetch: bodyFetch,
    stages: ["extract", "judge"],
    cases: [
      {
        case_id: "CASE0001",
        extract: {
          claims: [
            { text: "投入强度是百分之三点三八", context: { entity: "规模以上高技术制造业" } },
            { text: "第3条事实陈述", context: { entity: "全国" } },
          ],
          deferred: [{ quote: "第2条事实陈述", reason: "ambiguous_entity" }],
        },
        judge: [{
          task_id: "CASE0001/C1/S-1",
          status: "done",
          body_ledger: { attempts: 1, ok_pages: 1, changed: 1, delta_tokens: 420 },
          verdicts: [{
            assessment: bodyFetch ? "strong_support" : "undetermined",
            reason: bodyFetch ? null : "no_relevant",
            auto_open_eligible: false,
          }],
        }],
      },
      {
        case_id: "CASE0002",
        extract: {
          claims: [{ text: "2024年全国出生人口是900万人", context: { entity: "全国出生人口" } }],
        },
        judge: [
          {
            task_id: "CASE0002/C1/S-2",
            status: "done",
            verdicts: [{ assessment: "strong_contradict", auto_open_eligible: true }],
          },
          {
            task_id: "CASE0002/C2/S-3",
            status: "done",
            verdicts: [{ assessment: "undetermined", reason: "no_relevant", auto_open_eligible: false }],
          },
        ],
      },
    ],
  });

  // 摘要模式
  const snippetScore = scoreAuthoredDataset({ report: makeReport(false), gold, listTasks });
  assert.equal(snippetScore.mode, "snippet");
  assert.equal(snippetScore.extraction.candidates, 12);
  assert.equal(snippetScore.extraction.ceiling_at_8, 10); // min(10,8) + min(2,8)
  assert.equal(snippetScore.extraction.matched, 3);
  assert.equal(snippetScore.extraction.recall_at_8, 0.3);
  assert.equal(snippetScore.extraction.deferred_accuracy, 1);
  assert.equal(snippetScore.auto_open_recall, 1);
  assert.equal(snippetScore.protection.total, 1);
  assert.equal(snippetScore.protection.abstained, 1);
  assert.equal(snippetScore.truncated_context.total, 1);
  assert.equal(snippetScore.truncated_context.abstained, 1);
  assert.equal(snippetScore.truncated_context.abstain_rate, 1);

  // 正文模式：body_fills_gap 在 expected_body="true" 下计入正确率，并记录 body_fetch_ledger
  const bodyScore = scoreAuthoredDataset({ report: makeReport(true), gold, listTasks });
  assert.equal(bodyScore.mode, "body");
  assert.equal(bodyScore.direction.correct["同向"], 1);
  assert.equal(bodyScore.direction.incorrect["同向"], 1);
  assert.equal(bodyScore.protection.total, 0);
  assert.equal(bodyScore.truncated_context.total, 1);
  assert.equal(bodyScore.body_fetch_ledger.requests, 1);
  assert.equal(bodyScore.body_fetch_ledger.hits, 1);
  assert.equal(bodyScore.body_fetch_ledger.changed, 1);
  assert.equal(bodyScore.body_fetch_ledger.delta_tokens, 420);
});

test("score-authored-dataset：--allow-cross-version-extract 控制跨版本配对与强制标记", () => {
  const extractReport = {
    dataset: "authored-bocha-v2",
    split: "dev",
    model: "deepseek-flash",
    policy: "2026-11-27c",
    claim_prompt_version: "v10",
    offline_check: false,
    stages: ["extract"],
    cases: [
      { case_id: "CASE0001", extract: { claims: [{ text: "投入强度是百分之三点三八" }] } },
      { case_id: "CASE0002", extract: { claims: [{ text: "2024年全国出生人口是900万人" }] } },
    ],
  };
  const judgeReport = {
    dataset: "authored-bocha-v2",
    split: "dev",
    model: "deepseek-flash",
    policy: "2026-11-29a",
    stance_prompt_version: "v25",
    offline_check: false,
    body_fetch: false,
    stages: ["judge"],
    cases: [
      { case_id: "CASE0001", judge: [] },
      { case_id: "CASE0002", judge: [{ task_id: "CASE0002/C1/S-2", status: "done", verdicts: [{ assessment: "strong_contradict", auto_open_eligible: true }] }] },
    ],
  };

  assert.throws(
    () => scoreAuthoredDataset({ report: judgeReport, extractReport, gold, listTasks, allowCrossVersionExtract: false }),
    /两份报告配置不同：policy/,
  );

  const paired = scoreAuthoredDataset({
    report: judgeReport,
    reportPath: "runs/judge.json",
    extractReport,
    extractReportPath: "runs/extract.json",
    gold,
    listTasks,
    allowCrossVersionExtract: true,
  });
  assert.equal(paired.fixed_extract_cross_version, true);
  assert.equal(paired.cross_version_meta.extract.policy, "2026-11-27c");
  assert.equal(paired.cross_version_meta.judge.policy, "2026-11-29a");
  assert.equal(paired.cross_version_meta.judge.stance_prompt_version, "v25");
  assert.equal(paired.end_to_end.hit, 1);
  assert.match(paired.summary[0], /fixed_extract_cross_version: true/);
});
