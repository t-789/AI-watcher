// 只读回放 authored-bocha-v1：真实抽取 + 固定主断言注入冻结候选，走当前选源、真实 LLM 立场判断、正式校验与聚合。
// 博查与第三方正文出网为 0：候选只从 snapshots/ 冻结包注入。唯一联网出口是 src/server/ai.js。
// 用法：node tools/replay-authored-dataset.mjs [--dir <数据集目录>] [--phase trial|all] [--case <case_id>]
//        [--tasks <task_id,...>] [--list-tasks] [--stage extract,judge] [--limit N] [--out runs/replay-<时间>.json] [--determinism <case_id>]
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { buildLockedInput, claimForJudge } from "./lib/locked-input.mjs";
import { createFrozenPageReader, loadFrozenBodies } from "./lib/locked-input-v2.mjs";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VERIFY, VERIFY_MODES, VERIFY_PROFILES } from "../src/core/constants.js";
import { ASSESSMENT_LABELS, ASSESSMENT_VERSION, pickPopup } from "../src/core/verify.js";
import { selectFactSources } from "../src/core/fact-sources.js";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";
import { createAI } from "../src/server/ai.js";
import { createStore } from "../src/server/store.js";
import { createVerifier } from "../src/server/verifier.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stringOptions = ["dir", "phase", "stage", "limit", "concurrency", "case", "cases", "tasks", "split", "determinism", "out", "cache", "dump-inputs"];
const { values } = parseArgs({ options: {
  ...Object.fromEntries(stringOptions.map(name => [name, { type: "string" }])),
  "offline-check": { type: "boolean" }, "list-tasks": { type: "boolean" }, "fetch-body": { type: "boolean" },
  "compare-modes": { type: "boolean" },
} });
const value = (name, fallback) => values[name.slice(2)] ?? fallback;
const requestedTasks = values.tasks === undefined ? null : new Set(values.tasks.split(",").map(id => id.trim()));
if (requestedTasks?.has("")) throw new Error("--tasks 需要完整任务 ID，多个 ID 用逗号分隔");
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const DATASET = basename(DIR);
const fetchBody = Boolean(values["fetch-body"]);
const expectedForTask = (task) => (fetchBody
  ? (task.expected_body !== undefined ? task.expected_body : task.expected)
  : (task.expected_snippet ?? task.expected));
if (fetchBody && !existsSync(join(DIR, "bodies"))) {
  throw new Error("--fetch-body 需要数据集目录下存在冻结正文目录 bodies/");
}
const frozenBodies = fetchBody ? loadFrozenBodies(join(DIR, "bodies")) : null;
const PHASE = value("--phase", "all");
const STAGES = String(value("--stage", requestedTasks ? "judge" : "extract,judge")).split(",").map((s) => s.trim()).filter(Boolean);
const LIMIT = Number(value("--limit", "0"));
const concurrency = Number(value("--concurrency", "10"));
if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error("--concurrency 需要正整数");
const ONLY = value("--case", "");
const ONLY_LIST = String(value("--cases", "")).split(",").map((s) => s.trim()).filter(Boolean);
if (requestedTasks && (STAGES.join(",") !== "judge" || values.determinism)) {
  throw new Error("--tasks 精确选择固定核验任务，只支持 judge 阶段且不能附加确定性复跑");
}
const split = value("--split", "dev");
if (!["dev", "holdout", "all"].includes(split)) throw new Error("未知划分：" + split);
const offlineCheck = Boolean(values["offline-check"]);
if (offlineCheck && !STAGES.includes("judge")) throw new Error("离线验收需指定 --stage judge");
const DETERMINISM = value("--determinism", "");
const RUNS = requestedTasks ? join(ROOT, "ignore/eval-v1/targeted") : join(DIR, "runs");
const stamp = new Date().toISOString().replace(/[:.]/g, "").replace("Z", "Z");
const OUT = resolve(ROOT, value("--out", join(RUNS, "replay-" + stamp + ".json")));

const jsonl = (path) => !existsSync(path) ? [] : readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const sha = (text) => createHash("sha256").update(text).digest("hex");
const inputs = jsonl(join(DIR, "inputs.jsonl"));
const gold = jsonl(join(DIR, "gold.jsonl"));
const queries = jsonl(join(DIR, "queries.jsonl"));
const SNAPS = join(DIR, "snapshots");
const snapshots = new Map();
if (existsSync(SNAPS)) for (const name of readdirSync(SNAPS)) {
  if (!name.endsWith(".json")) continue;
  const snap = JSON.parse(readFileSync(join(SNAPS, name), "utf8"));
  snapshots.set(snap.snapshot_id, snap);
}
const queryById = new Map(queries.map((q) => [q.query_id, q]));
const indexRows = existsSync(join(SNAPS, "index.json")) ? JSON.parse(readFileSync(join(SNAPS, "index.json"), "utf8")) : [];
// gold 里留空的 snapshot_id 按 (case_id, claim_id) 唯一绑定解析
function snapshotsFor(caseId, candidate) {
  if (candidate.snapshot_id) return [candidate.snapshot_id];
  const rows = indexRows.filter((row) => (row.case_ids ?? []).includes(caseId) && (row.claim_ids ?? []).includes(candidate.claim_id));
  const primary = rows.filter((row) => (row.purpose ?? "main_claim") === "main_claim");
  const supplementary = rows.filter((row) => row.purpose === "supplementary");
  if (primary.length === 1) return [primary[0].snapshot_id, ...supplementary.map((row) => row.snapshot_id)];
  if (!primary.length && rows.length === 1) return [rows[0].snapshot_id];
  return [];
}
const snapshotFor = (caseId, candidate) => snapshotsFor(caseId, candidate)[0] ?? null;
const publishedTasks = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
const sideByCase = new Map(jsonl(join(DIR, "EXTRACTION-LIST.jsonl")).map(row => [row.case_id, row.side]));
const taskCases = requestedTasks && new Set(publishedTasks.filter(task => requestedTasks.has(task.task_id)).map(task => task.case_id));
const selected = inputs.filter(row => (split === "all" || sideByCase.get(row.case_id) === split)
  && (PHASE === "all" || row.phase === PHASE)
  && (!ONLY || row.case_id === ONLY) && (!ONLY_LIST.length || ONLY_LIST.includes(row.case_id))
  && (!taskCases || taskCases.has(row.case_id))).slice(0, LIMIT > 0 ? LIMIT : undefined);
const selectedCases = new Set(selected.map(row => row.case_id));
const selectedTasks = publishedTasks.filter(task => selectedCases.has(task.case_id) && (!requestedTasks || requestedTasks.has(task.task_id)));
if (requestedTasks) {
  const found = new Set(selectedTasks.map(task => task.task_id));
  const missing = [...requestedTasks].filter(id => !found.has(id));
  if (missing.length) throw new Error("以下任务不存在或不在当前筛选范围：" + missing.join("、"));
}
if (values["list-tasks"]) {
  for (const task of selectedTasks) {
    const exp = expectedForTask(task);
    const label = exp === "pending" ? "待审跳过" : exp === null ? "正文不评估跳过" : "可运行";
    console.log([task.task_id, label, task.claim_text].join("\t"));
  }
  console.log("共 " + selectedTasks.length + " 道任务（未调用模型）");
  process.exit(0);
}

if (values["compare-modes"]) {
  const goldMap = new Map(gold.map((row) => [row.case_id, row]));
  if (!selected.length) throw new Error("筛选结果为空，请核对划分与题号");
  const modeRows = [];
  for (const mode of VERIFY_MODES) {
    const profile = VERIFY_PROFILES[mode];
    const sched = profile.schedule;
    const maxClaims = profile.budget.maxClaims;
    const maxReq = profile.budget.maxExternalRequestsPerRound;
    const perClaimReq = profile.budget.preferredStrategy === "agent" ? 2 : 1;
    let triggerSum = 0;
    let totalRiskClaims = 0;
    let coveredRiskClaims = 0;
    let autoOpenVideos = 0;
    let requestSum = 0;

    for (const input of selected) {
      const lastSeg = input.segments?.at(-1);
      const durationS = lastSeg ? (Math.round(lastSeg.t_ms) + 3000) / 1000 : 150;
      const triggerS = Math.max(sched.min_seconds, Math.min(sched.max_seconds, durationS * sched.fraction));
      triggerSum += triggerS;

      const goldRow = goldMap.get(input.case_id);
      const extractCandidates = (goldRow?.candidates ?? [])
        .filter((c) => c.kind === "extract")
        .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity));
      const caseTasks = selectedTasks.filter((t) => t.case_id === input.case_id);

      const riskIndices = [];
      extractCandidates.forEach((cand, idx) => {
        const task = caseTasks.find((t) => t.claim_id === cand.claim_id);
        const exp = task ? expectedForTask(task) : null;
        if (cand.expected_truth === false || cand.must_abstain === true || exp === "false" || exp === "abstain") {
          riskIndices.push(idx);
        }
      });
      if (!riskIndices.length && extractCandidates.length && (goldRow?.expected_truth === false || goldRow?.must_abstain === true)) {
        riskIndices.push(0);
      }
      totalRiskClaims += riskIndices.length;
      coveredRiskClaims += riskIndices.filter((idx) => idx < maxClaims).length;

      const covered = extractCandidates.slice(0, maxClaims);
      const simulatedVerdicts = covered.map((cand, idx) => {
        const task = caseTasks.find((t) => t.claim_id === cand.claim_id);
        const exp = task ? expectedForTask(task) : null;
        const isFalse = cand.expected_truth === false || exp === "false";
        if (!isFalse) return null;
        const snapId = task?.snapshot_id ?? snapshotFor(input.case_id, cand);
        const snap = snapId ? snapshots.get(snapId) : null;
        let tier1 = 0;
        let tier2 = 0;
        if (snap) {
          const fakeResults = (snap.candidates ?? []).filter((c) => c.index !== null).map((c) => ({
            title: c.title, url: c.url, snippet: c.snippet, site: c.site, published_at: c.date ?? null,
          }));
          const claimText = String(cand.claim_text || cand.quote || "");
          const { judged } = selectFactSources(fakeResults, { text: claimText, kind: "claim" }, factSourceCatalog);
          const groups = new Set();
          for (const src of judged) {
            const groupKey = src.fact_source?.group ?? src.url;
            if (groups.has(groupKey)) continue;
            groups.add(groupKey);
            if (src.fact_source?.tier === 1) tier1 += 1;
            else if (src.fact_source?.tier === 2) tier2 += 1;
          }
        }
        const strong = tier1 >= 1 || tier1 + tier2 >= 2;
        const assessment = strong ? "strong_contradict" : "weak_contradict";
        const cCounts = { tier1: tier1 || (strong ? 0 : 0), tier2: tier2 || (strong ? 0 : 1) };
        if (!tier1 && !tier2) cCounts.tier2 = 1;
        return {
          assessment_version: ASSESSMENT_VERSION,
          assessment,
          assessment_label: ASSESSMENT_LABELS[assessment],
          assessment_counts: { support: { tier1: 0, tier2: 0 }, contradict: cCounts },
          auto_open_eligible: assessment === "strong_contradict" && cCounts.tier1 + cCounts.tier2 >= 2,
          claim: { text: cand.quote || "", t: idx * 15 },
        };
      });
      if (pickPopup(simulatedVerdicts, mode) !== null) autoOpenVideos += 1;
      requestSum += Math.min(maxReq, covered.length * perClaimReq);
    }

    const n = selected.length;
    modeRows.push({
      mode,
      cases: n,
      avg_first_trigger_s: Number((triggerSum / n).toFixed(2)),
      risk_claims_total: totalRiskClaims,
      risk_claims_covered: coveredRiskClaims,
      risk_claim_coverage: totalRiskClaims ? Number((coveredRiskClaims / totalRiskClaims).toFixed(4)) : 1,
      auto_open_videos: autoOpenVideos,
      auto_open_video_ratio: Number((autoOpenVideos / n).toFixed(4)),
      avg_search_requests_per_video: Number((requestSum / n).toFixed(2)),
    });
  }

  console.log("| 模式 | 样本数 | 首轮平均触发(s) | 风险断言覆盖率 | 自动展开视频比例 | 单视频估算检索上限 |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const r of modeRows) {
    console.log(
      `| ${r.mode} | ${r.cases} | ${r.avg_first_trigger_s} | ${(r.risk_claim_coverage * 100).toFixed(1)}% (${r.risk_claims_covered}/${r.risk_claims_total}) | ${(r.auto_open_video_ratio * 100).toFixed(1)}% (${r.auto_open_videos}/${r.cases}) | ${r.avg_search_requests_per_video} |`,
    );
  }
  const outReport = {
    dataset: DATASET,
    split,
    phase: PHASE,
    case_count: selected.length,
    generated_at: new Date().toISOString(),
    modes: modeRows,
  };
  if (values.out) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(outReport, null, 2) + "\n");
    console.log("对比报告：" + OUT);
  }
  process.exit(0);
}

const CACHE = resolve(process.cwd(), value("--cache", join(RUNS, "ai-cache-" + stamp + ".jsonl")));
const DUMP = value("--dump-inputs", "");
if (DUMP) {
  // 离线导出：对每条锁定断言，按「只读锁定题」的路径算出将送入核验器的断言、上下文与有序候选哈希，不调用模型。
  // 以发布清单为准：每条「断言 × 快照」任务都用共享构造器重建输入，与离线对账走同一条路径
  const rows = [];
  const lockedFiles = readdirSync(DIR).filter((n) => /^claims-locked-.+\.json$/.test(n));
  const lockedClaims = new Map();
  for (const n of lockedFiles) for (const one of JSON.parse(readFileSync(join(DIR, n), "utf8")).cases ?? [])
    for (const claim of one.claims ?? []) lockedClaims.set(one.case_id + "/" + claim.claim_id, claim);
  // 历史导出默认覆盖两侧全部任务；点名时才按具体任务缩小范围。
  for (const task of requestedTasks ? selectedTasks : publishedTasks) {
    const input = inputs.find((i) => i.case_id === task.case_id);
    if (!input || (PHASE !== "all" && input.phase !== PHASE) || (ONLY && input.case_id !== ONLY)
      || (ONLY_LIST.length && !ONLY_LIST.includes(input.case_id))) continue;
    const snapshot = task.snapshot_id ? snapshots.get(task.snapshot_id) : null;
    const goldRow = gold.find((g) => g.case_id === task.case_id) ?? null;
    const lock = lockedClaims.get(task.case_id + "/" + task.claim_id) ?? null;
    const fromGold = (goldRow?.candidates ?? []).find((c) => c.kind === "extract" && String(c.quote).replace(/\s+/g, "") === String(task.claim_text).replace(/\s+/g, ""));
    const claim = lock ?? (fromGold ? { claim_id: fromGold.claim_id, claim_text: task.claim_text, claim_span: fromGold.span ?? [] } : { claim_id: task.claim_id, claim_text: task.claim_text, claim_span: [] });
    const built = buildLockedInput({ caseRow: input, claim, snapshot, goldRow });
    rows.push({ task_id: task.task_id, case_id: task.case_id, claim_id: task.claim_id, snapshot_id: task.snapshot_id,
      claim_text: built.claim_text, context: built.context, qualifiers: built.qualifiers,
      ordered_hash: built.ordered_hash, input_hash: built.input_hash });
  }
  writeFileSync(resolve(process.cwd(), DUMP), JSON.stringify(rows, null, 2) + "\n");
  console.log("已导出核验输入 " + rows.length + " 条 → " + DUMP + "（未调用模型、未联网）");
  process.exit(0);
}
const makeAI = () => offlineCheck ? {
  model: "offline-check", usageStats: () => ({ http_attempts: 0 }),
  judgeStances: async () => ({ stances: [], degraded: false }),
  extractClaims: async () => ({ claims: [], degraded: false }),
} : createAI({ cachePath: CACHE, apiKey: String(process.env.DEEPSEEK_API_KEY ?? "").trim() });

// 冻结候选：忽略查询文本，回放该断言登记的同一份快照；不联网。
function frozenSearch(snapshot) {
  const results = (snapshot.candidates ?? []).filter((c) => c.index !== null).map((c) => ({
    title: c.title, url: c.url, snippet: c.snippet, site: c.site, published_at: c.date ?? null,
  }));
  const status = () => ({ provider: "bocha", mode: "frozen", reason: null, budget: null,
    providers: [{ provider: "bocha", mode: "frozen", reason: null, budget: null, blocked: null }] });
  return {
    provider: "bocha", providerNames: ["bocha"], mode: "frozen", frozen_snapshot: snapshot.snapshot_id,
    search: async (query) => ({ provider: "bocha", query: String(query ?? ""), ok: true, results,
      notes: { from_cache: false, fetched_at: Date.parse(snapshot.captured_at), dropped: { google: 0, duplicate: 0, irrelevant: 0, invalid: 0 }, requests: 0 } }),
    status,
  };
}

// 固定主断言：文本取金标原句，但锚点按抽取器平时的形态补齐（数值、年份），
// 否则 validateStances 会走「主体绑定」这条更严的路径，把主体措辞略有出入的支持判成 subject_mismatch。
function anchorsFrom(candidate) {
  const out = [];
  const raw = candidate.value?.number;
  if (raw !== null && raw !== undefined) out.push({ kind: "number", quote: String(raw) });
  for (const match of String(candidate.time ?? "").matchAll(/(?:19|20)\d{2}/g)) out.push({ kind: "year", quote: match[0] });
  return out;
}
function claimFrom(candidate, snapshot, input, segs, template = null) {
  const first = candidate.span?.[0];
  const line = segs.find((s) => s.line_id === first?.line_id);
  const qualifiers = [candidate.time].filter((q) => q && q !== "—" && !/^未知/.test(q));
  // 抽到这条断言时，完全沿用抽取器给的 context/plan（这才是产品真实喂给核验的东西）；
  // 只有漏抽时才用金标的数值/年份补最小锚点，且不造实体锚点。
  const base = template ?? {};
  const plan = template ? (base.plan ?? { anchors: [] }) : { anchors: anchorsFrom(candidate) };
  const context = template
    ? { ...(base.context ?? {}), title: input.title }
    : { entity: null, qualifiers: [], title: input.title };
  return {
    ...base,
    text: String(candidate.claim_text || candidate.quote), query: snapshot.clean_query, kind: base.kind ?? "claim", t: line?.t_ms ?? null,
    // 不用金标的 subject 造实体锚点：它是作者写的抽象对象名（常与页面措辞有空格/词序差异），
    // 会被 validateStances 当成"对象对不上"而把逐字支持判成无关。实体锚点只保留抽取器自己给的。
    context,
    plan,
  };
}

function seed(store, contentId, input) {
  // 产品侧字幕时间一律是秒（benchmark-verify 同口径）；输入是毫秒，这里换算，别把 22300 ms 当 22300 秒。
  const segments = input.segments.map((seg, index, all) => ({
    t: Math.round(seg.t_ms) / 1000,
    t_end: (index + 1 < all.length ? Math.round(all[index + 1].t_ms) : Math.round(seg.t_ms) + 3000) / 1000,
    text: seg.text,
  }));
  const duration = segments.at(-1).t_end; // 秒
  store.upsertItem({ content_id: contentId, platform: "bilibili", canonical_key: "https://example.org/" + contentId,
    url: "https://example.org/" + contentId, title: input.title, duration_s: duration, origin: "synthetic",
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "manual" } });
  store.upsertSegments(contentId, segments, { origin: "synthetic" });
  store.setCoverage({ content_id: contentId, intervals: [[0, duration]], duration_s: duration, subtitle_seen: true });
  return segments;
}

const norm = (text) => String(text ?? "").replace(/[\s\u3000]/g, "").replace(/[，。！？、；：,.!?;:「」“”"'（）()《》]+$/g, "");
const matches = (claimText, candidate) => {
  const a = norm(claimText);
  const b = norm(candidate.quote);
  if (!a || !b) return false;
  if (a === b) return "exact";
  if (a.includes(b) || b.includes(a)) return "partial";
  for (const alt of candidate.acceptable_splits ?? []) if (norm(alt.quote ?? "") && norm(alt.quote) === a) return "split";
  return false;
};

async function runExtract(ai, store, input, row) {
  const contentId = "authored-extract-" + row.case_id;
  const segs = seed(store, contentId, input);
  const before = ai.usageStats();
  const out = await ai.extractClaims({ title: input.title, desc: input.description ?? "", comments: [], segments: store.getSegments(contentId) });
  const claims = Array.isArray(out.claims) ? out.claims : [];
  const extractCandidates = (row.candidates ?? []).filter((c) => c.kind === "extract");
  const rejectCandidates = (row.candidates ?? []).filter((c) => c.kind === "reject");
  const hit = (candidate) => {
    const index = claims.findIndex((claim) => matches(claim.text, candidate));
    return { index: index >= 0 ? index : null, strength: index >= 0 ? matches(claims[index].text, candidate) : null };
  };
  const main = extractCandidates.find((c) => c.claim_id === row.main_claim_id) ?? null;
  const mainHit = main ? hit(main) : { index: null, strength: null };
  const rejectHits = rejectCandidates.map((c) => ({ claim_id: c.claim_id, ...hit(c) })).filter((r) => r.index !== null);
  const extra = extractCandidates.filter((c) => c !== main).map((c) => ({ claim_id: c.claim_id, ...hit(c) }));
  return {
    degraded: out.degraded === true, claims_count: claims.length,
    claims: claims.map((claim) => ({ text: claim.text, query: claim.query ?? null })),
    claim_objects: claims,
    deferred: Array.isArray(out.deferred) ? out.deferred : [],
    main_hit: mainHit, within_k: mainHit.index !== null && mainHit.index < VERIFY.maxClaims,
    extras: extra, reject_hits: rejectHits,
    segments_sent: store.getSegments(contentId).length,
    usage: usageDelta(ai, before),
  };
}

async function runJudge(ai, store, input, task, snapshot) {
  // 每条 arm 一份独立内容：否则第二次回放会复用上一次存下的结论，补查等于没跑
  const contentId = "authored-judge-" + input.case_id + "-" + task.claim_id + "-" + snapshot.snapshot_id;
  const segs = seed(store, contentId, input);
  // 输入只从发布任务取：断言文本、字幕上下文、有序候选；金标纠正只留在评分侧
  // 输入就是发布清单里冻结的那一份：断言文本与上下文直接取用，不重建、不带抽取模板
  const judgeClaim = { text: task.claim_text, kind: "claim", context: task.context ?? null, query: snapshot.clean_query, t: null };
  // 截取真正送判的输入，用于和离线哈希对账
  let sent = null;
  const fixed = { ...ai,
    judgeStances: async (payload) => {
      // 截取真正送判的输入：断言文本 + 模型看到的上下文（都在 payload.claim 里）
      sent = { claim: payload?.claim?.text ?? null, context: payload?.claim?.context ?? null,
        sources: (payload?.sources ?? []).map((s) => [s.source_id, s.title, s.snippet]) };
      return ai.judgeStances(payload);
    },
    extractClaims: async () => ({ claims: [judgeClaim], deferred: [], accepted_keys: [], model: ai.model, cached: false, degraded: false }) };
  const search = frozenSearch(snapshot);
  const pageReader = fetchBody && frozenBodies ? createFrozenPageReader(frozenBodies) : null;
  const verifier = createVerifier({ store, ai: fixed, search, ...(pageReader ? { pageReader } : {}), strategy: "legacy" });
  const before = ai.usageStats();
  const started = performance.now();
  const result = await verifier.run(contentId, { trigger: "manual" });
  return {
    snapshot_id: snapshot.snapshot_id, claim_text: task.claim_text,
    expected_input_hash: task.input_hash ?? sha(JSON.stringify({ claim: task.claim_text, context: task.context ?? null, snapshot: snapshot.snapshot_id,
      candidates: sha(JSON.stringify((snapshot.candidates ?? []).map((c) => [c.index, c.url, c.title, c.snippet]))) })),
    sent_input_hash: sent ? sha(JSON.stringify({
      claim: sent.claim, context: sent.context, snapshot: snapshot.snapshot_id,
      candidates: sha(JSON.stringify((snapshot.candidates ?? []).map((c) => [c.index, c.url, c.title, c.snippet]))) })) : null,
    sent_claim: sent?.claim ?? null, sent_context: sent?.context ?? null,
    status: result.status,
    elapsed_ms: Math.round(performance.now() - started),
    errors: result.last_round?.errors ?? null,
    body_ledger: result.last_round?.body_fetch ?? null,
    verdicts: (result.verifications ?? []).map((v) => ({
      claim_text: v.claim?.text ?? null, assessment: v.assessment ?? null, reason: v.assessment_reason ?? v.reason ?? null,
      auto_open_eligible: v.auto_open_eligible === true,
      assessment_counts: v.assessment_counts ?? null,
      sources: (v.assessment_sources ?? v.sources ?? []).map((s) => ({
        url: s.url, stance: s.stance, tier: s.tier ?? null, quote: s.quote ?? null, role: s.source_role ?? null,
        fact_tier: s.fact_source?.tier ?? null, fact_vote: s.fact_vote ?? null,
        fact_exclusion: s.fact_exclusion ?? null, downgraded: s.downgraded ?? null,
      })),
    })),
    candidate_order: (snapshot.candidates ?? []).map((c) => c.url),
    candidate_hash: sha(JSON.stringify((snapshot.candidates ?? []).map((c) => [c.index, c.url, c.snippet]))),
    usage: usageDelta(ai, before),
  };
}

function usageDelta(ai, before) {
  const after = ai.usageStats();
  const keys = Object.keys(after);
  const out = {};
  for (const key of keys) out[key] = (after[key] ?? 0) - (before[key] ?? 0);
  return out;
}

const goldById = new Map(gold.map((row) => [row.case_id, row]));
if (!selected.length) throw new Error("筛选结果为空，请核对划分与题号");
mkdirSync(dirname(OUT), { recursive: true });
if (!offlineCheck) mkdirSync(dirname(CACHE), { recursive: true });
// 每个工作槽串行处理一段中的各道题，隔离 SQLite 与用量计数。缓存共用一个同步追加的 JSONL。
const clients = Array.from({ length: Math.min(concurrency, selected.length) }, makeAI);
if (!offlineCheck && clients[0].mode !== "live") { console.error("请在当前终端设置 DEEPSEEK_API_KEY"); process.exit(1); }
const report = { dataset: DATASET, split, offline_check: offlineCheck,
  ...(requestedTasks ? { selected_task_ids: selectedTasks.map(task => task.task_id) } : {}),
  concurrency: clients.length, started_at: new Date().toISOString(), model: clients[0].model, policy: VERIFY.sourcePolicyVersion,
  strategy: "legacy", body_fetch: fetchBody, stages: STAGES, case_count: selected.length, cases: [] };
async function runCase(ai, store, input) {
    const row = goldById.get(input.case_id);
    if (!row) return { case_id: input.case_id, error: "没有 gold" };
    const entry = { case_id: input.case_id, phase: input.phase, layer: row.layer, family_id: row.family_id ?? null,
      expected_truth: row.expected_truth, must_abstain: row.must_abstain, gap_type: row.gap?.type ?? null };
    if (STAGES.includes("extract")) {
      try { entry.extract = await runExtract(ai, store, input, row); }
      catch (error) { entry.extract = { error: String(error?.message ?? error) }; }
    }
    if (STAGES.includes("judge")) {
      // 只按发布清单里的任务跑：pending 明确跳过并记账，绝不用片段级 expected_truth 给补查题计分
      const tasks = selectedTasks.filter((t) => t.case_id === input.case_id);
      entry.judge = [];
      entry.skipped_pending = tasks.filter((t) => expectedForTask(t) === "pending").map((t) => t.task_id);
      const skippedNotEval = tasks.filter((t) => expectedForTask(t) === null).map((t) => t.task_id);
      if (skippedNotEval.length) entry.skipped_not_evaluable = skippedNotEval;
      for (const task of tasks.filter((t) => { const e = expectedForTask(t); return e !== "pending" && e !== null; })) {
        const snapshot = task.snapshot_id ? snapshots.get(task.snapshot_id) : null;
        if (!snapshot) { entry.judge.push({ task_id: task.task_id, error: "快照缺失" }); continue; }
        try {
          entry.judge.push({ task_id: task.task_id, claim_id: task.claim_id, expected: expectedForTask(task),
            ...(await runJudge(ai, store, input, task, snapshot)) });
        } catch (error) { entry.judge.push({ task_id: task.task_id, claim_id: task.claim_id, error: String(error?.message ?? error) }); }
      }
    }
    return entry;
}
let next = 0;
let completed = 0;
await Promise.all(clients.map(async (ai) => {
  const store = createStore();
  try {
    while (next < selected.length) {
      const index = next++;
      const entry = await runCase(ai, store, selected[index]);
      report.cases[index] = entry;
      const parts = [`[${++completed}/${selected.length}]`, entry.case_id, entry.layer];
      if (entry.error) parts.push(entry.error);
      if (entry.extract) parts.push(entry.extract.error ?? `抽取 ${entry.extract.claims_count} 条${entry.extract.main_hit.index === null ? " 未命中" : " 命中"}`);
      for (const j of entry.judge ?? []) parts.push(`${j.task_id} ${j.error ?? j.verdicts?.[0]?.assessment ?? j.status}`);
      console.log(parts.filter(Boolean).join("  "));
    }
  } finally { store.close(); }
}));

if (DETERMINISM) {
  const input = inputs.find((row) => row.case_id === DETERMINISM);
  const row = goldById.get(DETERMINISM);
  const candidate = (row?.candidates ?? []).find((c) => c.claim_id === row?.main_claim_id && snapshotFor(input.case_id, c));
  if (!input || !candidate) report.determinism = { case_id: DETERMINISM, error: "缺主断言或快照" };
  else {
    const store2 = createStore();
    try {
      const snapshot = snapshots.get(snapshotFor(input.case_id, candidate));
      const first = await runJudge(clients[0], store2, input, candidate, snapshot);
      const second = await runJudge(clients[0], store2, input, candidate, snapshot);
      report.determinism = { case_id: DETERMINISM, same_candidate_hash: first.candidate_hash === second.candidate_hash,
        same_assessment: JSON.stringify(first.verdicts) === JSON.stringify(second.verdicts),
        same_source_order: JSON.stringify((first.verdicts[0]?.sources ?? []).map((s) => s.url)) === JSON.stringify((second.verdicts[0]?.sources ?? []).map((s) => s.url)),
        candidate_hash: first.candidate_hash };
    } finally { store2.close(); }
  }
}

report.finished_at = new Date().toISOString();
report.usage = {};
for (const ai of clients) for (const [key, count] of Object.entries(ai.usageStats())) {
  report.usage[key] = (report.usage[key] ?? 0) + count;
}
report.search_requests = 0;
let bodyFetchRequests = 0;
for (const c of report.cases) for (const j of c?.judge ?? []) bodyFetchRequests += Number(j?.body_ledger?.pages ?? 0);
report.body_fetch_requests = bodyFetchRequests;
report.fee_cny = feeOf(report.usage);
writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
const netSummary = fetchBody
  ? "（" + report.cases.length + " 例；模型 HTTP 尝试 " + (report.usage.http_attempts ?? 0) + " 次；博查出网 0 次；冻结正文离线读取 " + report.body_fetch_requests + " 次）"
  : "（" + report.cases.length + " 例；模型 HTTP 尝试 " + (report.usage.http_attempts ?? 0) + " 次；博查与正文出网 0 次）";
console.log("报告：" + OUT + netSummary);

// DeepSeek 单价（元/百万 token，与 tools/benchmark-verify.mjs 同口径）；博查与第三方正文出网恒为 0。
function feeOf(usage) {
  const rates = { cache_hit_per_million: 0.02, cache_miss_per_million: 1, output_per_million: 4 };
  const deepseek = ((usage.prompt_cache_hit_tokens ?? 0) * rates.cache_hit_per_million
    + (usage.prompt_cache_miss_tokens ?? 0) * rates.cache_miss_per_million
    + (usage.completion_tokens ?? 0) * rates.output_per_million) / 1_000_000;
  return { deepseek_reported: deepseek, bocha: 0, total: deepseek };
}
