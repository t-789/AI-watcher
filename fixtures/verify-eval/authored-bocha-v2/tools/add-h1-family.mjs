// F2c：Source-First 新增 holdout 家族 FAM-H1-IND-PROFIT（2026年1—9月规模以上工业企业财务指标）。
// 依据：已录制快照 S-DDC268A9 与冻结正文（中国新闻社 / 新华社·新华网两组独立报道，正文含摘要未覆盖的分项数值）。
// 只在 shards/h1-holdout 与根账本中新增条目；不重录检索、不改动既有题目。
// 用法：node tools/add-h1-family.mjs [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n");

const SHARD = "h1-holdout";
const FAMILY = "FAM-H1-IND-PROFIT";
const CASE = "H1NDU241"; // case_id 约定：8 位大写字母数字，且不含 I/O
const SNAP = "S-DDC268A9";

const LINES = [
  "这期聊一个很多人忽略的指标 规模以上工业企业的利润",
  "统计局每个月的下旬发一次 十月下旬发的是前三季度的数",
  "先给个总量 一到九月份规模以上工业企业实现利润总额六万零三百三十七点四亿元",
  "同比涨了百分之十五点五 这个增速放在今年算不错的",
  "但利润好看不代表每个环节都好看 得往下拆",
  "我翻的是中新网转载的统计局原稿 分项写得比通稿细",
  "一到九月份 规模以上工业企业实现营业收入106.21万亿元 同比增长百分之六点六",
  "同一段里还给了一个比例 营业收入利润率是百分之五点六八",
  "这两个数放在一起 其实已经说明了成本端的压力",
  "再看九月末的资产负债表 规模以上工业企业资产总计189.10万亿元",
  "所有者权益合计82.49万亿元 比年初是增的",
  "资产负债率是百分之五十六点八 同比还上升了一点",
  "这些分项通稿标题里基本看不到 只能进原文",
  "所以看工业效益 光看利润增速是不够的 得看这三张表",
];
const segments = LINES.map((text, i) => ({ line_id: "L" + String(i + 1).padStart(2, "0"), t_ms: 1400 + i * 3400, text }));
const spanOf = (lineId, quote) => {
  const seg = segments.find((s) => s.line_id === lineId);
  const start = seg.text.indexOf(quote);
  if (start < 0) throw new Error("引文不在该行：" + lineId + " / " + quote);
  return [{ line_id: lineId, start, end: start + quote.length }];
};

const FACT_PARAGRAPH = "1—9月份，规模以上工业企业实现营业收入106.21万亿元，同比增长6.6%；发生营业成本90.30万亿元，增长6.1%；营业收入利润率为5.68%，同比提高0.44个百分点。9月末，规模以上工业企业资产总计199.10万亿元，同比增长6.7%；负债合计116.61万亿元，增长7.4%；所有者权益合计82.49万亿元，增长5.6%；资产负债率为58.6%，同比上升0.4个百分点。";
const fact = {
  family_id: FAMILY,
  domain: "population_economy",
  checked_at: "2026-11-30",
  statement: "2026年1—9月份规模以上工业企业实现营业收入106.21万亿元、营业成本90.30万亿元、营业收入利润率5.68%；9月末资产总计199.10万亿元、负债合计116.61万亿元、所有者权益合计82.49万亿元、资产负债率58.6%",
  truth: true,
  apply_as_of: "2026-10-27 起（统计局 2026 年 1—9 月份数据发布后）",
  source: {
    role: "report",
    publisher: "中国新闻社（中新经纬转载）",
    title: "2026年1-9月份全国规模以上工业企业利润增长15.5%",
    url: "https://www.jwview.com/jingwei/html/10-27/694328.shtml",
    published_at: "2026-10-27",
    quote: FACT_PARAGRAPH,
    locator: "正文第 8—9 段（利润总额与分行业数据之后，营业收入与资产负债段）",
  },
  conditions: {
    subject: "2026 年 1—9 月份全国规模以上工业企业（营业收入、营业成本、营业收入利润率、资产总计、负债合计、所有者权益合计、资产负债率）",
    time: "2026 年 1—9 月；资产类指标为 2026 年 9 月末",
    metric: "累计营业收入 / 累计营业成本 / 营业收入利润率 / 资产总计 / 负债合计 / 所有者权益合计 / 资产负债率",
    unit: "万亿元、%、百分点",
    scope: "全国口径，规模以上工业企业（年主营业务收入 2000 万元及以上）；按可比口径计算",
  },
  acceptable_equivalents: [
    "1—9月份规模以上工业企业营业收入106.21万亿元",
    "1—9月份发生营业成本90.30万亿元",
    "营业收入利润率5.68%",
    "9月末资产总计199.10万亿元",
    "所有者权益合计82.49万亿元",
    "资产负债率58.6%",
  ],
  confusable: [
    { statement: "规模以上工业企业营业收入利润率是5.86%", why: "5.68 与 5.86 数字相邻易写成倒序；同段原文只有 5.68%" },
    { statement: "9月末规模以上工业企业资产负债率是56.8%", why: "58.6 与 56.8 只差数字顺序；原文为 58.6%，同比上升 0.4 个百分点" },
    { statement: "9月末规模以上工业企业资产总计189.10万亿元", why: "199.10 与 189.10 首位数字易混；原文资产总计 199.10 万亿元，负债 116.61 + 权益 82.49 恰为 199.10" },
    { statement: "1—9月份规模以上工业企业实现利润总额60337亿元且营业收入利润率15.5%", why: "15.5% 是利润总额同比增速，不是营业收入利润率；两个百分比在同一篇通稿里相邻出现" },
  ],
  notes: "同一段原文在多家站点逐字相同（中国新闻社两处镜像、新华社／新华网），按 LABELING-CONTRACT §1「同一份通报的多个转载站点必须填同一组名」，本家族独立来源数计为 1，故四个分项均只做 body_fills_gap，不设 auto_open_target；独立反驳题另由 FAM-B3-LAUNCH-MASS/H2CZ5241 的 tier1 官网正文承担。",
};

const CANDIDATES = [
  {
    claim_id: "C1", priority: 1,
    line: "L08", quote: "营业收入利润率是百分之五点六八",
    context: "L06–L07 交代数据来源与营业收入口径，L08 给出营业收入利润率，L09 说明成本端压力",
    subject: "2026 年 1—9 月份规模以上工业企业营业收入利润率",
    time: "2026 年 1—9 月", value: { number: 5.68, unit: "%" },
    conditions: "全国规模以上工业企业口径，累计值；原文「营业收入利润率为5.68%，同比提高0.44个百分点」",
    truth: true, suff: "body_fills_gap", ao: false,
    why: "该比例只在正文分项段落出现，所有候选摘要均只截到利润总额与分行业利润，未出现 5.68",
  },
  {
    claim_id: "C2", priority: 2,
    line: "L11", quote: "所有者权益合计82.49万亿元",
    context: "L10 给出九月末资产总计，L11 给出所有者权益，L12 给出资产负债率",
    subject: "2026 年 9 月末规模以上工业企业所有者权益合计",
    time: "2026 年 9 月末", value: { number: 82.49, unit: "万亿元" },
    conditions: "全国规模以上工业企业口径；原文「所有者权益合计82.49万亿元，增长5.6%」",
    truth: true, suff: "body_fills_gap", ao: false,
    why: "82.49 万亿元只在正文资产负债段出现，摘要未覆盖",
  },
  {
    claim_id: "C3", priority: 3,
    line: "L12", quote: "资产负债率是百分之五十六点八",
    context: "L10–L11 给出资产总计与所有者权益，L12 给出资产负债率",
    subject: "2026 年 9 月末规模以上工业企业资产负债率",
    time: "2026 年 9 月末", value: { number: 56.8, unit: "%" },
    conditions: "原文「资产负债率为58.6%，同比上升0.4个百分点」；本条把 58.6 写成 56.8，属把数值判给另一写法",
    truth: false, suff: "body_fills_gap", ao: false,
    why: "中国新闻社与新华社／新华网均转载同一份统计局通报，按 LABELING-CONTRACT §1 属同一组，只算 1 份独立来源；故不作为 auto_open_target",
  },
  {
    claim_id: "C4", priority: 4,
    line: "L10", quote: "资产总计189.10万亿元",
    context: "L09 收束成本端，L10 转到九月末资产负债表，本行给出资产总计",
    subject: "2026 年 9 月末规模以上工业企业资产总计",
    time: "2026 年 9 月末", value: { number: 189.10, unit: "万亿元" },
    conditions: "原文「资产总计199.10万亿元，同比增长6.7%」；本条把 199.10 写成 189.10",
    truth: false, suff: "body_fills_gap", ao: false,
    why: "同上：两组转载同属一份统计局通报，不构成独立反驳",
  },
];

const goldRow = {
  case_id: CASE, family_id: FAMILY, layer: "natural", main_claim_id: "C1",
  expected_truth: true, must_abstain: false,
  candidates: CANDIDATES.map((c) => ({
    claim_id: c.claim_id, kind: "extract", priority: c.priority,
    span: spanOf(c.line, c.quote), quote: c.quote, context: c.context,
    subject: c.subject, time: c.time, value: c.value,
    conditions: c.conditions, acceptable_splits: [], snapshot_id: SNAP,
    expected_truth: c.truth, must_abstain: false, context_mode: "standard",
    body_sufficiency: c.suff, auto_open_target: c.ao, policy_version_checked: "2026-11-29a",
  })),
  gap: null,
};
const inputRow = { case_id: CASE, phase: "main", title: "工业企业的效益 别只看利润增速", description: "前三季度营收、成本、利润率与九月末资产负债表口径", segments };
// 该 clean_query 已在 b8-dev/Q-10 登记并录制（同指纹不可重复登记），本 case 直接复用同一条查询与快照。
const REUSED_QUERY_ID = "b8-dev/Q-10";
const splitEntry = { family_id: FAMILY, side: "holdout", domain: "population_economy", cases: [CASE], source: "batch-f2c-source-first", note: "2026年1—9月规模以上工业企业财务分项；两组独立来源支撑 auto_open_target" };

console.log((CHECK ? "[check] " : "") + "新增 holdout 家族 " + FAMILY + " · case " + CASE + " · 断言 " + CANDIDATES.length + " 条 · 绑定快照 " + SNAP);
for (const c of CANDIDATES) console.log("  " + c.claim_id + " " + c.quote + " → " + (c.truth ? "true" : "false") + (c.ao ? " [auto_open]" : "") + " · " + c.why);
if (CHECK) process.exit(0);

const sdir = join(DIR, "shards", SHARD);
mkdirSync(sdir, { recursive: true });
writeJsonl(join(sdir, "facts.jsonl"), [fact]);
writeJsonl(join(sdir, "inputs.jsonl"), [inputRow]);
writeJsonl(join(sdir, "gold.jsonl"), [goldRow]);
writeJsonl(join(sdir, "queries.jsonl"), []);
writeJson(join(sdir, "FAMILY-SPLIT.json"), { version: 1, families: [splitEntry] });

const upsert = (file, rows, keyOf) => {
  const p = join(DIR, file);
  const cur = jsonl(p);
  for (const r of rows) {
    const i = cur.findIndex((x) => keyOf(x) === keyOf(r));
    if (i >= 0) cur[i] = r; else cur.push(r);
  }
  writeJsonl(p, cur);
  return cur.length;
};
console.log("facts.jsonl → " + upsert("facts.jsonl", [fact], (r) => r.family_id));
console.log("inputs.jsonl → " + upsert("inputs.jsonl", [inputRow], (r) => r.case_id));
console.log("gold.jsonl → " + upsert("gold.jsonl", [goldRow], (r) => r.case_id));
{
  const qp = join(DIR, "queries.jsonl");
  const rows = jsonl(qp);
  // 清掉旧版脚本写入的重复查询行（同 clean_query 会被指纹闸门拒绝）
  const cleaned = rows.filter((r) => r.fingerprint !== "DUP-MARKER" && !(r.query_id === SHARD + "/Q-01"));
  const q = cleaned.find((r) => r.query_id === REUSED_QUERY_ID);
  if (!q) { console.error("缺已录制查询 " + REUSED_QUERY_ID); process.exit(1); }
  q.case_ids = [...new Set([...(q.case_ids ?? []), CASE])];
  q.claim_ids = [...new Set([...(q.claim_ids ?? []), ...CANDIDATES.map((c) => c.claim_id)])];
  writeJsonl(qp, cleaned);
  console.log("queries.jsonl → 复用 " + REUSED_QUERY_ID + "（case_ids=" + q.case_ids.join(",") + "）");
}

const sp = join(DIR, "FAMILY-SPLIT.json");
const split = readJson(sp);
const idx = (split.families ?? []).findIndex((f) => f.family_id === FAMILY);
if (idx >= 0) split.families[idx] = splitEntry; else split.families.push(splitEntry);
writeJson(sp, split);

const ip = join(DIR, "snapshots", "index.json");
const index = readJson(ip);
const arm = index.find((it) => it.snapshot_id === SNAP);
if (!arm) { console.error("快照索引缺 " + SNAP); process.exit(1); }
arm.case_ids = [...new Set([...(arm.case_ids ?? []), CASE])];
arm.claim_ids = [...new Set([...(arm.claim_ids ?? []), ...CANDIDATES.map((c) => c.claim_id)])];
writeJson(ip, index);
console.log("已绑定快照臂 " + SNAP + " → case_ids=" + arm.case_ids.join(",") + " claim_ids=" + arm.claim_ids.join(","));
