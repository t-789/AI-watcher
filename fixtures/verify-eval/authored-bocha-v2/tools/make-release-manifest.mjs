// 生成 release-v2.json：发布清单 + 关键文件哈希锁（对齐 v1 的 release-v1.json 形态）
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const gold = jsonl(join(DIR, "gold.jsonl"));
const extraction = jsonl(join(DIR, "EXTRACTION-LIST.jsonl"));
const list = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
const snapshots = readdirSync(join(DIR, "snapshots")).filter((n) => n.endsWith(".json") && n !== "index.json").length;
const primary = (t) => (t.body_sufficiency === "body_fills_gap" && ["true", "false"].includes(t.expected_body)) ? t.expected_body : t.expected_snippet;
const side = (t) => t.side ?? "dev";
const count = (rows, pred) => rows.filter(pred).length;

const manifest = {
  version: "authored-bocha-v2",
  date: new Date().toISOString().slice(0, 10),
  policy: "2026-11-29a",
  counts: {
    videos: gold.length,
    families: new Set(gold.map((g) => g.family_id).filter(Boolean)).size,
    dev: count(list, (t) => side(t) === "dev"),
    holdout: count(list, (t) => side(t) === "holdout"),
    extract: extraction.reduce((n, r) => n + (r.extract ?? []).length, 0),
    reject: extraction.reduce((n, r) => n + (r.reject ?? []).length, 0),
    snapshots,
    tasks: list.length,
    correct: count(list, (t) => primary(t) === "true"),
    incorrect: count(list, (t) => primary(t) === "false"),
    must_abstain: count(list, (t) => primary(t) === "abstain"),
    pending: count(list, (t) => primary(t) === "pending"),
    auto_open_target: count(list, (t) => t.auto_open_target === true),
    body_fills_gap: count(list, (t) => t.body_sufficiency === "body_fills_gap"),
    insufficient_even_with_body: count(list, (t) => t.body_sufficiency === "insufficient_even_with_body"),
    truncated: count(list, (t) => t.context_mode === "truncated"),
  },
  sha256: {},
};
const files = ["facts.jsonl", "queries.jsonl", "inputs.jsonl", "gold.jsonl", "FAMILY-SPLIT.json", "EXTRACTION-LIST.jsonl", "VERIFICATION-LIST.jsonl", "evidence-labels.jsonl", "snapshots/index.json"];
for (const f of files) if (existsSync(join(DIR, f))) manifest.sha256[f] = sha256(readFileSync(join(DIR, f)));
for (const d of ["verdicts", "runs", "labels"]) {
  const dir = join(DIR, d);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (!/\.(jsonl|json)$/.test(name)) continue;
    if (name.endsWith("-spans.jsonl")) continue;
    manifest.sha256[relative(DIR, p)] = sha256(readFileSync(p));
  }
}
writeFileSync(join(DIR, "release-v2.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("release-v2.json 已生成：" + JSON.stringify(manifest.counts));
