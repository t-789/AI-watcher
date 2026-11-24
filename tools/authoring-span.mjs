// 写作辅助：把一句原文换算成 gold.jsonl 需要的 span（行号 + 码点左闭右开），或反查 span 拼出的原文。
// 用法：
//   node tools/authoring-span.mjs <case_id> --find "原文" [--from L03] [--dir <分片目录>]
//   node tools/authoring-span.mjs <case_id> --span "L03:0-11,L05:0-9" [--dir <分片目录>]
// 只读：不改任何文件。
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const caseId = args.find((a, i) => !a.startsWith("--") && !["--from", "--dir", "--find", "--span"].includes(args[i - 1]));
if (!caseId) { console.error("用法：node tools/authoring-span.mjs <case_id> --find \"原文\" [--from L03] | --span \"L03:0-11\""); process.exit(1); }

let rows = [];
for (const path of [join(DIR, "inputs.jsonl"), ...(existsSync(join(DIR, "../inputs.jsonl")) ? [join(DIR, "../inputs.jsonl")] : [])]) {
  if (!existsSync(path)) continue;
  rows = rows.concat(readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)));
}
const item = rows.find((row) => row.case_id === caseId);
if (!item) { console.error("找不到 case_id：" + caseId + "（目录：" + DIR + "）"); process.exit(1); }
const segs = item.segments.map((seg) => ({ ...seg, chars: Array.from(seg.text) }));
const byId = new Map(segs.map((seg) => [seg.line_id, seg]));
const cps = (text) => Array.from(text);

if (value("--span")) {
  const parts = value("--span").split(",").map((part) => {
    const m = /^(L\d{2,3}):(\d+)-(\d+)$/.exec(part.trim());
    if (!m) { console.error("span 片段格式应为 L03:0-11：" + part); process.exit(1); }
    return { line_id: m[1], start: Number(m[2]), end: Number(m[3]) };
  });
  const spans = parts.map((part) => {
    const seg = byId.get(part.line_id);
    if (!seg) { console.error("没有这一行：" + part.line_id); process.exit(1); }
    if (part.start >= part.end || part.end > seg.chars.length) { console.error("越界：" + part.line_id); process.exit(1); }
    return { ...part, text: seg.chars.slice(part.start, part.end).join("") };
  });
  console.log(JSON.stringify({ span: spans.map(({ line_id, start, end }) => ({ line_id, start, end })), quote: spans.map((s) => s.text).join("") }));
  process.exit(0);
}

const quote = value("--find");
if (!quote) { console.error("需要 --find \"原文\" 或 --span \"L03:0-11\""); process.exit(1); }
const fromIndex = value("--from") ? segs.findIndex((seg) => seg.line_id === value("--from")) : 0;
if (fromIndex < 0) { console.error("--from 指向不存在的行"); process.exit(1); }
const wanted = cps(quote);
const hits = [];
for (let start = fromIndex; start < segs.length; start += 1) {
  // 从第 start 行开始，按行内偏移尝试连续跨行匹配
  const window = segs.slice(start);
  const joined = window.map((seg) => seg.chars.join("")).join("");
  const at = joined.indexOf(wanted.join(""));
  if (at < 0) continue;
  const spans = [];
  let offset = at;
  let remaining = wanted.length;
  for (const seg of window) {
    if (remaining <= 0) break;
    const len = seg.chars.length;
    if (offset >= len) { offset -= len; continue; }
    const take = Math.min(len - offset, remaining);
    spans.push({ line_id: seg.line_id, start: offset, end: offset + take });
    remaining -= take;
    offset = 0;
  }
  hits.push(spans);
  if (hits.length >= 3) break;
}
if (!hits.length) { console.error("在字幕里找不到该原文（逐字匹配，含空行拼接）：" + quote); process.exit(1); }
for (const spans of hits) {
  const before = byId.get(spans[0].line_id);
  console.log(JSON.stringify({ span: spans, quote: quote, at_line: before.line_id }));
}
