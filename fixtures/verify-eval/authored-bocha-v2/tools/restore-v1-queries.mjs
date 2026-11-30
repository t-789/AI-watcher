// 修复 merge-shards 按 shard 名整段替换时误删的 v1 迁移查询：把 v1 中仍属于本库家族/案例的查询补回。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const V1 = resolve(DIR, "../authored-bocha-v1");
const read = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

const v2Facts = new Set(read(join(DIR, "facts.jsonl")).map((r) => r.family_id));
const v2Cases = new Set(read(join(DIR, "inputs.jsonl")).map((r) => r.case_id));
const root = read(join(DIR, "queries.jsonl"));
const v1 = read(join(V1, "queries.jsonl"));
const have = new Set(root.map((r) => r.fingerprint));
const missing = v1.filter((q) => {
  if (have.has(q.fingerprint)) return false;
  const famOk = q.family_id ? v2Facts.has(q.family_id) : false;
  const caseOk = (q.case_ids ?? []).some((c) => v2Cases.has(c));
  const known = (q.case_ids ?? []).length > 0 || q.family_id;
  return known ? (famOk || caseOk) : false;
});
if (missing.length) {
  for (const r of missing) { root.push(r); have.add(r.fingerprint); }
  write(join(DIR, "queries.jsonl"), root);
}
// v1 里指向未迁入 v2 的案例（如 BATCH3EB 待盲标）从 case_ids 里剔除，查询本身保留
let trimmed = 0;
for (const q of root) {
  if (!Array.isArray(q.case_ids)) continue;
  const next = q.case_ids.filter((c) => v2Cases.has(c));
  if (next.length !== q.case_ids.length) { q.case_ids = next; trimmed += 1; }
}
write(join(DIR, "queries.jsonl"), root);
console.log("补回 v1 查询 " + missing.length + " 条 → 共 " + root.length + " · 剔除失效 case_ids 的查询 " + trimmed + " 条");
