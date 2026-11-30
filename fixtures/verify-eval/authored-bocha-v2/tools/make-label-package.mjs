// 盲标输入包生成器：只输出白名单字段（断言/锁定上下文/候选摘要/冻结正文引用），绝不带 expected_truth、must_abstain、gap、scoring_only。
// 用法：node tools/make-label-package.mjs --pkg b1 [--out labels/packages/b1]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildLockedInputV2, loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const PKG = value("--pkg", "");
const PHASE = value("--phase", "all"); // snippet | body | all：snippet 阶段不打包 bodies/，从流程上杜绝摘要/正文串读
const OUT_SUFFIX = PHASE === "all" ? "" : "-" + PHASE;
const OUT = resolve(DIR, value("--out", join("labels", "packages", PKG + OUT_SUFFIX)));
if (!PKG) { console.error("缺 --pkg <批次>"); process.exit(1); }

const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const inputs = new Map(jsonl(join(DIR, "inputs.jsonl")).map((r) => [r.case_id, r]));
const gold = jsonl(join(DIR, "gold.jsonl"));
const index = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const snapOf = (id) => JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"));

// 与 tools/check-authored-dataset-v2.mjs 的 inputVersionOf 完全一致：截取前 12 位
const inputVersionOf = (row) => createHash("sha256").update(row.case_id + "|" + (row.segments ?? []).map((s) => s.t_ms + ":" + s.text).join("|")).digest("hex").slice(0, 12);
const shardInputs = jsonl(join(DIR, "shards", PKG, "inputs.jsonl"));
const caseIds = shardInputs.map((r) => r.case_id);
if (!caseIds.length) { console.error("shards/" + PKG + "/inputs.jsonl 为空：Stage B 还没产出字幕"); process.exit(1); }

mkdirSync(OUT, { recursive: true });
const bodyDir = join(OUT, "bodies");
mkdirSync(bodyDir, { recursive: true });
const rows = [];
for (const caseId of caseIds) {
  const caseRowAll = inputs.get(caseId);
  const caseRow = caseRowAll ? { ...caseRowAll, segments_sig: inputVersionOf(caseRowAll) } : null;
  const g = gold.find((r) => r.case_id === caseId);
  if (!caseRow || !g) { console.log("提醒：缺 inputs 或 gold：" + caseId); continue; }
  for (const cand of g.candidates ?? []) {
    if (cand.kind !== "extract") continue;
    let arms = index.filter((it) => (it.case_ids ?? []).includes(caseId) && (it.claim_ids ?? []).includes(cand.claim_id));
    // 新片的候选自带 snapshot_id（尚未进 index 臂）时，直接用它
    if (!arms.length && cand.snapshot_id && existsSync(join(DIR, "snapshots", cand.snapshot_id + ".json"))) {
      arms = [{ snapshot_id: cand.snapshot_id, purpose: "locked", clean_query: null }];
    }
    for (const arm of arms) {
      const snap = snapOf(arm.snapshot_id);
      const claim = {
        claim_id: cand.claim_id,
        claim_text: cand.claim_text ?? cand.quote,
        claim_span: cand.span ?? null,
        context_mode: cand.context_mode ?? "standard",
        resolved_entity: cand.resolved_entity ?? null,
      };
      const built = buildLockedInputV2({ caseRow, claim, snapshot: snap, goldRow: null, contextMode: cand.context_mode ?? "standard", bodies: null });
      const bodyRefs = [];
      if (PHASE !== "snippet") for (const c of snap.candidates ?? []) {
        const rec = lookupFrozenBody(bodies, c.url);
        if (!rec) continue;
        bodyRefs.push(rec.url_sha1);
        writeFileSync(join(bodyDir, rec.url_sha1 + ".json"), JSON.stringify({ url: rec.url, ok: rec.ok, reason: rec.reason ?? null, paragraphs: rec.paragraphs ?? [] }, null, 2) + "\n");
      }
      rows.push({
        task_key: caseId + "/" + cand.claim_id + "/" + arm.snapshot_id,
        input_version: caseRow.segments_sig ?? null,
        case_id: caseId, title: caseRow.title, claim_id: cand.claim_id, claim_text: built.claim_text,
        context_mode: built.context_mode, context: built.context,
        snapshot_id: arm.snapshot_id,
        candidates: (snap.candidates ?? []).map((c) => ({ index: c.index, url: c.url, title: c.title, snippet: c.snippet, summary: c.summary ?? null, date: c.date ?? null })),
        bodies: bodyRefs,
      });
    }
  }
}
const text = rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
const badCtx = rows.filter((r) => {
  const mode = r.context_mode ?? "standard";
  const lines = r.context?.lines ?? [];
  const nb = r.context?.neighbours ?? [];
  if (mode === "truncated") return !Array.isArray(nb) || nb.length === 0;
  return !Array.isArray(lines) || lines.length === 0 || !Array.isArray(nb) || nb.length === 0;
});
// 盲标包**故意**不传 goldRow（防止泄漏），因此这里 gold_linked 必为 false；
// gold_linked 的强制要求只作用于 VERIFICATION-LIST 任务（由 build-lists 用真实 goldRow 生成）。
if (badCtx.length) {
  console.error("打包自检失败：上下文缺失 " + badCtx.length + " 题（示例 " + badCtx.slice(0, 3).map((r) => r.task_key).join(", ") + "）");
  process.exit(3);
}
for (const key of ["expected_truth", "must_abstain", "scoring_only", "gold_linked", "gap"]) {
  if (text.includes('"' + key + '"')) { console.error("泄漏字段：" + key); process.exit(2); }
}
writeFileSync(join(OUT, "tasks.jsonl"), text);
writeFileSync(join(OUT, "README.md"), [
  "# 盲标输入包 " + PKG,
  "",
  "- 白名单字段：锁定断言、上下文（标题 + 字幕窗口）、冻结检索候选标题/摘要、冻结正文（bodies/<url_sha1>.json）。",
  "- 不含 expected_truth、must_abstain、gap、scoring_only、gold_linked，也不含任何标注员输出。",
  "- 任务数：" + rows.length,
].join("\n") + "\n");
console.log("已生成盲标包：" + OUT + " · 任务 " + rows.length + " · 正文文件 " + readdirSync(bodyDir).length);