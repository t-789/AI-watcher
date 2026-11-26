// 固定模拟资料评测。默认只校验；真实模型仅经 ai.js；不发检索、不读用户数据。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAI } from "../src/server/ai.js";
import { aggregateVerdict, pickPopup } from "../src/core/verify.js";
import { readCases, validateClaimCases, validateStanceCases, validateRuleCases, scoreClaims, summarizeClaims, fingerprint, fraction } from "./lib/verify-eval.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const allowed = new Set(["--check", "--rules", "--model", "--stage", "--strategy", "--limit", "--out"]);
const options = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i];
  if (!allowed.has(key)) throw new Error(`未知参数：${key}`);
  if (["--check", "--rules", "--model"].includes(key)) options[key] = true;
  else {
    if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`${key} 缺值`);
    options[key] = args[++i];
  }
}
const stage = options["--stage"] ?? "all";
const strategy = options["--strategy"] ?? "legacy";
if (!["all", "claims", "stances"].includes(stage) || !["legacy", "agent"].includes(strategy)) throw new Error("stage/strategy 不合法");
const limit = options["--limit"] === undefined ? Infinity : Number(options["--limit"]);
if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1 || limit > 100)) throw new Error("limit 须为 1–100");
const data = resolve(root, "fixtures/verify-eval");
const claims = validateClaimCases(readCases(data));
const stances = validateStanceCases(readCases(resolve(data, "stances")));
const rules = validateRuleCases(readCases(resolve(data, "rules")));
console.log(`样本检查：抽取 ${claims.length} 条，立场 ${stances.length} 条，聚合 ${rules.length} 条。预期标签为待人工复核草稿。`);
if (options["--check"] || (!options["--rules"] && !options["--model"])) process.exit(0);

const report = { schema_version: 1, at: new Date().toISOString(), mode: options["--model"] ? "model_fixed_simulated_evidence" : "rules", strategy, data_hash: fingerprint({ claims, stances, rules }), origin: "synthetic", review: "draft", limitations: "固定模拟资料、AI 起草标签；不代表真实检索/B站采集/真实视频准确率。规则测试不衡量模型判断能力。", results: [] };
if (options["--rules"]) {
  for (const row of rules) {
    const sources = row.tiers_stances.map(([tier, stance], i) => ({ tier, stance, title: `模拟来源 ${i}`, url: `https://source${i}.example/${row.id}`, site: `source${i}.example`, quote: "模拟证据", source_id: `s${i}` }));
    const result = aggregateVerdict({ claim: { text: "模拟设备容量5000mAh", kind: "number" }, judged: sources.filter((s) => s.tier <= 3), related: sources.filter((s) => s.tier === 4), search: { ok: row.search_ok }, judgeOk: row.judge_ok, now: Date.parse("2026-11-18T00:00:00Z") });
    report.results.push({ id: row.id, stage: "rules", expected: row.expected_verdict, actual: result.verdict, reason: result.reason, pass: result.verdict === row.expected_verdict && result.reason === row.expected_reason, popup: pickPopup([result]) !== null });
  }
}
if (options["--model"]) {
  // 测评脚本自己显式读环境变量；产品运行时只从「服务连接」的凭据库取 Key。
  const ai = createAI({ apiKey: String(process.env.DEEPSEEK_API_KEY ?? "").trim() });
  if (ai.mode !== "live") throw new Error("当前进程没有 DEEPSEEK_API_KEY；模型评测未执行");
  report.model = ai.model;
  // 最多每抽取样本两次逻辑调用，每立场样本一次；ai.js 保留超时与内部重试。
  const selectedClaims = stage === "stances" ? [] : claims.slice(0, limit);
  const selectedStances = stage === "claims" ? [] : stances.slice(0, limit);
  report.max_logical_calls = selectedClaims.length * 2 + selectedStances.length;
  console.log(`真实模型调用上限 ${report.max_logical_calls} 次逻辑调用（内部重试另计），只发送仓库中的模拟文本。`);
  for (const row of selectedClaims) {
    const started = Date.now();
    const extracted = strategy === "agent" ? await ai.planVerification(row) : await ai.extractClaims(row);
    let selected = extracted.claims;
    let selection = null;
    if (!extracted.degraded && selected.length > 1) {
      selection = await ai.selectClaims({ title: row.title, claims: selected });
      selected = selection.degraded ? selected.slice(0, 3) : selected.filter((_, i) => selection.picked.includes(i)).slice(0, 3);
    }
    const output = { ...extracted, claims: selected, degraded: extracted.degraded || selection?.degraded === true };
    const score = scoreClaims(row, output);
    report.results.push({ id: row.id, category: row.category, stage: "claims", expected: row.expected_claims, output, selection, score, pass: score.exact, elapsed_ms: Date.now() - started });
    console.log(`${row.id} ${score.degraded ? "运行失败" : score.exact ? "匹配" : "需复核"}`);
  }
  for (const row of selectedStances) {
    const started = Date.now();
    const output = await ai.judgeStances({ claim: row.claim, sources: row.sources, anchors: row.anchors });
    const pairs = row.sources.map((s) => ({ source_id: s.source_id, expected: row.expected_stances[s.source_id], actual: output.degraded ? "unavailable" : output.stances.find((x) => x.source_id === s.source_id)?.stance ?? "missing" }));
    const pass = !output.degraded && pairs.every((p) => p.actual === p.expected);
    report.results.push({ id: row.id, category: row.category, stage: "stances", output, pairs, pass, elapsed_ms: Date.now() - started });
    console.log(`${row.id} ${output.degraded ? "运行失败" : pass ? "匹配" : "需复核"}`);
  }
  report.ai_stats = ai.stats();
}
const claimResults = report.results.filter((r) => r.stage === "claims");
const stanceResults = report.results.filter((r) => r.stage === "stances");
const pairs = stanceResults.flatMap((r) => r.pairs);
report.summary = {
  cases: report.results.length,
  passed: report.results.filter((r) => r.pass).length,
  claims: summarizeClaims(claimResults),
  stances: { pairs: pairs.length, correct: pairs.filter((p) => p.actual === p.expected).length, confusion: pairs.reduce((out, p) => { const key = `${p.expected}→${p.actual}`; out[key] = (out[key] ?? 0) + 1; return out; }, {}) },
  failures: report.results.filter((r) => r.output?.degraded).length,
};
const out = resolve(options["--out"] ?? "/private/tmp/ai-watcher-verify-eval.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
const summary = report.summary;
const lines = ["# 视频核验固定资料评测", "", `模式：${report.mode}；策略：${strategy}；模型：${report.model ?? "未调用"}；时间：${report.at}。`, "", report.limitations, "", `样本匹配：${fraction(summary.passed, summary.cases)}。运行失败：${summary.failures}。`];
if (claimResults.length) lines.push("", `抽取严格召回：${fraction(summary.claims.hits, summary.claims.expected)}；严格精确率：${fraction(summary.claims.hits, summary.claims.returned)}；观点混入：${fraction(summary.claims.opinion_leaks, summary.claims.returned)}。失败样本的预期断言仍计分母。`);
if (pairs.length) lines.push("", `逐来源立场匹配：${fraction(summary.stances.correct, summary.stances.pairs)}。`, "", "```json", JSON.stringify(summary.stances.confusion, null, 2), "```");
lines.push("", "| 用例 | 阶段 | 结果 |", "| --- | --- | --- |");
for (const result of report.results) lines.push(`| ${result.id} | ${result.stage} | ${result.pass ? "匹配" : "不匹配/需复核"} |`);
writeFileSync(out + ".md", lines.join("\n") + "\n");
console.log(JSON.stringify(report.summary));
console.log(`报告：${out}`);
process.exitCode = summary.failures ? 2 : summary.passed < summary.cases ? 1 : 0;
