// 核验门控：纯函数。判断一条内容"该不该被核验"，不做核验本身。
// 输入只用已有的打标结果（topics + content_type），不引入新模型。
import { claimEvent, matchEvent } from "./event-fact.js";
import { VERIFY, VERIFY_PROFILES } from "./constants.js";
import { sameFactOrigin } from "./fact-sources.js";
import { buildVerificationHighlight } from "./verify-diff.js";
import {
  applyResolvedYears, causalCoverageGaps, comparisonBaseYears, compoundSubclauseGaps, forecastOnlyQuote, groupedIntegerMismatch, hasMention, hasMultipleSmallDifferences, hasUncertainYear, hasUnresolvedTwoDigitYear,
  missingExplicitDate, normaliseText, normaliseYears, reportYears, statisticalBasisConflict, targetAttainmentUnbacked,
} from "./claim-context.js";

function resolveGatePolicy(policy) {
  const fallback = VERIFY_PROFILES.standard.gate;
  if (typeof policy === "string") return (VERIFY_PROFILES[policy] ?? VERIFY_PROFILES.standard).gate;
  if (!policy || typeof policy !== "object") return fallback;
  const base = policy.gate && typeof policy.gate === "object" ? policy.gate : policy;
  return {
    eligibleTopics: Array.isArray(base.eligibleTopics) ? base.eligibleTopics : fallback.eligibleTopics,
    eligibleTypes: base.eligibleTypes === null
      ? null
      : (Array.isArray(base.eligibleTypes) ? base.eligibleTypes : fallback.eligibleTypes),
    excludedTypes: base.excludedTypes === null
      ? []
      : (Array.isArray(base.excludedTypes) ? base.excludedTypes : (fallback.excludedTypes ?? [])),
    strictTypeTopics: Array.isArray(base.strictTypeTopics) ? base.strictTypeTopics : fallback.strictTypeTopics,
  };
}

// 返回 { status, reason }
//   eligible        可以核验
//   not_applicable  这类内容不做事实核验（当前护航模式不允许的内容类型，或主题与事实无关）
//   pending         还没打标，暂时无法判断
export function gateVerification(item, policy) {
  const annotation = item?.annotation?.status;
  const topics = Array.isArray(item?.topics) ? item.topics : [];
  const contentType = typeof item?.value_notes?.content_type === "string" ? item.value_notes.content_type : null;
  const gatePolicy = resolveGatePolicy(policy);

  if (annotation === "pending") {
    return { status: "pending", reason: "内容还没有完成打标" };
  }
  if (contentType && gatePolicy.excludedTypes.includes(contentType)) {
    return { status: "not_applicable", reason: "「" + contentType + "」类系统教学内容默认不自动核验" };
  }
  const topicIds = topics.map((entry) => entry?.t).filter(Boolean);
  const matchedTopics = topicIds.filter((t) => gatePolicy.eligibleTopics.includes(t));
  if (!matchedTopics.length) {
    const standardTopics = gatePolicy.eligibleTopics.length === VERIFY.eligibleTopics.length
      && VERIFY.eligibleTopics.every((t) => gatePolicy.eligibleTopics.includes(t));
    const reason = !topicIds.length ? "主题未知" : standardTopics ? "主题不属于资讯/科普/科技/学习" : "主题不属于当前护航模式核验范围";
    return { status: "not_applicable", reason };
  }
  if (gatePolicy.eligibleTypes === null) {
    return { status: "eligible", reason: contentType ? "「" + contentType + "」类且主题相关" : "按主题放行（内容类型未记录）" };
  }
  const onlyStrict = matchedTopics.every((t) => gatePolicy.strictTypeTopics.includes(t));
  // content_type 缺失（旧数据未存）时通常按主题放行，但对 strictTypeTopics（如 guardian 的 life）必须有明确类型才放行。
  if (!contentType) {
    if (onlyStrict) return { status: "not_applicable", reason: "生活类内容缺少类型信息，不自动核验" };
    return { status: "eligible", reason: "按主题放行（内容类型未记录）" };
  }
  if (gatePolicy.eligibleTypes.includes(contentType)) return { status: "eligible", reason: "「" + contentType + "」类且主题相关" };
  return { status: "not_applicable", reason: "「" + contentType + "」类内容不做事实核验" };
}

function sourceResults(judged) {
  return (Array.isArray(judged) ? judged : []).map((s) => ({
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
    ...(s.rejected_quote ? { rejected_quote: s.rejected_quote } : {}),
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
    // 反驳二阶段复核因独立余量用尽而跳过时保留诊断，不与模型未确认混为一谈。
    ...(s.confirm_skipped ? { confirm_skipped: s.confirm_skipped } : {}),
    ...(s.relevant === true ? { relevant: true } : {}),
    ...(s.prior_stance ? { prior_stance: s.prior_stance } : {}),
    ...(s.summary_downgraded ? { summary_downgraded: s.summary_downgraded } : {}),
    ...(s.summary_stance ? { summary_stance: s.summary_stance } : {}),
    ...(s.derived?.note ? { derived: s.derived } : {}),
    ...(s.unit_note ? { unit_note: s.unit_note } : {}),
    ...(s.uncovered?.length ? { uncovered: s.uncovered } : {}),
    ...(s.gap ? { gap: s.gap } : {}),
    ...(s.fact_source ? { fact_source: s.fact_source } : {}),
    ...(s.fact_vote !== undefined ? { fact_vote: s.fact_vote } : {}),
    ...(s.fact_exclusion ? { fact_exclusion: s.fact_exclusion } : {}),
    ...(s.evidence_group ? { evidence_group: s.evidence_group } : {}),
    // Knowledge Track 语义 Judge 的逐来源说明（设计 §5.1）；旧记录可缺省。
    ...(s.rationale ? { rationale: s.rationale } : {}),
    ...(s.conflict_type ? { conflict_type: s.conflict_type } : {}),
    // 冲突点定位信息（PLAN-VERIFY-POST-DEFENSE-ROADMAP §2）；旧记录可缺省。
    ...(s.mismatch ? { mismatch: s.mismatch } : {}),
    // Jev 语义兜底恢复的票：保留可追溯诊断（仅命中并恢复时存在）。
    ...(s.jev_rescue ? { jev_rescue: s.jev_rescue } : {}),
  }));
}

function relatedResults(related) {
  return (Array.isArray(related) ? related : []).map((s) => ({
    title: s.title, url: s.url, site: s.site, tier: s.tier, published_at: s.published_at ?? null,
    ...(s.fact_source ? { fact_source: s.fact_source } : {}),
  }));
}

function sourcesAreStale(sources, claim, now, days, timeless = false) {
  const minAge = days * 86400000;
  if (timeless) return false;
  return VERIFY.staleKinds.includes(claim?.kind) && Number.isFinite(now) && sources.length > 0 &&
    sources.every(({ published_at }) => Number.isFinite(Date.parse(published_at)) && now - Date.parse(published_at) > minAge);
}

// 非时效学科/科普策略（docs/VERIFY-SPEC.md）：经典教材/百科能回答的断言，
// 不受时效新闻的档位、陈旧来源和弹窗口径约束。条件全部满足才成立，宁可漏放也不放宽资讯类。
const TIMELESS_TITLE_TIME = /快讯|新闻|突发|发布|曝光|实测|评测|测评|开箱|最新|今年|昨日|近日|本月/;
const TIMELESS_CLAIM_TIME = /最新|今年|去年|近日|本月|刚刚|目前最新|刚刚发布/;
const FOUR_DIGIT_YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;

function yearValuesOf(claim) {
  const resolved = claim?.context?.resolved_years;
  return [
    claim?.text ?? "",
    ...(Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : []),
    ...(resolved && typeof resolved === "object" ? Object.values(resolved).map((value) => String(value ?? "")) : []),
    ...(Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []).map((anchor) => anchor?.quote ?? ""),
  ].filter((value) => typeof value === "string");
}

// claim/videoMeta/now 都由调用方传入；不读系统时钟。now 缺失时保守返回 false。
export function isTimelessAcademicClaim(claim, videoMeta, now) {
  const meta = videoMeta && typeof videoMeta === "object" ? videoMeta : null;
  if (!meta || !Number.isFinite(now) || !claim || typeof claim.text !== "string") return false;
  const topics = (Array.isArray(meta.topics) ? meta.topics : [])
    .filter((entry) => entry && typeof entry.t === "string")
    .map((entry) => ({ t: entry.t, w: Number.isFinite(Number(entry.w)) ? Number(entry.w) : 0 }));
  if (!topics.length) return false;
  if (topics.some((entry) => entry.t === "news" && entry.w > 0)) return false;
  const academicWeight = topics
    .filter((entry) => entry.t === "science" || entry.t === "study")
    .reduce((sum, entry) => sum + entry.w, 0);
  if (academicWeight < 0.4) return false;
  const valueNotes = meta.value_notes && typeof meta.value_notes === "object" ? meta.value_notes : null;
  if (valueNotes?.content_type === "评测") return false;
  if (valueNotes?.timeliness === "recent") return false;
  const title = typeof meta.title === "string" ? meta.title : "";
  const currentYear = new Date(now).getUTCFullYear();
  const recent = (year) => year >= currentYear - 2 && year <= currentYear + 1;
  if (TIMELESS_TITLE_TIME.test(title)) return false;
  if ([...normaliseYears(title).matchAll(FOUR_DIGIT_YEAR)].some((match) => recent(Number(match[0])))) return false;
  if (TIMELESS_CLAIM_TIME.test(claim.text)) return false;
  if (yearValuesOf(claim).some((value) => [...normaliseYears(value).matchAll(FOUR_DIGIT_YEAR)].some((match) => recent(Number(match[0]))))) return false;
  if ((Array.isArray(claim.plan?.anchors) ? claim.plan.anchors : []).some((anchor) => anchor?.kind === "model")) return false;
  if (statedVersions(claim.text).length) return false;
  return true;
}

// ---- 档位聚合（docs/VERIFY-SPEC.md）----
// 纯函数：不读时钟（now 是参数）、无 I/O；输入顺序打乱结果不变。取向：严——弹窗代表我们很有把握。
//
// judged  : 已去重、档位 1–3、已标好 stance 的独立来源 [{source_id,title,url,site,tier,published_at,stance,quote,diff}]
// related : 档位 4 等不参与判定的来源，只作相关链接
// search  : { ok, reason }  检索是否可用（不可用 → 一律 undetermined，绝不假装核验过）
// judgeOk : 立场判断是否成功（模型降级/失败 → undetermined）
export function aggregateVerdict({ claim, judged = [], related = [], search = { ok: true }, judgeOk = true, now, checkedAt = null, thresholds } = {}) {
  const T = { ...VERIFY.thresholds, ...(thresholds ?? {}) };
  const byOrder = (a, b) => a.tier - b.tier || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  const sources = sourceResults(judged).sort(byOrder);
  const relatedOut = relatedResults(related).sort(byOrder);

  const supporting = sources.filter((s) => s.stance === "support");
  const contradicting = sources.filter((s) => s.stance === "contradict");
  const S = supporting.length;
  const C = contradicting.length;
  const counts = { S, C, independent: sources.length };

  const diffs = [...new Set(contradicting.map((s) => s.diff).filter((d) => d === "number" || d === "time" || d === "scope"))].sort();
  const dated = [...supporting, ...contradicting];
  const stale = sourcesAreStale(dated, claim, now, T.staleDays);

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
    claim: { text: claim?.text ?? "", kind: claim?.kind ?? null, t: claim?.t ?? null, query: claim?.query ?? null, ...(claim?.source ? { source: claim.source } : {}), ...(claim?.plan ? { plan: claim.plan } : {}), ...(claim?.context ? { context: claim.context } : {}), ...(claim?.semantic ? { semantic: claim.semantic } : {}), ...(claim?.track ? { track: claim.track } : {}), ...(claim?.proposition ? { proposition: claim.proposition } : {}) },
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

export const ASSESSMENT_VERSION = 1;
export const ASSESSMENT_LABELS = Object.freeze({
  strong_contradict: "错误",
  weak_contradict: "倾向错误",
  conflicting: "来源矛盾",
  weak_support: "倾向正确",
  strong_support: "正确",
  undetermined: "待补证",
});

export function hasAssessment(value) {
  return value?.assessment_version === ASSESSMENT_VERSION && Object.hasOwn(ASSESSMENT_LABELS, value.assessment);
}

const isFactEligible = (source) => source.fact_source?.tier === 1 || source.fact_source?.tier === 2;
const isVote = (source) => source.stance === "support" || source.stance === "contradict";
// 版本按完整分段比对，例如 3.12、3.12.1 和 3.120 是三个不同版本。
const VERSION_TOKEN = /(?<![a-z0-9.])(?:v(\d+(?:\.\d+)+)(?![a-z0-9]|\.\d)|(\d+(?:\.\d+)+)\s*(?:版本|版|(?:起|开始)?支持|(?:中)?引入|(?:的\s*)?(?:新增功能|发行说明|更新日志|文档)))/gi;
const NAMED_VERSION = /(?<![a-z0-9_.-])([a-z][a-z0-9_.+#-]{1,39})\s+(?:version\s+|版本\s*)?(v?)(\d+(?:\.\d+)+)(?![a-z0-9]|\.\d)/gi;
const VERSION_ACTION = /^(?:\s+(?:(?:(?:is|are|was|were)\s+)?supported|supports?|introduc(?:es|ed)|adds?|removes?|deprecat(?:es|ed)|release(?:d| notes)?|documentation)\b|\s*(?:可以使用|可使用|可以支持|支持|兼容|新增|引入|发布|修复))/i;
const MEASUREMENT_UNIT = /^\s*(?:%|‰|万|亿|人|对|米|秒|元|吨|次|倍|(?:ms|s|m|km|kg|g|hz|mhz|ghz|w|wh|mah|mb|gb|tb|million|billion|percent)\b)/i;

function statedVersions(value, knownProducts = new Set()) {
  const text = normaliseText(value);
  const versions = new Map();
  for (const match of text.matchAll(VERSION_TOKEN)) {
    const version = match[1] ?? match[2];
    versions.set(match.index + match[0].indexOf(version), { product: null, version });
  }
  for (const match of text.matchAll(NAMED_VERSION)) {
    const [, name, marker, version] = match;
    const at = match.index + match[0].length - version.length;
    const product = name.toLowerCase();
    const tail = text.slice(at + version.length);
    const namedReference = knownProducts.size && /[A-Z]/.test(name) && /^\s*(?:$|[,.，。;&]|and\b|or\b)/i.test(tail);
    if (!marker && (MEASUREMENT_UNIT.test(tail) ||
        (!versions.has(at) && !knownProducts.has(product) && !VERSION_ACTION.test(tail) && !namedReference))) continue;
    versions.set(at, { product, version });
  }
  return [...versions.values()];
}

export function versionExclusion(claimText, source) {
  const required = statedVersions(claimText);
  if (!required.length) return null;
  const products = new Set(required.map(({ product }) => product).filter(Boolean));
  const quoted = statedVersions(source.quote, products);
  const context = statedVersions([source.title, source.paragraph?.clause].filter(Boolean).join("。"), products);
  const material = quoted.length ? quoted : context;
  const matches = ({ product, version }) => {
    if (!product) return material.some((entry) => entry.version === version);
    const attributed = material.filter((entry) => entry.product === product);
    if (attributed.length) return attributed.some((entry) => entry.version === version);
    return material.some((entry) => !entry.product && entry.version === version) &&
      context.some((entry) => entry.product === product && entry.version === version);
  };
  if (required.every(matches)) return null;
  return material.length ? "condition_mismatch" : "condition_missing";
}

function factExclusion(source, claim, uncertainYear) {
  if (!isVote(source)) return null;
  if (!normaliseText(source.quote)) return "missing_quote";
  if (source.downgraded || source.scope?.mismatched?.length) return "condition_mismatch";
  if (!isFactEligible(source)) return "reference_only";
  if (uncertainYear) return "transcription_uncertain";
  // Jev 兜底恢复的票：semantic 只跳过词面覆盖类守卫；subject 只忽略事件主体字面名，
  // 事件日期/阶段、数值、年份、版本、统计口径与条件等硬校验全部保留。
  const jevSemantic = source.jev_rescue?.kind === "semantic";
  const jevSubjectTrusted = source.jev_rescue?.kind === "subject" || jevSemantic;
  const numericConflictBasis = source.basis === "numeric_conflict";
  const event = claimEvent(claim);
  const binding = event && matchEvent(event, source.quote, source.stance, claim.context?.aliases, {
    title: source.title, snippet: source.snippet, body: source.paragraph?.clause, subject: source.subject,
  });
  // 数值冲突反驳票：同一事件日期、数值不同的反驳不得被 matchEvent 的 event_date_mismatch 清掉。
  if (binding?.reason && !(jevSubjectTrusted && binding.reason === "subject_mismatch")
      && !(numericConflictBasis && binding.reason === "event_date_mismatch")) return binding.reason;
  if (source.unit_note?.includes("请对照原音") || Object.values(source.scope?.components ?? {}).flat().some((c) => c.state === "suspected_transcription")) return "transcription_uncertain";
  // 支持只覆盖了部分子句：缺证明与比较基期不同留不同的原因码。
  if (source.stance === "support" && source.uncovered?.length && !jevSemantic) return source.gap === "base_period" ? "base_period_mismatch" : "partial_coverage";
  // 复合断言子句或因果并列后果未全覆盖：不得用局部证据给整句背书；Jev semantic 已复核词面等价语义时跳过这一词面守卫。
  if (!jevSemantic && source.stance === "support" && (compoundSubclauseGaps(claim?.text, source.quote).length || causalCoverageGaps(claim?.text, source.quote, claim?.kind).length)) return "partial_coverage";
  // 画面实例身份需要画面或同一视频的明确识别。型号资料页只能证明型号存在。
  if (source.stance === "support" && /^(?:这(?:是|是一台|是一部)|画面中(?:是|的)|该设备)/u.test(normaliseText(claim?.text))) return "instance_unverified";
  // 预测/展望材料不得证实或反驳已发生事实。
  if (forecastOnlyQuote(claim?.text, source.quote)) return "condition_mismatch";
  // 长整数/千分位与空格分组整数不一致、均值vs时点口径冲突、目标达成类说法无佐证，均不得计为有效票。
  if (groupedIntegerMismatch(claim?.text, source.quote, source.stance, source.subject ?? "")) return "condition_mismatch";
  if (statisticalBasisConflict(claim?.text, source.quote)) return "condition_mismatch";
  if (!jevSemantic && source.stance === "support" && targetAttainmentUnbacked(claim?.text, source.quote)) return "partial_coverage";
  const material = [source.title, source.quote, source.paragraph?.clause].filter(Boolean).join(" ");
  // 统计发布版本或修订批次未对齐时（跨阶段），单一版本的数字不能直接构成反驳；同阶段修订允许反驳。
  const primaryReleaseStage = (value) => (/修订|更正|最终核实/u.test(value) ? "revised"
    : /初报|初步|初次发布|快报/u.test(value) ? "preliminary"
      : /年鉴|统计公报/u.test(value) ? "compendium" : null);
  const claimStage = primaryReleaseStage(normaliseText(claim?.text));
  const sourceStage = primaryReleaseStage(material);
  if (source.stance === "contradict" && claimStage && sourceStage && claimStage !== sourceStage) return "release_mismatch";
  // 统计发布方明确不同时，不能拿另一统计体系的数字直接反驳。
  const departments = (value) => String(value ?? "").match(/(?:行政安全部|统计厅|统计局|民政部|登记厅|人口统计局|内务部|卫生部)/gu) ?? [];
  const claimDepartments = departments(claim?.text);
  const sourceDepartments = departments([material, source.snippet].filter(Boolean).join(" "));
  if (source.stance === "contradict" && claimDepartments.length && sourceDepartments.length &&
      !claimDepartments.some((name) => sourceDepartments.includes(name))) return "condition_mismatch";
  // 多项统计出现两项以上的小幅差异且没有发布口径信息时，单份二档报道先保留待复核。
  if (source.stance === "contradict" && source.fact_source?.tier === 2 && hasMultipleSmallDifferences(claim?.text, source.quote)) {
    return "release_mismatch";
  }
  // 职位词被字幕截断时，辞任报道不能单独作为反驳。
  if (source.stance === "contradict" && /(?:宣布|资讯|任命).{0,12}(?:总裁|首席执行官)/u.test(normaliseText(claim?.text)) &&
      /辞去.{0,20}(?:总裁|首席执行官|董事会成员)/u.test(material)) return "transcription_uncertain";
  // 性能数字必须来自同一测试项目。不同项目的数值不构成反驳。
  const project = (value) => String(value ?? "").match(/(?:3DMark(?:\s*\w+)?|Geekbench|Blender|Cinebench|SPEC\w*|SNL)/iu)?.[0]?.toLowerCase() ?? null;
  const claimProject = project([claim?.text, ...(claim?.context?.qualifiers ?? []), ...(claim?.context?.lines ?? []).map((line) => line?.text)].join(" "));
  const sourceProject = project(material);
  if (source.stance === "contradict" && claimProject && sourceProject && claimProject !== sourceProject) return "condition_mismatch";
  if (source.scope?.components?.region?.some((component) => component.state !== "matched")) return "condition_missing";
  const neighbourSet = new Set();
  for (const line of Array.isArray(claim?.context?.neighbours) ? claim.context.neighbours : []) {
    if (typeof line !== "string" || !line.trim()) continue;
    neighbourSet.add(line);
    neighbourSet.add(line.slice(0, 40));
  }
  const resolvedYears = claim?.context?.resolved_years ?? null;
  const effectiveClaimText = resolvedYears ? applyResolvedYears(claim?.text, resolvedYears) : claim?.text;
  const explicitQualifiers = (claim?.context?.qualifiers ?? []).filter((q) => typeof q === "string" && q.trim() && !neighbourSet.has(q));
  const qualifiers = [...explicitQualifiers, ...(claim?.plan?.anchors ?? [])
    .filter((a) => a.kind === "year" || a.kind === "model" || a.kind === "condition").map((a) => a.resolved ?? a.quote)];
  const yearText = [effectiveClaimText, ...qualifiers].filter(Boolean).join(" ");
  // 断言里的比较基期年份（如「比 2022 年增加 52 万」）是基期而非报告期：
  // 它从限定项再次带入 yearText 时也不能要求来源逐字写出该年份。
  const baseYears = new Set(comparisonBaseYears(effectiveClaimText));
  const qualifierYears = qualifiers.flatMap((q) => {
    const hay = normaliseYears(q);
    const found = [...hay.matchAll(/(?<!\d)((?:19|20)\d{2})(?=\s*年)/g)].map((m) => m[1]);
    if (/^(?:19|20)\d{2}$/.test(hay)) found.push(hay);
    return found;
  })
    .filter((year) => !baseYears.has(year));
  const years = new Set([...reportYears(effectiveClaimText, source.quote), ...qualifierYears]);
  const conditions = qualifiers.filter((q) => q.length <= 12 && /(?:负载|工况|峰值|平均|含税|统计口径|同比|环比|同等|(?:默认|极限|竞技|性能)模式)/.test(q));
  // 数值冲突反驳票的年份覆盖可在摘要中定位被反驳数值的目标年份（仍不读取 published_at）。
  const datedMaterial = normaliseYears(numericConflictBasis
    ? [source.title, source.quote, source.snippet, source.paragraph?.clause].filter(Boolean).join(" ")
    : material);
  if ([...years].some((year) => !hasMention(datedMaterial, year))) return reportYears(datedMaterial).length ? "condition_mismatch" : "condition_missing";
  if (source.stance === "support" && missingExplicitDate(claim?.text, material)) return "condition_missing";
  const versionMismatch = versionExclusion(yearText, source);
  if (versionMismatch) return versionMismatch;
  if (conditions.some((condition) => !hasMention(material, condition))) return "condition_missing";
  return null;
}

// 对已经核过立场的材料按原件归组。重叠关系可传递，共用原件以一票为限。
export function groupFactEvidence(sources) {
  const groups = [];
  for (const source of sources) {
    const matching = groups.filter((group) => group.some((other) => sameFactOrigin(source, other)));
    const combined = [...matching.flat(), source];
    for (const group of matching) groups.splice(groups.indexOf(group), 1);
    groups.push(combined);
  }
  return groups;
}

export function aggregateFactVerification(input = {}) {
  const { claim, judged = [], related = [], search = { ok: true }, judgeOk = true } = input;
  const timeless = input.timeless === true || isTimelessAcademicClaim(claim, input.videoMeta, input.now);
  const homophone = claim?.context?.homophone_correction && typeof claim.context.homophone_correction === "object"
    ? { original: String(claim.context.homophone_correction.original ?? ""), corrected: String(claim.context.homophone_correction.corrected ?? "") }
    : null;
  const queryCorrections = Array.isArray(claim?.context?.query_corrections) ? claim.context.query_corrections.filter((entry) => entry && typeof entry === "object") : [];
  const homophoneQuery = queryCorrections.some((entry) => entry.kind === "homophone");
  const sources = judged.map((source) => ({ ...source, fact_vote: false }));
  const counts = { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } };
  const conditionalVotes = { support: 0, contradict: 0 };
  const answerBankVotes = { support: 0, contradict: 0 };
  const legacyCandidates = [];
  const voting = search.ok && judgeOk;
  const uncertainYear = hasUncertainYear(claim?.text) || hasUnresolvedTwoDigitYear(claim);
  for (const group of groupFactEvidence(sources)) {
    const identity = group.map((source) => source.fact_source?.group ?? source.url).sort()[0];
    const rank = (a, b) => a.fact_source?.tier - b.fact_source?.tier || (a.rank ?? 0) - (b.rank ?? 0) || a.url.localeCompare(b.url);
    const eligible = [];
    for (const source of group) {
      source.evidence_group = identity;
      const exclusion = factExclusion(source, claim, uncertainYear);
      if (exclusion) source.fact_exclusion = exclusion;
      else if (voting && isVote(source)) eligible.push(source);
    }
    const representative = eligible.sort(rank)[0];
    if (representative && eligible.every((source) => representative.stance === source.stance)) {
      representative.fact_vote = true;
      counts[representative.stance]["tier" + representative.fact_source.tier] += 1;
      if (representative.fact_source?.conditional_encyclopedia === true) conditionalVotes[representative.stance] += 1;
      if (representative.fact_source?.answer_bank === true) answerBankVotes[representative.stance] += 1;
      for (const source of eligible) if (source !== representative) source.fact_exclusion = "same_origin";
    } else if (representative) {
      for (const source of eligible) source.fact_exclusion = "origin_conflict";
    }
    // 兼容投影只使用实际送判、引文可用且旧档有资格的页面。
    const legacy = group.filter((source) => source.tier <= 3 && (!isVote(source) || !source.fact_exclusion || source.fact_exclusion === "same_origin"));
    if (legacy.length) {
      const best = legacy.sort((a, b) => Number(isVote(b)) - Number(isVote(a)) || a.tier - b.tier || rank(a, b))[0];
      legacyCandidates.push(best);
    } else {
      const context = group.filter((source) => source.tier <= 3).sort(rank)[0];
      if (context) legacyCandidates.push({ ...context, stance: "irrelevant", quote: null });
    }
  }
  const compatibility = aggregateVerdict({
    ...input,
    judged: legacyCandidates.map((source) => ({ ...source, stance: voting ? source.stance : "irrelevant" })),
    related: [...related, ...judged.filter((source) => source.tier > 3)],
  });

  const S = counts.support.tier1 + counts.support.tier2;
  const C = counts.contradict.tier1 + counts.contradict.tier2;
  const capSupport = homophone !== null || homophoneQuery || (S > 0 && conditionalVotes.support === S) || (S > 0 && answerBankVotes.support === S);
  const capContradict = homophone !== null || homophoneQuery || (C > 0 && conditionalVotes.contradict === C) || (C > 0 && answerBankVotes.contradict === C);
  let assessment = "undetermined";
  let reason = null;
  if (!search.ok) reason = "search_unavailable";
  else if (!judgeOk) reason = "judge_unavailable";
  else if (uncertainYear) reason = "year_uncertain";
  else if (!judged.some(isFactEligible)) reason = judged.length || related.length ? "only_low_tier" : "no_sources";
  else if (!S && !C) reason = "no_relevant";
  else if (S && C) assessment = "conflicting";
  else if (S) assessment = !capSupport && (counts.support.tier1 || S >= 2) ? "strong_support" : "weak_support";
  else assessment = !capContradict && (counts.contradict.tier1 || C >= 2) ? "strong_contradict" : "weak_contradict";
  // 标准模式：条件百科参与成票或同音纠错通道得到的结果不主动弹窗；强护航沿用既有 weak_contradict 策略。
  const soleConditional = (side) => {
    const total = counts[side].tier1 + counts[side].tier2;
    return total > 0 && conditionalVotes[side] === total;
  };
  const conditionalSole = soleConditional("support") || soleConditional("contradict");
  const soleAnswerBank = (side) => {
    const total = counts[side].tier1 + counts[side].tier2;
    return total > 0 && answerBankVotes[side] === total;
  };
  const answerBankSole = soleAnswerBank("support") || soleAnswerBank("contradict");
  // 标记与核验时模式解耦：标准模式的检查在弹窗层按当前模式执行，模式切换后不会漏拦。
  const standardPopupSuppressed = homophone !== null || homophoneQuery || conditionalSole || answerBankSole;

  const assembled = {
    ...compatibility,
    assessment_sources: sourceResults(sources.map((source) => ({ ...source, evidence: source.evidence ?? "search_snippet" }))),
    assessment_related: relatedResults(related),
    assessment_version: ASSESSMENT_VERSION,
    assessment,
    assessment_label: ASSESSMENT_LABELS[assessment],
    assessment_reason: reason,
    assessment_counts: counts,
    assessment_stale: sourcesAreStale(sources.filter((source) => source.fact_vote), claim, input.now, input.thresholds?.staleDays ?? VERIFY.thresholds.staleDays, timeless),
    auto_open_eligible: assessment === "conflicting" || (assessment === "strong_contradict" && C >= 2),
    ...(homophone ? { homophone_correction: homophone } : {}),
    ...(queryCorrections.length ? { query_corrections: queryCorrections } : {}),
    ...(standardPopupSuppressed ? { standard_popup_suppressed: true } : {}),
  };
  const highlight = buildVerificationHighlight(assembled);
  return highlight ? { ...assembled, highlight } : assembled;
}

// 视频级：有 contradicted / partially_off 时选出应主动提示的那一条（contradicted 优先，同档取 t 最早）。没有则 null。
const SEVERITY = { contradicted: 0, partially_off: 1 };
const ASSESSMENT_SEVERITY = { strong_contradict: 0, conflicting: 1, weak_contradict: 2 };

function resolvePopupPolicy(policy) {
  const fallback = VERIFY_PROFILES.standard.popup;
  if (typeof policy === "string") {
    const profile = VERIFY_PROFILES[policy] ?? VERIFY_PROFILES.standard;
    return { mode: profile.mode, ...profile.popup };
  }
  if (!policy || typeof policy !== "object") return { mode: "standard", ...fallback };
  const base = policy.popup && typeof policy.popup === "object" ? policy.popup : policy;
  return {
    mode: typeof policy.mode === "string" ? policy.mode : (typeof base.mode === "string" ? base.mode : null),
    enabled: base.enabled !== false,
    auto_open_assessments: Array.isArray(base.auto_open_assessments) ? base.auto_open_assessments : fallback.auto_open_assessments,
    min_contradict_for_popup: base.min_contradict_for_popup === null
      ? null
      : (Number.isFinite(base.min_contradict_for_popup) ? base.min_contradict_for_popup : fallback.min_contradict_for_popup),
  };
}

// 标准模式下，同音纠错通道或任一侧仅由条件百科成票的结果不主动弹窗。
// 结论上已带标准模式的抑制标记时直接用；模式切换后按现有票重新判断。
function standardPopupSuppressedBy(value) {
  if (value?.standard_popup_suppressed === true || value?.homophone_correction != null) return true;
  if (Array.isArray(value?.query_corrections) && value.query_corrections.some((entry) => entry?.kind === "homophone")) return true;
  const counts = value?.assessment_counts;
  if (!counts) return false;
  const conditional = { support: 0, contradict: 0 };
  const answerBank = { support: 0, contradict: 0 };
  for (const source of Array.isArray(value.assessment_sources) ? value.assessment_sources : []) {
    if (source?.fact_vote !== true) continue;
    if (source.fact_source?.conditional_encyclopedia === true && (source.stance === "support" || source.stance === "contradict")) conditional[source.stance] += 1;
    if (source.fact_source?.answer_bank === true && (source.stance === "support" || source.stance === "contradict")) answerBank[source.stance] += 1;
  }
  return ["support", "contradict"].some((side) => {
    const total = (counts[side]?.tier1 ?? 0) + (counts[side]?.tier2 ?? 0);
    return total > 0 && (conditional[side] === total || answerBank[side] === total);
  });
}

const popupSeverity = (value, popupPolicy) => {
  if (!value || popupPolicy.enabled === false) return undefined;
  if (value.gate_override === true || value.user_disputed === true || value.needs_reverification === true) return undefined;
  // 标准模式下，条件百科参与成票或同音纠错通道得到的结果不主动弹窗（强护航沿用既有策略）。
  if (popupPolicy.mode === "standard" && standardPopupSuppressedBy(value)) return undefined;
  if (hasAssessment(value)) {
    if (!popupPolicy.auto_open_assessments.includes(value.assessment)) return undefined;
    if (value.assessment === "strong_contradict" && Number.isFinite(popupPolicy.min_contradict_for_popup)) {
      const counts = value.assessment_counts?.contradict;
      const contradictVotes = counts
        ? (counts.tier1 ?? 0) + (counts.tier2 ?? 0)
        : (Number.isFinite(value.counts?.C) ? value.counts.C : null);
      if (contradictVotes !== null) {
        if (contradictVotes < popupPolicy.min_contradict_for_popup) return undefined;
      } else if (popupPolicy.min_contradict_for_popup >= 2 && value.auto_open_eligible !== true) {
        return undefined;
      }
    }
    return ASSESSMENT_SEVERITY[value.assessment];
  }
  return SEVERITY[value.verdict];
};

export function pickPopup(verifications, policy) {
  const popupPolicy = resolvePopupPolicy(policy);
  if (popupPolicy.enabled === false) return null;
  const hits = (Array.isArray(verifications) ? verifications : [])
    .map((v, index) => ({ v, index }))
    .filter(({ v }) => popupSeverity(v, popupPolicy) !== undefined);
  if (!hits.length) return null;
  hits.sort((a, b) => popupSeverity(a.v, popupPolicy) - popupSeverity(b.v, popupPolicy) || (a.v.claim?.t ?? Infinity) - (b.v.claim?.t ?? Infinity) || a.index - b.index);
  return hits[0].index;
}
