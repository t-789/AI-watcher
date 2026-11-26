// 离线回放：用冻结的 round1 判定结果与冻结快照，比较「分句绑定」这一层加上前后的逐条变化。
//
// 用法：
//   node tools/eval-judge-replay.mjs [--judge=<判定结果>] [--snapshots=<快照目录>] [--rows=<逐条 JSONL>] [--limit=<列出的变更条数>]
//     --judge      默认 ignore/eval-v1/round1/judge.json（不在仓库内，缺失时脚本报错退出）
//     --snapshots  默认 fixtures/verify-eval/authored-bocha-v1/snapshots
//     --rows       另写逐条 JSONL（默认不写）
//     --limit      最多列出多少条变更（默认 40；汇总数字不受影响）
//
// 只做本地只读计算：不联网、不读 data/、不调模型。默认保留存档里的来源档位与立场，
// 只重跑这次新增的分句绑定层（claim-context 的 clauseGaps）与计票层（verify 的聚合）。
// 模型当时的 subject 等原始字段没有落盘，因此这里不重建整条 validateStances 链路；
// 三题的完整链路（含明确标注的桩）见 tests/core/fact-verification.test.js。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clauseGaps } from "../src/core/claim-context.js";
import { factSourceFor } from "../src/core/fact-sources.js";
import { aggregateFactVerification, hasAssessment } from "../src/core/verify.js";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const options = { judge: join(root, "ignore/eval-v1/round1/judge.json"), snapshots: join(root, "fixtures/verify-eval/authored-bocha-v1/snapshots"), rows: null, limit: 40 };
for (const arg of process.argv.slice(2)) {
  const match = arg.match(/^--(judge|snapshots|rows|limit)=(.*)$/);
  if (!match) throw new Error("未知参数：" + arg);
  options[match[1]] = match[1] === "limit" ? Number(match[2]) : match[2];
  if (match[1] === "limit" && !Number.isInteger(options.limit)) throw new Error("--limit 须为整数");
}

const VOTES = new Set(["support", "contradict"]);
const DIRECTION = { strong_support: "support", weak_support: "support", strong_contradict: "contradict", weak_contradict: "contradict", conflicting: "mixed", undetermined: "none" };
const directionOf = (value) => DIRECTION[value] ?? "none";
// 存档摘要可能不带 assessment_version（只存了结论与原因），按同样的键读出结论。
const OUTCOME = (result) => hasAssessment(result) ? result.assessment : result?.assessment ?? result?.verdict ?? null;

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const judge = read(options.judge);
const snapshot = (() => {
  const cache = new Map();
  return (id) => {
    if (!cache.has(id)) cache.set(id, read(join(options.snapshots, id + ".json")));
    return cache.get(id);
  };
})();

const transition = (before, after) => {
  const from = directionOf(before);
  const to = directionOf(after);
  if (before === after) return "不变";
  if (from !== "none" && to === "none") return "同向→弃判";
  if (from === "none" && to !== "none") return "弃判→同向";
  if (from !== to && to !== "mixed" && from !== "mixed") return "同向→反向";
  return "强度变化";
};

// 存档里的一条来源：保留原立场、引文与档位；缺引文的只作上下文。
function savedSource(entry, claim, candidates) {
  const material = candidates.get(entry.url) ?? {};
  const tier = Number.isInteger(entry.tier) ? entry.tier : factSourceFor({ ...material, url: entry.url }, claim, factSourceCatalog).tier;
  return { source_id: entry.url, url: entry.url, title: material.title ?? null, snippet: material.snippet ?? null, site: null, tier, fact_source: { tier, group: entry.url }, stance: entry.stance ?? "irrelevant", quote: entry.quote ?? null };
}

const totals = new Map();
const changed = [];
let tasks = 0;
let rows = 0;
let drift = 0;
let unbound = 0;

for (const batch of Array.isArray(judge.cases) ? judge.cases : []) {
  for (const entry of Array.isArray(batch.judge) ? batch.judge : []) {
    const stored = Array.isArray(entry.verdicts) ? entry.verdicts[0] : null;
    const claimText = entry.sent_claim ?? stored?.claim_text ?? null;
    if (!stored || !claimText || !entry.snapshot_id) continue;
    let snap = null;
    try { snap = snapshot(entry.snapshot_id); } catch { continue; }
    const candidates = new Map((snap.candidates ?? []).map((candidate) => [candidate.url, candidate]));
    const claim = { text: claimText, kind: batch.claim_kind ?? null, context: entry.sent_context ?? null };
    const judged = (Array.isArray(stored.sources) ? stored.sources : []).map((source) => savedSource(source, claim, candidates));
    if (!judged.length) continue;
    // 冻结的立场与引文：新增的分句绑定逐个来源跑一遍，命中则整条不计票或只覆盖部分子句。
    const bound = judged.map((source) => {
      if (!VOTES.has(source.stance) || !source.quote) return source;
      const gaps = clauseGaps({ claimText, quote: source.quote, stance: source.stance });
      if (gaps.reason) return { ...source, stance: "irrelevant", downgraded: gaps.reason, prior_stance: source.stance };
      if (gaps.uncovered.length) return { ...source, gap: gaps.gap, uncovered: gaps.uncovered };
      return source;
    });
    const before = aggregateFactVerification({ claim, judged });
    const after = aggregateFactVerification({ claim, judged: bound });
    tasks += 1;
    if (OUTCOME(before) !== OUTCOME(stored)) drift += 1;
    const rows0 = OUTCOME(before);
    const newOutcome = OUTCOME(after);
    const key = transition(rows0, newOutcome);
    totals.set(key, (totals.get(key) ?? 0) + 1);
    const hits = bound.filter((source, index) => source !== judged[index]);
    if (!hits.length) continue; // 没有来源被这条规则改动：不属于本次变化
    rows += 1;
    if (changed.length < options.limit) {
      changed.push({
        task: entry.task_id, claim: claimText, quote: hits.map((source) => source.quote ?? "").join(" ¦ ").slice(0, 120),
        archive: OUTCOME(stored), before: rows0, after: newOutcome,
        reasons: hits.map((source) => source.downgraded ?? source.gap ?? "uncovered"),
        votes: [before.assessment_counts.support.tier1 + before.assessment_counts.support.tier2,
          before.assessment_counts.contradict.tier1 + before.assessment_counts.contradict.tier2,
          after.assessment_counts.support.tier1 + after.assessment_counts.support.tier2,
          after.assessment_counts.contradict.tier1 + after.assessment_counts.contradict.tier2],
        change: key, auto_open: after.auto_open_eligible,
      });
    }
  }
}

console.log("回放命令：node tools/eval-judge-replay.mjs --judge=" + options.judge + " --snapshots=" + options.snapshots);
console.log("可回放任务：" + tasks + "；不加新规则时与存档一致：" + (tasks - drift) + "（不一致 " + drift + "，来自来源档位/材料漂移，与本次改动无关）；分句绑定改动到来源票的：" + rows);
console.table([...totals].sort((a, b) => b[1] - a[1]).map(([change, count]) => ({ 变化: change, 条数: count })));
for (const row of changed) {
  console.log([row.change, "存档" + row.archive + " / 重算" + row.before + "→" + row.after, "票[支持/反驳]" + row.votes.slice(0, 2).join("/") + "→" + row.votes.slice(2).join("/"),
    "原因:" + [...new Set(row.reasons)].join(","), "auto_open:" + row.auto_open, row.task].join(" | "));
  console.log("   原句：" + row.claim);
  console.log("   引文：" + row.quote);
}
if (rows > changed.length) console.log("另有 " + (rows - changed.length) + " 条未列出（用 --limit 调整）。");
console.log("外部调用：0。回放只重跑分句绑定与计票两层，不重建模型调用，也不代表新一轮端到端成绩。");
if (options.rows) {
  writeFileSync(options.rows, changed.map((row) => JSON.stringify(row)).join("\n") + "\n");
  console.log("逐条结果：" + options.rows + "（" + changed.length + " 条）");
}
