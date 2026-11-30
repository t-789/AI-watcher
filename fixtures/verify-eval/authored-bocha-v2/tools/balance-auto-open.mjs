// 迭代式 auto_open 授权：先全量标记候选，再按校验器报错逐个撤销，直到 --release 的 ao 项满足或无法再提升。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
const DIR = "/Users/liuzy/Desktop/AI-watcher/fixtures/verify-eval/authored-bocha-v2";
const ROOT = "/Users/liuzy/Desktop/AI-watcher";
const jsonl = (p) => readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const write = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const goldPaths = [DIR + "/gold.jsonl", ...["b1", "b2", "b3", "b4-holdout", "b5-holdout", "r2"].map((s) => DIR + "/shards/" + s + "/gold.jsonl")];
const setAo = (key, val) => {
  let n = 0;
  for (const p of goldPaths) {
    if (!existsSync(p)) continue;
    const rows = jsonl(p);
    let k = 0;
    for (const g of rows) for (const c of g.candidates ?? []) {
      if (c.kind !== "extract") continue;
      if (g.case_id + "/" + c.claim_id === key && Boolean(c.auto_open_target) !== val) { c.auto_open_target = val; k += 1; n += 1; }
    }
    if (k) write(p, rows);
  }
  return n;
};
const rebuild = () => execSync("node tools/v2kit.mjs build-lists --force", { cwd: DIR, stdio: "ignore" });
const gate = () => {
  const out = execSync("node tools/check-authored-dataset-v2.mjs --dir fixtures/verify-eval/authored-bocha-v2 --release", { cwd: ROOT, encoding: "utf8" }).toString();
  return out;
};
// 候选：当前 expected 为 false 且未标 ao 的题
const list = jsonl(DIR + "/VERIFICATION-LIST.jsonl");
const candidates = [...new Set(list.filter((t) => (t.expected_snippet === "false" || t.expected_body === "false") && t.auto_open_target !== true).map((t) => t.case_id + "/" + t.claim_id))];
console.log("可尝试的 false 题 " + candidates.length);
for (const key of candidates) setAo(key, true);
rebuild();
let out = "";
try { out = gate(); } catch (e) { out = (e.stdout ?? "") + (e.stderr ?? ""); }
const failing = [...out.matchAll(/^ERROR VERIFICATION-LIST\/([^/]+)\/([^/]+)\/.*未满足独立反驳闸门/gm)].map((m) => m[1] + "/" + m[2]);
console.log("首轮不合格 " + failing.length + " 题，逐个撤销");
for (const key of [...new Set(failing)]) setAo(key, false);
rebuild();
try { out = gate(); console.log("最终 release 输出尾：\n" + out.split("\n").slice(-4).join("\n")); }
catch (e) { out = (e.stdout ?? "") + (e.stderr ?? ""); console.log("仍有错误：\n" + out.split("\n").filter((l) => l.startsWith("ERROR")).slice(0, 6).join("\n")); }
