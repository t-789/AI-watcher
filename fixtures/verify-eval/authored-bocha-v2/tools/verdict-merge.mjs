// 裁定合并：把各标注员的 verdict 文件归拢到 verdicts/，报告一致/分歧，并把裁决员的终裁落成 runs/<pkg>-claim-adjudication.json。
// 用法：
//   node tools/verdict-merge.mjs --pkg b4-holdout --labels labels/b4-holdout-holdout-a-verdicts.jsonl,labels/b4-holdout-holdout-b-verdicts.jsonl
//   node tools/verdict-merge.mjs --pkg b4-holdout --adjudicate labels/b4-holdout-adj-verdicts.jsonl
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const PKG = value("--pkg", "");
if (!PKG) { console.error("缺 --pkg"); process.exit(1); }
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const key = (r) => r.case_id + "/" + r.claim_id + "/" + r.snapshot_id;
const VDIR = join(DIR, "verdicts");
const RDIR = join(DIR, "runs");
mkdirSync(VDIR, { recursive: true });
mkdirSync(RDIR, { recursive: true });

const adjPath = value("--adjudicate", "");
if (adjPath) {
  const rows = jsonl(resolve(adjPath));
  const out = rows.map((r) => ({
    case_id: r.case_id, claim_id: r.claim_id, snapshot_id: r.snapshot_id,
    verdict_snippet: r.snippet ?? r.verdict_snippet, verdict_body: r.body ?? r.verdict_body,
    gap: r.gap ?? null, adjudicated_by: r.annotator ?? "adjudicator", adjudicated_at: new Date().toISOString(),
  }));
  writeFileSync(join(RDIR, PKG + "-claim-adjudication.json"), JSON.stringify({ rows: out }, null, 2) + "\n");
  console.log("已写入裁决 " + out.length + " 条 → runs/" + PKG + "-claim-adjudication.json");
  process.exit(0);
}

const labelPaths = String(value("--labels", "")).split(",").map((s) => s.trim()).filter(Boolean);
if (!labelPaths.length) { console.error("缺 --labels 或 --adjudicate"); process.exit(1); }
const byKey = new Map();
for (const rel of labelPaths) {
  const rows = jsonl(resolve(DIR, rel));
  const annotator = rows[0]?.annotator ?? rel;
  writeFileSync(join(VDIR, PKG + "-" + annotator + "-verdicts.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  for (const r of rows) {
    const k = key(r);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push({ annotator, snippet: r.snippet, body: r.body, gap: r.gap ?? null });
  }
  console.log("已并入 verdicts/：" + rel + "（" + rows.length + " 行，标注员 " + annotator + "）");
}
const agree = []; const diverge = [];
for (const [k, list] of byKey) {
  const snippets = [...new Set(list.map((x) => x.snippet))];
  const bodies = [...new Set(list.map((x) => x.body))];
  if (snippets.length === 1 && bodies.length === 1) agree.push({ k, snippet: snippets[0], body: bodies[0], n: list.length });
  else diverge.push({ k, detail: list.map((x) => x.annotator + ":" + x.snippet + "/" + x.body).join(" vs ") });
}
console.log("任务 " + byKey.size + " · 一致 " + agree.length + " · 分歧 " + diverge.length);
if (diverge.length) {
  console.log("分歧清单（需裁决）：");
  for (const d of diverge) console.log("  " + d.k + " → " + d.detail);
  writeFileSync(join(RDIR, PKG + "-divergences.json"), JSON.stringify(diverge, null, 2) + "\n");
}
const dist = agree.reduce((m, x) => { m[x.snippet] = (m[x.snippet] ?? 0) + 1; return m; }, {});
console.log("一致项的 snippet 分布：" + JSON.stringify(dist));
