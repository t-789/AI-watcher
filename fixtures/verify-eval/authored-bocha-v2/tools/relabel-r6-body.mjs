// F2：补齐 r6 补题漏标的正文级立场标注（RSDA242X / RSDB242X）。
// 原标注只覆盖了 tier3/无正文条目，遗漏了真正给出分区域跨省流动占比的一档原件（国家统计局）。
// 本脚本按裁决结论，从该候选的冻结正文中逐字取出决定性段落作为 quote，不手抄、不改写。
// 用法：node tools/relabel-r6-body.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const gold = jsonl(join(DIR, "gold.jsonl"));
const snapOf = (id) => JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"));

// 裁决表：case/claim → 期望立场 + 决定性段落定位正则
const RULINGS = [
  { case_id: "RSDA242X", claim_id: "C1", stance: "contradict", near: /分区域看，东部地区外出农民工中跨省流动占/, why: "原文西部占44.6%、东北占33.6%，33.6%不属于西部" },
  { case_id: "RSDA242X", claim_id: "C2", stance: "support", near: /分区域看，东部地区外出农民工中跨省流动占/, why: "原文东部地区占13.4%，与断言一致" },
  { case_id: "RSDB242X", claim_id: "C1", stance: "contradict", near: /分区域看，东部地区外出农民工中跨省流动占/, why: "原文中部地区占51.8%，断言称44.6%" },
  { case_id: "RSDB242X", claim_id: "C2", stance: "support", near: /分区域看，东部地区外出农民工中跨省流动占/, why: "原文东北地区占33.6%，与断言一致" },
];

const out = [];
const notes = [];
for (const rule of RULINGS) {
  const g = gold.find((x) => x.case_id === rule.case_id);
  const cand = (g?.candidates ?? []).find((c) => c.claim_id === rule.claim_id && c.kind === "extract");
  if (!cand) { console.error("缺 gold 候选：" + rule.case_id + "/" + rule.claim_id); continue; }
  const snap = snapOf(cand.snapshot_id);
  const claim = { text: cand.quote, kind: "claim", context: null };
  const prev = jsonl(join(DIR, "labels", "r6-body.jsonl")).find((r) => r.case_id === rule.case_id);
  let hit = null;
  for (const c of snap.candidates ?? []) {
    const fs = factSourceFor(c, claim, factSourceCatalog);
    if (fs.tier > 2) continue;
    const rec = lookupFrozenBody(bodies, c.url);
    if (!rec?.ok || !rec.paragraphs?.length) continue;
    const para = rec.paragraphs.map((p) => (typeof p === "string" ? p : p?.text ?? "")).find((t) => rule.near.test(t));
    if (!para) continue;
    hit = { c, fs, para };
    break;
  }
  if (!hit) { console.error("未找到含决定性段落且 tier<=2 的冻结正文：" + rule.case_id + "/" + rule.claim_id); continue; }
  out.push({
    label_id: "r6-body-relabel-" + rule.case_id + "-" + rule.claim_id + "-e" + hit.c.index + "-body",
    annotator: "adjudicator-r6-relabel",
    case_id: rule.case_id,
    input_version: prev?.input_version ?? null,
    claim_id: rule.claim_id,
    claim_text: cand.quote,
    snapshot_id: cand.snapshot_id,
    entry_index: hit.c.index,
    evidence: "web_body",
    stance: rule.stance,
    quote: hit.para.slice(0, 400),
    coverage: ["subject", "time", "metric", "unit"],
    source_role: "primary",
    independent_group: "stats-2024-nm-report",
  });
  notes.push({ task_id: rule.case_id + "/" + rule.claim_id + "/" + cand.snapshot_id, entry: hit.c.index, tier: hit.fs.tier, group: hit.fs.group, url: hit.c.url, stance: rule.stance, why: rule.why });
}
console.log((CHECK ? "[check] " : "") + "补齐正文级立场标注 " + out.length + " 条");
for (const n of notes) console.log("  " + n.task_id + " → #" + n.entry + " tier" + n.tier + " " + n.url + " · " + n.stance + " · " + n.why);
if (CHECK) { console.log("\nquote 预览：\n" + (out[0]?.quote ?? "")); process.exit(0); }
writeFileSync(join(DIR, "labels", "r6-body-relabel.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
writeFileSync(join(DIR, "runs", "f2-r6-body-relabel.json"), JSON.stringify({ note: "F2 补齐 r6 补题漏标的正文级立场标注：quote 逐字取自冻结正文", rows: notes }, null, 2) + "\n");
console.log("已写入 labels/r6-body-relabel.jsonl 与 runs/f2-r6-body-relabel.json");
