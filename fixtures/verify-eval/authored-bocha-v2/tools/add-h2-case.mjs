// F2c-2：在既有 holdout 家族 FAM-B3-LAUNCH-MASS 下新增 case H2CZ5241，
// 用国家航天局官网（tier1）冻结正文中摘要未覆盖的两项参数，产出两道 body_fills_gap + auto_open_target。
// 单一一档来源即可满足独立反驳闸门（fsTier1 >= 1 且逐标注员 tier1 >= 1），避免用同一份通报的多个转载站点冒充独立票。
// 用法：node tools/add-h2-case.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n");

const FAMILY = "FAM-B3-LAUNCH-MASS";
const CASE = "H2CZ5241";
const SNAP = "S-C35469F7";

const LINES = [
  "长征五号这型火箭 参数表每次看都能翻出新东西",
  "今天不聊运力 聊两个平时不太被提起的细节",
  "第一个是推进剂 也就是液氢液氧和煤油这些东西",
  "贮箱里推进剂的量占火箭总体重的七成左右",
  "换句话说起飞重量里大部分是燃料 结构反而是少数",
  "第二个细节在上面级 芯二级用的那台氢氧发动机",
  "芯二级的真空推力是12吨 走的是膨胀循环",
  "这两个数在通稿里基本看不到 都得翻官网的技术介绍",
  "所以说火箭厉害不厉害 往往看的是这些细枝末节",
];
const segments = LINES.map((text, i) => ({ line_id: "L" + String(i + 1).padStart(2, "0"), t_ms: 1500 + i * 3600, text }));
const spanOf = (lineId, quote) => {
  const seg = segments.find((s) => s.line_id === lineId);
  const start = seg.text.indexOf(quote);
  if (start < 0) throw new Error("引文不在该行：" + lineId + " / " + quote);
  return [{ line_id: lineId, start, end: start + quote.length }];
};

const CLAIMS = [
  {
    claim_id: "C1", line: "L04", quote: "贮箱里推进剂的量占火箭总体重的七成左右",
    context: "L03–L04 交代推进剂构成并给出占比，L05 用燃料占比作解释",
    subject: "长征五号贮箱内推进剂量占火箭总体重的比例",
    time: "现役长征五号基本构型（国家航天局技术介绍口径）", value: { number: 70, unit: "%" },
    conditions: "原文「长五贮箱内推进剂(液氢、液氧和煤油)量占火箭总体重的90%多」；本条把 90% 多写成七成",
    why: "90% 多只在官网正文出现，摘要与标题均未覆盖该占比",
  },
  {
    claim_id: "C2", line: "L07", quote: "芯二级的真空推力是12吨",
    context: "L06 引出芯二级氢氧发动机，L07 给出真空推力，L08 说明这些数在通稿里看不到",
    subject: "长征五号芯二级氢氧发动机的真空推力",
    time: "现役长征五号基本构型（国家航天局技术介绍口径）", value: { number: 12, unit: "吨" },
    conditions: "原文「芯二级配置真空推力8.83吨的YF-75D新型膨胀循环氢氧发动机」；本条把 8.83 吨写成 12 吨",
    why: "8.83 吨与「真空推力」在全部摘要中 0 命中，只在官网正文出现",
  },
];

const goldRow = {
  case_id: CASE, family_id: FAMILY, layer: "natural", main_claim_id: "C1",
  expected_truth: false, must_abstain: false,
  candidates: CLAIMS.map((c, i) => ({
    claim_id: c.claim_id, kind: "extract", priority: i + 1,
    span: spanOf(c.line, c.quote), quote: c.quote, context: c.context,
    subject: c.subject, time: c.time, value: c.value, conditions: c.conditions,
    acceptable_splits: [], snapshot_id: SNAP,
    expected_truth: false, must_abstain: false, context_mode: "standard",
    body_sufficiency: "body_fills_gap", auto_open_target: true, policy_version_checked: "2026-11-29a",
  })),
  gap: null,
};
const inputRow = {
  case_id: CASE, phase: "main", title: "长征五号的两个细节参数", description: "推进剂占比与芯二级真空推力的官网口径",
  segments,
};
console.log((CHECK ? "[check] " : "") + "在 " + FAMILY + " 下新增 holdout case " + CASE + " · 断言 " + CLAIMS.length + " 条（均 body_fills_gap + auto_open_target，tier1 单一来源反驳）");
for (const c of CLAIMS) console.log("  " + c.claim_id + " " + c.quote + " · " + c.why);
if (CHECK) process.exit(0);

const upsert = (file, rows, keyOf) => {
  const p = join(DIR, file);
  const cur = jsonl(p);
  for (const r of rows) { const i = cur.findIndex((x) => keyOf(x) === keyOf(r)); if (i >= 0) cur[i] = r; else cur.push(r); }
  writeJsonl(p, cur);
  return cur.length;
};
console.log("inputs.jsonl → " + upsert("inputs.jsonl", [inputRow], (r) => r.case_id));
console.log("gold.jsonl → " + upsert("gold.jsonl", [goldRow], (r) => r.case_id));

const sp = join(DIR, "FAMILY-SPLIT.json");
const split = readJson(sp);
const fam = (split.families ?? []).find((f) => f.family_id === FAMILY);
if (!fam) { console.error("缺家族 " + FAMILY); process.exit(1); }
if (!(fam.cases ?? []).includes(CASE)) fam.cases.push(CASE);
writeJson(sp, split);
console.log("FAMILY-SPLIT：" + FAMILY + " cases → " + fam.cases.join(","));

const ip = join(DIR, "snapshots", "index.json");
const index = readJson(ip);
const arm = index.find((it) => it.snapshot_id === SNAP);
if (!arm) { console.error("快照索引缺 " + SNAP); process.exit(1); }
arm.case_ids = [...new Set([...(arm.case_ids ?? []), CASE])];
arm.claim_ids = [...new Set([...(arm.claim_ids ?? []), ...CLAIMS.map((c) => c.claim_id)])];
writeJson(ip, index);
console.log("已绑定 " + SNAP + " → case_ids=" + arm.case_ids.join(",") + " claim_ids=" + arm.claim_ids.join(","));
