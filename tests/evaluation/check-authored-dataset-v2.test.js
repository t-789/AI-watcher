import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERIFY } from "../../src/core/constants.js";
import { cleanQuery } from "../../src/server/search.js";
import { checkAuthoredDatasetV2 } from "../../tools/check-authored-dataset-v2.mjs";
import { bodyUrlSha1, buildLockedInputV2 } from "../../tools/lib/locked-input-v2.mjs";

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
  const snapObj = makeSnapshot("S-LIST0001", "2024 出生人口", cands);
  writeFileSync(join(dir, "snapshots", "S-LIST0001.json"), JSON.stringify(snapObj));
  const goldRow = {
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
  };
  writeJsonl(join(dir, "gold.jsonl"), [goldRow]);
  const lockedStd = buildLockedInputV2({
    caseRow,
    claim: { claim_id: "C1", claim_text: "二零二四年全国出生人口是九百万人", claim_span: [{ line_id: "L02", start: 0, end: 16 }] },
    snapshot: snapObj,
    goldRow,
    contextMode: "standard",
  });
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
    context: lockedStd.context,
    context_source: lockedStd.context_source,
    gold_linked: lockedStd.gold_linked,
    snapshot_id: "S-LIST0001",
    snapshot_hash: lockedStd.ordered_hash,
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
    context: lockedStd.context,
    context_source: lockedStd.context_source,
    gold_linked: lockedStd.gold_linked,
    snapshot_id: "S-LIST0001",
    snapshot_hash: lockedStd.ordered_hash,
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

function setupMinimalV2Fixture(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "aw-v2-gates-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  mkdirSync(join(dir, "bodies"), { recursive: true });
  mkdirSync(join(dir, "labels"), { recursive: true });

  const caseRow = overrides.caseRow ?? {
    case_id: "ABCD2345",
    phase: "main",
    title: "人口统计口径说明",
    description: "",
    segments: [
      { line_id: "L01", t_ms: 1000, text: "先看2024年全国人口数据" },
      { line_id: "L02", t_ms: 2000, text: "这一段先过渡一下" },
      { line_id: "L03", t_ms: 3000, text: "全国出生人口九百万人" },
      { line_id: "L04", t_ms: 4000, text: "这是最新公告" },
    ],
  };
  const cands = overrides.cands ?? [
    { index: 1, url: "https://www.xinhuanet.com/politics/2025-02/28/c_1.htm", title: "新华社", snippet: "2024年全国出生人口954万人。" },
    { index: 2, url: "https://www.thepaper.cn/newsDetail_forward_1", title: "澎湃", snippet: "2024年全国出生人口954万人。" },
  ];
  const snapObj = makeSnapshot("S-GATE0001", "2024 全国出生人口", cands);
  writeFileSync(join(dir, "snapshots", "S-GATE0001.json"), JSON.stringify(snapObj));

  const cand = overrides.cand ?? {
    claim_id: "C1",
    kind: "extract",
    priority: 1,
    quote: "全国出生人口九百万人",
    span: [{ line_id: "L03", start: 0, end: 10 }],
    must_abstain: false,
    expected_truth: false,
    context_mode: "standard",
    body_sufficiency: "snippet_sufficient",
    auto_open_target: false,
    policy_version_checked: VERIFY.sourcePolicyVersion,
  };
  const goldRow = {
    case_id: caseRow.case_id,
    layer: overrides.layer ?? "hard_case",
    family_id: "FAM-TEST-01",
    expected_truth: cand.must_abstain ? null : cand.expected_truth,
    must_abstain: Boolean(cand.must_abstain),
    ...(cand.must_abstain ? { gap: { type: "material_insufficient", decisive_gap: "缺主体", why_not_refutable: "无法确定" } } : {}),
    main_claim_id: "C1",
    candidates: [cand],
  };
  writeJsonl(join(dir, "inputs.jsonl"), [caseRow]);
  writeJsonl(join(dir, "facts.jsonl"), [baseFact({ truth: false })]);
  writeJsonl(join(dir, "gold.jsonl"), [goldRow]);

  const built = buildLockedInputV2({
    caseRow,
    claim: { claim_id: "C1", claim_text: cand.claim_text ?? cand.quote, claim_span: cand.span, resolved_entity: cand.resolved_entity ?? null },
    snapshot: snapObj,
    goldRow,
    contextMode: cand.context_mode ?? "standard",
  });
  writeJsonl(join(dir, "EXTRACTION-LIST.jsonl"), [{
    case_id: caseRow.case_id,
    side: "dev",
    layer: goldRow.layer,
    family_id: "FAM-TEST-01",
    extract: [{ claim_id: "C1", quote: cand.quote, span: cand.span }],
    reject: [],
  }]);
  writeJsonl(join(dir, "VERIFICATION-LIST.jsonl"), [{
    task_id: caseRow.case_id + "/C1/S-GATE0001",
    case_id: caseRow.case_id,
    side: "dev",
    claim_id: "C1",
    claim_text: built.claim_text,
    context: overrides.context ?? built.context,
    context_source: overrides.context_source ?? built.context_source,
    gold_linked: overrides.gold_linked ?? built.gold_linked,
    snapshot_id: "S-GATE0001",
    snapshot_hash: built.ordered_hash,
    context_mode: cand.context_mode ?? "standard",
    body_sufficiency: cand.body_sufficiency ?? "snippet_sufficient",
    auto_open_target: cand.auto_open_target ?? false,
    expected_snippet: "expected_snippet" in overrides ? overrides.expected_snippet : (cand.must_abstain ? "abstain" : String(cand.expected_truth)),
    expected_body: "expected_body" in overrides ? overrides.expected_body : (cand.must_abstain ? "abstain" : String(cand.expected_truth)),
    expected_source: "adjudication",
  }]);
  return dir;
}

test("check-authored-dataset-v2：禁止跨标注员拼接 auto_open_target 独立组", (t) => {
  const dir = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: true,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  // A) 两名标注员对同一条 tier2 候选各自写不同 group 名 → 严禁拼成 2 组
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "g1" },
    { label_id: "L2", annotator: "a2", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "g2" },
  ]);
  let res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, false);
  assert.equal(res.stats.verification.auto_open_target.failed_independence, 1);
  assert.equal(res.stats.verification.auto_open_target.valid_dev, 0);

  // B) 标注员 a1 把两条 tier2 归为同 1 组、a2 拆成 2 组（未裁决分歧）→ 仍须阻断
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "same" },
    { label_id: "L2", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 2, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "same" },
    { label_id: "L3", annotator: "a2", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "xinhua" },
    { label_id: "L4", annotator: "a2", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 2, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "thepaper" },
  ]);
  res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, false);
  assert.equal(res.stats.verification.auto_open_target.failed_independence, 1);
});

test("check-authored-dataset-v2：拦截空上下文、gold_linked=false 与非 abstain 的 truncated 任务", (t) => {
  const dirEmptyCtx = setupMinimalV2Fixture(t, {
    context: { entity: null, trim: "人口统计口径说明", qualifiers: [], neighbours: [], lines: [] },
    context_source: { quote: "全国出生人口九百万人", before: null, after: null, before_lines: [], after_lines: [], lines: [], line_ids: [] },
    gold_linked: false,
  });
  writeJsonl(join(dirEmptyCtx, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "xinhua" },
  ]);
  let res = checkAuthoredDatasetV2(dirEmptyCtx, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("上下文为空")));
  assert.ok(res.errors.some((e) => e.message.includes("gold_linked")));

  const dirTruncTrue = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: true,
      context_mode: "truncated", body_sufficiency: "snippet_sufficient", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
    expected_snippet: "true",
    expected_body: "true",
  });
  res = checkAuthoredDatasetV2(dirTruncTrue, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("context_mode='truncated'")));
  assert.equal(res.stats.verification.dev.truncated, 0);

  // 合法 truncated（abstain + 非空 neighbours，即便 context.lines 为空数组或缺失也应通过）
  const dirTruncOk = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: true, expected_truth: null,
      context_mode: "truncated", body_sufficiency: "not_applicable", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirTruncOk, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.stats.verification.dev.truncated, 1);
});

test("check-authored-dataset-v2：校验 resolved_entity 逐字回指与 defer_ambiguous 互斥", (t) => {
  const dirBadEnt = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false,
      resolution_expectation: "resolve_entity", resolved_entity: "全国出生人口（2024年改写）",
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  let res = checkAuthoredDatasetV2(dirBadEnt, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("resolved_entity 无法在 ±3 行字幕或视频标题中逐字回指")));

  const dirDeferDir = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false,
      resolution_expectation: "defer_ambiguous",
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirDeferDir, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("defer_ambiguous")));

  const dirGoodEnt = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false,
      resolution_expectation: "resolve_entity", resolved_entity: "2024年全国人口数据",
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirGoodEnt, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
});

test("check-authored-dataset-v2：--release 拦截未合拢到根目录的标注与大面积乱码正文", (t) => {
  const dir = setupMinimalV2Fixture(t);
  writeJsonl(join(dir, "labels", "b1-p.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "xinhua" },
  ]);
  const url = "https://www.xinhuanet.com/politics/2025-02/28/c_1.htm";
  const uSha1 = bodyUrlSha1(url);
  const garbled = ["\uFFFD".repeat(25) + "乱码页面"];
  writeFileSync(join(dir, "bodies", uSha1 + ".json"), JSON.stringify({
    url, url_sha1: uSha1, ok: true, reason: null, paragraphs: garbled, sha256: sha256(JSON.stringify(garbled)),
  }));
  writeFileSync(join(dir, "bodies", "index.json"), JSON.stringify([{ url_sha1: uSha1, url, ok: true }]));

  const listRes = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(listRes.ok, true, JSON.stringify(listRes.errors));
  assert.ok(listRes.warnings.some((w) => w.message.includes("U+FFFD")));

  const relRes = checkAuthoredDatasetV2(dir, { release: true });
  assert.equal(relRes.ok, false);
  assert.ok(relRes.errors.some((e) => e.where === "release/evidence-labels"));
  assert.ok(relRes.errors.some((e) => e.message.includes("U+FFFD")));
});

test("check-authored-dataset-v2：拦截无说明的 expected_body=null 与摘要定向却标 not_applicable", (t) => {
  // 1) 无 body_mode_note 且 expected_body=null → 报错
  const dirNullBody = setupMinimalV2Fixture(t, { expected_body: null });
  let res = checkAuthoredDatasetV2(dirNullBody, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("expected_body 不能为空")));

  // 2) 摘要已定向（false/false）却标 body_sufficiency=not_applicable → 报错
  const dirBadSuff = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "not_applicable", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirBadSuff, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("body_sufficiency 必须为 snippet_sufficient")));

  // 3) 显式带 body_mode_note 的正文不可评估特例（模拟 BATCH3CA/C1）→ 通过
  const dirValidNote = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "not_applicable", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  const verPath = join(dirValidNote, "VERIFICATION-LIST.jsonl");
  const verRow = JSON.parse(readFileSync(verPath, "utf8").trim());
  verRow.expected_body = null;
  verRow.body_mode_note = "唯一 tier<=2 候选页面 404，正文模式不评估";
  writeJsonl(verPath, [verRow]);
  res = checkAuthoredDatasetV2(dirValidNote, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
});

test("check-authored-dataset-v2：禁止 body_fills_gap 零对应 stance 标注兜底放行", (t) => {
  const t1Url = "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html";
  const dir = setupMinimalV2Fixture(t, {
    cands: [
      { index: 1, url: t1Url, title: "2024年统计公报", snippet: "国家统计局发布2024年数据。" },
    ],
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: false, expected_truth: false,
      context_mode: "standard", body_sufficiency: "body_fills_gap", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
    expected_snippet: "abstain",
    expected_body: "false",
  });
  const uSha1 = bodyUrlSha1(t1Url);
  const paras = ["2024年全年出生人口954万人。"];
  writeFileSync(join(dir, "bodies", uSha1 + ".json"), JSON.stringify({
    url: t1Url, url_sha1: uSha1, ok: true, reason: null, paragraphs: paras, sha256: sha256(JSON.stringify(paras)),
  }));
  writeFileSync(join(dir, "bodies", "index.json"), JSON.stringify([{ url_sha1: uSha1, url: t1Url, ok: true }]));

  // A) 仅标 unverifiable，无任何 contradict 标注 → 必须阻断
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "unverifiable", evidence: "web_body", source_role: "primary" },
  ]);
  let res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("缺少任何 contradict 立场标注")));

  // B) 补上指向 ok=true 且 tier<=2 正文的 web_body contradict 标注 → 通过
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "L1-body", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", evidence: "web_body", source_role: "primary", quote: "2024年全年出生人口954万人", independent_group: "国家统计局" },
  ]);
  res = checkAuthoredDatasetV2(dir, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
});

test("check-authored-dataset-v2：--release 拦截跨组快照 tier<=2 候选 URL 泄漏与 label_id 撞车", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-v2-cross-url-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  mkdirSync(join(dir, "bodies"), { recursive: true });

  const caseDev = {
    case_id: "ABCD2345", phase: "main", title: "2024年出生人口数据", description: "",
    segments: [
      { line_id: "L01", t_ms: 1000, text: "先看2024年全国数据" },
      { line_id: "L02", t_ms: 2000, text: "全国出生人口九百万人" },
      { line_id: "L03", t_ms: 3000, text: "这是统计局发布的" },
    ],
  };
  const caseHold = {
    case_id: "EFGH6789", phase: "main", title: "2023年教育经费公告", description: "",
    segments: [
      { line_id: "L01", t_ms: 1000, text: "先看2023年教育经费" },
      { line_id: "L02", t_ms: 2000, text: "全国教育经费五万亿元" },
      { line_id: "L03", t_ms: 3000, text: "这是教育部公告" },
    ],
  };
  const sharedDevUrl = "http://www.moe.gov.cn/srcsite/A05/s3040/202412/t20241219_1167656.html";
  const sharedHoldUrl = "https://moe.gov.cn/srcsite/A05/s3040/202412/t20241219_1167656.html";
  const snapDev = makeSnapshot("S-DEV00001", "出生人口", [
    { index: 1, url: sharedDevUrl, title: "教育部公告", snippet: "2024年全国出生人口954万人。" },
  ]);
  const snapHold = makeSnapshot("S-HLD00001", "教育经费", [
    { index: 1, url: sharedHoldUrl, title: "教育部公告", snippet: "2023年全国教育经费50439亿元。" },
  ]);
  writeFileSync(join(dir, "snapshots", "S-DEV00001.json"), JSON.stringify(snapDev));
  writeFileSync(join(dir, "snapshots", "S-HLD00001.json"), JSON.stringify(snapHold));

  writeJsonl(join(dir, "inputs.jsonl"), [caseDev, caseHold]);
  writeJsonl(join(dir, "facts.jsonl"), [
    baseFact({ family_id: "FAM-DEV-01", truth: false }),
    baseFact({
      family_id: "FAM-HLD-01",
      domain: "public_system",
      statement: "2023年全国教育经费50439亿元",
      truth: false,
      source: {
        role: "primary", publisher: "教育部", title: "教育经费公告",
        url: sharedHoldUrl, published_at: "2024-12-19", quote: "2023年全国教育经费50439亿元", locator: "全文",
      },
      acceptable_equivalents: ["50439亿元"],
    }),
  ]);

  const goldDev = {
    case_id: "ABCD2345", layer: "natural", family_id: "FAM-DEV-01", expected_truth: false, must_abstain: false, main_claim_id: "C1",
    candidates: [{ claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人", span: [{ line_id: "L02", start: 0, end: 10 }], must_abstain: false, expected_truth: false, context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false, policy_version_checked: VERIFY.sourcePolicyVersion }],
  };
  const goldHold = {
    case_id: "EFGH6789", layer: "natural", family_id: "FAM-HLD-01", expected_truth: false, must_abstain: false, main_claim_id: "C1",
    candidates: [{ claim_id: "C1", kind: "extract", priority: 1, quote: "全国教育经费五万亿元", span: [{ line_id: "L02", start: 0, end: 10 }], must_abstain: false, expected_truth: false, context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false, policy_version_checked: VERIFY.sourcePolicyVersion }],
  };
  writeJsonl(join(dir, "gold.jsonl"), [goldDev, goldHold]);
  writeFileSync(join(dir, "FAMILY-SPLIT.json"), JSON.stringify({
    families: [
      { family_id: "FAM-DEV-01", side: "dev", cases: ["ABCD2345"] },
      { family_id: "FAM-HLD-01", side: "holdout", cases: ["EFGH6789"] },
    ],
  }));

  const builtDev = buildLockedInputV2({ caseRow: caseDev, claim: { claim_id: "C1", claim_text: "全国出生人口九百万人", claim_span: goldDev.candidates[0].span }, snapshot: snapDev, goldRow: goldDev, contextMode: "standard" });
  const builtHold = buildLockedInputV2({ caseRow: caseHold, claim: { claim_id: "C1", claim_text: "全国教育经费五万亿元", claim_span: goldHold.candidates[0].span }, snapshot: snapHold, goldRow: goldHold, contextMode: "standard" });
  writeJsonl(join(dir, "EXTRACTION-LIST.jsonl"), [
    { case_id: "ABCD2345", side: "dev", layer: "natural", family_id: "FAM-DEV-01", extract: [{ claim_id: "C1", quote: "全国出生人口九百万人", span: goldDev.candidates[0].span }], reject: [] },
    { case_id: "EFGH6789", side: "holdout", layer: "natural", family_id: "FAM-HLD-01", extract: [{ claim_id: "C1", quote: "全国教育经费五万亿元", span: goldHold.candidates[0].span }], reject: [] },
  ]);
  writeJsonl(join(dir, "VERIFICATION-LIST.jsonl"), [
    { task_id: "ABCD2345/C1/S-DEV00001", case_id: "ABCD2345", side: "dev", claim_id: "C1", claim_text: builtDev.claim_text, context: builtDev.context, context_source: builtDev.context_source, gold_linked: builtDev.gold_linked, snapshot_id: "S-DEV00001", snapshot_hash: builtDev.ordered_hash, context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false, expected_snippet: "false", expected_body: "false", expected_source: "adjudication" },
    { task_id: "EFGH6789/C1/S-HLD00001", case_id: "EFGH6789", side: "holdout", claim_id: "C1", claim_text: builtHold.claim_text, context: builtHold.context, context_source: builtHold.context_source, gold_linked: builtHold.gold_linked, snapshot_id: "S-HLD00001", snapshot_hash: builtHold.ordered_hash, context_mode: "standard", body_sufficiency: "snippet_sufficient", auto_open_target: false, expected_snippet: "false", expected_body: "false", expected_source: "adjudication" },
  ]);
  // 同时测试同一 label_id 跨阶段撞车（search_snippet + web_body 共用同一 label_id）
  writeJsonl(join(dir, "evidence-labels.jsonl"), [
    { label_id: "DUP-ID-1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-DEV00001", entry_index: 1, stance: "unverifiable", evidence: "search_snippet", source_role: "primary" },
    { label_id: "DUP-ID-1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人", snapshot_id: "S-DEV00001", entry_index: 1, stance: "contradict", evidence: "web_body", source_role: "primary", quote: "2024年全国出生人口954万人" },
    { label_id: "HLD-1", annotator: "a1", case_id: "EFGH6789", claim_id: "C1", claim_text: "全国教育经费五万亿元", snapshot_id: "S-HLD00001", entry_index: 1, stance: "contradict", evidence: "search_snippet", source_role: "primary", quote: "2023年全国教育经费50439亿元" },
  ]);

  const relRes = checkAuthoredDatasetV2(dir, { release: true });
  assert.equal(relRes.ok, false);
  assert.ok(relRes.errors.some((e) => e.where === "split/snapshot_url" && e.message.includes("moe.gov.cn/srcsite/A05/s3040/202412/t20241219_1167656.html")));
  assert.ok(relRes.errors.some((e) => e.where === "evidence-labels" && e.message.includes("label_id 撞车")));
  assert.ok(relRes.errors.some((e) => e.where === "labels/label_id" && e.message.includes("不同 evidence 阶段间撞车")));
});

test("check-authored-dataset-v2：拦截空快照/仅三档标 insufficient_even_with_body 与无留痕 abstain 覆写", (t) => {
  // 1) 空快照标 insufficient_even_with_body → 报错
  const dirEmptySnap = setupMinimalV2Fixture(t, {
    cands: [],
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: true, expected_truth: null,
      context_mode: "standard", body_sufficiency: "insufficient_even_with_body", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  let res = checkAuthoredDatasetV2(dirEmptySnap, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("tier <= 2 候选")));

  // 2) 仅三档候选标 insufficient_even_with_body → 报错
  const dirOnlyT3 = setupMinimalV2Fixture(t, {
    cands: [
      { index: 1, url: "https://www.zhihu.com/question/1", title: "知乎问答", snippet: "大家讨论出生人口。" },
    ],
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: true, expected_truth: null,
      context_mode: "standard", body_sufficiency: "insufficient_even_with_body", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirOnlyT3, { lists: true });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.message.includes("tier <= 2 候选")));

  // 3) 含 tier <= 2 候选且无定向标注的 insufficient_even_with_body → 通过
  const dirValidInsuff = setupMinimalV2Fixture(t, {
    cand: {
      claim_id: "C1", kind: "extract", priority: 1, quote: "全国出生人口九百万人",
      span: [{ line_id: "L03", start: 0, end: 10 }], must_abstain: true, expected_truth: null,
      context_mode: "standard", body_sufficiency: "insufficient_even_with_body", auto_open_target: false,
      policy_version_checked: VERIFY.sourcePolicyVersion,
    },
  });
  res = checkAuthoredDatasetV2(dirValidInsuff, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));

  // 4) 非截断 abstain/abstain 存在一致 tier<=2 contradict 标注且无 runs/review.jsonl → lists 给 warn，release 给 error
  writeJsonl(join(dirValidInsuff, "evidence-labels.jsonl"), [
    {
      label_id: "L1", annotator: "a1", case_id: "ABCD2345", claim_id: "C1", claim_text: "全国出生人口九百万人",
      snapshot_id: "S-GATE0001", entry_index: 1, stance: "contradict", evidence: "search_snippet",
      source_role: "report", quote: "2024年全国出生人口954万人", independent_group: "新华社",
    },
  ]);
  res = checkAuthoredDatasetV2(dirValidInsuff, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.ok(res.warnings.some((w) => w.message.includes("runs/review.jsonl")));

  let relRes = checkAuthoredDatasetV2(dirValidInsuff, { release: true });
  assert.equal(relRes.ok, false);
  assert.ok(relRes.errors.some((e) => e.message.includes("runs/review.jsonl")));

  // 5) 补入 runs/review.jsonl 覆写裁决留痕后 → lists 0 warning，release 不再报该错误
  mkdirSync(join(dirValidInsuff, "runs"), { recursive: true });
  writeJsonl(join(dirValidInsuff, "runs", "review.jsonl"), [
    {
      case_id: "ABCD2345", claim_id: "C1", snapshot_id: "S-GATE0001",
      adjudicator: "adj-1", decision: "snippet=abstain;body=abstain", note: "材料口径不一致，人工裁定保留 abstain",
    },
  ]);
  res = checkAuthoredDatasetV2(dirValidInsuff, { lists: true });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.warnings.some((w) => w.message.includes("runs/review.jsonl")), false);

  relRes = checkAuthoredDatasetV2(dirValidInsuff, { release: true });
  assert.equal(relRes.errors.some((e) => e.message.includes("runs/review.jsonl")), false);
});
