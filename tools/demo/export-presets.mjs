#!/usr/bin/env node
/**
 * 从本地 aiwatcher.db 或 demo-engine.db 导出脱敏的精选示例预置文件（demo-presets.json）。
 *
 * 隐私边界：仅读取指定 BV 号的标题、UP 主、简介、时长、口播分段、事实核验结果与专业视角结果；
 * 绝不读取评论、曝光记录、用户行为、目标或任何浏览历史。
 *
 * 用法：
 *   node tools/demo/export-presets.mjs \
 *     --db "/Users/liuzy/Library/Application Support/AI-Watcher/data/aiwatcher.db" \
 *     --bvids BV1SUhe6xEM2,BV1Ke1tzXEVr,BV1Ez4y1J7xu \
 *     --out relay/src/demo-presets.json
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { renderGuardianSummary } from "../../src/core/verify-text.js";
import { ROLES } from "../../src/features/perspectives/roles.js";

const BVID_RE = /^BV[0-9A-Za-z]{10}$/;
const INTERNAL_REASON_RE = /^[a-z0-9_]+$/;

const FALLBACK_REASON_TEXT = {
  strong_contradict: "检索到的权威或公开来源与视频这句说法不一致。",
  weak_contradict: "已有公开报道给出了与视频不同的内容，建议进一步核对。",
  conflicting: "不同公开来源对这句说法存在分歧，建议结合多方资料判断。",
  strong_support: "已有权威来源印证了这句说法。",
  weak_support: "已有公开来源支持这句说法，但独立来源数量仍有限。",
  undetermined: "当前公开资料不足以支撑明确结论，暂保留待补证。",
};

const UNDETERMINED_REASON_TEXT = {
  year_uncertain: "原句中的年份可能缺字，请对照视频原音确认。",
  no_sources: "未检索到足够对应的公开来源，暂无法判断。",
  only_low_tier: "现有检索链接不足以作为可靠判据，可展开查看。",
  no_relevant: "检索摘要缺少直接对应的证据，暂无法判断。",
  release_mismatch: "已有来源的统计数值存在小幅差异，可能属不同发布口径，暂无法判断。",
  conflict_unclear: "已有来源给出了不同表述，但尚不足以下结论。",
  single_source: "已找到 1 个独立来源提及，仍需进一步交叉验证。",
  insufficient_support: "独立来源数量不足，暂无法确认。",
  judge_unavailable: "未能完成来源比对，暂无法判断。",
  search_unavailable: "该条检索未能完成，暂无法判断。",
};

function parseArgs(argv) {
  const args = {
    db: "",
    bvids: "BV1SUhe6xEM2,BV1Ke1tzXEVr,BV1Ez4y1J7xu",
    out: "relay/src/demo-presets.json",
    dedupUndetermined: true,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === "--db" && argv[i + 1]) args.db = argv[++i];
    else if (k === "--bvids" && argv[i + 1]) args.bvids = argv[++i];
    else if (k === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (k === "--no-dedup-undetermined") args.dedupUndetermined = false;
  }
  return args;
}

function safeJson(text, fallback = null) {
  if (typeof text !== "string" || !text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function sanitizeSource(s) {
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

function normalizeClaimForMatch(text) {
  return String(text ?? "")
    .replace(/^(?:所以|但是|然后|另外|而且|因为|不过|其实|事实上|因此|那么)+/g, "")
    .replace(/[\s，。！？、；：“”‘’"'（）()《》【】\[\]—\-,.!?;:]/g, "")
    .toLowerCase();
}

function extractHeadlineFromReportText(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return "";
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith("视频中的这句话：")) continue;
    if (line.startsWith("· ") || line.startsWith("相关链接") || line.startsWith("依据范围：") || line.startsWith("检索时间：")) {
      continue;
    }
    return line;
  }
  return "";
}

function extractHumanReason(parsed, rowReason, assessment) {
  // 与插件本体 verify-panel.js 的 renderGuardianSummary 保持完全一致
  try {
    const guardian = renderGuardianSummary(parsed);
    const gReason = typeof guardian === "string" ? guardian : guardian?.reason;
    if (typeof gReason === "string" && gReason.trim() && !INTERNAL_REASON_RE.test(gReason.trim())) {
      return gReason.trim();
    }
  } catch {
    // ignore
  }
  const headline = extractHeadlineFromReportText(parsed?.text);
  if (headline && !INTERNAL_REASON_RE.test(headline)) {
    return headline;
  }
  const code = String(parsed?.assessment_reason ?? rowReason ?? parsed?.reason ?? "").trim();
  if (code && !INTERNAL_REASON_RE.test(code)) return code;
  if (assessment === "undetermined" && Object.hasOwn(UNDETERMINED_REASON_TEXT, code)) {
    return UNDETERMINED_REASON_TEXT[code];
  }
  return FALLBACK_REASON_TEXT[assessment] ?? FALLBACK_REASON_TEXT.undetermined;
}

/**
 * 删除“语义重复且为待补证”的断言：
 * - 若一条待补证断言的规范化文本，被另一条已核出非待补证断言包含（或高度重叠），删除该待补证断言；
 * - 若两条待补证断言时间相近（或互为包含），保留表述更完整/来源更丰富的那一条，删除较短子句重复项。
 */
function deduplicateUndeterminedClaims(verifications) {
  const normalized = verifications.map((v, idx) => ({
    idx,
    v,
    norm: normalizeClaimForMatch(v.claim_text),
    isUndet: v.assessment === "undetermined",
  }));

  const drop = new Set();

  for (const a of normalized) {
    if (!a.isUndet || !a.norm) continue;
    for (const b of normalized) {
      if (a.idx === b.idx || drop.has(b.idx) || !b.norm) continue;
      const aInB = b.norm.includes(a.norm);
      const bInA = a.norm.includes(b.norm);
      if (!aInB && !bInA) continue;

      if (!b.isUndet) {
        // 与已有确定结论语义重复且本身为待补证：直接删去待补证
        drop.add(a.idx);
        break;
      }
      // 两条均为待补证：保留更长更完整的一条；等长时保留来源多或序号靠前的一条
      if (b.norm.length > a.norm.length) {
        drop.add(a.idx);
        break;
      }
      if (b.norm.length === a.norm.length) {
        const aSrc = a.v.sources?.length ?? 0;
        const bSrc = b.v.sources?.length ?? 0;
        if (bSrc > aSrc || (bSrc === aSrc && b.idx < a.idx)) {
          drop.add(a.idx);
          break;
        }
      }
    }
  }

  return verifications.filter((_, idx) => !drop.has(idx));
}

function buildEventTitle(ev) {
  if (!ev || typeof ev !== "object") return "";
  if (typeof ev.title === "string" && ev.title.trim()) return ev.title.trim();
  const combined = `${ev.entity ?? ""}${ev.action ?? ""}`.trim();
  if (combined) return combined;
  if (Array.isArray(ev.anchors) && ev.anchors[0]?.quote) {
    return String(ev.anchors[0].quote).replace(/\s+/g, " ").trim().slice(0, 60);
  }
  return "";
}

function buildRolesFromCache(pRec) {
  const ids = [];
  const seen = new Set();
  const addId = (id) => {
    if (typeof id === "string" && id && !seen.has(id) && Object.hasOwn(ROLES, id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const card of Array.isArray(pRec?.expert_cards) ? pRec.expert_cards : []) {
    addId(card?.role_id);
  }
  if (pRec?.expert_cache && typeof pRec.expert_cache === "object") {
    for (const id of Object.keys(pRec.expert_cache)) addId(id);
  }
  return ids.map((id) => ({ id, title: ROLES[id].title }));
}

function readPresetFromDb(db, bvid, idx, { dedupUndetermined = true } = {}) {
  const fallback = {
    bvid,
    label: `精选示例 ${idx + 1}`,
    tag: "示例视频",
    title: bvid,
    author: "",
    desc: "",
    duration_s: null,
    ready: false,
    transcript: [],
    verification: null,
    perspectives: null,
  };

  const item = db.prepare(
    "SELECT content_id, title, source_name, desc_text, duration_s FROM items WHERE content_id LIKE ? OR url LIKE ? ORDER BY fetched_at DESC LIMIT 1",
  ).get(`%${bvid}%`, `%${bvid}%`);
  if (!item) return fallback;

  const segCols = new Set(db.prepare("PRAGMA table_info(transcript_segments)").all().map((c) => c.name));
  const hasSource = segCols.has("source");
  const segRows = db.prepare(
    hasSource
      ? "SELECT t_ms, t_end_ms, text, source FROM transcript_segments WHERE content_id = ? ORDER BY t_ms ASC LIMIT 400"
      : "SELECT t_ms, t_end_ms, text FROM transcript_segments WHERE content_id = ? ORDER BY t_ms ASC LIMIT 400",
  ).all(item.content_id);
  const rawTranscript = segRows
    .filter((r) => typeof r.text === "string" && r.text.trim())
    .map((r) => ({
      t: Math.max(0, Math.round((Number(r.t_ms) || 0) / 100) / 10),
      t_end: Math.max(0, Math.round((Number(r.t_end_ms) || Number(r.t_ms) || 0) / 100) / 10),
      text: r.text.trim().slice(0, 400),
      source: hasSource && r.source === "asr" ? "asr" : "cc",
    }));
  // 剔除相邻完全重复的字幕句（常见于 B 站 CC 字幕滚动重发）。
  const transcript = [];
  for (const seg of rawTranscript) {
    const prev = transcript.at(-1);
    if (prev && prev.text === seg.text) continue;
    transcript.push(seg);
  }

  const verRows = db.prepare(
    "SELECT claim_text, claim_kind, claim_t, verdict, reason, result, checked_at FROM verifications WHERE content_id = ? ORDER BY checked_at DESC LIMIT 60",
  ).all(item.content_id);
  let verifications = verRows.map((row) => {
    const parsed = safeJson(row.result, {}) || {};
    const assessment = String(parsed.assessment ?? row.verdict ?? "undetermined");
    const rawSources = Array.isArray(parsed.assessment_sources) && parsed.assessment_sources.length
      ? parsed.assessment_sources
      : (Array.isArray(parsed.sources) ? parsed.sources : []);
    const rawRelated = Array.isArray(parsed.assessment_related) && parsed.assessment_related.length
      ? parsed.assessment_related
      : (Array.isArray(parsed.related) ? parsed.related : []);
    const sources = rawSources.slice(0, 10).map(sanitizeSource);
    const related = rawRelated.filter((s) => s && s.url).slice(0, 5).map(sanitizeSource);
    const humanReason = extractHumanReason(parsed, row.reason, assessment);
    const assessmentReason = String(parsed.assessment_reason ?? row.reason ?? parsed.reason ?? "").trim() || null;
    const checkedAt = Number.isFinite(Number(parsed.checked_at))
      ? Number(parsed.checked_at)
      : (Number.isFinite(Number(row.checked_at)) ? Number(row.checked_at) : null);
    const parts = Array.isArray(parsed.parts)
      ? parsed.parts.slice(0, 12).map((p) => ({
        year: p?.year ?? null,
        text: typeof p?.text === "string" ? p.text : null,
        assessment: String(p?.assessment ?? "undetermined"),
        assessment_label: String(p?.assessment_label ?? ""),
        assessment_reason: typeof p?.assessment_reason === "string" ? p.assessment_reason : null,
        sources: Array.isArray(p?.sources) ? p.sources.slice(0, 6).map(sanitizeSource) : [],
      }))
      : [];
    const homophoneRaw = parsed.homophone_correction ?? parsed.claim?.context?.homophone_correction;
    const homophoneCorrection = homophoneRaw && typeof homophoneRaw.original === "string" && typeof homophoneRaw.corrected === "string"
      && homophoneRaw.original.trim() && homophoneRaw.corrected.trim() && homophoneRaw.original.trim() !== homophoneRaw.corrected.trim()
      ? { original: homophoneRaw.original.trim(), corrected: homophoneRaw.corrected.trim() }
      : null;
    const rawQueryCorrections = parsed.query_corrections ?? parsed.claim?.context?.query_corrections;
    const queryCorrections = Array.isArray(rawQueryCorrections)
      ? rawQueryCorrections.slice(0, 8)
        .filter((e) => e && typeof e.original === "string" && typeof e.corrected === "string" && e.original.trim() && e.corrected.trim() && e.original.trim() !== e.corrected.trim())
        .map((e) => ({ kind: String(e.kind ?? ""), original: e.original.trim(), corrected: e.corrected.trim(), verified: e.verified === true }))
      : [];
    return {
      claim_text: String(row.claim_text ?? ""),
      claim_kind: String(row.claim_kind ?? ""),
      claim_t: Number.isFinite(Number(row.claim_t)) ? Number(row.claim_t) : null,
      assessment,
      assessment_label: String(parsed.assessment_label ?? ""),
      assessment_reason: assessmentReason,
      verdict: String(row.verdict ?? "undetermined"),
      reason: humanReason,
      guardian_summary: humanReason,
      checked_at: checkedAt,
      parts,
      homophone_correction: homophoneCorrection,
      query_corrections: queryCorrections,
      sources,
      related,
    };
  });

  const beforeCount = verifications.length;
  if (dedupUndetermined && verifications.length > 1) {
    verifications = deduplicateUndeterminedClaims(verifications);
  }
  verifications = sortVerifications(verifications);
  const removedCount = beforeCount - verifications.length;

  let deferred = [];
  try {
    const roundRow = db.prepare(
      "SELECT payload FROM debug_records WHERE kind = 'verify_round' AND content_id = ? ORDER BY at DESC LIMIT 1",
    ).get(item.content_id);
    const roundPayload = roundRow ? safeJson(roundRow.payload, null) : null;
    if (Array.isArray(roundPayload?.deferred)) {
      deferred = roundPayload.deferred.slice(0, 30).map((d) => ({
        reason: typeof d?.reason === "string" ? d.reason : null,
        text: typeof d?.text === "string" ? d.text : null,
      }));
    }
  } catch {
    // 旧库可能没有 debug_records 表，保持空数组
  }

  const persRow = db.prepare(
    "SELECT record FROM perspective_runs WHERE content_id = ? ORDER BY updated_at DESC LIMIT 1",
  ).get(item.content_id);
  const pRec = persRow ? safeJson(persRow.record, null) : null;
  const cachedRoles = pRec ? buildRolesFromCache(pRec) : [];
  const defaultRoleId = pRec?.last_role_id
    || pRec?.expert_cards?.[0]?.role_id
    || cachedRoles[0]?.id
    || null;
  const perspectives = pRec ? {
    status: pRec.status ?? "done",
    core_status: pRec.core_status ?? null,
    expert_status: pRec.expert_status ?? null,
    expert_failure_kind: pRec.expert_failure_kind ?? null,
    expert_notice: pRec.expert_notice ?? null,
    summary: typeof pRec.summary === "string" ? pRec.summary : null,
    event: pRec.event ? { id: pRec.event.id ?? null, title: buildEventTitle(pRec.event) } : null,
    overview: Array.isArray(pRec.overview) ? pRec.overview : [],
    context: Array.isArray(pRec.context) ? pRec.context : [],
    evidence: Array.isArray(pRec.evidence) ? pRec.evidence.slice(0, 16) : [],
    references: Array.isArray(pRec.references) ? pRec.references.slice(0, 16) : [],
    viewpoints: Array.isArray(pRec.viewpoints) ? pRec.viewpoints.slice(0, 12) : [],
    viewpoint_status: pRec.viewpoint_status ?? null,
    related_picks: Array.isArray(pRec.related_picks) ? pRec.related_picks.slice(0, 10) : [],
    observed: pRec.observed && typeof pRec.observed === "object"
      ? {
        title: typeof pRec.observed.title === "string" ? pRec.observed.title : "",
        gaps: Boolean(pRec.observed.gaps),
        has_asr: Boolean(pRec.observed.has_asr),
        asr_segments: Number.isFinite(Number(pRec.observed.asr_segments)) ? Number(pRec.observed.asr_segments) : 0,
        cc_segments: Number.isFinite(Number(pRec.observed.cc_segments)) ? Number(pRec.observed.cc_segments) : 0,
        passages: Array.isArray(pRec.observed.passages)
          ? pRec.observed.passages.slice(0, 20).map((p) => ({
            t_ms: Number.isFinite(Number(p?.t_ms)) ? Number(p.t_ms) : 0,
            end_ms: Number.isFinite(Number(p?.end_ms)) ? Number(p.end_ms) : 0,
          }))
          : [],
      }
      : null,
    checked_at: Number.isFinite(Number(pRec.checked_at)) ? Number(pRec.checked_at) : null,
    claim: pRec.claim && typeof pRec.claim === "object"
      ? {
        quote: typeof pRec.claim.quote === "string" ? pRec.claim.quote : "",
        t_ms: Number.isFinite(Number(pRec.claim.t_ms)) ? Number(pRec.claim.t_ms) : null,
      }
      : null,
    roles: cachedRoles,
    recommended_role: defaultRoleId,
    last_role_id: defaultRoleId,
    expert_cards: Array.isArray(pRec.expert_cards) ? pRec.expert_cards : [],
    expert_cache: pRec.expert_cache && typeof pRec.expert_cache === "object" ? pRec.expert_cache : {},
  } : null;

  const ready = verifications.length > 0 || Boolean(perspectives);
  const shortTitle = String(item.title ?? bvid)
    .replace(/^【[^】]+】\s*/, "")
    .trim();
  return {
    preset: {
      bvid,
      label: (shortTitle || bvid).slice(0, 16),
      tag: transcript.some((s) => s.source === "asr") ? "含语音转写" : "精选示例",
      title: String(item.title ?? bvid).slice(0, 120),
      author: String(item.source_name ?? "").slice(0, 60),
      desc: String(item.desc_text ?? "").slice(0, 300),
      duration_s: Number.isFinite(Number(item.duration_s)) && Number(item.duration_s) > 0
        ? Math.round(Number(item.duration_s))
        : null,
      ready,
      transcript,
      verification: verifications.length ? { status: "done", deferred, verifications } : null,
      perspectives,
    },
    stats: { bvid, beforeCount, afterCount: verifications.length, removedCount, roles: cachedRoles.length },
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.db) {
    console.error("请通过 --db 指定源 SQLite 数据库路径");
    process.exit(1);
  }
  const dbPath = resolve(args.db);
  if (!existsSync(dbPath)) {
    console.error(`数据库不存在：${dbPath}`);
    process.exit(1);
  }
  const bvids = args.bvids
    .split(",")
    .map((s) => s.trim())
    .filter((s) => BVID_RE.test(s));
  if (!bvids.length) {
    console.error("未提供有效的 BV 号");
    process.exit(1);
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  let results;
  try {
    results = bvids.map((bvid, idx) => readPresetFromDb(db, bvid, idx, { dedupUndetermined: args.dedupUndetermined }));
  } finally {
    db.close();
  }

  const presets = results.map((r) => r.preset);
  const outPath = resolve(args.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify({ schema_version: 1, presets }, null, 2) + "\n", "utf8");

  const readyCount = presets.filter((p) => p.ready).length;
  console.log(`已导出 ${presets.length} 个槽位（其中 ${readyCount} 个含预置结果）-> ${outPath}`);
  for (const r of results) {
    if (r.stats) {
      console.log(`  - ${r.stats.bvid}: 断言 ${r.stats.beforeCount} -> ${r.stats.afterCount}（剔除重复待补证 ${r.stats.removedCount} 条），已缓存视角 ${r.stats.roles} 个`);
    }
  }
}

main();
