// 核验门控：纯函数。判断一条内容"该不该被核验"，不做核验本身。
// 输入只用已有的打标结果（topics + content_type），不引入新模型。
import { VERIFY } from "./constants.js";

// 返回 { status, reason }
//   eligible        可以核验
//   not_applicable  这类内容不做事实核验（娱乐/vlog/观点，或主题与事实无关）
//   pending         还没打标，暂时无法判断
export function gateVerification(item) {
  const annotation = item?.annotation?.status;
  const topics = Array.isArray(item?.topics) ? item.topics : [];
  const contentType = typeof item?.value_notes?.content_type === "string" ? item.value_notes.content_type : null;

  if (annotation === "pending") {
    return { status: "pending", reason: "内容还没有完成打标" };
  }
  if (contentType && VERIFY.ineligibleTypes.includes(contentType)) {
    return { status: "not_applicable", reason: "「" + contentType + "」类内容不做事实核验" };
  }
  const topicIds = topics.map((entry) => entry?.t).filter(Boolean);
  const topicHit = topicIds.some((t) => VERIFY.eligibleTopics.includes(t));
  if (!topicHit) {
    return { status: "not_applicable", reason: topicIds.length ? "主题不属于资讯/科普/科技/学习" : "主题未知" };
  }
  // content_type 缺失（旧数据未存）时只按主题放行，并在 reason 里说明。
  if (!contentType) return { status: "eligible", reason: "按主题放行（内容类型未记录）" };
  if (VERIFY.eligibleTypes.includes(contentType)) return { status: "eligible", reason: "「" + contentType + "」类且主题相关" };
  return { status: "not_applicable", reason: "「" + contentType + "」类内容不做事实核验" };
}

// ---- 档位聚合（docs/VERIFY-SPEC.md §7）----
// 纯函数：不读时钟（now 是参数）、无 I/O；输入顺序打乱结果不变。取向：严——弹窗代表我们很有把握。
//
// judged  : 已去重、档位 1–3、已标好 stance 的独立来源 [{source_id,title,url,site,tier,published_at,stance,quote,diff}]
// related : 档位 4 等不参与判定的来源，只作相关链接
// search  : { ok, reason }  检索是否可用（不可用 → 一律 undetermined，绝不假装核验过）
// judgeOk : 立场判断是否成功（模型降级/失败 → undetermined）
export function aggregateVerdict({ claim, judged = [], related = [], search = { ok: true }, judgeOk = true, now, checkedAt = null, thresholds } = {}) {
  const T = { ...VERIFY.thresholds, ...(thresholds ?? {}) };
  const byOrder = (a, b) => a.tier - b.tier || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  const sources = (Array.isArray(judged) ? judged : []).map((s) => ({
    source_id: s.source_id ?? null,
    title: s.title,
    url: s.url,
    site: s.site,
    tier: s.tier,
    stance: s.stance === "support" || s.stance === "contradict" ? s.stance : "irrelevant",
    quote: s.quote ?? null,
    diff: s.diff ?? null,
    published_at: s.published_at ?? null,
    ...(s.subject ? { subject: s.subject } : {}),
    ...(s.downgraded ? { downgraded: s.downgraded } : {}),
    ...(s.basis ? { basis: s.basis } : {}),
    ...(s.scope ? { scope: s.scope } : {}),
    // 证据类型与判据留痕（2026-11-21 计划第 3、4 步）：旧记录没有这些字段，一律可缺省。
    // 没给票的来源（无关/被降级）要能在来源卡上说清"参与判断的材料是哪一段"：
    // 只存有界的摘要前缀，支持/反驳本来就有 quote，不必重复存。
    ...(s.snippet && (s.stance === "irrelevant" || s.downgraded) ? { snippet: [...String(s.snippet)].slice(0, 200).join("") } : {}),
    ...(s.evidence ? { evidence: s.evidence } : {}),
    ...(s.paragraph ? { paragraph: s.paragraph } : {}),
    ...(s.missing ? { missing: s.missing } : {}),
    ...(s.relevant === true ? { relevant: true } : {}),
    ...(s.prior_stance ? { prior_stance: s.prior_stance } : {}),
    ...(s.summary_stance ? { summary_stance: s.summary_stance } : {}),
    ...(s.derived?.note ? { derived: s.derived } : {}),
    ...(s.unit_note ? { unit_note: s.unit_note } : {}),
    ...(s.uncovered?.length ? { uncovered: s.uncovered } : {}),
  })).sort(byOrder);
  const relatedOut = (Array.isArray(related) ? related : []).map((s) => ({ title: s.title, url: s.url, site: s.site, tier: s.tier, published_at: s.published_at ?? null })).sort(byOrder);

  const supporting = sources.filter((s) => s.stance === "support");
  const contradicting = sources.filter((s) => s.stance === "contradict");
  const S = supporting.length;
  const C = contradicting.length;
  const counts = { S, C, independent: sources.length };

  const diffs = [...new Set(contradicting.map((s) => s.diff).filter((d) => d === "number" || d === "time" || d === "scope"))].sort();
  const dated = [...supporting, ...contradicting];
  const staleMs = T.staleDays * 86400000;
  const stale =
    VERIFY.staleKinds.includes(claim?.kind) &&
    Number.isFinite(now) &&
    dated.length > 0 &&
    dated.every((s) => Number.isFinite(Date.parse(s.published_at ?? "")) && now - Date.parse(s.published_at) > staleMs);

  let verdict = "undetermined";
  let reason = null;
  let detail = null;
  if (!search?.ok) {
    reason = "search_unavailable";
    detail = search?.reason ?? "unreachable";
  } else if (sources.length > 0 && !judgeOk) {
    reason = "judge_unavailable";
  } else if (sources.length === 0) {
    reason = relatedOut.length > 0 ? "only_low_tier" : "no_sources";
  } else if (C >= T.minIndependentContradict && S === 0 && contradicting.some((s) => s.tier <= 2)) {
    verdict = "contradicted";
  } else if ((C >= 1 && S >= 1) || (C >= T.minIndependentContradict && S === 0)) {
    verdict = "partially_off"; // 来源之间有分歧；或反驳只来自档位 3（可信度不够下「不一致」的结论）
  } else if (S >= T.minIndependentSupport && C === 0) {
    verdict = "consistent";
  } else if (C >= 1 && S === 0) {
    reason = "conflict_unclear"; // 有来源提出不同说法，但不足以下结论（如只有 1 个）：误报比漏报伤人
  } else if (S === 1 && C === 0) {
    reason = "single_source";
  } else if (S >= 1 && C === 0) {
    reason = "insufficient_support"; // 有多个支持来源但没到阈值（阈值被调高时才会出现）
  } else {
    reason = "no_relevant"; // S = 0 且 C = 0：来源都与断言无关
  }

  return {
    verdict,
    reason,
    detail,
    // 语用语义跟着结论一起落库：结论匹配、去重与缓存都不能只按 claim.text 认领旧结果
    claim: { text: claim?.text ?? "", kind: claim?.kind ?? null, t: claim?.t ?? null, query: claim?.query ?? null, ...(claim?.context ? { context: claim.context } : {}), ...(claim?.semantic ? { semantic: claim.semantic } : {}) },
    sources,
    related: relatedOut,
    counts,
    diffs: verdict === "contradicted" || verdict === "partially_off" ? diffs : [],
    stale,
    thresholds_used: { ...T },
    source_policy_version: VERIFY.sourcePolicyVersion,
    checked_at: checkedAt,
  };
}

// 视频级：有 contradicted / partially_off 时选出应主动提示的那一条（contradicted 优先，同档取 t 最早）。没有则 null。
const SEVERITY = { contradicted: 0, partially_off: 1 };
export function pickPopup(verifications) {
  const hits = (Array.isArray(verifications) ? verifications : [])
    .map((v, index) => ({ v, index }))
    .filter(({ v }) => v && v.verdict in SEVERITY);
  if (!hits.length) return null;
  hits.sort((a, b) => SEVERITY[a.v.verdict] - SEVERITY[b.v.verdict] || (a.v.claim?.t ?? Infinity) - (b.v.claim?.t ?? Infinity) || a.index - b.index);
  return hits[0].index;
}
