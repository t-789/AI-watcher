// 内容核验编排（docs/VERIFY-SPEC.md）。
// 薄的一层：确定性的部分（门控、覆盖、来源分级与去重、档位聚合、文案）走 src/core；
// AI 只负责抽断言与逐来源判断立场（ai.js 是唯一 LLM 出口），检索只走 search.js（唯一检索出口）。
import { gateVerification, aggregateVerdict, pickPopup } from "../core/verify.js";
import { coverageRatio, gaps, watchedSeconds } from "../core/coverage.js";
import { selectForJudgement } from "../core/sources.js";
import { renderVerdict } from "../core/verify-text.js";
import { SEARCH } from "../core/constants.js";

// search.js 里"没配好"的原因统一成 disabled；其余原样（budget_exhausted / all_engines_suspended / unreachable / timeout / bad_query）
const DISABLED_REASONS = new Set(["no_api_key", "banned_host", "bad_base_url"]);

export function createVerifier(deps = {}) {
  const store = deps.store;
  const ai = deps.ai;
  const search = deps.search ?? null;
  const now = deps.now ?? (() => Date.now());
  const log = typeof deps.log === "function" ? deps.log : () => {};
  const ttlMs = deps.ttlMs ?? SEARCH.cacheTtlMs; // 已存结论的有效期，与检索缓存一致
  if (!store || !ai) throw new TypeError("createVerifier requires store and ai");

  const running = new Map(); // content_id -> Promise（同一内容并发只跑一次）

  // 阶段 1 + 已存的核验结论：GET 用，不触发检索
  async function verify(contentId) {
    const item = store.getItem(contentId);
    if (!item) return { gate: { status: "not_found", reason: "没有这条内容" }, claims: [] };

    const gate = gateVerification(item);
    const segments = typeof store.getSegments === "function" ? store.getSegments(contentId) : [];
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
      const verification = stored.find((v) => v?.claim?.text === claim.text) ?? null;
      return {
        ...claim,
        // 断言出现在用户没看的区间里：字幕只来自屏幕上显示过的部分，所以实践中几乎恒为 false（见 VERIFY-SPEC §4）
        in_skipped_part: claim.t != null && Array.isArray(skipped) ? skipped.some(([a, b]) => claim.t >= a && claim.t < b) : null,
        verification,
      };
    });
    const verifications = claims.map((c) => c.verification).filter(Boolean);
    const final = { ...base, claims, basis, degraded: extracted.degraded === true, truncated: extracted.truncated === true, model: extracted.model, verifications };
    final.popup = pickPopup(claims.map((c) => c.verification));
    if (verifications.length && status === "idle") final.status = "done";
    return final;
  }

  // 单条断言：检索 → 选来源 → 判断立场 → 聚合 → 文案 → 落库
  async function verifyClaim(contentId, claim, ctx) {
    const found = search ? await search.search(claim.query) : { ok: false, notes: { reason: "disabled" } };
    const t = now();
    let verdict;
    let model = null;
    let notes = null;
    // 原始结果为 0 条（没有被过滤丢弃）且有引擎无响应 → 不是"没搜到"，而是"没搜成"：不能说"没有检索到相关来源"
    const droppedTotal = Object.values(found.notes?.dropped ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const enginesDown = found.ok && (found.results?.length ?? 0) === 0 && droppedTotal === 0 && (found.notes?.unresponsive_engines?.length ?? 0) > 0;
    if (!found.ok || enginesDown) {
      const reason = enginesDown ? "engines_unresponsive" : found.notes?.reason ?? "unreachable";
      verdict = aggregateVerdict({ claim, search: { ok: false, reason: DISABLED_REASONS.has(reason) ? "disabled" : reason }, now: t, checkedAt: t });
    } else {
      const { judged, related, dropped } = selectForJudgement(found.results, claim);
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
      const checkedAt = found.notes?.fetched_at ?? t;
      verdict = aggregateVerdict({ claim, judged: withStance, related, search: { ok: true }, judgeOk, now: t, checkedAt });
      notes = { from_cache: found.notes?.from_cache === true, unresponsive_engines: found.notes?.unresponsive_engines ?? [], dropped: { ...found.notes?.dropped, ...dropped } };
    }
    verdict.text = renderVerdict(verdict, { basis: ctx.basis, coverage: ctx.coverage });
    verdict.model = model;
    verdict.search_provider = search?.provider ?? null;
    verdict.search_notes = notes;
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
  const fresh = (stored) => Boolean(stored) && !TRANSIENT.has(stored.reason) && Number.isFinite(stored.checked_at) && now() - stored.checked_at < ttlMs;

  // 完整流程：已存且未过期的断言直接复用（force 忽略）；其余顺序跑（检索本身就是串行 + 限速的）
  async function runPipeline(contentId, force) {
    const base = await verify(contentId);
    if (base.gate.status !== "eligible") return base;
    for (const claim of base.claims) {
      if (!force && fresh(claim.verification)) continue;
      try {
        await verifyClaim(contentId, claim, { basis: base.basis, coverage: base.coverage });
      } catch (error) {
        log("[verifier] claim failed:", error?.message ?? error); // 单条失败不拖垮其它断言，也不写半成品
      }
    }
    return verify(contentId);
  }

  function run(contentId, options = {}) {
    if (running.has(contentId)) return running.get(contentId);
    const job = runPipeline(contentId, options.force === true).finally(() => running.delete(contentId));
    running.set(contentId, job);
    return job;
  }

  // POST 用：立即返回状态，后台跑。已有未过期结论且不 force → 直接 done
  async function start(contentId, options = {}) {
    if (running.has(contentId)) return { status: "running" };
    if (options.force !== true) {
      const stored = store.getVerifications(contentId);
      if (stored.length) {
        const current = await verify(contentId);
        if (current.claims.length && current.claims.every((c) => fresh(c.verification))) return { status: "done" };
      }
    }
    run(contentId, options).catch((error) => log("[verifier] run failed:", error?.message ?? error));
    return { status: "running" };
  }

  return { verify, run, start, isRunning: (contentId) => running.has(contentId) };
}

function searchStatus(search) {
  if (!search || typeof search.status !== "function") return { mode: "disabled" };
  const st = search.status();
  return { mode: st.mode, provider: st.provider, reason: st.reason ?? null, budget: st.budget };
}
