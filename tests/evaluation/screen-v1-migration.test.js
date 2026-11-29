import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { screenV1Migration } from "../../tools/screen-v1-migration.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const writeJsonl = (path, rows) => writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

function snap(id, candidates) {
  return {
    snapshot_id: id,
    provider: "bocha",
    query: "q",
    clean_query: "q",
    captured_at: "2026-11-25T00:00:00Z",
    http: { ok: true, status: 200 },
    raw_entries: candidates,
    candidates,
    sha256: { raw_entries: sha256(JSON.stringify(candidates)), candidates: sha256(JSON.stringify(candidates)) },
  };
}

test("screenV1Migration：只读精准区分 migrate_direct、migrate_partial、drop_or_redo 与 abstain_control", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-screen-v1-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });

  writeJsonl(join(dir, "inputs.jsonl"), [
    { case_id: "CASEDIR1", phase: "main", title: "直迁", description: "", segments: [{ line_id: "L01", t_ms: 1, text: "a" }, { line_id: "L02", t_ms: 2, text: "b" }, { line_id: "L03", t_ms: 3, text: "c" }] },
    { case_id: "CASEPRT1", phase: "main", title: "部分", description: "", segments: [{ line_id: "L01", t_ms: 1, text: "a" }, { line_id: "L02", t_ms: 2, text: "b" }, { line_id: "L03", t_ms: 3, text: "c" }] },
    { case_id: "CASEDRP1", phase: "main", title: "三档", description: "", segments: [{ line_id: "L01", t_ms: 1, text: "a" }, { line_id: "L02", t_ms: 2, text: "b" }, { line_id: "L03", t_ms: 3, text: "c" }] },
    { case_id: "CASEABS1", phase: "main", title: "拒抽", description: "", segments: [{ line_id: "L01", t_ms: 1, text: "a" }, { line_id: "L02", t_ms: 2, text: "b" }, { line_id: "L03", t_ms: 3, text: "c" }] },
  ]);
  writeJsonl(join(dir, "facts.jsonl"), [
    { family_id: "FAM-DIRECT", domain: "population_economy", statement: "s1" },
    { family_id: "FAM-PARTIAL", domain: "tech_product", statement: "s2" },
    { family_id: "FAM-DROP", domain: "software_version", statement: "s3" },
  ]);
  writeJsonl(join(dir, "gold.jsonl"), [
    { case_id: "CASEDIR1", layer: "natural", family_id: "FAM-DIRECT", candidates: [] },
    { case_id: "CASEPRT1", layer: "hard_case", family_id: "FAM-PARTIAL", candidates: [] },
    { case_id: "CASEDRP1", layer: "natural", family_id: "FAM-DROP", candidates: [] },
    { case_id: "CASEABS1", layer: "abstain_control", family_id: null, candidates: [{ kind: "reject", quote: "q" }] },
  ]);
  writeJsonl(join(dir, "EXTRACTION-LIST.jsonl"), [
    { case_id: "CASEDIR1", side: "holdout" },
    { case_id: "CASEPRT1", side: "dev" },
    { case_id: "CASEDRP1", side: "dev" },
    { case_id: "CASEABS1", side: "dev" },
  ]);
  writeJsonl(join(dir, "VERIFICATION-LIST.jsonl"), [
    { task_id: "CASEDIR1/C1/S-DIR", case_id: "CASEDIR1", side: "holdout", claim_id: "C1", claim_text: "2024年出生人口954万人", snapshot_id: "S-DIR", expected: "false", expected_source: "adjudication" },
    { task_id: "CASEPRT1/C1/S-PRT", case_id: "CASEPRT1", side: "dev", claim_id: "C1", claim_text: "Apple M4", snapshot_id: "S-PRT", expected: "true", expected_source: "adjudication" },
    { task_id: "CASEPRT1/C2/S-PRT", case_id: "CASEPRT1", side: "dev", claim_id: "C2", claim_text: "补充断言", snapshot_id: "S-PRT", expected: "pending", expected_source: "no-decision" },
    { task_id: "CASEDRP1/C1/S-DRP", case_id: "CASEDRP1", side: "dev", claim_id: "C1", claim_text: "某版本号", snapshot_id: "S-DRP", expected: "true", expected_source: "adjudication" },
  ]);
  writeFileSync(join(dir, "snapshots", "S-DIR.json"), JSON.stringify(snap("S-DIR", [
    { index: 1, url: "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1.html", title: "统计公报", snippet: "954万" },
  ])));
  writeFileSync(join(dir, "snapshots", "S-PRT.json"), JSON.stringify(snap("S-PRT", [
    { index: 1, url: "https://www.apple.com/newsroom/2024/05/apple-introduces-m4-chip/", title: "Apple M4", snippet: "28 billion" },
  ])));
  writeFileSync(join(dir, "snapshots", "S-DRP.json"), JSON.stringify(snap("S-DRP", [
    { index: 1, url: "https://www.zhihu.com/question/1", title: "知乎", snippet: "v1.0" },
  ])));
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { case_id: "CASEDIR1", claim_id: "C1", snapshot_id: "S-DIR", entry_index: 1, stance: "contradict", independent_group: "国家统计局" },
    { case_id: "CASEPRT1", claim_id: "C1", snapshot_id: "S-PRT", entry_index: 1, stance: "support", independent_group: "Apple" },
    { case_id: "CASEDRP1", claim_id: "C1", snapshot_id: "S-DRP", entry_index: 1, stance: "support", independent_group: "知乎" },
  ]);

  const filesBefore = readdirSync(dir).sort();
  const report = screenV1Migration(dir);
  const filesAfter = readdirSync(dir).sort();

  assert.deepEqual(filesAfter, filesBefore, "screenV1Migration 必须严格只读");
  assert.deepEqual(report.migrate_direct.map((f) => f.family_id), ["FAM-DIRECT"]);
  assert.equal(report.migrate_direct[0].ready_auto_open_v2, 1);
  assert.deepEqual(report.migrate_partial.map((f) => f.family_id), ["FAM-PARTIAL"]);
  assert.deepEqual(report.migrate_partial[0].block_reasons, ["pending"]);
  assert.deepEqual(report.drop_or_redo.map((f) => f.family_id), ["FAM-DROP"]);
  assert.equal(report.totals.abstain_control_cases, 1);
  assert.equal(report.totals.body_urls_to_freeze, 2);
  assert.equal(report.quota_gaps.direct.holdout.verification.false.have, 1);
  assert.equal(report.quota_gaps.direct.holdout.verification.false.gap, 19);
});
