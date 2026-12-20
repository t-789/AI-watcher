import { createHash, randomUUID } from "node:crypto";
import { canonicalizeUrl as videoUrl } from "../adapters/bilibili/extract.js";
import { captureSummary, diagnosticReport } from "./diagnostics.js";
// TOPICS 是契约 §1 冻结的表（数据，不是行为模块）；store / labeler / analyze / clock 全部走 deps 注入。
import { TOPICS, CONTRACT_VALUES, normaliseTopics, clipText } from "./ai.js";
import { mergeIntervals } from "../core/coverage.js";
import { classifyRecommendations } from "../core/recommend-fit.js";
import { isPrimaryRecommendationExposure } from "./primary-exposure.js";
import { SEARCH, TOPIC_LABELS, TRANSCRIPT, VERIFY_MODES, VERIFY_PROFILES } from "../core/constants.js";
import {
  beijingDayKey,
  MAX_SEARCH_DAILY_BUDGET,
  parseSearchDailyBudget,
  recentBeijingDays,
  USAGE_TIMEZONE,
} from "./usage-store.js";

const MAX_WHY_CHARS = 40; // 与 ai.js 的 reasons 同口径

const PLATFORM = "bilibili";
const PAGE_CONTEXTS = new Set(["home", "search", "video_related"]);
const ACTION_TYPES = new Set(["open", "watch", "like", "coin", "favorite", "search", "scroll_past"]);
const INTENT_MODES = new Set(["relax", "learn_event", "skill", "exam", "cure"]);
const BODY_LIMIT = 1024 * 1024;
const MAX_DESC_CHARS = 800;
const MAX_COMMENTS = 8;
const MAX_TAGS = 12;
const MAX_EXCLUSIONS = 20;
const MAX_WINDOW_DAYS = 30;

// 追踪参数一律抹掉：同一视频从首页/搜索/分享/移动端进来必须归并到同一个 canonical_key。
const TRACKING_PARAM = /^(spm|spm_id_from|spm_id_from_.*|vd_source|from|from_source|from_spmid|from_.*|share_source|share_medium|share_plat|share_session_id|share_tag|share_times|share_from|unique_k|bbid|buvid|buvid3|seid|msource|csource|launch_id|timestamp|ts|t|utm_.*|pvid|broadcast_type|is_avoided_params)$/i;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createApp(deps = {}) {
  const store = deps.store;
  if (!store) throw new TypeError("createApp requires deps.store");
  const labeler = deps.labeler ?? nullLabeler();
  const analyze = typeof deps.analyze === "function" ? deps.analyze : null;
  const clock = deps.clock ?? { now: () => Date.now() };
  const parseGoal = typeof deps.parseGoal === "function" ? deps.parseGoal : null;
  // 目标结构化优先走模型（契约：自然语言目标 + 意图模式 → 主题权重），失败/无 key 再退回关键词兜底。
  const structureGoal = typeof deps.structureGoal === "function" ? deps.structureGoal : null;
  // 「放松」是正当目标：模型/关键词都可能把这块丢掉，所以最后统一走一遍确定性兜底。
  const applyRelaxIntent = typeof deps.applyRelaxIntent === "function" ? deps.applyRelaxIntent : null;
  // 凭据配置状态（非秘密）：是否配了 Key、能不能解开。用于抽屉顶部提示与悬浮球灰态。
  // 只读库里的配置行与最近一次读取的可用状态，不在轮询路径上解密。
  const credentialStatus = typeof deps.credentialStatus === "function" ? deps.credentialStatus : null;
  const port = deps.port ?? CONTRACT_VALUES.PORT;
  const version = deps.version ?? CONTRACT_VALUES.SCHEMA_VERSION;
  const profileId = deps.profileId ?? CONTRACT_VALUES.PROFILE_ID;
  const windowDays = deps.windowDays ?? CONTRACT_VALUES.WINDOW_DAYS;

  // visit 计数器只用于区分"同一页面会话内重复上报"和"重新加载/换页"：
  // 同一 session+page_context+url 视为同一次访问，曝光 id 因此稳定 → 重复上报自动去重。
  const visits = new Map();
  const state = { paused: readPaused(store) };
  // 播放状态按标签页隔离：后台 B 站标签页的心跳（暂停/不可见）不能覆盖正在播放的视频。
  const playbackStates = new Map();
  const PLAYBACK_STATE_TTL_MS = 6000;
  let extensionLastSeenAt = null;
  let goalAnalysis = null;
  let goalAttempt = 0;

  function noteExtensionSeen() {
    extensionLastSeenAt = new Date(clock.now()).toISOString();
  }

  function visitSeqFor(sessionId, pageContext, rawUrl, explicit) {
    if (Number.isInteger(explicit) && explicit > 0) return explicit;
    const key = sessionId + "|" + pageContext;
    const canonical = canonicalizeUrl(rawUrl);
    const entry = visits.get(key);
    if (!entry) {
      visits.set(key, { seq: 1, url: canonical });
      evictVisits();
      return 1;
    }
    if (canonical && entry.url && canonical !== entry.url) {
      entry.seq += 1;
      entry.url = canonical;
    } else if (canonical && !entry.url) {
      entry.url = canonical;
    }
    return entry.seq;
  }

  function evictVisits() {
    while (visits.size > 2000) {
      const oldest = visits.keys().next().value;
      visits.delete(oldest);
    }
  }

  async function handleStatus(req, res) {
    const summary = safeStats(store);
    const ai = safeLabelerStatus(labeler);
    const now = clock.now();
    const runtime = typeof deps.runtimeStatus === "function" ? deps.runtimeStatus() : null;
    const asr = typeof deps.asrStatus === "function" ? deps.asrStatus() : null;
    const rawAvailability = typeof deps.aiAvailability === "function"
      ? deps.aiAvailability()
      : (deps.ai?.availability ?? null);
    const availability = normalizeAiAvailability(rawAvailability);
    sendJSON(res, 200, {
      ok: true,
      version,
      port,
      data_mode: summary.data_mode ?? "empty",
      window: { days: windowDays, start: now - windowDays * 86400000, end: now },
      counts: {
        items: summary.counts?.items ?? 0,
        exposures: summary.counts?.exposures ?? 0,
        actions: summary.counts?.actions ?? 0,
      },
      ai: {
        mode: ai.mode ?? "off",
        cached: ai.cached ?? 0,
        cache_hits: ai.cache_hits ?? ai.cached ?? 0,
        requests: ai.requests ?? 0,
        // pending = 排队 + 在飞（既有字段名保留，语义修正为"还没标完的条数"）
        pending: ai.pending ?? 0,
        queued: ai.queued ?? 0,
        // 缺配置时的用户提示依据（不是密钥本身）：missing/locked/configured/disabled
        credentials: safeCredentialStatus(credentialStatus),
        inflight: ai.inflight ?? 0,
        labeled: ai.labeled ?? 0,
        unlabeled: ai.unlabeled ?? 0,
        narrative_cached: Boolean(ai.narrative_cached),
        model: ai.model ?? null,
        availability,
      },
      paused: state.paused,
      // 检索状态与当日额度：只看不改。provider=null 表示没配检索。
      search: typeof deps.search?.status === "function" ? deps.search.status() : null,
      extension_last_seen_at: extensionLastSeenAt,
      managed_by_app: runtime?.managed_by_app === true,
      runtime_mode: runtime?.runtime_mode ?? "local_credentials",
      ...(asr && typeof asr === "object" ? { asr } : {}),
    });
  }

  async function handleIngest(req, res) {
    const body = await readJSON(req);
    if (state.paused) return sendJSON(res, 200, {
      ok: true, paused: true, accepted: { exposures: 0, actions: 0 }, deduped: { exposures: 0, actions: 0 }, new_items: 0,
    });
    const sessionId = requireString(body.session_id, "session_id");
    const pageContext = String(body.page_context ?? "");
    if (!PAGE_CONTEXTS.has(pageContext)) throw new HttpError(400, "BAD_REQUEST", "page_context 必须是 home|search|video_related");
    const observedAt = Number.isFinite(body.observed_at) ? body.observed_at : clock.now();
    const origin = asOrigin(body.origin);
    const visitSeq = visitSeqFor(sessionId, pageContext, body.url, body.visit_seq);

    const accepted = { exposures: 0, actions: 0 };
    const deduped = { exposures: 0, actions: 0 };
    const freshById = new Map();
    const relabelById = new Map();
    const pushFresh = (item) => {
      if (item && item.content_id && !freshById.has(item.content_id)) freshById.set(item.content_id, item);
    };
    const pushRelabel = (item) => {
      if (item && item.content_id && !relabelById.has(item.content_id)) relabelById.set(item.content_id, item);
    };
    let newItemCount = 0;

    const cards = Array.isArray(body.cards) ? body.cards : [];
    cards.forEach((card, index) => {
      const observation = observationFor(card, { origin, at: observedAt });
      if (!observation) return;
      const { content_id, created } = store.ensureItemForObservation(observation);
      if (created) {
        newItemCount += 1;
        pushFresh(observation);
      } else {
        const existing = store.getItem(content_id);
        if (existing && (existing.annotation?.status ?? "pending") === "pending") pushFresh(existing);
      }
      const exposure = {
        exposure_id: exposureIdFor(sessionId, content_id, pageContext, visitSeq),
        profile_id: profileId,
        session_id: sessionId,
        content_id,
        exposed_at: observedAt,
        page_context: pageContext,
        observable_rank: Number.isFinite(card?.rank) ? card.rank : index + 1,
        origin,
      };
      if (store.addExposure(exposure)) accepted.exposures += 1;
      else deduped.exposures += 1;
    });

    // page 只是内容元信息补全（简介/热评用于打标），不计曝光：曝光口径是"推荐输出里被刷到"。
    if (body.page && typeof body.page === "object") {
      const observation = observationFor(body.page, { origin, at: observedAt });
      if (observation) {
        const { content_id, created } = store.ensureItemForObservation(observation);
        if (created) {
          newItemCount += 1;
          pushFresh(observation);
        } else {
          const existing = store.getItem(content_id);
          if (existing && (existing.annotation?.status ?? "pending") === "pending") pushFresh(existing);
          // 首页卡片先标过 unknown，随后视频页补来简介/标签：旧状态不是 pending，但这是新的分类证据，
          // 必须显式重标，否则简介和标签永远进不了 topics。
          else if (existing && existing.annotation?.status === "unknown" && (observation.desc || observation.tags.length)) pushRelabel(existing);
        }
        const pageRawUrl = (typeof body.url === "string" && canonicalizeUrl(body.url) === observation.canonical_key)
          ? body.url
          : (typeof body.page.url === "string" ? body.page.url : "");
        const partKey = canonicalizePartUrl(pageRawUrl);
        if (partKey && partKey !== observation.canonical_key) {
          const partId = contentIdFor(PLATFORM, partKey);
          const partRes = ensurePartItemFromBv(partId, partKey, pageRawUrl, content_id, observation);
          if (partRes.created) newItemCount += 1;
          if (partRes.item && (partRes.item.annotation?.status ?? "pending") === "pending") pushFresh(partRes.item);
        }
      }
    }

    for (const rawAction of Array.isArray(body.actions) ? body.actions : []) {
      if (!rawAction || typeof rawAction !== "object") continue;
      const actionType = String(rawAction.action_type ?? "");
      if (!ACTION_TYPES.has(actionType)) continue;
      const at = Number.isFinite(rawAction.at) ? rawAction.at : observedAt;
      let contentId = null;
      let canonicalKey = null;
      if (typeof rawAction.url === "string" && rawAction.url.trim()) {
        canonicalKey = canonicalizeUrl(rawAction.url);
        const observation = observationFor({ title: rawAction.title, url: rawAction.url }, { origin, at });
        if (observation) {
          const { created } = store.ensureItemForObservation(observation);
          if (created) {
            newItemCount += 1;
            pushFresh(observation);
          } else {
            const existing = store.getItem(observation.content_id);
            if (existing && (existing.annotation?.status ?? "pending") === "pending") pushFresh(existing);
          }
          contentId = observation.content_id;
        }
      }
      if (actionType !== "search" && !contentId) continue;
      const action = {
        action_id: sha1([sessionId, actionType, at, canonicalKey ?? rawAction.title ?? ""].join("|")),
        profile_id: profileId,
        session_id: sessionId,
        exposure_id: null,
        content_id: contentId,
        topic_id: null,
        action_type: actionType,
        occurred_at: at,
        watch_seconds: Number.isFinite(rawAction.watch_seconds) ? rawAction.watch_seconds : null,
        origin,
      };
      if (store.addAction(action)) accepted.actions += 1;
      else deduped.actions += 1;
    }

    const transcriptResult = body.transcript && typeof body.transcript === "object" ? ingestTranscript(body.transcript, { origin, at: observedAt, sessionId }) : null;

    if (body.capture && store.putDebug) {
      const key = canonicalizePartUrl(body.transcript?.url || body.page?.url || body.url || "");
      store.putDebug({ id: randomUUID(), kind: "capture", content_id: key ? contentIdFor(PLATFORM, key) : null,
        at: clock.now(), capture: captureSummary(body.capture), accepted, transcript: transcriptResult });
    }
    let aiPending = safeLabelerStatus(labeler).pending ?? 0;
    if (!state.paused && freshById.size) {
      const result = labeler.enqueue([...freshById.values()]);
      aiPending = typeof result === "number" ? result : safeLabelerStatus(labeler).pending ?? 0;
    }
    if (!state.paused && relabelById.size) {
      const result = labeler.enqueue([...relabelById.values()], { force: true });
      aiPending = typeof result === "number" ? result : safeLabelerStatus(labeler).pending ?? 0;
    }

    sendJSON(res, 200, {
      ok: true,
      accepted,
      deduped,
      new_items: newItemCount,
      ai_pending: aiPending,
      ...(transcriptResult ? { transcript: transcriptResult } : {}),
    });
  }

  function ensurePartItemFromBv(partId, partKey, rawUrl, bvId, fallbackObs = null) {
    const existing = store.getItem(partId);
    if (existing) return { item: existing, created: false };
    const bvItem = store.getItem(bvId);
    const base = bvItem ?? fallbackObs;
    if (!base) return { item: null, created: false };
    const hasAnnotation = ["ai", "local", "manual"].includes(bvItem?.annotation?.status);
    const partItem = {
      ...base,
      content_id: partId,
      canonical_key: partKey,
      url: rawUrl || base.url,
      topics: hasAnnotation ? (bvItem.topics ?? []) : [],
      facets: hasAnnotation ? (bvItem.facets ?? []) : [],
      value_notes: hasAnnotation ? (bvItem.value_notes ?? null) : null,
      annotation: hasAnnotation ? { ...bvItem.annotation } : { status: "pending", model: null, at: null },
    };
    const saved = store.upsertItem(partItem);
    return { item: saved, created: true };
  }

  // 契约 §11：字幕句 + 观看区间。只挂到已经在库里的内容上（页面上报会先建 item），
  // 不为字幕单独造内容、不计曝光、不计行为。非法条目丢弃，不修补。
  function ingestTranscript(raw, meta) {
    const rawUrl = typeof raw.url === "string" ? raw.url : "";
    const bvKey = canonicalizeUrl(rawUrl);
    const partKey = canonicalizePartUrl(rawUrl);
    const contentId = partKey ? contentIdFor(PLATFORM, partKey) : null;
    const result = { stored: false, segments: 0, watched_s: 0 };
    if (!contentId || typeof store.upsertSegments !== "function") return result;
    if (!store.getItem(contentId)) {
      if (!bvKey || partKey === bvKey) return result;
      const bvId = contentIdFor(PLATFORM, bvKey);
      const derived = ensurePartItemFromBv(contentId, partKey, rawUrl, bvId);
      if (!derived.item) return result;
      if (!state.paused && (derived.item.annotation?.status ?? "pending") === "pending") {
        labeler.enqueue([derived.item]);
      }
    }

    const defaultSource = raw.source === "asr" ? "asr" : "cc";
    const segments = [];
    for (const seg of (Array.isArray(raw.segments) ? raw.segments : []).slice(0, TRANSCRIPT.maxSegmentsPerIngest)) {
      if (!seg || typeof seg !== "object") continue;
      const text = clip(seg.text, TRANSCRIPT.maxLineChars);
      const t = Number(seg.t);
      if (!text || !Number.isFinite(t) || t < 0) continue;
      const tEnd = Number(seg.t_end);
      const segSource = seg.source === "asr" ? "asr" : seg.source === "cc" ? "cc" : defaultSource;
      segments.push({ t, t_end: Number.isFinite(tEnd) && tEnd >= t ? tEnd : t, text, source: segSource });
    }
    result.segments = store.upsertSegments(contentId, segments, { observed_at: meta.at, origin: meta.origin, source: defaultSource, maxPerContent: TRANSCRIPT.maxSegmentsPerContent });

    const previous = store.getCoverage(contentId);
    const duration = finiteOrNull(raw.duration_s) > 0 ? finiteOrNull(raw.duration_s) : previous?.duration_s ?? null;
    const merged = mergeIntervals([...(previous?.intervals ?? []), ...(Array.isArray(raw.watched) ? raw.watched : [])]);
    const clipped = duration ? merged.filter(([a]) => a < duration).map(([a, b]) => [a, Math.min(b, duration)]) : merged;
    store.setCoverage({
      content_id: contentId,
      intervals: clipped,
      duration_s: duration,
      subtitle_seen: raw.subtitle_seen === true || previous?.subtitle_seen === true,
      updated_at: meta.at,
    });
    result.watched_s = Math.round(clipped.reduce((acc, [a, b]) => acc + (b - a), 0));
    // 这次访问自己的播放秒数（扩展上报的是本次访问的累计区间）→ watch_visits（契约 §11.2.1）
    if (meta.sessionId && typeof store.upsertVisit === "function") {
      const own = mergeIntervals(Array.isArray(raw.watched) ? raw.watched : []);
      const ownClipped = duration ? own.filter(([a]) => a < duration).map(([a, b]) => [a, Math.min(b, duration)]) : own;
      const ownSeconds = ownClipped.reduce((acc, [a, b]) => acc + (b - a), 0);
      if (ownSeconds > 0) {
        store.upsertVisit({ session_id: meta.sessionId, content_id: contentId, watched_s: Math.round(ownSeconds * 10) / 10, duration_s: duration, first_at: meta.at, last_at: meta.at, origin: meta.origin });
      }
    }
    result.stored = true;
    return result;
  }

  // 多视角独立路由：GET 永远只读，关闭模块时不改变现有响应。
  async function handlePerspectives(req, res, url) {
    if (!deps.perspectives) return sendJSON(res, 200, { ok: true, enabled: false });
    const body = req.method === "GET" ? Object.fromEntries(url.searchParams) : await readJSON(req);
    const savedAuto = store.getConfig?.("perspectives_auto_enabled");
    const autoEnabled = savedAuto == null ? deps.perspectivesAutomatic === true : savedAuto === "true";
    if (url.pathname.endsWith("/settings")) {
      if (req.method === "GET") return sendJSON(res, 200, { ok: true, enabled: true, auto_enabled: autoEnabled });
      if (typeof body.auto_enabled !== "boolean") throw new HttpError(400, "BAD_REQUEST", "自动分析设置必须是布尔值");
      store.setConfig("perspectives_auto_enabled", String(body.auto_enabled));
      return sendJSON(res, 200, { ok: true, enabled: true, auto_enabled: body.auto_enabled });
    }
    const id = verifyTarget(body.content_id, body.url, { derivePart: true });
    if (!store.getItem(id)) throw new HttpError(404, "NOT_FOUND", "请稍等当前视频采集完成后再试");
    const asr = typeof deps.asrStatus === "function" ? deps.asrStatus() : null;
    const withAsr = (payload) => (asr && typeof asr === "object" ? { ...payload, asr } : payload);
    if (req.method === "GET") return sendJSON(res, 200, withAsr({ ok: true, enabled: true, auto_enabled: autoEnabled, ...deps.perspectives.peek(id), paused: state.paused }));
    const consumerId = typeof body.consumer_id === "string" && /^[\w-]{1,100}$/.test(body.consumer_id) ? body.consumer_id : "manual";
    if (url.pathname.endsWith("/cancel")) return sendJSON(res, 200, { ok: true, ...deps.perspectives.cancel(id, body.run_id, consumerId) });
    if (url.pathname.endsWith("/feedback")) {
      if (!deps.perspectives.feedback(id, body)) throw new HttpError(400, "BAD_REQUEST", "反馈对象或类型无效");
      return sendJSON(res, 200, { ok: true });
    }
    if (state.paused) return sendJSON(res, 200, withAsr({ ok: true, enabled: true, ...deps.perspectives.peek(id), paused: true, summary: "已暂停，恢复后可分析。" }));
    if (body.scope != null && !["core", "experts"].includes(body.scope)) throw new HttpError(400, "BAD_REQUEST", "分析范围无效");
    const roles = body.role_ids;
    if (roles != null && (!Array.isArray(roles) || roles.length > 1 || roles.some((r) => !deps.perspectives.roleList().some((v) => v.id === r)))) {
      throw new HttpError(400, "BAD_REQUEST", "专业视角选择无效");
    }
    try {
      if (url.pathname.endsWith("/auto")) {
        if (!autoEnabled) return sendJSON(res, 200, withAsr({ ok: true, enabled: true, auto_enabled: false, ...deps.perspectives.peek(id) }));
        if (body.role_id != null && !deps.perspectives.roleList().some((v) => v.id === body.role_id)) throw new HttpError(400, "BAD_REQUEST", "专业视角选择无效");
        return sendJSON(res, 200, withAsr({ ok: true, enabled: true, ...deps.perspectives.auto(id,
          { foreground: body.foreground === true, watched_s: body.watched_s }, { consumer_id: consumerId, role_id: body.role_id }) }));
      }
      const result = deps.perspectives.start(id, { scope: body.scope, run_id: body.run_id, role_ids: roles, consumer_id: consumerId,
        with_expert: body.with_expert === true,
        event_id: typeof body.event_id === "string" ? body.event_id : undefined,
        claim_id: typeof body.claim_id === "string" ? body.claim_id : undefined, force: body.force === true });
      // 新轮次立即返回与轮询一致的快照，包含只读的上轮资料。
      const snapshot = deps.perspectives.peek(id, result);
      sendJSON(res, 200, withAsr({ ok: true, enabled: true, ...snapshot, auto_enabled: autoEnabled, paused: state.paused }));
    } catch (error) {
      if (error.message === "core_required") throw new HttpError(409, "CORE_REQUIRED", "请先更新事件补充资料，再查看专业视角");
      if (error.message === "busy") throw new HttpError(429, "BUSY", "正在处理其他分析，请稍后再试");
      throw error;
    }
  }

  // 核验：POST 启动后台流程（检索 + 立场判断 + 聚合 + 落库），GET 读取阶段 1 结果与已存结论（不触发检索）。
  async function handleVerifyStart(req, res) {
    const body = await readJSON(req);
    const contentId = verifyTarget(body.content_id, body.url, { derivePart: true });
    if (!store.getItem(contentId)) throw new HttpError(404, "NOT_FOUND", "没有这条内容");
    if (!deps.verifier || typeof deps.verifier.start !== "function") return sendJSON(res, 200, { ok: true, enabled: false, reason: "核验模块未启用" });
    if (state.paused) return sendJSON(res, 200, { ok: true, enabled: true, content_id: contentId, status: "paused", paused: true, reason: "paused" });
    // override_gate：用户手动越过门控（docs/VERIFY-SPEC.md）。只接受手动触发，自动轮次永远走门控。
    const trigger = body.trigger === "auto" ? "auto" : "manual";
    const overrideGate = body.override_gate === true && trigger === "manual";
    const retryFailed = body.retry_failed === true && trigger === "manual";
    // ended：仅自动轮次可用的视频播放结束收尾信号（设计 §E2）。
    const ended = body.ended === true && trigger === "auto";
    const out = await deps.verifier.start(contentId, { force: body.force === true, trigger, overrideGate, retryFailed, ended });
    sendJSON(res, 200, { ok: true, enabled: true, content_id: contentId, ...out });
  }

  async function handleVerifyCancel(req, res) {
    const body = await readJSON(req);
    const contentId = verifyTarget(body.content_id, body.url, { derivePart: true });
    if (!store.getItem(contentId)) throw new HttpError(404, "NOT_FOUND", "没有这条内容");
    if (!deps.verifier || typeof deps.verifier.cancel !== "function") {
      return sendJSON(res, 200, { ok: true, enabled: false, content_id: contentId, cancelled: false });
    }
    const out = deps.verifier.cancel(contentId);
    sendJSON(res, 200, { ok: true, enabled: true, content_id: contentId, ...out });
  }

  async function handleSourceLink(req, res) {
    const body = await readJSON(req);
    const contentId = verifyTarget(body.content_id, body.url, { derivePart: true });
    const sourceUrl = typeof body.source_url === "string" ? body.source_url : "";
    const known = (store.getVerifications?.(contentId) ?? []).some((v) => [...(v?.sources ?? []), ...(v?.related ?? [])].some((s) => s.url === sourceUrl));
    if (!known) throw new HttpError(404, "NOT_FOUND", "来源不在这条内容的核验结果中");
    if (!deps.sourceLinks) throw new HttpError(503, "UNAVAILABLE", "链接检查未启用");
    const result = await deps.sourceLinks.check(sourceUrl);
    store.putDebug?.({ id: createHash("sha1").update("source-link|" + contentId + "|" + sourceUrl).digest("hex"), kind: "source_link", content_id: contentId, at: clock.now(), source_url: sourceUrl, result });
    sendJSON(res, 200, { ok: true, ...result });
  }

  async function handleIssue(req, res) {
    const body = await readJSON(req);
    if (!store.putDebug) throw new HttpError(503, "UNAVAILABLE", "诊断存储未启用");
    let url;
    try { url = new URL(body.url); } catch { throw new HttpError(400, "BAD_REQUEST", "需要页面地址"); }
    if (!/^https?:$/.test(url.protocol) || !/(^|\.)bilibili\.com$/.test(url.hostname)) throw new HttpError(400, "BAD_REQUEST", "仅接受 B 站页面");
    // 不保存追踪参数、搜索词和账号参数。
    const safeUrl = url.origin + url.pathname;
    const contentId = contentIdFor(PLATFORM, canonicalizeUrl(safeUrl));
    const round = store.getDebug?.("verify_round", contentId).at(-1);
    const issue = { id: typeof body.id === "string" && /^[a-zA-Z0-9-]{8,80}$/.test(body.id) ? body.id : randomUUID(),
      kind: "issue", content_id: contentId, at: Number.isFinite(body.observed_at) && body.observed_at > 0 ? Math.min(body.observed_at, clock.now()) : clock.now(), received_at: clock.now(), url: safeUrl,
      title: clip(body.title, 120), note: clip(body.note, 500),
      category: ["capture", "layout", "claim", "verdict", "timing", "other"].includes(body.category) ? body.category : "other",
      phase: ["probe", "idle", "running", "done", "none", "timeout", "hidden"].includes(body.phase) ? body.phase : null,
      capture: captureSummary(body.capture), round_id: round?.id ?? null,
      coverage: store.getCoverage?.(contentId) ?? null };
    store.putDebug(issue);
    sendJSON(res, 200, { ok: true, id: issue.id });
  }
  function handleDiagnostics(req, res) {
    const report = diagnosticReport({ items: store.getItems(), visits: store.getVisits?.() ?? [], records: store.getDebug?.() ?? [], verifications: store.getVerifications?.() ?? [] });
    res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
    res.end(report);
  }

  // 用户对弹出结论的反馈：wrong=判错了 / mute=不再提示这类。用来统计误报率（VERIFY-SPEC §9）。
  // 当用户显式勾选 upload=true 且当前处于中转站登录态时，仅把单条断言的脱敏白名单字段同步给项目组。
  async function handleVerifyFeedback(req, res) {
    const body = await readJSON(req);
    const contentId = verifyTarget(body.content_id, body.url, { derivePart: true });
    const claimText = requireString(body.claim_text, "claim_text");
    const kind = String(body.kind ?? "");
    if (kind !== "wrong" && kind !== "mute") throw new HttpError(400, "BAD_REQUEST", "kind 必须是 wrong 或 mute");
    const item = store.getItem(contentId);
    if (!item) throw new HttpError(404, "NOT_FOUND", "没有这条内容");
    const verifications = typeof store.getVerifications === "function" ? store.getVerifications(contentId) : [];
    const matched = verifications.find((v) => v?.claim?.text === claimText) ?? null;
    if (!matched) throw new HttpError(404, "NOT_FOUND", "没有这条断言的核验结论");
    store.addVerifyFeedback({ content_id: contentId, claim_text: claimText, kind, at: clock.now() });
    // 判错了的那条结论不再自动弹（口径见 VERIFY-SPEC §9）；结论本身不改写
    if (kind === "wrong" && typeof store.markVerificationDisputed === "function") store.markVerificationDisputed(contentId, claimText, clock.now());

    let uploaded = false;
    let uploadReason = null;
    let uploadMessage = null;
    let uploadId = null;
    if (kind === "wrong" && body.upload === true) {
      if (deps.relayFeedback && typeof deps.relayFeedback.send === "function") {
        const rawUrl = String(item.url || body.url || "");
        const bvMatch = rawUrl.match(/BV[0-9A-Za-z]{10}/i);
        const bvid = bvMatch ? "BV" + bvMatch[0].slice(2) : "";
        const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
        const sendRes = await deps.relayFeedback.send({
          bvid,
          claim_text: claimText,
          claim_kind: typeof matched?.claim?.kind === "string" ? matched.claim.kind : "",
          assessment: typeof matched?.assessment === "string" ? matched.assessment : "",
          assessment_label: typeof matched?.assessment_label === "string" ? matched.assessment_label : "",
          feedback_kind: "wrong",
          note,
          app_version: typeof deps.appVersion === "string" ? deps.appVersion : "",
        });
        if (sendRes?.ok === true) {
          uploaded = true;
          uploadId = sendRes.id ?? null;
        } else {
          uploadReason = sendRes?.reason || "upload_failed";
          uploadMessage = sendRes?.message || "远程提交失败，已在本机保存。";
        }
      } else {
        uploadReason = "not_relay_mode";
        uploadMessage = "当前未登录远程账号，仅在本机保存。";
      }
    }

    sendJSON(res, 200, {
      ok: true,
      local_saved: true,
      uploaded,
      ...(uploadReason ? { upload_reason: uploadReason } : {}),
      ...(uploadMessage ? { upload_message: uploadMessage } : {}),
      ...(uploadId != null ? { upload_id: uploadId } : {}),
    });
  }

  const VERIFY_CLAIM_KINDS = ["number", "time", "event", "causal", "quote"];
  const GOAL_UNMATCHED_HINT =
    "这个目标没能对应到我们能识别的主题，所以暂时做不了「目标 vs 曝光」的对照。可以写成想看的具体内容，比如「想了解芯片行业的新闻」；其它观察和建议照常给出。";

  async function handleVerifySettings(req, res) {
    const readSettings = (mode) => {
      if (typeof deps.verifier?.getSettings === "function") return deps.verifier.getSettings(mode);
      const validMode = VERIFY_MODES.includes(mode) ? mode : "standard";
      const profile = VERIFY_PROFILES[validMode];
      return {
        mode: profile.mode,
        profile: {
          mode: profile.mode,
          schedule: { ...profile.schedule },
          popup: {
            enabled: profile.popup.enabled,
            auto_open_assessments: [...profile.popup.auto_open_assessments],
            min_contradict_for_popup: profile.popup.min_contradict_for_popup,
          },
          ui: { ...profile.ui },
        },
      };
    };
    const readMutedKinds = () => {
      const raw = store.getConfig?.("verify_muted_kinds");
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const set = new Set(parsed.filter((k) => typeof k === "string" && VERIFY_CLAIM_KINDS.includes(k)));
        return VERIFY_CLAIM_KINDS.filter((k) => set.has(k));
      } catch {
        return [];
      }
    };
    const readMode = () => {
      const saved = store.getConfig?.("verify_guard_mode");
      return VERIFY_MODES.includes(saved) ? saved : "standard";
    };
    if (req.method === "GET") {
      return sendJSON(res, 200, { ok: true, ...readSettings(readMode()), muted_kinds: readMutedKinds() });
    }
    const body = await readJSON(req);
    const hasMode = Object.hasOwn(body, "mode");
    const hasMuted = Object.hasOwn(body, "muted_kinds");
    if (!hasMode && !hasMuted) {
      throw new HttpError(400, "BAD_REQUEST", "需要提供 mode 或 muted_kinds");
    }
    let finalMode = readMode();
    if (hasMode) {
      const mode = typeof body.mode === "string" ? body.mode.trim() : "";
      if (!VERIFY_MODES.includes(mode)) {
        throw new HttpError(400, "BAD_REQUEST", "mode 必须是 light、standard 或 guardian");
      }
      store.setConfig?.("verify_guard_mode", mode);
      finalMode = mode;
    }
    let finalMuted = readMutedKinds();
    if (hasMuted) {
      if (!Array.isArray(body.muted_kinds)) {
        throw new HttpError(400, "BAD_REQUEST", "muted_kinds 必须是数组");
      }
      const nextSet = new Set();
      for (const rawKind of body.muted_kinds) {
        const kind = typeof rawKind === "string" ? rawKind.trim() : "";
        if (!VERIFY_CLAIM_KINDS.includes(kind)) {
          throw new HttpError(400, "BAD_REQUEST", "muted_kinds 包含不支持的说法类型：" + String(rawKind));
        }
        nextSet.add(kind);
      }
      finalMuted = VERIFY_CLAIM_KINDS.filter((k) => nextSet.has(k));
      store.setConfig?.("verify_muted_kinds", JSON.stringify(finalMuted));
    }
    return sendJSON(res, 200, { ok: true, ...readSettings(finalMode), muted_kinds: finalMuted });
  }

  // 核验接口定位内容：content_id 优先；扩展只知道页面地址时传 url，按分集规范化求 content_id（契约 §12.4）。
  function verifyTarget(rawId, rawUrl, options = {}) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (id) return id;
    const urlStr = typeof rawUrl === "string" ? rawUrl.trim() : "";
    const partKey = urlStr ? canonicalizePartUrl(urlStr) : "";
    if (!partKey) throw new HttpError(400, "BAD_REQUEST", "需要 content_id 或 url");
    const partId = contentIdFor(PLATFORM, partKey);
    if (options.derivePart && !store.getItem(partId)) {
      const bvKey = canonicalizeUrl(urlStr);
      if (bvKey && partKey !== bvKey) {
        const bvId = contentIdFor(PLATFORM, bvKey);
        const derived = ensurePartItemFromBv(partId, partKey, urlStr, bvId);
        if (derived.item && !state.paused && (derived.item.annotation?.status ?? "pending") === "pending") {
          labeler.enqueue([derived.item]);
        }
      }
    }
    return partId;
  }

  // 内容核验。verifier 由 deps 注入，没注入就如实报告未启用。
  async function handleVerify(req, res, url) {
    const contentId = verifyTarget(url.searchParams.get("content_id"), url.searchParams.get("url"), { derivePart: true });
    if (!store.getItem(contentId)) throw new HttpError(404, "NOT_FOUND", "没有这条内容");
    if (!deps.verifier || typeof deps.verifier.verify !== "function") {
      return sendJSON(res, 200, { ok: true, content_id: contentId, enabled: false, reason: "核验模块未启用" });
    }
    // peek=1：只读已存结论，不调模型、不检索（契约 §12.4）
    const peek = url.searchParams.get("peek") === "1" && typeof deps.verifier.peek === "function";
    const result = peek ? deps.verifier.peek(contentId) : await deps.verifier.verify(contentId);
    const asr = typeof deps.asrStatus === "function" ? deps.asrStatus() : null;
    const feedbackUploadAvailable = typeof deps.relayFeedback?.isAvailable === "function"
      ? Boolean(deps.relayFeedback.isAvailable())
      : false;
    sendJSON(res, 200, {
      ok: true,
      content_id: contentId,
      enabled: true,
      feedback_upload_available: feedbackUploadAvailable,
      ...result,
      ...(asr && typeof asr === "object" ? { asr } : {}),
    });
  }

  async function handleProfile(req, res, url) {
    const days = clampInt(url.searchParams.get("days"), 1, MAX_WINDOW_DAYS, windowDays);
    const now = clock.now();
    const items = store.getItems();
    // 共享库里的原始曝光保持不变（组员仍从 store.getExposures() 读全量）。
    // 主画像统计 P 只读“首页顶部 6 条 + 搜索单列”（合成演示数据保持原固定样本）；
    // 按需推荐候选池独立使用窗口内全部已记录曝光，避免首页第 7 条之后或视频页相关推荐被采样过滤浪费。
    const allExposures = store.getExposures();
    const exposures = allExposures.filter(
      (exposure) => exposure.origin !== "real" || isPrimaryRecommendationExposure(exposure),
    );
    const actions = store.getActions();
    const goal = store.getGoal();
    const pendingGoal = goalAnalysis !== null && goalAnalysis.version === goal?.version;

    if (!analyze) return sendCoreUnavailable(res);

    let snapshot;
    try {
      const visits = typeof store.getVisits === "function" ? store.getVisits() : [];
      snapshot = analyze({ items, exposures, actions, goal, now, windowDays: days, visits });
    } catch (error) {
      return sendCoreUnavailable(res, error);
    }
    if (!snapshot || typeof snapshot !== "object") return sendCoreUnavailable(res, new Error("empty snapshot"));

    // 需求匹配（准入）：先判是否符合具体需求与排除条件，再把合格候选交给确定性排序。
    // 判定结果里的 eligible 集合只传给排序（不传时 rankRecommendations 保持旧行为）。
    let recommendationFit = null;
    try {
      recommendationFit = classifyRecommendations({ items, exposures: allExposures, actions, goal, now, windowDays: days });
    } catch {
      recommendationFit = null;
    }
    // 顺序很关键：候选必须由确定性排序先定下来，才能和叙述/建议塞进同一次请求。
    let candidates = [];
    try {
      candidates = await rankCandidates({
        items, exposures: allExposures, actions, goal, now, windowDays: days,
        ...(recommendationFit && Array.isArray(recommendationFit.eligible)
          ? { eligibleIds: recommendationFit.eligible }
          : {}),
      });
    } catch {
      candidates = [];
    }
    let ai = {
      narrative: "",
      suggestions: [],
      model: null,
      cached: false,
      degraded: true,
      narrative_cached: false,
      narrative_at: null,
    };
    let reasons = [];
    try {
      const result = await labeler.narrative(snapshot, goal, candidates, { exposures });
      if (result && typeof result === "object") {
        ai = {
          narrative: typeof result.narrative === "string" ? result.narrative : "",
          suggestions: Array.isArray(result.suggestions) ? result.suggestions : [],
          model: result.model ?? null,
          cached: Boolean(result.cached),
          degraded: Boolean(result.degraded),
          narrative_cached: Boolean(result.narrative_cached),
          narrative_at: result.narrative_at ?? null,
        };
        reasons = Array.isArray(result.reasons) ? result.reasons : [];
      }
    } catch {
      // 叙述失败不影响统计主体：保持降级 ai 字段照常返回
    }
    // 契约 §10.3：推荐列表只增字段；顺序/条目/url 仍以确定性排序为准，AI 只写 why
    const recommendations = await attachReasons(candidates, reasons, snapshot, items);
    // 标注进度必须随画像一起返回，界面才能区分"AI 正在标注"和"AI 标不出来"
    const progress = safeLabelerStatus(labeler);
    const recSearch = buildGoalSearchLink(goal, recommendationFit, recommendations);
    sendJSON(res, 200, {
      ...snapshot,
      ...(pendingGoal && snapshot.goal?.present ? { goal: { ...snapshot.goal, analysis_pending: true } } : {}),
      recommendations,
      // 推荐少了/空了的原因（给界面说明用；老客户端读不到也不影响）。
      recommendation_state: recommendationFit
        ? {
          state: recommendationFit.state,
          eligible: recommendationFit.counts.eligible,
          irrelevant: recommendationFit.counts.irrelevant,
          insufficient: recommendationFit.counts.insufficient,
          seen: recommendationFit.counts.seen,
          ...(recSearch ? { search: recSearch } : {}),
        }
        : null,
      ai: {
        ...ai,
        queued: progress.queued ?? 0,
        inflight: progress.inflight ?? 0,
        pending: progress.pending ?? 0,
        labeled: progress.labeled ?? 0,
        unlabeled: progress.unlabeled ?? 0,
      },
    });
  }

  async function handleGoalGet(req, res) {
    const goal = store.getGoal();
    const goalText = typeof goal?.goal_text === "string" ? goal.goal_text.trim() : "";
    if (!goal || !goalText) {
      return sendJSON(res, 200, { ok: true, present: false, goal: null });
    }
    const pendingGoal = goalAnalysis !== null && goalAnalysis.version === goal.version;
    const topics = Array.isArray(goal.goal_topics) ? goal.goal_topics : [];
    sendJSON(res, 200, {
      ok: true,
      present: true,
      goal: {
        present: true,
        text: goalText,
        goal_text: goalText,
        intent_mode: typeof goal.intent_mode === "string" ? goal.intent_mode : "relax",
        topics,
        updated_at: goal.updated_at ?? null,
        version: goal.version ?? 1,
        source: typeof goal.source === "string" ? goal.source : null,
        ...(pendingGoal ? { analysis_pending: true } : {}),
        ...(!pendingGoal && !topics.length ? { unmatched_hint: GOAL_UNMATCHED_HINT } : {}),
      },
    });
  }

  async function handleGoalDelete(req, res) {
    goalAttempt++;
    goalAnalysis = null;
    const existed = Boolean(store.getGoal());
    if (typeof store.clearGoal === "function") {
      store.clearGoal(profileId);
    } else if (typeof store.setGoal === "function") {
      store.setGoal({
        profile_id: profileId,
        goal_text: "",
        intent_mode: "relax",
        goal_topics: [],
        exclusions: [],
        exploration_level: 0.5,
        updated_at: clock.now(),
        version: (store.getGoal()?.version ?? 0) + 1,
        source: "cleared",
      });
    }
    sendJSON(res, 200, { ok: true, cleared: existed, present: false, goal: null });
  }

  async function handleGoal(req, res) {
    const body = await readJSON(req);
    const goalText = requireString(body.goal_text, "goal_text");
    const intentMode = INTENT_MODES.has(body.intent_mode) ? body.intent_mode : "relax";
    const attempt = ++goalAttempt;
    const deferred = body.defer_analysis === true;
    const goalTopics = normaliseTopics(body.goal_topics, { maxWeight: Infinity }) ?? [];
    const aiTopics = !deferred ? await interpretGoal(goalText, intentMode) : [];
    const { topics, source } = resolveGoalTopics(goalText, intentMode, goalTopics, aiTopics);
    if (res.destroyed) return;
    if (attempt !== goalAttempt) throw new HttpError(409, "GOAL_SUPERSEDED", "已有更新的目标变更");
    const goal = {
      profile_id: profileId,
      goal_text: goalText,
      intent_mode: intentMode,
      goal_topics: topics,
      exclusions: (Array.isArray(body.exclusions) ? body.exclusions : [])
        .filter((entry) => typeof entry === "string" && entry.trim())
        .map((entry) => entry.trim())
        .slice(0, MAX_EXCLUSIONS),
      exploration_level: clampUnit(body.exploration_level, 0.5),
      updated_at: clock.now(),
      version: (store.getGoal()?.version ?? 0) + 1,
      source,
    };
    store.setGoal(goal);
    const job = deferred && structureGoal ? { version: goal.version } : null;
    goalAnalysis = job;
    sendJSON(res, 200, deferred ? { ...goal, analysis_pending: !!job } : goal);
    if (job) {
      void interpretGoal(goalText, intentMode).then((result) => {
        if (goalAnalysis !== job || !result.length) return;
        const resolved = resolveGoalTopics(goalText, intentMode, goalTopics, result);
        store.setGoal({ ...goal, goal_topics: resolved.topics, source: resolved.source });
      }).catch(() => {}).finally(() => { if (goalAnalysis === job) goalAnalysis = null; });
    }
  }

  async function interpretGoal(text, intentMode) {
    if (!structureGoal) return [];
    try {
      const structured = await structureGoal({ text, intentMode });
      return normaliseTopics(structured?.topics, { maxWeight: Infinity }) ?? [];
    } catch {
      return [];
    }
  }

  function resolveGoalTopics(goalText, intentMode, inputTopics, aiTopics) {
    let goalTopics = aiTopics.length ? aiTopics : inputTopics;
    let goalSource = aiTopics.length ? "ai" : inputTopics.length ? "user" : "fallback";
    if (goalSource !== "ai" && parseGoal) {
      try {
        const parsed = parseGoal(goalText, intentMode);
        const fromParser = normaliseTopics(parsed?.goal_topics, { maxWeight: Infinity });
        if (fromParser && fromParser.length) {
          goalTopics = fromParser;
          goalSource = "keyword";
        }
      } catch {
        // 关键词兜底失败就保留空主题表：宁可"未知"，也不编造目标主题
      }
    }
    if (applyRelaxIntent) {
      try {
        const relaxed = normaliseTopics(applyRelaxIntent(goalTopics, intentMode, goalText), { maxWeight: Infinity });
        if (relaxed && relaxed.length) goalTopics = relaxed;
      } catch {
        // 兜底失败保留原有主题表，不影响保存
      }
    }
    return { topics: goalTopics, source: goalSource };
  }

  async function handleFeedback(req, res) {
    const body = await readJSON(req);
    const contentId = requireString(body.content_id, "content_id");
    const correction = String(body.correction ?? "");
    if (correction !== "topic" && correction !== "unknown") {
      throw new HttpError(400, "BAD_REQUEST", "correction 必须是 topic 或 unknown");
    }
    const item = store.getItem(contentId);
    if (!item) throw new HttpError(404, "NOT_FOUND", "content_id 不存在");
    const topics = correction === "unknown" ? [] : normaliseTopics(body.topics, { maxWeight: Infinity }) ?? [];
    if (correction === "topic" && topics.length === 0) {
      throw new HttpError(400, "BAD_REQUEST", "correction=topic 需要非空且合法的 topics");
    }
    store.patchItem(contentId, {
      topics,
      annotation: { status: "manual", model: null, at: clock.now() },
    });
    sendJSON(res, 200, { ok: true });
  }

  async function handlePlaybackState(req, res) {
    const body = await readJSON(req);
    if (state.paused) {
      playbackStates.clear();
      return sendJSON(res, 200, { ok: true, paused: true });
    }
    const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
    const canonical = rawUrl ? canonicalizeUrl(rawUrl) : "";
    const partKey = rawUrl ? canonicalizePartUrl(rawUrl) : "";
    const bvidMatch = String(body.bvid ?? canonical).match(/BV[0-9A-Za-z]{10}/i);
    const bvid = bvidMatch ? "BV" + bvidMatch[0].slice(2) : null;
    const rawRate = finiteOrNull(body.playback_rate);
    const rawTime = finiteOrNull(body.current_time);
    const rawDur = finiteOrNull(body.duration_s);
    const rawAudible = finiteOrNull(body.audible_tabs);
    const entry = {
      tab_id: Number.isInteger(body.tab_id) ? body.tab_id : null,
      session_id: clip(body.session_id, 100),
      url: rawUrl ? rawUrl.slice(0, 500) : null,
      canonical_key: canonical || null,
      part_key: partKey || null,
      bvid,
      title: clip(body.title, 200),
      current_time: rawTime !== null && rawTime >= 0 ? rawTime : null,
      duration_s: rawDur !== null && rawDur > 0 ? rawDur : null,
      playback_rate: rawRate !== null && rawRate > 0 ? rawRate : 1,
      paused: body.paused === true,
      muted: body.muted === true,
      visible: body.visible !== false,
      has_cc_subtitle: body.has_cc_subtitle === true,
      audible_tabs: rawAudible !== null && rawAudible >= 0 ? Math.trunc(rawAudible) : 1,
      tab_active: body.tab_active !== false,
      at: finiteOrNull(body.at) ?? clock.now(),
      received_at: clock.now(),
    };
    const key = entry.tab_id !== null ? `tab:${entry.tab_id}` : "single";
    playbackStates.set(key, entry);
    // 顺手清理过期项，避免长期运行积累已关闭标签页的状态。
    for (const [staleKey, stale] of playbackStates) {
      if (clock.now() - stale.received_at > PLAYBACK_STATE_TTL_MS) playbackStates.delete(staleKey);
    }
    sendJSON(res, 200, { ok: true });
  }

  async function handlePause(req, res) {
    const body = await readJSON(req);
    if (typeof body.paused !== "boolean") throw new HttpError(400, "BAD_REQUEST", "paused 必须是布尔值");
    state.paused = body.paused;
    if (state.paused) {
      playbackStates.clear();
      deps.perspectives?.reset();
      deps.verifier?.cancelAll?.();
    }
    persistPaused(store, state.paused);
    sendJSON(res, 200, { ok: true, paused: state.paused });
  }

  async function handleExport(req, res) {
    const text = store.exportJSONL?.() ?? "";
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(text);
  }

  const DISPLAY_SIZE_TO_SCALE = Object.freeze({ standard: 100, large: 115, largest: 130 });
  const DISPLAY_THEMES = new Set(["light", "dark", "system"]);
  const normalizeDisplaySize = (value) => {
    if (value === "xlarge") return "largest";
    return value === "standard" || value === "large" || value === "largest" ? value : null;
  };
  const scaleToDisplaySize = (scale) => (scale < 108 ? "standard" : scale <= 122 ? "large" : "largest");
  const parseStoredInt = (raw, min, max, fallback) => {
    if (raw == null || !/^\d+$/.test(String(raw).trim())) return fallback;
    const n = Number(String(raw).trim());
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  function readDisplaySettings() {
    const read = (key) => (typeof store.getConfig === "function" ? store.getConfig(key) : null);
    const savedSize = normalizeDisplaySize(read("display_text_size"));
    const savedScaleRaw = read("display_font_scale");
    const savedScale = parseStoredInt(savedScaleRaw, 85, 130, null);
    const fontScale = savedScale !== null ? savedScale : (savedSize ? DISPLAY_SIZE_TO_SCALE[savedSize] : 100);
    const textSize = savedScale !== null ? scaleToDisplaySize(fontScale) : (savedSize ?? "standard");
    const orbSize = parseStoredInt(read("display_orb_size"), 40, 80, 56);
    const rawTheme = read("display_theme");
    const theme = DISPLAY_THEMES.has(rawTheme) ? rawTheme : "light";
    const browseReminderMinutes = parseStoredInt(read("display_browse_reminder_minutes"), 0, 240, 0);
    return {
      text_size: textSize,
      font_scale: fontScale,
      orb_size: orbSize,
      theme,
      browse_reminder_minutes: browseReminderMinutes,
    };
  }

  async function handleDisplaySettings(req, res) {
    if (req.method === "GET") {
      sendJSON(res, 200, { ok: true, ...readDisplaySettings() });
      return;
    }
    const body = await readJSON(req);
    const hasTextSize = Object.hasOwn(body, "text_size");
    const hasFontScale = Object.hasOwn(body, "font_scale");
    const hasOrbSize = Object.hasOwn(body, "orb_size");
    const hasTheme = Object.hasOwn(body, "theme");
    const hasBrowseReminder = Object.hasOwn(body, "browse_reminder_minutes");
    if (!hasTextSize && !hasFontScale && !hasOrbSize && !hasTheme && !hasBrowseReminder) {
      throw new HttpError(400, "BAD_REQUEST", "至少需要提供一项显示设置字段");
    }
    const updates = [];
    let validatedSize = null;
    if (hasTextSize) {
      validatedSize = normalizeDisplaySize(body.text_size);
      if (!validatedSize) throw new HttpError(400, "BAD_REQUEST", "text_size 必须是 standard、large 或 largest");
    }
    if (hasFontScale) {
      const raw = body.font_scale;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 85 || raw > 130) {
        throw new HttpError(400, "BAD_REQUEST", "font_scale 必须是 85 到 130 之间的整数");
      }
      updates.push(["display_font_scale", String(raw)]);
      updates.push(["display_text_size", scaleToDisplaySize(raw)]);
    } else if (hasTextSize && validatedSize) {
      updates.push(["display_text_size", validatedSize]);
      updates.push(["display_font_scale", String(DISPLAY_SIZE_TO_SCALE[validatedSize])]);
    }
    if (hasOrbSize) {
      const raw = body.orb_size;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 40 || raw > 80) {
        throw new HttpError(400, "BAD_REQUEST", "orb_size 必须是 40 到 80 之间的整数");
      }
      updates.push(["display_orb_size", String(raw)]);
    }
    if (hasTheme) {
      const raw = typeof body.theme === "string" ? body.theme.trim() : "";
      if (!DISPLAY_THEMES.has(raw)) {
        throw new HttpError(400, "BAD_REQUEST", "theme 必须是 light、dark 或 system");
      }
      updates.push(["display_theme", raw]);
    }
    if (hasBrowseReminder) {
      const raw = body.browse_reminder_minutes;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 240) {
        throw new HttpError(400, "BAD_REQUEST", "browse_reminder_minutes 必须是 0 到 240 之间的整数");
      }
      updates.push(["display_browse_reminder_minutes", String(raw)]);
    }
    if (typeof store.setConfig === "function") {
      for (const [key, value] of updates) store.setConfig(key, value);
    }
    sendJSON(res, 200, { ok: true, ...readDisplaySettings() });
  }

  function readCareMode() {
    const raw = typeof store.getConfig === "function" ? store.getConfig("display_care_mode") : null;
    return raw === "1" || raw === "true";
  }

  async function handleCareMode(req, res) {
    if (req.method === "GET") {
      sendJSON(res, 200, { ok: true, care_mode: readCareMode() });
      return;
    }
    const body = await readJSON(req);
    if (typeof body?.care_mode !== "boolean") {
      throw new HttpError(400, "BAD_REQUEST", "care_mode 必须是布尔值");
    }
    if (typeof store.setConfig === "function") {
      store.setConfig("display_care_mode", body.care_mode ? "1" : "0");
    }
    sendJSON(res, 200, { ok: true, care_mode: readCareMode() });
  }

  function buildBudgetSnapshot(todayDay) {
    const saved = parseSearchDailyBudget(typeof store.getConfig === "function" ? store.getConfig("search_daily_budget") : null);
    const searchStatus = typeof deps.search?.status === "function" ? deps.search.status() : null;
    const source = saved !== null ? "user" : (deps.searchBudgetSource === "env" ? "env" : "default");
    const limit = Number.isInteger(searchStatus?.budget?.limit)
      ? searchStatus.budget.limit
      : (saved ?? SEARCH.dailyBudget.bocha);
    return {
      day: searchStatus?.budget?.day ?? todayDay,
      used: Number(searchStatus?.budget?.used ?? 0),
      limit,
      unlimited: limit === 0,
      source,
      provider: searchStatus?.provider ?? "bocha",
      mode: searchStatus?.mode ?? "disabled",
      budget_blocked: Number(searchStatus?.budget_blocked ?? 0),
    };
  }

  function emptyUsageReport(days, nowMs) {
    const dayList = recentBeijingDays(days, nowMs);
    const emptyDay = (day) => ({
      ...(day ? { day } : {}),
      llm: {
        requests: 0,
        cache_hits: 0,
        prompt_cache_hit_tokens: 0,
        prompt_cache_miss_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      },
      search: { requests: 0, cache_hits: 0 },
    });
    return {
      timezone: USAGE_TIMEZONE,
      days,
      today: emptyDay(dayList[dayList.length - 1]),
      totals: emptyDay(null),
      daily: dayList.map((d) => emptyDay(d)),
      by_feature: [],
      by_feature_today: [],
    };
  }

  async function handleUsage(req, res, url) {
    const rawDays = url.searchParams.get("days");
    let days = 7;
    if (rawDays !== null && rawDays !== "") {
      if (!/^\d+$/.test(rawDays.trim())) {
        throw new HttpError(400, "BAD_REQUEST", "days 必须是 1 到 90 之间的整数");
      }
      const parsed = Number(rawDays.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 90) {
        throw new HttpError(400, "BAD_REQUEST", "days 必须是 1 到 90 之间的整数");
      }
      days = parsed;
    }
    const nowMs = clock.now();
    const report = typeof deps.usageStore?.query === "function"
      ? deps.usageStore.query({ days, nowMs })
      : emptyUsageReport(days, nowMs);
    const budget = buildBudgetSnapshot(report.today?.day ?? beijingDayKey(nowMs));
    sendJSON(res, 200, {
      ok: true,
      ...report,
      budget,
      settings: { search_daily_budget: budget.limit },
    });
  }

  async function handleUsageSettings(req, res) {
    const body = await readJSON(req);
    const raw = body?.search_daily_budget;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > MAX_SEARCH_DAILY_BUDGET) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "search_daily_budget 必须是 0 到 " + MAX_SEARCH_DAILY_BUDGET + " 之间的整数（0 表示不设限制）",
      );
    }
    if (typeof store.setConfig === "function") store.setConfig("search_daily_budget", String(raw));
    if (typeof deps.search?.setDailyBudget === "function") deps.search.setDailyBudget(raw);
    const budget = buildBudgetSnapshot(beijingDayKey(clock.now()));
    sendJSON(res, 200, {
      ok: true,
      settings: { search_daily_budget: raw },
      budget,
    });
  }

  async function handleReset(req, res) {
    const body = await readJSON(req);
    if (body.confirm !== true) throw new HttpError(400, "CONFIRM_REQUIRED", "需要 {confirm:true} 才清空数据");
    deps.perspectives?.reset?.();
    deps.verifier?.reset?.();
    labeler.reset?.();
    const cleared = store.reset();
    goalAnalysis = null;
    goalAttempt++;
    state.paused = false;
    playbackStates.clear();
    visits.clear();
    if (typeof deps.onReset === "function") {
      try {
        const secondary = await deps.onReset();
        if (secondary === false || (secondary && typeof secondary === "object" && secondary.ok === false)) {
          const detail = typeof secondary?.message === "string" && secondary.message.trim()
            ? secondary.message.trim()
            : "浏览分析数据清空失败";
          sendJSON(res, 500, {
            ok: false,
            partial: true,
            cleared,
            error: {
              code: "PARTIAL_RESET_FAILED",
              message: "主浏览记录与目标已清空，但" + detail + "，请重试。",
            },
          });
          return;
        }
      } catch (error) {
        const detail = error?.message ? String(error.message) : "浏览分析数据清空失败";
        sendJSON(res, 500, {
          ok: false,
          partial: true,
          cleared,
          error: {
            code: "PARTIAL_RESET_FAILED",
            message: "主浏览记录与目标已清空，但" + detail + "，请重试。",
          },
        });
        return;
      }
    }
    sendJSON(res, 200, { ok: true, cleared });
  }

  const routes = new Map();
  const add = (method, path, handler) => {
    if (!routes.has(path)) routes.set(path, new Map());
    routes.get(path).set(method, handler);
  };
  add("GET", "/api/status", handleStatus);
  add("POST", "/api/ingest", handleIngest);
  add("POST", "/api/playback-state", handlePlaybackState);
  add("GET", "/api/profile", handleProfile);
  add("GET", "/api/goal", handleGoalGet);
  add("POST", "/api/goal", handleGoal);
  add("DELETE", "/api/goal", handleGoalDelete);
  add("POST", "/api/feedback", handleFeedback);
  add("POST", "/api/pause", handlePause);
  add("GET", "/api/verify", handleVerify);
  add("POST", "/api/verify", handleVerifyStart);
  add("POST", "/api/verify/cancel", handleVerifyCancel);
  add("GET", "/api/verify/settings", handleVerifySettings);
  add("POST", "/api/verify/settings", handleVerifySettings);
  add("POST", "/api/verify/feedback", handleVerifyFeedback);
  add("POST", "/api/verify/source-link", handleSourceLink);
  add("GET", "/api/perspectives", handlePerspectives);
  add("POST", "/api/perspectives", handlePerspectives);
  add("POST", "/api/perspectives/auto", handlePerspectives);
  add("POST", "/api/perspectives/settings", handlePerspectives);
  add("GET", "/api/perspectives/settings", handlePerspectives);
  add("POST", "/api/perspectives/cancel", handlePerspectives);
  add("POST", "/api/perspectives/feedback", handlePerspectives);
  add("GET", "/api/export", handleExport);
  add("POST", "/api/issues", handleIssue);
  add("GET", "/api/diagnostics", handleDiagnostics);
  add("GET", "/api/display-settings", handleDisplaySettings);
  add("POST", "/api/display-settings", handleDisplaySettings);
  add("GET", "/api/care-mode", handleCareMode);
  add("POST", "/api/care-mode", handleCareMode);
  add("GET", "/api/usage", handleUsage);
  add("POST", "/api/usage/settings", handleUsageSettings);
  add("POST", "/api/reset", handleReset);

  async function dispatch(req, res) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    const method = String(req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (path === "/") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("ai-watcher local service\n");
      return;
    }
    const byMethod = routes.get(path);
    if (!byMethod) throw new HttpError(404, "NOT_FOUND", "未知路径 " + path);
    const handler = byMethod.get(method);
    if (!handler) throw new HttpError(405, "METHOD_NOT_ALLOWED", "不支持的方法 " + method);
    await handler(req, res, url);
  }

  // 契约 §10.2/§10.3：排序属于确定性代码（src/core/recommend.js），服务层只挑候选，
  // 理由由 labeler 那一次合并请求产出（app.js 不再自己发 LLM 请求）。
  async function rankCandidates(input) {
    let rank = typeof deps.rankRecommendations === "function" ? deps.rankRecommendations : null;
    if (!rank) {
      try {
        const mod = await import("../core/recommend.js");
        rank = mod.rankRecommendations;
      } catch {
        return [];
      }
    }
    if (typeof rank !== "function") return [];
    let list = [];
    try {
      list = rank(input, 3);
    } catch {
      return [];
    }
    if (!Array.isArray(list) || list.length === 0) return [];
    // 只挑出可展示的候选（有 id、有 url），顺序完全由 rank 决定。
    return list
      .slice(0, 3)
      .filter((entry) => entry && typeof entry.content_id === "string" && typeof entry.url === "string" && entry.url);
  }

  // 理由来源优先级：注入实现（测试/自定义）> 合并请求里 AI 写的那份 > null。
  // 三种情况都不改变候选顺序、条目与 url，也不发额外请求。
  // 同时兼容增补只读展示元信息（topic_ids / topics 中文标签 / duration_s），不改动 recommend.js 排序。
  async function attachReasons(list, reasons, snapshot, items = []) {
    if (list.length === 0) return [];
    let map = new Map();
    if (typeof deps.recommendWhy === "function") {
      try {
        map = normaliseWhy(await deps.recommendWhy({ recommendations: list, goal: snapshot?.goal ?? null }), list);
      } catch {
        map = new Map();
      }
    } else if (Array.isArray(reasons) && reasons.length) {
      map = normaliseWhy({ reasons }, list);
    }
    const byId = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (item && typeof item.content_id === "string") byId.set(item.content_id, item);
    }
    return list.map((entry) => {
      const item = byId.get(entry.content_id) ?? null;
      const sortedTopics = Array.isArray(item?.topics)
        ? item.topics
          .filter((t) => t && typeof t.t === "string" && TOPICS.includes(t.t) && Number(t.w) > 0)
          .slice()
          .sort((a, b) => Number(b.w) - Number(a.w) || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
        : [];
      const topicIds = sortedTopics.map((t) => t.t);
      const topicLabels = topicIds.map((t) => TOPIC_LABELS[t] ?? t);
      const durationS = Number.isFinite(item?.duration_s) && item.duration_s > 0 ? item.duration_s : null;
      return {
        ...entry,
        why: map.get(entry.content_id) ?? null,
        topic_ids: topicIds,
        topics: topicLabels,
        duration_s: durationS,
      };
    });
  }

  function buildGoalSearchLink(goal, recommendationFit, recommendations) {
    const state = recommendationFit?.state;
    const scarce = state === "unique" || state === "empty_unrelated" || state === "empty_insufficient";
    if (!scarce && (Array.isArray(recommendations) ? recommendations.length : 0) > 1) return null;
    if (!scarce) return null;
    const rawText = typeof goal?.goal_text === "string" ? goal.goal_text.trim() : "";
    const topTopicId = Array.isArray(goal?.goal_topics) && goal.goal_topics[0]?.t ? goal.goal_topics[0].t : null;
    const fallbackTopic = topTopicId ? (TOPIC_LABELS[topTopicId] ?? topTopicId) : "";
    const keyword = clipText(rawText || fallbackTopic, 24);
    if (!keyword) return null;
    return {
      keyword,
      url: "https://search.bilibili.com/all?keyword=" + encodeURIComponent(keyword),
    };
  }

  function normaliseWhy(raw, list) {
    const allowed = new Set(list.map((entry) => entry.content_id));
    const out = new Map();
    const rows = Array.isArray(raw?.reasons) ? raw.reasons : [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const id = typeof row.content_id === "string" ? row.content_id : "";
      if (!allowed.has(id) || out.has(id)) continue; // 不许新增条目
      const why = clipText(typeof row.why === "string" ? row.why.trim() : "", MAX_WHY_CHARS);
      if (!why) continue;
      out.set(id, why);
    }
    return out;
  }

  function handler(req, res) {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET,POST,DELETE,OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type, x-ai-watcher-client");
    res.setHeader("access-control-max-age", "600");
    if (req.headers?.["x-ai-watcher-client"] === "extension"
      || /^chrome-extension:\/\/[a-p]{32}$/.test(String(req.headers?.origin ?? ""))) {
      noteExtensionSeen();
    }
    dispatch(req, res).catch((error) => fail(res, error));
  }
  handler.noteExtensionSeen = noteExtensionSeen;
  handler.isPaused = () => state.paused;
  handler.getPlaybackState = () => {
    if (state.paused) return null;
    const now = clock.now();
    const fresh = [];
    for (const [key, entry] of playbackStates) {
      if (now - entry.received_at > PLAYBACK_STATE_TTL_MS) {
        playbackStates.delete(key);
        continue;
      }
      // 只认前台可见的视频页：隐藏标签页、非视频页的暂停心跳不能影响正在播放的视频。
      if (entry.tab_active === false || entry.visible === false || !entry.bvid) continue;
      fresh.push(entry);
    }
    if (!fresh.length) return null;
    fresh.sort((a, b) => {
      const aPlaying = a.paused === false ? 0 : 1;
      const bPlaying = b.paused === false ? 0 : 1;
      if (aPlaying !== bPlaying) return aPlaying - bPlaying;
      return b.received_at - a.received_at;
    });
    return { ...fresh[0] };
  };
  return handler;
}

export function canonicalizeUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  const text = rawUrl.trim();
  if (!text) return "";
  let url;
  try {
    url = new URL(text, "https://bilibili.com");
  } catch {
    return text.toLowerCase();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return text.toLowerCase();
  const host = normalizeHost(url.hostname);
  const videoId = bilibiliVideoId(url, host);
  if (videoId) return host + "/video/" + videoId;
  const path = normalizePath(url.pathname);
  const query = filteredQuery(url.searchParams);
  return query ? host + path + "?" + query : host + path;
}

export function canonicalizePartUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  const text = rawUrl.trim();
  if (!text) return "";
  let url;
  try {
    url = new URL(text, "https://bilibili.com");
  } catch {
    return canonicalizeUrl(text);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return canonicalizeUrl(text);
  const host = normalizeHost(url.hostname);
  const videoId = bilibiliVideoId(url, host);
  if (videoId) {
    const rawP = (url.searchParams.get("p") ?? "").trim();
    const part = /^\d+$/.test(rawP) ? Number(rawP) : 1;
    return part >= 2 ? host + "/video/" + videoId + "?p=" + part : host + "/video/" + videoId;
  }
  return canonicalizeUrl(text);
}

export function contentIdFor(platform, canonicalKey) {
  return sha1(String(platform) + String(canonicalKey));
}

export function exposureIdFor(sessionId, contentId, pageContext, visitSeq) {
  return sha1([sessionId, contentId, pageContext, visitSeq].join("|"));
}

export function observationFor(raw, meta) {
  if (!raw || typeof raw !== "object") return null;
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!videoUrl(url) || raw.is_ad === true) return null;
  const canonicalKey = canonicalizeUrl(url);
  if (!canonicalKey) return null;
  const author = clip(raw.author, 80);
  const authorId = raw.author_id == null ? null : String(raw.author_id);
  const tags = normalizeTagList(raw.tags);
  return {
    content_id: contentIdFor(PLATFORM, canonicalKey),
    platform: PLATFORM,
    canonical_key: canonicalKey,
    title: clip(raw.title, 200) ?? "",
    url,
    source_id: authorId ?? (author ? sha1("up|" + author) : null),
    source_name: author,
    duration_s: finiteOrNull(raw.duration_s),
    view_count: finiteOrNull(raw.view_count),
    danmaku_count: finiteOrNull(raw.danmaku_count),
    published_at: finiteOrNull(raw.published_at),
    fetched_at: meta.at,
    desc: clip(raw.desc, MAX_DESC_CHARS) ?? "",
    comments: (Array.isArray(raw.comments) ? raw.comments : [])
      .map((comment) => clip(comment, 200))
      .filter(Boolean)
      .slice(0, MAX_COMMENTS),
    tags,
    topics: [],
    facets: [],
    value_notes: null,
    origin: meta.origin,
    annotation: { status: "pending", model: null, at: null },
  };
}

function normalizeTagList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim();
    if (!tag || [...tag].length > 24 || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeHost(hostname) {
  const host = String(hostname ?? "").toLowerCase();
  return host.replace(/^(www|m|mobile|mbd)\./, "");
}

function normalizePath(pathname) {
  let path = String(pathname ?? "/");
  try {
    path = decodeURI(path);
  } catch {
    // 非法百分号编码保留原样
  }
  path = path.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return path === "" ? "" : path;
}

function bilibiliVideoId(url, host) {
  if (!/^(?:[a-z0-9-]+\.)*bilibili\.com$/.test(host)) return null;
  const fromPath = String(url.pathname ?? "").match(/^\/video\/(BV[0-9A-Za-z]{10}|av\d+)\/?$/i);
  if (fromPath) return normalizeVideoId(fromPath[1]);
  const fromQuery = url.searchParams.get("bvid") ?? url.searchParams.get("bvid_") ?? url.searchParams.get("aid");
  if (fromQuery && /^(BV[0-9A-Za-z]{10}|av\d+|\d+)$/i.test(fromQuery.trim())) {
    return normalizeVideoId(fromQuery.trim());
  }
  return null;
}

function normalizeVideoId(value) {
  if (/^av\d+$/i.test(value)) return "av" + value.slice(2);
  if (/^\d+$/.test(value)) return "av" + value;
  return "BV" + value.slice(2);
}

function filteredQuery(params) {
  const pairs = [];
  for (const [key, value] of params) {
    if (!value) continue;
    if (TRACKING_PARAM.test(key)) continue;
    pairs.push([key, value]);
  }
  // 排序让同一内容的不同参数顺序归并到同一 canonical_key
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  return pairs.map(([key, value]) => key + "=" + value).join("&");
}

function safeStats(store) {
  try {
    const stats = store.stats();
    return {
      counts: { items: 0, exposures: 0, actions: 0, ...(stats?.counts ?? {}) },
      data_mode: stats?.data_mode ?? "empty",
    };
  } catch {
    // 统计失败不该让 /api/status 挂掉
    return { counts: { items: 0, exposures: 0, actions: 0 }, data_mode: "empty" };
  }
}

function safeCredentialStatus(read) {
  if (typeof read !== "function") return { model: "unknown", search: "unknown" };
  try {
    const value = read();
    return { model: value?.model ?? "unknown", search: value?.search ?? "unknown" };
  } catch {
    return { model: "unknown", search: "unknown" };
  }
}

const VALID_AI_AVAILABILITY_STATES = new Set(["ok", "quota_exhausted", "account_disabled"]);
const VALID_AI_AVAILABILITY_SOURCES = new Set(["none", "passive", "desktop"]);

function normalizeAiAvailability(value) {
  const state = typeof value?.state === "string" && VALID_AI_AVAILABILITY_STATES.has(value.state)
    ? value.state
    : "ok";
  if (state === "ok") {
    return { state: "ok", since: null, resets_at: null, source: "none" };
  }
  const source = typeof value?.source === "string" && VALID_AI_AVAILABILITY_SOURCES.has(value.source)
    ? value.source
    : "none";
  return {
    state,
    since: Number.isFinite(value?.since) ? value.since : null,
    resets_at: Number.isFinite(value?.resets_at) ? value.resets_at : null,
    source,
  };
}

function safeLabelerStatus(labeler) {
  try {
    const status = typeof labeler.status === "function" ? labeler.status() : null;
    return status && typeof status === "object" ? status : {};
  } catch {
    return {};
  }
}

function readPaused(store) {
  try {
    return typeof store.getConfig === "function" ? store.getConfig("paused") === "true" : false;
  } catch {
    return false;
  }
}

function persistPaused(store, paused) {
  try {
    if (typeof store.setConfig === "function") store.setConfig("paused", paused ? "true" : "false");
  } catch {
    // 暂停状态落盘失败不影响本次会话
  }
}

function nullLabeler() {
  return {
    enqueue: () => 0,
    status: () => ({ mode: "off", cached: 0, pending: 0, queued: 0, inflight: 0, labeled: 0, unlabeled: 0, narrative_cached: false, model: null }),
    labelNow: async () => [],
    narrative: async () => ({ narrative: "", suggestions: [], model: null, cached: false, degraded: true }),
  };
}

function sendCoreUnavailable(res, error) {
  const detail = error?.message ? "：" + String(error.message).slice(0, 200) : "";
  sendJSON(res, 503, {
    ok: false,
    error: { code: "CORE_UNAVAILABLE", message: "分析核心不可用" + detail },
  });
}

function sendJSON(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(text);
}

function fail(res, error) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof HttpError) {
    sendJSON(res, error.status, { ok: false, error: { code: error.code, message: error.message } });
    return;
  }
  sendJSON(res, 500, { ok: false, error: { code: "INTERNAL", message: "服务内部错误" } });
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "PAYLOAD_TOO_LARGE", "请求体超过 " + limit + " 字节"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", (error) => reject(error));
  });
}

async function readJSON(req) {
  const text = await readBody(req);
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError(400, "BAD_REQUEST", "请求体必须是 JSON 对象");
    }
    return parsed;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "INVALID_JSON", "请求体不是合法 JSON");
  }
}

function requireString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "BAD_REQUEST", field + " 必须是非空字符串");
  }
  return value.trim();
}

function asOrigin(value) {
  return value === "synthetic" || value === "reference" ? value : "real";
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function clampUnit(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, num));
}

function finiteOrNull(value) {
  const num = typeof value === "string" ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) ? num : null;
}

function clip(value, max) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const chars = [...trimmed];
  return chars.length > max ? chars.slice(0, max).join("") : trimmed;
}

function sha1(text) {
  return createHash("sha1").update(String(text)).digest("hex");
}
