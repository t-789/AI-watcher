// 合并两阶段裁定：snippet 取阶段一（摘要），body 取阶段二（正文）；并把同一 task_key 的旧裁定从其他文件里剔除，避免聚合时冲突。
// 用法：node tools/combine-phases.mjs --out rework-combined-dev --snippet <f1,f2> --body <f3>
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const key = (r) => r.case_id + "/" + r.claim_id + "/" + r.snapshot_id;
const OUT = value("--out", "rework-combined");
const SIDE = value("--side", ""); // dev | holdout | 空=全部（按 VERIFICATION-LIST 的 side 过滤）
const listSide = new Map(jsonl(join(DIR, "VERIFICATION-LIST.jsonl")).map((t) => [t.case_id + "/" + t.claim_id + "/" + t.snapshot_id, t.side]));
// 新题的 verdict 还没进清单时，回退用 FAMILY-SPLIT 的 cases 判侧，否则新题永远进不了合并
const famSide = new Map();
for (const f of (existsSync(join(DIR, "FAMILY-SPLIT.json")) ? JSON.parse(readFileSync(join(DIR, "FAMILY-SPLIT.json"), "utf8")).families ?? [] : [])) {
  for (const c of f.cases ?? []) famSide.set(c, f.side);
}
const sideOfKey = (k) => listSide.get(k) ?? famSide.get(k.split("/")[0]) ?? null;
const inSide = (k) => !SIDE || sideOfKey(k) === SIDE;
const snipFiles = String(value("--snippet", "")).split(",").filter(Boolean).map((f) => resolve(DIR, f));
const bodyFiles = String(value("--body", "")).split(",").filter(Boolean).map((f) => resolve(DIR, f));
if (!snipFiles.length) { console.error("缺 --snippet"); process.exit(1); }

const snip = new Map(); // key -> [{annotator, v}]
for (const f of snipFiles) for (const r of jsonl(f)) {
  if (!r.snippet) continue;
  if (!snip.has(key(r))) snip.set(key(r), []);
  snip.get(key(r)).push({ annotator: r.annotator, v: r.snippet });
}
const body = new Map();
for (const f of bodyFiles) for (const r of jsonl(f)) {
  if (!r.body) continue;
  if (!body.has(key(r))) body.set(key(r), []);
  body.get(key(r)).push({ annotator: r.annotator, v: r.body });
}
const out = [];
const conflicts = [];
for (const [k, list] of snip) {
  if (!inSide(k)) continue;
  const vals = [...new Set(list.map((x) => x.v))];
  if (vals.length > 1) { conflicts.push(k + " snippet: " + list.map((x) => x.annotator + ":" + x.v).join(" vs ")); continue; }
  const bl = body.get(k) ?? [];
  const bvals = [...new Set(bl.map((x) => x.v))];
  if (bvals.length > 1) { conflicts.push(k + " body: " + bl.map((x) => x.annotator + ":" + x.v).join(" vs ")); continue; }
  const [caseId, claimId, snapshotId] = k.split("/");
  const gap = (bl[0] && jsonl(bodyFiles[0]).find((r) => key(r) === k && r.body === bl[0].v)?.gap) ?? null;
  out.push({ case_id: caseId, claim_id: claimId, snapshot_id: snapshotId, snippet: vals[0], body: bvals[0] ?? "abstain", gap, annotator: "rework-combined" });
}
// 剔除旧裁定中与本次合并同键的行，避免聚合冲突
const outKeys = new Set(out.map(key));
let purged = 0;
const sourceNames = new Set([...snipFiles, ...bodyFiles].map((f) => f.split("/").pop()));
for (const name of readdirSync(join(DIR, "verdicts"))) {
  // 绝不删源标注文件：只清理其他「已合并/派生」文件里的同键旧行
  if (!name.endsWith(".jsonl") || name.includes(OUT) || sourceNames.has(name)) continue;
  const p = join(DIR, "verdicts", name);
  const rows = jsonl(p);
  const kept = rows.filter((r) => !outKeys.has(key(r)));
  if (kept.length !== rows.length) { writeFileSync(p, kept.map((r) => JSON.stringify(r)).join("\n") + (kept.length ? "\n" : "")); purged += rows.length - kept.length; }
}
writeFileSync(join(DIR, "verdicts", OUT + "-verdicts.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log("合并 " + out.length + " 题 → verdicts/" + OUT + "-verdicts.jsonl · 剔除旧裁定 " + purged + " 行 · 冲突 " + conflicts.length);
if (conflicts.length) { console.error("需裁决：\n  " + conflicts.join("\n  ")); process.exitCode = 3; }
