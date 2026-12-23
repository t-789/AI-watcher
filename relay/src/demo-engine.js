// 在线体验站（/demo）编排服务：
// - 会话管理（链接/BV/短链/嵌入代码解析 + 精选预置直通）
// - ASR 音频切片转发与累计转写分段
// - 懒加载复用主仓库完整事实核验与多视角引擎（独立 demo-engine.db）
// - 结果缓存 + 单 IP 日限额 + 单 IP 频率 + 全站日总量熔断（与公测配额完全隔离）
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dayKey } from "./config.js";
import { buildEmbedUrl, buildVideoUrl, fetchPublicVideoMeta, resolveBilibiliInput } from "./demo-input.js";
import { loadDemoPresets } from "./demo-presets.js";
import { createDemoAsrManager } from "./demo-asr.js";

const SESSION_TTL_MS = 30 * 60_000;
const JOB_TTL_MS = 30 * 60_000;
const CACHE_TTL_MS = 24 * 60 * 60_000;
const MAX_SESSIONS = 200;
const MAX_JOBS = 200;
const MAX_CACHE = 200;
const MAX_MANUAL_TEXT_CHARS = 6000;
const MAX_SESSION_SEGMENTS = 500;
const MAX_QUEUED_JOBS = 20;
const ENGINE_INIT_RETRY_COOLDOWN_MS = 30_000;
const DB_RETENTION_MS = 7 * 24 * 60 * 60_000;
const DB_CLEANUP_INTERVAL_MS = 24 * 60 * 60_000;
const DB_MAX_DEMO_ITEMS = 500;
const VALID_ROLE_IDS = new Set([
  "research_methods",
  "engineering",
  "economics",
  "law_policy",
  "society_stakeholders",
  "ethics",
  "media_literacy",
  "public_health",
]);
const DEMO_DB_TABLES = [
  "transcript_segments",
  "watch_coverage",
  "verifications",
  "verify_feedback",
  "verify_progress",
  "debug_records",
  "perspective_runs",
  "perspective_auto",
  "perspective_feedback",
  "perspective_success_cache",
  "items",
];

// 清理 demo-engine.db 中超过保留期或超出总量的历史 demo:* 记录，排除当前活跃任务引用的 content_id。
export function pruneDemoEngineDb(dbFile, cutoffMs, activeContentIds = new Set()) {
  if (!dbFile || dbFile === ":memory:" || !existsSync(dbFile)) return 0;
  let db;
  try {
    db = new DatabaseSync(dbFile);
    db.exec("PRAGMA busy_timeout = 2000");
    const rows = db.prepare(
      "SELECT content_id, fetched_at FROM items WHERE content_id LIKE 'demo:%' ORDER BY COALESCE(fetched_at, 0) DESC, content_id ASC",
    ).all();
    const toDelete = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const cid = String(row?.content_id ?? "");
      if (!cid || activeContentIds.has(cid)) continue;
      const fetchedAt = Number(row?.fetched_at);
      const expired = !Number.isFinite(fetchedAt) || fetchedAt < cutoffMs;
      const overflow = i >= DB_MAX_DEMO_ITEMS;
      if (expired || overflow) toDelete.push(cid);
    }
    if (!toDelete.length) return 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const table of DEMO_DB_TABLES) {
        try {
          const stmt = db.prepare(`DELETE FROM ${table} WHERE content_id = ?`);
          for (const cid of toDelete) stmt.run(cid);
        } catch {
          // 可选表在旧结构中可能不存在，忽略单表缺失。
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
    return toDelete.length;
  } catch (err) {
    console.warn("[demo] 清理 demo-engine.db 失败：", err?.message ?? err);
    return 0;
  } finally {
    try { db?.close?.(); } catch {}
  }
}

const ENGINE_ROOT_CANDIDATES = [
  // 服务器 rsync 部署目录：/opt/ai-watcher-relay/engine/
  fileURLToPath(new URL("../engine", import.meta.url)),
  // 本地仓库开发目录：<repo>/
  fileURLToPath(new URL("../..", import.meta.url)),
];

function findEngineRoot() {
  for (const root of ENGINE_ROOT_CANDIDATES) {
    if (
      existsSync(join(root, "src", "server", "verifier.js"))
      && existsSync(join(root, "src", "features", "perspectives", "service.js"))
      && existsSync(join(root, "config", "fact-verification", "tier-1.json"))
    ) {
      return root;
    }
  }
  return null;
}

function sha256Short(text) {
  return createHash("sha256").update(String(text ?? "")).digest("hex").slice(0, 16);
}

function makeId(prefix) {
  return `${prefix}_${randomBytes(12).toString("base64url")}`;
}

function trimMap(map, maxSize, isExpired) {
  for (const [key, entry] of map) {
    if (isExpired(entry)) map.delete(key);
  }
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function splitManualTextToSegments(rawText, startT = 0) {
  const cleaned = String(rawText ?? "").replace(/\r\n/g, "\n").trim().slice(0, MAX_MANUAL_TEXT_CHARS);
  if (!cleaned) return [];
  const pieces = cleaned
    .split(/(?<=[。！？；\n!?])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 2);
  const out = [];
  let cursor = Math.max(0, startT);
  for (const text of pieces.slice(0, 200)) {
    const estDur = Math.max(2, Math.min(18, Math.round(text.length / 4.5)));
    out.push({
      t: cursor,
      t_end: cursor + estDur,
      text: text.slice(0, 400),
      source: "cc",
    });
    cursor += estDur;
  }
  return out;
}

function mergeSegments(asrSegments, manualSegments) {
  const list = [];
  const seen = new Set();
  for (const seg of [...asrSegments, ...manualSegments]) {
    const text = String(seg?.text ?? "").trim();
    if (!text) continue;
    const key = `${seg?.source === "asr" ? "asr" : "cc"}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      t: Number.isFinite(Number(seg?.t)) ? Math.max(0, Number(seg.t)) : 0,
      t_end: Number.isFinite(Number(seg?.t_end)) ? Math.max(0, Number(seg.t_end)) : 0,
      text: text.slice(0, 400),
      source: seg?.source === "asr" ? "asr" : "cc",
    });
  }
  return list.slice(0, MAX_SESSION_SEGMENTS);
}

function buildInputSourceSummary(segments) {
  let asrChars = 0;
  let manualChars = 0;
  for (const seg of segments) {
    if (seg.source === "asr") asrChars += seg.text.length;
    else manualChars += seg.text.length;
  }
  return {
    segment_count: segments.length,
    total_chars: asrChars + manualChars,
    asr_chars: asrChars,
    manual_chars: manualChars,
    has_asr: asrChars > 0,
    has_manual: manualChars > 0,
  };
}

const INTERNAL_REASON_RE = /^[a-z0-9_]+$/;
const FALLBACK_REASON_MAP = {
  strong_contradict: "检索到的权威或公开来源与视频这句说法不一致。",
  weak_contradict: "已有公开报道给出了与视频不同的内容，建议进一步核对。",
  conflicting: "不同公开来源对这句说法存在分歧，建议结合多方资料判断。",
  strong_support: "已有权威来源印证了这句说法。",
  weak_support: "已有公开来源支持这句说法，但独立来源数量仍有限。",
  undetermined: "当前公开资料不足以支撑明确结论，暂保留待补证。",
};

function extractHeadlineLine(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return "";
  for (const line of rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith("视频中的这句话：") || line.startsWith("· ") || line.startsWith("相关链接") || line.startsWith("依据范围：") || line.startsWith("检索时间：")) {
      continue;
    }
    return line;
  }
  return "";
}

function humanizeReason(v) {
  const guardianReason = typeof v?.guardian_summary === "string"
    ? v.guardian_summary
    : v?.guardian_summary?.reason;
  const candidates = [extractHeadlineLine(v?.text), guardianReason, v?.reason];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim() && !INTERNAL_REASON_RE.test(c.trim())) {
      return c.trim();
    }
  }
  return FALLBACK_REASON_MAP[v?.assessment] ?? FALLBACK_REASON_MAP.undetermined;
}

const SUSPICIOUS_ORDER = { strong_contradict: 0, conflicting: 1, weak_contradict: 2 };
const OTHER_ORDER = { strong_support: 0, weak_support: 1, undetermined: 2 };

function sortVerifications(list) {
  const suspicious = [];
  const others = [];
  for (const item of list) {
    if (Object.hasOwn(SUSPICIOUS_ORDER, item.assessment)) suspicious.push(item);
    else others.push(item);
  }
  const byTime = (a, b) => {
    const ta = Number.isFinite(a.claim_t) ? a.claim_t : Infinity;
    const tb = Number.isFinite(b.claim_t) ? b.claim_t : Infinity;
    return ta - tb;
  };
  suspicious.sort((a, b) => (SUSPICIOUS_ORDER[a.assessment] - SUSPICIOUS_ORDER[b.assessment]) || byTime(a, b));
  others.sort((a, b) => ((OTHER_ORDER[a.assessment] ?? 3) - (OTHER_ORDER[b.assessment] ?? 3)) || byTime(a, b));
  return [...suspicious, ...others];
}

function sanitizeSourceItem(s) {
  const tier = Number.isFinite(Number(s?.fact_source?.tier))
    ? Number(s.fact_source.tier)
    : (Number.isFinite(Number(s?.tier)) ? Number(s.tier) : 3);
  return {
    title: String(s?.title ?? s?.site ?? s?.url ?? "公开资料"),
    url: String(s?.url ?? ""),
    site: String(s?.site ?? ""),
    publisher: String(s?.fact_source?.publisher ?? s?.publisher ?? s?.site ?? ""),
    tier,
    stance: String(s?.stance ?? "neutral"),
    fact_vote: s?.fact_vote !== false,
    diff: typeof s?.diff === "string" ? s.diff : null,
    evidence: s?.evidence === "web_body" ? "web_body" : "search_snippet",
    quote: typeof s?.quote === "string" ? s.quote : (typeof s?.snippet === "string" ? s.snippet : ""),
    date: s?.date ?? null,
  };
}

function sanitizeHomophoneCorrection(raw) {
  if (!raw || typeof raw !== "object") return null;
  const original = typeof raw.original === "string" ? raw.original.trim() : "";
  const corrected = typeof raw.corrected === "string" ? raw.corrected.trim() : "";
  if (!original || !corrected || original === corrected) return null;
  return { original, corrected };
}

function sanitizeQueryCorrections(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== "object") continue;
    const kind = typeof entry.kind === "string" ? entry.kind : "";
    const original = typeof entry.original === "string" ? entry.original.trim() : "";
    const corrected = typeof entry.corrected === "string" ? entry.corrected.trim() : "";
    if (!original || !corrected || original === corrected) continue;
    out.push({ kind, original, corrected, verified: entry.verified === true });
  }
  return out;
}

function sanitizeVerification(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rows = Array.isArray(raw.verifications) ? raw.verifications : [];
  const mapped = rows.slice(0, 40).map((v) => {
    const rawSources = Array.isArray(v?.assessment_sources) && v.assessment_sources.length
      ? v.assessment_sources
      : (Array.isArray(v?.sources) ? v.sources : []);
    const rawRelated = Array.isArray(v?.assessment_related) && v.assessment_related.length
      ? v.assessment_related
      : (Array.isArray(v?.related) ? v.related : []);
    const reason = humanizeReason(v);
    const assessmentReason = typeof v?.assessment_reason === "string" && v.assessment_reason
      ? v.assessment_reason
      : (typeof v?.reason === "string" && INTERNAL_REASON_RE.test(v.reason.trim()) ? v.reason.trim() : null);
    const parts = Array.isArray(v?.parts)
      ? v.parts.slice(0, 12).map((p) => ({
        year: p?.year ?? null,
        text: typeof p?.text === "string" ? p.text : null,
        assessment: String(p?.assessment ?? "undetermined"),
        assessment_label: String(p?.assessment_label ?? ""),
        assessment_reason: typeof p?.assessment_reason === "string" ? p.assessment_reason : null,
        sources: Array.isArray(p?.sources) ? p.sources.slice(0, 6).map(sanitizeSourceItem) : [],
      }))
      : [];
    return {
      claim_text: String(v?.claim_text ?? v?.claim?.text ?? ""),
      claim_kind: String(v?.claim_kind ?? v?.claim?.kind ?? ""),
      claim_t: Number.isFinite(Number(v?.claim_t ?? v?.claim?.t)) ? Number(v?.claim_t ?? v?.claim?.t) : null,
      assessment: String(v?.assessment ?? "undetermined"),
      assessment_label: String(v?.assessment_label ?? ""),
      assessment_reason: assessmentReason,
      verdict: String(v?.verdict ?? "undetermined"),
      reason,
      guardian_summary: reason,
      checked_at: Number.isFinite(Number(v?.checked_at)) ? Number(v.checked_at) : null,
      evidence_scope: v?.evidence_scope ?? null,
      basis: v?.basis ?? null,
      parts,
      homophone_correction: sanitizeHomophoneCorrection(v?.homophone_correction ?? v?.claim?.context?.homophone_correction),
      query_corrections: sanitizeQueryCorrections(v?.query_corrections ?? v?.claim?.context?.query_corrections),
      sources: rawSources.slice(0, 10).map(sanitizeSourceItem),
      related: rawRelated.filter((s) => s && s.url).slice(0, 5).map(sanitizeSourceItem),
    };
  });
  const deferred = Array.isArray(raw.deferred)
    ? raw.deferred.slice(0, 30).map((d) => ({
      reason: typeof d?.reason === "string" ? d.reason : null,
      text: typeof d?.text === "string" ? d.text : null,
    }))
    : [];
  return {
    status: raw.status ?? "idle",
    gate: raw.gate ? { status: raw.gate.status ?? "eligible", reason: raw.gate.reason ?? null } : null,
    summary: typeof raw.summary === "string" ? raw.summary : null,
    deferred,
    verifications: sortVerifications(mapped),
  };
}

function sanitizeObserved(raw) {
  if (!raw || typeof raw !== "object") return null;
  const passages = Array.isArray(raw.passages)
    ? raw.passages.slice(0, 20).map((p) => ({
      t_ms: Number.isFinite(Number(p?.t_ms)) ? Number(p.t_ms) : 0,
      end_ms: Number.isFinite(Number(p?.end_ms)) ? Number(p.end_ms) : 0,
    }))
    : [];
  return {
    title: typeof raw.title === "string" ? raw.title : "",
    gaps: Boolean(raw.gaps),
    has_asr: Boolean(raw.has_asr),
    asr_segments: Number.isFinite(Number(raw.asr_segments)) ? Number(raw.asr_segments) : 0,
    cc_segments: Number.isFinite(Number(raw.cc_segments)) ? Number(raw.cc_segments) : 0,
    passages,
  };
}

function sanitizePerspectives(raw) {
  if (!raw || typeof raw !== "object") return null;
  const evTitle = raw.event
    ? (String(raw.event.title ?? "").trim() || `${raw.event.entity ?? ""}${raw.event.action ?? ""}`.trim())
    : "";
  const expertCards = Array.isArray(raw.expert_cards) ? raw.expert_cards : [];
  const roleIds = Array.isArray(raw.role_ids) ? raw.role_ids.filter((r) => typeof r === "string" && r) : [];
  const lastRoleId = raw.last_role_id ?? roleIds[0] ?? expertCards[0]?.role_id ?? null;
  const claim = raw.claim && typeof raw.claim === "object"
    ? {
      quote: typeof raw.claim.quote === "string" ? raw.claim.quote : "",
      t_ms: Number.isFinite(Number(raw.claim.t_ms)) ? Number(raw.claim.t_ms) : null,
    }
    : null;
  return {
    run_id: typeof raw.run_id === "string" && raw.run_id ? raw.run_id : null,
    status: raw.status ?? "idle",
    core_status: raw.core_status ?? null,
    expert_status: raw.expert_status ?? null,
    expert_failure_kind: raw.expert_failure_kind ?? null,
    expert_notice: raw.expert_notice ?? null,
    model_notice: raw.model_notice ?? null,
    summary: typeof raw.summary === "string" ? raw.summary : null,
    event: raw.event ? { id: raw.event.id ?? null, title: evTitle } : null,
    overview: Array.isArray(raw.overview) ? raw.overview : [],
    context: Array.isArray(raw.context) ? raw.context : [],
    evidence: Array.isArray(raw.evidence) ? raw.evidence.slice(0, 16) : [],
    references: Array.isArray(raw.references) ? raw.references.slice(0, 16) : [],
    viewpoints: Array.isArray(raw.viewpoints) ? raw.viewpoints.slice(0, 12) : [],
    viewpoint_status: raw.viewpoint_status ?? null,
    related_picks: Array.isArray(raw.related_picks) ? raw.related_picks.slice(0, 10) : [],
    observed: sanitizeObserved(raw.observed),
    checked_at: Number.isFinite(Number(raw.checked_at)) ? Number(raw.checked_at) : null,
    claim,
    roles: Array.isArray(raw.roles) ? raw.roles : [],
    role_ids: roleIds,
    recommended_role: raw.recommended_role ?? null,
    last_role_id: lastRoleId,
    expert_cards: expertCards,
    expert_cache: raw.expert_cache && typeof raw.expert_cache === "object" ? raw.expert_cache : {},
    fallback: raw.fallback ?? null,
    transcript: raw.transcript ?? null,
  };
}

async function createRealEngine({ config, memoryStore = false, now }) {
  const root = findEngineRoot();
  if (!root) {
    throw new Error("engine_not_found");
  }
  const importRel = (rel) => import(pathToFileURL(join(root, rel)).href);

  const [
    { createStore },
    { createAI, keywordLabel },
    { createVerificationSearch, createBochaJev, createPageReader },
    { createLocalLabel, LOCAL_LABEL_VERSION },
    { loadStreamAnalysisConfig, checkStreamAnalysisConfig },
    { createVerifier },
    { createPerspectives },
  ] = await Promise.all([
    importRel("src/server/store.js"),
    importRel("src/server/ai.js"),
    importRel("src/server/search.js"),
    importRel("src/server/local-label.js"),
    importRel("src/server/stream-analysis/config.js"),
    importRel("src/server/verifier.js"),
    importRel("src/features/perspectives/service.js"),
  ]);

  const dbFile = memoryStore ? ":memory:" : join(config.dataDir, "demo-engine.db");
  const store = createStore({ file: dbFile, profileId: "demo" });

  const resolveModelConfig = () => ({
    key: config.llmApiKey,
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
  });
  const resolveBochaConfig = () => ({
    key: config.bochaApiKey,
    baseUrl: config.bochaBaseUrl,
  });
  const resolveSupplementConfig = () => (config.deepseekSearchApiKey
    ? { key: config.deepseekSearchApiKey }
    : null);
  const resolveJevConfig = () => (config.bochaJevEnabled && config.bochaApiKey
    ? { key: config.bochaApiKey, baseUrl: config.bochaJevBaseUrl }
    : null);

  const ai = createAI({
    resolveConfig: resolveModelConfig,
    cachePath: null,
    perspectiveQueue: true,
    now,
  });

  const search = createVerificationSearch({
    primary: { resolveConfig: resolveBochaConfig, cachePath: null },
    supplement: { resolveConfig: resolveSupplementConfig, cachePath: null },
    dailyBudget: Math.max(config.demoDailyGlobalLimit * 10, 200),
    now,
  });
  const jev = config.bochaJevEnabled ? createBochaJev({ resolveConfig: resolveJevConfig, cachePath: null, now }) : null;

  let localLabel = (item) => {
    const keyword = keywordLabel(item);
    return {
      source: "local",
      topics: Array.isArray(keyword.topics) ? keyword.topics : [],
      content_type: null,
      cat_l1: null,
      cat_source: "keywords",
      cat_conf: 0,
    };
  };
  try {
    const candidate = loadStreamAnalysisConfig();
    if (!checkStreamAnalysisConfig(candidate).length) {
      localLabel = createLocalLabel(candidate);
    }
  } catch {
    // 分类配置异常时回退本地关键词表
  }

  await ai.refresh();
  await search.refresh?.();
  await jev?.refresh?.();

  const pageReader = createPageReader();
  const verifier = createVerifier({
    store,
    ai,
    search,
    jev,
    manualLimit: 20,
    localLabel,
    localVersion: LOCAL_LABEL_VERSION,
    strategy: "agent",
    pageReader,
    bodyFetch: { defaultEnabled: true },
    now,
    log: (...parts) => console.warn("[demo-verifier]", ...parts),
  });
  const perspectives = createPerspectives({
    store,
    ai,
    search,
    now,
    limits: { maxConcurrent: Math.max(1, Math.min(5, Number(config.demoMaxConcurrentJobs) || 5)) },
  });

  if (!memoryStore && dbFile !== ":memory:") {
    pruneDemoEngineDb(dbFile, now() - DB_RETENTION_MS);
  }

  return {
    available: true,
    store,
    verifier,
    perspectives,
    close() {
      try { verifier.cancelAll?.(); } catch {}
      try { store.close?.(); } catch {}
    },
  };
}

export function createDemoService({
  config,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  asrManager = null,
  engineOverride = null,
  engineFactory = null,
  memoryStore = false,
} = {}) {
  const ipRpmLimit = Math.max(1, Number(config.demoIpRpm) || 20);
  const maxConcurrentJobs = Math.max(1, Math.min(5, Number(config.demoMaxConcurrentJobs) || 5));
  const dbFilePath = memoryStore ? ":memory:" : join(config.dataDir, "demo-engine.db");

  const presets = loadDemoPresets({ customFile: config.demoPresetsFile, dataDir: config.dataDir });
  const asr = asrManager ?? createDemoAsrManager({ config, now });

  const sessions = new Map();
  const jobs = new Map();
  const resultCache = new Map();
  const ipDailyCounts = new Map(); // `${day}:${ip}` -> number
  const ipRpmStamps = new Map(); // ip -> number[]
  const globalDailyCounts = new Map(); // day -> number

  let activeJobCount = 0;
  const pendingQueue = []; // { job, run }

  let engine = engineOverride;
  let engineInitPromise = null;
  let engineInitError = null;
  let engineInitFailedAt = 0;
  let lastDbCleanupAt = now();
  let closed = false;

  function activeContentIds() {
    const ids = new Set();
    for (const c of resultCache.values()) {
      if (c?.contentId) ids.add(c.contentId);
    }
    for (const j of jobs.values()) {
      if (j?.contentId && j.status === "running") ids.add(j.contentId);
    }
    return ids;
  }

  function refreshQueuePositions() {
    for (let i = 0; i < pendingQueue.length; i += 1) {
      const item = pendingQueue[i];
      const pos = i + 1;
      item.job.stage = "queued";
      item.job.queue_position = pos;
      item.job.stage_label = `当前体验人数较多，排队中（前方 ${pos} 个任务）`;
      item.job.updatedAt = now();
    }
  }

  function drainQueue() {
    while (activeJobCount < maxConcurrentJobs && pendingQueue.length > 0 && !closed) {
      const next = pendingQueue.shift();
      refreshQueuePositions();
      launchJob(next.job, next.run);
    }
  }

  function launchJob(job, runFn) {
    activeJobCount += 1;
    job.queue_position = 0;
    job.updatedAt = now();
    Promise.resolve()
      .then(() => runFn())
      .catch((err) => {
        console.warn("[demo] job crashed:", err?.message ?? err);
      })
      .finally(() => {
        activeJobCount = Math.max(0, activeJobCount - 1);
        drainQueue();
      });
  }

  function enqueueJob(job, runFn) {
    if (activeJobCount < maxConcurrentJobs) {
      launchJob(job, runFn);
      return;
    }
    pendingQueue.push({ job, run: runFn });
    refreshQueuePositions();
  }

  function isQueueFull() {
    return activeJobCount >= maxConcurrentJobs && pendingQueue.length >= MAX_QUEUED_JOBS;
  }

  async function ensureEngine() {
    if (closed) return null;
    if (engine) return engine;
    if (engineInitError) {
      if (now() - engineInitFailedAt < ENGINE_INIT_RETRY_COOLDOWN_MS) return null;
      engineInitError = null;
      engineInitFailedAt = 0;
    }
    if (engineInitPromise) return engineInitPromise;
    const factory = engineFactory ?? (() => createRealEngine({ config, memoryStore, now }));
    engineInitPromise = Promise.resolve()
      .then(() => factory())
      .then((instance) => {
        engine = instance;
        engineInitError = null;
        engineInitFailedAt = 0;
        return instance;
      })
      .catch((error) => {
        engineInitError = error;
        engineInitFailedAt = now();
        console.warn("[demo] 完整引擎未加载：", error?.message ?? error);
        return null;
      })
      .finally(() => {
        engineInitPromise = null;
      });
    return engineInitPromise;
  }

  function pruneAll() {
    const ts = now();
    const today = dayKey(ts, config.quotaTimezone);
    const rpmCutoff = ts - 60_000;
    trimMap(sessions, MAX_SESSIONS, (s) => ts - s.updatedAt > SESSION_TTL_MS);
    trimMap(jobs, MAX_JOBS, (j) => ts - j.updatedAt > JOB_TTL_MS);
    trimMap(resultCache, MAX_CACHE, (c) => ts - c.cachedAt > CACHE_TTL_MS);
    for (const key of ipDailyCounts.keys()) {
      if (!key.startsWith(`${today}:`)) ipDailyCounts.delete(key);
    }
    for (const key of globalDailyCounts.keys()) {
      if (key !== today) globalDailyCounts.delete(key);
    }
    for (const [ipKey, stamps] of ipRpmStamps) {
      while (stamps.length && stamps[0] <= rpmCutoff) stamps.shift();
      if (!stamps.length) ipRpmStamps.delete(ipKey);
    }
    if (!memoryStore && engine && !engineOverride && ts - lastDbCleanupAt >= DB_CLEANUP_INTERVAL_MS) {
      lastDbCleanupAt = ts;
      pruneDemoEngineDb(dbFilePath, ts - DB_RETENTION_MS, activeContentIds());
    }
  }

  function checkAndConsumeQuota(ip) {
    const ts = now();
    const day = dayKey(ts, config.quotaTimezone);
    const safeIp = String(ip || "unknown");

    // 单 IP 60 秒滑窗
    let stamps = ipRpmStamps.get(safeIp);
    if (!stamps) {
      stamps = [];
      ipRpmStamps.set(safeIp, stamps);
    }
    const cutoff = ts - 60_000;
    while (stamps.length && stamps[0] <= cutoff) stamps.shift();
    if (stamps.length >= ipRpmLimit) {
      return { ok: false, status: 429, code: "demo_rate_limited", message: "操作过于频繁，请稍后再试" };
    }

    // 单 IP 日上限
    const ipKey = `${day}:${safeIp}`;
    const ipUsed = ipDailyCounts.get(ipKey) ?? 0;
    if (ipUsed >= config.demoDailyIpLimit) {
      return {
        ok: false,
        status: 429,
        code: "demo_ip_limit",
        message: `今日该网络的免费体验次数（${config.demoDailyIpLimit} 次）已用完，可继续查看精选示例或下载客户端使用`,
      };
    }

    // 全站 Demo 日总量熔断
    const globalUsed = globalDailyCounts.get(day) ?? 0;
    if (globalUsed >= config.demoDailyGlobalLimit) {
      return {
        ok: false,
        status: 429,
        code: "demo_global_limit",
        message: "今日全站在线体验额度已满，可继续浏览精选示例或下载桌面端使用",
      };
    }

    stamps.push(ts);
    ipDailyCounts.set(ipKey, ipUsed + 1);
    globalDailyCounts.set(day, globalUsed + 1);
    return { ok: true, ipRemaining: config.demoDailyIpLimit - (ipUsed + 1) };
  }

  function quotaSnapshot(ip) {
    const day = dayKey(now(), config.quotaTimezone);
    const ipUsed = ipDailyCounts.get(`${day}:${String(ip || "unknown")}`) ?? 0;
    const globalUsed = globalDailyCounts.get(day) ?? 0;
    return {
      ip_limit: config.demoDailyIpLimit,
      ip_remaining: Math.max(0, config.demoDailyIpLimit - ipUsed),
      global_limit: config.demoDailyGlobalLimit,
      global_remaining: Math.max(0, config.demoDailyGlobalLimit - globalUsed),
    };
  }

  function listPresets() {
    return presets.listPublic();
  }

  function getAsrStatus() {
    return asr.status();
  }

  function getEngineAvailable() {
    if (engine) return true;
    if (engineInitError && (now() - engineInitFailedAt) < ENGINE_INIT_RETRY_COOLDOWN_MS) return false;
    return Boolean(engineFactory || findEngineRoot());
  }

  async function createSession({ input, title = "", author = "", desc = "", ip = "unknown" } = {}) {
    pruneAll();
    const resolved = await resolveBilibiliInput(input, fetchImpl);
    if (!resolved.ok) {
      return resolved;
    }
    const { bvid } = resolved;
    const preset = presets.get(bvid);
    const embedUrl = buildEmbedUrl(bvid);
    const videoUrl = buildVideoUrl(bvid);

    let meta;
    if (preset && (preset.ready || (preset.title && preset.title !== bvid))) {
      meta = {
        ok: true,
        title: preset.title || bvid,
        author: preset.author || "",
        desc: preset.desc || "",
        duration_s: preset.duration_s ?? null,
      };
    } else {
      meta = await fetchPublicVideoMeta(bvid, fetchImpl);
    }

    const finalTitle = String(title || "").trim().slice(0, 120) || meta.title || "";
    const finalAuthor = String(author || "").trim().slice(0, 60) || meta.author || "";
    const finalDesc = String(desc || "").trim().slice(0, 300) || meta.desc || "";

    const sessionId = makeId("ds");
    const ts = now();
    const session = {
      id: sessionId,
      bvid,
      videoUrl,
      title: finalTitle,
      author: finalAuthor,
      desc: finalDesc,
      duration_s: meta.duration_s ?? null,
      segments: preset?.ready ? [...preset.transcript] : [],
      audioSeconds: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    sessions.set(sessionId, session);

    return {
      ok: true,
      session_id: sessionId,
      bvid,
      embed_url: embedUrl,
      video_url: videoUrl,
      meta: {
        ok: meta.ok || Boolean(finalTitle),
        title: finalTitle,
        author: finalAuthor,
        desc: finalDesc,
        duration_s: meta.duration_s ?? null,
      },
      preset: preset ? {
        bvid: preset.bvid,
        label: preset.label,
        tag: preset.tag,
        ready: preset.ready,
        transcript: preset.ready ? preset.transcript : [],
        verification: preset.ready ? sanitizeVerification(preset.verification) : null,
        perspectives: preset.ready ? sanitizePerspectives(preset.perspectives) : null,
      } : null,
      asr: asr.status(),
      quota: quotaSnapshot(ip),
    };
  }

  async function appendAsrChunk({ sessionId, pcmBase64, sampleRate = 16000, flush = false } = {}) {
    pruneAll();
    const session = sessions.get(String(sessionId ?? ""));
    if (!session) {
      return { ok: false, status: 404, code: "session_not_found", message: "体验会话已过期，请重新加载视频" };
    }
    const res = await asr.processChunk({ sessionId: session.id, pcmBase64, sampleRate, flush });
    if (!res.ok) {
      const status = res.code === "asr_busy" ? 429 : (res.code === "invalid_audio" ? 400 : 503);
      return { ok: false, status, code: res.code, message: res.message };
    }
    const added = [];
    for (const seg of res.segments ?? []) {
      const text = String(seg?.text ?? "").trim();
      if (!text) continue;
      if (session.segments.length >= MAX_SESSION_SEGMENTS) break;
      const clean = {
        t: Number.isFinite(Number(seg.t)) ? Number(seg.t) : session.audioSeconds,
        t_end: Number.isFinite(Number(seg.t_end)) ? Number(seg.t_end) : session.audioSeconds,
        text: text.slice(0, 400),
        source: "asr",
      };
      session.segments.push(clean);
      added.push(clean);
    }
    session.audioSeconds = Math.max(session.audioSeconds, Number(res.audio_seconds) || 0);
    session.updatedAt = now();
    const totalChars = session.segments.reduce((sum, s) => sum + s.text.length, 0);
    return {
      ok: true,
      segments: added,
      total_segments: session.segments.length,
      total_chars: totalChars,
      audio_seconds: session.audioSeconds,
      max_seconds: config.demoAsrMaxSeconds,
      limit_reached: Boolean(res.limit_reached),
    };
  }

  async function stopAsr({ sessionId } = {}) {
    const session = sessions.get(String(sessionId ?? ""));
    if (!session) return { ok: true, segments: [], total_segments: 0, total_chars: 0, audio_seconds: 0 };
    const res = await asr.stopSession(session.id);
    const added = [];
    for (const seg of res.segments ?? []) {
      const text = String(seg?.text ?? "").trim();
      if (!text || session.segments.length >= MAX_SESSION_SEGMENTS) continue;
      const clean = {
        t: Number.isFinite(Number(seg.t)) ? Number(seg.t) : session.audioSeconds,
        t_end: Number.isFinite(Number(seg.t_end)) ? Number(seg.t_end) : session.audioSeconds,
        text: text.slice(0, 400),
        source: "asr",
      };
      session.segments.push(clean);
      added.push(clean);
    }
    session.audioSeconds = Math.max(session.audioSeconds, Number(res.audio_seconds) || 0);
    session.updatedAt = now();
    const totalChars = session.segments.reduce((sum, s) => sum + s.text.length, 0);
    return {
      ok: true,
      segments: added,
      total_segments: session.segments.length,
      total_chars: totalChars,
      audio_seconds: session.audioSeconds,
    };
  }

  async function startAnalyze({
    sessionId,
    ip = "unknown",
    mode = "both",
    manualText = "",
    title = "",
    author = "",
    desc = "",
    roleId = null,
  } = {}) {
    pruneAll();
    const session = sessions.get(String(sessionId ?? ""));
    if (!session) {
      return { ok: false, status: 404, code: "session_not_found", message: "体验会话已过期，请重新加载视频" };
    }
    const safeMode = ["verify", "perspectives", "both"].includes(mode) ? mode : "both";
    const safeTitle = String(title || "").trim().slice(0, 120) || session.title || `B 站视频 ${session.bvid}`;
    const safeAuthor = String(author || "").trim().slice(0, 60) || session.author || "";
    const safeDesc = String(desc || "").trim().slice(0, 300) || session.desc || "";
    session.title = safeTitle;
    session.author = safeAuthor;
    session.desc = safeDesc;
    session.updatedAt = now();

    const manualSegments = splitManualTextToSegments(manualText, session.audioSeconds);
    const segments = mergeSegments(session.segments, manualSegments);
    const inputSummary = buildInputSourceSummary(segments);

    // 精选预置示例直接返回预置结果，不真实调用模型，节省 token。
    const preset = presets.get(session.bvid);
    if (preset?.ready) {
      const jobId = makeId("dj");
      const ts = now();
      const job = {
        id: jobId,
        sessionId: session.id,
        bvid: session.bvid,
        contentId: null,
        status: "done",
        stage: "finished",
        stage_label: "已加载精选示例结果",
        cached: true,
        preset: true,
        input_summary: buildInputSourceSummary(preset.transcript),
        verification: sanitizeVerification(preset.verification),
        perspectives: sanitizePerspectives(preset.perspectives),
        error: null,
        createdAt: ts,
        updatedAt: ts,
      };
      jobs.set(jobId, job);
      return { ok: true, job: serializeJob(job), quota: quotaSnapshot(ip) };
    }

    const cacheKey = sha256Short(JSON.stringify({
      bvid: session.bvid,
      title: safeTitle,
      desc: safeDesc,
      mode: safeMode,
      roleId: roleId || "",
      segs: segments.map((s) => `${s.source}:${s.text}`),
    }));

    const cached = resultCache.get(cacheKey);
    if (cached && now() - cached.cachedAt <= CACHE_TTL_MS) {
      const jobId = makeId("dj");
      const ts = now();
      const job = {
        id: jobId,
        sessionId: session.id,
        bvid: session.bvid,
        contentId: cached.contentId,
        cacheKey,
        perspectiveRunId: cached.perspectiveRunId ?? cached.perspectives?.run_id ?? null,
        status: "done",
        stage: "finished",
        stage_label: "已复用最近分析结果",
        queue_position: 0,
        cached: true,
        preset: false,
        input_summary: cached.input_summary,
        verification: cached.verification,
        perspectives: cached.perspectives,
        error: null,
        partial_error: null,
        createdAt: ts,
        updatedAt: ts,
      };
      jobs.set(jobId, job);
      return { ok: true, job: serializeJob(job), quota: quotaSnapshot(ip) };
    }

    const eng = await ensureEngine();
    if (!eng || !eng.available) {
      return {
        ok: false,
        status: 503,
        code: "engine_unavailable",
        message: "在线分析引擎尚未就绪，可先浏览精选示例或下载桌面端使用",
      };
    }

    if (isQueueFull()) {
      return {
        ok: false,
        status: 429,
        code: "demo_queue_full",
        message: "当前排队体验人数已满，请稍后再试或先浏览精选示例",
      };
    }

    const quotaCheck = checkAndConsumeQuota(ip);
    if (!quotaCheck.ok) {
      return quotaCheck;
    }

    const contentId = `demo:${session.bvid}:${cacheKey}`;
    const jobId = makeId("dj");
    const ts = now();
    const job = {
      id: jobId,
      sessionId: session.id,
      bvid: session.bvid,
      contentId,
      cacheKey,
      perspectiveRunId: null,
      status: "running",
      stage: "preparing",
      stage_label: "正在准备视频信息与口播内容",
      queue_position: 0,
      cached: false,
      preset: false,
      input_summary: inputSummary,
      verification: null,
      perspectives: null,
      error: null,
      partial_error: null,
      createdAt: ts,
      updatedAt: ts,
    };
    jobs.set(jobId, job);

    // 受控并发 FIFO 队列执行完整核验与专业视角，两阶段独立捕获异常以免互相清空结果。
    enqueueJob(job, async () => {
      try {
        eng.store.upsertItem({
          content_id: contentId,
          canonical_key: session.bvid,
          platform: "bilibili",
          title: safeTitle,
          url: session.videoUrl,
          source_name: safeAuthor,
          desc: safeDesc,
          duration_s: session.duration_s ?? (Math.max(30, Math.round(session.audioSeconds)) || null),
          fetched_at: now(),
          origin: "real",
        });
        if (segments.length) {
          eng.store.upsertSegments(contentId, segments, { observed_at: now(), origin: "real" });
          const maxEnd = Math.max(
            session.audioSeconds,
            ...segments.map((s) => Number(s.t_end) || Number(s.t) || 0),
          );
          eng.store.setCoverage({
            content_id: contentId,
            intervals: [[0, Math.max(30, Math.round(maxEnd))]],
            duration_s: session.duration_s ?? Math.max(30, Math.round(maxEnd)),
            subtitle_seen: true,
            updated_at: now(),
          });
        }
      } catch (err) {
        console.warn("[demo] prepare failed:", err?.message ?? err);
        job.status = "error";
        job.stage = "failed";
        job.stage_label = "分析未完成";
        job.error = "分析过程遇到临时异常，请稍后重试";
        job.updatedAt = now();
        return;
      }

      const wantVerify = safeMode === "verify" || safeMode === "both";
      const wantPersp = safeMode === "perspectives" || safeMode === "both";
      let verifyFailed = false;
      let perspFailed = false;

      if (wantVerify) {
        job.stage = "verifying";
        job.stage_label = "正在抽取关键说法并检索公开资料";
        job.updatedAt = now();
        try {
          await eng.verifier.run(contentId, { force: true, overrideGate: true });
          job.verification = sanitizeVerification(eng.verifier.peek(contentId));
          job.updatedAt = now();
        } catch (err) {
          verifyFailed = true;
          console.warn("[demo] verify failed:", err?.message ?? err);
        }
      }

      if (wantPersp) {
        job.stage = "perspectives";
        job.stage_label = "正在补充事件背景与专业视角";
        job.updatedAt = now();
        try {
          const pOpts = { scope: "core", with_expert: true };
          if (roleId && VALID_ROLE_IDS.has(roleId)) pOpts.role_ids = [roleId];
          eng.perspectives.start(contentId, pOpts);
          await eng.perspectives.wait(contentId);
          const rawPersp = eng.perspectives.peek(contentId);
          job.perspectiveRunId = rawPersp?.run_id ?? null;
          job.perspectives = sanitizePerspectives(rawPersp);
          job.updatedAt = now();
        } catch (err) {
          perspFailed = true;
          console.warn("[demo] perspectives failed:", err?.message ?? err);
        }
      }

      const verifyOk = wantVerify && !verifyFailed;
      const perspOk = wantPersp && !perspFailed;
      const anyFailed = verifyFailed || perspFailed;
      const anyOk = verifyOk || perspOk;

      if (!anyOk) {
        job.status = "error";
        job.stage = "failed";
        job.stage_label = "分析未完成";
        job.error = "分析过程遇到临时异常，请稍后重试";
        job.updatedAt = now();
        return;
      }

      if (anyFailed) {
        job.status = "done";
        job.stage = "finished";
        job.stage_label = "部分分析完成";
        job.partial_error = verifyFailed
          ? "事实核验遇到临时异常，已保留事件与视角结果。"
          : "事件与视角分析遇到临时异常，已保留事实核验结果。";
        if (perspFailed && !job.perspectives) {
          job.perspectives = {
            run_id: null,
            status: "degraded",
            core_status: "degraded",
            expert_status: "degraded",
            expert_failure_kind: "model_error",
            expert_notice: "事件与视角分析遇到临时异常，可稍后重试。",
            model_notice: "事件与视角分析遇到临时异常，可稍后重试。",
            summary: "事件与视角分析暂未完成，事实核验结果已保留。",
            event: null,
            overview: [],
            context: [],
            evidence: [],
            references: [],
            viewpoints: [],
            viewpoint_status: null,
            related_picks: [],
            observed: null,
            checked_at: null,
            claim: null,
            roles: [],
            role_ids: [],
            recommended_role: null,
            last_role_id: null,
            expert_cards: [],
            expert_cache: {},
            fallback: null,
            transcript: null,
          };
        }
        job.updatedAt = now();
        // 部分失败结果不写入 resultCache，避免污染后续命中。
        return;
      }

      job.status = "done";
      job.stage = "finished";
      job.stage_label = "分析完成";
      job.updatedAt = now();

      resultCache.set(cacheKey, {
        cachedAt: now(),
        contentId,
        perspectiveRunId: job.perspectiveRunId,
        input_summary: inputSummary,
        verification: job.verification,
        perspectives: job.perspectives,
      });
    });

    return { ok: true, job: serializeJob(job), quota: quotaSnapshot(ip) };
  }

  function serializeJob(job) {
    return {
      job_id: job.id,
      bvid: job.bvid,
      status: job.status,
      stage: job.stage,
      stage_label: job.stage_label,
      queue_position: job.queue_position ?? 0,
      cached: job.cached,
      preset: job.preset,
      input_summary: job.input_summary,
      verification: job.verification,
      perspectives: job.perspectives,
      error: job.error,
      partial_error: job.partial_error ?? null,
      updated_at: job.updatedAt,
    };
  }

  function getJob(jobId) {
    pruneAll();
    const job = jobs.get(String(jobId ?? ""));
    if (!job) return null;
    return serializeJob(job);
  }

  function mergePerspectiveCache(prevPersp, nextPersp) {
    if (!nextPersp) return prevPersp;
    const mergedCache = {
      ...(prevPersp?.expert_cache && typeof prevPersp.expert_cache === "object" ? prevPersp.expert_cache : {}),
      ...(nextPersp.expert_cache && typeof nextPersp.expert_cache === "object" ? nextPersp.expert_cache : {}),
    };
    return { ...nextPersp, expert_cache: mergedCache };
  }

  async function switchJobRole({ jobId, roleId, ip = "unknown" } = {}) {
    pruneAll();
    const job = jobs.get(String(jobId ?? ""));
    if (!job) return { ok: false, status: 404, code: "job_not_found", message: "分析记录已过期，请重新分析" };
    const cleanRole = String(roleId ?? "").trim();
    const knownRoles = new Set(
      Array.isArray(job.perspectives?.roles)
        ? job.perspectives.roles.map((r) => String(r?.id ?? "").trim()).filter(Boolean)
        : [],
    );
    if (!cleanRole || (!VALID_ROLE_IDS.has(cleanRole) && !knownRoles.has(cleanRole))) {
      return { ok: false, status: 400, code: "invalid_role", message: "请选择有效的专业视角" };
    }

    // 预置或缓存里已有该角色结果时直接返回，且同步更新缓存中的默认角色。
    const cachedCard = job.perspectives?.expert_cache?.[cleanRole]?.card;
    if (cachedCard) {
      job.perspectives.last_role_id = cleanRole;
      job.perspectives.expert_cards = [cachedCard];
      job.updatedAt = now();
      if (job.cacheKey && resultCache.has(job.cacheKey)) {
        const entry = resultCache.get(job.cacheKey);
        if (entry?.perspectives) {
          entry.perspectives.last_role_id = cleanRole;
          entry.perspectives.expert_cards = [cachedCard];
        }
      }
      return { ok: true, job: serializeJob(job), cached: true };
    }

    if (job.preset || !job.contentId) {
      return { ok: false, status: 404, code: "role_not_cached", message: "当前预置示例仅包含已生成的视角" };
    }

    const eng = await ensureEngine();
    if (!eng || !eng.available) {
      return { ok: false, status: 503, code: "engine_unavailable", message: "在线分析引擎暂不可用" };
    }

    if (isQueueFull()) {
      return {
        ok: false,
        status: 429,
        code: "demo_queue_full",
        message: "当前排队体验人数已满，请稍后再试或先浏览精选示例",
      };
    }

    const quotaCheck = checkAndConsumeQuota(ip);
    if (!quotaCheck.ok) return quotaCheck;

    job.status = "running";
    job.stage = "perspectives";
    job.stage_label = "正在切换专业视角并整理依据";
    job.error = null;
    job.updatedAt = now();

    enqueueJob(job, async () => {
      try {
        const prevPersp = job.perspectives;
        const runId = job.perspectiveRunId || eng.perspectives.peek(job.contentId)?.run_id || null;
        if (runId) {
          try {
            eng.perspectives.start(job.contentId, { scope: "experts", run_id: runId, role_ids: [cleanRole] });
          } catch (startErr) {
            if (startErr?.message === "core_required") {
              eng.perspectives.start(job.contentId, { scope: "core", with_expert: true, role_ids: [cleanRole] });
            } else {
              throw startErr;
            }
          }
        } else {
          eng.perspectives.start(job.contentId, { scope: "core", with_expert: true, role_ids: [cleanRole] });
        }
        await eng.perspectives.wait(job.contentId);
        const rawPersp = eng.perspectives.peek(job.contentId);
        if (rawPersp?.run_id) job.perspectiveRunId = rawPersp.run_id;
        const sanitized = mergePerspectiveCache(prevPersp, sanitizePerspectives(rawPersp));
        job.perspectives = sanitized;
        job.status = "done";
        job.stage = "finished";
        job.stage_label = "分析完成";
        job.updatedAt = now();
        if (job.cacheKey && resultCache.has(job.cacheKey)) {
          const entry = resultCache.get(job.cacheKey);
          entry.perspectiveRunId = job.perspectiveRunId;
          entry.perspectives = sanitized;
          entry.cachedAt = now();
        }
      } catch (err) {
        console.warn("[demo] switchRole failed:", err?.message ?? err);
        job.status = "done";
        job.stage = "finished";
        job.error = "切换视角时遇到临时异常，可稍后重试";
        job.updatedAt = now();
      }
    });

    return { ok: true, job: serializeJob(job), quota: quotaSnapshot(ip) };
  }

  function close() {
    closed = true;
    try { asr.close?.(); } catch {}
    if (engine && !engineOverride) {
      try { engine.close?.(); } catch {}
    }
  }

  return {
    listPresets,
    getAsrStatus,
    getEngineAvailable,
    createSession,
    appendAsrChunk,
    stopAsr,
    startAnalyze,
    getJob,
    switchJobRole,
    close,
  };
}
