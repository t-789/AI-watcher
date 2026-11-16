// 内容核验编排（docs/VERIFY-SPEC.md）。
// 薄的一层：确定性的部分（门控、覆盖、来源分级与去重、档位聚合、文案）走 src/core；
// AI 只负责抽断言与逐来源判断立场（ai.js 是唯一 LLM 出口），检索只走 search.js（唯一检索出口）。
import { createHash, randomUUID } from "node:crypto";
import { gateVerification, aggregateVerdict, pickPopup } from "../core/verify.js";
import { coverageRatio, gaps, watchedSeconds } from "../core/coverage.js";
import { selectForJudgement } from "../core/sources.js";
import { renderVerdict } from "../core/verify-text.js";
import { SEARCH, VERIFY } from "../core/constants.js";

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
    const chosen = []; let chars = 0;
    for (const seg of pending) {
      if (chars + seg.text.length > 3300) break;
      chosen.push(seg); chars += seg.text.length;
    }
    const ids = new Set(chosen.map(segmentKey));
    // 只补时间相邻的上下文，不把不同跳转区间拼接成完整句子。
    let contextChars = 0;
    const context = all.filter((s) => chosen.some((c) => Math.abs(c.t - s.t) <= 12) && !ids.has(segmentKey(s)))
      .filter((s) => { contextChars += s.text.length; return contextChars <= 700; });
    const segments = [...chosen.map((s) => ({ ...s, is_new: true })), ...context.map((s) => ({ ...s, is_new: false }))].sort((a, b) => a.t - b.t);
    const item = store.getItem(contentId);
    return { segments, input_keys: [...ids], new_chars: chars, input_version: createHash("sha1").update(JSON.stringify([item?.title, item?.desc, segments])).digest("hex") };
  }

  // 阶段 1 + 已存的核验结论：GET 用，不触发检索
  async function verify(contentId, snapshot = null) {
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
    const base = { gate, coverage, transcript, claims: [], basis: "metadata_only", degraded: false, search: searchStatus(search), status, verifications: [], popup: null };
    if (gate.status !== "eligible") return base;

    const extracted = await ai.extractClaims({ title: item.title, desc: item.desc, comments: item.comments, segments });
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
    const final = { ...base, claims, basis, degraded: extracted.degraded === true, truncated: extracted.truncated === true, model: extracted.model, cached: extracted.cached === true, verifications };
    final.popup = pickPopup(claims.map((c) => c.verification));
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
    const status = running.has(contentId) ? "running" : last?.status === "running" ? "interrupted" : last?.status ?? (verifications.length ? "done" : "idle");
    return {
      gate,
      coverage: { ratio: coverageRatio(intervals, duration), watched_s: watchedSeconds(intervals), duration_s: duration },
      transcript: { segments: segments.length, chars: segments.reduce((n, s) => n + s.text.length, 0), subtitle_seen: cov?.subtitle_seen === true },
      status,
      verifications,
      popup: pickPopup(verifications),
      peek: true,
      last_round: last,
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
      const out = await ai.judgeStances({ claim, sources: judged });
      model = out.model ?? null;
      if (out.degraded) judgeOk = false;
      else {
        const byId = new Map(out.stances.map((s) => [s.source_id, s]));
        withStance = judged.map((s) => ({ ...s, ...(byId.get(s.source_id) ?? { stance: "irrelevant", quote: null, diff: null }) }));
      }
    }
    const verdict = aggregateVerdict({ claim, judged: withStance, related, search: { ok: true }, judgeOk, now: t, checkedAt: found.notes?.fetched_at ?? t });
    const notes = { from_cache: found.notes?.from_cache === true, unresponsive_engines: found.notes?.unresponsive_engines ?? [], dropped: { ...found.notes?.dropped, ...dropped }, attempts: found.notes?.attempts ?? null };
    return { verdict, model, notes };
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

  // 单条断言：检索 → 评估 →（结论不确定且还有没问过的服务商时）补问一次、合并重判 → 文案 → 落库
  async function verifyClaim(contentId, claim, ctx) {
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
      model,
      search_provider: verdict.search_provider,
    });
    return verdict;
  }

  // 运行时故障（检索/判断不可用）是临时的，不能当作"已核验"缓存住，下次点核验要重试
  const TRANSIENT = new Set(["search_unavailable", "judge_unavailable"]);
  const fresh = (stored) => Boolean(stored) && stored.source_policy_version === VERIFY.sourcePolicyVersion && !TRANSIENT.has(stored.reason) && Number.isFinite(stored.checked_at) && now() - stored.checked_at < ttlMs;

  // 完整流程：已存且未过期的断言直接复用（force 忽略）；其余顺序跑（检索本身就是串行 + 限速的）
  async function runPipeline(contentId, options) {
    const snapshot = inputSnapshot(contentId, true);
    const round = { id: randomUUID(), kind: "verify_round", content_id: contentId, at: now(),
      trigger: options.trigger === "auto" ? "auto" : "manual", status: "running",
      input_version: snapshot.input_version, input_keys: snapshot.input_keys, new_chars: snapshot.new_chars,
      input_range: snapshot.segments.length ? [snapshot.segments[0].t, snapshot.segments.at(-1).t] : null,
      input_segments: snapshot.segments.map((s) => ({ t: s.t, text: s.text })),
      received_chars: (store.getSegments?.(contentId) ?? []).reduce((n, s) => n + s.text.length, 0),
      reused: 0, checked: 0, errors: [], results: [],
      title: store.getItem(contentId)?.title ?? "",
    };
    saveRound(round);
    try {
      const base = await verify(contentId, snapshot);
      round.coverage = base.coverage;
      round.basis = base.basis;
      round.claim_count = base.claims.length;
      round.extract_cached = base.cached === true;
      round.extract_truncated = base.truncated === true;
      if (base.gate.status !== "eligible") round.status = base.gate.status;
      else if (base.degraded) { round.status = "failed"; round.errors.push("extract_unavailable"); }
      else {
        for (const claim of base.claims) {
          if (!options.force && fresh(claim.verification)) { round.reused++; round.results.push(claim.verification); continue; }
          try {
            const verdict = await verifyClaim(contentId, claim, { basis: base.basis, coverage: base.coverage });
            round.checked++;
            round.results.push(verdict);
            if (TRANSIENT.has(verdict.reason)) round.errors.push(verdict.reason);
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
