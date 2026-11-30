// 从 v1 只读重建 Batch 0 的核验裁定（2026-11-30 事故恢复：v2 清单被误覆盖）
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { screenV1Migration } from "../../../../tools/screen-v1-migration.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const V1 = resolve(DIR, "../authored-bocha-v1");
const read = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];

const screening = screenV1Migration(V1, {});
const families = [...(screening.migrate_direct ?? []), ...(screening.migrate_partial ?? [])];
const v2Cases = new Set(read(join(DIR, "inputs.jsonl")).map((r) => r.case_id));
const v1List = read(join(V1, "VERIFICATION-LIST.jsonl"));
const v1Gold = read(join(V1, "gold.jsonl"));
const goldClaim = (caseId, claimId) => (v1Gold.find((g) => g.case_id === caseId)?.candidates ?? []).find((c) => c.claim_id === claimId) ?? null;
const listKey = new Map(v1List.map((r) => [r.case_id + "/" + r.claim_id + "/" + r.snapshot_id, r]));

const verdicts = [];
const overrides = {};
const skipped = [];
for (const fam of families) {
  for (const task of fam.tasks ?? []) {
    if (!task.ready) continue;
    if (!v2Cases.has(task.case_id)) { skipped.push(task.case_id + " 不在 v2 输入内"); continue; }
    const snapshotId = String(task.task_id).split("/")[2];
    const key = task.case_id + "/" + task.claim_id + "/" + snapshotId;
    const row = listKey.get(key);
    if (!row) { skipped.push(key + " 在 v1 清单缺失"); continue; }
    const snippet = row.expected;
    const body = snippet === "abstain" ? "abstain" : snippet;
    verdicts.push({
      case_id: task.case_id, claim_id: task.claim_id, snapshot_id: snapshotId,
      snippet, body,
      gap: row.gap ?? null,
      claim_text: goldClaim(task.case_id, task.claim_id)?.quote ?? row.claim_text ?? null,
      span: goldClaim(task.case_id, task.claim_id)?.span ?? null,
      annotator: "v1-migration", source_task_book: "Batch 0", auto_open_v2: task.auto_open_v2 === true,
    });
  }
}
mkdirSync(join(DIR, "labels"), { recursive: true });
writeFileSync(join(DIR, "verdicts", "b0-v1-migration-verdicts.jsonl"), verdicts.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log("重建裁定 " + verdicts.length + " 条（跳过 " + skipped.length + "）");
const sideOf = new Map();
for (const f of JSON.parse(readFileSync(join(DIR, "FAMILY-SPLIT.json"), "utf8")).families) for (const c of f.cases ?? []) sideOf.set(c, f.side);
const per = {};
for (const v of verdicts) {
  const s = sideOf.get(v.case_id) ?? "dev";
  per[s] = per[s] ?? { true: 0, false: 0, abstain: 0, auto_open: 0, n: 0 };
  per[s][v.snippet] += 1; per[s].n += 1;
  if (v.auto_open_v2) per[s].auto_open += 1;
}
console.log(JSON.stringify(per));
if (skipped.length) console.log("跳过明细：\n  " + skipped.slice(0, 15).join("\n  "));
