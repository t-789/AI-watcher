// F1a：为正文阶段标注分配独立 label_id（追加 -body 后缀），
// 消除同一 label_id 同时出现在 search_snippet 与 web_body 两个阶段的跨阶段撞车。
// 用法：node tools/fix-label-ids.mjs [--check]
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const BODY_SUFFIX = "-body";
const isBodyFile = (name) => /-body\.jsonl$/.test(name) || name === "r6-body.jsonl" || name === "tp-body-1.jsonl";

const files = readdirSync(join(DIR, "labels")).filter((n) => n.endsWith(".jsonl") && !n.includes("-spans"));
let touched = 0;
const pending = [];
for (const name of files.sort()) {
  const bodyFile = isBodyFile(name);
  const rows = jsonl(join(DIR, "labels", name));
  let changed = 0;
  for (const r of rows) {
    if (!r.label_id) continue;
    if (!bodyFile && r.evidence !== "web_body") continue;
    if (r.label_id.endsWith(BODY_SUFFIX)) continue;
    r.label_id += BODY_SUFFIX;
    changed += 1;
  }
  if (changed) { touched += changed; pending.push({ name, changed, rows }); }
}
console.log((CHECK ? "待改" : "已改") + " 正文阶段 label_id " + touched + " 条，涉及 " + pending.length + " 个文件");
for (const p of pending) console.log("  " + p.name + "：" + p.changed);
if (!CHECK) for (const p of pending) write(join(DIR, "labels", p.name), p.rows);
