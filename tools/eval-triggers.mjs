// 按补查行登记的 trigger 做机械判定：候选数=0，或 trigger 里点名的字符串全部缺席即视为触发。
// 用法：node tools/eval-triggers.mjs --batch b5 [--dir <数据集目录>] [--out <JSON>]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const BATCH = value("--batch", "b5");
const read = (p) => existsSync(join(DIR, p)) ? readFileSync(join(DIR, p), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const queries = read("queries.jsonl").filter((q) => String(q.shard ?? "").startsWith(BATCH));
const index = JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8"));
const snap = (id) => JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"));
const strip = (s) => String(s ?? "").replace(/\s+/g, "");
const out = [];
for (const q of queries.filter((x) => x.purpose === "supplementary")) {
  const mainRow = index.find((r) => (r.case_ids ?? []).some((c) => (q.case_ids ?? []).includes(c)) && (r.purpose ?? "main_claim") === "main_claim");
  if (!mainRow) { out.push({ query_id: q.query_id, case_ids: q.case_ids, fire: true, why: "缺主查询快照" }); continue; }
  const s = snap(mainRow.snapshot_id);
  const cands = s.candidates ?? [];
  const hay = strip(cands.map((c) => [c.title, c.snippet, c.summary].filter(Boolean).join(" ")).join(" "));
  const trigger = String(q.trigger ?? "");
  const strings = [...trigger.matchAll(/[「"'']([^」"'']{2,30})[」"'']/g)].map((m) => strip(m[1])).filter(Boolean);
  const missing = strings.filter((x) => !hay.includes(x));
  const fire = cands.length === 0 || (strings.length > 0 && missing.length === strings.length);
  out.push({ query_id: q.query_id, case_ids: q.case_ids, snapshot: mainRow.snapshot_id, candidates: cands.length,
    strings, missing, fire, trigger: trigger.slice(0, 80) });
}
writeFileSync(join(DIR, "runs", BATCH + "-supplementary-triggers.json"), JSON.stringify(out, null, 2) + "\n");
const fired = out.filter((r) => r.fire);
console.log(BATCH + " 补查登记 " + out.length + " 条 · 触发 " + fired.length + " 条 · 未触发 " + (out.length - fired.length) + " 条");
console.log("触发的 query_id：" + fired.map((r) => r.query_id).join(","));
