// F5-3：修正 r6-dev 家族错绑 + 清理 0 字节遗留文件。
//  RSDL242X（2024 一般公共预算支出/政府性基金收入）→ FAM-B5-METRIC-UNIT
//  RSDC242X（本专科生助学贷款额度调整）→ 新建 dev 家族 FAM-F5-STUDENT-LOAN
// 用法：node tools/f5-rebind.mjs [--check]
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n");

const LOAN_FAMILY = "FAM-F5-STUDENT-LOAN";
const loanFact = {
  family_id: LOAN_FAMILY,
  side: "dev",
  domain: "population_economy",
  checked_at: "2026-11-30",
  statement: "2024 年国家助学贷款政策调整：本专科生每生每年最高贷款额度由 16000 元提高至 20000 元，研究生由 20000 元提高至 25000 元；2024 年共发放贷款约 955 亿元",
  truth: true,
  apply_as_of: "2025-03-26 起（2024 年财政政策执行情况报告口径）",
  source: {
    role: "primary",
    publisher: "中华人民共和国教育部",
    title: "2024年中国财政政策执行情况报告提出 优先保障财政教育投入 支持教育强国建设",
    url: "http://www.moe.gov.cn/jyb_xwfb/s5147/202503/t20250326_1184697.html",
    published_at: "2025-03-26",
    quote: "调整完善国家助学贷款政策，将本专科生、研究生每生每年最高贷款额度由16000元、20000元分别提高至20000元、25000元，2024年共发放贷款约955亿元。",
    locator: "正文第 5 段（教育投入与资助政策段落）",
  },
  conditions: {
    subject: "国家助学贷款每生每年最高贷款额度（本专科生 / 研究生两档）",
    time: "2024 年调整后",
    metric: "每生每年最高贷款额度",
    unit: "元",
    scope: "全国口径；本专科生与研究生分别设档，不可互换",
  },
  acceptable_equivalents: [
    "本专科生每生每年最高贷款额度由16000元提高到20000元",
    "研究生每生每年最高贷款额度由20000元提高到25000元",
    "助学贷款额度本专科20000元、研究生25000元",
  ],
  confusable: [
    { statement: "本专科生每生每年最高贷款额度提高到 25000 元", why: "25000 元是【研究生】档的调整后额度；本专科生档是 20000 元，两档在同一句里并列出现，最容易张冠李戴" },
    { statement: "调整前研究生每生每年最高贷款额度是 16000 元", why: "16000 元是【本专科生】档的调整前额度；研究生调整前是 20000 元" },
    { statement: "助学贷款利率下限调整为 LPR 减 30 个基点", why: "同一轮助学贷款政策里还有利率条款，与额度分属不同指标，混用会把两件事说成一件事" },
  ],
  notes: "该家族由 F5-3 从 FAM-B5-METRIC-UNIT 拆出：原家族的事实卡讲「单位与量纲」，而本卡讲「分档额度调整」，两者口径不同，混在同一 family_id 会让跨组分片与 auto_open 独立性判断失真。",
};

const gaps = { "RSDC242X": LOAN_FAMILY, "RSDL242X": "FAM-B5-METRIC-UNIT" };
const report = [];

// 1) facts
{
  const p = join(DIR, "facts.jsonl");
  const rows = jsonl(p);
  if (!rows.some((f) => f.family_id === LOAN_FAMILY)) { rows.push(loanFact); report.push("facts.jsonl：新增 " + LOAN_FAMILY); }
  if (!CHECK) writeJsonl(p, rows);
}
// 2) gold（根 + shards）
{
  const targets = [join(DIR, "gold.jsonl")];
  for (const s of readdirSync(join(DIR, "shards"))) { const q = join(DIR, "shards", s, "gold.jsonl"); if (existsSync(q)) targets.push(q); }
  for (const p of targets) {
    const rows = jsonl(p);
    let n = 0;
    for (const g of rows) { const want = gaps[g.case_id]; if (want && g.family_id !== want) { g.family_id = want; n += 1; } }
    if (n) { report.push(p.replace(DIR + "/", "") + "：改绑 " + n + " 行"); if (!CHECK) writeJsonl(p, rows); }
  }
}
// 3) FAMILY-SPLIT（根 + shards）
{
  const apply = (p) => {
    const split = readJson(p);
    const fams = split.families ?? [];
    let touched = false;
    const b5 = fams.find((f) => f.family_id === "FAM-B5-METRIC-UNIT");
    const b6 = fams.find((f) => f.family_id === "FAM-B6-DENOMINATOR");
    if (b5) {
      const before = new Set(b5.cases ?? []);
      b5.cases = (b5.cases ?? []).filter((c) => c !== "RSDC242X");
      if (!b5.cases.includes("RSDL242X")) b5.cases.push("RSDL242X");
      if (before.size !== b5.cases.length || !before.has("RSDL242X")) touched = true;
    }
    if (b6) { const before = (b6.cases ?? []).length; b6.cases = (b6.cases ?? []).filter((c) => c !== "RSDL242X"); if (before !== b6.cases.length) touched = true; }
    if (!fams.some((f) => f.family_id === LOAN_FAMILY)) {
      fams.push({ family_id: LOAN_FAMILY, side: "dev", domain: "population_economy", cases: ["RSDC242X"], source: "batch-f5-rebind", note: "F5-3 从 FAM-B5-METRIC-UNIT 拆出：助学贷款分档额度与「单位量纲」不是同一命题" });
      touched = true;
    }
    if (touched) { if (!CHECK) writeJson(p, { ...split, families: fams }); report.push(p.replace(DIR + "/", "") + "：FAMILY-SPLIT 同步"); }
  };
  apply(join(DIR, "FAMILY-SPLIT.json"));
  for (const s of readdirSync(join(DIR, "shards"))) { const q = join(DIR, "shards", s, "FAMILY-SPLIT.json"); if (existsSync(q)) apply(q); }
}
// 4) 清理 0 字节遗留文件
{
  for (const dir of ["labels", "verdicts"]) {
    const d = join(DIR, dir);
    const empty = readdirSync(d).filter((n) => n.endsWith(".jsonl") && statSync(join(d, n)).size === 0);
    for (const n of empty) if (!CHECK) unlinkSync(join(d, n));
    report.push(dir + "/：删除 0 字节文件 " + empty.length);
  }
}
console.log((CHECK ? "[check] " : "") + "F5-3 家族重绑与目录清理");
for (const line of report) console.log("  " + line);
