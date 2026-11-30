// F5-4：复核员用的单题材料视图（只读）。
// 用法：node tools/f5-audit-dump.mjs <task_id>[,<task_id>...]
// 输出：断言、锁定上下文、期望值、逐候选档位/正文可用性、该题全部立场标注、auto_open 独立性核算。
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const vl = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
const gold = jsonl(join(DIR, "gold.jsonl"));
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const allLabels = [...jsonl(join(DIR, "evidence-labels.jsonl"))];
for (const n of readdirSync(join(DIR, "labels"))) if (n.endsWith(".jsonl")) allLabels.push(...jsonl(join(DIR, "labels", n)));

const ids = process.argv.slice(2).join(",").split(",").map((s) => s.trim()).filter(Boolean);
for (const id of ids) {
  const t = vl.find((x) => x.task_id === id);
  if (!t) { console.log("\n### " + id + " —— 不在 VERIFICATION-LIST"); continue; }
  const snap = JSON.parse(readFileSync(join(DIR, "snapshots", t.snapshot_id + ".json"), "utf8"));
  const g = gold.find((x) => x.case_id === t.case_id);
  const cand = (g?.candidates ?? []).find((c) => c.claim_id === t.claim_id);
  const policyClaim = { text: t.claim_text, kind: "claim", context: t.context ?? null };
  const tiers = (snap.candidates ?? []).map((c) => ({ c, fs: factSourceFor(c, policyClaim, factSourceCatalog) }));
  console.log("\n### " + id + "  [" + t.side + "]");
  console.log("  断言: " + t.claim_text);
  console.log("  期望: snippet=" + t.expected_snippet + " body=" + t.expected_body + " suff=" + t.body_sufficiency + " ctx=" + (t.context_mode ?? "standard") + " auto_open=" + (t.auto_open_target === true));
  console.log("  标题: " + (t.context?.title ?? "") + " · 邻句: " + JSON.stringify((t.context?.neighbours ?? []).slice(0, 3)));
  console.log("  家族: " + (g?.family_id ?? "-") + " · layer=" + (g?.layer ?? "-") + " · 事实: " + String((gold.find((x) => x.case_id === t.case_id), cand?.conditions ?? "")).slice(0, 160));
  console.log("  候选:");
  for (const { c, fs } of tiers) {
    const rec = lookupFrozenBody(bodies, c.url);
    const bodyState = rec ? (rec.ok ? "ok:" + rec.paragraphs.length + "p" : "FAIL:" + (rec.reason ?? "")) : "none";
    console.log("    #" + c.index + " t" + fs.tier + " [" + fs.group + "] body=" + bodyState + " · " + c.url.slice(0, 64));
    console.log("        T: " + String(c.title ?? "").slice(0, 90));
    console.log("        S: " + String(c.snippet ?? "").replace(/\s+/g, " ").slice(0, 220));
  }
  const mine = allLabels.filter((l) => l.case_id === t.case_id && l.claim_id === t.claim_id && String(l.snapshot_id ?? "") === String(t.snapshot_id));
  console.log("  立场标注 " + mine.length + " 条:");
  for (const l of mine.sort((a, b) => (a.entry_index ?? 0) - (b.entry_index ?? 0))) {
    const hit = tiers.find((x) => x.c.index === l.entry_index);
    console.log("    #" + l.entry_index + " t" + (hit ? hit.fs.tier : "?") + " " + String(l.evidence) + "/" + l.stance + " (" + l.annotator + " grp=" + (l.independent_group ?? "-") + ") cov=" + JSON.stringify(l.coverage ?? []) + " | " + String(l.quote ?? "").replace(/\s+/g, " ").slice(0, 180));
  }
  if (t.auto_open_target === true) {
    const contra = mine.filter((l) => l.stance === "contradict");
    const fsT1 = new Set(); const fsT2 = new Set();
    const byAnn = new Map();
    for (const l of contra) {
      const hit = tiers.find((x) => x.c.index === l.entry_index);
      if (!hit || hit.fs.tier > 2) continue;
      if (hit.fs.tier === 1) fsT1.add(hit.fs.group); else fsT2.add(hit.fs.group);
      const ann = String(l.annotator ?? "");
      if (!byAnn.has(ann)) byAnn.set(ann, { t1: new Set(), t2: new Set() });
      const grp = String(l.independent_group ?? "").trim() || hit.fs.group;
      if (hit.fs.tier === 1) byAnn.get(ann).t1.add(grp); else byAnn.get(ann).t2.add(grp);
    }
    const per = [...byAnn.entries()].map(([a, s]) => a + "(t1=" + s.t1.size + ",t2=" + s.t2.size + ")");
    console.log("  独立性核算: fs tier1=" + fsT1.size + " tier2=" + fsT2.size + " · 逐标注员 " + (per.join(" / ") || "无"));
  }
}
