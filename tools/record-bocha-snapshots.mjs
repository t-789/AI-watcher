// 一次采集博查：按规范化查询串行录制真实检索结果，冻结成只读快照。
// 用法：node tools/record-bocha-snapshots.mjs [--dir <数据集目录>] [--phase trial|all] [--cap 350] [--dry] [--fetch-bodies] [--bodies-only] [--include-tier3-urls <列表或文件>] [--force-bodies]
// 约定：不使用 --dry 会发出计费请求。每个查询最多一次，失败按原因登记，不伪造空包。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SEARCH } from "../src/core/constants.js";
import { createSearch } from "../src/server/search.js";
import { freezeBodiesForSnapshots, parseTier3UrlList } from "./lib/body-freezer.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const PHASE = value("--phase", "all");
const CAP = Number(value("--cap", "350"));
const DRY = args.includes("--dry");
const FETCH_BODIES = args.includes("--fetch-bodies");
const BODIES_ONLY = args.includes("--bodies-only");
const FORCE_BODIES = args.includes("--force-bodies");
const TIER3_URLS_ARG = value("--include-tier3-urls", "");
const EXTRA_TIER3_URLS = parseTier3UrlList(
  TIER3_URLS_ARG && existsSync(resolve(process.cwd(), TIER3_URLS_ARG))
    ? resolve(process.cwd(), TIER3_URLS_ARG)
    : TIER3_URLS_ARG,
);
const RUNS = join(DIR, "runs");
const SNAPS = join(DIR, "snapshots");
const ATTEMPTS = join(RUNS, "attempts.jsonl");

const jsonl = (path) => !existsSync(path) ? [] : readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const sha1 = (text) => createHash("sha1").update(text).digest("hex");
const utc = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

function codeVersion() {
  try {
    const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).split("\n")
      .filter((l) => l.trim() && !/^\?\? (fixtures\/verify-eval\/authored-bocha-v1|ignore\/)/.test(l)).map((l) => l.slice(3).trim());
    return { commit, dirty_files: dirty };
  } catch { return { commit: "unknown", dirty_files: [] }; }
}

const inputs = jsonl(join(DIR, "inputs.jsonl"));
const queries = jsonl(join(DIR, "queries.jsonl"));
if (!BODIES_ONLY && !queries.length) { console.error("没有查询可录：" + join(DIR, "queries.jsonl")); process.exit(1); }
if (!existsSync(SNAPS) && !DRY && !BODIES_ONLY) mkdirSync(SNAPS, { recursive: true });
if (!existsSync(RUNS) && !DRY) mkdirSync(RUNS, { recursive: true });

const phaseOf = new Map(inputs.map((row) => [row.case_id, row.phase]));
const wanted = (query) => PHASE === "all" || (query.case_ids ?? []).some((id) => phaseOf.get(id) === PHASE);

// 同一 cleanQuery 只能有一份快照：重复登记是写作错误，先报出来
const byClean = new Map();
for (const query of queries) {
  if (!byClean.has(query.clean_query)) byClean.set(query.clean_query, []);
  byClean.get(query.clean_query).push(query);
}
for (const [clean, list] of byClean) {
  if (list.length > 1) {
    const ids = new Set(list.flatMap((q) => q.case_ids ?? []));
    if (!list.every((q) => q.snapshot_id) && list.length > 1) console.warn("提醒：同一查询被登记了 " + list.length + " 次，将共用一份快照：" + clean + "（" + [...ids].join(",") + "）");
  }
}

// 快照索引：gold 里留空的 snapshot_id 由此解析，避免写作方改写已交付的 gold。
const INDEX = join(SNAPS, "index.json");
const indexRows = existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, "utf8")) : [];
const writeIndex = () => writeFileSync(INDEX, JSON.stringify(indexRows, null, 2) + "\n");
const existing = new Map(); // clean_query -> snapshot 文件
if (existsSync(SNAPS)) for (const name of readdirSync(SNAPS)) {
  if (!name.endsWith(".json")) continue;
  const snap = JSON.parse(readFileSync(join(SNAPS, name), "utf8"));
  if (snap.provider === "bocha" && snap.clean_query) existing.set(snap.clean_query, snap);
}

const spent = jsonl(ATTEMPTS).reduce((sum, row) => sum + (Number(row.attempts) || 0), 0);
if (spent >= CAP) { console.error("已用 " + spent + " 次 / 上限 " + CAP + "，停止录制"); process.exit(2); }

// --reindex：不联网，只按当前 queries.jsonl 重算快照索引（写作方改了 case_ids/claim_ids 后同步）
if (args.includes("--reindex")) {
  const rows = [];
  for (const [clean, list] of byClean) {
    const snap = existing.get(clean);
    if (!snap) continue;
    const query = list.find((q) => (q.purpose ?? "main_claim") === "main_claim") ?? list[0];
    rows.push({ snapshot_id: snap.snapshot_id, query_id: query.query_id, clean_query: clean,
      purpose: query.purpose ?? "main_claim", case_ids: [...new Set(list.flatMap((q) => q.case_ids ?? []))],
      claim_ids: [...new Set(list.flatMap((q) => q.claim_ids ?? []))], recorded_at: snap.captured_at,
      raw_count: (snap.raw_entries ?? []).length, candidate_count: (snap.candidates ?? []).length, http_ok: snap.http?.ok === true });
  }
  indexRows.length = 0;
  indexRows.push(...rows);
  writeIndex();
  console.log("已重算索引 " + rows.length + " 条（未联网）");
  process.exit(0);
}

const STUB = args.includes("--stub");
if (BODIES_ONLY) {
  const bodySummary = await freezeBodiesForSnapshots({
    dir: DIR,
    extraTier3Urls: EXTRA_TIER3_URLS,
    force: FORCE_BODIES,
    stubBodies: STUB,
    dry: DRY,
  });
  console.log(
    (DRY ? "[dry] " : "") + "正文冻结（仅 bodies/）：目标 URL " + bodySummary.total_urls
    + " · 新抓 " + bodySummary.fetched + " · 复用 " + bodySummary.reused
    + " · 成功 " + bodySummary.ok_count + " · 失败 " + bodySummary.failed_count,
  );
  process.exit(0);
}

// --purpose main_claim|supplementary：主查与补查分开录，补查只在触发条件真的满足时才录
const PURPOSE = value("--purpose", "all");
const ONLY_IDS = String(value("--only", "")).split(",").map((s) => s.trim()).filter(Boolean);
const pending = [...byClean.entries()].filter(([clean, list]) => wanted(list[0]) && !existing.has(clean)
  && (PURPOSE === "all" || list.some((q) => (q.purpose ?? "main_claim") === PURPOSE))
  && (!ONLY_IDS.length || list.some((q) => ONLY_IDS.some((id) => q.query_id === id || q.query_id.endsWith("/" + id)))));
console.log("待录查询 " + pending.length + " 条；已用 " + spent + "/" + CAP + " 次；已有快照 " + existing.size + " 份");
if (DRY) {
  for (const [clean] of pending) console.log("  " + clean);
  if (FETCH_BODIES) {
    const bodyDry = await freezeBodiesForSnapshots({
      dir: DIR,
      extraTier3Urls: EXTRA_TIER3_URLS,
      force: FORCE_BODIES,
      dry: true,
    });
    console.log("[dry] 已有快照拟冻结正文 URL " + bodyDry.total_urls + " 条");
  }
  process.exit(0);
}

const code = codeVersion();
const captured = [];
const stubBody = (query) => ({ code: 200, data: { webPages: { value: [
  { name: "国家统计局 2023 年国民经济和社会发展统计公报", url: "https://www.stats.gov.cn/sj/zxfb/202402/t20240228_1947915.html",
    snippet: "初步核算，全年国内生产总值1260582亿元，比上年增长5.2%。", summary: "初步核算，全年国内生产总值1260582亿元，按不变价格计算，比上年增长5.2%。", siteName: "国家统计局", datePublished: "2024-02-29T00:00:00+08:00" },
  { name: "无关页面", url: "https://example.org/other", snippet: "与查询无关的内容", summary: "", siteName: "example", datePublished: null },
] } }, queryContext: { originalQuery: query } });
const fetchImpl = async (url, init) => {
  const text = STUB ? JSON.stringify(stubBody(JSON.parse(String(init?.body ?? "{}"))?.query ?? "")) : null;
  if (STUB) {
    captured.push({ url: String(url), status: 200, text });
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  }
  const response = await fetch(url, init);
  const body = await response.text();
  captured.push({ url: String(url), status: response.status, text: body });
  return { ok: response.ok, status: response.status, json: async () => JSON.parse(body) };
};
// 产品服务不再从环境变量取 Key；这里显式读，--stub 时用离线桩而不是空 Key。
const BOCHA_KEY = STUB ? "stub-offline" : String(process.env.BOCHA_API_KEY ?? "").trim();
const service = createSearch({ provider: "bocha", fetchImpl, apiKey: BOCHA_KEY, dailyBudget: 0, cachePath: STUB ? null : join(RUNS, "search-cache-bocha.jsonl") });
if (service.mode !== "live") { console.error("检索不可用：" + service.status().reason); process.exit(1); }

let spentNow = spent;
const report = { started_at: utc(), phase: PHASE, cap: CAP, spent_before: spent, queries: [], stopped: null };

for (const [clean, list] of pending) {
  if (spentNow >= CAP) { report.stopped = "cap_reached"; break; }
  const query = list[0];
  captured.length = 0;
  const result = await service.search(query.query);
  const attempts = Number(result?.notes?.requests ?? 0);
  spentNow += attempts;
  const status = captured.length ? captured.at(-1).status : null;
  const entry = { at: utc(), query_id: query.query_id, clean_query: clean, attempts, ok: Boolean(result?.ok), reason: result?.ok ? null : (result?.notes?.reason ?? "unknown") };
  appendFileSync(ATTEMPTS, JSON.stringify(entry) + "\n");

  if (!result.ok) {
    console.warn("失败 " + clean + " → " + entry.reason + "（发出 " + attempts + " 次）");
    report.queries.push({ ...entry, snapshot_id: null });
    if (entry.reason === "auth_failed" || entry.reason === "quota_exhausted" || entry.reason === "budget_exhausted") {
      report.stopped = entry.reason;
      break;
    }
    continue;
  }
  const body = captured.length ? JSON.parse(captured.at(-1).text) : null;
  if (!body) {
    console.warn("命中检索缓存但没有原始响应体，无法冻结原始条目：" + clean);
    report.queries.push({ ...entry, snapshot_id: null, note: "cache_only" });
    continue;
  }
  const rawList = body?.data?.webPages?.value ?? body?.webPages?.value ?? [];
  const rawEntries = (Array.isArray(rawList) ? rawList : []).map((item, index) => ({
    index: index + 1,
    url: item.url ?? "",
    title: (item.name ?? "").slice(0, 300),
    snippet: item.snippet ?? "",
    summary: item.summary ?? "",
    date_published: item.datePublished ?? null,
    site_name: item.siteName ?? null,
  }));
  const rawIndexByUrl = new Map(rawEntries.map((e) => [e.url.replace(/\/+$/, ""), e.index]));
  const candidates = (result.results ?? []).map((item) => {
    const index = rawIndexByUrl.get(String(item.url).replace(/\/+$/, "")) ?? null;
    if (index === null) console.warn("候选 URL 对不上原始条目，需人工检查：" + item.url);
    return { index, url: item.url, title: item.title, snippet: item.snippet, summary: item.summary ?? null,
      date: item.published_at ?? null, site: item.site ?? null };
  });
  const dropped = (result.results ?? []).length === rawEntries.length ? [] : rawEntries
    .filter((e) => !candidates.some((c) => c.url === e.url))
    .map((e) => ({ index: e.index, url: e.url, title: e.title, reason: "postProcess 丢弃（相关度、整词命中、重复或无效）" }));
  const payload = {
    snapshot_id: "S-" + sha256(clean + "|" + utc()).slice(0, 8).toUpperCase(),
    query_id: query.query_id, provider: "bocha", query: query.query, clean_query: clean,
    request: { freshness: "noLimit", summary: true, count: SEARCH.maxResults * 2 },
    filters: { maxResults: SEARCH.maxResults, minRelevance: SEARCH.minRelevance, minFullTerms: SEARCH.minFullTerms, snippetMaxChars: SEARCH.snippetMaxChars },
    captured_at: utc(), code,
    http: { attempts, status, ok: true, reason: null, from_cache: Boolean(result?.notes?.from_cache) },
    raw_entries: rawEntries, candidates, dropped,
  };
  payload.sha256 = { raw_entries: sha256(JSON.stringify(rawEntries)), candidates: sha256(JSON.stringify(candidates)) };
  payload.sha256.file = sha256(JSON.stringify({ ...payload, sha256: undefined }));
  writeFileSync(join(SNAPS, payload.snapshot_id + ".json"), JSON.stringify(payload, null, 2) + "\n");
  const indexRow = { snapshot_id: payload.snapshot_id, query_id: query.query_id, clean_query: clean,
    purpose: query.purpose ?? "main_claim",
    case_ids: query.case_ids ?? [], claim_ids: query.claim_ids ?? [], recorded_at: payload.captured_at,
    raw_count: rawEntries.length, candidate_count: candidates.length, http_ok: true };
  const at = indexRows.findIndex((row) => row.snapshot_id === payload.snapshot_id);
  if (at >= 0) indexRows[at] = indexRow; else indexRows.push(indexRow);
  writeIndex();
  console.log("已录 " + clean + " → " + payload.snapshot_id + "（原始 " + rawEntries.length + "，候选 " + candidates.length + "，发出 " + attempts + " 次）");
  report.queries.push({ ...entry, snapshot_id: payload.snapshot_id, raw: rawEntries.length, candidates: candidates.length });
}

if (FETCH_BODIES) {
  const bodySummary = await freezeBodiesForSnapshots({
    dir: DIR,
    extraTier3Urls: EXTRA_TIER3_URLS,
    force: FORCE_BODIES,
    stubBodies: STUB,
  });
  report.bodies = {
    total_urls: bodySummary.total_urls,
    fetched: bodySummary.fetched,
    reused: bodySummary.reused,
    ok_count: bodySummary.ok_count,
    failed_count: bodySummary.failed_count,
  };
  console.log(
    "正文冻结：目标 URL " + bodySummary.total_urls
    + " · 新抓 " + bodySummary.fetched + " · 复用 " + bodySummary.reused
    + " · 成功 " + bodySummary.ok_count + " · 失败 " + bodySummary.failed_count,
  );
}

report.finished_at = utc();
report.spent_after = spentNow;
report.requests_total = report.queries.reduce((n, q) => n + q.attempts, 0);
writeFileSync(join(RUNS, "record-" + report.started_at.replace(/[:]/g, "") + ".json"), JSON.stringify(report, null, 2) + "\n");
console.log("本次发出 " + report.requests_total + " 次；累计 " + spentNow + "/" + CAP + (report.stopped ? "；提前停止：" + report.stopped : ""));
process.exitCode = report.stopped ? 2 : 0;
