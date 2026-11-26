// 隔离评测适配器：把库内原句按单条断言投进生产核验链路（检索→选源→立场→聚合），重新取证。
// 只跑隔离的临时数据目录；不碰用户库。抽取被替换为"固定原句"，其余步骤都是真实调用。
//   node tools/eval-reverify-claims.mjs --frozen <冻结目录> --run-dir <临时数据目录> --manifest <清单.jsonl>
//        --out <逐条结果.jsonl> [--only R001,R002] [--limit N] [--budget-searches N] [--fetch-body] [--targeted-refine] [--resume]
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "../src/server/store.js";
import { createAI } from "../src/server/ai.js";
import { createPageReader, createSearch } from "../src/server/search.js";
import { createVerifier } from "../src/server/verifier.js";
import { VERIFY } from "../src/core/constants.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const options = { only: [], limit: 0, budgetSearches: 800, fetchBody: false, targetedRefine: false, resume: false, runNo: "pass3" };
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (key === "--fetch-body") { options.fetchBody = true; continue; }
  if (key === "--targeted-refine") { options.targetedRefine = true; continue; }
  if (key === "--resume") { options.resume = true; continue; }
  if (!["--frozen", "--run-dir", "--manifest", "--out", "--only", "--limit", "--budget-searches", "--run-no"].includes(key)) throw new Error("未知参数：" + key);
  const value = args[i + 1];
  if (!value || value.startsWith("--")) throw new Error(key + " 缺值");
  i += 1;
  if (key === "--frozen") options.frozen = value;
  else if (key === "--run-dir") options.runDir = value;
  else if (key === "--manifest") options.manifest = value;
  else if (key === "--out") options.out = value;
  else if (key === "--only") options.only = value.split(",").map((s) => s.trim()).filter(Boolean);
  else if (key === "--limit") options.limit = Number(value) || 0;
  else if (key === "--budget-searches") options.budgetSearches = Number(value) || 800;
  else if (key === "--run-no") options.runNo = value;
}
for (const required of ["frozen", "runDir", "manifest", "out"]) if (!options[required]) throw new Error("缺少 --" + required.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()));

const runDir = resolve(options.runDir);
if (runDir === join(root, "data") || runDir.startsWith(join(root, "data") + "/")) throw new Error("拒绝在用户真实库 data/ 上运行");
mkdirSync(runDir, { recursive: true });
mkdirSync(dirname(resolve(options.out)), { recursive: true });

const dbPath = join(runDir, "aiwatcher.db");
const frozenDb = join(resolve(options.frozen), "C-experience-20261123.db");
if (!existsSync(frozenDb)) throw new Error("找不到冻结体验库：" + frozenDb);
if (!existsSync(dbPath)) copyFileSync(frozenDb, dbPath);
// 本遍从空缓存起步：今天真实发出的检索与模型请求不被历史缓存冒充。
const searchCacheBocha = join(runDir, "search-cache-bocha.jsonl");
const aiCache = join(runDir, "ai-cache.jsonl");
for (const file of [searchCacheBocha, aiCache]) if (!existsSync(file)) writeFileSync(file, "");

// 测评脚本自己显式读环境变量；产品运行时只从「服务连接」的凭据库取 Key。
const DEEPSEEK_API_KEY = String(process.env.DEEPSEEK_API_KEY ?? "").trim();
const BOCHA_API_KEY = String(process.env.BOCHA_API_KEY ?? "").trim();
if (!DEEPSEEK_API_KEY && !BOCHA_API_KEY) throw new Error("没有可用的检索/模型凭据：需要 DEEPSEEK_API_KEY 与 BOCHA_API_KEY");

const rawSearch = createSearch({ provider: "bocha", apiKey: BOCHA_API_KEY, cachePath: searchCacheBocha });

const counters = { searches: 0, search_requests: 0, cache_hits: 0, claims: 0, stance_requests: 0, prompt_chars: 0, reply_chars: 0 };
const searchCalls = [];
function countRequests(found) {
  const requests = Number(found?.notes?.requests);
  counters.search_requests += Number.isFinite(requests) ? requests : 1;
  if (found?.notes?.from_cache === true) counters.cache_hits += 1;
  counters.searches += 1;
  return found;
}

const aiBase = createAI({ cachePath: aiCache, apiKey: DEEPSEEK_API_KEY });
let current = null;
// 模型出口包一层：提取被替换（固定原句），立场判断走真实调用并记录输入/输出规模用于成本估算。
const ai = {
  ...aiBase,
  get stats() { return aiBase.stats; },
  stats: () => ({ ...(aiBase.stats?.() ?? {}) }),
  extractClaims: async () => ({ claims: current ? [current.claim] : [], deferred: [], cached: false, degraded: false }),
  planVerification: async () => ({ claims: current ? [current.claim] : [], deferred: [], cached: false, degraded: false }),
  judgeStances: async (input) => {
    counters.stance_requests += 1;
    counters.prompt_chars += JSON.stringify({ claim: input?.claim?.text, sources: (input?.sources ?? []).map((s) => [s.title, s.snippet]) }).length;
    const out = await aiBase.judgeStances(input);
    counters.reply_chars += JSON.stringify(out?.stances ?? null).length;
    return out;
  },
};

const store = createStore({ file: dbPath, profileId: "ai-watcher" });
// 检索出口包一层：累计本遍真实发出的博查请求数。
const search = {
  get provider() { return rawSearch.provider; },
  get mode() { return rawSearch.mode; },
  get providerNames() { return rawSearch.providerNames; },
  search: async (query, opts) => {
    const callStarted = Date.now();
    const found = countRequests(await rawSearch.search(query, opts));
    searchCalls.push({
      started_at: new Date(callStarted).toISOString(), elapsed_ms: Date.now() - callStarted,
      query: found.query ?? query,
      only: Array.isArray(opts?.only) ? [...opts.only] : null,
      provider: found.provider ?? rawSearch.provider,
      ok: found.ok === true,
      reason: found.notes?.reason ?? null,
      from_cache: found.notes?.from_cache === true,
      fetched_at: found.notes?.fetched_at ?? null,
      requests: Number(found.notes?.requests ?? 0),
      results: (found.results ?? []).map((result) => ({
        title: result.title ?? "", url: result.url ?? "", site: result.site ?? "",
        published_at: result.published_at ?? null, snippet: result.snippet ?? "",
      })),
    });
    return found;
  },
  status: () => rawSearch.status(),
};
// 断言名单被隔离：只有注入的原句进入本轮，库内其它旧结论不再被"规则升级重核"优先补位。
// 已存结论仍照常写回（本轮证据要能复查），只是不让它们挤占本轮候选。
const isolated = { ...store, getVerifications: () => [], getVerifyProgress: () => null, putVerifyProgress: () => {} };
const verifier = createVerifier({
  store: isolated, ai, search,
  strategy: options.targetedRefine ? "agent" : "legacy",
  ...(options.targetedRefine ? { planBudgets: { maxExternalRequestsPerClaim: 2, maxRefinesPerClaim: 1, maxExternalRequestsPerRound: 2 } } : {}),
  pageReader: options.fetchBody ? createPageReader() : null, now: () => Date.now(),
});

const manifestPath = resolve(options.manifest);
const manifestBytes = readFileSync(manifestPath);
const rows = manifestBytes.toString("utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const done = new Set();
if (options.resume && existsSync(resolve(options.out))) {
  for (const line of readFileSync(resolve(options.out), "utf8").trim().split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.status === "done" || row.status === "material_gap") done.add(row.sid);
  }
}
let queue = rows.filter((row) => row.claim && row.claim.text);
if (options.only.length) queue = queue.filter((row) => options.only.includes(row.sid));
queue = queue.filter((row) => !done.has(row.sid));
if (options.limit) queue = queue.slice(0, options.limit);

const budget = { limit: options.budgetSearches };
const started = new Date().toISOString();
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const frozenBytes = readFileSync(frozenDb);
const testedFiles = [
  "src/core/constants.js", "src/core/claim-context.js", "src/core/fact-sources.js", "src/core/verify.js",
  "src/server/ai.js", "src/server/fact-source-catalog.js", "src/server/main.js", "src/server/search.js",
  "src/server/verifier.js", "tools/eval-reverify-claims.mjs",
  "config/fact-verification/tier-1.json", "config/fact-verification/tier-2.json", "config/fact-verification/tier-3.json",
];
const testedFileHashes = Object.fromEntries(testedFiles.map((path) => [path, sha256(readFileSync(join(root, path)))]));
writeFileSync(join(runDir, "run-meta.json"), JSON.stringify({
  run_no: options.runNo, started_at: started, node: process.version, cwd: process.cwd(),
  data_dir: runDir, frozen_db: frozenDb, frozen_db_sha256: sha256(frozenBytes),
  manifest: manifestPath, manifest_sha256: sha256(manifestBytes), manifest_rows: rows.length,
  source_policy_version: VERIFY.sourcePolicyVersion,
  stance_prompt_version: "v21", model: aiBase.model,
  strategy: options.targetedRefine ? "agent" : "legacy", search_provider: "bocha",
  fetch_body: options.fetchBody, credentials_present: { deepseek: Boolean(DEEPSEEK_API_KEY), bocha: Boolean(BOCHA_API_KEY) },
  budget_searches: budget.limit, tested_file_sha256: testedFileHashes,
}, null, 1) + "\n");
console.log("运行号 " + options.runNo + "；待跑 " + queue.length + " 条；策略 " + (options.targetedRefine ? "agent 定向补查（每条最多初查+补查各一次）" : "legacy") + "；检索上限 " + budget.limit + " 次；正文补查 " + (options.fetchBody ? "开" : "关") + "；数据目录 " + runDir);

const observed = (verdict) => ({
  assessment: verdict?.assessment ?? null,
  assessment_reason: verdict?.assessment_reason ?? null,
  assessment_label: verdict?.assessment_label ?? null,
  verdict: verdict?.verdict ?? null,
  reason: verdict?.reason ?? null,
  policy: verdict?.source_policy_version ?? null,
  assessment_version: verdict?.assessment_version ?? null,
  counts: verdict?.assessment_counts ?? null,
  claim: verdict?.claim ?? null,
  auto_open_eligible: verdict?.auto_open_eligible ?? null,
  gate_override: verdict?.gate_override === true,
  search_provider: verdict?.search_provider ?? null,
  sources: (verdict?.assessment_sources ?? []).map((s) => ({
    source_id: s.source_id, url: s.url, title: s.title, site: s.site, published_at: s.published_at ?? null,
    tier: s.tier, fact_source: s.fact_source ?? null, evidence_group: s.evidence_group ?? null,
    stance: s.stance, fact_vote: s.fact_vote ?? false, fact_exclusion: s.fact_exclusion ?? null,
    quote: s.quote ?? null, subject: s.subject ?? null, diff: s.diff ?? null,
    evidence: s.evidence ?? null, basis: s.basis ?? null, scope: s.scope ?? null,
    downgraded: s.downgraded ?? null, relevant: s.relevant ?? false, missing: s.missing ?? null,
    prior_stance: s.prior_stance ?? null, unit_note: s.unit_note ?? null,
    uncovered: s.uncovered ?? [], derived: s.derived ?? null, snippet: s.snippet ?? null,
    paragraph: s.paragraph ?? null,
  })),
  related: (verdict?.assessment_related ?? []).map((s) => ({ url: s.url, title: s.title, site: s.site, tier: s.tier, fact_source: s.fact_source ?? null })),
  notes: verdict?.search_notes ?? null,
  detail: verdict?.detail ?? null,
});

let stopped = null;
for (const [index, row] of queue.entries()) {
  if (counters.search_requests >= budget.limit) { stopped = "search_budget"; break; }
  current = row;
  const t0 = Date.now();
  const before = counters;
  const snapshot = { ...counters };
  const searchCallStart = searchCalls.length;
  let error = null;
  let round = null;
  try {
    await verifier.run(row.content_id, { force: true, trigger: "manual" });
    round = (store.getDebug?.("verify_round", row.content_id) ?? []).at(-1) ?? null;
  } catch (e) { error = String(e?.message ?? e).slice(0, 300); }
  const verdict = Array.isArray(round?.results) ? round.results.find((v) => v?.claim?.text === row.claim_text) ?? null : null;
  const state = observed(verdict);
  const record = {
    sid: row.sid, run_no: options.runNo, content_id: row.content_id, claim_text: row.claim_text,
    claim_input: row.claim,
    claim_fingerprint: row.claim_fingerprint, strategy: round?.strategy ?? null,
    started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), elapsed_ms: Date.now() - t0,
    status: error ? "failed" : verdict ? (state.assessment === "undetermined" && ["no_sources", "only_low_tier", "no_relevant"].includes(state.assessment_reason) ? "material_gap" : "done") : "no_verdict",
    error, round_status: round?.status ?? null, round_errors: round?.errors ?? null, checked: round?.checked ?? null,
    gate_override: round?.gate_override === false ? false : round?.gate_override ?? null,
    extraction: "skipped_injected_claim", selection: round?.selection ?? null,
    search_calls: searchCalls.slice(searchCallStart),
    body_fetch: round?.body_fetch ?? null,
    cost: {
      stance_requests: counters.stance_requests - snapshot.stance_requests,
      prompt_chars: counters.prompt_chars - snapshot.prompt_chars,
      reply_chars: counters.reply_chars - snapshot.reply_chars,
      search_requests: counters.search_requests - snapshot.search_requests,
    },
    cumulative: { searches: counters.searches, search_requests: counters.search_requests, stance_requests: counters.stance_requests, prompt_chars: counters.prompt_chars, reply_chars: counters.reply_chars },
    text_hash: createHash("sha1").update(JSON.stringify([row.claim_text, row.claim?.context ?? null])).digest("hex").slice(0, 12),
    before: row.before ? { schema: row.before.schema, state: row.before.state, reason: row.before.reason } : null,
    after: state,
  };
  appendFileSync(resolve(options.out), JSON.stringify(record) + "\n");
  console.log(String(index + 1).padStart(3) + "/" + queue.length + " " + row.sid + " " + (error ? "错误 " + error : (state.assessment ?? "-") + (state.assessment_reason ? "/" + state.assessment_reason : "")) +
    " 来源" + (state.sources.length) + " 检索" + record.cost.search_requests + " 立场" + record.cost.stance_requests + " " + Math.round(record.elapsed_ms / 1000) + "s" +
    " 累计检索 " + counters.search_requests + "/" + budget.limit);
  void before;
}

const aiUsage = aiBase.usageStats?.() ?? null;
writeFileSync(join(runDir, "run-summary.json"), JSON.stringify({
  run_no: options.runNo, at: started, finished_at: new Date().toISOString(), queue: queue.length,
  counters, budget, stopped, strategy: options.targetedRefine ? "agent" : "legacy", fetch_body: options.fetchBody,
  ai: aiBase.stats?.() ?? null, ai_usage: aiUsage, search_provider: "bocha",
  estimated_bocha_cost_yuan: Math.round(counters.search_requests * 0.036 * 10000) / 10000,
}, null, 1) + "\n");
console.log("结束：" + JSON.stringify({ counters, stopped }));
