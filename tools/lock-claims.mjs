// 锁定立场阶段的 claim 清单：主断言 + 两名抽取标注者共识的附加事实，并写死每条 claim 的快照绑定。
// 用法：node tools/lock-claims.mjs --batch b4 --a labels/span-a-spans-b4.jsonl --b labels/span-b-spans-b4.jsonl [--per-case 3]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const BATCH = value("--batch", "");
const PER_CASE = Number(value("--per-case", "3"));
const read = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const inputs = read(join(DIR, "inputs.jsonl"));
const gold = read(join(DIR, "gold.jsonl"));
const A = read(resolve(DIR, value("--a", "labels/span-a-spans-" + BATCH + ".jsonl")));
const B = read(resolve(DIR, value("--b", "labels/span-b-spans-" + BATCH + ".jsonl")));
const index = JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8"));
const norm = (t) => String(t ?? "").replace(/\s+/g, "");
const digits = (t) => (String(t).match(/\d+(?:\.\d+)?/g) ?? []).join(",");
const same = (x, y) => {
  const a = norm(x), b = norm(y);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const da = digits(x), db = digits(y);
  return Boolean(da) && da === db && (a.length >= 6 || b.length >= 6);
};
const inBatch = (caseId) => !BATCH || String(caseId).startsWith("BATCH" + BATCH.replace(/^[a-z]/, "") ) || String(caseId).length === 8;

const locked = [];
const missing = [];
for (const input of inputs) {
  const row = gold.find((r) => r.case_id === input.case_id);
  if (!row) continue;
  const aRow = A.find((r) => r.case_id === input.case_id);
  const bRow = B.find((r) => r.case_id === input.case_id);
  if (!aRow && !bRow) continue;
  const main = row.candidates.find((c) => c.claim_id === row.main_claim_id);
  if (!main) continue;
  // 快照绑定：按快照索引里该 case 的主查询快照写死，避免标注者各自猜
  const mainRow = index.find((r) => (r.case_ids ?? []).includes(input.case_id) && (r.purpose ?? "main_claim") === "main_claim");
  const snapshotId = mainRow?.snapshot_id ?? null;
  if (!snapshotId) missing.push(input.case_id);
  const aClaims = (aRow?.claims ?? []).filter((c) => c.kind === "extract");
  const bClaims = (bRow?.claims ?? []).filter((c) => c.kind === "extract");
  const goldExtract = row.candidates.filter((c) => c.kind === "extract");
  const consensus = aClaims.filter((c) => bClaims.some((o) => same(c.claim_text, o.claim_text)) && !goldExtract.some((g) => same(c.claim_text, g.quote)));
  const claims = [{ claim_id: "C1", origin: "gold_main", claim_text: main.quote, claim_span: main.span, snapshot_id: snapshotId }];
  for (const [i, claim] of consensus.slice(0, Math.max(0, PER_CASE - 1)).entries()) {
    claims.push({ claim_id: "C" + (i + 2), origin: "consensus", claim_text: claim.claim_text, claim_span: claim.claim_span, snapshot_id: snapshotId });
  }
  locked.push({ case_id: input.case_id, title: input.title, input_version: aRow?.input_version ?? bRow?.input_version ?? null, claims });
}
const out = join(DIR, "claims-locked-" + (BATCH || "all") + ".json");
writeFileSync(out, JSON.stringify({ created_at: new Date().toISOString(),
  rule: "主断言 + 至多 " + (PER_CASE - 1) + " 条两人共识且金标未列的事实；snapshot_id 由快照索引写死，标注者不再自行猜绑定",
  cases: locked }, null, 2) + "\n");
console.log("锁定 " + locked.length + " 段 · " + locked.reduce((n, c) => n + c.claims.length, 0) + " 条 claim → " + out);
if (missing.length) console.warn("缺少主查询快照的片段（先录制）：" + missing.join("、"));
