// 修复：标注引文若落在三档候选的正文上，改挂到同样含该引文的 tier<=2 候选；source_role 空值补 reference。
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const jsonl = (p) => readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const list = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
const taskOf = new Map(list.map((t) => [t.case_id + "/" + t.claim_id, t]));
const snapCache = new Map();
const snapOf = (id) => { if (!snapCache.has(id)) snapCache.set(id, JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"))); return snapCache.get(id); };

let remapped = 0, roleFixed = 0, dropped = 0;
for (const name of readdirSync(join(DIR, "labels"))) {
  if (!name.endsWith(".jsonl")) continue;
  const p = join(DIR, "labels", name);
  const rows = jsonl(p);
  let changed = false;
  const kept = [];
  for (const r of rows) {
    if (r.source_role === null || r.source_role === undefined) { r.source_role = "reference"; roleFixed += 1; changed = true; }
    if (!r.snapshot_id || !r.quote) { kept.push(r); continue; }
    const snap = snapOf(r.snapshot_id);
    const task = taskOf.get(r.case_id + "/" + r.claim_id);
    const claim = { text: task?.claim_text ?? r.claim_text, kind: "claim", context: task?.context ?? null };
    const cands = snap.candidates ?? [];
    const cur = cands.find((c) => c.index === r.entry_index);
    const tierOf = (c) => factSourceFor(c, claim, factSourceCatalog).tier;
    if (cur && tierOf(cur) <= 2) { kept.push(r); continue; }
    // 找同样含该引文且 tier<=2 的候选
    const alt = cands.find((c) => {
      if (tierOf(c) > 2) return false;
      const rec = lookupFrozenBody(bodies, c.url);
      const text = rec?.ok ? (rec.paragraphs ?? []).join("\n") : "";
      const hay = [c.title, c.snippet, c.summary, text].filter(Boolean).join("\n");
      return hay.includes(r.quote);
    });
    if (alt) { r.entry_index = alt.index; remapped += 1; changed = true; kept.push(r); }
    else { dropped += 1; changed = true; }
  }
  if (changed) write(p, kept);
}
console.log("重挂到 tier<=2 候选 " + remapped + " · 补 source_role " + roleFixed + " · 无法重挂而删除 " + dropped);
