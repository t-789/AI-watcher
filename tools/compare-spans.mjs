// 抽取稿三方差集对照：两名标注者 vs 金标，逐片段算一致/独有，按跨度重叠匹配。
// 用法：node tools/compare-spans.mjs [--dir <数据集目录>] [--a labels/span-a-spans-b3.jsonl] [--b labels/span-b-spans-b3.jsonl] [--out <JSON>]
// 只读本地文件，不联网、不调模型。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const read = (path) => existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const A = read(resolve(DIR, value("--a", "labels/span-a-spans-b3.jsonl")));
const B = read(resolve(DIR, value("--b", "labels/span-b-spans-b3.jsonl")));
const gold = read(join(DIR, "gold.jsonl"));

const chars = (row, spans) => spans.map((span) => {
  const seg = row.segments.find((s) => s.line_id === span.line_id);
  return seg ? Array.from(seg.text).slice(span.start, span.end).join("") : "";
}).join("");
const digits = (text) => (String(text).match(/\d+(?:\.\d+)?/g) ?? []).join(",");

// 用「数字集合 + 文本包含」判断两条候选是否指同一事实
function same(candidate, quote, row) {
  const left = String(candidate.claim_text ?? "").replace(/\s+/g, "");
  const right = String(quote ?? "").replace(/\s+/g, "");
  if (!left || !right) return false;
  if (left === right || left.includes(right) || right.includes(left)) return true;
  const l = digits(candidate.claim_text), r = digits(quote);
  return Boolean(l) && l === r && (left.length >= 6 || right.length >= 6);
}

const report = { a: value("--a", "span-a"), b: value("--b", "span-b"), cases: [], totals: { cases: 0, a_extract: 0, b_extract: 0, gold_extract: 0, a_vs_b_same: 0, a_vs_gold: 0, b_vs_gold: 0, both_hit_gold: 0, only_gold: 0 } };
for (const goldRow of gold) {
  const a = A.find((row) => row.case_id === goldRow.case_id);
  const b = B.find((row) => row.case_id === goldRow.case_id);
  if (!a && !b) continue;
  const input = read(join(DIR, "inputs.jsonl")).find((row) => row.case_id === goldRow.case_id);
  if (!input) continue;
  const goldExtract = (goldRow.candidates ?? []).filter((c) => c.kind === "extract");
  const aExtract = (a?.claims ?? []).filter((c) => c.kind === "extract");
  const bExtract = (b?.claims ?? []).filter((c) => c.kind === "extract");
  const entry = { case_id: goldRow.case_id, a: aExtract.length, b: bExtract.length, gold: goldExtract.length, a_only: [], b_only: [], gold_only: [], a_vs_b_same: 0, a_hit_gold: 0, b_hit_gold: 0 };
  for (const cand of aExtract) if (bExtract.some((other) => same(cand, other.claim_text, input))) entry.a_vs_b_same += 1;
  for (const cand of aExtract) { if (goldExtract.some((g) => same(cand, g.quote, input))) entry.a_hit_gold += 1; else entry.a_only.push(cand.claim_text.slice(0, 30)); }
  for (const cand of bExtract) { if (goldExtract.some((g) => same(cand, g.quote, input))) entry.b_hit_gold += 1; else entry.b_only.push(cand.claim_text.slice(0, 30)); }
  for (const g of goldExtract) if (![...aExtract, ...bExtract].some((cand) => same(cand, g.quote, input))) entry.gold_only.push(g.quote.slice(0, 30));
  report.totals.cases += 1;
  report.totals.a_extract += entry.a; report.totals.b_extract += entry.b; report.totals.gold_extract += entry.gold;
  report.totals.a_vs_b_same += entry.a_vs_b_same; report.totals.a_vs_gold += entry.a_hit_gold; report.totals.b_vs_gold += entry.b_hit_gold;
  report.totals.only_gold += entry.gold_only.length;
  report.cases.push(entry);
}

const pct = (x, y) => y ? (100 * x / y).toFixed(1) + "%" : "N/A";
const lines = ["三方抽取对照：" + report.a + " / " + report.b + " / gold"];
lines.push("片段 " + report.totals.cases + " · 抽出断言 A " + report.totals.a_extract + " · B " + report.totals.b_extract + " · 金标应抽 " + report.totals.gold_extract);
lines.push("A 与 B 指同一事实的 " + report.totals.a_vs_b_same + " 条（A 侧覆盖率 " + pct(report.totals.a_vs_b_same, report.totals.a_extract) + "）");
lines.push("A 命中金标 " + report.totals.a_vs_gold + "（" + pct(report.totals.a_vs_gold, report.totals.gold_extract) + "）· B 命中金标 " + report.totals.b_vs_gold + "（" + pct(report.totals.b_vs_gold, report.totals.gold_extract) + "）· 两人都没抽到 " + report.totals.only_gold);
for (const c of report.cases) {
  lines.push("");
  lines.push("【" + c.case_id + "】A " + c.a + " / B " + c.b + " / 金标 " + c.gold + " · 同事实 " + c.a_vs_b_same + " · 命中金标 A " + c.a_hit_gold + " B " + c.b_hit_gold);
  if (c.a_only.length) lines.push("  A 独有：" + c.a_only.join(" | "));
  if (c.b_only.length) lines.push("  B 独有：" + c.b_only.join(" | "));
  if (c.gold_only.length) lines.push("  金标有、两人都没抽：" + c.gold_only.join(" | "));
}
console.log(lines.join("\n"));
const out = resolve(process.cwd(), value("--out", join(DIR, "runs", "span-agreement-b3.json")));
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log("\n明细：" + out);
