// F5-4：把各复核/裁决产出的 review 片段合拢为 runs/review.jsonl（统一 schema，按 task 键去重）。
// 片段来源：runs/review-*.jsonl（复核员自己写，避免多进程写同一文件）。
// schema：{"case_id","claim_id","snapshot_id","adjudicator","decision","rule_used","note"}
// 用法：node tools/f5-merge-review.mjs [--check]
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const RDIR = join(DIR, "runs");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const key = (r) => r.case_id + "/" + r.claim_id + "/" + r.snapshot_id;
const FIELDS = ["case_id", "claim_id", "snapshot_id", "adjudicator", "decision", "rule_used", "note"];

const base = jsonl(join(RDIR, "review.jsonl"));
const byKey = new Map(base.map((r) => [key(r), r]));
const parts = readdirSync(RDIR).filter((n) => /^review-.*\.jsonl$/.test(n)).sort();
let added = 0; let replaced = 0; let dropped = 0;
for (const name of parts) {
  for (const row of jsonl(join(RDIR, name))) {
    if (!row.case_id || !row.claim_id) { dropped += 1; continue; }
    const norm = {};
    for (const f of FIELDS) norm[f] = row[f] ?? (f === "snapshot_id" ? "" : null);
    norm.snapshot_id = row.snapshot_id ?? "";
    norm.adjudicator = row.adjudicator ?? name.replace(/^review-|\.jsonl$/g, "");
    if (byKey.has(key(norm))) { byKey.set(key(norm), norm); replaced += 1; } else { byKey.set(key(norm), norm); added += 1; }
  }
}
const out = [...byKey.values()].sort((a, b) => key(a).localeCompare(key(b)));
console.log((CHECK ? "[check] " : "") + "review 片段：" + parts.join(",") + " · 新增 " + added + " · 覆盖 " + replaced + " · 丢弃 " + dropped + " → 共 " + out.length);
if (!CHECK) writeFileSync(join(RDIR, "review.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
