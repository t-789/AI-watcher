// 机械派生 body 裁定：交叉核对标注员结论 / 标注失败时兜底。输出含证据段号。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const PKGS = String(value("--pkgs", "r6-dev-body,r6-holdout-body")).split(",").filter(Boolean);
const OUT = value("--out", "derived-r6-body");

const D = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const U = { 十: 10, 百: 100, 千: 1000 };
const B = { 万: 1e4, 亿: 1e8 };
function cn2num(s) {
  let total = 0, sec = 0, num = 0, dec = "", inDec = false;
  for (const ch of s) {
    if (ch === "点") { inDec = true; continue; }
    if (inDec) { if (ch in D) dec += D[ch]; continue; }
    if (ch in D) { num = num * 10 + D[ch]; continue; }
    if (ch in U) { sec += (num || 1) * U[ch]; num = 0; continue; }
    if (ch in B) { total += (sec + num) * B[ch]; sec = 0; num = 0; continue; }
  }
  return (total + sec + num) + (dec ? Number("0." + dec) : 0);
}
const UNITS = "亿元|万元|万人|万张|万个|百分点|%|‰|吨|项|元|台|天|米";
function pairs(text) {
  const s = String(text);
  const out = [];
  const re1 = new RegExp("(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)\\s*(" + UNITS + ")", "g");
  for (const m of s.matchAll(re1)) out.push({ value: Number(m[1].replace(/,/g, "")), unit: m[2] });
  const re2 = new RegExp("([零〇一二两三四五六七八九十百千万亿点]{2,})\\s*(" + UNITS + ")", "g");
  for (const m of s.matchAll(re2)) { const v = cn2num(m[1]); if (v >= 10) out.push({ value: v, unit: m[2] }); }
  for (const m of s.matchAll(/百分之([零〇一二两三四五六七八九十百千万亿点]+)/g)) { const v = cn2num(m[1]); if (v) out.push({ value: v, unit: "%" }); }
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*个?百分点/g)) out.push({ value: Number(m[1]), unit: "百分点" });
  return out;
}
// 中文没有空格，整段连续汉字会被当成一个词；改用 2 字 n-gram 重叠度判断段落是否在讲同一件事
const gramsOf = (text) => {
  const runs = [...String(text).matchAll(/[\u4e00-\u9fff]{2,}/g)].map((m) => m[0]);
  const out = new Set();
  for (const r of runs) for (let i = 0; i + 2 <= r.length; i += 1) out.add(r.slice(i, i + 2));
  return [...out];
};
const related = (text, grams) => grams.filter((g) => text.includes(g)).length >= 2;

const bodies = loadFrozenBodies(join(DIR, "bodies"));
const rows = [];
for (const pkg of PKGS) {
  const tasks = readFileSync(join(DIR, "labels", "packages", pkg, "tasks.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  for (const t of tasks) {
    const want = pairs(t.claim_text);
    const grams = gramsOf(t.claim_text);
    let verdict = "abstain", evidence = null, para = null, url = null;
    for (const c of t.candidates ?? []) {
      if (verdict !== "abstain") break;
      const rec = lookupFrozenBody(bodies, c.url);
      if (!rec?.ok) continue;
      const paras = rec.paragraphs ?? [];
      for (let i = 0; i < paras.length; i += 1) {
        const text = String(paras[i]);
        if (!related(text, grams)) continue;
        const got = pairs(text);
        for (const g of got) {
          const same = want.find((w) => w.unit === g.unit);
          if (!same) continue;
          verdict = Math.abs(same.value - g.value) < 1e-9 ? "true" : "false";
          evidence = text.slice(0, 100); para = i + 1; url = c.url;
          break;
        }
        if (verdict !== "abstain") break;
      }
    }
    rows.push({ case_id: t.case_id, claim_id: t.claim_id, snapshot_id: t.snapshot_id, body: verdict, para, url, evidence, annotator: "derived-rule" });
  }
}
writeFileSync(join(DIR, "verdicts", OUT + "-verdicts.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const dist = rows.reduce((m, r) => { m[r.body] = (m[r.body] ?? 0) + 1; return m; }, {});
console.log("机械派生 " + rows.length + " 题 → " + JSON.stringify(dist));
for (const r of rows) if (r.body !== "abstain") console.log("  " + r.case_id + "/" + r.claim_id + " = " + r.body + " | P" + r.para + " | " + String(r.evidence).slice(0, 70));
