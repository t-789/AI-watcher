import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { registrableDomain } from "../../server/search.js";
import { VERIFY } from "../../core/constants.js";
import { makePassages, validateClaims, selectSources, validateRelations, aggregate, validateCards, reviewedCards, short } from "./core.js";
import { LIMITS, THRESHOLDS, POLICY_VERSION, FEEDBACK, AUTO } from "./config.js";
import { ROLES, chooseRoles } from "./roles.js";
import { rankRelated } from "./related.js";
import { validateEvents, eventsFromClaims, knownVideoFacts, alreadyInVideo, validateContext, summarizeContext,
  expertSources, viewpointQuery, validateViewpoints } from "./events.js";
import { automaticDecision, buildFallback, headlineTopics, readingQuestions } from "./automatic.js";
import { watchedSeconds } from "../../core/coverage.js";

const hash = (s) => createHash("sha256").update(JSON.stringify(s)).digest("hex");
const clone = (s) => structuredClone(s);
const HEADLINE_ID = "headline:";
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
    const window = makePassages(store.getSegments(id));
    const input = { title: short(item.title, 120), desc: short(item.desc, 300), ...window };
    const topics = headlineTopics(short(item.title, 240));
    const eventOptions = topics.length > 1 ? topics.map((title) => ({ id: HEADLINE_ID + hash(title).slice(0, 20), title })) : [];
    return { item, input, eventOptions, input_hash: hash([POLICY_VERSION, VERIFY.sourcePolicyVersion, input, eventOptions]) };
  }
  function save(r, epoch) {
    if (generation !== epoch) return;
    r.updated_at = now(); r.result_version += 1;
    store.putPerspectiveRun(r);
  }
  function peek(id) {
    const snap = snapshot(id), role = chooseRoles(snap.item.topics, [], snap.input.title)[0];
    const extra = { roles: roleList(), recommended_role: role, auto_policy: { first_watch_s: AUTO.firstWatchS },
      fallback: buildFallback(snap.input, role, watchedSeconds(store.getCoverage(id)?.intervals || []), snap.eventOptions) };
    const current = running.get(id)?.record ?? store.getPerspectiveRuns(id)[0];
    if (!current) return { status: "idle", assessment: null, ...extra };
    const r = clone(current);
    if (["running", "queued"].includes(r.status) && !running.has(id)) r.status = "interrupted";
    r.stale = r.policy_version !== POLICY_VERSION || r.input_hash !== snap.input_hash || now() - (r.checked_at ?? r.updated_at) >= config.cacheMs;
    if (r.stale && r.assessment === "limited_scope") r.summary = "这是基于此前片段的分析，可更新后查看。";
    if (!r.context?.length) {
      const previous = store.getPerspectiveRuns(id).find((v) => v.run_id !== r.run_id && v.policy_version === POLICY_VERSION
        && (!r.requested_event_id?.startsWith(HEADLINE_ID) || v.requested_event_id === r.requested_event_id)
        && (!r.event || v.event?.id === r.event.id)
        && v.core_status === "done" && v.context?.length && now() - v.checked_at < config.cacheMs);
      if (previous) r.previous_result = { event: previous.event, context: previous.context, evidence: previous.evidence,
        observed: previous.observed, coverage: previous.coverage, stale: true, claim: previous.claim, viewpoints: previous.viewpoints,
        viewpoint_status: previous.viewpoint_status,
        expert_cache: previous.expert_cache, expert_cards: previous.expert_cards, run_id: previous.run_id, checked_at: previous.checked_at };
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
    return { ...r, ...extra };
  }
  function canExpert(r) { return r?.core_status === "done" && r.context?.some((c) => c.status !== "general_context") && expertSources(r).length > 0; }
  function roleList() { return Object.entries(ROLES).map(([id, r]) => ({ id, title: r.title, version: r.version, questions: readingQuestions(id) })); }
  function start(id, options = {}) {
    const consumer = options.consumer_id ?? "manual";
    if (running.has(id)) { running.get(id).consumers.add(consumer); return clone(running.get(id).record); }
    if (running.size >= 2) throw new Error("busy");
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
          if (options.with_expert && canExpert(hit) && hit.expert_status === "idle") return start(id, { ...options, scope: "experts", run_id: hit.run_id });
          return { ...clone(hit), cached: true };
        }
      }
      r = { run_id: randomUUID(), content_id: id, input_hash: snap.input_hash, policy_version: POLICY_VERSION,
        status: "running", core_status: "running", expert_status: "idle", eligibility: "unknown", assessment: null,
        stage: "precheck", summary: "正在识别事件与议题…", event: null, events: [], context: [], coverage: null, open_questions: [],
        claim: null, claims: [], angles: [], video_facts: [], viewpoints: [], viewpoint_status: "not_applicable",
        evidence: [], expert_cards: [], expert_cache: {},
        related_picks: [], reason_codes: [], thresholds_used: THRESHOLDS, role_ids: roles, role_versions: roleVersions,
        source_policy_version: VERIFY.sourcePolicyVersion, model: ai.model ?? null,
        requested_event_id: options.event_id ?? null,
        evidence_basis: "search_snippet", observed: snap.input, checked_at: null, result_version: 0,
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
      const known = ["model_disabled", "model_unavailable", "search_disabled", "invalid_extraction", "invalid_assessment"];
      const reason = ctrl.signal.aborted ? ctrl.signal.reason?.message === "deadline" ? "deadline" : "cancelled" : known.includes(e?.message) ? e.message : "unavailable";
      r.reason_codes = [reason];
      r.status = reason === "cancelled" ? "cancelled" : r.core_status === "done" ? "partial" : "degraded";
      if (!expertPhase) {
        r.core_status = "degraded";
        r.summary = r.context.length ? "已保留部分补充资料，分析暂未完成。" : reason === "deadline" ? "补充资料暂未整理完成，可以稍后再试。" : reason === "model_disabled" ? "分析服务尚未配置，暂时无法联网分析。" : reason === "search_disabled" ? "检索服务尚未启用，暂时无法查找依据。" : reason === "cancelled" ? "分析已取消。" : "暂时无法完成分析，可以稍后再试。";
        if (r.stage === "extract" && reason !== "cancelled") r.summary = reason === "deadline"
          ? "事件识别超时，尚未开始检索。" : "分析服务未能定位事件，尚未开始检索。";
        if (r.event && !r.context.length && reason !== "cancelled") r.summary = SEARCH_UNAVAILABLE[reason]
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
      if (out.degraded || !out.value) throw new Error("model_unavailable");
      return out.value;
    }
    const finish = (status = "done") => {
      signal.throwIfAborted(); r.status = status; r.stage = "finished";
      r.elapsed_ms = Math.round(performance.now() - job.started); save(r, epoch);
    };
    if (experts) {
      step("experts");
      const pack = { event: r.event, context: r.context, coverage: r.coverage, claim: r.claim, sources: expertSources(r, { excerptsOnly: true }) };
      const raw = await model("experts", { ...pack, roles: r.role_ids });
      const cards = validateCards(raw, r.role_ids, pack.sources).filter((c) => c.evaluation);
      if (cards.length) {
        step("review");
        const reviewed = await model("review", { ...pack, cards });
        r.expert_cards = reviewedCards(cards, reviewed);
        r.expert_cache ??= {};
        for (const card of r.expert_cards) r.expert_cache[card.role_id] = { card, version: ROLES[card.role_id].version, checked_at: now() };
      }
      r.expert_status = r.expert_cards.length ? "done" : "degraded";
      if (!r.expert_cards.length) r.reason_codes = ["no_verified_cards"];
      return finish(r.expert_cards.length ? "done" : "partial");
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
    if (ai.mode === "degraded") throw new Error("model_disabled");
    if (typeof ai.perspective !== "function") throw new Error("model_unavailable");
    step("extract");
    const history = store.getPerspectiveRuns(r.content_id).filter((v) => v.run_id !== r.run_id && v.policy_version === POLICY_VERSION
      && v.core_status === "done" && v.event);
    if (headline) r.observed = { title: headline.title, desc: "", passages: [], gaps: false, truncated: false };
    const roundup = !headline && snap.eventOptions.length > 0;
    const recentEvents = (roundup || headline ? [] : history[0]?.events || []).filter((e) => e.action)
      .map(({ entity, action, kind, qualifiers }) => ({ entity, action, kind, qualifiers }));
    const extractInput = roundup ? { ...r.observed, passages: r.observed.passages.slice(-1), roundup: true }
      : recentEvents.length ? { ...r.observed, recent_events: recentEvents } : r.observed;
    const raw = await model("extract", extractInput);
    if (!Array.isArray(raw.events) && !Array.isArray(raw.claims)) throw new Error("invalid_extraction");
    r.claims = validateClaims(raw, extractInput.passages);
    const extracted = validateEvents(raw, extractInput);
    r.events = extracted.length || Array.isArray(raw.video_facts) ? extracted : eventsFromClaims(r.claims, extractInput);
    r.event = r.events.find((e) => !job.event_id || headline || e.id === job.event_id) ?? null;
    if (!r.event) {
      const none = !roundup && !job.event_id && !raw.events?.length && !raw.claims?.length && ["no_event", "no_claim"].includes(raw.reason);
      r.eligibility = none ? "not_applicable" : "needs_context"; r.assessment = none ? null : "insufficient_context";
      if (!none) r.reason_codes = [headline ? "headline_unresolved" : roundup ? "roundup_unresolved" : "event_unresolved"];
      r.summary = none ? "当前材料没有需要补充的具体事件或议题。"
        : headline ? "这条标题未能定位到具体事件，暂未开始检索。"
          : roundup ? "还没定位到当前片段的事件，可从标题中选一条分析。" : "暂未定位到具体事件，尚未开始检索。";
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
    const results = []; let complete = true;
    const viewQuery = viewpointQuery(event, c);
    if (viewQuery) r.viewpoint_status = "unavailable";
    for (const query of [...event.queries.slice(0, 2), ...(viewQuery ? [viewQuery] : [])]) {
      signal.throwIfAborted();
      const isViewQuery = query === viewQuery;
      const hit = search.mode !== "disabled" && searchSnapshots.get(query);
      const age = hit ? now() - hit.at : Infinity;
      if (hit && age >= 0 && age < (hit.results.length ? config.cacheMs : 120000)) {
        if (isViewQuery) r.viewpoint_status = "complete";
        results.push(...hit.results);
        continue;
      }
      const remaining = config.maxRequests - r.requests.search;
      if (remaining <= 0) { complete = false; continue; }
      const out = await abortable(search.search(query, { signal, maxRequests: remaining, maxCacheAgeMs: config.cacheMs, isolationKey: r.run_id, feature: "perspectives" }), signal);
      signal.throwIfAborted();
      r.requests.search += out.notes?.requests ?? (out.notes?.from_cache ? 0 : 1);
      const fetchedAt = out.notes?.fetched_at;
      if (!out.ok || !Number.isFinite(fetchedAt) || now() < fetchedAt || now() - fetchedAt >= config.cacheMs) {
        complete = false;
        const reason = out.notes?.reason ?? "stale_evidence";
        r.reason_codes.push(reason);
        if (Object.hasOwn(SEARCH_UNAVAILABLE, reason)) break;
        continue;
      }
      if (isViewQuery) r.viewpoint_status = "complete";
      searchSnapshots.delete(query);
      searchSnapshots.set(query, { at: fetchedAt, results: out.results });
      if (searchSnapshots.size > config.maxSearchSnapshots) searchSnapshots.delete(searchSnapshots.keys().next().value);
      results.push(...out.results);
    }
    r.evidence = selectSources(results, { quote: event.anchors.map((a) => a.quote).join("\n"), entity: event.entity }, registrableDomain);
    if (!r.evidence.length) {
      Object.assign(r, summarizeContext([], { complete }));
      if (!complete) r.summary = SEARCH_UNAVAILABLE[r.reason_codes.at(-1)] || "已初步识别主题，但联网检索未完成。";
      r.core_status = complete ? "done" : "degraded"; r.checked_at = now(); return finish(complete ? "done" : "degraded");
    }
    step("assess");
    const observed = { passages: r.observed.passages, facts: r.video_facts, truncated: r.observed.truncated, gaps: r.observed.gaps };
    const relationRaw = await model("assess", { event, claim: c, sources: r.evidence, observed, viewpoint_requested: Boolean(viewQuery) });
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
    if (ai.mode === "degraded") return { ...peek(id), automatic: { ...decision, state: "model_disabled" } };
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
