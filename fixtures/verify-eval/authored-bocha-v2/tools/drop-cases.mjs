// F2：按 case_id 下线题目与家族，并在全部账本（根文件、shards、标注、裁定、快照索引）中同步清理。
// 只删除指向该 case 的引用；空家族与空快照臂一并移除，绝不改动其他题目内容。
// 用法：node tools/drop-cases.mjs [--check] <case_id>[,<case_id>...]
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const CHECK = argv.includes("--check");
const DROPS = argv.filter((a) => !a.startsWith("--")).join(",").split(",").map((s) => s.trim()).filter(Boolean);
if (!DROPS.length) { console.error("用法：node tools/drop-cases.mjs [--check] <case_id>[,...]"); process.exit(1); }
const drop = new Set(DROPS);
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const readJson = (p) => existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n");

const report = [];
// 1) 根目录 gold / inputs
for (const name of ["gold.jsonl", "inputs.jsonl"]) {
  const p = join(DIR, name);
  const rows = jsonl(p);
  const kept = rows.filter((r) => !drop.has(r.case_id));
  report.push(name + "：" + rows.length + " → " + kept.length);
  if (!CHECK) writeJsonl(p, kept);
}
// 2) queries：移除 case_ids/claim_ids 引用
{
  const p = join(DIR, "queries.jsonl");
  const rows = jsonl(p).map((q) => {
    if (!Array.isArray(q.case_ids)) return q;
    const keep = q.case_ids.filter((c) => !drop.has(c));
    if (keep.length === q.case_ids.length) return q;
    const claim_ids = Array.isArray(q.claim_ids) && Array.isArray(q.case_ids)
      ? (q.claim_ids ?? []).filter((_, i) => !drop.has(q.case_ids[i])) : q.claim_ids;
    return { ...q, case_ids: keep, claim_ids };
  });
  const changed = rows.filter((q, i) => JSON.stringify(q) !== JSON.stringify(jsonl(p)[i])).length;
  report.push("queries.jsonl：清理引用 " + changed + " 条");
  if (!CHECK) writeJsonl(p, rows);
}
// 3) FAMILY-SPLIT：移除 cases，丢弃空家族
{
  const p = join(DIR, "FAMILY-SPLIT.json");
  const split = readJson(p);
  const families = [];
  const removed = [];
  for (const f of split.families ?? []) {
    const cases = (f.cases ?? []).filter((c) => !drop.has(c));
    if (!cases.length) { removed.push(f.family_id); continue; }
    families.push({ ...f, cases });
  }
  report.push("FAMILY-SPLIT.json：下线空家族 " + removed.length + " 个" + (removed.length ? "（" + removed.join(",") + "）" : ""));
  if (!CHECK) writeJson(p, { ...split, families });
}
// 4) facts：丢弃已无 case 的家族
{
  const split = !CHECK ? readJson(join(DIR, "FAMILY-SPLIT.json")) : null;
  const liveFamilies = CHECK ? new Set(jsonl(join(DIR, "facts.jsonl")).map((f) => f.family_id)) : new Set((split.families ?? []).map((f) => f.family_id));
  const p = join(DIR, "facts.jsonl");
  const rows = jsonl(p);
  const kept = rows.filter((f) => liveFamilies.has(f.family_id));
  report.push("facts.jsonl：" + rows.length + " → " + kept.length);
  if (!CHECK) writeJsonl(p, kept);
}
// 5) 快照索引：去掉 case_ids/claim_ids 引用，丢弃无 case 的臂
{
  const p = join(DIR, "snapshots", "index.json");
  const index = readJson(p) ?? [];
  const kept = [];
  let dropped = 0;
  for (const it of index) {
    const case_ids = (it.case_ids ?? []).filter((c) => !drop.has(c));
    if (!case_ids.length) { dropped += 1; continue; }
    const claim_ids = Array.isArray(it.claim_ids) && Array.isArray(it.case_ids)
      ? (it.claim_ids ?? []).filter((_, i) => !drop.has(it.case_ids[i])) : it.claim_ids;
    kept.push({ ...it, case_ids, claim_ids });
  }
  report.push("snapshots/index.json：臂 " + index.length + " → " + kept.length + "（丢弃 " + dropped + "）");
  if (!CHECK) writeJson(p, kept);
}
// 6) 标注与裁定
{
  let touched = 0;
  const targets = [join(DIR, "evidence-labels.jsonl")];
  const ldir = join(DIR, "labels");
  for (const n of readdirSync(ldir)) if (n.endsWith(".jsonl")) targets.push(join(ldir, n));
  const vdir = join(DIR, "verdicts");
  for (const n of readdirSync(vdir)) if (n.endsWith(".jsonl")) targets.push(join(vdir, n));
  for (const p of targets) {
    const rows = jsonl(p);
    const kept = rows.filter((r) => !drop.has(r.case_id));
    if (kept.length === rows.length) continue;
    touched += rows.length - kept.length;
    if (!CHECK) writeJsonl(p, kept);
  }
  report.push("标注/裁定文件：移除引用 " + touched + " 行");
}
// 7) shards
{
  const sdir = join(DIR, "shards");
  let touched = 0;
  for (const shard of readdirSync(sdir)) {
    const d = join(sdir, shard);
    if (!existsSync(join(d, "gold.jsonl"))) continue;
    for (const name of ["gold.jsonl", "inputs.jsonl"]) {
      const p = join(d, name);
      const rows = jsonl(p);
      const kept = rows.filter((r) => !drop.has(r.case_id));
      if (kept.length !== rows.length) { touched += rows.length - kept.length; if (!CHECK) writeJsonl(p, kept); }
    }
    const qp = join(d, "queries.jsonl");
    if (existsSync(qp)) {
      const rows = jsonl(qp);
      let n = 0;
      const kept = rows.map((q) => {
        if (!Array.isArray(q.case_ids)) return q;
        const keep = q.case_ids.filter((c) => !drop.has(c));
        if (keep.length === q.case_ids.length) return q;
        n += 1;
        return { ...q, case_ids: keep, claim_ids: Array.isArray(q.claim_ids) ? q.claim_ids.filter((_, i) => !drop.has(q.case_ids[i])) : q.claim_ids };
      });
      if (n) { touched += n; if (!CHECK) writeJsonl(qp, kept); }
    }
  }
  report.push("shards/：移除引用 " + touched + " 行");
}
console.log((CHECK ? "[check] " : "") + "下线 case：" + DROPS.join(","));
for (const line of report) console.log("  " + line);
