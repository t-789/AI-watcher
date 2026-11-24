// 盲标对照：把两名标注者的立场稿按片段对齐，列出断句、立场与材料覆盖三层分歧。
// 只读 labels/*.jsonl；不联网、不调模型。用法：node tools/compare-labels.mjs [--dir <数据集目录>] [--out <JSON>]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const LABELS = join(DIR, "labels");
const dirArg = value("--a", "blind-a");
const dirB = value("--b", "blind-b");
const norm = (text) => String(text ?? "").replace(/[\s\u3000，。,.、；;：:！!？?「」“”"'（）()]/g, "");
const load = (name) => {
  const path = join(LABELS, name + ".jsonl");
  if (!existsSync(path)) { console.error("缺标注稿：" + path); process.exit(1); }
  return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
};

// 把同一标注者的行按 (case, claim_text) 聚成一条 claim
function group(rows) {
  const out = new Map();
  for (const row of rows) {
    const key = row.case_id + "\u0000" + norm(row.claim_text);
    if (!out.has(key)) out.set(key, { case_id: row.case_id, claim_text: row.claim_text, spans: row.claim_span ?? [], snapshot_id: row.snapshot_id, entries: [], gap: row.gap ?? null });
    const item = out.get(key);
    if (row.entry_index) item.entries.push({ index: row.entry_index, stance: row.stance, quote: row.quote ?? null, group: row.independent_group ?? null, role: row.source_role ?? null });
    if (row.gap?.decisive_gap) item.gap = row.gap;
  }
  return [...out.values()];
}

const A = group(load(dirArg));
const B = group(load(dirB));
const cases = new Set([...A, ...B].map((item) => item.case_id));
const report = { annotators: [dirArg, dirB], cases: [], totals: { pairs: 0, only_a: 0, only_b: 0, stance_conflicts: 0, gap_disagreements: 0 } };

for (const caseId of [...cases].sort()) {
  const listA = A.filter((item) => item.case_id === caseId);
  const listB = B.filter((item) => item.case_id === caseId);
  const pairs = [];
  const usedB = new Set();
  for (const a of listA) {
    const na = norm(a.claim_text);
    let best = null;
    let bestScore = 0;
    listB.forEach((b, index) => {
      if (usedB.has(index)) return;
      const nb = norm(b.claim_text);
      const inter = [...nb].filter((ch) => na.includes(ch)).length;
      const score = inter / Math.max(na.length, nb.length, 1);
      if (score > bestScore) { bestScore = score; best = index; }
    });
    if (best !== null && bestScore >= 0.6) {
      usedB.add(best);
      pairs.push({ a, b: listB[best], score: Number(bestScore.toFixed(2)) });
    } else pairs.push({ a, b: null, score: 0 });
  }
  listB.forEach((b, index) => { if (!usedB.has(index)) pairs.push({ a: null, b, score: 0 }); });

  const caseReport = { case_id: caseId, pairs: [] };
  for (const { a, b, score } of pairs) {
    if (!a || !b) {
      report.totals[a ? "only_a" : "only_b"] += 1;
      caseReport.pairs.push({ kind: "segmentation", only: a ? dirArg : dirB, claim_text: (a ?? b).claim_text.slice(0, 60), gap: (a ?? b).gap ?? null });
      continue;
    }
    report.totals.pairs += 1;
    const indexA = new Map(a.entries.map((e) => [e.index, e]));
    const indexB = new Map(b.entries.map((e) => [e.index, e]));
    const conflicts = [];
    for (const [index, ea] of indexA) {
      const eb = indexB.get(index);
      if (!eb) continue;
      if (ea.stance !== eb.stance) conflicts.push({ entry_index: index, [dirArg]: ea.stance, [dirB]: eb.stance, quote_a: ea.quote, quote_b: eb.quote });
    }
    const gapA = a.gap?.decisive_gap ?? null;
    const gapB = b.gap?.decisive_gap ?? null;
    const gapDisagree = Boolean(gapA) !== Boolean(gapB);
    if (gapDisagree) report.totals.gap_disagreements += 1;
    report.totals.stance_conflicts += conflicts.length;
    caseReport.pairs.push({ kind: "aligned", score, claim_text: a.claim_text.slice(0, 60), snapshot_id: a.snapshot_id,
      spans_match: JSON.stringify(a.spans) === JSON.stringify(b.spans), stance_conflicts: conflicts,
      gap: { [dirArg]: gapA, [dirB]: gapB } });
  }
  report.cases.push(caseReport);
}

const lines = [];
lines.push("盲标对照：" + dirArg + " vs " + dirB);
lines.push("对齐 " + report.totals.pairs + " 条 · 仅 A 有 " + report.totals.only_a + " 条 · 仅 B 有 " + report.totals.only_b
  + " 条 · 逐条目立场冲突 " + report.totals.stance_conflicts + " 处 · 材料不足结论不一致 " + report.totals.gap_disagreements + " 条");
for (const one of report.cases) {
  lines.push("");
  lines.push("【" + one.case_id + "】" + one.pairs.length + " 组");
  for (const pair of one.pairs) {
    if (pair.kind === "segmentation") { lines.push("  断句分歧（只在 " + pair.only + "）：「" + pair.claim_text + "」" + (pair.gap ? " [材料不足]" : "")); continue; }
    const head = "  「" + pair.claim_text + "」 跨行一致" + (pair.spans_match ? "是" : "**否**");
    if (pair.stance_conflicts.length) lines.push(head + " · 立场冲突 " + pair.stance_conflicts.length + " 处：" + pair.stance_conflicts.map((c) => "#" + c.entry_index + " " + c[dirArg] + "/" + c[dirB]).join("；"));
    else lines.push(head + " · 立场一致");
    if (pair.gap[dirArg] || pair.gap[dirB]) lines.push("    材料不足：" + dirArg + "=" + (pair.gap[dirArg] ? "有" : "无") + " · " + dirB + "=" + (pair.gap[dirB] ? "有" : "无"));
  }
}
console.log(lines.join("\n"));
const out = resolve(process.cwd(), value("--out", join(DIR, "runs", "label-disagreement.json")));
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log("\n明细：" + out);
