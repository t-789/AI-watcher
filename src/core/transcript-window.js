// 送模型的字幕窗口（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §5）：纯函数，无 I/O、不读时钟、无 console。
// 两个问题它一次回答：
//   1) 这一轮实际送给模型的清单是什么（新字幕优先占预算，剩余预算补最近的上下文）；
//   2) 哪些新字幕被真正送出去了（进度确认只认它们，未送出的永远留在待处理里）。
import { createHash } from "node:crypto";

// 新字幕预算 3300 字；字幕总长上限 12000 字（VERIFY.maxTranscriptChars，调用方可覆盖）。
export const WINDOW_LIMITS = Object.freeze({ newChars: 3300, maxChars: 12000 });

// 段标识：时间戳 + 原文。同一段字幕（时间、文本都不变）在任何一层都得到同一个键。
export function segmentKey(seg) {
  return createHash("sha1").update(JSON.stringify([seg?.t, seg?.text])).digest("hex");
}

function usable(seg) {
  return seg && typeof seg.text === "string" && seg.text && Number.isFinite(Number(seg.t));
}

// 调用方可以自带标识（例如按原始字幕文本算的键）：规范化只改文本，不该改身份。
const keyOf = (seg) => (typeof seg?.key === "string" && seg.key ? seg.key : segmentKey(seg));

// 重看时同一句的采样起点会偏移；仅合并同文且起点相差 ≤3 秒的记录。
// 不做全文去重：不同时间真正重复的台词必须保留；原始键供进度等价确认。
export function mergeSubtitleSamples(segments = []) {
  const out = [];
  const lastByText = new Map();
  for (const seg of [...segments].filter(usable).sort((a, b) => Number(a.t) - Number(b.t))) {
    const prior = lastByText.get(seg.text);
    if (prior && Number(seg.t) - prior.t <= 3) {
      prior.sample_keys.push(keyOf(seg));
      if (seg.is_new === true) prior.is_new = true;
      continue;
    }
    const row = { ...seg, t: Number(seg.t), key: keyOf(seg), sample_keys: [keyOf(seg)] };
    out.push(row);
    lastByText.set(seg.text, row);
  }
  return out;
}

export function transcriptSummary(segments = []) {
  const raw = segments.filter(usable);
  const merged = mergeSubtitleSamples(raw);
  const chars = raw.reduce((n, s) => n + s.text.length, 0);
  const uniqueChars = merged.reduce((n, s) => n + s.text.length, 0);
  return { segments: raw.length, chars, deduplicated_segments: merged.length, deduplicated_chars: uniqueChars, duplicate_chars: chars - uniqueChars };
}

// 返回 { segments, fresh, sent_keys, fresh_keys, batch_new_chars, pending_total_chars,
//        omitted_context_chars, dropped_pending_chars, truncation_reason, retry, pending_count }
// segments 是送模型的清单（按时间升序，带 is_new 与 key）；顺序即模型看到的顺序。
export function windowSegments({ segments = [], processedKeys = [], retryKeys = null, limits = {} } = {}) {
  const budget = { ...WINDOW_LIMITS, ...(limits ?? {}) };
  const all = (Array.isArray(segments) ? segments : [])
    .filter(usable)
    .map((seg) => ({ t: Number(seg.t), text: seg.text, key: keyOf(seg) }))
    .sort((a, b) => a.t - b.t);
  const processed = new Set(Array.isArray(processedKeys) ? processedKeys : []);
  let pending = all.filter((seg) => !processed.has(seg.key));
  // "还剩多少没处理"只算真的没确认过的；重试/强制重核回放的是已确认内容，不能算成待处理
  const pendingTotal = pending.reduce((n, seg) => n + seg.text.length, 0);
  let retry = false;
  if (!pending.length && Array.isArray(retryKeys) && retryKeys.length) {
    const wanted = new Set(retryKeys);
    pending = all.filter((seg) => wanted.has(seg.key));
    retry = pending.length > 0;
  }

  // 1) 新字幕：按时间顺序装进新字幕预算。单条超预算也至少送一条（否则永远卡住），并如实披露原因。
  const fresh = [];
  let freshChars = 0;
  for (const seg of pending) {
    if (freshChars + seg.text.length > budget.newChars && fresh.length) break;
    fresh.push(seg);
    freshChars += seg.text.length;
  }
  const droppedPending = pending.filter((seg) => !fresh.includes(seg)).reduce((n, seg) => n + seg.text.length, 0);

  // 2) 上下文：从紧贴新字幕的已采集句开始向两侧扩散，用尽剩余预算；绝不从全文开头截取。
  const chosen = new Map();
  for (const seg of fresh) chosen.set(seg.key, seg);
  let used = freshChars;
  let omittedContext = 0;
  const freshIndex = new Set(fresh.map((seg) => all.findIndex((s) => s.key === seg.key)));
  if (fresh.length) {
    const pool = [];
    const taken = new Set(chosen.keys());
    const seen = new Set();
    for (let distance = 1; distance <= all.length; distance += 1) {
      for (const index of freshIndex) {
        for (const j of [index - distance, index + distance]) {
          if (j < 0 || j >= all.length) continue;
          const seg = all[j];
          if (taken.has(seg.key) || seen.has(seg.key)) continue;
          seen.add(seg.key);
          pool.push(seg);
        }
      }
      if (pool.length && used >= budget.maxChars) break;
    }
    for (const seg of pool) {
      if (used + seg.text.length > budget.maxChars) { omittedContext += seg.text.length; continue; }
      chosen.set(seg.key, { ...seg, context: true });
      used += seg.text.length;
    }
  } else {
    // 没有新字幕（阶段 1 展示 / 强制重核）：给最近的一段上下文，仍然不超总预算
    for (let i = all.length - 1; i >= 0; i -= 1) {
      const seg = all[i];
      if (used + seg.text.length > budget.maxChars) { omittedContext += seg.text.length; continue; }
      chosen.set(seg.key, seg);
      used += seg.text.length;
    }
  }

  const freshKeys = new Set(fresh.map((seg) => seg.key));
  const ordered = [...chosen.values()].sort((a, b) => a.t - b.t);
  const sent = ordered.map((seg) => ({ t: seg.t, text: seg.text, key: seg.key, is_new: freshKeys.has(seg.key) }));
  const sentFresh = sent.filter((seg) => seg.is_new);
  const reason = droppedPending > 0 ? "new_over_budget" : omittedContext > 0 ? "transcript_budget" : null;
  return {
    segments: sent,
    fresh: sentFresh,
    sent_keys: sent.map((seg) => seg.key),
    fresh_keys: sentFresh.map((seg) => seg.key),
    batch_new_chars: sentFresh.reduce((n, seg) => n + seg.text.length, 0),
    // 全部剩余量（含本轮这一批）：界面要说"还有多少没处理"，不能只说"下一批多大"
    pending_total_chars: pendingTotal,
    omitted_context_chars: omittedContext,
    dropped_pending_chars: droppedPending,
    truncation_reason: reason,
    retry,
    pending_count: pending.length,
  };
}
