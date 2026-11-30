// 校验 body_fills_gap 题是否真的「摘要缺决定性数字、正文含该数字」
// 用法：node tools/check-body-only.mjs [--shard r6-dev]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const SHARD = value("--shard", "");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const bodies = loadFrozenBodies(join(DIR, "bodies"));
const idx = JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8"));
const gold = SHARD ? jsonl(join(DIR, "shards", SHARD, "gold.jsonl")) : jsonl(join(DIR, "gold.jsonl"));
const snapOf = (id) => JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"));
const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
const BIG = { 万: 1e4, 亿: 1e8 };
// 中文数字 → 数值（覆盖「十三点四」「六万八千四百」「二万六千二百九十三」这类口播写法）
function cn2num(s) {
  let total = 0, section = 0, num = 0, dec = "";
  let inDec = false;
  for (const ch of s) {
    if (ch === "点") { inDec = true; continue; }
    if (inDec) { if (ch in DIGITS) dec += DIGITS[ch]; continue; }
    if (ch in DIGITS) { num = num * 10 + DIGITS[ch]; continue; }
    if (ch in UNITS) { section += (num || 1) * UNITS[ch]; num = 0; continue; }
    if (ch in BIG) { total += (section + num) * BIG[ch]; section = 0; num = 0; continue; }
  }
  const val = (total + section + num) + (dec ? Number("0." + dec) : 0);
  return val || null;
}
const nums = (t) => {
  const text = String(t);
  const out = [...text.matchAll(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g)].map((m) => m[1].replace(/,/g, ""));
  for (const m of text.matchAll(/[零〇一二两三四五六七八九十百千万亿点]{2,}/g)) {
    const v = cn2num(m[0]);
    if (v && v >= 10) out.push(String(v));
  }
  return [...new Set(out)];
};

let checked = 0, ok = 0, bad = [];
for (const g of gold) {
  for (const c of g.candidates ?? []) {
    if (c.kind !== "extract" || c.body_sufficiency !== "body_fills_gap") continue;
    const explicit = c.snapshot_id && existsSync(join(DIR, "snapshots", c.snapshot_id + ".json")) ? c.snapshot_id : null;
    const arm = explicit ? { snapshot_id: explicit } : (idx.find((r) => (r.case_ids ?? []).includes(g.case_id) && (r.claim_ids ?? []).includes(c.claim_id))
      ?? idx.find((r) => (r.case_ids ?? []).includes(g.case_id)));
    if (!arm) { bad.push(g.case_id + "/" + c.claim_id + " 无快照臂"); continue; }
    const snap = snapOf(arm.snapshot_id);
    const decisive = nums(c.quote);
    if (!decisive.length) { bad.push(g.case_id + "/" + c.claim_id + " 断言里没有可比对的数字"); continue; }
    checked += 1;
    let inSnippet = false, inBody = false;
    for (const cand of snap.candidates ?? []) {
      const hay = [cand.title, cand.snippet, cand.summary].filter(Boolean).join(" ").replace(/[\s\u3000]/g, "");
      if (decisive.some((n) => hay.includes(n))) inSnippet = true;
      const rec = lookupFrozenBody(bodies, cand.url);
      const bt = rec?.ok ? (rec.paragraphs ?? []).join(" ").replace(/[\s\u3000]/g, "") : "";
      if (decisive.some((n) => bt.includes(n))) inBody = true;
    }
    if (!inBody) { if (c.expected_truth === false) { ok += 1; continue; } bad.push(g.case_id + "/" + c.claim_id + " 决定性数字在冻结正文里也不存在（" + decisive.join(",") + "）"); }
    else if (inSnippet) bad.push(g.case_id + "/" + c.claim_id + " 决定性数字在摘要里已出现（不算 body_fills_gap）：" + decisive.join(","));
    else ok += 1;
  }
}
console.log("body_fills_gap 断言 " + checked + " 条 · 真成立 " + ok + " · 不合格 " + bad.length);
if (bad.length) console.log("  " + bad.join("\n  "));
process.exitCode = bad.length ? 1 : 0;
