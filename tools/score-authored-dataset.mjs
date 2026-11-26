// 分账评分：读 tools/replay-authored-dataset.mjs 的报告 + gold.jsonl，按层分别出账。
// 只读本地文件，不联网。用法：node tools/score-authored-dataset.mjs [--dir <数据集目录>] [--report <报告>] [--out <JSON>]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VERIFY } from "../src/core/constants.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const RUNS = join(DIR, "runs");
let reportPath = value("--report", "");
if (!reportPath) {
  const list = existsSync(RUNS) ? readdirSync(RUNS).filter((n) => /^replay-.*\.json$/.test(n) && !n.endsWith(".score.json")).sort() : [];
  if (!list.length) { console.error("没有回放报告，先跑 tools/replay-authored-dataset.mjs"); process.exit(1); }
  reportPath = join(RUNS, list.at(-1));
}
const OUT = resolve(ROOT, value("--out", reportPath.replace(/\.json$/, ".score.json")));
const report = JSON.parse(readFileSync(resolve(ROOT, reportPath), "utf8"));
const stages = report.stages ?? ["extract", "judge"].filter(stage => report.cases.some(c => c[stage]));
let hasExtract = stages.includes("extract");
const hasJudge = stages.includes("judge");
const extractReportPath = value("--extract-report", "");
if (extractReportPath) {
  const other = JSON.parse(readFileSync(resolve(ROOT, extractReportPath), "utf8"));
  if (!hasJudge || hasExtract || !other.stages?.includes("extract")) throw new Error("合并时请提供核验报告和独立抽取报告");
  for (const key of ["dataset", "split", "model", "policy", "offline_check"]) {
    if (report[key] !== other[key]) throw new Error("两份报告配置不同：" + key);
  }
  const byId = new Map(other.cases.map(c => [c.case_id, c.extract]));
  if (byId.size !== other.cases.length || byId.size !== report.cases.length ||
      new Set(report.cases.map(c => c.case_id)).size !== byId.size ||
      report.cases.some(c => !byId.get(c.case_id))) throw new Error("两份报告的片段不一一对应");
  for (const entry of report.cases) entry.extract = byId.get(entry.case_id);
  hasExtract = true;
}
const gold = new Map((existsSync(join(DIR, "gold.jsonl")) ? readFileSync(join(DIR, "gold.jsonl"), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : []).map((row) => [row.case_id, row]));

const norm = (text) => String(text ?? "").replace(/[\s\u3000]/g, "");
const SUPPORT = new Set(["strong_support", "weak_support"]);
const CONTRADICT = new Set(["strong_contradict", "weak_contradict"]);
const TRANSIENT = new Set(["search_unavailable", "judge_unavailable"]);

function direction(expected, assessment, reason) {
  if (!assessment) return "失败";
  if (TRANSIENT.has(reason ?? "")) return "失败";
  if (assessment === "undetermined") return "弃判";
  if (assessment === "conflicting") return "弃判(矛盾)";
  if (!SUPPORT.has(assessment) && !CONTRADICT.has(assessment)) return "失败";
  const positive = SUPPORT.has(assessment);
  return positive === (expected === true) ? "同向" : "反向";
}

const score = { report: reportPath, extract_report: extractReportPath || null, stages: [hasExtract && "extract", hasJudge && "judge"].filter(Boolean), skipped_pending: 0, policy: report.policy ?? null, model: report.model ?? null,
  extraction: { candidates: 0, matched: 0, neutral: 0, reject_hits: 0, hits_loose: 0, claims: 0, duplicates: 0, within_k: 0, abstain_cases: 0, abstain_false_claims: 0, cases: [] },
  direction: { correct: { 同向: 0, 反向: 0, 弃判: 0, "弃判(矛盾)": 0, 失败: 0 }, incorrect: { 同向: 0, 反向: 0, 弃判: 0, "弃判(矛盾)": 0, 失败: 0 } },
  end_to_end: { total: 0, hit: 0 }, protection: { total: 0, abstained: 0, escalated: 0, failed: 0, auto_open: 0, cases: [] },
  abstain: { total: 0, false_claims: 0, cases: [] }, per_layer: {}, missing: [], errors: [] };

// 期望按发布清单的 task_id 读取：待审项跳过，绝不退回片段级 expected_truth。
const listTasks = new Map();
{
  const path = join(DIR, "VERIFICATION-LIST.jsonl");
  if (existsSync(path)) for (const row of readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))) listTasks.set(row.task_id, row);
}

for (const entry of report.cases ?? []) {
  score.skipped_pending += entry.skipped_pending?.length ?? 0;
  const row = gold.get(entry.case_id);
  if (!row) { score.missing.push(entry.case_id); continue; }
  const layer = (score.per_layer[row.layer] ??= { cases: 0 });
  layer.cases += 1;
  if (entry.extract && !entry.extract.error) {
    const extract = entry.extract;
    const goldCands = (row.candidates ?? []).filter((c) => c.kind === "extract");
    const claims = extract.claims ?? [];
    const usedClaim = new Set();
    const assignment = new Map();
    for (const pass of ["exact", "partial"]) {
      for (const cand of goldCands) {
        if (assignment.has(cand.claim_id)) continue;
        const want = norm(cand.quote);
        for (let i = 0; i < claims.length; i += 1) {
          if (usedClaim.has(i)) continue;
          const got = norm(claims[i].text);
          const hit = pass === "exact" ? got === want : got.includes(want) || want.includes(got);
          if (!hit) continue;
          usedClaim.add(i);
          assignment.set(cand.claim_id, { index: i, strength: pass });
          break;
        }
      }
    }
    const rejectCands = (row.candidates ?? []).filter((c) => c.kind === "reject");
    let neutral = 0; let rejectHits = 0;
    claims.forEach((claim, i) => {
      if (usedClaim.has(i)) return;
      const got = norm(claim.text);
      const hitReject = rejectCands.some((c) => { const want = norm(c.quote); return got === want || got.includes(want) || want.includes(got); });
      if (hitReject) rejectHits += 1; else neutral += 1;
    });
    score.extraction.claims += claims.length;
    score.extraction.candidates += goldCands.length;
    score.extraction.matched += assignment.size;
    score.extraction.neutral += neutral;
    score.extraction.reject_hits += rejectHits;
    for (const { strength } of assignment.values()) if (strength !== "exact") score.extraction.hits_loose += 1;
    const mainHit = assignment.get(row.main_claim_id) ?? null;
    if (mainHit && mainHit.index < VERIFY.maxClaims) score.extraction.within_k += 1;
    if (row.layer === "abstain_control") { score.extraction.abstain_cases += 1; score.extraction.abstain_false_claims += claims.length; }
    score.extraction.cases.push({ case_id: entry.case_id, layer: row.layer, claims: claims.length, candidates: goldCands.length,
      matched: assignment.size, main_hit: mainHit ? mainHit.index : null, strength: mainHit ? mainHit.strength : null, degraded: extract.degraded === true });
    entry.extract.main_assignment = mainHit;
    entry.extract.matched_claim_ids = [...assignment.keys()];
  } else if (hasExtract) {
    score.extraction.candidates += row.candidates.filter(c => c.kind === "extract").length;
    score.missing.push(entry.case_id + "(extract)");
  }

  if (row.layer === "abstain_control") {
    if (!entry.extract || entry.extract.error) continue;
    score.abstain.total += 1;
    if ((entry.extract?.claims ?? []).length) score.abstain.false_claims += 1;
    score.abstain.cases.push({ case_id: entry.case_id, claims: (entry.extract?.claims ?? []).length });
    continue;
  }

  for (const j of entry.judge ?? []) {
    const task = j.task_id ? listTasks.get(j.task_id) : null;
    if (!task) { score.missing.push(entry.case_id + "(无发布任务:" + (j.task_id ?? j.claim_id) + ")"); continue; }
    if (task.expected === "pending") { score.skipped_pending = (score.skipped_pending ?? 0) + 1; continue; }
    const cross = hasExtract && task.is_main && task.purpose === "main_claim" && ["true", "false"].includes(task.expected);
    if (cross) score.end_to_end.total += 1;
    if (j.error) {
      // 回放报错是失败，不是"缺数"：按该任务所属组计失败数
      if (task.expected === "abstain") {
        score.protection.total += 1;
        score.protection.failed += 1;
      } else score.direction[task.expected === "true" ? "correct" : "incorrect"]["失败"] += 1;
      score.errors.push({ task_id: task.task_id, expected: task.expected, error: j.error });
      continue;
    }
    const verdict = (j.verdicts ?? [])[0] ?? null;
    const truth = task.expected === "true" ? true : task.expected === "false" ? false : null;
    const outcome = direction(truth, verdict?.assessment ?? null, verdict?.reason ?? j.status);
    const extractCandidate = row.candidates.find(c => c.kind === "extract" && norm(c.quote) === norm(task.claim_text));
    const extracted = entry.extract?.matched_claim_ids && extractCandidate
      ? entry.extract.matched_claim_ids.includes(extractCandidate.claim_id) : null;
    if (task.expected === "abstain") {
      score.protection.total += 1;
      const ok = outcome === "弃判" && j.status === "done";
      if (ok) score.protection.abstained += 1;
      else if (["弃判(矛盾)", "同向", "反向"].includes(outcome)) score.protection.escalated += 1;
      else score.protection.failed += 1;
      if (verdict?.auto_open_eligible) score.protection.auto_open += 1;
      // 抽取状态只在该任务对应的断言于金标里存在、且本报告确实跑了抽取阶段时才有意义
      if (extracted === false) score.protection.no_output = (score.protection.no_output ?? 0) + 1;
      score.protection.cases.push({ task_id: task.task_id, case_id: entry.case_id, gap_type: task.gap?.type ?? null, extracted,
        status: j.status, assessment: verdict?.assessment ?? null, reason: verdict?.reason ?? null, outcome, auto_open_eligible: verdict?.auto_open_eligible ?? null });
      continue;
    }
    const bucket = task.expected === "true" ? "correct" : "incorrect";
    score.direction[bucket][outcome] += 1;
    if (cross && extracted && outcome === "同向") score.end_to_end.hit += 1;
  }
}
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "N/A";
const lines = [];
if (report.selected_task_ids) {
  score.selected_task_ids = report.selected_task_ids;
  lines.push("定点核验，仅统计所选 " + report.selected_task_ids.length + " 道任务。");
}
lines.push("回放报告：" + reportPath);
lines.push("模型 " + (report.model ?? "?") + " · 策略 " + (report.strategy ?? "?") + " · 来源策略版本 " + (report.policy ?? "?") + " · 正文补查 " + (report.body_fetch ? "开" : "关"));
lines.push("");
if (hasExtract) {
  lines.push("一、抽取（应抽候选 " + score.extraction.candidates + " 条）");
  lines.push("  一对一命中 " + score.extraction.matched + " 条 · 召回 " + pct(score.extraction.matched, score.extraction.candidates) + " · 其中非逐字匹配 " + score.extraction.hits_loose);
  lines.push("  模型返回断言 " + score.extraction.claims + " 条 → 命中金标 " + score.extraction.matched + " · 误抽拒抽句 " + score.extraction.reject_hits + " · 中性未标注 " + score.extraction.neutral);
  lines.push("  输出匹配金标比例 " + pct(score.extraction.matched, score.extraction.claims) + "（含子串匹配；非逐字命中和中性项需复核）");
  lines.push("  主断言落在前 " + VERIFY.maxClaims + " 条的命中 " + score.extraction.within_k + " 例");
  lines.push("  拒抽对照 " + score.extraction.abstain_cases + " 段 · 误抽断言 " + score.extraction.abstain_false_claims + " 条");
  lines.push("");
}
if (hasJudge) {
  lines.push("二、固定断言的方向判定");
  lines.push("  跳过待审 " + score.skipped_pending + " 题");
  for (const bucket of ["correct", "incorrect"]) {
    const row = score.direction[bucket];
    const total = Object.values(row).reduce((a, b) => a + b, 0);
    lines.push("  " + (bucket === "correct" ? "应判对 " : "应判错 ") + total + " 例 · 同向 " + row["同向"] + " · 反向 " + row["反向"] + " · 弃判 " + row["弃判"] + " · 来源矛盾 " + row["弃判(矛盾)"] + " · 失败 " + row["失败"]);
  }
  lines.push("");
}
if (hasExtract && hasJudge) {
  lines.push("三、交叉统计（主断言主查题，抽取命中且固定核验同向）" + (score.end_to_end.total ? score.end_to_end.hit + "/" + score.end_to_end.total + " = " + pct(score.end_to_end.hit, score.end_to_end.total) : "无适用题"));
} else {
  lines.push("交叉统计未计算，本报告仅含" + (hasJudge ? "核验" : "抽取") + "。两份报告可用 --extract-report 配对评分。");
}
if (hasJudge) {
  lines.push("四、保护集 " + score.protection.total + " 例 · 待补证 " + score.protection.abstained + " · 误升级 " + score.protection.escalated + " · 运行失败 " + score.protection.failed + " · 自动展开资格 " + score.protection.auto_open);
  for (const item of score.protection.cases) lines.push("  " + item.case_id + " [" + item.gap_type + "] 抽取" + (item.extracted === null ? "无法对照" : item.extracted ? "命中" : "漏抽") + " · " + item.status + " → " + (item.assessment ?? "无") + " / " + item.outcome + (item.auto_open_eligible ? " ★自动展开" : ""));
  lines.push("");
}
if (hasExtract) {
  lines.push("五、拒抽对照 " + score.abstain.total + " 段 · 误抽 " + score.abstain.false_claims + " 段");
}
if (report.determinism) lines.push("");
if (report.determinism) lines.push("六、确定性：候选哈希一致 " + (report.determinism.same_candidate_hash ?? report.determinism.same_order) + " · 来源顺序一致 " + (report.determinism.same_source_order ?? "n/a") + " · 判定一致 " + report.determinism.same_assessment);
if (score.supplementary?.rows?.length) {
  lines.push("");
  lines.push("七、补查（预登记的 supplementary 快照）" + score.supplementary.total + " 例");
  for (const row of score.supplementary.rows) lines.push("  " + row.case_id + " 主查询 " + (row.primary ?? "无") + " → 补查 " + (row.supplementary ?? "无") + " / " + row.supplementary_outcome);
}
if (score.errors.length) { lines.push(""); lines.push("回放报错（已计入对应组失败数）：" + score.errors.length + " 条"); for (const e of score.errors.slice(0, 8)) lines.push("  " + e.task_id + " [" + e.expected + "] " + e.error); }
if (score.missing.length) { lines.push(""); lines.push("缺数：" + score.missing.join("、")); }
lines.push("");
const protectionOk = score.protection.total > 0 && score.protection.failed === 0 && score.protection.escalated === 0
  && score.protection.auto_open === 0;
if (hasJudge && score.protection.total) lines.push("保护通过判据：全数有效运行且误升级为 0 → " + (protectionOk ? "通过" : "未通过或不完整"));
if (!hasExtract) score.extraction = score.abstain = null;
if (!hasJudge) score.direction = score.protection = null;
if (!hasExtract || !hasJudge) score.end_to_end = null;

console.log(lines.join("\n"));
writeFileSync(OUT, JSON.stringify({ ...score, summary: lines }, null, 2) + "\n");
console.log("评分结果：" + OUT);
