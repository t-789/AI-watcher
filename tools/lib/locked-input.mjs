// 锁定题的唯一输入构造器：离线导出、离线对账与正式核验回放都必须调用这里。
// 关键约束：**送入核验器的限定只能来自视频标题与字幕**；金标里的事实纠正（如「新闻稿为最多 10 核」）
// 属于评分侧信息，绝不能随输入发给模型，否则等于把答案喂进去。
import { createHash } from "node:crypto";

export const normaliseSpace = (text) => String(text ?? "").replace(/[\s\u3000]/g, "");

export function orderedCandidatesHash(candidates) {
  return createHash("sha256")
    .update(JSON.stringify((candidates ?? []).map((c) => [c.index, c.url, c.title, c.snippet])))
    .digest("hex");
}

// 上下文与限定只从字幕取：跨度原文 + 紧邻前后行
export function contextFromSpan(caseRow, claim) {
  const segments = caseRow?.segments ?? [];
  const ids = (claim.claim_span ?? []).map((s) => s.line_id);
  if (!ids.length) return { quote: claim.claim_text ?? "", before: null, after: null, line_ids: [], title: caseRow?.title ?? null };
  const index = segments.findIndex((s) => s.line_id === ids[0]);
  const before = index > 0 ? segments[index - 1].text : null;
  const lastId = ids[ids.length - 1];
  const lastIndex = segments.findIndex((s) => s.line_id === lastId);
  const after = lastIndex >= 0 && lastIndex + 1 < segments.length ? segments[lastIndex + 1].text : null;
  return { quote: claim.claim_text ?? "", before, after, line_ids: ids, title: caseRow?.title ?? null };
}

// 金标候选只按「原句 + 跨度」关联，不按 C2/C3 编号
export function linkedGoldCandidate(goldRow, claim) {
  const want = normaliseSpace(claim.claim_text);
  const wantSpan = JSON.stringify((claim.claim_span ?? []).map((s) => [s.line_id, s.start, s.end]));
  return (goldRow?.candidates ?? []).find((c) => c.kind === "extract"
    && normaliseSpace(c.quote) === want
    && JSON.stringify((c.span ?? []).map((s) => [s.line_id, s.start, s.end])) === wantSpan) ?? null;
}

// 送入核验器的输入（唯一权威）。限定只用字幕上下文；金标纠正只进 scoring_only，不参与输入哈希。
export function buildLockedInput({ caseRow, claim, snapshot, goldRow = null }) {
  const linked = linkedGoldCandidate(goldRow, claim);
  const contextSource = contextFromSpan(caseRow, claim);
  // 送判的上下文 = 模型真正看到的那个对象（只有标题与字幕邻行），它的哈希必须和实跑截取的一致
  const judgeContext = claimForJudge({ claim_text: claim.claim_text, context: contextSource }).context;
  const orderedHash = orderedCandidatesHash(snapshot?.candidates);
  const inputHash = createHash("sha256").update(JSON.stringify({
    claim: claim.claim_text, context: judgeContext, snapshot: snapshot?.snapshot_id ?? null, candidates: orderedHash,
  })).digest("hex");
  return {
    claim_text: claim.claim_text, context: judgeContext, context_source: contextSource, ordered_hash: orderedHash, input_hash: inputHash,
    gold_linked: Boolean(linked),
    // 只给评分与审核看，绝不随输入送判
    scoring_only: linked ? { conditions: linked.conditions ?? null, time: linked.time ?? null, subject: linked.subject ?? null, value: linked.value ?? null } : null,
  };
}

// 送判用的 claim 对象（产品形状）：text + 字幕上下文；不携带任何金标纠正
export function claimForJudge({ claim_text, context }) {
  const qualifiers = [context?.before, context?.after].filter((line) => typeof line === "string" && line.trim()).map((line) => line.slice(0, 40));
  return { text: claim_text, kind: "claim", context: { entity: null, trim: context?.title ?? null, qualifiers, neighbours: [context?.before ?? null, context?.after ?? null] } };
}
