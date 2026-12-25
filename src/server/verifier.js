// 内容核验编排（docs/VERIFY-SPEC.md）。
// 薄的一层：确定性的部分（门控、覆盖、来源分级与去重、档位聚合、文案）走 src/core；
// AI 只负责抽断言与逐来源判断立场（ai.js 是唯一 LLM 出口），检索只走 search.js（唯一检索出口）。
import { canonicalClaimKey, claimsSemanticallyEquivalent, eventIdentity, normalizeEventClaim, nearbyLines, restoreClaim, needsReferent, mergeContinuations, splitCompoundClaim, yearChecks, resolveReference, matchesFocusYear } from "../core/claim-resolution.js";
import { createHash, randomUUID } from "node:crypto";
import { ASSESSMENT_LABELS, gateVerification, aggregateFactVerification, hasAssessment, isTimelessAcademicClaim, pickPopup } from "../core/verify.js";
import { coverageRatio, gaps, watchedSeconds } from "../core/coverage.js";
import { extractLeadEnglishTerms, factSourceFor, mergeSearchResults, selectVerificationCandidates } from "../core/fact-sources.js";
import { factSourceCatalog } from "./fact-source-catalog.js";
import { renderAssessmentBasis, renderEvidenceScope, renderGuardianSummary, renderVerdict } from "../core/verify-text.js";
import { buildVerificationHighlight } from "../core/verify-diff.js";
import { locateParagraphs } from "../core/page-text.js";
import { claimValues, extractLocatorKeywords, extractLocatorNumbers, hasUnresolvedTwoDigitYear, isPublisherEntity, metricKeysOf } from "../core/claim-context.js";
import { FETCH, SEARCH, VERIFY, VERIFY_MODES, VERIFY_PLAN, VERIFY_PROFILES } from "../core/constants.js";
import { sanitizeQueryCorrections } from "../core/science-terms.js";
import {
  PLAN_VERSION, HARD_ANCHOR_KINDS, createBudget, budgetCheck, budgetSpend, budgetSummary, gapOf, mergeDeferred, refineStopReason, originalSourceQuery,
} from "../core/verify-plan.js";
import { segmentKey, windowSegments, transcriptSummary, mergeTranscriptTracks } from "../core/transcript-window.js";
import { LOCAL_LABEL_VERSION } from "./local-label.js";
import { classifyVerificationTrack, validateQueryEn } from "../core/verify-track.js";
import { revalidateStanceWithJevRescue, semanticRescueConflict } from "./ai.js";

// search.js 里"没配好"的原因统一成 disabled；其余原样（budget_exhausted / all_engines_suspended / unreachable / timeout / bad_query）
const DISABLED_REASONS = new Set(["no_api_key", "banned_host", "bad_base_url"]);
// 这些"不确定"原因曾用于补问另一家服务商。当前在线只有博查，单服务商不会触发该分支。
const ESCALATE_REASONS = new Set(["no_sources", "only_low_tier", "no_relevant"]);
// Knowledge Track 的英文研究线索（设计 §C3）：原句/上下文含外文名、英文词或学术论文/期刊/研究团队等表述。
const ENGLISH_RESEARCH_CLUE_RE = /[A-Za-z]{2,}|学术论文|论文|期刊|研究团队|研究小组|课题组|学者|教授|大学|实验室|研究院|研究所/;
// 历史缓存/旧数据中可能混入 qualifiers 的纯统计数值：anchorsOf 跳过，避免把待核数值送入 scopeAnchors。
const BARE_STAT_VALUE_RE = /^(?:约|大约|约为|超过|不足|近|超|不到)?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:万|亿|‰|%|％|万人|万对|亿元|万元|个百分点)$/;
const HAN_CHAR_RE = /[\u3400-\u9fff]/;
// 中文偏方/民俗/本土语境：不主动切英文查询，避免把第二轮浪费在域外语料上。
// 同时匹配「吃/喝/敷/贴… + 某物 + 治」这类典型食疗/偏方句式。
const LOCAL_REMEDY_CONTEXT_RE = /(?:偏方|土方|祖传|秘方|食疗|药膳|穴位|经络|艾灸|拔罐|刮痧|上火|湿气|补肾|壮阳|排毒|气血|脾胃|阴虚|阳虚|寒性|热性|中药|草药|药酒|泡脚|(?:吃|喝|用|敷|贴|涂|嚼|吞|泡)[^。；，\n]{1,10}(?:能|可以|可|用来|有助于)?治)/;
function isLocalRemedyClaim(claim) {
  const text = [claim?.text, claim?.context?.entity, ...(Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : [])]
    .filter((part) => typeof part === "string" && part).join(" ");
  return LOCAL_REMEDY_CONTEXT_RE.test(text);
}
function sourceLooksChinese(source) {
  try {
    if (new URL(String(source?.url ?? "")).hostname.toLowerCase().endsWith(".cn")) return true;
  } catch {
    // 无有效 URL 时继续按文本判断
  }
  const text = `${source?.title ?? ""} ${source?.snippet ?? ""}`;
  const han = (text.match(/[\u3400-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return han >= 4 && han * 2 >= latin;
}
function decisiveContradictSources(list) {
  return (Array.isArray(list) ? list : []).filter((source) => source
    && source.stance === "contradict" && (source.fact_source?.tier ?? source.tier ?? 3) <= 2);
}

// 英文正文定位词：从问题/检索查询/待核证据里取长度 ≥3 的拉丁实词，剔除常见停用词。
const ENGLISH_LOCATOR_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "these", "those", "was", "were", "are", "has", "have", "had",
  "not", "but", "its", "their", "into", "about", "over", "under", "after", "before", "between", "during", "through",
  "which", "while", "what", "when", "where", "who", "whom", "why", "how", "than", "then", "also", "only", "more", "most",
  "such", "can", "could", "may", "might", "will", "would", "should", "does", "did", "done", "been", "being", "one", "two", "three",
]);
// 辟谣/纠偏视频的定向补抽：标题/简介或首轮被过滤的 rejected 谣言说明作者在辟谣；
// 若首轮没有拿到任何已认可断言，就在纠偏线索窗口上再做一次只抽作者结论的调用。
const DEBUNK_CONTEXT_RE = /(?:辟谣|打假|纠偏|误区|别再|真相|假的|传言|谣言|毒科普|伪科普|网传|不实)/;
const DEBUNK_CORRECTION_CUE_RE = /(?:其实|事实上|实际上|正确的是|并不是|而是|真正|记住|结论是|才不会|不会|不能|没有证据|最高效|最有效|首先|其次)/;
function hasDebunkContext(item, out) {
  if (DEBUNK_CONTEXT_RE.test([item?.title, item?.desc].filter(Boolean).join(" "))) return true;
  return Number(out?.dropped?.author_rejected) > 0;
}
function debunkFocusSegments(segments) {
  const list = Array.isArray(segments) ? segments : [];
  if (!list.length) return list;
  const keep = new Set();
  for (let i = 0; i < list.length; i += 1) {
    if (!DEBUNK_CORRECTION_CUE_RE.test(String(list[i]?.text ?? ""))) continue;
    for (let j = Math.max(0, i - 2); j <= Math.min(list.length - 1, i + 3); j += 1) keep.add(j);
  }
  return keep.size >= 4 ? list.filter((_, index) => keep.has(index)) : list;
}

function englishLocatorWords(...values) {
  const out = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const word of value.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? []) {
      const lower = word.toLowerCase();
      if (ENGLISH_LOCATOR_STOPWORDS.has(lower) || out.includes(lower)) continue;
      out.push(lower);
    }
  }
  return out;
}

export function createVerifier(deps = {}) {
  const store = deps.store;
  const ai = deps.ai;
  const searchProvided = deps.search !== undefined;
  const search = deps.search ?? null;
  const localLabel = typeof deps.localLabel === "function" ? deps.localLabel : null;
  const localVersion = typeof deps.localVersion === "string" && deps.localVersion ? deps.localVersion : LOCAL_LABEL_VERSION;
  const sourceCatalog = deps.sourceCatalog ?? factSourceCatalog;
  const now = deps.now ?? (() => Date.now());
  const log = typeof deps.log === "function" ? deps.log : () => {};
  const sleep = typeof deps.sleep === "function"
    ? deps.sleep
    : (ms, signal = null) => new Promise((resolve) => {
      if (!Number.isFinite(ms) || ms <= 0 || signal?.aborted) { resolve(); return; }
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener?.("abort", onAbort);
        resolve();
      }, ms);
      if (typeof timer.unref === "function") timer.unref();
      signal?.addEventListener?.("abort", onAbort, { once: true });
    });
  const ttlMs = deps.ttlMs ?? SEARCH.cacheTtlMs; // 已存结论的有效期，与检索缓存一致
  if (!store || !ai) throw new TypeError("createVerifier requires store and ai");
  // Bocha Jev 语义兜底（可选）：仅在已启用且配置可用时调用；任何失败都静默保持原规则降级。
  const jev = deps.jev ?? null;
  const jevThreshold = Number.isFinite(Number(deps.jevThreshold)) ? Number(deps.jevThreshold) : 0.85;
  const jevMaxCallsPerClaim = Number.isFinite(Number(deps.jevMaxCallsPerClaim))
    ? Math.max(0, Math.floor(Number(deps.jevMaxCallsPerClaim)))
    : 4;
  const jevCallsByClaim = new WeakMap(); // 每轮传入的 claim 对象天然按轮隔离

  function resolveItem(contentId) {
    const item = store.getItem(contentId);
    if (!item) return null;
    if (!localLabel) return item;
    const status = item.annotation?.status ?? "pending";
    const stale = item.annotation?.label_version !== localVersion;
    const hasEvidence = Boolean(item.desc) || (Array.isArray(item.tags) && item.tags.length > 0);
    // pending：首次打标；unknown 补入简介/标签，或本地规则版本过期：在门控前同步重跑一次，不依赖异步队列。
    const shouldLabel = status === "pending" || ((status === "local" || status === "unknown") && stale)
      || (status === "unknown" && hasEvidence);
    if (shouldLabel) {
      try {
        const label = localLabel(item);
        if (label) {
          const topics = Array.isArray(label.topics) ? label.topics : [];
          const hasCategory = Boolean(label.cat_l1 || topics.length);
          const valueNotes = label.content_type
            ? { ...(item.value_notes && typeof item.value_notes === "object" ? item.value_notes : {}), content_type: label.content_type }
            : (item.value_notes ?? null);
          const annotation = {
            status: hasCategory ? "local" : "unknown",
            model: "local-13",
            at: now(),
            engine: "local",
            label_version: localVersion,
            category: label.cat_l1 ?? null,
            category_source: label.cat_source ?? "unknown",
            category_conf: typeof label.cat_conf === "number" ? label.cat_conf : 0,
          };
          // 结果没变就不重复写库：unknown 且简介/标签仍在时，每次核验都会走到这里。
          const prev = item.annotation ?? {};
          const sameAnnotation = prev.status === annotation.status && prev.label_version === annotation.label_version
            && prev.category === annotation.category && prev.category_source === annotation.category_source
            && prev.category_conf === annotation.category_conf;
          const sameNotes = (item.value_notes?.content_type ?? null) === (valueNotes?.content_type ?? null);
          if (sameAnnotation && sameNotes && JSON.stringify(item.topics ?? []) === JSON.stringify(topics)) return item;
          return store.upsertItem({ ...item, topics, value_notes: valueNotes, annotation });
        }
      } catch (error) {
        log("[verifier] local label failed:", error?.message ?? error);
      }
    }
    return item;
  }

  // 核验策略（docs/PLAN-AGENT-SEARCH.md §5）：生产入口注入 agent，未指定策略的独立回放沿用 legacy；
  // 各护航挡位可通过 preferredStrategy / maxClaims / allowBodyFetch 覆盖当前轮次策略。
  const baseStrategy = deps.strategy === "agent" ? "agent" : "legacy";
  const retrySearchTimeoutMs = Number.isFinite(deps.retrySearchTimeoutMs) && deps.retrySearchTimeoutMs > 0 ? deps.retrySearchTimeoutMs : 15000;
  const retryDeadlineBaseMs = Number.isFinite(deps.retryDeadlineBaseMs) && deps.retryDeadlineBaseMs > 0 ? deps.retryDeadlineBaseMs : 120000;
  const retryDeadlinePerClaimMs = Number.isFinite(deps.retryDeadlinePerClaimMs) && deps.retryDeadlinePerClaimMs >= 0 ? deps.retryDeadlinePerClaimMs : 30000;
  const retryDeadlineMaxMs = Number.isFinite(deps.retryDeadlineMaxMs) && deps.retryDeadlineMaxMs > 0 ? deps.retryDeadlineMaxMs : 600000;
  const explicitSchedule = deps.schedule ?? {};
  const bounded = (raw, fallback, min, max) => (raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw)))
    ? Math.max(min, Math.min(max, Number(raw)))
    : fallback;
  const currentMode = () => {
    const saved = store.getConfig?.("verify_guard_mode");
    if (VERIFY_MODES.includes(saved)) return saved;
    return VERIFY_MODES.includes(deps.mode) ? deps.mode : "standard";
  };
  const currentProfile = (mode = currentMode()) => VERIFY_PROFILES[mode] ?? VERIFY_PROFILES.standard;
  // 单源反驳补查的触发门槛与当前护航档位的自动展开策略对齐。
  const gapOptionsForRun = () => {
    const popup = currentProfile().popup;
    return {
      minContradict: Number.isFinite(popup.min_contradict_for_popup) ? popup.min_contradict_for_popup : VERIFY.thresholds.minIndependentContradict,
      autoOpensWeak: Array.isArray(popup.auto_open_assessments) && popup.auto_open_assessments.includes("weak_contradict"),
    };
  };
  const scheduleFor = (profile) => {
    const base = profile.schedule;
    return {
      fraction: bounded(explicitSchedule.fraction, base.fraction, 0.05, 1),
      min_seconds: base.min_seconds,
      max_seconds: base.max_seconds,
      cooldown_ms: bounded(explicitSchedule.cooldown_ms, base.cooldown_ms, 30000, 600000),
      min_new_chars: bounded(explicitSchedule.min_new_chars, base.min_new_chars, 40, 1000),
      auto_daily_limit: base.auto_daily_limit,
    };
  };
  const strategyFor = (profile) => {
    const pref = profile.budget.preferredStrategy;
    if (pref === "legacy") return "legacy";
    if (pref === "agent") return typeof ai.planVerification === "function" ? "agent" : "legacy";
    return baseStrategy;
  };
  const planLimitsFor = (profile, manualLimit = null) => ({
    ...VERIFY_PLAN.budgets,
    maxExternalRequestsPerRound: profile.budget.maxExternalRequestsPerRound,
    ...(manualLimit ? {
      maxExternalRequestsPerRound: manualLimit * VERIFY_PLAN.budgets.maxExternalRequestsPerClaim,
      maxModelCallsPerRound: 2 + manualLimit * 5,
      roundDeadlineMs: 600000,
    } : {}),
    ...(deps.planBudgets ?? {}),
  });
  // 检索前置拦截：显式注入的 search 为 null 或 status() 报 disabled（未配置 Key / 离线）时，本轮不调用任何模型。
  // 未注入 search 的历史回放/单测沿用逐条失败语义（逐条结论仍是 search_unavailable）。
  const searchUsable = () => {
    if (!searchProvided) return true;
    if (!search) return false;
    if (typeof search.status === "function") {
      let st = null;
      try {
        st = search.status();
      } catch {
        return false;
      }
      if (!st || st.mode === "disabled") return false;
      if (Array.isArray(st.providers) && st.providers.length) return st.providers.some((p) => p?.mode !== "disabled");
      return true;
    }
    return search.mode !== "disabled";
  };
  const searchUnavailableStatus = () => ({ status: "search_unavailable", search: searchStatus(search) });
  // 记一轮 search_unavailable（不调模型）：start 的即时响应与 peek 的最后轮次都能如实反映。
  function noteSearchUnavailable(contentId, options, profile, activeStrategy) {
    const t = now();
    const round = { id: randomUUID(), kind: "verify_round", content_id: contentId, at: t,
      trigger: options.trigger === "auto" ? "auto" : "manual", status: "search_unavailable", strategy: activeStrategy, guard_mode: profile.mode,
      errors: ["search_unavailable"], search: searchStatus(search), checked: 0, reused: 0, results: [], deferred: [], steps: [], finished_at: t, elapsed_ms: 0,
      title: store.getItem(contentId)?.title ?? "" };
    saveRound(round);
    return searchUnavailableStatus();
  }
  const running = new Map(); // content_id -> Promise（同一内容并发只跑一次）
  const activeRuns = new Map(); // content_id -> { controller, gen, cancelled, round }
  let resetGen = 0;
  const isRunStopped = (runCtx) => Boolean(runCtx && (runCtx.gen !== resetGen || runCtx.cancelled));

  // ---- 正文补查（docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 第 4 步）----
  // 试验开关：deps.pageReader 为空就是关闭；guardian 在预算内开启，light 强制关闭，standard 按 defaultEnabled 决定。
  const pageReader = deps.pageReader ?? null;
  const bodyFetch = {
    defaultEnabled: deps.bodyFetch?.defaultEnabled ?? Boolean(pageReader),
    maxPagesPerRound: Number.isFinite(deps.bodyFetch?.maxPagesPerRound) ? Math.max(1, Math.min(8, deps.bodyFetch.maxPagesPerRound)) : FETCH.maxPagesPerRound,
    maxAttemptsPerRound: Number.isFinite(deps.bodyFetch?.maxAttemptsPerRound) ? Math.max(1, deps.bodyFetch.maxAttemptsPerRound) : (FETCH.maxAttemptsPerRound ?? 8),
    maxAttemptsForClaim: Number.isFinite(deps.bodyFetch?.maxAttemptsForClaim) ? Math.max(1, deps.bodyFetch.maxAttemptsForClaim) : (FETCH.maxAttemptsForClaim ?? 3),
    // 一条断言首轮和二轮各至多补查 1 页（同一条断言总计最多 2 页）；已读 URL 由 ledger.tried 去重。
    maxPerClaim: Number.isFinite(deps.bodyFetch?.maxPerClaim) ? Math.max(1, Math.min(4, deps.bodyFetch.maxPerClaim)) : 2,
    evidencePolicyVersion: FETCH.evidencePolicyVersion ?? 2,
  };
  const bodyFetchEnabledFor = (profile) => {
    if (!pageReader) return false;
    if (profile.budget.allowBodyFetch === false) return false;
    if (profile.budget.allowBodyFetch === true) return true;
    return bodyFetch.defaultEnabled;
  };
  const policySnapshot = (profile) => ({
    mode: profile.mode,
    auto_open_assessments: [...profile.popup.auto_open_assessments],
    min_contradict_for_popup: profile.popup.min_contradict_for_popup,
    ui: { ...profile.ui },
  });
  const getSettings = (mode = currentMode()) => {
    const validMode = VERIFY_MODES.includes(mode) ? mode : "standard";
    const profile = currentProfile(validMode);
    return {
      mode: profile.mode,
      profile: {
        mode: profile.mode,
        schedule: scheduleFor(profile),
        popup: {
          enabled: profile.popup.enabled,
          auto_open_assessments: [...profile.popup.auto_open_assessments],
          min_contradict_for_popup: profile.popup.min_contradict_for_popup,
        },
        ui: { ...profile.ui },
      },
    };
  };
  function bodyLedger() {
    return { pages: 0, attempts: 0, ok_pages: 0, changed: 0, elapsed_ms: 0, claims: new Map(), tried: new Map(), items: [] };
  }
  // 候选：摘要判"无关"、但对象与题目相符、且不是因为对象/条件对不上。
  // 有明确 missing 的优先；一/二档权威来源若主题相关但摘要截断缺分项，也允许作为次级补查候选。
  // 若代表页为 tier 1 且同官网存在低相似度备用文档（alternates），一并挂入正文补查候选（复用代表页 source_id，不新增投票来源）。
  function pickBodyTargets(list, alternates = []) {
    const candidates = (Array.isArray(list) ? list : []).filter((s) => s
      && s.stance === "irrelevant"
      && s.relevant === true
      && (!s.downgraded || s.downgraded === "scope_unknown")
      && ((typeof s.missing === "string" && Boolean(s.missing)) || (s.fact_source?.tier ?? 3) <= 2));
    const ordered = candidates.sort((a, b) => Number(Boolean(b.missing)) - Number(Boolean(a.missing))
      || (a.fact_source?.tier ?? 3) - (b.fact_source?.tier ?? 3)
      || (a.rank ?? 0) - (b.rank ?? 0));
    if (!Array.isArray(alternates) || !alternates.length) return ordered;
    const out = [];
    const seenUrl = new Set(ordered.map((s) => s.url));
    for (const rep of ordered) {
      out.push(rep);
      for (const alt of alternates) {
        if (!alt || alt.representative_url !== rep.url || seenUrl.has(alt.url)) continue;
        seenUrl.add(alt.url);
        out.push({ ...alt, source_id: rep.source_id, stance: "irrelevant", relevant: true, prior_stance: rep.prior_stance ?? null });
      }
    }
    return out;
  }
  function bodyLocator(claim) {
    const anchors = (Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []).map((a) => String(a?.quote ?? "")).filter(Boolean);
    for (const entry of Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : []) if (entry) anchors.push(String(entry));
    // 已验证别名与规划器给出的英文学名：让英文学术论文的 Abstract / Results 段落也能被定位到。
    for (const field of ["aliases", "en_aliases"]) {
      const list = claim?.context?.[field];
      if (!Array.isArray(list)) continue;
      for (const entry of list) if (typeof entry === "string" && entry.trim()) anchors.push(entry.trim());
    }
    const numbers = extractLocatorNumbers(claim?.text ?? "");
    const keywords = extractLocatorKeywords(claim?.text ?? "");
    // Knowledge Track：英文查询词与规范化命题同步纳入正文定位词（设计 §C5.3）。
    for (const word of englishLocatorWords(claim?.plan?.question, claim?.query, claim?.plan?.evidence_needed, claim?.plan?.query_en, claim?.proposition)) {
      if (!keywords.includes(word)) keywords.push(word);
    }
    return { anchors: [...new Set(anchors)].slice(0, 12), numbers, metric: metricKeysOf("", claim?.text ?? "")[0] ?? "", keywords };
  }

  // 立场判断分轨：Knowledge Track 用语义 Judge，其余（与缺方法时的回放/单测）沿用原 judgeStances。
  async function judgeClaimSources(claim, sources, anchors, signal) {
    if (claim?.track === "knowledge" && typeof ai.judgeKnowledgeStances === "function") {
      return ai.judgeKnowledgeStances({ claim, sources, anchors }, { signal });
    }
    return ai.judgeStances({ claim, sources, anchors }, { signal });
  }

  // 反驳票二阶段独立核实（设计 §D2）：仅 knowledge 轨道的 Tier 1/2 contradict 候选触发；
  // 三项未全为 true（或复核不可用）一律降级 irrelevant 并留痕，不计票、不弹窗。
  // 复核使用独立预算余量（maxConfirmCallsPerRound）：常规模型调用额度用尽时，
  // 已命中的反驳票仍能完成复核；只有独立余量本身用尽才记录 confirm_skipped 后降级。
  async function confirmKnowledgeContradictions(claim, stances, budget, signal) {
    if (claim?.track !== "knowledge" || typeof ai.confirmKnowledgeContradiction !== "function") return stances;
    const tierOf = (s) => s?.fact_source?.tier ?? s?.tier ?? 3;
    const targets = stances.filter((s) => s && s.stance === "contradict" && tierOf(s) <= 2);
    if (!targets.length) return stances;
    const downgrade = (s, extra = {}) => ({ ...s, stance: "irrelevant", downgraded: "contradict_unconfirmed", prior_stance: "contradict", ...extra });
    const budgetState = budgetCheck(budget, { kind: "confirm", nowMs: now() });
    if (!budgetState.ok) {
      const ids = new Set(targets.map((s) => s.source_id));
      return stances.map((s) => (ids.has(s?.source_id) ? downgrade(s, { confirm_skipped: budgetState.reason ?? "over_budget" }) : s));
    }
    budgetSpend(budget, { kind: "confirm" });
    let checked = null;
    try {
      checked = await ai.confirmKnowledgeContradiction({
        claimText: claim.text,
        proposition: claim.proposition ?? null,
        context: claim.context ?? null,
        candidates: targets.map((s) => ({
          source_id: s.source_id,
          title: s.title,
          snippet: s.snippet,
          ...(typeof s.body === "string" && s.body ? { paragraph: s.body } : s.paragraph?.clause ? { paragraph: s.paragraph.clause } : {}),
          quote: s.quote,
          rationale: s.rationale ?? null,
          conflict_type: s.conflict_type ?? null,
        })),
      }, { signal });
    } catch {
      checked = null;
    }
    const byId = new Map((checked && !checked.degraded && Array.isArray(checked.confirmations) ? checked.confirmations : [])
      .map((entry) => [entry.source_id, entry]));
    const ids = new Set(targets.map((s) => s.source_id));
    return stances.map((s) => {
      if (!ids.has(s?.source_id)) return s;
      return byId.get(s.source_id)?.confirmed === true ? s : downgrade(s);
    });
  }
  // 一条断言最多送 1 页进模型复判；若首位候选抓空（0 段）、无相关段落，或仅弱匹配（score < 6）且本轮尚有页数预算，
  // 则顺延读取下一候选页做纯本地段落打分，择优送 1 页进模型复判（不增加模型调用次数）。
  // 同一来源的摘要判定被正文判定**替换**（不新增来源票）。
  async function fetchBodyForClaim(claim, list, ledger, t, budget, originals, alternates = [], signal = null, meta = null) {
    const key = claimIdentity(claim);
    if (!pageReader || !ledger || !budgetCheck(budget, { kind: "model", nowMs: now() }).ok) return null;
    // 不用“断言已补查过”一刀切：二轮检索可能找到完全不同的高价值辟谣页。
    // 改为每条断言最多补查 maxPerClaim 次（默认 2：首轮/二轮各 1 次），同 URL 仍由 tried 去重。
    if ((ledger.claims.get(key) ?? 0) >= bodyFetch.maxPerClaim || ledger.pages >= bodyFetch.maxPagesPerRound || ledger.attempts >= bodyFetch.maxAttemptsPerRound) return null;
    const targets = pickBodyTargets(list, alternates);
    if (!targets.length) return null;
    const tried = ledger.tried.get(key) ?? new Set();
    ledger.tried.set(key, tried);
    let lastNote = null;
    let bestCandidate = null;
    const maxAttemptsForClaim = bodyFetch.maxAttemptsForClaim;
    const locator = bodyLocator(claim);
    for (const target of targets) {
      if (!budgetCheck(budget, { kind: "model", nowMs: now() }).ok) break;
      if (ledger.pages >= bodyFetch.maxPagesPerRound || ledger.attempts >= bodyFetch.maxAttemptsPerRound || tried.size >= maxAttemptsForClaim) break;
      if (tried.has(target.url)) continue;
      tried.add(target.url);
      ledger.attempts += 1;
      const started = now();
      let page = null;
      try {
        page = await pageReader.read(target.url, { signal });
      } catch {
        page = { ok: false, reason: "unreachable" };
      }
      const elapsed = Math.max(0, now() - started);
      ledger.elapsed_ms += elapsed;
      const item = { claim: claim.text.slice(0, 40), source_id: target.source_id, url: target.url, ok: page?.ok === true, reason: page?.reason ?? null, elapsed_ms: page?.elapsed_ms ?? elapsed, from_cache: page?.from_cache === true };
      if (!page?.ok) {
        // 失败页不占有效页预算，只记尝试次数（ledger.attempts 在读取前已累计）。
        lastNote = { ...item, outcome: "fetch_failed" };
        ledger.items.push(lastNote);
        continue;
      }
      ledger.ok_pages += 1;
      const paragraphs = Array.isArray(page.paragraphs) ? page.paragraphs : [];
      // 空壳页不消耗有效页预算，两次检索共享尝试次数上限。
      if (paragraphs.length > 0) ledger.pages += 1;
      const located = locateParagraphs(paragraphs, { ...locator, excludeText: target.snippet ?? "" });
      const first = located[0];
      // 定位到的段落 + 必要邻段（最多两段，试验值）：只送选中的数据，不外发整页。
      const picked = located.slice(0, 2).map((entry) => paragraphs.find((p) => p.index === entry.index)).filter(Boolean);
      const text = picked.map((entry) => entry.text).join(" ");
      if (!picked.length || !text) {
        lastNote = { ...item, outcome: "no_relevant_paragraph" };
        ledger.items.push(lastNote);
        continue;
      }
      const score = first?.score ?? 0;
      if (!bestCandidate || score > bestCandidate.score) {
        bestCandidate = { target, page, item, first, picked, text, score };
      }
      if (score >= 6) break;
    }
    if (!bestCandidate) return lastNote ? { stances: null, note: lastNote } : null;
    const { target, page, item, first, picked, text } = bestCandidate;
    if (!budgetCheck(budget, { kind: "model", nowMs: now() }).ok) return { stances: null, note: lastNote };
    ledger.claims.set(key, (ledger.claims.get(key) ?? 0) + 1);
    budgetSpend(budget, { kind: "model" });
    let judged = null;
    try {
      judged = await judgeClaimSources(claim, [{ ...target, body: text }], anchorsOf(claim), signal);
    } catch {
      judged = null;
    }
    if (!judged || judged.degraded || !judged.stances?.length) {
      lastNote = { ...item, paragraph_index: first.index, outcome: "judge_failed" };
      ledger.items.push(lastNote);
      return { stances: null, note: lastNote };
    }
    const next = judged.stances[0];
    // 只有**模型这次标成网页正文、而且能在选中的正文段落里逐字找到**的引文，才算正文证据：
    // 引文其实出自标题/摘要时不能署名为"网页正文"，也不能计入正文新增支持（11/21 审核 P1）。
    const quoteText = typeof next.quote === "string" ? next.quote.replace(/\s+/g, " ").trim() : "";
    const owner = next.evidence === "web_body" && quoteText
      ? picked.find((entry) => entry.text.replace(/\s+/g, " ").includes(quoteText)) ?? null
      : null;
    const trace = { ...item, paragraph_index: owner?.index ?? null, published_at: page.published_at ?? null, fetched_at: page.fetched_at ?? t, quote: next.quote ?? null };
    if (!owner) {
      // 引文落在标题/摘要里（或定位不到所选段落）：保留摘要判定，不记正文证据。
      lastNote = { ...trace, outcome: next.quote ? "quote_not_in_body" : "no_change" };
      ledger.items.push(lastNote);
      return { stances: null, note: lastNote };
    }
    const paragraph = {
      index: owner.index,
      url: page.final_url ?? page.url ?? target.url,
      published_at: page.published_at ?? null,
      fetched_at: page.fetched_at ?? t,
      clause: [...owner.text].slice(0, 120).join(""),
    };
    if (!next.quote || next.stance === "irrelevant") {
      // 正文也没给出对应证据：保留摘要判定，只在轮次里留下"已核过正文"。
      lastNote = { ...trace, outcome: "no_change" };
      ledger.items.push(lastNote);
      return { stances: null, note: lastNote };
    }
    const factSource = factSourceFor({ ...target, url: paragraph.url, snippet: target.snippet + " " + paragraph.clause }, claim, sourceCatalog,
      { timeless: isTimelessAcademicClaim(claim, meta?.videoMeta ?? null, t), now: t });
    // 从送判前的来源重建，避免继承摘要的降级码、缺口、范围或推算结果。备用页按自己的 URL 取元数据。
    const original = [...originals, ...alternates].find((source) => source.url === target.url);
    const prior = target.prior_stance ?? null;
    const merged = {
      ...original, ...next, source_id: target.source_id, fact_source: factSource, evidence: "web_body", paragraph,
      ...(prior ? { summary_stance: prior } : {}),
      ...(target.downgraded ? { summary_downgraded: target.downgraded } : {}),
    };
    if (prior && prior !== next.stance) {
      // 摘要与正文说法不一致：显式记录，不据此给整句结论（同源仍只算一票）。
      lastNote = { ...trace, outcome: "evidence_conflict" };
      ledger.items.push(lastNote);
      const conflicted = { ...merged, stance: "irrelevant", downgraded: "evidence_conflict", prior_stance: prior };
      return { stances: list.map((s) => (s.source_id === target.source_id ? conflicted : s)), note: lastNote };
    }
    ledger.changed += 1;
    lastNote = { ...trace, outcome: "stance_" + next.stance };
    ledger.items.push(lastNote);
    return { stances: list.map((s) => (s.source_id === target.source_id ? merged : s)), note: lastNote };
  }

  const memoryRounds = new Map();
  const roundsFor = (id) => store.getDebug?.("verify_round", id) ?? memoryRounds.get(id) ?? [];
  function saveRound(round, runCtx = null) {
    if (runCtx && runCtx.gen !== resetGen) return;
    if (store.putDebug) store.putDebug(round);
    else {
      const rows = memoryRounds.get(round.content_id) ?? [];
      const i = rows.findIndex((r) => r.id === round.id);
      if (i >= 0) rows[i] = { ...round }; else rows.push({ ...round });
      memoryRounds.set(round.content_id, rows);
    }
  }
  // 越过门控、用户标记「判错了」、已被用户静音该类别、以及**规则版本已过期**的结论都不参与自动弹窗（可以查看，不能自己弹）。
  // 索引必须与最终返回的数组一一对应：不能先过滤再取下标（审核 F04）。
  const VERIFY_MUTABLE_KINDS = new Set(["number", "time", "event", "causal", "quote"]);
  const readMutedKinds = () => {
    const raw = store.getConfig?.("verify_muted_kinds");
    if (!raw) return new Set();
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((k) => typeof k === "string" && VERIFY_MUTABLE_KINDS.has(k)));
    } catch {
      return new Set();
    }
  };
  // 运行时故障（检索/判断不可用）是临时的，不能当作“已核验”缓存住，下次点核验要重试
  const TRANSIENT = new Set(["search_unavailable", "judge_unavailable"]);
  const isTransientVerdict = (value) => TRANSIENT.has(value?.assessment_reason ?? value?.reason);
  // 已有非临时故障的旧结论（含旧策略/旧格式）：重核时若本次检索或判断临时失败，保留旧结论不被「待补证」覆盖。
  const hasPreviousNonTransient = (value) => Boolean(value?.claim?.text)
    && (hasAssessment(value) || Boolean(value?.verdict))
    && !isTransientVerdict(value);
  // 已核验完毕的断言冻结：有评估结构且不是临时故障。之后自动轮次与普通「核验新内容」只复用、不覆盖；
  // 只有用户点击「重新核验」（force）才重新检索与判断。
  const settled = (value) => Boolean(value?.claim?.text) && hasAssessment(value)
    && !TRANSIENT.has(value?.assessment_reason ?? value?.reason);
  const isCurrent = (value) => value?.source_policy_version === VERIFY.sourcePolicyVersion && hasAssessment(value);
  const openable = (value, mutedKinds = null) => isCurrent(value)
    && value.gate_override !== true
    && value.user_disputed !== true
    && !(mutedKinds && value?.claim?.kind && mutedKinds.has(value.claim.kind));
  const popupIndexOf = (list, profile = currentProfile()) => {
    const muted = readMutedKinds();
    return pickPopup((Array.isArray(list) ? list : []).map((value) => (openable(value, muted) ? value : null)), profile);
  };

  // 结论身份：规范命题 + 对象/限定 + 语用语义。只按裸 claim.text 认领旧结论，会把同义复述拆成两份，也会把换对象的句子混为一谈。
  function claimIdentity(claim) {
    return createHash("sha1").update(canonicalClaimKey(claim) ?? JSON.stringify([
      claim?.text ?? "",
      claim?.context?.entity ?? null,
      Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : [],
      claim?.semantic?.expression ?? null,
      claim?.semantic?.attitude ?? null,
      claim?.semantic?.object_state ?? null,
    ])).digest("hex");
  }

  // 这条断言的核对对象（硬锚点）：对象 + 年份/型号锚点。立场判断据此校验引文讲的是不是同一个对象。
  function anchorsOf(claim) {
    const out = [];
    const seen = new Set();
    const push = (kind, quote, extra = {}) => {
      const text = typeof quote === "string" ? quote.trim() : "";
      if (!text || seen.has(text)) return;
      seen.add(text);
      out.push({ kind, quote: text, ...extra });
    };
    // 发布/预测方（「联合国发布了…」）不是核对对象：把它当身份锚点会让"它预测的中国数据"
    // 全被记成对象对不上（11/21 复核：图 2）。
    if (claim?.context?.entity && !isPublisherEntity(claim.context.entity, claim.text)) push("entity", claim.context.entity);
    for (const alias of claim?.context?.aliases ?? []) push("entity", alias);
    // legacy 断言的限定（年份/型号/单位/条件）也进比对：只保留硬锚点会让"另一个年份"完全看不见；
    // 对历史缓存里可能混入 qualifiers 的纯统计数值做兜底过滤，避免污染 scope.unknown。
    const statRaws = new Set(claimValues(claim?.text ?? "").map((entry) => entry.raw));
    const resolvedYears = claim?.context?.resolved_years ?? null;
    for (const qualifier of Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : []) {
      const text = typeof qualifier === "string" ? qualifier.trim() : "";
      if (!text) continue;
      const compact = text.replace(/\s+/g, "");
      if (BARE_STAT_VALUE_RE.test(text) || statRaws.has(compact)) continue;
      const resolved = resolvedYears?.[text] ?? null;
      push(/^(?:19|20)\d{2}$/.test(text) || resolved ? "year" : "condition", text, resolved ? { resolved } : {});
    }
    for (const anchor of Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []) {
      if (HARD_ANCHOR_KINDS.includes(anchor?.kind) && anchor.quote) {
        const resolved = anchor.kind === "year" ? (anchor.resolved ?? resolvedYears?.[anchor.quote] ?? null) : null;
        push(anchor.kind, anchor.quote, { from: anchor.from ?? null, t: Number.isFinite(anchor.t) ? anchor.t : null, ...(resolved ? { resolved } : {}) });
      }
    }
    return out;
  }

  // 断言的中文核对对象（用于英文学名跳板与同音兜底的对象限定）。
  function primaryEntityOf(claim) {
    const entity = typeof claim?.context?.entity === "string" ? claim.context.entity.trim() : "";
    if (entity) return entity;
    const anchor = (Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []).find((entry) => entry?.kind === "entity" && typeof entry.quote === "string");
    return anchor?.quote?.trim() ?? "";
  }

  function firstRoundMentionsEntity(found, related, entity) {
    if (!entity) return false;
    const text = [
      ...(found?.results ?? []), ...(found?.alternatives ?? []), ...(related ?? []),
    ].map((source) => `${source?.title ?? ""} ${source?.snippet ?? ""}`).join(" ");
    return text.includes(entity);
  }

  function relatedMentionsEntity(related, entity) {
    if (!entity) return false;
    return (Array.isArray(related) ? related : []).some((source) =>
      `${source?.title ?? ""} ${source?.snippet ?? ""}`.includes(entity));
  }

  function mergeQueryCorrections(base, extra) {
    const out = [];
    const seen = new Set();
    for (const list of [base, extra]) {
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry || typeof entry !== "object") continue;
        const key = [entry.kind ?? "", entry.original ?? "", entry.corrected ?? "", entry.verified === true ? "1" : "0"].join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(entry);
      }
    }
    return out;
  }
  // 候选待办：上一轮"预算没安排"的候选，有界（存储层 20 条）、按 key 去重、7 天后不再追溯。
  const PENDING_TTL_MS = 7 * 86400000;
  // 待办身份 = 断言语义身份（文本 + 对象 + 限定 + 语用），登记与恢复用同一个键（审核 F06：键必须统一）
  const claimKey = claimIdentity;
  // 待办里的候选快照：只留恢复与检索必需的有界字段，不存整段字幕
  const claimSnapshot = (claim) => ({
    text: claim.text,
    kind: claim.kind ?? null,
    query: claim.query ?? null,
    t: Number.isFinite(claim.t) ? claim.t : null,
    source: claim.source ?? null,
    ...(claim.track ? { track: claim.track } : {}),
    ...(claim.proposition ? { proposition: claim.proposition } : {}),
    ...(claim.visual_scene_hint === true ? { visual_scene_hint: true } : {}),
    ...(claim.context ? { context: {
      ...claim.context, lines: (claim.context.lines ?? []).slice(0, 7).map(({ t, text }) => ({ t, text: text.slice(0, 180) })),
    } } : {}),
    ...(claim.semantic ? { semantic: claim.semantic } : {}),
    ...(claim.plan ? { plan: claim.plan } : {}),
  });
  // 历史库以原句为键，保留旧行供复盘。候选、重试和展示使用同一份去重视图。
  function storedFor(contentId) {
    const rows = store.getVerifications?.(contentId) ?? [];
    // 原句不同的复述仍各自留在库里。优先当前策略、最近一次结果，界面保留媒体时间顺序。
    const ranked = [...rows].sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)) ||
      (b.checked_at ?? 0) - (a.checked_at ?? 0));
    const keep = new Set(mergeContinuations(ranked, (v) => v.claim));
    return rows.filter((v) => keep.has(v));
  }

  // 旧记录里的查询校正可能来自更早的宽松规则（例如把功能词「一直」同音改成「抑制」）。
  // 重核时按当前规则清理，避免新结论继续携带已经失效的纠正记录。
  function sanitizeStoredClaim(claim) {
    if (!claim || typeof claim !== "object") return claim;
    let next = claim;
    const filterCorrections = (source) => {
      if (!Array.isArray(source?.query_corrections)) return source;
      const kept = sanitizeQueryCorrections(source.query_corrections);
      if (kept.length === source.query_corrections.length) return source;
      const copy = { ...source };
      if (kept.length) copy.query_corrections = kept;
      else delete copy.query_corrections;
      return copy;
    };
    const context = filterCorrections(claim.context);
    if (context !== claim.context) next = { ...next, context };
    const plan = filterCorrections(claim.plan);
    if (plan !== claim.plan) next = { ...next, plan };
    return next;
  }

  function recover(verdict, contentId = null) {
    if (!verdict?.claim?.text) return null;
    const claim = restoreClaim(verdict.claim, verdict.search_notes?.plan);
    if (!needsReferent(claim.text) || claim.context?.referent) return sanitizeStoredClaim(claim);
    let lines = Array.isArray(claim.context?.lines) ? claim.context.lines : [];
    if (!lines.length && contentId && Number.isFinite(claim.t)) {
      const transcript = mergeTranscriptTracks(store.getSegments?.(contentId) ?? [])
        .filter((l) => Number.isFinite(l.t) && l.text && l.t <= claim.t + 0.05)
        .sort((a, b) => a.t - b.t);
      if (transcript.length) {
        const rows = [...transcript];
        if (Math.round(rows.at(-1).t * 10) / 10 !== claim.t) rows.push({ t: claim.t, text: claim.text });
        lines = nearbyLines(rows, rows.length - 1, true).map(({ t, text }) => ({ t, text: text.slice(0, 180) }));
      }
    }
    const resolved = resolveReference({ entity: claim.context?.entity, anchors: claim.plan?.anchors }, claim.text, lines, claim.t);
    if (!resolved) return null;
    return sanitizeStoredClaim(restoreClaim({ ...claim, context: { ...claim.context, ...resolved, referent: true, ...(lines.length ? { lines: lines.slice(-7) } : {}) } }));
  }

  function pendingFor(contentId) {
    const record = store.getVerifyProgress?.(contentId);
    const list = Array.isArray(record?.pending) ? record.pending : [];
    const cutoff = now() - PENDING_TTL_MS;
    return list.filter((entry) => entry && typeof entry.key === "string"
      && (!entry.policy_version || entry.policy_version === VERIFY.inputPolicyVersion)
      && !(Number.isFinite(entry.at) && entry.at > 0 && entry.at < cutoff))
      .map((entry) => eventIdentity(entry.claim) ? { ...entry, key: claimKey(entry.claim) } : entry);
  }

  // 已确认处理过的输入：以独立进度记录为准（不被调试记录淘汰影响），旧版本确认的一律不继承。
  function processedKeysFor(contentId) {
    const out = new Set();
    const progress = store.getVerifyProgress?.(contentId);
    if (progress && progress.policy_version === VERIFY.inputPolicyVersion) {
      for (const key of Array.isArray(progress.processed_keys) ? progress.processed_keys : []) out.add(key);
    }
    for (const round of roundsFor(contentId)) {
      if (!["done", "no_claims"].includes(round.status)) continue;
      if (round.input_policy_version !== VERIFY.inputPolicyVersion) continue;
      for (const key of Array.isArray(round.processed_input_keys) ? round.processed_input_keys : []) out.add(key);
    }
    return [...out];
  }

  // 这一轮实际送模型的清单：新字幕优先占 3300 字预算，剩余预算补最近的上下文（不是从全文开头截）。
  // 进度只认"真正送出去的新字幕"——没送出去的一律留在待处理里（PLAN-VERIFY-IMPROVEMENTS §5）。
  function inputSnapshot(contentId, retry = false) {
    const all = store.getSegments?.(contentId) ?? [];
    const rounds = roundsFor(contentId);
    const last = rounds.at(-1) ?? null;
    const retryKeys = retry ? (Array.isArray(last?.sent_input_keys) ? last.sent_input_keys : Array.isArray(last?.input_keys) ? last.input_keys : []) : null;
    const win = windowSegments({ segments: all, processedKeys: processedKeysFor(contentId), retryKeys, limits: { maxChars: VERIFY.maxTranscriptChars } });
    const item = store.getItem(contentId);
    return {
      segments: win.segments,
      fresh_segments: win.fresh,
      transcript_chars: win.segments.reduce((n, seg) => n + seg.text.length, 0),
      // 兼容旧字段：input_keys 仍是"本轮的新字幕"（旧读取方只看它）；送模型的整份清单另记 sent_input_keys
      input_keys: win.fresh_keys,
      sent_input_keys: win.sent_keys,
      fresh_input_keys: win.fresh_keys,
      new_chars: win.batch_new_chars,
      pending_total_chars: win.pending_total_chars,
      omitted_context_chars: win.omitted_context_chars,
      truncation_reason: win.truncation_reason,
      retry: win.retry,
      input_version: createHash("sha1").update(JSON.stringify([item?.title, item?.desc, win.segments])).digest("hex"),
    };
  }

  // 核完才释放：本轮真的跑出结论的候选从待办里移除（失败/取消/未生效的继续留着，下一轮还能补）
  function releasePending(contentId, verified, runCtx = null) {
    if (!store.putVerifyProgress || isRunStopped(runCtx)) return;
    const claims = (Array.isArray(verified) ? verified : [])
      // 检索/判断不可用是临时故障，不是"处理完了"：留着待办，下一轮还能补（审核 N04）
      .filter((verdict) => verdict && !TRANSIENT.has(verdict.assessment_reason ?? verdict.reason))
      .map((verdict) => verdict.claim)
      .filter((claim) => claim && typeof claim.text === "string");
    if (!claims.length) return;
    syncPending(contentId, { handled: claims, pending: [] }, runCtx);
  }

  // 待办与本次安排的同步：明确处置的候选从待办里移除，没排上的登记进去（有界、按 key 去重、7 天后不再追溯）。
  function syncPending(contentId, { handled = [], pending = [] } = {}, runCtx = null) {
    if (!store.putVerifyProgress || isRunStopped(runCtx)) return;
    const handledKeys = new Set(handled.map((claim) => claimKey(claim)));
    const stillPending = pendingFor(contentId).filter((entry) => !handledKeys.has(entry.key) &&
      (!entry.claim || mergeContinuations([entry.claim, ...handled]).includes(entry.claim)));
    const fresh = pending.map((claim) => ({ key: claimKey(claim), quote: claim.text, reason: "pending_budget", at: now(), policy_version: VERIFY.inputPolicyVersion, claim: claimSnapshot(claim) }));
    // 没什么可记的、库里也没有这条内容的记录：不写空行（模型失败的一轮不该留下"进度"痕迹）
    if (!stillPending.length && !fresh.length && !store.getVerifyProgress?.(contentId)) return;
    store.putVerifyProgress(contentId, { pending: [...stillPending, ...fresh], pending_replace: true, policy_version: VERIFY.inputPolicyVersion, at: now() });
  }

  // 固定旧句和时间戳，不依赖模型再次从全文中抽到相同跨度。
  async function resolveOldReferences(contentId, old, runCtx, limit) {
    const resolved = new Map();
    if (!runCtx || !ai.resolveClaimReference) return resolved;
    const targets = old.slice(0, limit).filter((v) => !recover(v, contentId));
    if (!targets.length) return resolved;
    const transcript = mergeTranscriptTracks(store.getSegments?.(contentId) ?? []);
    for (const { claim, search_notes } of targets) {
      if (isRunStopped(runCtx) || runCtx.controller.signal.aborted) break;
      if (!Number.isFinite(claim.t)) continue;
      const byTime = new Map([...(claim.context?.lines ?? []), ...transcript]
        .filter((l) => Number.isFinite(l.t) && l.text && l.t <= claim.t + 0.05).map((l) => [l.t, l]));
      const rows = [...byTime.values()].sort((a, b) => a.t - b.t);
      if (Math.round(rows.at(-1)?.t * 10) / 10 !== claim.t) rows.push({ t: claim.t, text: claim.text });
      const lines = nearbyLines(rows, rows.length - 1, true).map(({ t, text }) => ({ t, text: text.slice(0, 180) }));
      if (!budgetCheck(runCtx.budget, { kind: "model", nowMs: now() }).ok) break;
      budgetSpend(runCtx.budget, { kind: "model" });
      const result = await ai.resolveClaimReference({ text: claim.text, lines, signal: runCtx.controller.signal });
      if (result?.degraded) {
        runCtx.round.errors.push("reference_unavailable");
        continue;
      }
      const ref = resolveReference(result ?? {}, claim.text, lines, lines.at(-1).t);
      if (!ref) continue;
      const evidence = lines.filter((line, i) => i >= lines.length - 4 || line.text.includes(ref.entity)).slice(-7);
      const context = { ...claim.context, ...ref, referent: true, entity_source: "local", lines: evidence };
      const recovered = restoreClaim({ ...claim, context }, search_notes?.plan);
      resolved.set(claim.text, { ...recovered, query: recovered.plan?.query || recovered.query });
    }
    return resolved;
  }

  // 抽取 / 规划：legacy 走旧抽取；agent 走"抽断言 + 问题 + 锚点 + 首个查询"的一次调用。
  // 模型不可用一律如实降级，不能伪装成"没有可核验事实"。
  async function extract(contentId, item, segments, options = {}) {
    const profile = options.profile ?? currentProfile();
    const activeStrategy = options.activeStrategy ?? strategyFor(profile);
    const manualLimit = options.runCtx?.manualLimit;
    const limit = manualLimit ?? profile.budget.maxClaims;
    // 已冻结的旧结论也不再自动重建/重核；只有未完成的旧记录（临时故障/旧格式）才进入恢复。
    const old = storedFor(contentId).filter((v) => !isCurrent(v) && !settled(v) && v?.claim?.text);
    const resolved = await resolveOldReferences(contentId, old, options.runCtx, limit);
    const input = {
      title: item.title, desc: item.desc, comments: item.comments, segments,
      videoMeta: { title: item.title ?? "", topics: Array.isArray(item.topics) ? item.topics : [], value_notes: item.value_notes ?? null },
      now: now(),
      ...(manualLimit ? { manualLimit } : {}),
    };
    let out = null;
    const full = !options.unlimitedClaims && old.filter((v) => resolved.has(v.claim.text) || recover(v, contentId)).length >= limit;
    if (full || isRunStopped(options.runCtx)) {
      out = { claims: [], deferred: [], accepted_keys: [] };
    } else if (activeStrategy === "agent") {
      if (typeof ai.planVerification !== "function") return { claims: [], deferred: [], degraded: true };
      const budget = options.runCtx?.budget;
      if (!budgetCheck(budget, { kind: "model", nowMs: now() }).ok) return { claims: [], deferred: [], degraded: true };
      budgetSpend(budget, { kind: "model" });
      // 旧策略已确认过这些字幕，普通增量窗口可能只剩片尾。只补回待消解的原句和已保存的相邻行。
      const unresolved = old.filter((v) => !resolved.has(v.claim.text) &&
        (!recover(v, contentId) || /^(?:19|20)\d{2}年?$/.test(v.claim.context?.entity)));
      if (unresolved.length) {
        const local = unresolved.flatMap((v) => v.claim.context?.lines ?? []).filter((l) => Number.isFinite(l.t) && l.text);
        const byKey = new Map([...local, ...segments].map((l) => [segmentKey(l), l]));
        input.segments = [...byKey.values()].map((l) => unresolved.some((v) =>
          Math.round(l.t * 10) / 10 === v.claim.t) ? { ...l, is_new: true } : l);
      }
      const signal = options.runCtx?.controller?.signal ?? null;
      out = await ai.planVerification(input, { signal });
      out = { ...out, claims: Array.isArray(out.claims) ? out.claims : [], deferred: Array.isArray(out.deferred) ? out.deferred : [] };
      // 长谣言清单容易让首轮输出被 rejected 原话占满；只在 accepted=0 且确属辟谣语境时补抽一次。
      if (!out.degraded && out.claims.length === 0 && hasDebunkContext(item, out)
        && budgetCheck(budget, { kind: "model", nowMs: now() }).ok) {
        const rescue = await ai.planVerification({ ...input, focus: "debunk", segments: debunkFocusSegments(input.segments) }, { signal });
        if (rescue?.cached !== true) budgetSpend(budget, { kind: "model" });
        if (rescue && Array.isArray(rescue.claims) && rescue.claims.length) {
          out = { ...out, claims: rescue.claims, deferred: mergeDeferred(out.deferred ?? [], rescue.deferred ?? []) };
        }
      }
    } else {
      out = await ai.extractClaims(input, { signal: options.runCtx?.controller?.signal ?? null });
    }
    // 新内容规划故障不应拦住能够独立恢复的旧句，未送达的新字幕留给后续轮次。
    if (out.degraded && old.some((v) => resolved.has(v.claim.text) || recover(v, contentId))) {
      options.runCtx?.round.errors.push("extract_unavailable");
      out = { ...out, degraded: false, accepted_keys: [] };
    }
    return await narrowClaim(contentId, item, out, { profile, activeStrategy, resolved, unlimitedClaims: options.unlimitedClaims === true, runCtx: options.runCtx ?? null });
  }

  // 抽出来的是候选，再花一次调用挑值得核的 ≤maxClaims 条。选择失败就保留原候选前 maxClaims 条，
  // 不因为筛选器挂了就少核（VERIFY-SPEC §4）。
  async function narrowClaim(contentId, item, out, options = {}) {
    const profile = options.profile ?? currentProfile();
    const activeStrategy = options.activeStrategy ?? strategyFor(profile);
    const manualLimit = options.runCtx?.manualLimit;
    const maxClaims = manualLimit ?? profile.budget.maxClaims ?? VERIFY.maxClaims;
    // 确定性分轨（设计 §B1）：最终 track 由纯函数按断言 + 视频主题与时间决定，不信模型自报。
    const videoMeta = { title: item?.title ?? "", topics: Array.isArray(item?.topics) ? item.topics : [], value_notes: item?.value_notes ?? null };
    const withTrack = (claim) => (claim && typeof claim.text === "string"
      ? { ...claim, track: classifyVerificationTrack(claim, videoMeta, now()) }
      : claim);
    // 送的是全文，所以每轮都会重新看到已经核过的句子：优先把名额留给**还没核过**的，
    // 否则新字幕永远轮不到（旧句子每轮都被选中、又被复用）。
    // 但如果这一轮根本没有新东西可核，就照旧用旧句子——阶段 1 的展示要靠它们挂上已存结论。
    const all = mergeContinuations((Array.isArray(out?.claims) ? out.claims : []).map((c) => withTrack(normalizeEventClaim(c))));
    // 已存结论里，检索/判断暂时失败的不能算"已核过"，否则这条断言会被永久排除在候选之外（审核 N04）
    const stored = storedFor(contentId);
    const verified = new Set(stored
      .filter((v) => settled(v))
      .map((v) => claimIdentity(v?.claim))
      .filter(Boolean));
    const current = stored.filter((v) => settled(v)).map((v) => v.claim);
    const unverified = all.filter((claim) => !verified.has(claimIdentity(claim)) &&
      mergeContinuations([claim, ...current]).includes(claim));
    // 上一轮"预算没安排"的候选优先重新评估（有界、按 key 去重；过期的不再追溯）
    const pending = pendingFor(contentId);
    const pendingKeys = new Set(pending.map((entry) => entry.key));
    const candidateList = unverified.length ? unverified : all.filter((claim) => mergeContinuations([claim, ...current]).includes(claim));
    // 待办候选先并进候选集（上一轮没排上、或这一轮根本没从旧字幕里再抽到它），再统一按待办优先排序
    const restored = pending.map((entry) => entry.claim && recover(entry, contentId))
      .filter((claim) => claim && typeof claim.text === "string" && !verified.has(claimIdentity(claim))).map(withTrack);
    const merged = [];
    // 规则升级后，旧输入可能已确认而不会再抽出旧句；必须把旧结论自身恢复成重核候选。
    // 下一次获准的轮次重新安排；不靠清缓存或要求用户再次看到相同字幕。
    const staleClaims = [];
    for (const verdict of stored) {
      if (isCurrent(verdict) || settled(verdict) || !verdict?.claim?.text) continue;
      // 新规划可修复旧记录的缺失对象，不能再用空计划覆盖它。
      const claim = options.resolved?.get(verdict.claim.text) ??
        all.find((c) => c.t === verdict.claim.t && c.text === verdict.claim.text && c.plan && !verdict.claim.plan &&
          (!needsReferent(c.text) || c.context?.referent)) ?? recover(verdict, contentId);
      if (!claim) {
        out = { ...out, deferred: mergeDeferred(out.deferred, [{ quote: verdict.claim.text, t: verdict.claim.t, reason: "ambiguous_entity", missing: "需从相邻字幕确认指代" }]) };
        continue;
      }
      staleClaims.push(withTrack(claim));
      if (!merged.some((existing) => claimKey(existing) === claimKey(claim))) merged.push(withTrack(claim));
    }
    for (const claim of [...restored, ...candidateList]) {
      if (staleClaims.some((old) => old.text === claim.text)) continue;
      const tracked = withTrack(claim);
      if (!merged.some((existing) => claimKey(existing) === claimKey(tracked))) merged.push(tracked);
    }
    const staleKeys = new Set(staleClaims.map(claimKey));
    const priority = (claim) => staleKeys.has(claimKey(claim)) ? 0 : pendingKeys.has(claimKey(claim)) ? 1 : 2;
    if (options.unlimitedClaims === true) {
      const retryMerged = [];
      const seenKeys = new Set();
      const pushClaim = (claim) => {
        if (!claim?.text) return;
        const tracked = withTrack(claim);
        const k = claimKey(tracked);
        if (seenKeys.has(k) || verified.has(claimIdentity(claim))) return;
        seenKeys.add(k);
        retryMerged.push(tracked);
      };
      for (const claim of staleClaims) pushClaim(claim);
      for (const verdict of stored) {
        if (isCurrent(verdict) && !fresh(verdict, activeStrategy) && !settled(verdict) && verdict?.claim?.text) pushClaim(recover(verdict, contentId));
      }
      for (const claim of restored) pushClaim(claim);
      for (const claim of unverified) pushClaim(claim);
      const sortedRetry = mergeContinuations(retryMerged).sort((a, b) => priority(a) - priority(b));
      return {
        ...out,
        claims: sortedRetry,
        deferred: Array.isArray(out?.deferred) ? out.deferred : [],
        selection: {
          degraded: false,
          unlimited: true,
          candidate_count: sortedRetry.length,
          extracted: all.length,
          restored: restored.length,
          revalidation: staleClaims.length,
          sent_to_selector: 0,
          overflow: 0,
          skipped_verified: all.length - unverified.length,
          picked: sortedRetry.map((_, index) => index),
          pending_budget: [],
        },
      };
    }
    const ordered = mergeContinuations(merged).sort((a, b) => priority(a) - priority(b));
    // 选择器一轮只看得到 candidateClaims 条：合并（尤其是待办恢复）后的尾部必须有去向，不能静默消失（审核 N05）
    const candidateLimit = Math.max(maxClaims, VERIFY.candidateClaims);
    const candidates = ordered.slice(0, candidateLimit);
    const overflow = ordered.slice(candidateLimit);
    const counts = { extracted: all.length, restored: restored.length, revalidation: staleClaims.length, sent_to_selector: candidates.length, overflow: overflow.length, skipped_verified: all.length - unverified.length };
    // 没有选择器或选择失败时仍核前 maxClaims 条，但其余候选都必须进入待办；
    // 新字幕可在本轮被确认，不能依赖下轮再次抽到这些句子（审核 C03）。
    const fallbackSelection = (degraded) => {
      const picked = candidates.slice(0, maxClaims);
      const pendingList = [...candidates.slice(maxClaims), ...overflow];
      syncPending(contentId, { handled: [], pending: pendingList }, options.runCtx ?? null);
      const deferred = pendingList.map((claim) => ({ quote: claim.text, reason: "pending_budget", missing: "按候选顺序回退，本轮上限已满，未安排检索", from: "claim", i: null, t: claim.t ?? null }));
      return {
        ...out, claims: picked,
        deferred: [...(Array.isArray(out?.deferred) ? out.deferred : []), ...deferred],
        selection: { degraded, candidate_count: candidates.length, ...counts, picked: picked.map((_, index) => index), pending_budget: candidates.slice(maxClaims).map((_, index) => index + maxClaims) },
      };
    };
    // 已有结论的规则升级重核优先占本轮名额，不能再被选择器落选；其余候选完整进入待办。
    if (staleClaims.length || candidates.length === 0 || typeof ai.selectClaims !== "function") return fallbackSelection(false);
    if (candidates.length === 1) {
      // 单候选不再一律跳过质检（设计 §A3）：knowledge / 视觉线索 / background / 无具体主体的单候选
      // 仍强制进入 selectClaims（允许返回 picked: []）；明确 slot 且有具体主体的单条资讯才走快速通道。
      const only = candidates[0];
      const requiresReview = only.track === "knowledge" || only.visual_scene_hint === true
        || only.semantic?.role === "background" || !only.context?.entity;
      if (!requiresReview) return fallbackSelection(false);
    }
    const budget = options.runCtx?.budget;
    if (!budgetCheck(budget, { kind: "model", nowMs: now() }).ok) return fallbackSelection(true);
    budgetSpend(budget, { kind: "model" });
    let selection = null;
    try {
      selection = await ai.selectClaims({ title: item.title, claims: candidates, skip: [...verified], maxClaims, ...(manualLimit ? { manualLimit } : {}) }, { signal: options.runCtx?.controller?.signal ?? null });
    } catch {
      selection = null;
    }
    if (!selection || selection.degraded === true || !Array.isArray(selection.picked)) {
      return fallbackSelection(true);
    }
    const rawPicked = selection.picked.filter((index) => Number.isInteger(index) && index >= 0 && index < candidates.length);
    const pickedIndices = rawPicked.slice(0, maxClaims);
    const overflowPicked = rawPicked.slice(maxClaims);
    const pendingIndices = new Set([
      ...(selection.pending_budget ?? []).map((entry) => entry.i),
      ...overflowPicked,
    ]);
    if (pickedIndices.length < maxClaims && pendingIndices.size > 0) {
      const pickedSet = new Set(pickedIndices);
      const refill = [...pendingIndices]
        .filter((index) => Number.isInteger(index) && index >= 0 && index < candidates.length && !pickedSet.has(index))
        .sort((a, b) => a - b)
        .slice(0, maxClaims - pickedIndices.length);
      for (const index of refill) {
        pickedIndices.push(index);
        pendingIndices.delete(index);
      }
    }
    const picked = new Set(pickedIndices);
    const claims = candidates.filter((_, index) => picked.has(index)).slice(0, maxClaims);
    // 每条合法候选都要能说明去向：按常识不检索（common_knowledge）、本轮上限没排上（pending_budget）、
    // 选择器没选（unselected，只在诊断里计数）。只有前两种进 deferred 留痕。
    const knownIndices = new Set((selection.skipped_known ?? []).map((entry) => entry.i));
    // 保留原始 claim 对象给 syncPending 按 claimKey 移除待办；展示用的 deferred 形状单独生成。
    const known = candidates
      .map((claim, index) => ({ claim, index, why: (selection.skipped_known ?? []).find((e) => e.i === index)?.why ?? null }))
      .filter((entry) => knownIndices.has(entry.index));
    const knownDeferred = known.map((entry) => ({ quote: entry.claim.text, reason: "common_knowledge", missing: entry.why ?? "模型判断为公认常识", from: "claim", i: null, t: entry.claim.t ?? null }));
    const pendingBudget = candidates
      .map((claim, index) => ({ claim, index }))
      .filter((entry) => pendingIndices.has(entry.index))
      .map((entry) => ({ quote: entry.claim.text, reason: "pending_budget", missing: "本轮核验上限已满，未安排检索", from: "claim", i: null, t: entry.claim.t ?? null }));
    // 待办落库：本轮没排上的登记进去（同 key 覆盖），本轮已排上的从待办里移除；容量与淘汰由存储层执行。
    const overflowDeferred = overflow.map((claim) => ({ quote: claim.text, reason: "pending_budget", missing: "本轮候选上限已满，未送选择器", from: "claim", i: null, t: claim.t ?? null }));
    // 进入选择结果不算完成：只有按常识明确处置的（known）此刻移除，被选中的等真的核出结论后再释放
    syncPending(contentId, { handled: known.map((entry) => entry.claim), pending: [...candidates.filter((_, index) => pendingIndices.has(index)), ...overflow] }, options.runCtx ?? null);
    return {
      ...out,
      claims,
      deferred: [...(Array.isArray(out?.deferred) ? out.deferred : []), ...knownDeferred, ...pendingBudget, ...overflowDeferred],
      selection: {
        degraded: false,
        candidate_count: candidates.length,
        ...counts,
        picked: [...picked].sort((a, b) => a - b),
        reasons: claims.map((claim) => selection.reasons?.[candidates.indexOf(claim)] ?? null),
        known_skipped: [...knownIndices],
        pending_budget: [...pendingIndices],
        unselected: Array.isArray(selection.unselected) ? selection.unselected : [],
        cached: selection.cached === true,
      },
    };
  }

  // 阶段 1 + 已存的核验结论：GET 用，不触发检索。
  // options.overrideGate：用户手动越过门控（docs/VERIFY-SPEC.md）。只由手动点击触发，
  // 结论打 gate_override，永不进入自动弹窗。
  async function verify(contentId, snapshot = null, options = {}) {
    const item = resolveItem(contentId);
    if (!item) return { gate: { status: "not_found", reason: "没有这条内容" }, claims: [] };

    const profile = options.profile ?? currentProfile();
    const activeStrategy = options.activeStrategy ?? strategyFor(profile);
    const sched = scheduleFor(profile);
    const gate = gateVerification(item, profile);
    const segments = mergeTranscriptTracks(snapshot?.segments ?? (typeof store.getSegments === "function" ? store.getSegments(contentId) : []));
    const cov = typeof store.getCoverage === "function" ? store.getCoverage(contentId) : null;
    const duration = cov?.duration_s ?? item.duration_s ?? null;
    const intervals = cov?.intervals ?? [];
    const skipped = gaps(intervals, duration);
    const coverage = {
      ratio: coverageRatio(intervals, duration),
      watched_s: watchedSeconds(intervals),
      duration_s: duration,
      gaps: skipped, // null = 时长未知，无法判断跳过了哪里
    };
    const asrCount = segments.filter((s) => s?.source === "asr").length;
    const transcript = {
      ...transcriptSummary(segments),
      subtitle_seen: cov?.subtitle_seen === true,
      has_asr: asrCount > 0,
      asr_segments: asrCount,
      cc_segments: segments.length - asrCount,
    };
    const status = running.has(contentId) ? "running" : "idle";
    const override = options.overrideGate === true && gate.status !== "eligible";
    const base = { strategy: activeStrategy, policy: policySnapshot(profile), schedule: sched, gate, gate_override: override, coverage, transcript, claims: [], basis: "metadata_only", degraded: false, search: searchStatus(search), status, verifications: [], popup: null };
    if (gate.status !== "eligible" && !override) return base;

    const extracted = await extract(contentId, item, segments, { profile, activeStrategy, unlimitedClaims: options.unlimitedClaims === true, runCtx: options.runCtx ?? null });
    const basis = segments.length === 0 ? "metadata_only" : coverage.ratio != null && coverage.ratio < 0.9 ? "partial_transcript" : "transcript";
    const stored = storedFor(contentId);
    const decorate = (value) => {
      const highlight = value?.highlight ?? buildVerificationHighlight(value);
      return { ...value, needs_reverification: !isCurrent(value), guardian_summary: renderGuardianSummary(value), ...(highlight ? { highlight } : {}) };
    };
    const claims = extracted.claims.map((claim) => {
      // 认领已存结论按语义等价身份（规范命题 + 对象/限定 + 语用语义），不按裸文本
      const identity = claimIdentity(claim);
      const match = stored.find((v) => claimIdentity(v?.claim) === identity || claimsSemanticallyEquivalent(v?.claim, claim));
      const verification = match ? decorate(match) : null;
      return {
        ...claim,
        // 断言出现在用户没看的区间里：字幕只来自屏幕上显示过的部分，所以实践中几乎恒为 false（见 VERIFY-SPEC §4）
        in_skipped_part: claim.t != null && Array.isArray(skipped) ? skipped.some(([a, b]) => claim.t >= a && claim.t < b) : null,
        verification,
      };
    });
    const verifications = claims.map((c) => c.verification).filter(Boolean);
    const final = {
      ...base, claims, selection: extracted.selection ?? null, basis,
      degraded: extracted.degraded === true, truncated: extracted.truncated === true,
      model: extracted.model, cached: extracted.cached === true, plan_version: extracted.plan_version ?? null,
      deferred: extracted.deferred ?? [], verifications,
      // 抽取层的丢弃原因与实际被接受的输入，要能传回编排层（轮次诊断与进度确认都靠它）
      dropped: extracted.dropped ?? null,
      raw_count: Number.isFinite(extracted.raw_count) ? extracted.raw_count : null,
      accepted_keys: Array.isArray(extracted.accepted_keys) ? extracted.accepted_keys : null,
    };
    // 越过门控得到的结论只给用户看，永不主动弹（取向：默认安静、假阳性最不可接受）
    final.popup = popupIndexOf(claims.map((c) => c.verification), profile);
    if (verifications.length && status === "idle") final.status = "done";
    return final;
  }

  // 只读已存结论：浮层轮询用。不调模型、不检索（GET 默认路径会按当前字幕重新抽断言，字幕在增长时每次都是新请求）。
  function peek(contentId) {
    const profile = currentProfile();
    const activeStrategy = strategyFor(profile);
    const sched = scheduleFor(profile);
    const item = resolveItem(contentId);
    if (!item) return { gate: { status: "not_found", reason: "没有这条内容" }, verifications: [], popup: null, status: "idle", strategy: activeStrategy, policy: policySnapshot(profile), schedule: sched };
    const gate = gateVerification(item, profile);
    const cov = typeof store.getCoverage === "function" ? store.getCoverage(contentId) : null;
    const duration = cov?.duration_s ?? item.duration_s ?? null;
    const intervals = cov?.intervals ?? [];
    const segments = mergeTranscriptTracks(typeof store.getSegments === "function" ? store.getSegments(contentId) : []);
    const stored = storedFor(contentId);
    const verifications = stored.filter((value) => gate.status === "eligible" || (gate.status === "not_applicable" && value.gate_override === true))
      .map((value) => {
        const highlight = value?.highlight ?? buildVerificationHighlight(value);
        return { ...value, needs_reverification: !isCurrent(value), guardian_summary: renderGuardianSummary(value), ...(highlight ? { highlight } : {}) };
      });
    const rounds = roundsFor(contentId);
    const last = rounds.at(-1) ?? null;
    let status = running.has(contentId) ? "running" : last?.status === "running" ? "interrupted" : last?.status ?? (verifications.length ? "done" : "idle");
    // 后续轮次只处理新字幕，可能刚好没抽到新断言（no_claims）；但已有结论还在，
    // 界面不能因此退回"没有可核验的说法"——那是最后一轮的结论，不是这条内容的结论。
    if (status === "no_claims" && verifications.length) status = "done";
    const snapshot = inputSnapshot(contentId);
    const asrCount = segments.filter((s) => s?.source === "asr").length;
    return {
      strategy: activeStrategy,
      policy: policySnapshot(profile),
      gate,
      coverage: { ratio: coverageRatio(intervals, duration), watched_s: watchedSeconds(intervals), duration_s: duration },
      transcript: {
        ...transcriptSummary(segments),
        subtitle_seen: cov?.subtitle_seen === true,
        has_asr: asrCount > 0,
        asr_segments: asrCount,
        cc_segments: segments.length - asrCount,
      },
      status,
      verifications,
      popup: popupIndexOf(verifications, profile),
      peek: true,
      last_round: last,
      // 待解析记录（指代/缺条件）：只展示，不猜测；有界保存，新依据来了按轮次重新考虑
      deferred: Array.isArray(last?.deferred) ? last.deferred : [],
      rounds: rounds.length,
      // pending_chars 兼容旧浮层：表示"下一批多大"；pending_total_chars 才是"还剩多少没处理"
      pending_chars: snapshot.new_chars,
      pending_total_chars: snapshot.pending_total_chars,
      // 待办候选数（上一轮未排上/未核完）：收尾调度不能只看下一批字幕字数。
      pending_count: pendingFor(contentId).length,
      input_truncated: snapshot.truncation_reason,
      input_policy_version: VERIFY.inputPolicyVersion,
      search: searchStatus(search),
      schedule: sched,
      // 近 24h 真实自动轮次数（设计 §E1）：排除未实际执行的轮次，避免离线/取消误占自动配额。
      auto_runs_24h: rounds.filter((round) => round && round.trigger === "auto"
        && !["search_unavailable", "pending", "not_applicable", "cancelled"].includes(round.status)
        && Number.isFinite(round.at) && now() - round.at < 86400000).length,
    };
  }

  // ---- Jev 语义兜底（两个精准兜底点，只处理 Tier 1/2 来源；硬冲突一律不进入）----
  function jevUsable() {
    return Boolean(jev
      && jev.enabled !== false
      && (typeof jev.checkSameSubject === "function" || typeof jev.checkSemanticMatch === "function"));
  }
  function jevCallsLeft(claim) {
    if (!claim || typeof claim !== "object") return 0;
    return Math.max(0, jevMaxCallsPerClaim - (jevCallsByClaim.get(claim) ?? 0));
  }
  function spendJevCall(claim) {
    if (!claim || typeof claim !== "object") return;
    jevCallsByClaim.set(claim, (jevCallsByClaim.get(claim) ?? 0) + 1);
  }
  function jevScore(noul) {
    const num = Number(noul);
    return Number.isFinite(num) ? Math.round(Math.max(0, Math.min(1, num)) * 1000) / 1000 : 0;
  }
  function jevTierOf(source) {
    const tier = Number(source?.fact_source?.tier ?? source?.tier);
    return Number.isFinite(tier) ? tier : 3;
  }
  function jevPassed(verdict) {
    return verdict?.ok === true && Number.isFinite(Number(verdict.noul)) && Number(verdict.noul) >= jevThreshold;
  }
  // 只覆盖 validateStances 产出的判定字段，保留来源本身的元信息；清掉降级痕迹。
  function rescueCleanSource(original, clean, kind, score) {
    const {
      downgraded, prior_stance, rejected_quote, raw_subject, relevant, uncovered, gap, summary_downgraded, missing, scope, ...rest
    } = original;
    return { ...rest, ...clean, jev_rescue: { kind, score } };
  }
  function jevClaimEntity(claim, anchors) {
    const entity = typeof claim?.context?.entity === "string" ? claim.context.entity.trim() : "";
    if (entity) return entity;
    const anchor = (Array.isArray(anchors) ? anchors : []).find((a) => a?.kind === "entity" && typeof a.quote === "string");
    return anchor?.quote?.trim() ?? "";
  }
  async function applyJevRescue(claim, stances, anchors, signal) {
    if (!Array.isArray(stances) || !stances.length || !jevUsable()) return stances;
    const claimEntity = jevClaimEntity(claim, anchors);
    const proposition = (typeof claim?.proposition === "string" && claim.proposition)
      || (typeof claim?.comparisonText === "string" && claim.comparisonText)
      || (typeof claim?.text === "string" ? claim.text : "");
    const claimText = typeof claim?.text === "string" ? claim.text : proposition;
    let changed = false;
    const out = [];
    for (const original of stances) {
      if (!original || jevTierOf(original) > 2) { out.push(original); continue; }
      let clean = null;
      let rescuedKind = null;
      let score = 0;
      let candidate = original;
      let subjectApproved = false;
      // 兜底点 A：主体对齐（同音错别字 / 简称 / 代词指代等 subject_mismatch）
      if (candidate.downgraded === "subject_mismatch"
        && (candidate.prior_stance === "support" || candidate.prior_stance === "contradict")
        && typeof candidate.rejected_quote === "string" && candidate.rejected_quote) {
        if (jevCallsLeft(claim) <= 0 || typeof jev.checkSameSubject !== "function") { out.push(original); continue; }
        let verdict = null;
        try {
          verdict = await jev.checkSameSubject({
            claimEntity,
            proposition,
            sourceSubject: candidate.raw_subject ?? "",
            sourceTitle: candidate.title ?? "",
            quote: candidate.rejected_quote,
            signal,
          });
        } catch {
          verdict = null;
        }
        spendJevCall(claim);
        if (!jevPassed(verdict)) { out.push(original); continue; }
        const retried = revalidateStanceWithJevRescue({ claim, source: candidate, anchors, candidate, kind: "subject" });
        if (retried && (retried.stance === "support" || retried.stance === "contradict") && !retried.downgraded && retried.quote) {
          clean = retried;
          rescuedKind = "subject";
          score = jevScore(verdict.noul);
        } else if (retried && retried.downgraded === "partial_coverage" && retried.prior_stance === "support" && retried.rejected_quote) {
          // 主体对齐后只剩词面覆盖缺口：同一来源继续尝试兜底点 B，并带上已确认的主体放行上下文。
          candidate = { ...candidate, ...retried };
          subjectApproved = true;
        } else {
          out.push(original);
          continue;
        }
      }
      if (!clean) {
        // 兜底点 B：非数值语义等价 / 谓词改写（仅 partial_coverage，且本地硬冲突检查先拦截）。
        if (candidate.downgraded === "partial_coverage"
          && candidate.prior_stance === "support"
          && typeof candidate.rejected_quote === "string" && candidate.rejected_quote
          && candidate.gap !== "base_period") {
          if (jevCallsLeft(claim) <= 0 || typeof jev.checkSemanticMatch !== "function") { out.push(original); continue; }
          const subject = candidate.subject ?? candidate.raw_subject ?? "";
          const conflict = semanticRescueConflict({
            claim,
            source: candidate,
            anchors,
            quote: candidate.rejected_quote,
            subject,
          });
          if (conflict) { out.push(original); continue; }
          let verdict = null;
          try {
            verdict = await jev.checkSemanticMatch({
              claimText,
              proposition,
              sourceTitle: candidate.title ?? "",
              quote: candidate.rejected_quote,
              signal,
            });
          } catch {
            verdict = null;
          }
          spendJevCall(claim);
          if (!jevPassed(verdict)) { out.push(original); continue; }
          const retried = revalidateStanceWithJevRescue({ claim, source: candidate, anchors, candidate, kind: "semantic", subjectTrusted: subjectApproved });
          if (retried && retried.stance === "support" && !retried.downgraded && retried.quote) {
            clean = retried;
            rescuedKind = "semantic";
            score = jevScore(verdict.noul);
          }
        }
      }
      if (clean && rescuedKind) {
        out.push(rescueCleanSource(original, clean, rescuedKind, score));
        changed = true;
      } else {
        out.push(original);
      }
    }
    return changed ? out : stances;
  }

  // 一轮评估：一批检索结果 → 选来源 → 判断立场 → 聚合。返回 { verdict, model, notes }。
  async function evaluate(claim, found, t, ledger = null, budget = null, previous = [], signal = null, meta = null) {
    // 原始结果为 0 条（没有被过滤丢弃）且有引擎无响应 → 不是"没搜到"，而是"没搜成"：不能说"没有检索到相关来源"
    const droppedTotal = Object.values(found.notes?.dropped ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const enginesDown = found.ok && (found.results?.length ?? 0) === 0 && droppedTotal === 0 && (found.notes?.unresponsive_engines?.length ?? 0) > 0;
    if (!found.ok || enginesDown) {
      const reason = enginesDown ? "engines_unresponsive" : found.notes?.reason ?? "unreachable";
      return { verdict: aggregateFactVerification({ claim, search: { ok: false, reason: DISABLED_REASONS.has(reason) ? "disabled" : reason }, now: t, checkedAt: t, videoMeta: meta?.videoMeta ?? null, mode: meta?.mode ?? currentProfile().mode }), model: null, notes: { reason, from_cache: found.notes?.from_cache === true, attempts: found.notes?.attempts ?? null, dropped: found.notes?.dropped ?? {} } };
    }
    const videoMeta = meta?.videoMeta ?? null;
    const mode = meta?.mode ?? currentProfile().mode;
    const timeless = isTimelessAcademicClaim(claim, videoMeta, t);
    const { judged, related, dropped, omitted, alternates, leads, leadSources, extra } =
      selectVerificationCandidates(found.results, found.alternatives, claim, sourceCatalog, { timeless, now: t });
    let model = null;
    let judgeOk = !judged.length || budgetCheck(budget, { kind: "model", nowMs: now() }).ok;
    let withStance = judged.map((s) => ({ ...s, stance: "irrelevant", quote: null, diff: null }));
    if (judged.length && judgeOk) {
      budgetSpend(budget, { kind: "model" });
      const out = await judgeClaimSources(claim, judged, anchorsOf(claim), signal);
      model = out.model ?? null;
      if (out.degraded) judgeOk = false;
      else {
        const byId = new Map(out.stances.map((s) => [s.source_id, s]));
        withStance = judged.map((s) => ({ ...s, ...(byId.get(s.source_id) ?? { stance: "irrelevant", quote: null, diff: null }) }));
        withStance = await applyJevRescue(claim, withStance, anchorsOf(claim), signal);
        withStance = await confirmKnowledgeContradictions(claim, withStance, budget, signal);
      }
    }
    // 重新选源可能改变编号，不能让同一原件的摘要覆盖已经核出的正文冲突。
    for (const old of previous) {
      if (old.downgraded !== "evidence_conflict") continue;
      withStance = withStance.map((s) => s.url === old.url || (old.fact_source?.group && s.fact_source?.group === old.fact_source.group)
        ? { ...old, source_id: s.source_id } : s);
    }
    // 正文补查：换了更具体的证据再判一次；同源一票（替换摘要判定，不新增来源）。
    let body = null;
    const aggregate = () => aggregateFactVerification({
      claim: claim.comparisonText ? { ...claim, text: claim.comparisonText } : claim,
      judged: claim.context?.focus_year ? withStance.map((s) => s.quote && !matchesFocusYear(claim.context.focus_year, s.quote)
        ? { ...s, stance: "irrelevant", downgraded: "condition_mismatch" } : s) : withStance, related, search: { ok: true }, judgeOk, now: t, checkedAt: found.notes?.fetched_at ?? t, videoMeta, mode, timeless });
    let verdict = aggregate();
    // 单源反驳（single_contradict）二轮新来源同样需要正文补查：摘要可能只截到「网传…」，
    // 真正的反驳结论在正文里；pickBodyTargets 只选尚未计票的 relevant 摘要候选。
    if (ledger && judged.length && judgeOk && (verdict.assessment_reason === "no_relevant" ||
        gapOf(verdict, gapOptionsForRun()) === "single_contradict")) {
      body = await fetchBodyForClaim(claim, withStance, ledger, t, budget, judged, alternates, signal, { videoMeta });
      if (body?.stances) {
        const rescuedBody = await applyJevRescue(claim, body.stances, anchorsOf(claim), signal);
        withStance = await confirmKnowledgeContradictions(claim, rescuedBody, budget, signal);
        verdict = aggregate();
      }
    }
    const notes = { from_cache: found.notes?.from_cache === true, unresponsive_engines: found.notes?.unresponsive_engines ?? [], dropped: { ...found.notes?.dropped, ...dropped }, source_selection: omitted, attempts: found.notes?.attempts ?? null, ...(body?.note ? { body: body.note } : {}) };
    // judged 带 snippet 与 stance：补查规划要看"摘要到底缺什么"，不能只看结论
    if (found.alternatives) notes.additional_sources = extra;
    return { verdict, model, notes, judged: withStance, leads, related, leadSources };
  }

  // 单条断言走哪条链路由策略决定；两者都落同一张结论表，但复用身份带 strategy，互不冒充。
  async function verifyClaim(contentId, claim, ctx, budget = null, claimIndex = 0, signal = null, onStep = null) {
    const activeStrategy = ctx?.activeStrategy ?? strategyFor(currentProfile());
    if (activeStrategy === "agent") return verifyClaimAgent(contentId, claim, ctx, budget, claimIndex, signal, onStep);
    return verifyClaimLegacy(contentId, claim, ctx, signal);
  }

  // 快照只保留当轮判定依据，不能递归嵌套历史或携带整段字幕、正文。
  function evidenceSnapshot(value) {
    const claim = value.claim;
    return {
      checked_at: value.checked_at, source_policy_version: value.source_policy_version,
      assessment: value.assessment, assessment_reason: value.assessment_reason, search_provider: value.search_provider,
      text: claim.text, entity: claim.context?.entity ?? null, event: claim.context?.event ?? null,
      ...(value.homophone_correction ? { homophone_correction: value.homophone_correction } : {}),
      ...(value.query_corrections?.length ? { query_corrections: value.query_corrections } : {}),
      anchors: (claim.plan?.anchors ?? value.search_notes?.plan?.anchors ?? []).slice(0, 6),
      sources: (value.assessment_sources ?? value.sources ?? []).slice(0, 6).map((s) => ({
        url: s.url, title: s.title, subject: s.subject, stance: s.stance, prior_stance: s.prior_stance,
        quote: s.quote, rejected_quote: s.rejected_quote, snippet: s.snippet?.slice(0, 200),
        fact_vote: s.fact_vote, fact_exclusion: s.fact_exclusion, downgraded: s.downgraded, scope: s.scope,
      })),
    };
  }

  function rateLimitWaitMs(engine, found = null) {
    if (Number.isFinite(found?.notes?.retry_after_ms) && found.notes.retry_after_ms > 0) {
      return found.notes.retry_after_ms;
    }
    const st = typeof engine?.status === "function" ? engine.status() : null;
    const candidates = [];
    if (st?.blocked?.reason === "rate_limited" && Number.isFinite(st.blocked.until)) {
      candidates.push(st.blocked.until - now());
    }
    if (Array.isArray(st?.providers)) {
      for (const provider of st.providers) {
        if (provider?.blocked?.reason === "rate_limited" && Number.isFinite(provider.blocked.until)) {
          candidates.push(provider.blocked.until - now());
        }
      }
    }
    const positive = candidates.filter((ms) => ms > 0);
    return positive.length ? Math.min(...positive) : 0;
  }

  // 批量重核（force）与失败重试（retryFailed）在触发上游限流（rate_limited）时，
  // 若冷却窗口在剩余轮次期限内（且 ≤65s），按取消信号可中断地等待窗口释放后再试一次，避免整批瞬间连环失败。
  async function runSearchWithWait(engine, query, searchOpts, ctx) {
    if (!engine) return { ok: false, notes: { reason: "disabled", requests: 0 } };
    let found = await engine.search(query, searchOpts);
    if (!ctx?.allowRateLimitWait || found.ok || found.notes?.reason !== "rate_limited") return found;
    const signal = searchOpts?.signal ?? null;
    const deadlineAt = Number.isFinite(ctx?.deadlineAt) ? ctx.deadlineAt : null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted || isRunStopped(ctx?.runCtx)) break;
      const waitMs = rateLimitWaitMs(engine, found);
      if (waitMs <= 0) break;
      const padded = waitMs + 250;
      if (padded > 65000) break;
      if (deadlineAt !== null && now() + padded + 5000 >= deadlineAt) break;
      await sleep(padded, signal);
      if (signal?.aborted || isRunStopped(ctx?.runCtx)) break;
      found = await engine.search(query, searchOpts);
      if (found.ok || found.notes?.reason !== "rate_limited") break;
    }
    return found;
  }

  function persistVerdict(contentId, claim, verdict, runCtx = null) {
    if (isRunStopped(runCtx)) return verdict;
    const previous = claim.verification
      ?? (store.getVerifications?.(contentId) ?? []).find((v) => v.claim?.text === claim.text)
      ?? storedFor(contentId).find((v) => claimIdentity(v.claim) === claimIdentity(claim));
    // 已有已结算旧结论时，本轮若因检索/判断暂时失败（search_unavailable / judge_unavailable），
    // 不得用「待补证」覆盖库中旧结论；返回失败 verdict 供轮次记错并纳入重试清单。
    if (isTransientVerdict(verdict) && hasPreviousNonTransient(previous)) {
      return { ...verdict, preserved_previous: true };
    }
    if (previous?.user_disputed) {
      verdict.user_disputed = true;
      verdict.user_disputed_at = previous.user_disputed_at;
    }
    if (previous?.last_downgrade) verdict.last_downgrade = previous.last_downgrade;
    const before = previous?.assessment;
    if (before && before !== "undetermined" && (verdict.assessment === "undetermined" ||
        (before.startsWith("strong_") && verdict.assessment === before.replace("strong_", "weak_")))) {
      verdict.last_downgrade = { before: evidenceSnapshot(previous), after: evidenceSnapshot(verdict) };
    }
    store.upsertVerification({
      content_id: contentId,
      claim_text: claim.text,
      claim_kind: claim.kind,
      claim_t: claim.t,
      verdict: verdict.verdict,
      reason: verdict.reason,
      result: verdict,
      thresholds_used: verdict.thresholds_used,
      checked_at: verdict.checked_at,
      model: verdict.model ?? null,
      search_provider: verdict.search_provider ?? null,
    });
    return verdict;
  }

  // 保留每次实际返回的查询、服务商与缓存时间，离线回放按该次结果对齐。
  function searchRun(step, query, found) {
    return {
      step, query: found.query ?? query, provider: found.provider ?? null, ok: found.ok === true,
      results: found.ok === true ? found.results?.length ?? 0 : 0,
      alternatives: found.alternatives?.length ?? 0,
      recovered: found.notes?.recovered ?? 0, dropped: found.notes?.dropped ?? {},
      reason: found.ok ? null : found.notes?.reason ?? "unreachable", fetched_at: found.notes?.fetched_at ?? null,
    };
  }

  function registerShared(ctx, claim, verdict) {
    if (!Array.isArray(ctx?.sharedPool) || !claim?.text || !verdict) return;
    if (TRANSIENT.has(verdict.assessment_reason ?? verdict.reason)) return;
    ctx.sharedPool.push({ claim, verdict });
  }

  function findSharedVerdict(contentId, claim, activeStrategy, ctx) {
    if (!claim?.text) return null;
    if (Array.isArray(ctx?.sharedPool)) {
      const hit = ctx.sharedPool.find((entry) => entry?.verdict
        && !TRANSIENT.has(entry.verdict.assessment_reason ?? entry.verdict.reason)
        && claimsSemanticallyEquivalent(entry.claim, claim));
      if (hit) return hit.verdict;
    }
    if (ctx?.force === true) return null;
    const stored = storedFor(contentId);
    for (const v of stored) {
      // 已经核验完毕的结论冻结复用（不受有效期/策略版本/策略档位影响），只有 force 重核才绕过。
      if (!settled(v)) continue;
      if (claimsSemanticallyEquivalent(v.claim, claim)) return v;
      if (Array.isArray(v.parts)) {
        for (const part of v.parts) {
          if (!part?.text || TRANSIENT.has(part.assessment_reason)) continue;
          const partClaim = part.claim ?? {
            text: part.text,
            kind: claim.kind,
            t: v.claim?.t ?? claim.t,
            context: v.claim?.context ?? null,
            semantic: v.claim?.semantic ?? null,
          };
          if (!claimsSemanticallyEquivalent(partClaim, claim)) continue;
          const supportSources = (part.sources ?? []).filter((s) => s.stance === "support" && s.fact_vote);
          const contradictSources = (part.sources ?? []).filter((s) => s.stance === "contradict" && s.fact_vote);
          const countTiers = (list) => ({
            tier1: list.filter((s) => s.fact_source?.tier === 1).length,
            tier2: list.filter((s) => s.fact_source?.tier === 2).length,
          });
          return {
            ...v,
            claim: partClaim,
            parts: undefined,
            assessment: part.assessment,
            assessment_label: part.assessment_label ?? ASSESSMENT_LABELS[part.assessment] ?? "待补证",
            assessment_reason: part.assessment_reason ?? null,
            assessment_sources: part.sources ?? [],
            assessment_counts: { support: countTiers(supportSources), contradict: countTiers(contradictSources) },
            sources: part.sources ?? [],
            auto_open_eligible: part.assessment === "conflicting" || (part.assessment === "strong_contradict" && contradictSources.length >= 2),
            ...(part.standard_popup_suppressed ? { standard_popup_suppressed: true } : {}),
            ...(part.homophone_correction ? { homophone_correction: part.homophone_correction } : {}),
            ...(part.query_corrections?.length ? { query_corrections: part.query_corrections } : {}),
          };
        }
      }
    }
    return null;
  }

  // 非 force 轮次复用已冻结结论：先看本轮已附着的旧结论，再按语义等价身份查存库，命中后不再调用模型/检索。
  function frozenVerdictFor(contentId, claim, activeStrategy, ctx = {}) {
    if (settled(claim?.verification)) return claim.verification;
    const shared = findSharedVerdict(contentId, claim, activeStrategy, { ...ctx, force: false });
    return settled(shared) ? shared : null;
  }

  function cloneSharedVerdict(sourceVerdict, targetClaim, ctx) {
    const cloned = {
      ...sourceVerdict,
      ...(targetClaim?.context?.query_corrections?.length ? { query_corrections: targetClaim.context.query_corrections } : {}),
      ...(targetClaim?.context?.homophone_correction ? { homophone_correction: targetClaim.context.homophone_correction } : {}),
      claim: {
        text: targetClaim?.text ?? "",
        kind: targetClaim?.kind ?? sourceVerdict.claim?.kind ?? null,
        t: targetClaim?.t ?? sourceVerdict.claim?.t ?? null,
        query: targetClaim?.query ?? sourceVerdict.claim?.query ?? null,
        ...(targetClaim?.track || sourceVerdict.claim?.track ? { track: targetClaim?.track ?? sourceVerdict.claim?.track } : {}),
        ...(targetClaim?.proposition || sourceVerdict.claim?.proposition ? { proposition: targetClaim?.proposition ?? sourceVerdict.claim?.proposition } : {}),
        ...(targetClaim?.source ? { source: targetClaim.source } : {}),
        ...(targetClaim?.plan ? { plan: targetClaim.plan } : {}),
        ...(targetClaim?.context ? { context: targetClaim.context } : {}),
        ...(targetClaim?.semantic ? { semantic: targetClaim.semantic } : {}),
      },
      search_notes: {
        ...(sourceVerdict.search_notes ?? {}),
        reused_from: sourceVerdict.claim?.text ?? null,
        requests: { external: 0, cached: 0, model: 0 },
      },
    };
    if (ctx?.gateOverride) cloned.gate_override = true;
    cloned.assessment_basis = cloned.parts?.length
      ? sourceVerdict.assessment_basis
      : renderAssessmentBasis(cloned);
    cloned.assessment_scope = renderEvidenceScope(cloned, ctx ?? {}, true);
    cloned.text = cloned.parts?.length
      ? "「" + (targetClaim?.text ?? "") + "」" + cloned.assessment_basis
      : renderVerdict(cloned, ctx ?? {});
    return cloned;
  }

  // legacy：检索 → 评估 →（结论不确定且还有没问过的服务商时）补问一次、合并重判 → 文案 → 落库
  async function verifyClaimLegacy(contentId, claim, ctx, signal = null) {
    const shared = findSharedVerdict(contentId, claim, "legacy", ctx);
    if (shared) {
      const reused = cloneSharedVerdict(shared, claim, ctx);
      return persistVerdict(contentId, claim, reused, ctx.runCtx ?? null);
    }
    if (hasUnresolvedTwoDigitYear(claim)) {
      const t = now();
      const verdict = aggregateFactVerification({ claim, judged: [], related: [], search: { ok: true }, judgeOk: true, now: t, checkedAt: t });
      verdict.assessment_basis = renderAssessmentBasis(verdict);
      verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
      verdict.text = renderVerdict(verdict, ctx);
      verdict.model = null;
      verdict.search_provider = null;
      verdict.search_notes = { skipped: "year_uncertain" };
      if (ctx.gateOverride) verdict.gate_override = true;
      return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
    }
    const searchOpts = { feature: "verify" };
    if (Number.isFinite(ctx?.searchTimeoutMs) && ctx.searchTimeoutMs > 0) searchOpts.timeoutMs = ctx.searchTimeoutMs;
    if (signal) searchOpts.signal = signal;
    const found = search ? await runSearchWithWait(search, claim.query, searchOpts, ctx) : { ok: false, notes: { reason: "disabled" } };
    const searchRuns = search ? [searchRun("search", claim.query, found)] : [];
    const t = now();
    const ledger = ctx.bodyLedger ?? null;
    let { verdict, model, notes } = await evaluate(claim, found, t, ledger, null, [], signal, { videoMeta: ctx.videoMeta });
    let provider = found.provider ?? search?.provider ?? null; // 备用链里是实际给出结果的那一家
    let escalation = null;

    // 两家覆盖互补：只有在结论**不确定**时才补问另一家，多花这些断言的一次检索与一次判断，换更完整的证据。
    if (verdict.assessment === "undetermined" && ESCALATE_REASONS.has(verdict.assessment_reason) && Array.isArray(search?.providerNames) && found.ok) {
      const asked = (found.notes?.attempts ?? [{ provider: found.provider }]).map((a) => a.provider);
      const remaining = search.providerNames.filter((name) => !asked.includes(name));
      if (remaining.length) {
        const alt = await runSearchWithWait(search, claim.query, { ...searchOpts, only: remaining }, ctx);
        searchRuns.push(searchRun("escalation", claim.query, alt));
        if (alt.ok && alt.results.length > 0) {
          const merged = { ...found, results: mergeSearchResults(found.results, alt.results), notes: { ...found.notes, attempts: [...(found.notes?.attempts ?? []), ...(alt.notes?.attempts ?? [])], fetched_at: Math.min(found.notes?.fetched_at ?? t, alt.notes?.fetched_at ?? t) } };
          const beforeReason = verdict.assessment_reason;
          const second = await evaluate(claim, merged, now(), ledger, null, [], signal, { videoMeta: ctx.videoMeta });
          verdict = second.verdict;
          model = second.model ?? model;
          notes = second.notes;
          provider = [provider, alt.provider].filter(Boolean).join("+");
          escalation = { from: found.provider ?? null, asked: remaining, added: alt.results.length, before_reason: beforeReason };
        } else {
          escalation = { from: found.provider ?? null, asked: remaining, added: 0, reason: alt.ok ? "no_results" : alt.notes?.reason ?? "failed" };
        }
      }
    }

    verdict.assessment_basis = renderAssessmentBasis(verdict);
    verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
    verdict.text = renderVerdict(verdict, ctx);
    verdict.model = model;
    verdict.search_provider = provider;
    verdict.search_notes = { ...notes, escalation, search_runs: searchRuns };
    if (ctx.gateOverride) verdict.gate_override = true;
    registerShared(ctx, claim, verdict);
    return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
  }

  // agent：计划查询 → 检索 → 判断聚合 →（未定且预算允许）模型提一次改写 → 合并去重 → 重新判断 → 落库。
  // 预算、期限、重复查询、锚点丢失与"改写后不再循环"都由代码执行（src/core/verify-plan.js）。
  // onStep：一条步骤生成/更新时就交给编排层落库，peek 才能在轮次运行中看到「正在查找资料 / 正在补充查证」。
  async function verifyClaimAgent(contentId, claim, ctx, budget = null, claimIndex = 0, signal = null, onStep = null) {
    const shared = findSharedVerdict(contentId, claim, "agent", ctx);
    if (shared) {
      const reused = cloneSharedVerdict(shared, claim, ctx);
      registerShared(ctx, claim, reused);
      return persistVerdict(contentId, claim, reused, ctx.runCtx ?? null);
    }
    if (hasUnresolvedTwoDigitYear(claim)) {
      const t = now();
      const verdict = aggregateFactVerification({ claim, judged: [], related: [], search: { ok: true }, judgeOk: true, now: t, checkedAt: t });
      verdict.strategy = "agent";
      verdict.assessment_basis = renderAssessmentBasis(verdict);
      verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
      verdict.text = renderVerdict(verdict, ctx);
      verdict.model = null;
      verdict.search_provider = null;
      verdict.search_notes = { strategy: "agent", plan_version: PLAN_VERSION, plan: claim.plan ?? null, skipped: "year_uncertain", steps: [], search_runs: [], requests: { external: 0, cached: 0, model: 0 } };
      if (ctx.gateOverride) verdict.gate_override = true;
      return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
    }
    const startedAt = now();
    const scratch = budget ?? createBudget({ startedAt, limits: ctx?.planLimits ?? planLimitsFor(currentProfile()) });
    const plan = claim.plan ?? {};
    const planQuery = (typeof plan.query === "string" && plan.query) || claim.query;
    // Knowledge Track 双语调度（设计 §C3）：有英文研究线索且有合法 query_en 时首查走英文；
    // 纯中文科学命题首查中文，首轮缺口时二轮优先补英文（直达 WHO/CDC/NIH/PMC/期刊）。
    const knowledgeQueryEn = claim.track === "knowledge" ? validateQueryEn(plan.query_en ?? claim.plan?.query_en) : null;
    const englishResearchClue = Boolean(knowledgeQueryEn) && ENGLISH_RESEARCH_CLUE_RE.test([
      claim.text, claim.context?.title, ...(Array.isArray(claim.context?.lines) ? claim.context.lines.map((line) => line?.text ?? "") : []),
    ].join(" "));
    const primaryQuery = englishResearchClue ? knowledgeQueryEn : planQuery;
    const searchClaim = { ...claim, query: primaryQuery };
    const seen = [primaryQuery];
    const steps = [];
    const searchRuns = [];
    const providers = [];
    const externalBefore = scratch.external;
    let cachedHits = 0;
    const modelBefore = scratch.model;

    // 步骤分两次落库：发起前记 ok:null（浮层据此显示进度），完成后同一条对象补上结果
    const record = (entry) => {
      steps.push(entry);
      if (onStep) onStep(entry);
      return entry;
    };

    async function fetchOnce(query, step, engine = search, maxRequests = Infinity, slot = claimIndex) {
      if (!search) return { ok: false, notes: { reason: "disabled", requests: 0 }, blocked: null };
      const check = budgetCheck(scratch, { kind: "search", claimIndex: slot, nowMs: now() });
      if (!check.ok) {
        record({ step, query, ok: false, requests: 0, reason: check.reason, at_ms: now() - startedAt });
        return { ok: false, notes: { reason: check.reason, requests: 0 }, blocked: check.reason };
      }
      const left = Math.min(
        scratch.limits.maxExternalRequestsPerRound - scratch.external,
        scratch.limits.maxExternalRequestsPerClaim - (scratch.per_claim[slot] ?? 0),
      );
      const entry = record({ step, query, ok: null, requests: 0, from_cache: false, reason: null, at_ms: now() - startedAt });
      const found = await runSearchWithWait(engine, query, {
        maxRequests: Math.min(maxRequests, Math.max(1, left)),
        includeAlternatives: true,
        signal,
        feature: "verify",
        ...(Number.isFinite(ctx?.searchTimeoutMs) && ctx.searchTimeoutMs > 0 ? { timeoutMs: ctx.searchTimeoutMs } : {}),
      }, { ...ctx, deadlineAt: scratch?.deadline_at ?? ctx?.deadlineAt ?? null });
      searchRuns.push(searchRun(step, query, found));
      const used = Number.isFinite(found.notes?.requests) ? found.notes.requests : found.notes?.from_cache ? 0 : 1;
      if (used) budgetSpend(scratch, { kind: "search", claimIndex: slot, count: used });
      if (found.notes?.from_cache === true) {
        cachedHits += 1;
        budgetSpend(scratch, { kind: "cache" });
      }
      if (found.provider) providers.push(found.provider);
      Object.assign(entry, { provider: found.provider ?? null, ok: found.ok === true, requests: used, from_cache: found.notes?.from_cache === true, reason: found.ok ? null : found.notes?.reason ?? "unreachable", at_ms: now() - startedAt });
      if (onStep) onStep(entry);
      return { ...found, blocked: null };
    }

    // 复合断言拆成独立事实逐项核验并共享等价结果：绝不让单条子事实的支持给整句背书。
    // 子项总数设上限，且所有子项共用父断言的 claimIndex 预算（不再按子项各领一份额度，避免饿死后续断言）。
    const allSubfacts = splitCompoundClaim(searchClaim);
    const maxSubfacts = Math.max(2, Number.isInteger(VERIFY_PLAN.budgets.maxSubfactsPerClaim) ? VERIFY_PLAN.budgets.maxSubfactsPerClaim : 4);
    const subfacts = allSubfacts.slice(0, maxSubfacts);
    if (subfacts.length >= 2) {
      const parts = [];
      const allSources = [];
      const seenSourceUrls = new Set();
      let lastModel = null;
      const supplement = search?.supplement?.mode === "live" && !search.supplement.status?.().blocked
        ? search.supplement : null;
      for (const sub of subfacts) {
        if (signal?.aborted || isRunStopped(ctx.runCtx)) break;
        const hit = findSharedVerdict(contentId, sub, "agent", ctx);
        let subVerdict = null;
        let reused = false;
        if (hit) {
          subVerdict = hit;
          reused = true;
        } else {
          const subPlanQuery = (typeof sub.plan?.query === "string" && sub.plan.query) || sub.query;
          const subQueryEn = sub.track === "knowledge" ? validateQueryEn(sub.plan?.query_en) : null;
          const subEnglishClue = Boolean(subQueryEn) && ENGLISH_RESEARCH_CLUE_RE.test([sub.text, sub.context?.title, ...(Array.isArray(sub.context?.lines) ? sub.context.lines.map((line) => line?.text ?? "") : [])].join(" "));
          const subPrimary = subEnglishClue ? subQueryEn : subPlanQuery;
          const subSeen = [subPrimary];
          const found = await fetchOnce(subPrimary, "search", search, 1, claimIndex);
          if (signal?.aborted || isRunStopped(ctx.runCtx)) break;
          let evalRes = await evaluate(sub, found, now(), ctx.bodyLedger, scratch, [], signal, { videoMeta: ctx.videoMeta });
          subVerdict = evalRes.verdict;
          lastModel = evalRes.model ?? lastModel;
          const partGap = gapOf(subVerdict, gapOptionsForRun());
          const partModelBudgetOk = budgetCheck(scratch, { kind: "model", nowMs: now() }).ok;
          const partBlocked = found.blocked ?? refineStopReason({ gap: partGap, budget: scratch, claimIndex, nowMs: now() })
            ?? (partGap === "single_contradict" && !partModelBudgetOk ? "over_budget" : null);
          // Knowledge Track 子项二轮调度：先给 REFINE 证伪改写机会；
          // 中文偏方/民俗不主动切英文；单源反驳且首轮来源为中文时可直接用 query_en 找第二独立源。
          const subLocalRemedy = isLocalRemedyClaim(sub);
          const subFirstContradict = decisiveContradictSources(evalRes.judged);
          const subContradictChinese = subFirstContradict.some(sourceLooksChinese);
          const subBaseGap = ["no_sources", "low_tier_only", "no_relevant"].includes(partGap);
          const preferSubEn = !partBlocked && sub.track === "knowledge" && subQueryEn && !subSeen.includes(subQueryEn) &&
            (subBaseGap ? !subLocalRemedy : (partGap === "single_contradict" && subContradictChinese && !subLocalRemedy)) ? subQueryEn : null;
          const directSubEn = partGap === "single_contradict" && subContradictChinese && !subLocalRemedy && Boolean(preferSubEn) && partModelBudgetOk;
          const subCanRefineModel = !partBlocked && scratch.model + 2 <= scratch.limits.maxModelCallsPerRound && partModelBudgetOk;
          if (!partBlocked && (preferSubEn || subCanRefineModel)) {
            let claimForRefine = sub;
            let decision = { action: "stop", query: "", reason: "knowledge_query_en", degraded: false };
            let englishTerms = [];
            let refineCalled = false;
            if (subCanRefineModel && !directSubEn && typeof ai.refineSearchPlan === "function") {
              budgetSpend(scratch, { kind: "refine", claimIndex });
              budgetSpend(scratch, { kind: "model" });
              refineCalled = true;
              const entityName = primaryEntityOf(sub);
              const subRelated = evalRes.leadSources ?? evalRes.related ?? [];
              englishTerms = partGap === "low_tier_only" && entityName && isTimelessAcademicClaim(sub, ctx.videoMeta, now())
                ? extractLeadEnglishTerms(subRelated, entityName) : [];
              const englishRound = englishTerms.length > 0 && relatedMentionsEntity(subRelated, entityName);
              const entityPresent = firstRoundMentionsEntity(found, subRelated, entityName);
              const homophoneTrigger = !englishRound && Boolean(entityName) &&
                (partGap === "no_sources" || ((partGap === "low_tier_only" || partGap === "no_relevant") && !entityPresent));
              claimForRefine = englishRound
                ? { ...sub, context: { ...(sub.context ?? {}), aliases: [...new Set([...(sub.context?.aliases ?? []), ...englishTerms])] } }
                : sub;
              const verifiedEntityAliases = englishRound ? { [entityName]: englishTerms } : {};
              decision = await ai.refineSearchPlan({
                claim: claimForRefine,
                plan: sub.plan ?? {},
                gap: partGap,
                missing: [...new Set((evalRes.judged ?? []).map((s) => s.missing).filter(Boolean))],
                leads: evalRes.leads ?? [],
                asked: subSeen,
                sources: (Array.isArray(evalRes.judged) ? evalRes.judged : []).map((s) => ({ source_id: s.source_id, stance: s.stance, title: s.title, snippet: s.snippet, site: s.site })),
                ...(preferSubEn ? { query_en_candidate: preferSubEn } : {}),
                ...(Object.keys(verifiedEntityAliases).length ? { verified_entity_aliases: verifiedEntityAliases } : {}),
                ...(homophoneTrigger ? { allow_homophone_correction: true } : {}),
              }, { signal });
            }
            // 中文偏方/民俗语境下，模型给出的纯英文改写不执行，改用中文原查询 + 学科后缀兜底。
            let acceptedQuery = decision.action === "search" && !decision.degraded ? decision.query : "";
            if (acceptedQuery && subLocalRemedy && !HAN_CHAR_RE.test(acceptedQuery)) {
              acceptedQuery = "";
              decision = { action: "stop", query: "", reason: "local_remedy_zh_required", degraded: false };
            }
            const searchAccepted = Boolean(acceptedQuery);
            const mergedCorrections = searchAccepted
              ? mergeQueryCorrections(claimForRefine.context?.query_corrections, decision.query_corrections)
              : claimForRefine.context?.query_corrections;
            let secondClaim = claimForRefine;
            if (searchAccepted) {
              secondClaim = {
                ...claimForRefine,
                context: {
                  ...(claimForRefine.context ?? {}),
                  ...(mergedCorrections?.length ? { query_corrections: mergedCorrections } : {}),
                  ...(decision.homophone_correction && typeof decision.homophone_correction === "object"
                    ? { homophone_correction: decision.homophone_correction } : {}),
                },
              };
            }
            const refinedQuery = acceptedQuery;
            const useSubEn = !refinedQuery && Boolean(preferSubEn);
            const subFallbackCandidate = (supplement || (subLocalRemedy && refineCalled && decision.reason === "local_remedy_zh_required"))
              ? originalSourceQuery(subPrimary, sub, { topics: ctx.videoMeta?.topics, timeless: isTimelessAcademicClaim(sub, ctx.videoMeta, now()), englishTerms: subLocalRemedy ? [] : englishTerms })
              : "";
            const subFallbackQuery = subFallbackCandidate && !subSeen.includes(subFallbackCandidate) ? subFallbackCandidate : "";
            const refineQuery = refinedQuery || (useSubEn ? preferSubEn : "") || subFallbackQuery;
            if (refineQuery) {
              if (useSubEn && !refineCalled) budgetSpend(scratch, { kind: "refine", claimIndex });
              const second = await fetchOnce(refineQuery, "refine_search", supplement ?? search, 1, claimIndex);
              if (!signal?.aborted && !isRunStopped(ctx.runCtx) && second.ok && (second.results?.length || second.alternatives?.length)) {
                const merged = {
                  ...second,
                  results: mergeSearchResults(found.results, second.results),
                  alternatives: mergeSearchResults(found.alternatives, second.alternatives),
                  notes: { ...second.notes, attempts: [...(found.notes?.attempts ?? []), ...(second.notes?.attempts ?? [])], fetched_at: Math.min(found.notes?.fetched_at ?? startedAt, second.notes?.fetched_at ?? startedAt) },
                };
                const again = await evaluate(secondClaim, merged, now(), ctx.bodyLedger, scratch, evalRes.judged, signal, { videoMeta: ctx.videoMeta });
                if (again.verdict.assessment_reason !== "judge_unavailable") {
                  subVerdict = again.verdict;
                  lastModel = again.model ?? lastModel;
                }
              }
            }
          }
          registerShared(ctx, sub, subVerdict);
        }
        parts.push({
          text: sub.text,
          claim: { text: sub.text, kind: sub.kind, t: sub.t, context: subVerdict.claim?.context ?? sub.context, semantic: sub.semantic },
          query: sub.query,
          assessment: subVerdict.assessment,
          assessment_label: subVerdict.assessment_label,
          assessment_reason: subVerdict.assessment_reason ?? null,
          sources: subVerdict.assessment_sources ?? subVerdict.sources ?? [],
          ...(subVerdict.standard_popup_suppressed ? { standard_popup_suppressed: true } : {}),
          ...(subVerdict.homophone_correction ? { homophone_correction: subVerdict.homophone_correction } : {}),
          ...(subVerdict.query_corrections?.length ? { query_corrections: subVerdict.query_corrections } : {}),
          ...(reused ? { reused: true } : {}),
        });
        for (const s of subVerdict.assessment_sources ?? subVerdict.sources ?? []) {
          if (s?.url && !seenSourceUrls.has(s.url)) {
            seenSourceUrls.add(s.url);
            allSources.push(s);
          }
        }
      }
      if (signal?.aborted || isRunStopped(ctx.runCtx)) throw new Error("核验已中止");
      const t = now();
      const isSup = (a) => a === "strong_support" || a === "weak_support";
      const isCon = (a) => a === "strong_contradict" || a === "weak_contradict";
      const anyConflicting = parts.some((p) => p.assessment === "conflicting");
      const anySupport = parts.some((p) => isSup(p.assessment));
      const anyContradict = parts.some((p) => isCon(p.assessment));
      // 超过上限没核到的子项不能被忽略：整句“支持”必须覆盖全部子项。
      const allSupport = parts.length === allSubfacts.length && parts.every((p) => isSup(p.assessment));
      const allStrongSupport = allSupport && parts.every((p) => p.assessment === "strong_support");
      const failed = parts.find((p) => TRANSIENT.has(p.assessment_reason));
      let assessment = "undetermined";
      let reason = null;
      if (anyConflicting || (anyContradict && anySupport)) assessment = "conflicting";
      else if (anyContradict) assessment = parts.some((p) => p.assessment === "strong_contradict") ? "strong_contradict" : "weak_contradict";
      else if (allSupport) assessment = allStrongSupport ? "strong_support" : "weak_support";
      else reason = failed?.assessment_reason ?? (allSources.length ? "no_relevant" : "no_sources");

      const baseVerdict = aggregateFactVerification({
        claim: searchClaim,
        judged: [],
        related: [],
        search: failed?.assessment_reason === "search_unavailable" ? { ok: false, reason: "unreachable" } : { ok: true },
        judgeOk: failed?.assessment_reason !== "judge_unavailable",
        now: t,
        checkedAt: t,
        videoMeta: ctx.videoMeta ?? null,
        mode: currentProfile().mode,
      });
      // 票按原件分组计（同一原件的多个 URL 只算一票）：与聚合层同一 2 源门槛，不因复合拼接放水。
      const voteGroups = (list) => {
        const groups = new Map();
        for (const s of list) {
          const key = s.fact_source?.group || s.evidence_group || s.url || "";
          if (!groups.has(key)) groups.set(key, { stances: new Set(), first: s });
          groups.get(key).stances.add(s.stance);
        }
        return [...groups.values()].filter((g) => g.stances.size === 1).map((g) => g.first);
      };
      const supportVotes = voteGroups(allSources.filter((s) => s.stance === "support" && s.fact_vote));
      const contradictVotes = voteGroups(allSources.filter((s) => s.stance === "contradict" && s.fact_vote));
      const partHomophone = parts.find((part) => part.homophone_correction)?.homophone_correction ?? null;
      const partQueryCorrections = parts.flatMap((part) => Array.isArray(part.query_corrections) ? part.query_corrections : []);
      const countTiers = (list) => ({
        tier1: list.filter((s) => s.fact_source?.tier === 1).length,
        tier2: list.filter((s) => s.fact_source?.tier === 2).length,
      });
      const verdict = {
        ...baseVerdict,
        verdict: assessment === "strong_support" ? "consistent" : assessment === "strong_contradict" ? "contradicted" : assessment === "conflicting" ? "partially_off" : "undetermined",
        reason: assessment === "undetermined" ? reason : null,
        assessment,
        assessment_label: ASSESSMENT_LABELS[assessment],
        assessment_reason: reason,
        assessment_sources: allSources,
        assessment_counts: { support: countTiers(supportVotes), contradict: countTiers(contradictVotes) },
        sources: allSources,
        parts,
        auto_open_eligible: assessment === "conflicting" || (assessment === "strong_contradict" && contradictVotes.length >= 2),
        ...(parts.some((part) => part.standard_popup_suppressed) ? { standard_popup_suppressed: true } : {}),
        ...(partHomophone ? { homophone_correction: partHomophone } : {}),
        ...(partQueryCorrections.length ? { query_corrections: partQueryCorrections } : {}),
        strategy: "agent",
        search_provider: [...new Set(providers)].join("+") || search?.provider || null,
        model: lastModel,
        search_notes: {
          strategy: "agent",
          plan_version: PLAN_VERSION,
          plan,
          compound_parts: parts.length,
          ...(allSubfacts.length > subfacts.length ? { compound_truncated: allSubfacts.length - subfacts.length } : {}),
          steps,
          search_runs: searchRuns,
          requests: { external: scratch.external - externalBefore, cached: cachedHits, model: scratch.model - modelBefore },
        },
      };
      verdict.assessment_basis = parts.map((p) => "「" + p.text + "」" + (TRANSIENT.has(p.assessment_reason) ? "查证服务不可用" : p.assessment_label)).join("；");
      verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
      verdict.text = "「" + claim.text + "」" + verdict.assessment_basis;
      if (ctx.gateOverride) verdict.gate_override = true;
      registerShared(ctx, claim, verdict);
      return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
    }

    // 两个并列年份各用一次首查，仍共用原句的两次检索预算。只有整句证据能给整句计票。
    const checks = yearChecks(searchClaim);
    if (checks.length) {
      const parts = [];
      let combined = { ok: true, results: [], alternatives: [] };
      for (const part of checks) {
        if (signal?.aborted || isRunStopped(ctx.runCtx)) break;
        const found = await fetchOnce(part.query, "search", search, 1);
        if (signal?.aborted || isRunStopped(ctx.runCtx)) break;
        const result = await evaluate(part, found, now(), ctx.bodyLedger, scratch, [], signal, { videoMeta: ctx.videoMeta });
        const v = result.verdict;
        parts.push({ year: part.context.focus_year, query: part.query, assessment: v.assessment,
          assessment_label: v.assessment_label, assessment_reason: v.assessment_reason, sources: v.assessment_sources,
          ...(v.standard_popup_suppressed ? { standard_popup_suppressed: true } : {}),
          ...(v.homophone_correction ? { homophone_correction: v.homophone_correction } : {}),
          ...(v.query_corrections?.length ? { query_corrections: v.query_corrections } : {}) });
        combined.results = mergeSearchResults(combined.results, found.results);
        combined.alternatives = mergeSearchResults(combined.alternatives, found.alternatives);
      }
      if (signal?.aborted || isRunStopped(ctx.runCtx)) throw new Error("核验已中止");
      const failed = parts.find((p) => TRANSIENT.has(p.assessment_reason));
      const complete = parts.length === checks.length && parts.every((p) => p.assessment !== "undetermined");
      const t = now();
      const whole = complete && !signal?.aborted && scratch.model + (ctx.remainingClaims ?? 0) < scratch.limits.maxModelCallsPerRound && budgetCheck(scratch, { kind: "model", nowMs: t }).ok
        ? await evaluate(searchClaim, combined, t, null, scratch, [], signal, { videoMeta: ctx.videoMeta }) : null;
      const verdict = whole?.verdict ?? aggregateFactVerification({ claim: searchClaim, now: t, checkedAt: t,
        search: failed?.assessment_reason === "search_unavailable" ? { ok: false, reason: "unreachable" } : { ok: true },
        judgeOk: failed?.assessment_reason !== "judge_unavailable", videoMeta: ctx.videoMeta ?? null, mode: currentProfile().mode });
      if (!whole && !failed && parts.some((p) => p.sources.length)) verdict.assessment_reason = "no_relevant";
      verdict.parts = parts;
      if (parts.some((part) => part.standard_popup_suppressed)) verdict.standard_popup_suppressed = true;
      if (!verdict.homophone_correction) {
        const partHomophone = parts.find((part) => part.homophone_correction)?.homophone_correction;
        if (partHomophone) verdict.homophone_correction = partHomophone;
      }
      if (!verdict.query_corrections?.length) {
        const corrections = parts.flatMap((part) => Array.isArray(part.query_corrections) ? part.query_corrections : []);
        if (corrections.length) verdict.query_corrections = corrections;
      }
      verdict.strategy = "agent";
      verdict.search_provider = [...new Set(providers)].join("+") || search?.provider || null;
      verdict.model = whole?.model ?? null;
      verdict.search_notes = { strategy: "agent", plan_version: PLAN_VERSION, plan, steps, search_runs: searchRuns,
        requests: { external: scratch.external - externalBefore, cached: cachedHits, model: scratch.model - modelBefore } };
      verdict.assessment_basis = parts.map((p) => p.year + " " + p.assessment_label).join("，");
      verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
      verdict.text = "「" + claim.text + "」" + verdict.assessment_basis;
      if (ctx.gateOverride) verdict.gate_override = true;
      return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
    }
    const first = await fetchOnce(primaryQuery, "search");
    let { verdict, model, notes, judged, leads = [], related: firstRelated = [], leadSources: firstLeadSources = [] } = await evaluate(searchClaim, first, now(), ctx.bodyLedger, scratch, [], signal, { videoMeta: ctx.videoMeta });
    let stopReason = null;
    let refine = null;

    const gap = gapOf(verdict, gapOptionsForRun());
    const firstPass = {
      assessment: verdict.assessment, reason: verdict.assessment_reason ?? null,
      judged: judged?.length ?? 0, primary_sources: (judged ?? []).filter((s) => s.fact_source?.tier === 1).length,
      body_outcome: notes?.body?.outcome ?? null,
      additional_sources: notes?.additional_sources ?? [], lead_count: leads.length,
    };
    const missing = [...new Set((judged ?? []).map((s) => s.missing).filter(Boolean))];
    const supplement = search?.supplement?.mode === "live" && !search.supplement.status?.().blocked
      ? search.supplement : null;
    const localRemedy = isLocalRemedyClaim(searchClaim);
    const firstContradict = decisiveContradictSources(judged);
    const firstContradictChinese = firstContradict.some(sourceLooksChinese);
    const baseKnowledgeGap = ["no_sources", "low_tier_only", "no_relevant"].includes(gap);
    // Knowledge Track 二轮调度：先给 REFINE 证伪改写机会；
    // 中文偏方/民俗不主动切英文；单源反驳且首轮来源为中文时可直接用 query_en 找第二独立源。
    const preferQueryEn = claim.track === "knowledge" && knowledgeQueryEn && !seen.includes(knowledgeQueryEn) &&
      (baseKnowledgeGap ? !localRemedy : (gap === "single_contradict" && firstContradictChinese && !localRemedy)) ? knowledgeQueryEn : null;
    // 第三条与第四条策略互斥：原中文专名在首轮百科结果中命中且能抽出可回溯学名时走英文二轮；
    // 否则只在专名零命中的缺口上启用同音兜底（复用同一个 refine 槽位）。
    const entityName = primaryEntityOf(searchClaim);
    const firstRoundLeads = firstLeadSources.length ? firstLeadSources : firstRelated;
    const englishTerms = gap === "low_tier_only" && entityName && isTimelessAcademicClaim(searchClaim, ctx.videoMeta, now())
      ? extractLeadEnglishTerms(firstRoundLeads, entityName) : [];
    const englishRound = englishTerms.length > 0 && relatedMentionsEntity(firstRoundLeads, entityName);
    const entityPresent = firstRoundMentionsEntity(first, firstRoundLeads, entityName);
    const homophoneTrigger = !englishRound && Boolean(entityName) &&
      (gap === "no_sources" || ((gap === "low_tier_only" || gap === "no_relevant") && !entityPresent));
    // 首次检索就没跑成（额度/期限）时，停止原因就是那个原因，不要盖成"不可补查"
    const modelBudgetOk = budgetCheck(scratch, { kind: "model", nowMs: now() }).ok;
    const blocked = first.blocked ?? refineStopReason({ gap, budget: scratch, claimIndex, nowMs: now() })
      ?? (gap === "single_contradict" && !modelBudgetOk ? "over_budget" : null);
    if (blocked) stopReason = blocked;
    else {
      const canRefineModel = scratch.model + 2 + (ctx.remainingClaims ?? 0) <= scratch.limits.maxModelCallsPerRound &&
        budgetCheck(scratch, { kind: "model", nowMs: now() }).ok;
      // 单源反驳且首轮来源为中文：直接用已校验 query_en 找国际权威第二源，省一次改写模型调用。
      const directQueryEn = gap === "single_contradict" && firstContradictChinese && !localRemedy && Boolean(preferQueryEn) && modelBudgetOk;
      let claimForRefine = searchClaim;
      let decision = { action: "stop", query: "", reason: "knowledge_query_en", degraded: false };
      let refineCalled = false;
      if (canRefineModel && !directQueryEn && typeof ai.refineSearchPlan === "function") {
        budgetSpend(scratch, { kind: "refine", claimIndex });
        budgetSpend(scratch, { kind: "model" });
        refineCalled = true;
        claimForRefine = englishRound
          ? { ...searchClaim, context: { ...(searchClaim.context ?? {}), aliases: [...new Set([...(searchClaim.context?.aliases ?? []), ...englishTerms])] } }
          : searchClaim;
        const verifiedEntityAliases = englishRound ? { [entityName]: englishTerms } : {};
        decision = await ai.refineSearchPlan({
          claim: claimForRefine,
          plan,
          gap,
          missing,
          leads,
          asked: seen,
          sources: (Array.isArray(judged) ? judged : []).map((s) => ({ source_id: s.source_id, stance: s.stance, title: s.title, snippet: s.snippet, site: s.site })),
          ...(preferQueryEn ? { query_en_candidate: preferQueryEn } : {}),
          ...(Object.keys(verifiedEntityAliases).length ? { verified_entity_aliases: verifiedEntityAliases } : {}),
          ...(homophoneTrigger ? { allow_homophone_correction: true } : {}),
        }, { signal });
      }
      // 中文偏方/民俗语境下，模型给出的纯英文改写不执行，改用中文原查询 + 学科后缀兜底。
      let acceptedQuery = decision.action === "search" && !decision.degraded ? decision.query : "";
      if (acceptedQuery && localRemedy && !HAN_CHAR_RE.test(acceptedQuery)) {
        acceptedQuery = "";
        decision = { action: "stop", query: "", reason: "local_remedy_zh_required", degraded: false };
      }
      if (refineCalled) record({ step: "refine", action: decision.action ?? "stop", query: decision.query ?? "", reason: decision.reason ?? null, at_ms: now() - startedAt });
      // 同音纠错只走独立的 context.homophone_correction 通道，不改写原句，也不混入普通 aliases。
      const searchAccepted = Boolean(acceptedQuery);
      const mergedCorrections = searchAccepted
        ? mergeQueryCorrections(claimForRefine.context?.query_corrections, decision.query_corrections)
        : claimForRefine.context?.query_corrections;
      let secondClaim = claimForRefine;
      if (searchAccepted) {
        secondClaim = {
          ...claimForRefine,
          context: {
            ...(claimForRefine.context ?? {}),
            ...(mergedCorrections?.length ? { query_corrections: mergedCorrections } : {}),
            ...(decision.homophone_correction && typeof decision.homophone_correction === "object"
              ? { homophone_correction: decision.homophone_correction } : {}),
          },
        };
      }
      // 两家共用一次补查机会。查询被拒绝时只使用首轮已通过的关键词，不发送被拒的改写。
      const refinedQuery = acceptedQuery;
      const useQueryEn = !refinedQuery && Boolean(preferQueryEn);
      const fallbackCandidate = (supplement || (localRemedy && refineCalled && decision.reason === "local_remedy_zh_required"))
        ? originalSourceQuery(primaryQuery, searchClaim, { topics: ctx.videoMeta?.topics, timeless: isTimelessAcademicClaim(searchClaim, ctx.videoMeta, now()), englishTerms: localRemedy ? [] : englishTerms })
        : "";
      const fallbackQuery = fallbackCandidate && !seen.includes(fallbackCandidate) ? fallbackCandidate : "";
      const query = refinedQuery
        || (useQueryEn ? preferQueryEn : "")
        || fallbackQuery;
      if (!query) {
        stopReason = !canRefineModel ? "over_budget"
          : typeof ai.refineSearchPlan !== "function" ? "model_unavailable"
            : decision.degraded ? "model_unavailable" : decision.reason ?? "model_stop";
      }
      else {
        if (useQueryEn && !refineCalled) {
          // query_en 兜底也占用这条断言唯一的改写槽位，保证预算诊断如实计数。
          budgetSpend(scratch, { kind: "refine", claimIndex });
          record({ step: "refine", action: "search", query: preferQueryEn, reason: "knowledge_query_en", at_ms: now() - startedAt });
        } else if (useQueryEn) {
          // REFINE 没有给出可用查询，改走规划器预留的英文查询兜底。
          record({ step: "refine", action: "search", query: preferQueryEn, reason: "knowledge_query_en_fallback", at_ms: now() - startedAt });
        }
        seen.push(query);
        const second = await fetchOnce(query, "refine_search", supplement ?? search);
        const refineMode = useQueryEn ? (refineCalled ? "query_en_fallback" : "query_en_direct")
          : refinedQuery ? (HAN_CHAR_RE.test(refinedQuery) ? "refine_zh" : "refine_en") : "fallback";
        refine = { query, provider: second.provider ?? null, ok: second.ok === true, added: 0, reason: second.ok ? null : second.notes?.reason ?? "unreachable", before_reason: verdict.assessment_reason ?? null,
          mode: refineMode,
          ...(gap === "single_contradict" ? { single_contradict: true } : {}),
          ...(useQueryEn ? { knowledge_query_en: true } : {}),
          ...(englishRound ? { aliases: englishTerms } : {}),
          ...(decision.action === "search" && decision.homophone_correction ? { homophone_correction: decision.homophone_correction } : {}),
          ...(decision.action === "search" && decision.query_corrections?.length ? { query_corrections: decision.query_corrections } : {}) };
        if (second.blocked) stopReason = second.blocked;
        else if (second.ok && (second.results?.length || second.alternatives?.length)) {
          // 补查不删除首次的任何候选：两份结果合并去重后重新判断（来源选择仍是确定性规则）
          const merged = {
            ...second,
            results: mergeSearchResults(first.results, second.results),
            alternatives: mergeSearchResults(first.alternatives, second.alternatives),
            notes: {
              ...second.notes,
              attempts: [...(first.notes?.attempts ?? []), ...(second.notes?.attempts ?? [])],
              fetched_at: Math.min(first.notes?.fetched_at ?? startedAt, second.notes?.fetched_at ?? startedAt),
            },
          };
          const before = mergeSearchResults(first.results, first.alternatives);
          refine.added = mergeSearchResults(merged.results, merged.alternatives).length - before.length;
          // 同一页首次字面未命中、补查进入常规候选时，允许重选但不算新增 URL。
          const promoted = merged.results.length > mergeSearchResults(first.results, []).length;
          if (refine.added <= 0 && !promoted) stopReason = "no_added_evidence";
          else {
            const again = await evaluate(secondClaim, merged, now(), ctx.bodyLedger, scratch, judged, signal, { videoMeta: ctx.videoMeta });
            if (again.verdict.assessment_reason === "judge_unavailable") stopReason = "model_unavailable";
            else {
              verdict = again.verdict;
              model = again.model ?? model;
              notes = { ...again.notes, ...(!again.notes.body && notes?.body ? { body: notes.body } : {}) };
            }
          }
          record({ step: "merge", queries: [...seen], added: refine.added, at_ms: now() - startedAt });
        } else {
          // 补查失败或没有新结果：保留首次证据与结论，只记录降级原因
          stopReason = second.ok ? "no_added_evidence" : "refine_failed";
        }
      }
    }

    verdict.assessment_basis = renderAssessmentBasis(verdict);
    verdict.assessment_scope = renderEvidenceScope(verdict, ctx, true);
    verdict.text = renderVerdict(verdict, ctx);
    verdict.model = model;
    verdict.strategy = "agent";
    verdict.search_provider = providers.length ? [...new Set(providers)].join("+") : search?.provider ?? null;
    verdict.search_notes = {
      ...(notes ?? {}),
      strategy: "agent",
      plan_version: PLAN_VERSION,
      plan: {
        question: plan.question ?? null,
        query: primaryQuery,
        query_source: plan.query_source ?? null,
        evidence_needed: plan.evidence_needed ?? null,
        anchors: Array.isArray(plan.anchors) ? plan.anchors : [],
        ...(plan.query_en ? { query_en: plan.query_en } : {}),
        ...((verdict.claim?.context?.query_corrections ?? claim.context?.query_corrections)?.length
          ? { query_corrections: verdict.claim?.context?.query_corrections ?? claim.context?.query_corrections } : {}),
      },
      gap,
      missing,
      first_pass: firstPass,
      steps,
      search_runs: searchRuns,
      stop_reason: stopReason,
      refine,
      requests: { external: scratch.external - externalBefore, cached: cachedHits, model: scratch.model - modelBefore },
      escalation: null, // agent 不再叠加旧的"无感补问另一家"链：兜底与补查共用同一份预算
    };
    if (ctx.gateOverride) verdict.gate_override = true;
    registerShared(ctx, claim, verdict);
    return persistVerdict(contentId, claim, verdict, ctx.runCtx ?? null);
  }

  // 复用身份带策略：agent 结论不会被 legacy 复用（反之亦然），切回只影响新轮次，不删历史结论。
  const strategyOf = (stored) => (stored?.strategy === "agent" ? "agent" : "legacy");
  const fresh = (stored, activeStrategy = strategyFor(currentProfile())) => Boolean(stored) && strategyOf(stored) === activeStrategy && isCurrent(stored) && !TRANSIENT.has(stored.assessment_reason) && Number.isFinite(stored.checked_at) && now() - stored.checked_at < ttlMs;

  // 完整流程：已存且未过期的断言直接复用（force 忽略）；retryFailed 仅重试失败/未完成项；其余顺序跑（检索本身就是串行 + 限速的）
  async function runPipeline(contentId, options) {
    const profile = currentProfile();
    const activeStrategy = strategyFor(profile);
    // 检索未配置/离线：不调用任何模型，本轮如实记为 search_unavailable（peek 读最后轮次即可反映）。
    if (!searchUsable()) return noteSearchUnavailable(contentId, options, profile, activeStrategy);
    // manualLimit 显式给正整数时才覆盖档位额度；null 表示按护航档位（light/standard/guardian）限额，不再写死 20。
    const manualLimit = options.trigger === "manual" && !options.retryFailed && Number.isInteger(deps.manualLimit)
      ? Math.max(1, deps.manualLimit) : null;
    const limits = planLimitsFor(profile, manualLimit);
    const retryFailed = options.retryFailed === true && !options.force;
    // 手动「重新核验」只重跑当前已落库的断言，不再抽取字幕里的新说法。
    const recheckStored = options.force === true && storedFor(contentId).some((verdict) => verdict?.claim?.text);
    const snapshot = inputSnapshot(contentId, true);
    const endedRound = options.trigger === "auto" && options.ended === true;
    const round = { id: randomUUID(), kind: "verify_round", content_id: contentId, at: now(),
      trigger: options.trigger === "auto" ? "auto" : "manual", status: "running", strategy: activeStrategy,
      guard_mode: profile.mode,
      ...(endedRound ? { ended: true } : {}),
      ...(retryFailed ? { retry_failed: true } : {}),
      ...(recheckStored ? { recheck_stored: true } : {}),
      input_version: snapshot.input_version, input_keys: snapshot.input_keys, new_chars: snapshot.new_chars,
      input_policy_version: VERIFY.inputPolicyVersion,
      sent_input_keys: snapshot.sent_input_keys, fresh_input_keys: snapshot.fresh_input_keys,
      pending_total_chars: snapshot.pending_total_chars, omitted_context_chars: snapshot.omitted_context_chars,
      truncation_reason: snapshot.truncation_reason, input_retry: snapshot.retry === true,
      input_range: snapshot.fresh_segments.length ? [snapshot.fresh_segments[0].t, snapshot.fresh_segments.at(-1).t] : null,
      // 只记录本轮"新"字幕（模型看到的是全文，但诊断记录不该被全文撑大）
      input_segments: snapshot.fresh_segments.map((s) => ({ t: s.t, text: s.text })),
      transcript_chars: snapshot.transcript_chars,
      received_chars: mergeTranscriptTracks(store.getSegments?.(contentId) ?? []).reduce((n, s) => n + s.text.length, 0),
      reused: 0, checked: 0, errors: [], results: [], processed_input_keys: [], failed_claim_keys: [],
      // agent 才有：预算、期限、逐条步骤、缺口与停止原因、待解析记录
      steps: [], gaps: [], deferred: [], requests: null, plan_limits: null, deadline_exceeded: false,
      title: store.getItem(contentId)?.title ?? "",
    };
    const bodyEnabled = bodyFetchEnabledFor(profile);
    const ledger = bodyEnabled ? bodyLedger() : null;
    let activeLimits = limits;
    let budget = !retryFailed && !recheckStored && activeStrategy === "agent" ? createBudget({ startedAt: now(), limits }) : null;
    const controller = new AbortController();
    const runCtx = { controller, gen: resetGen, cancelled: false, round, budget, manualLimit };
    activeRuns.set(contentId, runCtx);
    saveRound(round, runCtx);
    let timer = !retryFailed && !recheckStored && budget ? setTimeout(() => controller.abort(), Math.max(1000, budget.limits.roundDeadlineMs)) : null;
    if (timer && typeof timer.unref === "function") timer.unref();
    try {
      let base = null;
      let retryClaims = null;
      let freshStored = [];
      let didExtract = false;
      let continuingRecheck = false;
      const forceRetryIdentities = new Set();
      if (recheckStored) {
        const item = resolveItem(contentId);
        if (!item) {
          round.status = "not_found";
          return { ...peek(contentId), status: round.status };
        }
        const gate = gateVerification(item, profile);
        const override = options.overrideGate === true && gate.status !== "eligible";
        round.gate_override = override;
        if (gate.status !== "eligible" && !override) {
          round.status = gate.status;
          base = { gate, gate_override: false, claims: [], degraded: false };
        } else {
          const cov = typeof store.getCoverage === "function" ? store.getCoverage(contentId) : null;
          const duration = cov?.duration_s ?? item.duration_s ?? null;
          const intervals = cov?.intervals ?? [];
          const segments = mergeTranscriptTracks(snapshot?.segments ?? (typeof store.getSegments === "function" ? store.getSegments(contentId) : []));
          const covRatio = coverageRatio(intervals, duration);
          const coverage = {
            ratio: covRatio,
            watched_s: watchedSeconds(intervals),
            duration_s: duration,
            gaps: gaps(intervals, duration),
          };
          const basis = segments.length === 0 ? "metadata_only" : covRatio != null && covRatio < 0.9 ? "partial_transcript" : "transcript";
          round.coverage = coverage;
          round.basis = basis;
          round.deferred = [];
          retryClaims = [];
          const seenRecheck = new Set();
          const recheckMeta = { title: item?.title ?? "", topics: Array.isArray(item?.topics) ? item.topics : [], value_notes: item?.value_notes ?? null };
          for (const verdict of storedFor(contentId)) {
            const claim = recover(verdict, contentId);
            if (!claim?.text) continue;
            const id = claimIdentity(claim);
            if (seenRecheck.has(id)) continue;
            seenRecheck.add(id);
            retryClaims.push({ ...claim, track: classifyVerificationTrack(claim, recheckMeta, now()) });
          }
          base = { gate, gate_override: override, coverage, basis, claims: retryClaims, degraded: false };
          round.claim_count = retryClaims.length;
          round.selection = {
            degraded: false,
            candidate_count: retryClaims.length,
            extracted: 0,
            restored: 0,
            revalidation: retryClaims.length,
            sent_to_selector: 0,
            overflow: 0,
            skipped_verified: 0,
            picked: retryClaims.map((_, index) => index),
            pending_budget: [],
          };
          const recheckDeadlineMs = Math.min(retryDeadlineMaxMs, retryDeadlineBaseMs + retryClaims.length * retryDeadlinePerClaimMs);
          activeLimits = {
            ...limits,
            maxExternalRequestsPerRound: Infinity,
            maxModelCallsPerRound: Infinity,
            roundDeadlineMs: recheckDeadlineMs,
          };
          if (activeStrategy === "agent") {
            budget = createBudget({ startedAt: now(), limits: activeLimits });
            runCtx.budget = budget;
          }
          timer = setTimeout(() => controller.abort(), Math.max(1000, recheckDeadlineMs));
          if (timer && typeof timer.unref === "function") timer.unref();
        }
      } else if (retryFailed) {
        const item = resolveItem(contentId);
        if (!item) {
          round.status = "not_found";
          return { ...peek(contentId), status: round.status };
        }
        const gate = gateVerification(item, profile);
        const override = options.overrideGate === true && gate.status !== "eligible";
        round.gate_override = override;
        const stored = storedFor(contentId);
        const prevRounds = roundsFor(contentId).filter((r) => r.id !== round.id);
        const prevRound = prevRounds.at(-1) ?? null;
        // 跳过中间纯前置拦截（search_unavailable）轮次，保留上次真正执行但未跑完的 failed_claim_keys。
        const effectivePrevRound = [...prevRounds].reverse().find((r) => r && r.status !== "search_unavailable") ?? prevRound;
        const prevFailedKeys = new Set(
          effectivePrevRound && !["done", "no_claims"].includes(effectivePrevRound.status) && Array.isArray(effectivePrevRound.failed_claim_keys)
            ? effectivePrevRound.failed_claim_keys
            : [],
        );
        continuingRecheck = Boolean(effectivePrevRound?.recheck_stored === true || effectivePrevRound?.continuing_recheck === true);
        if (continuingRecheck) round.continuing_recheck = true;
        // 兼容升级前落库的旧 failed recheck 轮次（无 failed_claim_keys 字段）：未切到当前策略版本的旧结论一并纳入续跑。
        const legacyRecheckFallback = Boolean(
          effectivePrevRound?.recheck_stored === true
          && !Array.isArray(effectivePrevRound.failed_claim_keys)
          && effectivePrevRound.status === "failed",
        );
        const freshIdentities = new Set();
        const failedStored = [];
        for (const verdict of stored) {
          if (!verdict?.claim?.text) continue;
          const recovered = recover(verdict, contentId);
          const rawId = claimIdentity(verdict.claim);
          const recId = recovered ? claimIdentity(recovered) : null;
          const markedFailed = prevFailedKeys.has(rawId) || (recId !== null && prevFailedKeys.has(recId));
          const needsRetry = markedFailed
            || isTransientVerdict(verdict)
            || !settled(verdict)
            || (legacyRecheckFallback && !isCurrent(verdict));
          if (needsRetry) {
            failedStored.push(verdict);
            if (hasPreviousNonTransient(verdict)) {
              forceRetryIdentities.add(rawId);
              if (recId) forceRetryIdentities.add(recId);
            }
          } else {
            freshStored.push(verdict);
            freshIdentities.add(rawId);
            if (recId) freshIdentities.add(recId);
          }
        }
        const pendingEntries = pendingFor(contentId).filter((entry) => entry?.claim?.text && !freshIdentities.has(claimIdentity(entry.claim)));
        if (gate.status !== "eligible" && !override) {
          round.status = gate.status;
          base = { gate, gate_override: false, claims: [], degraded: false };
        } else {
          const prevExtractFailed = Array.isArray(prevRound?.errors)
            && prevRound.errors.some((e) => e === "extract_unavailable" || e === "plan_unavailable" || e === "pipeline_failed");
          const prevFatalError = Array.isArray(prevRound?.errors) && prevRound.errors.some((e) => !TRANSIENT.has(e));
          const sameInputAsPrev = Boolean(prevRound?.input_version) && prevRound.input_version === snapshot.input_version;
          const hasRecordedRetryTargets = prevFailedKeys.size > 0 || continuingRecheck;
          const needReextract = (!prevRound && failedStored.length === 0 && pendingEntries.length === 0)
            || failedStored.some((v) => !recover(v, contentId))
            || prevExtractFailed
            || (Boolean(prevRound) && !hasRecordedRetryTargets && (
              prevRound.status === "interrupted"
              || prevRound.deadline_exceeded === true
              || prevFatalError
              || !sameInputAsPrev
            ))
            || (failedStored.length === 0 && pendingEntries.length === 0 && freshStored.length === 0);
          const retryMeta = { title: item?.title ?? "", topics: Array.isArray(item?.topics) ? item.topics : [], value_notes: item?.value_notes ?? null };
          if (needReextract) {
            didExtract = true;
            base = await verify(contentId, snapshot, { overrideGate: options.overrideGate === true, profile, activeStrategy, unlimitedClaims: true, runCtx });
            if (isRunStopped(runCtx)) return { status: runCtx.cancelled ? "cancelled" : "reset" };
            round.gate_override = base.gate_override === true;
            round.coverage = base.coverage;
            round.basis = base.basis;
            round.selection = base.selection ?? null;
            round.extract_cached = base.cached === true;
            round.extract_truncated = base.truncated === true;
            round.extract_dropped = base.dropped ?? null;
            round.extract_raw_count = Number.isFinite(base.raw_count) ? base.raw_count : null;
            round.deferred = mergeDeferred(
              prevRounds.flatMap((r) => r.deferred ?? []),
              base.deferred ?? [],
            );
            if (round.deferred.length) saveRound(round, runCtx);
            const seenRetry = new Set();
            retryClaims = [];
            for (const entry of failedStored.map((v) => recover(v, contentId))) {
              if (!entry?.text) continue;
              const id = claimIdentity(entry);
              if (freshIdentities.has(id) || seenRetry.has(id)) continue;
              seenRetry.add(id);
              retryClaims.push({ ...entry, track: entry.track ?? classifyVerificationTrack(entry, retryMeta, now()) });
            }
            for (const claim of Array.isArray(base.claims) ? base.claims : []) {
              const id = claimIdentity(claim);
              if (!claim?.text || freshIdentities.has(id) || seenRetry.has(id)) continue;
              seenRetry.add(id);
              retryClaims.push(claim);
            }
          } else {
            const cov = typeof store.getCoverage === "function" ? store.getCoverage(contentId) : null;
            const duration = cov?.duration_s ?? item.duration_s ?? null;
            const intervals = cov?.intervals ?? [];
            const segments = mergeTranscriptTracks(snapshot?.segments ?? (typeof store.getSegments === "function" ? store.getSegments(contentId) : []));
            const covRatio = coverageRatio(intervals, duration);
            const coverage = {
              ratio: covRatio,
              watched_s: watchedSeconds(intervals),
              duration_s: duration,
              gaps: gaps(intervals, duration),
            };
            const basis = segments.length === 0 ? "metadata_only" : covRatio != null && covRatio < 0.9 ? "partial_transcript" : "transcript";
            round.coverage = coverage;
            round.basis = basis;
            round.deferred = Array.isArray(prevRound?.deferred) ? prevRound.deferred : [];
            const seenRetry = new Set();
            retryClaims = [];
            for (const entry of [...failedStored.map((v) => recover(v, contentId)), ...pendingEntries.map((v) => recover(v, contentId))]) {
              if (!entry?.text) continue;
              const id = claimIdentity(entry);
              if (freshIdentities.has(id) || seenRetry.has(id)) continue;
              seenRetry.add(id);
              retryClaims.push({ ...entry, track: entry.track ?? classifyVerificationTrack(entry, retryMeta, now()) });
            }
            base = { gate, gate_override: override, coverage, basis, claims: retryClaims, degraded: false, sameInputAsPrev };
          }
          round.claim_count = freshStored.length + retryClaims.length;
          const retryDeadlineMs = Math.min(retryDeadlineMaxMs, retryDeadlineBaseMs + retryClaims.length * retryDeadlinePerClaimMs);
          activeLimits = {
            ...limits,
            maxExternalRequestsPerRound: Infinity,
            maxModelCallsPerRound: Infinity,
            roundDeadlineMs: retryDeadlineMs,
          };
          if (activeStrategy === "agent") {
            budget = createBudget({ startedAt: now(), limits: activeLimits });
            runCtx.budget = budget;
          }
          timer = setTimeout(() => controller.abort(), Math.max(1000, retryDeadlineMs));
          if (timer && typeof timer.unref === "function") timer.unref();
        }
      } else {
        base = await verify(contentId, snapshot, { overrideGate: options.overrideGate === true, profile, activeStrategy, runCtx });
        if (isRunStopped(runCtx)) return { status: runCtx.cancelled ? "cancelled" : "reset" };
        round.gate_override = base.gate_override === true;
        round.coverage = base.coverage;
        round.basis = base.basis;
        round.claim_count = base.claims.length;
        round.selection = base.selection ?? null;
        round.extract_cached = base.cached === true;
        round.extract_truncated = base.truncated === true;
        round.extract_dropped = base.dropped ?? null;
        round.extract_raw_count = Number.isFinite(base.raw_count) ? base.raw_count : null;
        // 待解析记录有界累计：新输入排前面，同一句只留一条，超过上限就丢最旧的
        round.deferred = mergeDeferred(
          roundsFor(contentId).filter((r) => r.id !== round.id).flatMap((r) => r.deferred ?? []),
          base.deferred ?? [],
        );
        if (round.deferred.length) saveRound(round, runCtx); // 先落一次：歧义样本在轮次运行中就该看得见
      }

      if (base.gate.status !== "eligible" && base.gate_override !== true) round.status = base.gate.status;
      else if (base.degraded) { round.status = "failed"; round.errors.push(activeStrategy === "agent" ? "plan_unavailable" : "extract_unavailable"); }
      else {
        const claimQueue = mergeContinuations(retryFailed ? retryClaims : base.claims);
        // 轨道诊断（设计 §5.1）：本轮实际安排的断言分轨计数。
        round.tracks = claimQueue.reduce((acc, claim) => {
          if (claim?.track === "knowledge") acc.knowledge += 1;
          else acc.slot += 1;
          return acc;
        }, { slot: 0, knowledge: 0 });
        const sharedPool = [];
        const videoItem = store.getItem(contentId);
        const videoMeta = videoItem ? { title: videoItem.title ?? "", topics: videoItem.topics ?? [], value_notes: videoItem.value_notes ?? null } : null;
        if (retryFailed && freshStored.length) {
          for (const reusedVerdict of freshStored) {
            round.reused++;
            round.results.push(reusedVerdict);
            if (reusedVerdict?.claim) sharedPool.push({ claim: reusedVerdict.claim, verdict: reusedVerdict });
          }
        }
        const searchTimeoutMs = retryFailed ? retrySearchTimeoutMs : null;
        const deadlineAt = budget?.deadline_at ?? (retryFailed || recheckStored ? now() + activeLimits.roundDeadlineMs : null);
        const allowRateLimitWait = recheckStored || retryFailed;
        const unfinishedKeys = new Set(claimQueue.map((claim) => claimIdentity(claim)));
        const useLegacyParallel = activeStrategy === "legacy" && !bodyEnabled;
        if (useLegacyParallel) {
          // legacy 无正文补查路径：未命中缓存的断言采用有界并发度 2 流水线执行，
          // 让前一条的立场判断与下一条的检索/立场判断重叠，结果仍按原下标顺序确定性汇总。
          const outcomes = new Array(claimQueue.length);
          const toRun = [];
          for (const [index, claim] of claimQueue.entries()) {
            const claimId = claimIdentity(claim);
            const claimForce = options.force === true || forceRetryIdentities.has(claimId);
            const frozen = claimForce ? null : frozenVerdictFor(contentId, claim, activeStrategy, { force: false, sharedPool });
            if (frozen) {
              outcomes[index] = { kind: "reused", verdict: frozen, claimId };
            } else {
              toRun.push({ index, claim, claimId, claimForce });
            }
          }
          const CONCURRENCY = 2;
          let cursor = 0;
          const worker = async () => {
            while (cursor < toRun.length) {
              if (isRunStopped(runCtx)) break;
              if (controller.signal.aborted || (deadlineAt !== null && now() >= deadlineAt)) {
                round.deadline_exceeded = true;
                if (!round.errors.includes("deadline")) round.errors.push("deadline");
                break;
              }
              const current = toRun[cursor];
              cursor += 1;
              try {
                const verdict = await verifyClaim(
                  contentId,
                  current.claim,
                  { basis: base.basis, coverage: base.coverage, gateOverride: base.gate_override === true, bodyLedger: ledger, activeStrategy, planLimits: activeLimits, searchTimeoutMs, deadlineAt, allowRateLimitWait, sharedPool, force: current.claimForce, runCtx, videoMeta },
                  budget,
                  current.index,
                  controller.signal,
                  null,
                );
                if (!isRunStopped(runCtx)) outcomes[current.index] = { kind: "checked", verdict, claimId: current.claimId };
              } catch {
                if (!isRunStopped(runCtx)) outcomes[current.index] = { kind: "error", claimId: current.claimId };
              }
            }
          };
          const workerCount = Math.min(CONCURRENCY, toRun.length);
          if (workerCount > 0) await Promise.all(Array.from({ length: workerCount }, () => worker()));
          for (const outcome of outcomes) {
            if (!outcome) continue;
            if (outcome.kind === "reused") {
              round.reused++;
              round.results.push(outcome.verdict);
              unfinishedKeys.delete(outcome.claimId);
            } else if (outcome.kind === "checked") {
              round.checked++;
              round.results.push(outcome.verdict);
              if (isTransientVerdict(outcome.verdict)) round.errors.push(outcome.verdict.assessment_reason ?? outcome.verdict.reason);
              else unfinishedKeys.delete(outcome.claimId);
            } else if (outcome.kind === "error") {
              round.errors.push("claim_failed");
            }
          }
        } else {
          for (const [index, claim] of claimQueue.entries()) {
            if (isRunStopped(runCtx)) break;
            const claimId = claimIdentity(claim);
            const claimForce = options.force === true || forceRetryIdentities.has(claimId);
            if (!claimForce) {
              const frozen = frozenVerdictFor(contentId, claim, activeStrategy, { force: false, sharedPool });
              if (frozen) { round.reused++; round.results.push(frozen); unfinishedKeys.delete(claimId); continue; }
            }
            // 总期限到了就不再发起新请求：未跑完的断言如实记为未完成，不当作核验成功
            if ((budget && now() >= budget.deadline_at) || (deadlineAt !== null && now() >= deadlineAt) || controller.signal.aborted) {
              round.deadline_exceeded = true;
              if (!round.errors.includes("deadline")) round.errors.push("deadline");
              break;
            }
            // 同一条步骤对象可能被写两次（发起时 ok:null、完成时补结果）：按对象身份就地更新，不重复记
            const written = new Map();
            const onStep = (step) => {
              if (isRunStopped(runCtx)) return;
              const existing = written.get(step);
              if (existing) Object.assign(existing, step);
              else {
                const entry = { claim: index, ...step };
                written.set(step, entry);
                round.steps.push(entry);
              }
              saveRound(round, runCtx);
            };
            try {
              const verdict = await verifyClaim(contentId, claim, { basis: base.basis, coverage: base.coverage, gateOverride: base.gate_override === true, bodyLedger: ledger, activeStrategy, planLimits: activeLimits, searchTimeoutMs, deadlineAt, allowRateLimitWait, remainingClaims: claimQueue.length - index - 1, sharedPool, force: claimForce, runCtx, videoMeta }, budget, index, controller.signal, onStep);
              if (isRunStopped(runCtx)) break;
              round.checked++;
              round.results.push(verdict);
              if (isTransientVerdict(verdict)) round.errors.push(verdict.assessment_reason ?? verdict.reason);
              else unfinishedKeys.delete(claimId);
              const trace = verdict.search_notes;
              if (trace?.strategy === "agent") {
                round.gaps.push({ claim: index, gap: trace.gap ?? null, stop_reason: trace.stop_reason ?? null, queries: [...new Set((trace.steps ?? []).filter((s) => s.query).map((s) => s.query))] });
              }
            } catch {
              if (!isRunStopped(runCtx)) round.errors.push("claim_failed");
            }
          }
        }
        round.failed_claim_keys = [...unfinishedKeys];
        if (!isRunStopped(runCtx)) {
          round.status = (round.errors.length || round.failed_claim_keys.length) ? "failed" : round.claim_count ? "done" : "no_claims";
          releasePending(contentId, round.results, runCtx);
          // 输入确认与"候选已核验"分开计数：抽取成功（含空断言）即确认这一批新字幕已处理；
          // 模型失败/取消/未送出的片段不推进，未排上检索的候选仍留在 deferred 里（pending_budget）。
          if (!continuingRecheck && (!retryFailed && !recheckStored || didExtract || base.sameInputAsPrev) && ["done", "no_claims"].includes(round.status) && !base.degraded) {
            const accepted = new Set(Array.isArray(base.accepted_keys) ? base.accepted_keys : snapshot.fresh_input_keys);
            const confirmed = snapshot.fresh_input_keys.filter((key) => accepted.has(key));
            round.processed_input_keys = confirmed;
            if (confirmed.length && store.putVerifyProgress) {
              store.putVerifyProgress(contentId, { processed_keys: confirmed, policy_version: VERIFY.inputPolicyVersion, at: now() });
            }
          } else {
            round.processed_input_keys = [];
          }
        }
      }
    } catch {
      if (!isRunStopped(runCtx)) {
        round.status = "failed";
        round.errors.push("pipeline_failed");
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (activeRuns.get(contentId) === runCtx) activeRuns.delete(contentId);
      const cleanLimits = (obj) => obj ? {
        ...obj,
        maxExternalRequestsPerRound: Number.isFinite(obj.maxExternalRequestsPerRound) ? obj.maxExternalRequestsPerRound : null,
        maxModelCallsPerRound: Number.isFinite(obj.maxModelCallsPerRound) ? obj.maxModelCallsPerRound : null,
      } : null;
      if (runCtx.gen === resetGen) {
        if (runCtx.cancelled) round.status = "cancelled";
        const summary = budgetSummary(budget);
        round.requests = summary ? { ...summary, limits: cleanLimits(summary.limits) } : null;
        round.plan_limits = budget ? cleanLimits(budget.limits) : (retryFailed || recheckStored ? cleanLimits(activeLimits) : null);
        // 正文补查记账：触发原因、请求数、延迟、新增可用引文（试验期先如实记，不做结论）。
        round.body_fetch = ledger
          ? { enabled: true, policy_version: bodyFetch.evidencePolicyVersion, pages: ledger.pages, attempts: ledger.attempts, ok_pages: ledger.ok_pages, changed: ledger.changed, elapsed_ms: ledger.elapsed_ms, limit_pages: bodyFetch.maxPagesPerRound, limit_attempts: bodyFetch.maxAttemptsPerRound, items: ledger.items.slice(0, 12) }
          : { enabled: false };
        round.finished_at = now();
        round.elapsed_ms = Math.max(0, round.finished_at - round.at);
        round.search = searchStatus(search);
        saveRound(round, runCtx);
      }
    }
    if (runCtx.gen !== resetGen) return { status: "reset", verifications: [], rounds: 0 };
    return { ...peek(contentId), status: round.status };
  }

  function run(contentId, options = {}) {
    if (running.has(contentId)) return running.get(contentId);
    const job = runPipeline(contentId, options).finally(() => {
      if (running.get(contentId) === job) running.delete(contentId);
    });
    running.set(contentId, job);
    return job;
  }

  function cancel(contentId) {
    const entry = activeRuns.get(contentId);
    if (!entry) {
      return { content_id: contentId, cancelled: false, status: peek(contentId)?.status ?? "idle" };
    }
    entry.cancelled = true;
    try { entry.controller.abort(new Error("cancelled")); } catch {}
    activeRuns.delete(contentId);
    running.delete(contentId);
    entry.round.status = "cancelled";
    entry.round.finished_at = now();
    entry.round.elapsed_ms = Math.max(0, entry.round.finished_at - entry.round.at);
    saveRound(entry.round, entry);
    return { content_id: contentId, cancelled: true, status: "cancelled" };
  }

  function cancelAll() {
    const ids = [...activeRuns.keys()];
    return ids.map((id) => cancel(id));
  }

  function reset() {
    resetGen += 1;
    for (const entry of activeRuns.values()) {
      try { entry.controller.abort(new Error("reset")); } catch {}
    }
    activeRuns.clear();
    running.clear();
    memoryRounds.clear();
  }

  async function start(contentId, options = {}) {
    if (running.has(contentId)) return { status: "running" };
    const profile = currentProfile();
    if (!searchUsable()) return noteSearchUnavailable(contentId, options, profile, strategyFor(profile));
    const sched = scheduleFor(profile);
    const activeStrategy = strategyFor(profile);
    const rounds = roundsFor(contentId);
    const last = rounds.at(-1);
    // 视频播放结束收尾核验（设计 §E2）：仅 auto 轮次生效；绕过冷却、放宽新字数门槛、覆盖率兜底。
    const endedRequest = options.trigger === "auto" && options.ended === true;
    if (options.trigger === "auto") {
      const coverage = store.getCoverage?.(contentId);
      const threshold = Math.max(sched.min_seconds, Math.min(sched.max_seconds, (coverage?.duration_s || 150) * sched.fraction));
      const coverageOk = endedRequest && coverageRatio(coverage?.intervals ?? [], coverage?.duration_s || null) >= VERIFY.endedMinCoverageRatio;
      if (watchedSeconds(coverage?.intervals ?? []) < threshold && !coverageOk) return { status: "waiting", reason: "need_watch" };
      // 防滥用：同一 content_id 24 小时内最多允许 1 次 ended 收尾轮次。
      if (endedRequest && rounds.some((r) => r?.ended === true && Number.isFinite(r.at) && now() - r.at < 86400000)) {
        return { status: "waiting", reason: "ended_used" };
      }
      const recent = rounds.filter((r) => r && r.trigger === "auto"
        && !["search_unavailable", "pending", "not_applicable", "cancelled"].includes(r.status)
        && Number.isFinite(r.at) && now() - r.at < 86400000);
      if (recent.length >= sched.auto_daily_limit) return { status: "waiting", reason: "auto_daily_limit" };
      if (!endedRequest && last && now() - last.at < sched.cooldown_ms) return { status: "waiting", reason: "cooldown" };
      if (endedRequest) {
        const nowSnapshot = inputSnapshot(contentId);
        const pendingCount = pendingFor(contentId).length;
        // 没有未处理新字幕（且没有待办候选）时直接返回上一轮状态，绝不重复跑。
        if (nowSnapshot.new_chars === 0 && !pendingCount) return { status: last?.status ?? "idle" };
        // 有待办候选需要补核时不因尾段字数少而卡住；否则按放宽后的 endedMinNewChars 把关。
        if (nowSnapshot.new_chars < VERIFY.endedMinNewChars && !pendingCount) return { status: "waiting", reason: "need_new_text" };
      } else if (last && inputSnapshot(contentId).new_chars < sched.min_new_chars) {
        return { status: "waiting", reason: "need_new_text" };
      }
    }
    const retryFailed = options.retryFailed === true && !options.force && options.trigger !== "auto";
    const storedNow = storedFor(contentId);
    if (!options.force && !retryFailed && last && ["done", "no_claims"].includes(last.status)
      && !inputSnapshot(contentId).new_chars && !pendingFor(contentId).length
      && storedNow.every((v) => settled(v))
      && (storedNow.length > 0 || now() - last.at < ttlMs)) return { status: last.status };
    run(contentId, options).catch(() => log("[verifier] run failed"));
    return { status: "running" };
  }

  return { verify, peek, run, start, cancel, cancelAll, reset, isRunning: (contentId) => running.has(contentId), getSettings };
}

function searchStatus(search) {
  if (!search || typeof search.status !== "function") return { mode: "disabled" };
  const st = search.status();
  const out = { mode: st.mode, provider: st.provider, reason: st.reason ?? null, budget: st.budget };
  if (Array.isArray(st.providers)) out.providers = st.providers.map((p) => ({ provider: p.provider, mode: p.mode, reason: p.reason ?? null, budget: p.budget, blocked: p.blocked ?? null }));
  return out;
}
