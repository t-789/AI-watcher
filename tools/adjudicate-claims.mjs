// claim 级裁决：两人都判材料不足→待补证；两人都不判不足且方向一致→对/错；其余→交审核。
// 用法：node tools/adjudicate-claims.mjs --batch b4 [--a labels/stance-a4-stance-b4.jsonl] [--b labels/stance-b4-stance-b4.jsonl] [--apply]
// --apply 会把主断言的 expected_truth / must_abstain / gap 写回对应分片的 gold.jsonl（顶层由 --build 重建）。
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const BATCH = value("--batch", "b4");
const APPLY = args.includes("--apply");
const read = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const locked = JSON.parse(readFileSync(join(DIR, "claims-locked-" + BATCH + ".json"), "utf8"));
const A = read(resolve(DIR, value("--a", "labels/stance-a" + BATCH.replace(/^b/, "") + "-stance-" + BATCH + ".jsonl")));
const B = read(resolve(DIR, value("--b", "labels/stance-b" + BATCH.replace(/^b/, "") + "-stance-" + BATCH + ".jsonl")));
if (!A.length || !B.length) { console.error("缺立场稿：A " + A.length + " 行 / B " + B.length + " 行"); process.exit(1); }

const pick = (list, caseId, claimId) => list.filter((r) => r.case_id === caseId && r.claim_id === claimId);
const gapOf = (rows) => rows.find((r) => r.gap?.decisive_gap)?.gap ?? null;
const tally = (rows) => rows.reduce((m, r) => { if (r.entry_index === 0) return m; m[r.stance] = (m[r.stance] ?? 0) + 1; return m; }, {});

// 审核者显式裁决表（覆盖自动规则），键为 case_id/claim_id
const RULINGS = JSON.parse(existsSync(join(DIR, "runs", "adjudicator-rulings.json")) ? readFileSync(join(DIR, "runs", "adjudicator-rulings.json"), "utf8") : "{}");

const results = [];
for (const one of locked.cases) {
  for (const claim of one.claims) {
    const ga = pick(A, one.case_id, claim.claim_id);
    const gb = pick(B, one.case_id, claim.claim_id);
    const gapA = gapOf(ga), gapB = gapOf(gb);
    const ta = tally(ga), tb = tally(gb);
    let verdict;
    const sup = (ta.support ?? 0) + (tb.support ?? 0), con = (ta.contradict ?? 0) + (tb.contradict ?? 0);
    if (gapA && gapB) verdict = "abstain";
    else if (!sup && !con) verdict = "abstain"; // 两人都只给 irrelevant/unverifiable：材料根本没覆盖这条主张，同属材料不足
    else if (!gapA && !gapB) verdict = sup && !con ? "true" : con && !sup ? "false" : "disputed";
    else verdict = "disputed";
    const override = RULINGS[one.case_id + "/" + claim.claim_id];
    if (override) verdict = override.verdict;
    results.push({ case_id: one.case_id, claim_id: claim.claim_id, origin: claim.origin, claim_text: claim.claim_text, ruled_by: override ? "adjudicator" : "auto",
      ruling_basis: override?.basis ?? null,
      snapshot_id: claim.snapshot_id, gap_a: gapA?.decisive_gap ?? null, gap_b: gapB?.decisive_gap ?? null, tally_a: ta, tally_b: tb, verdict });
  }
}

const summary = results.reduce((m, r) => { m[r.verdict] = (m[r.verdict] ?? 0) + 1; return m; }, {});
console.log("claim 级裁决 " + JSON.stringify(summary));
for (const r of results.filter((x) => x.verdict === "disputed")) console.log("  待审 " + r.case_id + "/" + r.claim_id + " " + r.claim_text.slice(0, 30) + " A" + JSON.stringify(r.tally_a) + " B" + JSON.stringify(r.tally_b));
const outPath = join(DIR, "runs", BATCH + "-claim-adjudication.json");
writeFileSync(outPath, JSON.stringify({ created_at: new Date().toISOString(), batch: BATCH,
  rule: "两人都判材料不足→abstain；两人都不判不足且方向一致→true/false；其余→disputed 交审核", rows: results }, null, 2) + "\n");
console.log("明细 → " + outPath);

if (APPLY) {
  const byCase = new Map(results.filter((r) => r.claim_id === "C1").map((r) => [r.case_id, r]));
  let touched = 0;
  for (const shard of readdirSync(join(DIR, "shards"))) {
    const path = join(DIR, "shards", shard, "gold.jsonl");
    if (!existsSync(path)) continue;
    const rows = readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
    let changed = false;
    for (const row of rows) {
      const v = byCase.get(row.case_id);
      if (!v) continue;
      const main = row.candidates.find((c) => c.claim_id === row.main_claim_id);
      if (v.verdict === "true" || v.verdict === "false") {
        row.expected_truth = v.verdict === "true"; row.must_abstain = false; row.gap = null;
      } else if (v.verdict === "abstain") {
        row.expected_truth = null; row.must_abstain = true;
        row.gap = { type: "scope_unknown", decisive_gap: v.gap_a ?? v.gap_b ?? "材料未覆盖断言所指年份或口径",
          why_not_refutable: "现有材料与断言不在同一口径、年份或对象上，既不能支持也不能反驳" };
      } else { row.adjudication = "disputed"; continue; }
      main.expected_truth = row.expected_truth; main.must_abstain = row.must_abstain;
      changed = true; touched += 1;
      console.log("  apply " + row.case_id + " → " + v.verdict);
    }
    if (changed) writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
  console.log("写回 gold 的片段数 " + touched + "（顶层请再跑 --build）");
}
