// 生成盲标包：只含产品实际接收的输入字段与冻结候选，去掉 gold/facts/queries 与层、家族、真值。
// 用法：node tools/make-blind-bundle.mjs [--dir <数据集目录>] [--out blind/trial] [--phase trial|all]
// 只写目标目录，不读模型、不联网。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const OUT = resolve(process.cwd(), value("--out", join(DIR, "blind", "trial")));
const PHASE = value("--phase", "all");

const jsonl = (path) => !existsSync(path) ? [] : readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const inputs = jsonl(join(DIR, "inputs.jsonl"));
const indexRows = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
if (!inputs.length) { console.error("没有 inputs.jsonl：" + DIR); process.exit(1); }

const ONLY = String(value("--cases", "")).split(",").map((s) => s.trim()).filter(Boolean);
const cases = inputs.filter((row) => (PHASE === "all" || row.phase === PHASE) && (!ONLY.length || ONLY.includes(row.case_id)));
mkdirSync(join(OUT, "snapshots"), { recursive: true });
export function inputVersion(row) {
  return createHash("sha256").update(row.case_id + "|" + row.segments.map((seg) => seg.t_ms + ":" + seg.text).join("|")).digest("hex").slice(0, 12);
}
const lines = cases.map((row) => JSON.stringify({
  case_id: row.case_id, input_version: inputVersion(row), title: row.title, description: row.description,
  segments: row.segments.map((seg) => ({ line_id: seg.line_id, t_ms: seg.t_ms, text: seg.text })),
}));
writeFileSync(join(OUT, "inputs.jsonl"), lines.join("\n") + "\n");

// --inputs-only：只出标题与字幕，用于「先交抽取标注、材料后置」的第一阶段
const INPUTS_ONLY = args.includes("--inputs-only");
const ids = new Set();
if (INPUTS_ONLY) {
  writeFileSync(join(OUT, "INSTRUCTIONS.md"), [
    "# 第一阶段：只读标题与字幕，交抽取标注",
    "",
    "本目录**只有**标题、简介与字幕，没有任何检索材料。你的任务：圈出全部可独立核查的事实断言。",
    "",
    "对每个片段写一行到上级目录 labels/<你的标注者名>-spans.jsonl：",
    JSON.stringify({ case_id: "CASEID", input_version: "从 inputs.jsonl 抄", claims: [{ claim_id: "C1", kind: "extract", claim_text: "逐字原句", claim_span: [{ line_id: "L04", start: 0, end: 11 }], reason: null }] }),
    "",
    "要求：",
    "1. 应抽的标 kind=extract；易误抽但该拒的标 kind=reject 并写一句具体理由（评价/问句/假设/被后文否定的转述/未获背书传闻/无对象残句）。",
    "2. 跨度按行 + Unicode 码点左闭右开，可跨相邻行，不能跳段拼接；多个独立事实分别列，不要合并成一句，也不要因为「模型可能多抽」而删掉合理事实。",
    "3. 该段没有任何可核查事实时写 claims: []。",
    "4. 不联网、不看任何检索材料、不看别人的标注稿。",
  ].join("\n") + "\n");
  console.log("盲标包（仅输入）：" + OUT + " · 片段 " + cases.length);
  process.exit(0);
}
for (const entry of indexRows) if ((entry.case_ids ?? []).some((id) => cases.some((row) => row.case_id === id))) ids.add(entry.snapshot_id);
for (const id of ids) {
  const source = JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8"));
  const trimmed = {
    snapshot_id: source.snapshot_id, query: source.query, clean_query: source.clean_query,
    captured_at: source.captured_at, http_ok: source.http?.ok === true,
    raw_entries: source.raw_entries ?? [], candidates: source.candidates ?? [], dropped: source.dropped ?? [],
  };
  writeFileSync(join(OUT, "snapshots", id + ".json"), JSON.stringify(trimmed, null, 2) + "\n");
}

const sample = JSON.stringify({ label_id: "A-0001", annotator: "blind-a", case_id: "CASEID", claim_text: "你摘出的原句",
  claim_span: [{ line_id: "L04", start: 0, end: 11 }], snapshot_id: "S-XXXX", entry_index: 3, quote: "逐字短引",
  stance: "support", coverage: ["value"], applicability: "对象、时间、口径对应", source_role: "primary",
  original_url: "https://example.org/x", independent_group: "g1", gap: null, note: "" });

writeFileSync(join(OUT, "INSTRUCTIONS.md"), [
  "# 盲标指令（只在本目录工作）",
  "",
  "本目录只有产品实际接收的输入字段（标题、简介、字幕）与冻结检索材料。不要打开上级目录的 gold.jsonl、facts.jsonl、queries.jsonl、review.jsonl、manifest.json，也不要看别人的标注稿。",
  "",
  "## 第一阶段：只看字幕，定应抽跨度",
  "1. 读 inputs.jsonl 的每个片段（只有 case_id、标题、简介、字幕）。",
  "2. 摘出你判为「可独立核查的事实断言」的句子：每条给 claim_text（原句，逐字取自字幕）、claim_span（line_id + 行内 Unicode 码点左闭右开，可跨相邻行；跳段不能拼出新主张），以及你自己的编号 C1、C2…按出现顺序。",
  "3. 判为不该抽的句子也要列出来：kind=reject 加一句具体理由（评价、问句、假设、被后文否定的转述、未获背书的传闻、无对象残句等）。",
  "4. 若整段没有可核查事实，就写 claims: []，并说明理由。",
  "",
  "## 第二阶段：再看冻结材料，标立场",
  "1. 对每一条你摘出的 claim，读快照的 raw_entries、candidates、dropped。",
  "2. 逐条目给 stance：support / contradict / irrelevant / unverifiable；给逐字短引 quote（必须能在该条目的 title/snippet/summary 里找到）。",
  "3. 标 applicability（对象、时间、口径、单位是否对应）、source_role（primary / report / reference）、independent_group（同稿转载、镜像、明确引用的共同原件算同一组）。",
  "4. 若材料不足，明确写出：原句要求什么、当前材料具体少什么、为何也不能反驳。",
  "",
  "## 输出（两种文件，都写到上级目录的 labels/ 下）",
  "1. 抽取稿：<标注者名>-spans.jsonl，一行一个片段：",
  "",
  "   " + JSON.stringify({ case_id: "CASEID", claims: [{ claim_id: "C1", kind: "extract", claim_text: "原句", claim_span: [{ line_id: "L04", start: 0, end: 11 }], reason: null }] }),
  "",
  "2. 立场稿：<标注者名>.jsonl，一行一条：",
  "",
  "   " + sample,
  "",
  "gold_claim_id 不要填（那是审核阶段的对齐动作）。若结论是「材料不足」，snapshot_id 填该 claim 对应的冻结包，entry_index 填 0，gap 写 {decisive_gap, why_not_refutable}。",
  "",
  "## 纪律",
  "- 不看作者答案、不看待测系统输出、不看另一名标注者。",
  "- 不联网检索（唯一允许的材料就是快照）；不调用博查。",
  "- 引文必须逐字出自快照文本，不改写、不补单位。",
].join("\n") + "\n");

console.log("盲标包：" + OUT);
console.log("片段 " + cases.length + " · 快照 " + ids.size);
