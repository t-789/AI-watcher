// F1：归档被 rework-*/r6-*/tp-* 重标替换的旧轮废弃标注，并按 labels/ 重建根目录 evidence-labels.jsonl。
// 保留未参加返工的 Batch 0 stance-* 标注；根文件不再新旧混写。
// 用法：node tools/prune-stale-labels.mjs [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const keyOf = (r) => r.case_id + "/" + r.claim_id + "/" + r.snapshot_id;
const REWORK_FILE = /^(rework-|r6-|tp-)/;
const ARCHIVE = join(DIR, "labels", "archive-pre-rework");

const files = readdirSync(join(DIR, "labels")).filter((n) => n.endsWith(".jsonl") && !n.includes("-spans"));
const reworked = new Set();
for (const name of files) if (REWORK_FILE.test(name)) for (const r of jsonl(join(DIR, "labels", name))) reworked.add(keyOf(r));

// 1) 非返工文件里被重标替换的旧行 → 归档
const archived = [];
const plan = [];
for (const name of files.sort()) {
  if (REWORK_FILE.test(name)) continue;
  const rows = jsonl(join(DIR, "labels", name));
  const stale = rows.filter((r) => reworked.has(keyOf(r)));
  if (!stale.length) continue;
  const kept = rows.filter((r) => !reworked.has(keyOf(r)));
  archived.push(...stale.map((r) => ({ ...r, archived_from: "labels/" + name })));
  plan.push({ target: join(DIR, "labels", name), kept, name });
}
const rootPath = join(DIR, "evidence-labels.jsonl");
const oldRoot = jsonl(rootPath);
const staleRoot = oldRoot.filter((r) => !String(r.annotator ?? "").startsWith("stance-") && reworked.has(keyOf(r)));
archived.push(...staleRoot.map((r) => ({ ...r, archived_from: "evidence-labels.jsonl" })));

// 2) 重建根文件 = 未返工的 Batch 0 stance-* + labels/ 全部生效行
const stanceRows = oldRoot.filter((r) => String(r.annotator ?? "").startsWith("stance-"));
const liveRows = [];
for (const name of files.sort()) {
  if (name.startsWith("archive-")) continue;
  for (const r of jsonl(join(DIR, "labels", name))) if (!reworked.has(keyOf(r)) || REWORK_FILE.test(name)) liveRows.push(r);
}
const byId = new Map();
for (const r of stanceRows) byId.set(r.label_id ?? JSON.stringify(r), r);
for (const r of liveRows) byId.set(r.label_id ?? JSON.stringify(r), r);
const newRoot = [...byId.values()];

console.log((CHECK ? "[check] " : "") + "归档旧轮废弃标注 " + archived.length + " 行（" + new Set(archived.map(keyOf)).size + " 个任务键）→ labels/archive-pre-rework/");
console.log("  源文件剔除：" + plan.map((p) => p.name + "(" + (jsonl(join(DIR, "labels", p.name)).length - p.kept.length) + ")").join(" ") || "  （无）");
console.log("  根文件剔除：" + staleRoot.length + " 行；保留 stance-* " + stanceRows.length + " 行");
console.log("重建 evidence-labels.jsonl：" + oldRoot.length + " → " + newRoot.length + " 行");
if (CHECK) process.exit(0);

mkdirSync(ARCHIVE, { recursive: true });
write(join(ARCHIVE, "pre-rework-stale-labels.jsonl"), archived);
for (const p of plan) write(p.target, p.kept);
write(rootPath, newRoot);
console.log("已写入 archive-pre-rework/pre-rework-stale-labels.jsonl 与重建后的根文件");
