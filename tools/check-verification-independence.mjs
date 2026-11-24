// 核验入口对账（离线，不调用 LLM）：
// 用与正式回放同一个构造器（tools/lib/locked-input.mjs）重建每条发布任务应送入核验器的输入，
// 与 VERIFICATION-LIST 里存的原句、必要上下文、限定、有序候选哈希、输入哈希逐项比对；
// 另把回放器导出的实跑输入（runs/verification-inputs.json）一并按完整 task_id 对齐。
// 用法：node tools/check-verification-independence.mjs [--dir <数据集目录>]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLockedInput } from "./lib/locked-input.mjs";

const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
void dirname; void fileURLToPath;
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const read = (p) => existsSync(join(DIR, p)) ? readFileSync(join(DIR, p), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const inputs = read("inputs.jsonl");
const gold = read("gold.jsonl");
const list = read("VERIFICATION-LIST.jsonl");
const snapshotOf = (id) => existsSync(join(DIR, "snapshots", id + ".json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8")) : null;
const locked = readdirSync(join(DIR)).filter((n) => /^claims-locked-.+\.json$/.test(n)).sort()
  .flatMap((n) => JSON.parse(readFileSync(join(DIR, n), "utf8")).cases ?? []);
const lockedClaims = new Map();
for (const one of locked) for (const claim of one.claims ?? []) lockedClaims.set(one.case_id + "/" + claim.claim_id, claim);
const dumpPath = join(DIR, "runs", "verification-inputs.json");
const dump = existsSync(dumpPath) ? JSON.parse(readFileSync(dumpPath, "utf8")) : [];

const rows = [];
for (const task of list) {
  const caseRow = inputs.find((i) => i.case_id === task.case_id) ?? null;
  const goldRow = gold.find((g) => g.case_id === task.case_id) ?? null;
  // 有锁定清单就用锁定断言；早期批没有锁定，用金标候选（按原句+跨度关联）重建同一份 claim
  const fromGold = (goldRow?.candidates ?? []).find((c) => c.kind === "extract" && c.quote.replace(/[s　]/g, "") === String(task.claim_text).replace(/[s　]/g, ""));
  const claim = lockedClaims.get(task.case_id + "/" + task.claim_id)
    ?? (fromGold ? { claim_id: fromGold.claim_id, claim_text: task.claim_text, claim_span: fromGold.span ?? [] } : { claim_id: task.claim_id, claim_text: task.claim_text, claim_span: [] });
  const snapshot = task.snapshot_id ? snapshotOf(task.snapshot_id) : null;
  const built = buildLockedInput({ caseRow, claim, snapshot, goldRow });
  rows.push({
    task_id: task.task_id, expected: task.expected, expected_source: task.expected_source,
    published_claim: task.claim_text, rebuilt_claim: built.claim_text,
    claim_same: built.claim_text === task.claim_text,
    context_same: JSON.stringify(built.context ?? null) === JSON.stringify(task.context ?? null),
    qualifiers_same: JSON.stringify(built.qualifiers ?? null) === JSON.stringify(task.qualifiers ?? null),
    candidates_same: built.ordered_hash === task.snapshot_hash,
    input_hash_same: built.input_hash === task.input_hash,
    dumped: dump.some((d) => d.case_id === task.case_id && d.claim_id === task.claim_id && d.snapshot_id === task.snapshot_id),
    has_lock: lockedClaims.has(task.case_id + "/" + task.claim_id),
  });
}
const sum = (key) => rows.filter((r) => r[key]).length;
const groupTally = (group) => {
  const list2 = rows.filter((r) => r.expected === group);
  return { tasks: list2.length, claim: list2.filter((r) => r.claim_same).length, context: list2.filter((r) => r.context_same).length,
    qualifiers: list2.filter((r) => r.qualifiers_same).length, candidates: list2.filter((r) => r.candidates_same).length,
    input_hash: list2.filter((r) => r.input_hash_same).length };
};
const lines = ["核验入口对账（离线，未调用 LLM）", "发布任务 " + rows.length + " 条；其中可用锁定题重建 " + rows.filter((r) => r.has_lock).length + " 条"];
for (const group of ["true", "false", "abstain", "pending"]) {
  const t = groupTally(group);
  if (!t.tasks) continue;
  lines.push("  " + group.padEnd(8) + " 任务 " + String(t.tasks).padStart(3) + " · 原句一致 " + t.claim + " · 上下文一致 " + t.context + " · 限定一致 " + t.qualifiers + " · 有序候选一致 " + t.candidates + " · 输入哈希一致 " + t.input_hash);
}
lines.push("");
lines.push("回放导出覆盖：" + sum("dumped") + "/" + rows.length + " 条发布任务在 runs/verification-inputs.json 里有对应记录");
const bad = rows.filter((r) => !r.claim_same || !r.context_same || !r.qualifiers_same || !r.candidates_same || !r.input_hash_same);
lines.push(bad.length ? "不一致 " + bad.length + " 条：" : "全部一致：原句、上下文、限定、有序候选与输入哈希五项在每条发布任务上都对得上。");
for (const r of bad.slice(0, 10)) lines.push("  " + r.task_id + " claim=" + r.claim_same + " ctx=" + r.context_same + " qual=" + r.qualifiers_same + " cands=" + r.candidates_same + " hash=" + r.input_hash_same);
const notDumped = rows.filter((r) => !r.dumped && r.has_lock).map((r) => r.task_id);
if (notDumped.length) lines.push("未被回放导出覆盖的锁定任务（" + notDumped.length + " 条，需在实际评分入口跑一次）：" + notDumped.slice(0, 8).join(", "));
console.log(lines.join("\n"));
writeFileSync(join(DIR, "runs", "verification-independence.json"), JSON.stringify({ rows, summary: { true: groupTally("true"), false: groupTally("false"), abstain: groupTally("abstain"), pending: groupTally("pending") } }, null, 2) + "\n");
