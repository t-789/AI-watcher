// F5-1：修 8 道泄题 truncated。
//  5 题只改中性 title（input_version 不含 title，故 0 重标）；3 个 dev 案改 segments（input_version 变，须重标）。
// 用法：node tools/f5-fix-truncated.mjs [--check]
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));

const TITLES = {
  Q3HRD242: "前十个月楼市数据里容易看混的几个数",
  Q3HRD247: "新款旗舰手机官网规格页里的续航表",
  Q3HRD24A: "计量规划里这组数字得看清对应口径",
  Q5HRD246: "月度景气度调查问卷里的几个权重与数字",
  Q5HRD248: "机身续航与充电规格表里的两个口径",
  Q3HRD246: "月度工业利润快报里的口径区分",
  Q3HRD24B: "新版语言特性开关与性能表现实测",
};
// 只改 3 个 dev 案；主体/唯一标识移出 ±1 窗口
const SEG = {
  Q3HRD246: { L05: "这个数在快报里列在第一行" },
  Q3HRD249: { L01: "接着说计量这份规划里的家底 社会公用计量标准这块儿涨得快", L04: "还有 6.2 万余项" },
  Q3HRD24B: { L05: "要用的话得单独切换对应的构建版本" },
};
// 主体被移走后，C2 断言自身也不能再点名主体
const CLAIM = {
  Q3HRD249: { C2: { quote: "还有 6.2 万余项", context: "L03–L05 先说数量口径、再给数字，L06 转到国际承认那一项；断言只留数字，主体已在 ±1 之外" } },
};

const applyInputs = (p) => {
  const rows = jsonl(p);
  let nT = 0; let nS = 0;
  for (const r of rows) {
    if (TITLES[r.case_id] && r.title !== TITLES[r.case_id]) { r.title = TITLES[r.case_id]; nT += 1; }
    const edits = SEG[r.case_id];
    if (!edits) continue;
    for (const s of r.segments) if (edits[s.line_id] && s.text !== edits[s.line_id]) { s.text = edits[s.line_id]; nS += 1; }
  }
  if (!CHECK) writeJsonl(p, rows);
  return { nT, nS };
};
const applyGold = (p) => {
  const rows = jsonl(p);
  let n = 0;
  for (const g of rows) {
    const spec = CLAIM[g.case_id];
    if (!spec) continue;
    for (const c of g.candidates ?? []) {
      const s = spec[c.claim_id];
      if (!s) continue;
      const lineId = (c.span ?? [])[0]?.line_id;
      const line = lineId ? SEG[g.case_id]?.[lineId] : null;
      const text = line ?? null;
      if (s.quote) {
        if (!text || !text.includes(s.quote)) throw new Error("引文不在改写后的行内：" + g.case_id + "/" + c.claim_id);
        const start = text.indexOf(s.quote);
        c.span = [{ line_id: lineId, start, end: start + s.quote.length }];
        c.quote = s.quote;
        n += 1;
      }
      if (s.context) c.context = s.context;
    }
  }
  if (!CHECK) writeJsonl(p, rows);
  return n;
};

console.log((CHECK ? "[check] " : "") + "F5-1 改写 8 道 truncated");
const targets = [join(DIR, "inputs.jsonl"), join(DIR, "shards", "b3", "inputs.jsonl"), join(DIR, "shards", "b4-holdout", "inputs.jsonl")];
for (const p of targets) { if (!existsSync(p)) continue; const r = applyInputs(p); if (r.nT || r.nS) console.log("  " + p.replace(DIR + "/", "") + "：title " + r.nT + " · 字幕行 " + r.nS); }
const gtargets = [join(DIR, "gold.jsonl"), join(DIR, "shards", "b3", "gold.jsonl")];
for (const p of gtargets) { if (!existsSync(p)) continue; const n = applyGold(p); if (n) console.log("  " + p.replace(DIR + "/", "") + "：改断言 " + n + " 条"); }
if (!CHECK) {
  const inputs = jsonl(join(DIR, "inputs.jsonl"));
  console.log("  改字幕的 3 案 input_version 已变，须重标：" + Object.keys(SEG).join(","));
  console.log("  仅改标题的 5 案 input_version 不变：Q3HRD242,Q3HRD247,Q3HRD24A,Q5HRD246,Q5HRD248（共 " + inputs.filter((r) => TITLES[r.case_id] && !SEG[r.case_id]).length + " 案）");
}
