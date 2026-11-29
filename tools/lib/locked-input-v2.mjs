// v2 锁定题的唯一输入构造器：与生产 validateClaims 对齐（±3 行邻句窗 + 可追溯局部 entity），
// 同时保留 context_mode="truncated" 裁断压力题模式，并提供离线冻结正文读取器（与在线 createPageReader 隔离）。
// 关键约束：送入核验器的限定只能来自视频标题与字幕窗口；scoring_only 金标纠正绝不进入 context 或 input_hash。
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FETCH } from "../../src/core/constants.js";

export const CONTEXT_MODES = Object.freeze(["standard", "truncated"]);

const GENERIC_OBJECT_RE = /^(这|那|它|该|此|其|本)(款|个|台|代|些|类|种)?(设备|机型|手机|产品|机器|电脑|电视|平板|款|代|东西)?$/;
const BARE_METRIC_ENTITY_RE = /^(?:投入强度|研发强度|强度|增速|增幅|降幅|涨幅|跌幅|占比|比重|比例|份额|比率|渗透率|增长率|下降率|完成率|达标率|合格率)$/;

export const normaliseSpace = (text) => String(text ?? "").replace(/[\s\u3000]/g, "");

export function orderedCandidatesHash(candidates) {
  return createHash("sha256")
    .update(JSON.stringify((candidates ?? []).map((c) => [c.index, c.url, c.title, c.snippet])))
    .digest("hex");
}

export function normaliseBodyUrl(rawUrl) {
  const text = String(rawUrl ?? "").trim();
  if (!text) return "";
  try {
    const u = new URL(text);
    u.hash = "";
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === "http:" && u.port === "80") || (u.protocol === "https:" && u.port === "443")) {
      u.port = "";
    }
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    }
    return u.href;
  } catch {
    return text;
  }
}

export function bodyUrlSha1(rawUrl) {
  return createHash("sha1").update(normaliseBodyUrl(rawUrl)).digest("hex");
}

function assertContextMode(mode) {
  if (!CONTEXT_MODES.includes(mode)) {
    throw new RangeError("非法 context_mode：" + String(mode) + "（仅支持 standard / truncated）");
  }
  return mode;
}

// standard 模式截取 ±3 行邻句（7 句窗，与 src/server/ai.js validateClaims 一致）；truncated 模式退回 ±1 行。
export function contextFromSpan(caseRow, claim, options = {}) {
  const contextMode = assertContextMode(options.contextMode ?? claim?.context_mode ?? "standard");
  const radius = contextMode === "truncated" ? 1 : 3;
  const segments = Array.isArray(caseRow?.segments) ? caseRow.segments : [];
  const ids = (claim?.claim_span ?? []).map((s) => s?.line_id).filter(Boolean);
  const title = caseRow?.title ?? null;
  if (!ids.length) {
    return {
      quote: claim?.claim_text ?? "",
      before: null,
      after: null,
      before_lines: [],
      after_lines: [],
      lines: [],
      line_ids: [],
      title,
      context_mode: contextMode,
    };
  }
  const firstIndex = segments.findIndex((s) => s.line_id === ids[0]);
  const lastIndex = segments.findIndex((s) => s.line_id === ids[ids.length - 1]);
  const beforeSegs = firstIndex > 0 ? segments.slice(Math.max(0, firstIndex - radius), firstIndex) : [];
  const afterSegs = lastIndex >= 0 && lastIndex + 1 < segments.length
    ? segments.slice(lastIndex + 1, lastIndex + 1 + radius)
    : [];
  const winStart = firstIndex >= 0 ? Math.max(0, firstIndex - radius) : 0;
  const winEnd = lastIndex >= 0 ? Math.min(segments.length, lastIndex + 1 + radius) : 0;
  const windowSegs = firstIndex >= 0 && lastIndex >= firstIndex ? segments.slice(winStart, winEnd) : [];
  return {
    quote: claim?.claim_text ?? "",
    before: beforeSegs.length ? beforeSegs.at(-1).text : null,
    after: afterSegs.length ? afterSegs[0].text : null,
    before_lines: beforeSegs.map((s) => s.text),
    after_lines: afterSegs.map((s) => s.text),
    lines: windowSegs.map((s) => ({
      line_id: s.line_id,
      t: Number.isFinite(s.t_ms) ? Math.round(s.t_ms) / 1000 : null,
      text: s.text,
    })),
    line_ids: ids,
    title,
    context_mode: contextMode,
  };
}

// 仅从局部字幕窗口或视频标题逐字回填局部实体，严禁注入任何 scoring_only 或金标 subject 字段。
export function resolveLocalEntity(caseRow, claim, contextSource, contextMode = "standard") {
  const mode = assertContextMode(contextMode);
  if (mode === "truncated") return { entity: null, entity_source: null };
  const candidate = claim?.resolved_entity ?? claim?.local_entity ?? null;
  if (typeof candidate !== "string") return { entity: null, entity_source: null };
  const trimmed = candidate.trim();
  if (!trimmed || [...trimmed].length > 80) return { entity: null, entity_source: null };
  const compact = normaliseSpace(trimmed);
  if (GENERIC_OBJECT_RE.test(compact) || BARE_METRIC_ENTITY_RE.test(compact)) {
    return { entity: null, entity_source: null };
  }
  const nearLines = [
    claim?.claim_text ?? contextSource?.quote ?? "",
    ...(Array.isArray(contextSource?.before_lines) ? contextSource.before_lines : [contextSource?.before].filter(Boolean)),
    ...(Array.isArray(contextSource?.after_lines) ? contextSource.after_lines : [contextSource?.after].filter(Boolean)),
  ].filter((s) => typeof s === "string" && s);
  if (nearLines.some((line) => line.includes(trimmed))) {
    return { entity: trimmed, entity_source: "local" };
  }
  const title = caseRow?.title ?? contextSource?.title ?? "";
  if (typeof title === "string" && title.includes(trimmed)) {
    return { entity: trimmed, entity_source: "title" };
  }
  return { entity: null, entity_source: null };
}

// 金标候选只按「原句 + 跨度」关联，不按 C2/C3 编号
export function linkedGoldCandidate(goldRow, claim) {
  const want = normaliseSpace(claim?.claim_text);
  const wantSpan = JSON.stringify((claim?.claim_span ?? []).map((s) => [s.line_id, s.start, s.end]));
  return (goldRow?.candidates ?? []).find((c) => c.kind === "extract"
    && normaliseSpace(c.quote) === want
    && JSON.stringify((c.span ?? []).map((s) => [s.line_id, s.start, s.end])) === wantSpan) ?? null;
}

// 送判用的 claim 对象（区分 standard 生产形状与 truncated 压力题形状；严禁携带 scoring_only）
export function claimForJudgeV2({ claim_text, context, context_mode = "standard", resolved_entity = null, local_qualifiers = null }) {
  const mode = assertContextMode(context_mode ?? context?.context_mode ?? "standard");
  if (mode === "truncated") {
    const qualifiers = [context?.before, context?.after]
      .filter((line) => typeof line === "string" && line.trim())
      .map((line) => line.slice(0, 40));
    return {
      text: claim_text,
      kind: "claim",
      context: {
        entity: null,
        trim: context?.title ?? null,
        qualifiers,
        neighbours: [context?.before ?? null, context?.after ?? null],
      },
    };
  }
  const beforeLines = Array.isArray(context?.before_lines)
    ? context.before_lines
    : (typeof context?.before === "string" && context.before ? [context.before] : []);
  const afterLines = Array.isArray(context?.after_lines)
    ? context.after_lines
    : (typeof context?.after === "string" && context.after ? [context.after] : []);
  const neighbours = [...beforeLines, ...afterLines];
  const { entity, entity_source } = resolveLocalEntity(
    { title: context?.title ?? null },
    { claim_text, resolved_entity },
    { ...context, before_lines: beforeLines, after_lines: afterLines },
    "standard",
  );
  const pool = [claim_text, ...neighbours, context?.title ?? ""].filter((s) => typeof s === "string" && s);
  const qualifiers = (Array.isArray(local_qualifiers) ? local_qualifiers : [])
    .filter((v) => typeof v === "string" && v.trim() && [...v.trim()].length <= 80 && pool.some((s) => s.includes(v.trim())))
    .map((v) => v.trim())
    .slice(0, 6);
  const lines = Array.isArray(context?.lines)
    ? context.lines.map((l) => ({ t: l?.t ?? null, text: l?.text ?? "" }))
    : [];
  return {
    text: claim_text,
    kind: "claim",
    context: {
      entity,
      entity_source,
      trim: context?.title ?? null,
      title: context?.title ?? null,
      qualifiers,
      neighbours,
      lines,
    },
  };
}

// 加载冻结正文目录（bodies/index.json 与 bodies/<url_sha1>.json）
export function loadFrozenBodies(bodiesDir) {
  const bySha1 = new Map();
  const byUrl = new Map();
  const byNormUrl = new Map();
  let index = [];
  if (!bodiesDir || !existsSync(bodiesDir)) {
    return { dir: bodiesDir ?? null, index, bySha1, byUrl, byNormUrl };
  }
  const indexPath = join(bodiesDir, "index.json");
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, "utf8"));
      if (Array.isArray(parsed)) index = parsed;
    } catch {
      index = [];
    }
  }
  for (const name of readdirSync(bodiesDir).sort()) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    const sha = name.slice(0, -5);
    try {
      const record = JSON.parse(readFileSync(join(bodiesDir, name), "utf8"));
      const recSha = record.url_sha1 ?? sha;
      bySha1.set(recSha, record);
      if (record.url) {
        byUrl.set(record.url, record);
        byNormUrl.set(normaliseBodyUrl(record.url), record);
      }
      if (record.final_url) {
        byUrl.set(record.final_url, record);
        byNormUrl.set(normaliseBodyUrl(record.final_url), record);
      }
    } catch {
      // 坏文件交由 check-authored-dataset-v2.mjs 报错；此处不抛出以免遮蔽校验信息
    }
  }
  return { dir: bodiesDir, index, bySha1, byUrl, byNormUrl };
}

function toLoadedStore(bodiesDirOrRecords) {
  if (typeof bodiesDirOrRecords === "string") return loadFrozenBodies(bodiesDirOrRecords);
  if (bodiesDirOrRecords && bodiesDirOrRecords.bySha1 instanceof Map && bodiesDirOrRecords.byNormUrl instanceof Map) {
    return bodiesDirOrRecords;
  }
  const bySha1 = new Map();
  const byUrl = new Map();
  const byNormUrl = new Map();
  const records = bodiesDirOrRecords instanceof Map
    ? [...bodiesDirOrRecords.values()]
    : Array.isArray(bodiesDirOrRecords)
      ? bodiesDirOrRecords
      : [];
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    const sha = record.url_sha1 ?? (record.url ? bodyUrlSha1(record.url) : null);
    if (sha) bySha1.set(sha, record);
    if (record.url) {
      byUrl.set(record.url, record);
      byNormUrl.set(normaliseBodyUrl(record.url), record);
    }
    if (record.final_url) {
      byUrl.set(record.final_url, record);
      byNormUrl.set(normaliseBodyUrl(record.final_url), record);
    }
  }
  return { dir: null, index: [], bySha1, byUrl, byNormUrl };
}

export function lookupFrozenBody(store, rawUrl) {
  if (!store || !rawUrl) return null;
  const text = String(rawUrl).trim();
  if (!text) return null;
  return store.byUrl?.get(text)
    ?? store.byNormUrl?.get(normaliseBodyUrl(text))
    ?? store.bySha1?.get(bodyUrlSha1(text))
    ?? null;
}

// 离线冻结正文读取器：与 src/server/search.js 的 createPageReader 彻底隔离，0 出网，0 实时抓取。
// 将 bodies/*.json 中的字符串数组 paragraphs 适配为 locateParagraphs 期望的 [{index, text}] 结构。
export function createFrozenPageReader(bodiesDirOrRecords, options = {}) {
  const store = toLoadedStore(bodiesDirOrRecords);
  const now = options.now ?? (() => Date.now());
  const rawLimits = options.limits ?? {};
  const maxParagraphs = Number.isFinite(Number(rawLimits.maxParagraphs)) && Number(rawLimits.maxParagraphs) > 0
    ? Math.floor(Number(rawLimits.maxParagraphs))
    : FETCH.maxParagraphs;
  const maxParagraphChars = Number.isFinite(Number(rawLimits.maxParagraphChars)) && Number(rawLimits.maxParagraphChars) > 0
    ? Math.floor(Number(rawLimits.maxParagraphChars))
    : FETCH.maxParagraphChars;
  const statsState = { requests: 0, hits: 0, misses: 0, failed_frozen: 0, urls: [] };

  function getRecord(rawUrl) {
    return lookupFrozenBody(store, rawUrl);
  }

  function has(rawUrl) {
    return Boolean(getRecord(rawUrl));
  }

  async function read(rawUrl) {
    const urlText = typeof rawUrl === "string" ? rawUrl : String(rawUrl ?? "");
    statsState.requests += 1;
    statsState.urls.push(urlText);
    const record = getRecord(urlText);
    if (!record) {
      statsState.misses += 1;
      return {
        ok: false,
        reason: "not_in_frozen_bodies",
        url: urlText,
        final_url: null,
        bytes: 0,
        paragraphs: [],
        published_at: null,
        fetched_at: now(),
        elapsed_ms: 0,
        from_cache: true,
      };
    }
    if (record.ok !== true) {
      statsState.failed_frozen += 1;
      return {
        ok: false,
        reason: record.reason ?? "fetch_failed",
        url: record.url ?? urlText,
        final_url: record.final_url ?? null,
        bytes: 0,
        paragraphs: [],
        published_at: record.published_at ?? null,
        fetched_at: record.captured_at ?? now(),
        elapsed_ms: 0,
        from_cache: true,
      };
    }
    statsState.hits += 1;
    const rawParas = Array.isArray(record.paragraphs) ? record.paragraphs : [];
    const paragraphs = rawParas.slice(0, maxParagraphs).map((p, index) => {
      const rawText = typeof p === "string" ? p : String(p?.text ?? "");
      const chars = [...rawText];
      const text = chars.length > maxParagraphChars ? chars.slice(0, maxParagraphChars).join("") : rawText;
      return { index: Number.isInteger(p?.index) ? p.index : index, text };
    }).filter((p) => p.text.length > 0);
    return {
      ok: true,
      reason: null,
      url: record.url ?? urlText,
      final_url: record.final_url ?? record.url ?? urlText,
      bytes: Number.isFinite(record.bytes) ? record.bytes : 0,
      paragraphs,
      published_at: record.published_at ?? null,
      fetched_at: record.captured_at ?? now(),
      elapsed_ms: 0,
      from_cache: true,
    };
  }

  return {
    read,
    has,
    getRecord,
    stats: () => ({ ...statsState, urls: [...statsState.urls] }),
    limits: { maxParagraphs, maxParagraphChars },
  };
}

// 送入核验器的 v2 输入（唯一权威）。scoring_only 绝不参与 context 或 input_hash。
export function buildLockedInputV2({ caseRow, claim, snapshot, goldRow = null, contextMode = null, bodies = null }) {
  const mode = assertContextMode(contextMode ?? claim?.context_mode ?? "standard");
  const linked = linkedGoldCandidate(goldRow, claim);
  const contextSource = contextFromSpan(caseRow, claim, { contextMode: mode });
  const judgeClaim = claimForJudgeV2({
    claim_text: claim.claim_text,
    context: contextSource,
    context_mode: mode,
    resolved_entity: claim?.resolved_entity ?? claim?.local_entity ?? null,
    local_qualifiers: claim?.local_qualifiers ?? null,
  });
  const orderedHash = orderedCandidatesHash(snapshot?.candidates);
  const bodyStore = bodies ? toLoadedStore(bodies) : null;
  const bodyHashes = bodyStore
    ? (snapshot?.candidates ?? []).map((c) => {
        const rec = lookupFrozenBody(bodyStore, c?.url);
        return rec ? { url_sha1: rec.url_sha1 ?? bodyUrlSha1(c.url), ok: rec.ok === true, sha256: rec.sha256 ?? null } : null;
      })
    : null;
  const inputHash = createHash("sha256").update(JSON.stringify({
    version: 2,
    context_mode: mode,
    claim: claim.claim_text,
    context: judgeClaim.context,
    snapshot: snapshot?.snapshot_id ?? null,
    candidates: orderedHash,
    ...(bodyHashes ? { body_hashes: bodyHashes } : {}),
  })).digest("hex");
  return {
    claim_text: claim.claim_text,
    context_mode: mode,
    context: judgeClaim.context,
    context_source: contextSource,
    ordered_hash: orderedHash,
    body_hashes: bodyHashes,
    input_hash: inputHash,
    gold_linked: Boolean(linked),
    // 只给评分与审核看，绝不随输入送判
    scoring_only: linked ? {
      conditions: linked.conditions ?? null,
      time: linked.time ?? null,
      subject: linked.subject ?? null,
      value: linked.value ?? null,
      body_sufficiency: linked.body_sufficiency ?? null,
      auto_open_target: linked.auto_open_target ?? null,
    } : null,
  };
}
