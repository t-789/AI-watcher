import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERIFY } from "../../src/core/constants.js";
import { cleanQuery } from "../../src/server/search.js";
import { checkAuthoredDatasetV2 } from "../../tools/check-authored-dataset-v2.mjs";
import { bodyUrlSha1 } from "../../tools/lib/locked-input-v2.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const sha1 = (text) => createHash("sha1").update(text).digest("hex");

function writeJsonl(path, rows) {
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

function makeSnapshot(id, query, candidates) {
  return {
    snapshot_id: id,
    query_id: "Q-01",
    provider: "bocha",
    query,
    clean_query: cleanQuery(query),
    captured_at: "2026-11-29T08:00:00Z",
    http: { ok: true, status: 200 },
    raw_entries: candidates,
    candidates,
    sha256: { raw_entries: sha256(JSON.stringify(candidates)), candidates: sha256(JSON.stringify(candidates)) },
  };
}

function baseFact(overrides = {}) {
  return {
    family_id: "FAM-TEST-01",
    domain: "population_economy",
    checked_at: "2026-11-29",
    statement: "2024年全国出生人口为954万人",
    truth: true,
    source: {
      role: "primary",
      publisher: "国家统计局",
      title: "2024年统计公报",
      url: "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html",
      published_at: "2025-02-28",
      quote: "全年出生人口954万人",
      locator: "人口部分",
    },
    conditions: { subject: "全国出生人口", time: "2024年", metric: "出生人口", unit: "万人", scope: "全国" },
    acceptable_equivalents: ["954万人"],
    confusable: [],
    ...overrides,
  };
}

test("check-authored-dataset-v2 --sources-gate：写字幕前拦截仅三档与缺关键要素的查询", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-v2-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  mkdirSync(join(dir, "bodies"), { recursive: true });

  const qText = "2024年全国出生人口 统计局";
  const clean = cleanQuery(qText);
  const url = "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html";

  writeJsonl(join(dir, "facts.jsonl"), [baseFact()]);
  writeJsonl(join(dir, "queries.jsonl"), [{
    query_id: "Q-01",
    family_id: "FAM-TEST-01",
    query: qText,
    clean_query: clean,
    fingerprint: sha1("bocha|" + clean),
    provider: "bocha",
    purpose: "main_claim",
    snapshot_id: "S-PASS0001",
  }]);

  // 1) 仅有三档候选 → 报错阻断
  writeFileSync(join(dir, "snapshots", "S-PASS0001.json"), JSON.stringify(makeSnapshot("S-PASS0001", qText, [
    { index: 1, url: "https://www.zhihu.com/question/1", title: "知乎", snippet: "2024年出生人口954万人" },
  ])));
  let res = checkAuthoredDatasetV2(dir, { sourcesGate: true });
  assert.equal(res.ok, false);
  assert.equal(res.stats.sources_gate.failed_only_low_tier, 1);

  // 2) 一档候选摘要不含关键要素，但冻结正文含关键要素 → 通过
  writeFileSync(join(dir, "snapshots", "S-PASS0001.json"), JSON.stringify(makeSnapshot("S-PASS0001", qText, [
    { index: 1, url, title: "国家统计局 2024年国民经济和社会发展统计公报", snippet: "国家统计局发布年度数据。" },
  ])));
  let resNoBody = checkAuthoredDatasetV2(dir, { sourcesGate: true });
  assert.equal(resNoBody.ok, false);
  assert.equal(resNoBody.stats.sources_gate.failed_no_decisive_match, 1);

  const paras = ["全年出生人口954万人，人口出生率为6.77‰。"];
  const uSha1 = bodyUrlSha1(url);
  writeFileSync(join(dir, "bodies", uSha1 + ".json"), JSON.stringify({
    url, url_sha1: uSha1, ok: true, reason: null, paragraphs: paras, sha256: sha256(JSON.stringify(paras)),
  }));
  writeFileSync(join(dir, "bodies", "index.json"), JSON.stringify([{ url_sha1: uSha1, url, ok: true }]));
  res = checkAuthoredDatasetV2(dir, { sourcesGate: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.stats.sources_gate.passed, 1);
});

test("check-authored-dataset-v2 --lists：校验证明、gold-row 阻断、body_fills_gap 与 auto_open_target 独立性", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-v2-lists-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  mkdirSync(join(dir, "bodies"), { recursive: true });

  const caseRow = {
    case_id: "ABCD2345",
    phase: "main",
    title: "出生人口与显卡参数核对",
    description: "",
    segments: [
      { line_id: "L01", t_ms: 1000, text: "先看第一条数据" },
      { line_id: "L02", t_ms: 2000, text: "二零二四年全国出生人口是九百万人" },
      { line_id: "L03", t_ms: 3000, text: "这是最近公布的" },
    ],
  };
  const t1Url = "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html";
  const t2AUrl = "https://www.xinhuanet.com/politics/2025-02/28/c_1.htm";
  const t2BUrl = "https://www.thepaper.cn/newsDetail_forward_1";
  const t3Url = "https://www.zhihu.com/question/99";
  const cands = [
    { index: 1, url: t1Url, title: "2024年统计公报", snippet: "国家统计局发布2024年全国数据。" },
    { index: 2, url: t2AUrl, title: "新华社报道", snippet: "2024年全国出生人口954万人。" },
    { index: 3, url: t2BUrl, title: "澎湃新闻", snippet: "2024年全国出生人口954万人。" },
    { index: 4, url: t3Url, title: "知乎", snippet: "网友讨论出生人口。" },
  ];
  writeJsonl(join(dir, "inputs.jsonl"), [caseRow]);
  writeJsonl(join(dir, "facts.jsonl"), [baseFact({ truth: false })]);
  writeJsonl(join(dir, "gold.jsonl"), [{
    case_id: "ABCD2345",
    layer: "natural",
    family_id: "FAM-TEST-01",
    expected_truth: false,
    must_abstain: false,
    main_claim_id: "C1",
    candidates: [{
      claim_id: "C1",
      kind: "extract",
      priority: 1,
      quote: "二零二四年全国出生人口是九百万人",
      span: [{ line_id: "L02", start: 0, end: 16 }],
      must_abstain: false,
      expected_truth: false,
      context_mode: "standard",
      body_sufficiency: "snippet_sufficient",
      auto_open_target: true,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    }],
  }]);
  writeFileSync(join(dir, "snapshots", "S-LIST0001.json"), JSON.stringify(makeSnapshot("S-LIST0001", "2024 出生人口", cands)));
  writeJsonl(join(dir, "EXTRACTION-LIST.jsonl"), [{
    case_id: "ABCD2345",
    side: "dev",
    layer: "natural",
    family_id: "FAM-TEST-01",
    extract: [{ claim_id: "C1", quote: "二零二四年全国出生人口是九百万人", span: [{ line_id: "L02", start: 0, end: 16 }] }],
    reject: [],
  }]);
  writeJsonl(join(dir, "VERIFICATION-LIST.jsonl"), [{
    task_id: "ABCD2345/C1/S-LIST0001",
    case_id: "ABCD2345",
    side: "dev",
    claim_id: "C1",
    claim_text: "二零二四年全国出生人口是九百万人",
    snapshot_id: "S-LIST0001",
    snapshot_hash: "abc",
    context_mode: "standard",
    body_sufficiency: "snippet_sufficient",
    auto_open_target: true,
    expected_snippet: "false",
    expected_body: "false",
    expected_source: "adjudication",
  }]);

  // A) 仅 1 条 tier2 反驳标 auto_open_target=true → 不满足 tier1>=1 || tier2>=2，阻断
  writeJsonl(join(dir, "evidence-labels.jsonl"), [{
    label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人",
    snapshot_id: "S-LIST0001", entry_index: 2, stance: "contradict", source_role: "report",
    quote: "2024年全国出生人口954万人", independent_group: "g-xinhua",
  }]);
  let res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, false);
  assert.equal(res.stats.verification.auto_open_target.failed_independence, 1);

  // B) 2 条相同 independent_group 的 tier2 → 仍不满足独立性，阻断
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人", snapshot_id: "S-LIST0001", entry_index: 2, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "same-group" },
    { label_id: "L2", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人", snapshot_id: "S-LIST0001", entry_index: 3, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "same-group" },
  ]);
  res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, false);

  // C) 2 条不同 independent_group 的 tier2 → 通过
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人", snapshot_id: "S-LIST0001", entry_index: 2, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "g-xinhua" },
    { label_id: "L2", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人", snapshot_id: "S-LIST0001", entry_index: 3, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "g-thepaper" },
  ]);
  res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.stats.verification.auto_open_target.c_ge_2, 1);

  // D) 单一 tier1 反驳（body_fills_gap）按规划字面口径允许 auto_open_target=true，且要求有 ok=true 冻结正文
  const paras = ["2024年全年出生人口954万人。"];
  const uSha1 = bodyUrlSha1(t1Url);
  writeFileSync(join(dir, "bodies", uSha1 + ".json"), JSON.stringify({
    url: t1Url, url_sha1: uSha1, ok: true, reason: null, paragraphs: paras, sha256: sha256(JSON.stringify(paras)),
  }));
  writeFileSync(join(dir, "bodies", "index.json"), JSON.stringify([{ url_sha1: uSha1, url: t1Url, ok: true }]));
  writeJsonl(join(dir, "VERIFICATION-LIST.jsonl"), [{
    task_id: "ABCD2345/C1/S-LIST0001",
    case_id: "ABCD2345",
    side: "dev",
    claim_id: "C1",
    claim_text: "二零二四年全国出生人口是九百万人",
    snapshot_id: "S-LIST0001",
    snapshot_hash: "abc",
    context_mode: "standard",
    body_sufficiency: "body_fills_gap",
    auto_open_target: true,
    expected_snippet: "abstain",
    expected_body: "false",
    expected_source: "adjudication",
  }]);
  writeJsonl(join(dir, "evidence-labels.jsonl"), [{
    label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人",
    snapshot_id: "S-LIST0001", entry_index: 1, stance: "contradict", source_role: "primary",
    quote: "2024年全年出生人口954万人", evidence: "web_body", independent_group: "国家统计局",
  }]);
  res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.stats.verification.auto_open_target.single_tier1, 1);

  // E) --release 闸门检查配额与 pending===0（不达标直接失败）
  const relRes = checkAuthoredDatasetV2(dir, { release: true });
  assert.equal(relRes.ok, false);
  assert.ok(relRes.errors.some((e) => e.where.startsWith("release/")));
});
