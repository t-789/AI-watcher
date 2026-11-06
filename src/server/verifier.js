// 内容核验编排（阶段 1：门控 + 断言抽取，不联网检索）。
// 薄的一层：确定性的部分（门控、覆盖、跳过区间）走 src/core，AI 只负责抽断言（ai.js 是唯一出口）。
import { gateVerification } from "../core/verify.js";
import { coverageRatio, gaps, watchedSeconds } from "../core/coverage.js";

export function createVerifier(deps = {}) {
  const store = deps.store;
  const ai = deps.ai;
  const search = deps.search ?? null; // 阶段 2：只如实显示检索是否可用；立场判断是阶段 3
  if (!store || !ai) throw new TypeError("createVerifier requires store and ai");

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
    const base = { gate, coverage, transcript, claims: [], basis: "metadata_only", degraded: false, search: searchStatus(search) };
    if (gate.status !== "eligible") return base;

    const extracted = await ai.extractClaims({ title: item.title, desc: item.desc, comments: item.comments, segments });
    const basis = segments.length === 0 ? "metadata_only" : coverage.ratio != null && coverage.ratio < 0.9 ? "partial_transcript" : "transcript";
    const claims = extracted.claims.map((claim) => ({
      ...claim,
      // 断言出现在用户没看的区间里：界面据此提示「这句话在你跳过的部分」
      in_skipped_part: claim.t != null && Array.isArray(skipped) ? skipped.some(([a, b]) => claim.t >= a && claim.t < b) : null,
    }));
    return { ...base, claims, basis, degraded: extracted.degraded === true, truncated: extracted.truncated === true, model: extracted.model };
  }

  return { verify };
}

function searchStatus(search) {
  if (!search || typeof search.status !== "function") return { mode: "disabled" };
  const st = search.status();
  return { mode: st.mode, provider: st.provider, reason: st.reason ?? null, budget: st.budget };
}
