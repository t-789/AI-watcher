// 按两阶段裁定的实际组合同步 gold 的 body_sufficiency：
//   truncated                      → not_applicable（正文不评估）
//   abstain/abstain                → insufficient_even_with_body（保护题：双模式都判不了）
//   abstain/true|false             → body_fills_gap（摘要判不了、正文判得出）
//   true|false / abstain           → not_applicable（摘要可判、正文不可用）
//   true|false / 同值               → snippet_sufficient
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const DIR = "/Users/liuzy/Desktop/AI-watcher/fixtures/verify-eval/authored-bocha-v2";
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const list = jsonl(DIR + "/VERIFICATION-LIST.jsonl");
const want = new Map();
for (const t of list) {
  const es = t.expected_snippet, eb = t.expected_body;
  let suff;
  if (t.context_mode === "truncated") suff = "not_applicable";
  else if (es === "abstain" && eb === "abstain") suff = "insufficient_even_with_body";
  else if (es === "abstain" && (eb === "true" || eb === "false")) suff = "body_fills_gap";
  else if ((es === "true" || es === "false") && eb === "abstain") suff = "not_applicable";
  else if (es === eb) suff = "snippet_sufficient";
  else continue;
  want.set(t.case_id + "/" + t.claim_id, suff);
}
const paths = [DIR + "/gold.jsonl", ...["b1", "b2", "b3", "b4-holdout", "b5-holdout", "r2"].map((s) => DIR + "/shards/" + s + "/gold.jsonl")];
let changed = 0;
for (const p of paths) {
  if (!existsSync(p)) continue;
  const rows = jsonl(p);
  let k = 0;
  for (const g of rows) for (const c of g.candidates ?? []) {
    if (c.kind !== "extract") continue;
    const w = want.get(g.case_id + "/" + c.claim_id);
    if (w && c.body_sufficiency !== w) { c.body_sufficiency = w; k += 1; }
  }
  if (k) { write(p, rows); changed += k; }
}
const dist = {};
for (const [k, v] of want) dist[v] = (dist[v] ?? 0) + 1;
console.log("同步 body_sufficiency " + changed + " 处 · 分布 " + JSON.stringify(dist));
