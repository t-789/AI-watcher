import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { registrableDomain } from "../../server/search.js";
import { VERIFY } from "../../core/constants.js";
import { mergeTranscriptTracks } from "../../core/transcript-window.js";
import { makePassages, validateClaims, selectSources, validateRelations, aggregate, validateCards, reviewedCards,
  diagnoseCardFailure, validateOverview, reviewedOverview, short, titleSearchQuery, rankReferences } from "./core.js";
import { LIMITS, THRESHOLDS, POLICY_VERSION, FEEDBACK, AUTO } from "./config.js";
import { ROLES, chooseRoles, preliminaryNotes } from "./roles.js";
import { rankRelated } from "./related.js";
import { validateEvents, eventsFromClaims, knownVideoFacts, alreadyInVideo, validateContext, summarizeContext,
  expertSources, viewpointQuery, validateViewpoints } from "./events.js";
import { automaticDecision, buildFallback, headlineTopics, readingQuestions } from "./automatic.js";
import { watchedSeconds } from "../../core/coverage.js";

const hash = (s) => createHash("sha256").update(JSON.stringify(s)).digest("hex");
const clone = (s) => structuredClone(s);
const HEADLINE_ID = "headline:";
const MODEL_ERRORS = {
  model_auth_failed: "模型身份验证失败，请在桌面端检查服务连接或重新登录。",
  model_account_disabled: "中转账号已停用，请联系管理员。",
  model_forbidden: "当前账号没有模型访问权限，请检查服务连接。",
  model_quota_exhausted: "模型额度或中转积分已用完，请在桌面端查看用量。",
  model_rate_limited: "模型请求过于频繁，请稍后重试。",
  model_disabled: "模型尚未配置，请在桌面端检查服务连接。",
  model_timeout: "模型响应超时，可稍后重试。",
  model_unavailable: "模型服务暂不可用，请稍后重试。",
};
const EXPERT_NOTICES = {
  deadline: "模型分析超过时限，暂未完成该视角解读，可稍后重试。",
  insufficient_evidence_for_role: "现有公开资料不足以支撑该视角的可靠解读，可切换其他视角或补充字幕后再试。",
  no_verified_cards: "已生成并复核该视角解读，但可用依据未通过核验，暂保留初步解读；可切换视角或重试。",
};
function describeExpertFailure(record) {
  if (record?.expert_status !== "degraded" || record.expert_cards?.length) {
    return { expert_failure_kind: null, expert_notice: null };
  }
  const codes = record.reason_codes ?? [];
  const modelCode = codes.find((code) => Object.hasOwn(MODEL_ERRORS, code));
  if (modelCode) return { expert_failure_kind: "model_error", expert_notice: MODEL_ERRORS[modelCode] };
  if (codes.includes("deadline")) return { expert_failure_kind: "model_error", expert_notice: EXPERT_NOTICES.deadline };
  if (codes.includes("insufficient_evidence_for_role")) {
    return { expert_failure_kind: "insufficient_evidence", expert_notice: EXPERT_NOTICES.insufficient_evidence_for_role };
  }
  if (codes.includes("no_verified_cards")) {
    return { expert_failure_kind: "insufficient_evidence", expert_notice: EXPERT_NOTICES.no_verified_cards };
  }
  return { expert_failure_kind: "model_error", expert_notice: "暂未能完成该视角解读，可稍后重试。" };
}
const SEARCH_UNAVAILABLE = {
  no_api_key: "已初步识别主题。检索服务未配置，可在「服务连接」查看。",
  search_disabled: "已初步识别主题。联网检索未启用，暂不提供外部资料。",
  auth_failed: "已初步识别主题。检索凭据未通过验证，可在「服务连接」查看。",
  budget_exhausted: "已初步识别主题。已达本地检索额度，暂不提供外部资料。",
  quota_exhausted: "已初步识别主题。检索服务额度不足，暂不提供外部资料。",
  rate_limited: "已初步识别主题。检索服务暂时限流。",
};
export function createPerspectives({ store, ai, search = null, now = Date.now, limits = {} }) {
  const config = { ...LIMITS, ...limits }, running = new Map(), searchSnapshots = new Map();
  let generation = 0;
  function snapshot(id) {
    const item = store.getItem(id);
    if (!item) throw new Error("not_found");
    const segments = mergeTranscriptTracks(store.getSegments(id) ?? []);
    const window = makePassages(segments);
    const input = { title: short(item.title, 120), desc: short(item.desc, 300), ...window };
    const asrSegments = segments.filter((s) => s?.source === "asr").length;
    const ccSegments = segments.length - asrSegments;
    const transcript = {
      segments: segments.length,
      chars: segments.reduce((sum, s) => sum + (typeof s?.text === "string" ? s.text.length : 0), 0),
      has_asr: asrSegments > 0,
      asr_segments: asrSegments,
      cc_segments: ccSegments,
    };
    const topics = headlineTopics(short(item.title, 240));
    const eventOptions = topics.length > 1 ? topics.map((title) => ({ id: HEADLINE_ID + hash(title).slice(0, 20), title })) : [];
    return { item, input, transcript, eventOptions, input_hash: hash([POLICY_VERSION, VERIFY.sourcePolicyVersion, input, eventOptions]) };
  }
  function save(r, epoch) {
    if (generation !== epoch) return;
    r.updated_at = now(); r.result_version += 1;
    store.putPerspectiveRun(r);
  }
  const cacheKeyFor = (contentId, requestedEventId) => requestedEventId ? contentId + "|event:" + requestedEventId : contentId;
  function filterValidRoleCache(expertCache) {
    const out = {};
    if (!expertCache || typeof expertCache !== "object") return out;
    for (const [roleId, entry] of Object.entries(expertCache)) {
      if (entry?.card && entry.version === ROLES[roleId]?.version) out[roleId] = clone(entry);
    }
    return out;
  }
  function readValidSuccessCache(contentId, requestedEventId, expectedTitle = null) {
    const cached = store.getPerspectiveSuccessCache?.(cacheKeyFor(contentId, requestedEventId));
    if (!cached || cached.policy_version !== POLICY_VERSION || cached.source_policy_version !== VERIFY.sourcePolicyVersion) return null;
    if (expectedTitle && cached.observed?.title && cached.observed.title !== expectedTitle) return null;
    const out = clone(cached);
    out.expert_cache = filterValidRoleCache(out.expert_cache);
    out.expert_cards = (out.expert_cards ?? []).filter((card) => Boolean(card?.role_id && out.expert_cache[card.role_id]));
    if (out.last_role_id && !out.expert_cache[out.last_role_id]) {
      out.last_role_id = out.expert_cards[0]?.role_id ?? Object.keys(out.expert_cache)[0] ?? null;
    }
    const hasUseful = Boolean(out.context?.length || out.overview?.length || out.expert_cards.length || Object.keys(out.expert_cache).length);
    return hasUseful ? out : null;
  }
  function persistSuccessCache(r, epoch) {
    if (generation !== epoch || typeof store.putPerspectiveSuccessCache !== "function") return;
    const hasCoreSuccess = r.core_status === "done" && (Boolean(r.context?.length) || (Boolean(r.event) && Boolean(r.references?.length)));
    const hasOverviewSuccess = Array.isArray(r.overview) && r.overview.length > 0;
    const hasExpertSuccess = r.expert_status === "done" && Array.isArray(r.expert_cards) && r.expert_cards.length > 0;
    if (!hasCoreSuccess && !hasOverviewSuccess && !hasExpertSuccess) return;
    const key = cacheKeyFor(r.content_id, r.requested_event_id);
    const rawPrev = store.getPerspectiveSuccessCache?.(key);
    const prev = rawPrev && rawPrev.policy_version === POLICY_VERSION
      && rawPrev.source_policy_version === VERIFY.sourcePolicyVersion
      && (!r.observed?.title || !rawPrev.observed?.title || rawPrev.observed.title === r.observed.title)
      ? rawPrev : null;
    const sameEvent = !prev?.event || !r.event || prev.event.id === r.event.id;
    const nextExpertCache = sameEvent ? filterValidRoleCache(prev?.expert_cache) : {};
    let nextExpertCards = sameEvent
      ? (prev?.expert_cards ?? []).filter((card) => Boolean(card?.role_id && nextExpertCache[card.role_id]))
      : [];
    let lastRoleId = sameEvent && prev?.last_role_id && nextExpertCache[prev.last_role_id] ? prev.last_role_id : null;
    const nextRoleVersions = sameEvent ? { ...(prev?.role_versions ?? {}) } : {};
    if (hasExpertSuccess) {
      for (const card of r.expert_cards) {
        const version = ROLES[card.role_id]?.version;
        if (!version) continue;
        nextExpertCache[card.role_id] = {
          card: clone(card),
          version,
          checked_at: now(),
          evidence: clone(r.evidence ?? []),
          references: clone(r.references ?? []),
        };
        nextRoleVersions[card.role_id] = version;
      }
      nextExpertCards = clone(r.expert_cards);
      lastRoleId = r.expert_cards[0].role_id;
    }
    const coreSource = hasCoreSuccess ? r : (prev ?? r);
    const keepPrevOverview = !hasOverviewSuccess && sameEvent && Boolean(prev?.overview?.length);
    const next = {
      content_id: r.content_id,
      requested_event_id: r.requested_event_id ?? null,
      policy_version: POLICY_VERSION,
      source_policy_version: VERIFY.sourcePolicyVersion,
      run_id: coreSource.run_id,
      checked_at: coreSource.checked_at ?? prev?.checked_at ?? now(),
      cached_at: now(),
      stale: true,
      event: clone(coreSource.event ?? null),
      context: clone(coreSource.context ?? []),
      evidence: clone(coreSource.evidence ?? []),
      references: clone(coreSource.references ?? []),
      observed: clone(coreSource.observed ?? null),
      coverage: clone(coreSource.coverage ?? null),
      claim: clone(coreSource.claim ?? null),
      viewpoints: clone(coreSource.viewpoints ?? []),
      viewpoint_status: coreSource.viewpoint_status ?? "not_applicable",
      summary: coreSource.summary ?? null,
      assessment: coreSource.assessment ?? null,
      overview: hasOverviewSuccess ? clone(r.overview) : (keepPrevOverview ? clone(prev.overview) : []),
      overview_evidence: hasOverviewSuccess ? clone(r.evidence ?? []) : (keepPrevOverview ? clone(prev.overview_evidence ?? prev.evidence ?? []) : []),
      overview_references: hasOverviewSuccess ? clone(r.references ?? []) : (keepPrevOverview ? clone(prev.overview_references ?? prev.references ?? []) : []),
      expert_cache: nextExpertCache,
      expert_cards: nextExpertCards,
      last_role_id: lastRoleId,
      role_versions: nextRoleVersions,
    };
    store.putPerspectiveSuccessCache(key, r.content_id, next, now());
  }
  function peek(id, snapshotRecord = null) {
    const snap = snapshot(id), role = chooseRoles(snap.item.topics, [], snap.input.title)[0];
    const extra = { roles: roleList(), recommended_role: role, auto_policy: { first_watch_s: AUTO.firstWatchS },
      transcript: snap.transcript,
      fallback: buildFallback(snap.input, role, watchedSeconds(store.getCoverage(id)?.intervals || []), snap.eventOptions) };
    const history = store.getPerspectiveRuns(id);
    const current = snapshotRecord ?? running.get(id)?.record ?? history[0];
    if (!current) {
      const successCache = readValidSuccessCache(id, null, snap.input.title);
      return { status: "idle", assessment: null, ...extra, cached_result: successCache };
    }
    const r = clone(current);
    const currentCard = (card) => r.role_versions?.[card.role_id] === ROLES[card.role_id]?.version;
    if (r.expert_cards?.length && !r.expert_cards.every(currentCard)) {
      r.expert_cards = [];
      r.expert_status = "idle";
    }
    if (["running", "queued"].includes(r.status) && !running.has(id)) r.status = "interrupted";
    r.stale = r.policy_version !== POLICY_VERSION || r.input_hash !== snap.input_hash || now() - (r.checked_at ?? r.updated_at) >= config.cacheMs;
    if (r.stale && r.assessment === "limited_scope") r.summary = "这是基于此前片段的分析，可更新后查看。";
    if (!r.context?.length) {
      // 旧资料只作展示，不进入本轮证据；合集、指定事件和普通视频不能相互回填。
      const candidates = history.filter((v) => v.run_id !== r.run_id && v.policy_version === POLICY_VERSION
        && v.source_policy_version === VERIFY.sourcePolicyVersion && v.observed?.title === r.observed?.title
        && (r.requested_event_id ? v.requested_event_id === r.requested_event_id : !v.requested_event_id)
        && (r.event ? v.event?.id === r.event.id : !snap.eventOptions.length || r.requested_event_id)
        && v.checked_at != null && now() >= v.checked_at && now() - v.checked_at < config.cacheMs);
      const previous = candidates.find((v) => v.core_status === "done" && v.context?.length)
        ?? candidates.find((v) => v.references?.length && (!r.references?.length || v.expert_cards?.length));
      if (previous) r.previous_result = { event: previous.event, context: previous.context, evidence: previous.evidence, overview: previous.overview,
        observed: previous.observed, coverage: previous.coverage, stale: true, claim: previous.claim, viewpoints: previous.viewpoints,
        viewpoint_status: previous.viewpoint_status,
        expert_cache: previous.expert_cache, references: previous.references,
        expert_cards: previous.expert_cards?.filter(card => previous.role_versions?.[card.role_id] === ROLES[card.role_id]?.version),
        run_id: previous.run_id, checked_at: previous.checked_at };
    }
    const displayed = r.previous_result ?? r;
    if (displayed.stale) {
      let changed = false;
      for (const c of displayed.context || []) {
        if (c.novelty === "new" && alreadyInVideo(c.text, snap.input.passages)) { c.novelty = "covered"; changed = true; }
      }
      displayed.viewpoints = displayed.viewpoints?.filter((v) => !alreadyInVideo(v.quote, snap.input.passages));
      if (changed && displayed === r && r.core_status === "done") r.summary = summarizeContext(r.context).summary;
    }
    const cited = expertSources(displayed, { excerptsOnly: true });
    const references = r.references?.length ? r.references : displayed.references ?? [];
    const noteSource = cited[0] ?? references.find(s => s.tier <= 3) ?? displayed.evidence?.find(s => s.tier <= 3);
    const notes = noteSource ? { ...preliminaryNotes } : null;
    if (notes && /草案|拟议|征求意见|协商/.test(noteSource.snippet)) {
      notes.law_policy = "这段材料涉及拟议或协商环节。仅凭这一环节不能认定规则已经生效，适用范围还要看正式文本和生效日期。";
    }
    if (notes && /补贴|减免|优惠/.test(noteSource.snippet)) {
      notes.economics = "补贴或减免可能改变费用承担方。比较整体成本时，还需计入资金来源和优惠结束后的支出。";
    }
    const modelError = r.reason_codes?.find(code => Object.hasOwn(MODEL_ERRORS, code));
    const { expert_failure_kind, expert_notice } = describeExpertFailure(r);
    const cachedResult = readValidSuccessCache(id, r.requested_event_id, r.observed?.title);
    return { ...r, ...extra, cached_result: cachedResult, model_notice: modelError ? MODEL_ERRORS[modelError] : null,
      expert_failure_kind, expert_notice,
      expert_available: canExpert(r), expert_notes: notes, note_source_id: noteSource?.source_id };
  }
  function referenceSources(r) {
    // 同一网页只放一份摘要；事件对照过的原句另保留归属，不能将整页升级为事件证据。
    const unique = new Map();
    for (const source of [...(r.references ?? []), ...(r.evidence ?? [])]) {
      if (source.tier <= 3 && !unique.has(source.url)) unique.set(source.url, source);
    }
    return [...unique.values()];
  }
  function canExpert(r) {
    return Boolean(r?.checked_at != null && r.policy_version === POLICY_VERSION && r.source_policy_version === VERIFY.sourcePolicyVersion
      && now() >= r.checked_at && now() - r.checked_at < config.cacheMs && ai.mode !== "degraded"
      && (expertSources(r, { excerptsOnly: true }).length || referenceSources(r).length));
  }
  function roleList() { return Object.entries(ROLES).map(([id, r]) => ({ id, title: r.title, version: r.version, questions: readingQuestions(id) })); }
  function start(id, options = {}) {
    const consumer = options.consumer_id ?? "manual";
    if (running.has(id)) { running.get(id).consumers.add(consumer); return clone(running.get(id).record); }
    if (running.size >= config.maxConcurrent) throw new Error("busy");
    const snap = snapshot(id), experts = options.scope === "experts";
    const roles = chooseRoles(snap.item.topics, options.role_ids, snap.input.title + " " + snap.input.passages.map((p) => p.text).join(" ")).slice(0, 1);
    const roleVersions = Object.fromEntries(roles.map((id) => [id, ROLES[id].version]));
    let r;
    if (experts) {
      const base = store.getPerspectiveRun(options.run_id);
      if (!base || base.content_id !== id || base.policy_version !== POLICY_VERSION || !canExpert(base)
        || now() - base.checked_at >= config.cacheMs) throw new Error("core_required");
      if (!options.force && base.expert_cards?.length && JSON.stringify(base.role_ids) === JSON.stringify(roles)
        && JSON.stringify(base.role_versions) === JSON.stringify(roleVersions)) return clone(base);
      const cachedRole = base.expert_cache?.[roles[0]];
      if (!options.force && cachedRole?.version === roleVersions[roles[0]] && now() - cachedRole.checked_at < config.cacheMs) {
        r = clone(base); r.role_ids = roles; r.role_versions = roleVersions; r.expert_cards = [cachedRole.card]; r.expert_status = "done";
        r.status = "done"; r.stage = "finished"; save(r, generation); return { ...clone(r), cached: true };
      }
      r = clone(base); r.role_ids = roles; r.role_versions = roleVersions; r.expert_cards = []; r.expert_status = "running";
    } else {
      if (!options.force) {
        const hit = store.getPerspectiveRuns(id).find((r) => (options.event_id ? r.event?.id === options.event_id || r.requested_event_id === options.event_id : !r.requested_event_id)
          && (!options.claim_id || r.claim?.id === options.claim_id) && r.input_hash === snap.input_hash && r.policy_version === POLICY_VERSION);
        if (hit?.core_status === "done" && now() - hit.checked_at >= 0 && now() - hit.checked_at < (hit.eligibility !== "eligible"
          || hit.coverage?.search_complete === false || ["insufficient_evidence", "insufficient_context"].includes(hit.assessment) ? 120000 : config.cacheMs)) {
          if (options.with_expert && canExpert(hit) && (hit.expert_status === "idle" || hit.role_ids?.[0] !== roles[0]
            || hit.role_versions?.[roles[0]] !== roleVersions[roles[0]])) {
            return start(id, { ...options, scope: "experts", run_id: hit.run_id, role_ids: roles });
          }
          return { ...clone(hit), transcript: snap.transcript, cached: true };
        }
      }
      r = { run_id: randomUUID(), content_id: id, input_hash: snap.input_hash, policy_version: POLICY_VERSION,
        status: "running", core_status: "running", expert_status: "idle", eligibility: "unknown", assessment: null,
        stage: "precheck", summary: "正在识别事件与议题…", event: null, events: [], context: [], coverage: null, open_questions: [],
        claim: null, claims: [], angles: [], video_facts: [], viewpoints: [], viewpoint_status: "not_applicable",
        evidence: [], references: [], overview: [], expert_cards: [], expert_cache: {},
        related_picks: [], reason_codes: [], thresholds_used: THRESHOLDS, role_ids: roles, role_versions: roleVersions,
        source_policy_version: VERIFY.sourcePolicyVersion, model: ai.model ?? null,
        requested_event_id: options.event_id ?? null,
        evidence_basis: "search_snippet",
        observed: {
          ...snap.input,
          has_asr: snap.transcript.has_asr,
          asr_segments: snap.transcript.asr_segments,
          cc_segments: snap.transcript.cc_segments,
        },
        checked_at: null, result_version: 0,
        requests: { model: 0, model_calls: 0, search: 0 }, created_at: now(), updated_at: now() };
    }
    r.status = "running"; r.stage = experts ? "experts" : "precheck"; r.reason_codes = []; r.trigger = options.trigger === "auto" ? "auto" : "manual";
    const ctrl = new AbortController(), epoch = generation;
    const job = { record: r, ctrl, epoch, consumers: new Set([consumer]), event_id: options.event_id, claim_id: options.claim_id,
      started: performance.now() };
    let expertPhase = experts;
    let timer = setTimeout(() => ctrl.abort(new Error("deadline")), experts ? config.expertsMs : config.coreMs);
    running.set(id, job); save(r, epoch);
    job.promise = execute(job, snap, experts).then(async () => {
      if (!experts && options.with_expert && canExpert(r)) {
        ctrl.signal.throwIfAborted(); clearTimeout(timer); expertPhase = true;
        r.core_elapsed_ms = r.elapsed_ms; job.started = performance.now(); r.status = "running"; r.expert_status = "running";
        timer = setTimeout(() => ctrl.abort(new Error("deadline")), config.expertsMs); save(r, epoch);
        await execute(job, snap, true);
      }
    }).catch((e) => {
      const known = [...Object.keys(MODEL_ERRORS), "search_disabled", "invalid_extraction", "invalid_assessment"];
      const reason = ctrl.signal.aborted ? ctrl.signal.reason?.message === "deadline" ? "deadline" : "cancelled" : known.includes(e?.message) ? e.message : "unavailable";
      r.reason_codes = [reason];
      r.status = reason === "cancelled" ? "cancelled" : r.core_status === "done" ? "partial" : "degraded";
      if (!expertPhase) {
        r.core_status = "degraded";
        r.summary = r.context.length ? "已保留部分补充资料，分析暂未完成。" : reason === "deadline" ? "补充资料暂未整理完成，可以稍后再试。" : reason === "model_disabled" ? "分析服务尚未配置，暂时无法联网分析。" : reason === "search_disabled" ? "检索服务尚未启用，暂时无法查找依据。" : reason === "cancelled" ? "分析已取消。" : "暂时无法完成分析，可以稍后再试。";
        if (r.stage === "extract" && reason !== "cancelled") r.summary = "事件识别暂未完成。";
        if (r.references.length && reason !== "cancelled") r.checked_at = now();
        if (Object.hasOwn(MODEL_ERRORS, reason)) {
          r.summary = MODEL_ERRORS[reason] + (r.references.length ? "已保留相关资料。" : "");
        } else if (r.references.length && reason !== "cancelled") r.summary = "已找到相关资料，事件对照暂未完成。";
        else if (r.event && !r.context.length && reason !== "cancelled") r.summary = SEARCH_UNAVAILABLE[reason]
          || "已初步识别主题，外部资料尚未整理完成。";
      }
      else r.expert_status = "degraded";
      r.elapsed_ms = Math.round(performance.now() - job.started);
      r.stage = "finished"; save(r, epoch);
    }).finally(() => { clearTimeout(timer); if (running.get(id) === job) running.delete(id); });
    return clone(r);
  }
  async function execute(job, snap, experts) {
    const { record: r, ctrl, epoch } = job, signal = ctrl.signal;
    const step = (stage) => { signal.throwIfAborted(); r.stage = stage; save(r, epoch); };
    async function model(stage, input) {
      signal.throwIfAborted(); r.requests.model_calls = (r.requests.model_calls ?? 0) + 1;
      const out = await abortable(ai.perspective(stage, input, { signal, roles: r.role_ids, onRequest: () => { r.requests.model += 1; } }), signal);
      signal.throwIfAborted();
      if (out.degraded || !out.value) throw new Error(Object.hasOwn(MODEL_ERRORS, out.reason) ? out.reason : "model_unavailable");
      return out.value;
    }
    const finish = (status = "done") => {
      signal.throwIfAborted(); r.status = status; r.stage = "finished";
      r.elapsed_ms = Math.round(performance.now() - job.started); save(r, epoch);
    };
    if (experts) {
      step("experts");
      const matched = expertSources(r, { excerptsOnly: true });
      const event = r.event;
      const related = referenceSources(r).map(({ source_id, title, snippet, tier, site, published_at }) =>
        ({ source_id, title, snippet, tier, site, published_at, status: "reference_only" }));
      const pack = { topic: r.observed.title, write_overview: !r.overview?.length,
        event: event && { entity: event.entity, action: event.action, qualifiers: event.qualifiers,
          anchors: event.anchors, input_basis: event.input_basis },
        passages: r.observed.passages.map(({ id, text }) => ({ id, text })),
        video_facts: (r.video_facts ?? []).filter(f => !r.observed.passages.some(p => p.text.includes(f.quote)))
          .map(({ quote, attitude }) => ({ quote, attitude })),
        reference_scope: matched.length ? "matched_event" : "title_only",
        sources: [...matched, ...related],
        references: (r.references ?? []).filter((s) => !(s.tier > 3)).map(({ source_id, title, site, tier }) => ({ source_id, title, site, tier })) };
      const applyAcceptedCards = (accepted) => accepted.map(card => {
        const matchedFact = card.facts.some(f => f.evidence.some(e => matched.some(s =>
          s.source_id === e.source_id && s.snippet.includes(e.quote))));
        return { ...card, reference_scope: matchedFact ? "matched_event" : "title_only" };
      });
      async function runExpertPass(packForPass, { revisionStage = false } = {}) {
        if (revisionStage) step("revise");
        const raw = await model("experts", packForPass);
        const cards = validateCards(raw, r.role_ids, packForPass.sources).filter((c) => c.evaluation);
        const overview = packForPass.write_overview ? validateOverview(raw, packForPass.sources) : [];
        if (!cards.length && !overview.length) return { raw, cards, reviewed: null, acceptedCards: [] };
        step("review");
        const reviewed = await model("review", { ...packForPass, cards, overview });
        if (overview.length && !r.overview?.length) r.overview = reviewedOverview(overview, reviewed);
        return { raw, cards, reviewed, acceptedCards: reviewedCards(cards, reviewed) };
      }
      const first = await runExpertPass({ ...pack, roles: r.role_ids });
      let finalPass = first;
      if (!first.acceptedCards.length) {
        const diag = diagnoseCardFailure(first.raw, r.role_ids, pack.sources, first.cards, first.reviewed);
        if (diag.hasDraft && diag.issues.length) {
          const revisionPack = {
            ...pack,
            write_overview: !r.overview?.length,
            roles: r.role_ids,
            revision: { attempt: 1, issues: diag.issues, previous_card: diag.previousCard },
          };
          finalPass = await runExpertPass(revisionPack, { revisionStage: true });
        }
      }
      if (finalPass.acceptedCards.length) {
        r.expert_cards = applyAcceptedCards(finalPass.acceptedCards);
        r.expert_cache ??= {};
        for (const card of r.expert_cards) r.expert_cache[card.role_id] = { card, version: ROLES[card.role_id].version, checked_at: now() };
        r.expert_status = "done";
        finish("done");
        persistSuccessCache(r, epoch);
        return;
      }
      r.expert_status = "degraded";
      const explicitEmpty = Array.isArray(finalPass.raw?.cards) && finalPass.raw.cards.length === 0;
      r.reason_codes = [explicitEmpty ? "insufficient_evidence_for_role" : "no_verified_cards"];
      finish("partial");
      if (r.overview?.length) persistSuccessCache(r, epoch);
      return;
    }
    r.related_picks = rankRelated(snap.item, store.getItems(), store.getExposures(), store.getActions());
    const scopedHeadline = job.event_id?.startsWith(HEADLINE_ID);
    const headline = scopedHeadline ? snap.eventOptions.find((e) => e.id === job.event_id) : null;
    if (scopedHeadline && !headline) {
      r.eligibility = "needs_context"; r.assessment = "insufficient_context"; r.reason_codes = ["headline_changed"];
      r.summary = "这条标题线索已变更，请重新选择。"; r.core_status = "done"; r.checked_at = now(); return finish();
    }
    if (!snap.input.passages.length && !snap.input.title && !snap.input.desc) {
      r.eligibility = "needs_context"; r.assessment = "insufficient_context";
      r.summary = "还没有可定位事件的材料，打开字幕并继续观看后可再试。"; r.core_status = "done"; r.checked_at = now(); return finish();
    }
    const history = store.getPerspectiveRuns(r.content_id).filter((v) => v.run_id !== r.run_id && v.policy_version === POLICY_VERSION
      && v.core_status === "done" && v.event);
    if (headline) r.observed = { title: headline.title, desc: "", passages: [], gaps: false, truncated: false, has_asr: false, asr_segments: 0, cc_segments: 0 };
    const roundup = !headline && snap.eventOptions.length > 0;
    const titleQuery = !roundup && (!job.event_id || headline) ? titleSearchQuery(r.observed.title) : "";
    const results = [], fetched = new Map();
    let referenceTopic = titleQuery;
    async function lookup(query, { preview = false } = {}) {
      signal.throwIfAborted();
      if (fetched.has(query)) return fetched.get(query);
      const hit = search.mode !== "disabled" && searchSnapshots.get(query);
      const age = hit ? now() - hit.at : Infinity;
      let response;
      if (hit && age >= 0 && age < (hit.results.length ? config.cacheMs : 120000)) {
        response = { results: hit.results };
      } else {
        const remaining = config.maxRequests - r.requests.search;
        if (remaining <= 0) return { reason: "round_search_limit" };
        const lookupSignal = preview ? AbortSignal.any([signal, AbortSignal.timeout(config.titleSearchMs)]) : signal;
        let out;
        try {
          out = await abortable(search.search(query, { signal: lookupSignal, maxRequests: preview ? 1 : remaining,
            maxCacheAgeMs: config.cacheMs, isolationKey: r.run_id, feature: "perspectives" }), lookupSignal);
        } catch (error) {
          if (signal.aborted) throw error;
          // 请求可能已发出但未返回计数，仍占用一个检索名额。
          r.requests.search += 1;
          response = { reason: preview ? "title_search_unavailable" : "search_unavailable" };
          fetched.set(query, response);
          return response;
        }
        signal.throwIfAborted();
        r.requests.search += out.notes?.requests ?? (out.notes?.from_cache ? 0 : 1);
        const fetchedAt = out.notes?.fetched_at;
        if (!out.ok || !Number.isFinite(fetchedAt) || now() < fetchedAt || now() - fetchedAt >= config.cacheMs) {
          response = { reason: out.notes?.reason ?? "stale_evidence" };
        } else {
          response = { results: out.results };
          searchSnapshots.delete(query);
          searchSnapshots.set(query, { at: fetchedAt, results: out.results });
          if (searchSnapshots.size > config.maxSearchSnapshots) searchSnapshots.delete(searchSnapshots.keys().next().value);
        }
      }
      fetched.set(query, response);
      if (response.results) {
        results.push(...response.results.map((item) => ({ ...item, from_title: preview })));
        const titleUrls = new Set(results.filter((item) => item.from_title).map((item) => item.url));
        r.references = rankReferences(results, referenceTopic).map((item) => ({ ...item, from_title: titleUrls.has(item.url),
          source_id: "ref-" + hash(item.url).slice(0, 16) }));
        save(r, epoch);
      }
      return response;
    }
    step("extract");
    const preview = titleQuery && search && search.mode !== "disabled"
      ? lookup(titleQuery, { preview: true }).catch(() => null) : null;
    const recentEvents = (roundup || headline ? [] : history[0]?.events || []).filter((e) => e.action)
      .map(({ entity, action, kind, qualifiers }) => ({ entity, action, kind, qualifiers }));
    const modelObserved = {
      title: r.observed.title,
      desc: r.observed.desc,
      passages: r.observed.passages,
      gaps: r.observed.gaps,
      truncated: r.observed.truncated,
    };
    const extractInput = roundup ? { ...modelObserved, passages: modelObserved.passages.slice(-1), roundup: true }
      : recentEvents.length ? { ...modelObserved, recent_events: recentEvents } : modelObserved;
    let raw;
    try {
      if (ai.mode === "degraded") throw new Error("model_disabled");
      if (typeof ai.perspective !== "function") throw new Error("model_unavailable");
      raw = await model("extract", extractInput);
    } catch (error) {
      await preview;
      throw error;
    }
    if (!Array.isArray(raw.events) && !Array.isArray(raw.claims)) {
      await preview;
      throw new Error("invalid_extraction");
    }
    r.claims = validateClaims(raw, extractInput.passages);
    const extracted = validateEvents(raw, extractInput);
    r.events = extracted.length || Array.isArray(raw.video_facts) ? extracted : eventsFromClaims(r.claims, extractInput);
    r.event = r.events.find((e) => !job.event_id || headline || e.id === job.event_id) ?? null;
    if (!r.event) {
      await preview;
      const none = !roundup && !job.event_id && !raw.events?.length && !raw.claims?.length && ["no_event", "no_claim"].includes(raw.reason);
      r.eligibility = none ? "not_applicable" : "needs_context"; r.assessment = none ? null : "insufficient_context";
      if (!none) r.reason_codes = [headline ? "headline_unresolved" : roundup ? "roundup_unresolved" : "event_unresolved"];
      r.summary = r.references.length ? "已找到标题相关资料，暂未定位到可对照的具体事件。"
        : none ? "当前材料没有需要补充的具体事件或议题。"
        : headline ? "这条标题暂未定位到具体事件。"
          : roundup ? "还没定位到当前片段的事件，可从标题中选一条分析。" : "暂未定位到具体事件。";
      r.core_status = "done"; r.checked_at = now(); return finish();
    }
    const event = r.event;
    const previous = headline ? null : history.find((v) => v.event.id === event.id);
    r.video_facts = knownVideoFacts(raw, extractInput, previous?.video_facts, event, r.events.length > 1);
    const candidates = [...r.claims, ...(previous?.claim ? [previous.claim] : [])];
    r.claim = candidates.find((c) => c.attitude === "endorsed" && c.entity === event.entity && (!job.claim_id || c.id === job.claim_id)
      && (!event.action || r.events.filter((e) => e.entity === event.entity).length === 1 || c.quote.includes(event.action))) ?? null;
    const c = r.claim;
    r.next_action = c?.type === "factual" ? "verify" : null;
    r.eligibility = "eligible"; step("search");
    if (!search) throw new Error("search_disabled");
    const previewOutcome = await preview;
    // 标题预览也是本轮检索的一部分；它失败时最终 coverage 不能还写成“完整”。
    let complete = !(previewOutcome && !previewOutcome.results);
    // 标题来源先用于浏览，事件对照只使用事件定向查询的结果。
    referenceTopic = event.entity + " " + event.action;
    const eventResults = [];
    const viewQuery = viewpointQuery(event, c);
    if (viewQuery) r.viewpoint_status = "unavailable";
    const eventQueries = new Set([event.queries[0], ...(viewQuery ? [viewQuery] : []), ...event.queries.slice(1, 2)].filter(Boolean));
    if (r.requests.search >= 1 && viewQuery && event.queries[1] !== viewQuery) eventQueries.delete(event.queries[1]);
    for (const query of eventQueries) {
      let out;
      try {
        signal.throwIfAborted();
        out = await lookup(query);
      } catch (error) {
        if (signal.aborted) {
          // 总期限在后续查询上到达时，前面已经返回的来源也必须留下可回看的链接，
          // 不能等循环全部结束才写 evidence 而把第一份资料丢掉。
          r.evidence = selectSources(eventResults, { quote: event.anchors.map((a) => a.quote).join("\n"), entity: event.entity }, registrableDomain);
          if (r.evidence.length) {
            Object.assign(r, summarizeContext([], { complete: false }));
            r.checked_at = now();
          }
        }
        throw error;
      }
      if (!out.results) {
        complete = false;
        r.reason_codes.push(out.reason);
        if (Object.hasOwn(SEARCH_UNAVAILABLE, out.reason)) break;
        continue;
      }
      if (query === viewQuery) r.viewpoint_status = "complete";
      eventResults.push(...out.results);
    }
    r.evidence = selectSources(eventResults, { quote: event.anchors.map((a) => a.quote).join("\n"), entity: event.entity }, registrableDomain);
    if (!r.evidence.length) {
      Object.assign(r, summarizeContext([], { complete }));
      if (!complete) r.summary = SEARCH_UNAVAILABLE[r.reason_codes.at(-1)] || "已初步识别主题，但联网检索未完成。";
      r.core_status = complete ? "done" : "degraded"; r.checked_at = now(); return finish(complete ? "done" : "degraded");
    }
    step("assess");
    const observed = { passages: r.observed.passages, facts: r.video_facts, truncated: r.observed.truncated, gaps: r.observed.gaps };
    const sources = r.evidence.map(({ source_id, site, tier, title, snippet, interested, published_at }) =>
      ({ source_id, site, tier, title, snippet, interested, published_at }));
    const relationRaw = await model("assess", { event, claim: c, sources, observed, viewpoint_requested: Boolean(viewQuery) });
    if (!Array.isArray(relationRaw.context)) throw new Error("invalid_assessment");
    r.context = validateContext(relationRaw, event, r.evidence, observed);
    r.viewpoints = validateViewpoints(relationRaw, event, c, r.evidence, observed);
    Object.assign(r, summarizeContext(r.context, { complete }));
    // 局限提示是可选附加结果；作者归属/关系不明，不影响已核对的事件补充资料。
    const relations = c ? validateRelations(relationRaw, c, r.evidence) : [];
    r.claim_assessment = c ? aggregate(c, relations, r.evidence, { complete: complete && r.evidence.every((s) => relations.some((v) => v.source_id === s.source_id)),
      contextGaps: snap.input.gaps || snap.input.truncated }) : null;
    r.angles = r.claim_assessment?.angles ?? [];
    r.relations = relations; r.core_status = r.context.length || complete ? "done" : "degraded"; r.checked_at = now();
    finish(complete ? "done" : "partial");
    if (r.core_status === "done") persistSuccessCache(r, epoch);
  }
  function auto(id, activity = {}, options = {}) {
    const snap = snapshot(id), latest = running.get(id)?.record ?? store.getPerspectiveRuns(id)[0];
    const previous = store.getPerspectiveAuto(id) ?? {};
    const pieces = [...new Set(snap.input.passages.flatMap((p) => p.text.split("\n")))];
    const observation = { keys: pieces.map((text) => ({ key: hash(text), chars: text.length })),
      chars: pieces.reduce((sum, text) => sum + text.length, 0), hasTitle: snap.input.title.length >= 6, titleHash: hash([snap.input.title, snap.input.desc]) };
    const watchedS = Math.max(0, Math.min(Number(activity.watched_s) || 0, watchedSeconds(store.getCoverage(id)?.intervals || [])));
    const decision = automaticDecision({ previous, observation, inputHash: snap.input_hash, watchedS,
      foreground: activity.foreground === true, latest, busy: running.has(id), searchReady: Boolean(search && search.mode !== "disabled"), now: now() });
    if (decision.state === "running") {
      if (options.consumer_id) running.get(id).consumers.add(options.consumer_id);
      return { ...peek(id), automatic: decision };
    }
    // 模型超时不靠重复提交同一快照恢复；有增量再按原退避策略判断。
    if (decision.state === "ready" && latest?.reason_codes?.some(code => Object.hasOwn(MODEL_ERRORS, code)
        && !["model_unavailable", "model_disabled"].includes(code)) &&
        (latest.input_hash === snap.input_hash || now() - latest.updated_at < AUTO.failureBackoffMs)) {
      return { ...peek(id), automatic: { ...decision, state: "waiting_new_material" } };
    }
    if (ai.mode === "degraded" && (!search || search.mode === "disabled" || snap.eventOptions.length || !titleSearchQuery(snap.input.title))) {
      return { ...peek(id), automatic: { ...decision, state: "model_disabled" } };
    }
    if (decision.state !== "ready") return { ...peek(id), automatic: decision };
    const record = start(id, { trigger: "auto", with_expert: true, role_ids: options.role_id ? [options.role_id] : undefined, consumer_id: options.consumer_id });
    if (!record.cached) store.putPerspectiveAuto({ content_id: id, input_hash: snap.input_hash, title_hash: observation.titleHash,
      keys: [...new Set([...(previous.keys || []), ...observation.keys.map((s) => s.key)])].slice(-200),
      attempts: [...(previous.attempts || []).filter((t) => now() - t < AUTO.windowMs), now()], updated_at: now() });
    return { ...peek(id), automatic: { ...decision, state: record.cached ? "waiting_new_material" : "running", scheduled: !record.cached } };
  }
  function cancel(id, runId, consumer = "manual") {
    const job = running.get(id);
    const match = job && (!runId || runId === job.record.run_id) && job.consumers.delete(consumer);
    if (match && !job.consumers.size) job.ctrl.abort(new Error("cancelled"));
    return { cancelled: Boolean(match) };
  }
  function reset() {
    for (const job of running.values()) {
      job.record.status = "cancelled"; job.record.stage = "finished"; job.record.reason_codes = ["cancelled"];
      if (job.record.core_status !== "done") job.record.summary = "分析已取消。";
      save(job.record, generation); job.ctrl.abort(new Error("cancelled"));
    }
    generation += 1; running.clear(); searchSnapshots.clear();
  }
  function feedback(id, body) {
    const r = store.getPerspectiveRun(body.run_id);
    if (!r || r.content_id !== id || !FEEDBACK.includes(body.kind)) return false;
    if (body.role_id && !r.expert_cards.some((c) => c.role_id === body.role_id)) return false;
    store.addPerspectiveFeedback({ id: randomUUID(), content_id: id, run_id: r.run_id, kind: body.kind, role_id: body.role_id ?? null, at: now() });
    return true;
  }
  return { start, auto, peek, cancel, reset, feedback, wait: (id) => running.get(id)?.promise ?? Promise.resolve(), roleList };
}
// 限制等待时间；真实网络取消由 ai/search 出口处理，后台在途任务仍自行释放名额。
function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
