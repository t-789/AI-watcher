// F5-4：落实 holdout 复核员的 3 处「应改判」，补对应立场标注并写覆写项。
// 三题均由 tier<=2 材料逐字决定方向，此前清单记为 abstain/abstain。
// 用法：node tools/f5-apply-review-flips.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const inputs = jsonl(join(DIR, "inputs.jsonl"));
const ver = new Map(inputs.map((r) => [r.case_id, createHash("sha256").update(r.case_id + "|" + (r.segments ?? []).map((s) => s.t_ms + ":" + s.text).join("|")).digest("hex").slice(0, 12)]));
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const vl = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));

// 三处改判：期望值 + 立场标注（quote 由程序从材料中逐字取出，不手抄）
const FLIPS = [
  { task: "39YSQ7GA/C3/S-562F328F", snippet: "true", body: "true", suff: "snippet_sufficient", entry: 3, evidence: "search_snippet", stance: "support",
    note: "唯一 tier2 候选 #3（gdqy.gov.cn 市场监管页）摘要逐字给出「GB 23350-2021 限制商品过度包装要求」；断言问的就是该标准的编号，同对象同口径，故 snippet/body 均为 true。" },
  { task: "Q4NAT244/C2/S-CEC7E847", snippet: "false", body: "false", suff: "snippet_sufficient", entry: 1, evidence: "search_snippet", stance: "contradict",
    note: "tier2 IT之家三处摘要逐字「峰值亮度可达 10000 尼特」，断言称 8000 尼特；同一块屏同一指标，故 snippet/body 均为 false（两名盲标在 web_body#1 亦已标 contradict）。" },
  { task: "UZXZGT7S/C2/S-6884D5C4", snippet: "abstain", body: "false", suff: "body_fills_gap", entry: 8, evidence: "web_body", stance: "contradict",
    note: "tier2 新华社英文正文逐字「marked the sixth flight of Ariane 6 and its first launch in the Ariane 64 configuration」＋「completed its maiden flight on July 9, 2024」：首飞不是 64 型（64 型首飞是第 6 次飞行），属性被挪到另一时点，故 body=false；摘要无该句，snippet 仍 abstain。" },
];
const SENT = {
  "39YSQ7GA/C3/S-562F328F": { needle: "GB 23350-2021 限制商品过度包装要求", kind: "snippet" },
  "Q4NAT244/C2/S-CEC7E847": { needle: "峰值亮度可达10000尼特", kind: "snippet" },
  "UZXZGT7S/C2/S-6884D5C4": { needle: "its first launch in the Ariane 64 configuration", kind: "body" },
};

const labelRows = [];
const overrides = [];
for (const f of FLIPS) {
  const t = vl.find((x) => x.task_id === f.task);
  if (!t) { console.error("缺任务：" + f.task); process.exitCode = 1; continue; }
  const snap = JSON.parse(readFileSync(join(DIR, "snapshots", t.snapshot_id + ".json"), "utf8"));
  const cand = (snap.candidates ?? []).find((c) => c.index === f.entry);
  const spec = SENT[f.task];
  let quote = "";
  // 空白无关的逐字切片：在原文里按「去空白后的下标→原文下标」映射取出连续子串，
// 保证 quote 既是原文的真实子串，又能包含跨空格的数字/单位。
  const sliceVerbatim = (raw, needle) => {
    if (raw.includes(needle)) return needle;
    const flat = [];
    const map = [];
    for (let i = 0; i < raw.length; i += 1) { if (!/[\s\u3000]/.test(raw[i])) { flat.push(raw[i]); map.push(i); } }
    const nf = needle.replace(/[\s\u3000]/g, "");
    const at = flat.join("").indexOf(nf);
    if (at < 0) return "";
    return raw.slice(map[at], map[at + nf.length - 1] + 1);
  };
  if (spec.kind === "snippet") {
    const hay = [cand?.title, cand?.snippet, cand?.summary].filter(Boolean).join(" | ");
    quote = sliceVerbatim(hay, spec.needle);
    if (!quote) { console.error("摘要未逐字含断言要素：" + f.task); process.exitCode = 1; continue; }
  } else {
    const rec = lookupFrozenBody(bodies, cand?.url);
    if (!rec?.ok) { console.error("缺冻结正文：" + f.task); process.exitCode = 1; continue; }
    const para = rec.paragraphs.map((p) => (typeof p === "string" ? p : p.text ?? "")).find((x) => x.includes(spec.needle));
    if (!para) { console.error("正文未逐字含决定性句：" + f.task); process.exitCode = 1; continue; }
    const s = para.indexOf(spec.needle);
    quote = para.slice(Math.max(0, s - 40), s + spec.needle.length + 80);
    if (!para.includes(quote)) { console.error("正文切片失败：" + f.task); process.exitCode = 1; continue; }
  }
  labelRows.push({
    label_id: "adjudicator-f5-" + t.case_id + "-" + t.claim_id + "-e" + f.entry + (f.evidence === "web_body" ? "-body" : ""),
    annotator: "adjudicator-f5", case_id: t.case_id, input_version: ver.get(t.case_id) ?? null,
    claim_id: t.claim_id, claim_text: t.claim_text, snapshot_id: t.snapshot_id,
    entry_index: f.entry, evidence: f.evidence, stance: f.stance, quote,
    coverage: ["subject", "time", "metric", "unit"], source_role: "report", independent_group: "f5-review-" + t.case_id,
  });
  overrides.push({ task: f.task, snippet: f.snippet, body: f.body, suff: f.suff, note: f.note });
  console.log((CHECK ? "[check] " : "") + f.task + " → " + f.snippet + "/" + f.body + " (" + f.suff + ") · 补 #" + f.entry + " " + f.evidence + "/" + f.stance);
  console.log("    quote: " + quote.replace(/\s+/g, " ").slice(0, 150));
}
if (CHECK) process.exit(0);

const lp = join(DIR, "labels", "f5-review-labels.jsonl");
const cur = jsonl(lp).filter((r) => !labelRows.some((n) => n.label_id === r.label_id));
writeJsonl(lp, [...cur, ...labelRows]);
console.log("labels/f5-review-labels.jsonl：+" + labelRows.length + " → 共 " + (cur.length + labelRows.length));

const ovp = join(DIR, "verdicts", "verification-overrides.json");
const ov = JSON.parse(readFileSync(ovp, "utf8"));
for (const o of overrides) ov[o.task] = { expected_snippet: o.snippet, expected_body: o.body, body_sufficiency: o.suff, body_mode_note: o.note };
writeFileSync(ovp, JSON.stringify(ov, null, 2) + "\n");
console.log("verification-overrides.json：写入 " + overrides.length + " 项");
