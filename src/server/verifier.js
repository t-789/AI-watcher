// 内容核验编排（docs/VERIFY-SPEC.md）。
// 薄的一层：确定性的部分（门控、覆盖、来源分级与去重、档位聚合、文案）走 src/core；
// AI 只负责抽断言与逐来源判断立场（ai.js 是唯一 LLM 出口），检索只走 search.js（唯一检索出口）。
import { createHash, randomUUID } from "node:crypto";
import { gateVerification, aggregateVerdict, pickPopup } from "../core/verify.js";
import { coverageRatio, gaps, watchedSeconds } from "../core/coverage.js";
import { selectForJudgement } from "../core/sources.js";
import { renderVerdict } from "../core/verify-text.js";
import { SEARCH, VERIFY, VERIFY_PLAN } from "../core/constants.js";
import {
  PLAN_VERSION, HARD_ANCHOR_KINDS, createBudget, budgetCheck, budgetSpend, budgetSummary, gapOf, mergeDeferred, refineStopReason,
} from "../core/verify-plan.js";

// search.js 里"没配好"的原因统一成 disabled；其余原样（budget_exhausted / all_engines_suspended / unreachable / timeout / bad_query）
const DISABLED_REASONS = new Set(["no_api_key", "banned_host", "bad_base_url"]);
// 这些"不确定"原因值得补问另一家服务商：证据不够，而不是服务故障（故障由备用链自己处理）
const ESCALATE_REASONS = new Set(["no_sources", "only_low_tier", "no_relevant", "single_source", "insufficient_support", "conflict_unclear"]);

export function createVerifier(deps = {}) {
  const store = deps.store;
  const ai = deps.ai;
  const search = deps.search ?? null;
  const now = deps.now ?? (() => Date.now());
  const log = typeof deps.log === "function" ? deps.log : () => {};
  const ttlMs = deps.ttlMs ?? SEARCH.cacheTtlMs; // 已存结论的有效期，与检索缓存一致
  if (!store || !ai) throw new TypeError("createVerifier requires store and ai");

  // 核验策略（docs/PLAN-AGENT-SEARCH.md §5）：研发阶段默认 legacy，显式 VERIFY_SEARCH_STRATEGY=agent 才启用。
  const strategy = deps.strategy === "agent" ? "agent" : "legacy";
  const planLimits = { ...VERIFY_PLAN.budgets, ...(deps.planBudgets ?? {}) };

  const config = deps.schedule ?? {};
  const bounded = (key, fallback, min, max) => Number.isFinite(Number(config[key])) ? Math.max(min, Math.min(max, Number(config[key]))) : fallback;
  const schedule = { fraction: bounded("fraction", 0.2, 0.05, 1), min_seconds: 30, max_seconds: 180,
    cooldown_ms: bounded("cooldown_ms", 60000, 30000, 600000), min_new_chars: bounded("min_new_chars", 120, 40, 1000), auto_daily_limit: 6 };
  const running = new Map(); // content_id -> Promise（同一内容并发只跑一次）

  const memoryRounds = new Map();
  const roundsFor = (id) => store.getDebug?.("verify_round", id) ?? memoryRounds.get(id) ?? [];
  function saveRound(round) {
    if (store.putDebug) store.putDebug(round);
    else {
      const rows = memoryRounds.get(round.content_id) ?? [];
      const i = rows.findIndex((r) => r.id === round.id);
      if (i >= 0) rows[i] = { ...round }; else rows.push({ ...round });
      memoryRounds.set(round.content_id, rows);
    }
  }
  // 越过门控的结论（gate_override）与用户已标记「判错了」的结论都不参与自动弹窗挑选
  const openable = (list) => (Array.isArray(list) ? list : []).filter((v) => v && v.gate_override !== true && v.user_disputed !== true);

  // 这条断言的核对对象（硬锚点）：对象 + 年份/型号锚点。立场判断据此校验引文讲的是不是同一个对象。
  function anchorsOf(claim) {
    const out = [];
    if (typeof claim?.context?.entity === "string" && claim.context.entity) out.push(claim.context.entity);
    for (const anchor of Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []) {
      if (HARD_ANCHOR_KINDS.includes(anchor?.kind) && typeof anchor.quote === "string" && anchor.quote) out.push(anchor.quote);
    }
    return [...new Set(out)];
  }
  const segmentKey = (seg) => createHash("sha1").update(JSON.stringify([seg.t, seg.text])).digest("hex");
  function inputSnapshot(contentId, retry = false) {
    const all = store.getSegments?.(contentId) ?? [];
    const rounds = roundsFor(contentId);
    const processed = new Set(rounds.filter((r) => ["done", "no_claims"].includes(r.status)).flatMap((r) => r.input_keys ?? []));
    let pending = all.filter((s) => !processed.has(segmentKey(s)));
    if (retry && !pending.length) {
      const keys = new Set(rounds.at(-1)?.input_keys ?? []);
      pending = all.filter((s) => keys.has(segmentKey(s)));
    }
    // 本轮"新"字幕仍有预算（决定排队与进度）；但送给模型的是**整条视频已采集的字幕**——
    // 一句话的主语常落在此前几段里，只给新字幕模型就看不懂"12亿信徒"指的是什么（VERIFY-SPEC §4）。
    const chosen = []; let chars = 0;
    for (const seg of pending) {
      if (chars + seg.text.length > 3300) break;
      chosen.push(seg); chars += seg.text.length;
    }
    const ids = new Set(chosen.map(segmentKey));
    // 全文有上限（防御性，不针对真实视频：一条视频的字幕通常只有几千字）
    const segments = []; let kept = 0;
    for (const seg of [...all].sort((a, b) => a.t - b.t)) {
      if (kept + seg.text.length > VERIFY.maxTranscriptChars) break;
      kept += seg.text.length;
      segments.push({ ...seg, is_new: ids.has(segmentKey(seg)) });
    }
    const fresh = segments.filter((seg) => seg.is_new);
    const item = store.getItem(contentId);
    return {
      segments,
      fresh_segments: fresh,
      transcript_chars: kept,
      input_keys: [...ids],
      new_chars: chars,
      input_version: createHash("sha1").update(JSON.stringify([item?.title, item?.desc, segments])).digest("hex"),
    };
  }

  // 抽取 / 规划：legacy 走旧抽取；agent 走"抽断言 + 问题 + 锚点 + 首个查询"的一次调用。
  // 模型不可用一律如实降级，不能伪装成"没有可核验事实"。
  async function extract(contentId, item, segments) {
    const input = { title: item.title, desc: item.desc, comments: item.comments, segments };
    let out = null;
    if (strategy === "agent") {
      if (typeof ai.planVerification !== "function") return { claims: [], deferred: [], degraded: true };
      out = await ai.planVerification(input);
      out = { ...out, claims: Array.isArray(out.claims) ? out.claims : [], deferred: Array.isArray(out.deferred) ? out.deferred : [] };
    } else {
      out = await ai.extractClaims(input);
    }
    return await narrowClaim(contentId, item, out);
  }

  // 抽出来的是候选（≤8），再花一次调用挑值得核的 ≤3 条。选择失败就保留原候选前 3 条，
  // 不因为筛选器挂了就少核（VERIFY-SPEC §4）。
  async function narrowClaim(contentId, item, out) {
    // 送的是全文，所以每轮都会重新看到已经核过的句子：优先把名额留给**还没核过**的，
    // 否则新字幕永远轮不到（旧句子每轮都被选中、又被复用）。
    // 但如果这一轮根本没有新东西可核，就照旧用旧句子——阶段 1 的展示要靠它们挂上已存结论。
    const all = Array.isArray(out?.claims) ? out.claims : [];
    const verified = new Set((store.getVerifications?.(contentId) ?? []).map((v) => v?.claim?.text).filter(Boolean));
    const unverified = all.filter((claim) => !verified.has(claim.text));
    const candidates = unverified.length ? unverified : all;
    const skipped = all.length - candidates.length;
    if (candidates.length <= 1 || typeof ai.selectClaims !== "function") {
      return { ...out, claims: candidates.slice(0, VERIFY.maxClaims), selection: { degraded: false, candidate_count: candidates.length, skipped_verified: skipped, picked: candidates.slice(0, VERIFY.maxClaims).map((_, index) => index) } };
    }
    let selection = null;
    try {
      selection = await ai.selectClaims({ title: item.title, claims: candidates, skip: [...verified] });
    } catch {
      selection = null;
    }
    if (!selection || selection.degraded === true || !Array.isArray(selection.picked)) {
      return { ...out, claims: candidates.slice(0, VERIFY.maxClaims), selection: { degraded: true, candidate_count: candidates.length, skipped_verified: skipped } };
    }
    const picked = new Set(selection.picked);
    const claims = candidates.filter((_, index) => picked.has(index)).slice(0, VERIFY.maxClaims);
    // 模型判断为公认常识、且不含可错的量：不花检索，但仍然留痕（面板按"待解析"展示，不伪装成已核验）
    const knownIndices = new Set((selection.skipped_known ?? []).map((entry) => entry.i));
    const known = candidates
      .map((claim, index) => ({ claim, index, why: (selection.skipped_known ?? []).find((e) => e.i === index)?.why ?? null }))
      .filter((entry) => knownIndices.has(entry.index))
      .map((entry) => ({ quote: entry.claim.text, reason: "common_knowledge", missing: entry.why ?? "模型判断为公认常识", from: "claim", i: null, t: entry.claim.t ?? null }));
    return {
      ...out,
      claims,
      deferred: [...(Array.isArray(out?.deferred) ? out.deferred : []), ...known],
      selection: {
        degraded: false,
        candidate_count: candidates.length,
        skipped_verified: skipped,
        picked: selection.picked,
        reasons: claims.map((claim) => selection.reasons?.[candidates.indexOf(claim)] ?? null),
        cached: selection.cached === true,
      },
    };
  }

  // 阶段 1 + 已存的核验结论：GET 用，不触发检索。
  // options.overrideGate：用户手动越过门控（docs/VERIFY-SPEC.md §3）。只由手动点击触发，
  // 结论打 gate_override，永不进入自动弹窗。
  async function verify(contentId, snapshot = null, options = {}) {
    const item = store.getItem(contentId);
    if (!item) return { gate: { status: "not_found", reason: "没有这条内容" }, claims: [] };

    const gate = gateVerification(item);
    const segments = snapshot?.segments ?? (typeof store.getSegments === "function" ? store.getSegments(contentId) : []);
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
    const transcript = {
      segments: segments.length,
      chars: segments.reduce((acc, seg) => acc + seg.text.length, 0),
      subtitle_seen: cov?.subtitle_seen === true,
    };
    const status = running.has(contentId) ? "running" : "idle";
    const override = options.overrideGate === true && gate.status !== "eligible";
    const base = { strategy, gate, gate_override: override, coverage, transcript, claims: [], basis: "metadata_only", degraded: false, search: searchStatus(search), status, verifications: [], popup: null };
    if (gate.status !== "eligible" && !override) return base;

    const extracted = await extract(contentId, item, segments);
    const basis = segments.length === 0 ? "metadata_only" : coverage.ratio != null && coverage.ratio < 0.9 ? "partial_transcript" : "transcript";
    const stored = typeof store.getVerifications === "function" ? store.getVerifications(contentId) : [];
    const claims = extracted.claims.map((claim) => {
      const verification = stored.find((v) => v?.claim?.text === claim.text && JSON.stringify(v.claim.context ?? null) === JSON.stringify(claim.context ?? null)) ?? null;
      return {
        ...claim,
        // 断言出现在用户没看的区间里：字幕只来自屏幕上显示过的部分，所以实践中几乎恒为 false（见 VERIFY-SPEC §4）
        in_skipped_part: claim.t != null && Array.isArray(skipped) ? skipped.some(([a, b]) => claim.t >= a && claim.t < b) : null,
        verification,
      };
    });
    const verifications = claims.map((c) => c.verification).filter(Boolean);
    const final = { ...base, claims, selection: extracted.selection ?? null, basis, degraded: extracted.degraded === true, truncated: extracted.truncated === true, model: extracted.model, cached: extracted.cached === true, plan_version: extracted.plan_version ?? null, deferred: extracted.deferred ?? [], verifications };
    // 越过门控得到的结论只给用户看，永不主动弹（取向：默认安静、假阳性最不可接受）
    final.popup = pickPopup(openable(claims.map((c) => c.verification)));
    if (verifications.length && status === "idle") final.status = "done";
    return final;
  }

  // 只读已存结论：浮层轮询用。不调模型、不检索（GET 默认路径会按当前字幕重新抽断言，字幕在增长时每次都是新请求）。
  function peek(contentId) {
    const item = store.getItem(contentId);
    if (!item) return { gate: { status: "not_found", reason: "没有这条内容" }, verifications: [], popup: null, status: "idle" };
    const gate = gateVerification(item);
    const cov = typeof store.getCoverage === "function" ? store.getCoverage(contentId) : null;
    const duration = cov?.duration_s ?? item.duration_s ?? null;
    const intervals = cov?.intervals ?? [];
    const segments = typeof store.getSegments === "function" ? store.getSegments(contentId) : [];
    const verifications = gate.status === "eligible" && typeof store.getVerifications === "function" ? store.getVerifications(contentId) : [];
    const rounds = roundsFor(contentId);
    const last = rounds.at(-1) ?? null;
    let status = running.has(contentId) ? "running" : last?.status === "running" ? "interrupted" : last?.status ?? (verifications.length ? "done" : "idle");
    // 后续轮次只处理新字幕，可能刚好没抽到新断言（no_claims）；但已有结论还在，
    // 界面不能因此退回"没有可核验的说法"——那是最后一轮的结论，不是这条内容的结论。
    if (status === "no_claims" && verifications.length) status = "done";
    return {
      strategy,
      gate,
      coverage: { ratio: coverageRatio(intervals, duration), watched_s: watchedSeconds(intervals), duration_s: duration },
      transcript: { segments: segments.length, chars: segments.reduce((n, s) => n + s.text.length, 0), subtitle_seen: cov?.subtitle_seen === true },
      status,
      verifications,
      popup: pickPopup(openable(verifications)),
      peek: true,
      last_round: last,
      // 待解析记录（指代/缺条件）：只展示，不猜测；有界保存，新依据来了按轮次重新考虑
      deferred: Array.isArray(last?.deferred) ? last.deferred : [],
      rounds: rounds.length,
      pending_chars: inputSnapshot(contentId).new_chars,
      search: searchStatus(search),
      schedule,
    };
  }

  // 一轮评估：一批检索结果 → 选来源 → 判断立场 → 聚合。返回 { verdict, model, notes }。
  async function evaluate(claim, found, t) {
    // 原始结果为 0 条（没有被过滤丢弃）且有引擎无响应 → 不是"没搜到"，而是"没搜成"：不能说"没有检索到相关来源"
    const droppedTotal = Object.values(found.notes?.dropped ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const enginesDown = found.ok && (found.results?.length ?? 0) === 0 && droppedTotal === 0 && (found.notes?.unresponsive_engines?.length ?? 0) > 0;
    if (!found.ok || enginesDown) {
      const reason = enginesDown ? "engines_unresponsive" : found.notes?.reason ?? "unreachable";
      return { verdict: aggregateVerdict({ claim, search: { ok: false, reason: DISABLED_REASONS.has(reason) ? "disabled" : reason }, now: t, checkedAt: t }), model: null, notes: { reason, from_cache: found.notes?.from_cache === true, attempts: found.notes?.attempts ?? null, dropped: found.notes?.dropped ?? {} } };
    }
    const { judged, related, dropped } = selectForJudgement(found.results, claim);
    let model = null;
    let judgeOk = true;
    let withStance = judged.map((s) => ({ ...s, stance: "irrelevant", quote: null, diff: null }));
    if (judged.length) {
      const out = await ai.judgeStances({ claim, sources: judged, anchors: anchorsOf(claim) });
      model = out.model ?? null;
      if (out.degraded) judgeOk = false;
      else {
        const byId = new Map(out.stances.map((s) => [s.source_id, s]));
        withStance = judged.map((s) => ({ ...s, ...(byId.get(s.source_id) ?? { stance: "irrelevant", quote: null, diff: null }) }));
      }
    }
    const verdict = aggregateVerdict({ claim, judged: withStance, related, search: { ok: true }, judgeOk, now: t, checkedAt: found.notes?.fetched_at ?? t });
    const notes = { from_cache: found.notes?.from_cache === true, unresponsive_engines: found.notes?.unresponsive_engines ?? [], dropped: { ...found.notes?.dropped, ...dropped }, attempts: found.notes?.attempts ?? null };
    // judged 带 snippet 与 stance：补查规划要看"摘要到底缺什么"，不能只看结论
    return { verdict, model, notes, judged: withStance };
  }

  // 同一 URL（忽略参数与尾斜杠）只留第一次出现的，保持主服务商的结果在前
  function mergeResults(a, b) {
    const seen = new Set();
    const out = [];
    for (const r of [...(a ?? []), ...(b ?? [])]) {
      let key = r?.url ?? "";
      try {
        const u = new URL(key);
        key = u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "");
      } catch {
        // 非法 URL 交给 selectForJudgement 去丢弃
      }
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  }

  // 单条断言走哪条链路由策略决定；两者都落同一张结论表，但复用身份带 strategy，互不冒充。
  async function verifyClaim(contentId, claim, ctx, budget = null, claimIndex = 0, signal = null, onStep = null) {
    if (strategy === "agent") return verifyClaimAgent(contentId, claim, ctx, budget, claimIndex, signal, onStep);
    return verifyClaimLegacy(contentId, claim, ctx);
  }

  function persistVerdict(contentId, claim, verdict) {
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

  // legacy：检索 → 评估 →（结论不确定且还有没问过的服务商时）补问一次、合并重判 → 文案 → 落库
  async function verifyClaimLegacy(contentId, claim, ctx) {
    const found = search ? await search.search(claim.query) : { ok: false, notes: { reason: "disabled" } };
    const t = now();
    let { verdict, model, notes } = await evaluate(claim, found, t);
    let provider = found.provider ?? search?.provider ?? null; // 备用链里是实际给出结果的那一家
    let escalation = null;

    // 两家覆盖互补（真机：「3744 控色分区」只有 SearXNG 搜得到印证页，「Cortex-X1」只有 SearXNG 搜得到维基百科）。
    // 只有在结论**不确定**时才补问另一家：多花这些断言的一次检索与一次判断，换更完整的证据。
    if (verdict.verdict === "undetermined" && ESCALATE_REASONS.has(verdict.reason) && Array.isArray(search?.providerNames) && found.ok) {
      const asked = (found.notes?.attempts ?? [{ provider: found.provider }]).map((a) => a.provider);
      const remaining = search.providerNames.filter((name) => !asked.includes(name));
      if (remaining.length) {
        const alt = await search.search(claim.query, { only: remaining });
        if (alt.ok && alt.results.length > 0) {
          const merged = { ...found, results: mergeResults(found.results, alt.results), notes: { ...found.notes, attempts: [...(found.notes?.attempts ?? []), ...(alt.notes?.attempts ?? [])], fetched_at: Math.min(found.notes?.fetched_at ?? t, alt.notes?.fetched_at ?? t) } };
          const beforeReason = verdict.reason;
          const second = await evaluate(claim, merged, now());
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

    verdict.text = renderVerdict(verdict, { basis: ctx.basis, coverage: ctx.coverage });
    verdict.model = model;
    verdict.search_provider = provider;
    verdict.search_notes = notes ? { ...notes, escalation } : escalation ? { escalation } : null;
    if (ctx.gateOverride) verdict.gate_override = true;
    return persistVerdict(contentId, claim, verdict);
  }

  // agent：计划查询 → 检索 → 判断聚合 →（未定且预算允许）模型提一次改写 → 合并去重 → 重新判断 → 落库。
  // 预算、期限、重复查询、锚点丢失与"改写后不再循环"都由代码执行（src/core/verify-plan.js）。
  // onStep：一条步骤生成/更新时就交给编排层落库，peek 才能在轮次运行中看到「正在查找资料 / 正在补充查证」。
  async function verifyClaimAgent(contentId, claim, ctx, budget = null, claimIndex = 0, signal = null, onStep = null) {
    const startedAt = now();
    const scratch = budget ?? createBudget({ startedAt, limits: planLimits });
    const plan = claim.plan ?? {};
    const primaryQuery = (typeof plan.query === "string" && plan.query) || claim.query;
    const searchClaim = { ...claim, query: primaryQuery };
    const seen = [primaryQuery];
    const steps = [];
    const providers = [];
    const externalBefore = scratch.external;
    let cachedHits = 0;
    let judgeCalls = 0;
    let refineCalls = 0;

    // 步骤分两次落库：发起前记 ok:null（浮层据此显示进度），完成后同一条对象补上结果
    const record = (entry) => {
      steps.push(entry);
      if (onStep) onStep(entry);
      return entry;
    };

    async function fetchOnce(query, step) {
      if (!search) return { ok: false, notes: { reason: "disabled", requests: 0 }, blocked: null };
      const check = budgetCheck(scratch, { kind: "search", claimIndex, nowMs: now() });
      if (!check.ok) {
        record({ step, query, ok: false, requests: 0, reason: check.reason, at_ms: now() - startedAt });
        return { ok: false, notes: { reason: check.reason, requests: 0 }, blocked: check.reason };
      }
      const left = Math.min(
        scratch.limits.maxExternalRequestsPerRound - scratch.external,
        scratch.limits.maxExternalRequestsPerClaim - (scratch.per_claim[claimIndex] ?? 0),
      );
      const entry = record({ step, query, ok: null, requests: 0, from_cache: false, reason: null, at_ms: now() - startedAt });
      const found = await search.search(query, { maxRequests: Math.max(1, left), signal });
      const used = Number.isFinite(found.notes?.requests) ? found.notes.requests : found.notes?.from_cache ? 0 : 1;
      if (used) budgetSpend(scratch, { kind: "search", claimIndex, count: used });
      if (found.notes?.from_cache === true) {
        cachedHits += 1;
        budgetSpend(scratch, { kind: "cache" });
      }
      if (found.provider) providers.push(found.provider);
      Object.assign(entry, { ok: found.ok === true, requests: used, from_cache: found.notes?.from_cache === true, reason: found.ok ? null : found.notes?.reason ?? "unreachable", at_ms: now() - startedAt });
      if (onStep) onStep(entry);
      return { ...found, blocked: null };
    }

    const first = await fetchOnce(primaryQuery, "search");
    judgeCalls += 1;
    budgetSpend(scratch, { kind: "model" });
    let { verdict, model, notes, judged } = await evaluate(searchClaim, first, now());
    let stopReason = null;
    let refine = null;

    const gap = gapOf(verdict);
    // 首次检索就没跑成（额度/期限）时，停止原因就是那个原因，不要盖成"不可补查"
    const blocked = first.blocked ?? refineStopReason({ gap, budget: scratch, claimIndex, nowMs: now() });
    if (blocked) stopReason = blocked;
    else {
      budgetSpend(scratch, { kind: "refine", claimIndex });
      refineCalls += 1;
      budgetSpend(scratch, { kind: "model" });
      const decision = await ai.refineSearchPlan({
        claim: searchClaim,
        plan,
        gap,
        asked: seen,
        sources: (Array.isArray(judged) ? judged : []).map((s) => ({ source_id: s.source_id, stance: s.stance, title: s.title, snippet: s.snippet, site: s.site })),
      });
      record({ step: "refine", action: decision.action ?? "stop", query: decision.query ?? "", reason: decision.reason ?? null, at_ms: now() - startedAt });
      if (decision.degraded === true) stopReason = "model_unavailable";
      else if (decision.action !== "search") stopReason = decision.reason ?? "model_stop";
      else {
        seen.push(decision.query);
        const second = await fetchOnce(decision.query, "refine_search");
        refine = { query: decision.query, ok: second.ok === true, added: 0, reason: second.ok ? null : second.notes?.reason ?? "unreachable", before_reason: verdict.reason ?? null };
        if (second.blocked) stopReason = second.blocked;
        else if (second.ok && (second.results?.length ?? 0) > 0) {
          // 补查不删除首次的任何候选：两份结果合并去重后重新判断（来源选择仍是确定性规则）
          const merged = {
            ...second,
            results: mergeResults(first.results, second.results),
            notes: {
              ...second.notes,
              attempts: [...(first.notes?.attempts ?? []), ...(second.notes?.attempts ?? [])],
              fetched_at: Math.min(first.notes?.fetched_at ?? startedAt, second.notes?.fetched_at ?? startedAt),
            },
          };
          const again = await evaluate(searchClaim, merged, now());
          judgeCalls += 1;
          budgetSpend(scratch, { kind: "model" });
          refine.added = second.results.length;
          verdict = again.verdict;
          model = again.model ?? model;
          notes = again.notes;
          record({ step: "merge", queries: [...seen], added: refine.added, at_ms: now() - startedAt });
        } else {
          // 补查失败或没有新结果：保留首次证据与结论，只记录降级原因
          stopReason = second.ok ? "no_added_evidence" : "refine_failed";
        }
      }
    }

    verdict.text = renderVerdict(verdict, { basis: ctx.basis, coverage: ctx.coverage });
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
      },
      gap,
      steps,
      stop_reason: stopReason,
      refine,
      requests: { external: scratch.external - externalBefore, cached: cachedHits, model: judgeCalls + refineCalls },
      escalation: null, // agent 不再叠加旧的"无感补问另一家"链：兜底与补查共用同一份预算
    };
    if (ctx.gateOverride) verdict.gate_override = true;
    return persistVerdict(contentId, claim, verdict);
  }

  // 运行时故障（检索/判断不可用）是临时的，不能当作"已核验"缓存住，下次点核验要重试
  const TRANSIENT = new Set(["search_unavailable", "judge_unavailable"]);
  // 复用身份带策略：agent 结论不会被 legacy 复用（反之亦然），切回只影响新轮次，不删历史结论。
  const strategyOf = (stored) => (stored?.strategy === "agent" ? "agent" : "legacy");
  const fresh = (stored) => Boolean(stored) && strategyOf(stored) === strategy && stored.source_policy_version === VERIFY.sourcePolicyVersion && !TRANSIENT.has(stored.reason) && Number.isFinite(stored.checked_at) && now() - stored.checked_at < ttlMs;

  // 完整流程：已存且未过期的断言直接复用（force 忽略）；其余顺序跑（检索本身就是串行 + 限速的）
  async function runPipeline(contentId, options) {
    const snapshot = inputSnapshot(contentId, true);
    const round = { id: randomUUID(), kind: "verify_round", content_id: contentId, at: now(),
      trigger: options.trigger === "auto" ? "auto" : "manual", status: "running", strategy,
      input_version: snapshot.input_version, input_keys: snapshot.input_keys, new_chars: snapshot.new_chars,
      input_range: snapshot.fresh_segments.length ? [snapshot.fresh_segments[0].t, snapshot.fresh_segments.at(-1).t] : null,
      // 只记录本轮"新"字幕（模型看到的是全文，但诊断记录不该被全文撑大）
      input_segments: snapshot.fresh_segments.map((s) => ({ t: s.t, text: s.text })),
      transcript_chars: snapshot.transcript_chars,
      received_chars: (store.getSegments?.(contentId) ?? []).reduce((n, s) => n + s.text.length, 0),
      reused: 0, checked: 0, errors: [], results: [],
      // agent 才有：预算、期限、逐条步骤、缺口与停止原因、待解析记录
      steps: [], gaps: [], deferred: [], requests: null, plan_limits: null, deadline_exceeded: false,
      title: store.getItem(contentId)?.title ?? "",
    };
    saveRound(round);
    const budget = strategy === "agent" ? createBudget({ startedAt: now(), limits: planLimits }) : null;
    const controller = new AbortController();
    const timer = budget ? setTimeout(() => controller.abort(), Math.max(1000, budget.limits.roundDeadlineMs)) : null;
    if (timer && typeof timer.unref === "function") timer.unref();
    try {
      const base = await verify(contentId, snapshot, { overrideGate: options.overrideGate === true });
      round.gate_override = base.gate_override === true;
      round.coverage = base.coverage;
      round.basis = base.basis;
      round.claim_count = base.claims.length;
      round.selection = base.selection ?? null;
      round.extract_cached = base.cached === true;
      round.extract_truncated = base.truncated === true;
      // 待解析记录有界累计：新输入排前面，同一句只留一条，超过上限就丢最旧的
      round.deferred = mergeDeferred(
        roundsFor(contentId).filter((r) => r.id !== round.id).flatMap((r) => r.deferred ?? []),
        base.deferred ?? [],
      );
      if (round.deferred.length) saveRound(round); // 先落一次：歧义样本在轮次运行中就该看得见
      if (base.gate.status !== "eligible" && base.gate_override !== true) round.status = base.gate.status;
      else if (base.degraded) { round.status = "failed"; round.errors.push(strategy === "agent" ? "plan_unavailable" : "extract_unavailable"); }
      else {
        for (const [index, claim] of base.claims.entries()) {
          if (!options.force && fresh(claim.verification)) { round.reused++; round.results.push(claim.verification); continue; }
          // 总期限到了就不再发起新请求：未跑完的断言如实记为未完成，不当作核验成功
          if (budget && now() >= budget.deadline_at) {
            round.deadline_exceeded = true;
            if (!round.errors.includes("deadline")) round.errors.push("deadline");
            break;
          }
          // 同一条步骤对象可能被写两次（发起时 ok:null、完成时补结果）：按对象身份就地更新，不重复记
          const written = new Map();
          const onStep = (step) => {
            const existing = written.get(step);
            if (existing) Object.assign(existing, step);
            else {
              const entry = { claim: index, ...step };
              written.set(step, entry);
              round.steps.push(entry);
            }
            saveRound(round);
          };
          try {
            const verdict = await verifyClaim(contentId, claim, { basis: base.basis, coverage: base.coverage, gateOverride: base.gate_override === true }, budget, index, controller.signal, onStep);
            round.checked++;
            round.results.push(verdict);
            if (TRANSIENT.has(verdict.reason)) round.errors.push(verdict.reason);
            const trace = verdict.search_notes;
            if (trace?.strategy === "agent") {
              round.gaps.push({ claim: index, gap: trace.gap ?? null, stop_reason: trace.stop_reason ?? null, queries: [...new Set((trace.steps ?? []).filter((s) => s.query).map((s) => s.query))] });
            }
          } catch {
            round.errors.push("claim_failed");
          }
        }
        round.status = round.errors.length ? "failed" : base.claims.length ? "done" : "no_claims";
      }
    } catch {
      round.status = "failed";
      round.errors.push("pipeline_failed");
    } finally {
      if (timer) clearTimeout(timer);
      round.requests = budgetSummary(budget);
      round.plan_limits = budget ? { ...budget.limits } : null;
      round.finished_at = now();
      round.elapsed_ms = Math.max(0, round.finished_at - round.at);
      round.search = searchStatus(search);
      saveRound(round);
    }
    return { ...peek(contentId), status: round.status };
  }

  function run(contentId, options = {}) {
    if (running.has(contentId)) return running.get(contentId);
    const job = runPipeline(contentId, options).finally(() => running.delete(contentId));
    running.set(contentId, job);
    return job;
  }

  async function start(contentId, options = {}) {
    if (running.has(contentId)) return { status: "running" };
    const rounds = roundsFor(contentId);
    const last = rounds.at(-1);
    if (options.trigger === "auto") {
      const coverage = store.getCoverage?.(contentId);
      const threshold = Math.max(schedule.min_seconds, Math.min(schedule.max_seconds, (coverage?.duration_s || 150) * schedule.fraction));
      if (watchedSeconds(coverage?.intervals ?? []) < threshold) return { status: "waiting", reason: "need_watch" };
      const recent = rounds.filter((r) => r.trigger === "auto" && now() - r.at < 86400000);
      if (recent.length >= schedule.auto_daily_limit) return { status: "waiting", reason: "auto_daily_limit" };
      if (last && now() - last.at < schedule.cooldown_ms) return { status: "waiting", reason: "cooldown" };
      if (last && inputSnapshot(contentId).new_chars < schedule.min_new_chars) return { status: "waiting", reason: "need_new_text" };
    }
    if (!options.force && last && ["done", "no_claims"].includes(last.status) && now() - last.at < ttlMs && !inputSnapshot(contentId).new_chars && (last.status === "no_claims" || (store.getVerifications?.(contentId) ?? []).every(fresh))) return { status: last.status };
    run(contentId, options).catch(() => log("[verifier] run failed"));
    return { status: "running" };
  }

  return { verify, peek, run, start, isRunning: (contentId) => running.has(contentId) };
}

function searchStatus(search) {
  if (!search || typeof search.status !== "function") return { mode: "disabled" };
  const st = search.status();
  const out = { mode: st.mode, provider: st.provider, reason: st.reason ?? null, budget: st.budget };
  if (Array.isArray(st.providers)) out.providers = st.providers.map((p) => ({ provider: p.provider, mode: p.mode, reason: p.reason ?? null, budget: p.budget, blocked: p.blocked ?? null }));
  return out;
}
