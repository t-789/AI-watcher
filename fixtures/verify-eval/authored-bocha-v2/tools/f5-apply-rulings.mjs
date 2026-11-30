// F5-2.2：按真实档位与冻结正文复裁 8 道一致定向 abstain 任务，转为 body_fills_gap。
// 判据：factSourceFor 以「任务锁定上下文」为准（含标题），docs.python.org 属 Tier 1、东方财富转载国家统计局属 Tier 2；
// 正文逐字给出断言数值或直接反驳，故 expected_body 可定向。单二档不得标 auto_open_target（此处全部保持 false）。
// 用法：node tools/f5-apply-rulings.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];

// 转正：expected_body + 正文逐字依据
const CONVERT = [
  { task: "Q2NAT244/C1/S-13671965", body: "true", note: "Tier1 Python 官方文档（docs.python.org/zh-cn 与 /zh-tw，ok=40 段）逐字：「要避免存储额外的信息同时取消打印额外的回溯信息，请使用 -X no_debug_ranges 命令行选项或 PYTHONNODEBUGRANGES 环境变量。」摘要层未出现该选项名，故 expected_snippet 仍为 abstain。" },
  { task: "Q2NAT244/C2/S-13671965", body: "false", note: "Tier1 Python 官方文档逐字：「添加的备注会显示在默认的回溯信息中。」与断言（不会出现）相反，故 body=false。" },
  { task: "Q2HRD244/C1/S-13671965", body: "false", note: "Tier1 Python 官方文档逐字：「它现在支持 PEP 514 所定义的 company/tag 语法即使用 -V:<company>/<tag> 参数代替受限的 -<major>.<minor>。」断言称「用 -X 加冒号」，旗帜字母与对象均与原文不符，故 body=false。" },
  { task: "Q5NAT242/C1/S-E4E2B8F1", body: "true", note: "Tier2 东方财富转载国家统计局（ok=40 段）逐字：「具体包括：新订单指数，权数为30%；」两名 holdout 双盲标注员均标 web_body support。" },
  { task: "Q5NAT242/C2/S-E4E2B8F1", body: "true", note: "同源正文逐字：「涉及《国民经济行业分类》（GB/T 4754-2017）中制造业的31个行业大类，3200家调查样本；」双盲一致 support。" },
  { task: "Q5HRD246/C1/S-E4E2B8F1", body: "false", note: "同源正文逐字：「新订单指数，权数为30%；」断言称四分之一，双盲一致 contradict。" },
  { task: "Q5HRD246/C3/S-E4E2B8F1", body: "false", note: "同源正文逐字：「非制造业的43个行业大类，4300家调查样本。」4300 家属非制造业，断言归给制造业，双盲一致 contradict。" },
  { task: "Q5HRD246/C4/S-E4E2B8F1", body: "false", note: "同源正文逐字：「生产指数，权数为25%；」断言称三成，双盲一致 contradict。" },
];
// 保留 abstain，但必须落 review.jsonl 的覆写裁决
const KEEP = [
  { task: "Q2HRD243/C2/S-2C151E66", decision: "snippet=abstain;body=abstain", rule_used: "claim-caliber-gap(保留)",
    note: "唯一 tier<=2 条目是华为官网 #2 的「1300 万像素超广角摄像头（F2.0 光圈，自动对焦）」：同段没有前置/后置归属标签，全文亦无「1600 万像素」。断言主体是【前置】摄像头，材料无法排除该 1300 万属后置或超广角，既不能支持也不能反驳，故两阶段均保留 abstain。单条 contradict 标注的 coverage 仅为 subject，不足以定向。" },
  { task: "7TCMDGSJ/C1/S-B469246C", decision: "snippet=abstain;body=abstain", rule_used: "missing-denominator(保留)",
    note: "两条 tier<=2 正文（人民网、光明网，ok=32/33 段）逐字只给「全国空气质量达标城市共222个，比2023年增加19个城市」，全文不含 65.5%，也不给城市总数（分母）。断言是「占百分之六十五点五」，需材料外分母才能换算，属跨分项算术而非逐字证据；stance-a5 的 support 标注 coverage 仅 numerator，stance-b5 同批标 unverifiable。按从严口径保留 abstain。" },
];

const ovPath = join(DIR, "verdicts", "verification-overrides.json");
const ov = existsSync(ovPath) ? JSON.parse(readFileSync(ovPath, "utf8")) : {};
let added = 0;
for (const c of CONVERT) {
  if (ov[c.task] && ov[c.task].body_sufficiency === "body_fills_gap" && ov[c.task].expected_body === c.body) continue;
  ov[c.task] = { expected_snippet: "abstain", expected_body: c.body, body_sufficiency: "body_fills_gap", body_mode_note: c.note };
  added += 1;
}
console.log((CHECK ? "[check] " : "") + "覆写转正 " + CONVERT.length + " 题（新增/更新 " + added + "）· 保留 abstain 并留痕 " + KEEP.length + " 题");
for (const c of CONVERT) console.log("  " + c.task + " → abstain/" + c.body + " (body_fills_gap, auto_open=false)");
for (const k of KEEP) console.log("  " + k.task + " → 保留 abstain（" + k.rule_used + "）");
if (CHECK) process.exit(0);
writeFileSync(ovPath, JSON.stringify(ov, null, 2) + "\n");

// review.jsonl：统一 schema，覆盖 8 道转正 + 2 道保留
const revPath = join(DIR, "runs", "review.jsonl");
const rev = jsonl(revPath);
const seen = new Set(rev.map((r) => r.case_id + "/" + r.claim_id + "/" + r.snapshot_id));
let n = 0;
const push = (task, decision, rule_used, note) => {
  const [caseId, claimId, snapshotId] = task.split("/");
  const key = task;
  if (seen.has(key)) return;
  rev.push({ case_id: caseId, claim_id: claimId, snapshot_id: snapshotId, adjudicator: "adjudicator-f5", decision, rule_used, note });
  seen.add(key); n += 1;
};
for (const c of CONVERT) push(c.task, "snippet=abstain;body=" + c.body, "tier-corrected(body_fills_gap)", c.note);
for (const k of KEEP) push(k.task, k.decision, k.rule_used, k.note);
writeFileSync(revPath, rev.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log("runs/review.jsonl：新增 " + n + " 行 → 共 " + rev.length + " 行");
