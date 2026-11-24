// 导出两份清单：
//  - 抽取清单：一个视频一行（全部应抽事实 + 应拒句 + 跨度 + 限定 + 优先级）。
//  - 核验清单：一条「锁定断言 × 快照」一行，**预期按 case+claim+snapshot 逐条读取**；
//    成功请求后正式候选为 0 的快照一律记待补证；没有裁决的组合记 pending（待审），不猜。
// 用法：node tools/export-lists.mjs [--dir <数据集目录>]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { buildLockedInput, normaliseSpace } from "./lib/locked-input.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const read = (p) => existsSync(join(DIR, p)) ? readFileSync(join(DIR, p), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const inputs = read("inputs.jsonl");
const gold = read("gold.jsonl");
const facts = read("facts.jsonl");
const index = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
const runsDir = join(DIR, "runs");
const adjudication = existsSync(runsDir)
  ? readdirSync(runsDir).filter((n) => /-claim-adjudication\.json$/.test(n)).sort()
      .flatMap((n) => JSON.parse(readFileSync(join(runsDir, n), "utf8")).rows ?? [])
  : [];
const rulings = existsSync(join(runsDir, "adjudicator-rulings.json")) ? JSON.parse(readFileSync(join(runsDir, "adjudicator-rulings.json"), "utf8")) : {};
const lockedBatches = existsSync(join(DIR))
  ? readdirSync(join(DIR)).filter((n) => /^claims-locked-.+\.json$/.test(n)).sort()
  : [];
const locked = lockedBatches.flatMap((n) => JSON.parse(readFileSync(join(DIR, n), "utf8")).cases ?? []);
const snapshotOf = (id) => existsSync(join(DIR, "snapshots", id + ".json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8")) : null;
const inputOf = (caseId) => inputs.find((i) => i.case_id === caseId) ?? null;
const orderedHash = (candidates) => createHash("sha256").update(JSON.stringify((candidates ?? []).map((c) => [c.index, c.url, c.title, c.snippet]))).digest("hex").slice(0, 16);
const fam = existsSync(join(DIR, "FAMILY-SPLIT.json")) ? JSON.parse(readFileSync(join(DIR, "FAMILY-SPLIT.json"), "utf8")) : null;
const sideOf = (caseId) => {
  const groups = [...(fam?.pilot?.families ?? []), ...Object.values(fam?.batches ?? {}).flatMap((b) => b.families ?? [])];
  const hit = groups.find((f) => (f.cases ?? []).includes(caseId));
  return hit ? hit.side : "dev";
};

// ---- 裁决表：key = case/claim/snapshot（发布任务 ID 含 snapshot_id，裁决也必须按同一三元组关联）----
const lockedSnapshot = new Map();
for (const one of locked) for (const claim of one.claims ?? []) if (claim.snapshot_id) lockedSnapshot.set(one.case_id + "/" + claim.claim_id, claim.snapshot_id);
// 早期 b1 批没有锁定清单：把历史裁决显式绑定到该段主断言的主查快照上（而不是泛化到所有 arm）
for (const row of gold) {
  const key = row.case_id + "/" + row.main_claim_id;
  if (lockedSnapshot.has(key)) continue;
  const arm = index.find((item) => (item.case_ids ?? []).includes(row.case_id) && (item.claim_ids ?? []).includes(row.main_claim_id) && (item.purpose ?? "main_claim") === "main_claim");
  if (arm) lockedSnapshot.set(key, arm.snapshot_id);
}
const decisions = new Map();
const gaps = new Map(); // case/claim -> {decisive_gap, why_not_refutable}（裁决里两位标注者给出的缺口说明）
for (const row of adjudication) {
  const snap = lockedSnapshot.get(row.case_id + "/" + row.claim_id);
  if (snap && ["true", "false", "abstain"].includes(row.verdict)) {
    decisions.set(row.case_id + "/" + row.claim_id + "/" + snap, { verdict: row.verdict, source: "adjudication" });
  }
  if (row.gap_a || row.gap_b) gaps.set(row.case_id + "/" + row.claim_id, { decisive_gap: row.gap_a ?? row.gap_b, why_not_refutable: "两位标注者均判定现有材料既不能支持也不能反驳" });
}
for (const row of gold) {
  if (row.gap) gaps.set(row.case_id + "/" + row.main_claim_id, { decisive_gap: row.gap.decisive_gap, why_not_refutable: row.gap.why_not_refutable });
}
for (const [key, rule] of Object.entries(rulings)) {
  const snap = lockedSnapshot.get(key);
  if (snap && ["true", "false", "abstain"].includes(rule.verdict)) decisions.set(key + "/" + snap, { verdict: rule.verdict, source: "adjudicator-ruling" });
}
// 历史金标只对它自己被锁定的那份快照生效；补查快照没有独立裁决就进 pending
for (const row of gold) {
  const key = row.case_id + "/" + row.main_claim_id;
  const snap = lockedSnapshot.get(key);
  if (!snap) continue;
  if (!decisions.has(key + "/" + snap)) {
    decisions.set(key + "/" + snap, { verdict: row.must_abstain === true ? "abstain" : row.expected_truth === true ? "true" : row.expected_truth === false ? "false" : "pending", source: "gold-row" });
  }
}

// ---- 抽取清单（一个视频一行） ----
const extraction = [];
for (const row of gold) {
  const input = inputs.find((i) => i.case_id === row.case_id);
  if (!input) continue;
  const extract = (row.candidates ?? []).filter((c) => c.kind === "extract").sort((a, b) => a.priority - b.priority)
    .map((c) => ({ claim_id: c.claim_id, priority: c.priority, quote: c.quote, span: c.span, context: c.context,
      conditions: c.conditions, value: c.value, acceptable_splits: (c.acceptable_splits ?? []).length, is_main: c.claim_id === row.main_claim_id }));
  const reject = (row.candidates ?? []).filter((c) => c.kind === "reject").map((c) => ({ quote: c.quote, span: c.span, reason: c.reject_reason }));
  extraction.push({ case_id: row.case_id, side: sideOf(row.case_id), layer: row.layer, family_id: row.family_id ?? null,
    title: input.title, segments: input.segments.length, phase: input.phase,
    extract_count: extract.length, reject_count: reject.length, extract, reject });
}

// ---- 核验清单（锁定断言 × 快照，逐条读裁决） ----
// 未被锁定清单覆盖的片段（早期 b1 批）用金标主断言补成任务，保证清单覆盖全部有裁决的题
const lockedCases = new Set(locked.map((one) => one.case_id));
const supplement = gold
  .filter((row) => row.layer !== "abstain_control" && !lockedCases.has(row.case_id))
  .map((row) => {
    const main = (row.candidates ?? []).find((c) => c.claim_id === row.main_claim_id);
    return main ? { case_id: row.case_id, title: null, claims: [{ claim_id: main.claim_id, origin: "gold_main", claim_text: main.claim_text || main.quote, claim_span: main.span, snapshot_id: null }] } : null;
  })
  .filter(Boolean);
const allCases = [...locked, ...supplement];

const verification = [];
const pendingRows = [];
for (const one of allCases) {
  const goldRow = gold.find((g) => g.case_id === one.case_id);
  for (const claim of one.claims) {
    const key = one.case_id + "/" + claim.claim_id;
    // arm = 索引命中 ∪ 锁定绑定，按完整任务 ID 去重；锁定的那份快照即使索引没登记也要发布
    const fromIndex = index.filter((item) => (item.case_ids ?? []).includes(one.case_id) && (item.claim_ids ?? []).includes(claim.claim_id))
      .map((item) => ({ snapshot_id: item.snapshot_id, purpose: item.purpose ?? "main_claim", clean_query: item.clean_query ?? null }));
    const arms = [...fromIndex];
    if (claim.snapshot_id && !arms.some((a) => a.snapshot_id === claim.snapshot_id)) {
      arms.push({ snapshot_id: claim.snapshot_id, purpose: "locked", clean_query: null });
    }
    const excluded = [];
    if (!arms.length) excluded.push({ case_id: one.case_id, claim_id: claim.claim_id, reason: "锁定组合没有可用快照" });
    if (!arms.length) {
      pendingRows.push({ case_id: one.case_id, claim_id: claim.claim_id, reason: "没有绑定快照" });
      continue;
    }
    for (const arm of arms) {
      const snap = snapshotOf(arm.snapshot_id);
      const candidates = snap?.candidates ?? [];
      const raw = (snap?.raw_entries ?? []).length;
      // 该 arm 的裁决必须按同一三元组查找；找不到就进 pending，绝不把别的快照的答案搬过来
      const decision = decisions.get(key + "/" + arm.snapshot_id) ?? null;
      // 断言、必要上下文（取自锁定跨度）、限定与有序候选全部由共享构造器产出
      const built = buildLockedInput({ caseRow: inputOf(one.case_id), claim, snapshot: snap, goldRow });
      let expected; let expectedSource; let gap = null;
      if (snap && candidates.length === 0) {
        expected = "abstain"; expectedSource = "snapshot-empty";
        gap = { type: "zero_candidates", kind: raw > 0 ? "filtered_to_zero" : "raw_zero", raw, candidates: 0 };
      } else if (decision) {
        expected = decision.verdict; expectedSource = decision.source;
        if (expected === "abstain") {
          const g = gaps.get(key);
          gap = { type: g ? "material_insufficient" : "material_insufficient",
            decisive_gap: g?.decisive_gap ?? "现有材料未覆盖断言所指的对象、口径或时点",
            why_not_refutable: g?.why_not_refutable ?? "材料与断言不在同一口径，既不能支持也不能反驳" };
        }
      } else {
        expected = "pending"; expectedSource = "no-decision";
      }
      const row = { task_id: one.case_id + "/" + claim.claim_id + "/" + arm.snapshot_id,
        case_id: one.case_id, side: sideOf(one.case_id), claim_id: claim.claim_id, is_main: claim.claim_id === "C1",
        claim_text: built.claim_text, context: built.context, context_source: built.context_source, scoring_only: built.scoring_only, gold_linked: built.gold_linked,
        snapshot_id: arm.snapshot_id, snapshot_hash: built.ordered_hash, input_hash: built.input_hash,
        snapshot_raw: raw, snapshot_candidates: candidates.length,
        purpose: arm.purpose ?? "main_claim", query: arm.clean_query,
        expected, expected_source: expectedSource, gap };
      if (expected === "pending") pendingRows.push({ case_id: one.case_id, claim_id: claim.claim_id, snapshot_id: arm.snapshot_id, reason: expectedSource });
      for (const e of excluded) pendingRows.push({ ...e, snapshot_id: null, reason: "excluded:" + e.reason });
      verification.push(row);
    }
  }
}

const toJsonl = (rows, path) => writeFileSync(join(DIR, path), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
toJsonl(extraction, "EXTRACTION-LIST.jsonl");
toJsonl(verification, "VERIFICATION-LIST.jsonl");

// ---- 盘点：按可评分唯一任务（断言 × 快照）计 ----
const byExpected = (list) => list.reduce((m, t) => { m[t.expected] = (m[t.expected] ?? 0) + 1; return m; }, {});
const mainTasks = verification.filter((t) => t.is_main);
const scoreable = verification.filter((t) => t.expected === "true" || t.expected === "false");
const videosWithTasks = new Set(verification.map((t) => t.case_id)).size;
console.log("== 盘点（按断言×快照的独特任务） ==");
console.log("独立视频 " + extraction.length + " 段（配了核验题 " + videosWithTasks + " 段；" + (extraction.length - videosWithTasks) + " 段只有抽取题）");
console.log("抽取题：可抽事实 " + extraction.reduce((n, r) => n + r.extract_count, 0) + " 条 · 应拒句 " + extraction.reduce((n, r) => n + r.reject_count, 0) + " 条");
console.log("核验任务 " + verification.length + " 条 → " + JSON.stringify(byExpected(verification)));
console.log("其中主断言任务 " + mainTasks.length + " 条 → " + JSON.stringify(byExpected(mainTasks)));
console.log("可评分（对+错）" + scoreable.length + " 条 · 待补证 " + verification.filter((t) => t.expected === "abstain").length + " 条 · 待审 " + verification.filter((t) => t.expected === "pending").length + " 条");
// 预期来源分账：只有「adjudication / adjudicator-ruling」是已裁决；gold-row 是写作意图，snapshot-empty 是按空包判定的待补证
const bySource = verification.reduce((m, t) => { m[t.expected_source] = (m[t.expected_source] ?? 0) + 1; return m; }, {});
console.log("预期来源：" + JSON.stringify(bySource));
if (pendingRows.length) console.log("待审明细见 runs/list-pending.json（" + pendingRows.length + " 条）");
writeFileSync(join(DIR, "runs", "list-pending.json"), JSON.stringify(pendingRows, null, 2) + "\n");
