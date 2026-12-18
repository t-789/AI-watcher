// 搜索计划与有界补查：纯函数，无 I/O、不读系统时钟（nowMs 是参数）、无 console。
// docs/PLAN-AGENT-SEARCH.md §3–§4：模型提"问题、锚点、查询、缺口动作"，
// 这个模块决定计划是否合法、动作能不能执行、什么时候必须停。模型不执行任何动作，也不能改写断言原文。
import { VERIFY, VERIFY_PLAN } from "./constants.js";
import { hasAssessment } from "./verify.js";
import { scienceTermAliases } from "./science-terms.js";

export const PLAN_VERSION = VERIFY_PLAN.version;
export const ANCHOR_KINDS = Object.freeze(["entity", "year", "model", "unit", "condition"]);
// 硬锚点：改写查询时不许丢掉的对象/年份/型号——丢了就是换了核对对象，不是"改写"。
export const HARD_ANCHOR_KINDS = Object.freeze(["entity", "model", "year"]);
// common_knowledge：模型判断为公认常识、且不含可错的量 → 不花检索（2026-11-16）
// pending_budget（2026-11-18）：候选合法但本轮三条上限没排上——有明确去向，不是"已核验"
// not_assertion（2026-11-18）：原句是提问或猜测，不是作者主张——要能看见，不能被静默丢掉
export const DEFERRED_REASONS = Object.freeze(["ambiguous_entity", "missing_condition", "common_knowledge", "pending_budget", "not_assertion"]);
// 缺口码：由判定结果的原因映射而来，模型只看到码，不看我们的内部措辞。
export const GAPS = Object.freeze([
  "no_sources", "no_relevant", "low_tier_only", "single_source", "single_contradict", "conflict_condition", "thin_support", "service_failure", "judge_failure",
]);
// 这些缺口值得再查一次；服务故障、阈值类缺口与"判断没跑成"不靠改写查询解决。
export const REFINABLE_GAPS = Object.freeze(["no_sources", "no_relevant", "low_tier_only", "single_source", "single_contradict", "conflict_condition"]);
export const STOP_REASONS = Object.freeze([
  "model_stop", "model_unavailable", "not_refinable", "empty_query", "url_in_query", "banned_word", "lost_anchor",
  "duplicate_query", "too_few_terms", "over_budget", "deadline", "rewrite_used", "no_added_evidence", "refine_failed",
]);

const GAP_OF_REASON = Object.freeze({
  no_sources: "no_sources",
  only_low_tier: "low_tier_only",
  no_relevant: "no_relevant",
  single_source: "single_source",
  conflict_unclear: "conflict_condition",
  insufficient_support: "thin_support",
  search_unavailable: "service_failure",
  judge_unavailable: "judge_failure",
});

const URL_LIKE = /https?:\/\/|www\.|[a-z0-9-]+\.(?:com|cn|net|org|io|edu)(?:\/|$)/i;

const norm = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
// 比对用的键：忽略大小写、空白与标点，避免"65W"与"65 W"被判成丢失锚点。
const key = (value) => norm(value).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");

export function bannedWordIn(text) {
  const t = norm(text);
  return VERIFY.bannedWords.find((w) => t.includes(w)) ?? null;
}

// 检索查询不是面向用户的结论文案：允许使用「谣言 / 辟谣 / 真的假的 / 不实 / 真相」
// 这类中性核验词来找权威辟谣或原始材料；只拦会直接把偏见塞给检索器的污名化词。
export const QUERY_BANNED_WORDS = Object.freeze(["造谣", "虚假", "骗局", "欺骗", "假新闻"]);
export function queryBannedWordIn(text) {
  const t = norm(text);
  return QUERY_BANNED_WORDS.find((w) => t.includes(w)) ?? null;
}

export function normaliseQuery(value) {
  const text = norm(value).replace(/[\u0000-\u001f]/g, "");
  return text ? [...text].slice(0, VERIFY_PLAN.maxQueryChars).join("") : "";
}

// Knowledge Track 查询词校验（设计 §C2）：不要求中文原词逐字出现在查询或英文引文中，
// 但仍不许空查询、网址、禁用词、重复查询，并要求至少 2 个有效检索词（排除纯泛词）。
const KNOWLEDGE_QUERY_GENERIC = new Set([
  "视频", "研究", "资料", "科学", "知识", "论文", "文章", "查询", "搜索", "答案", "结论", "信息", "内容",
  "问题", "方法", "介绍", "科普", "什么", "为什么", "如何", "怎么", "哪些", "是否", "真的", "这个", "那个",
  "一个", "这种", "时候", "可能", "就是", "以及", "the", "and", "for", "with", "about", "from", "that", "this",
]);

export function knowledgeQueryTerms(query) {
  const text = norm(query);
  if (!text) return [];
  const raw = text.split(/[\s,，。.；;：:、/|｜+]+/u).map((token) => token.trim()).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const token of raw) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    if (KNOWLEDGE_QUERY_GENERIC.has(key)) continue;
    if (/^[A-Za-z0-9-]+$/.test(token) ? token.length < 2 : [...token].length < 2) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

export function validateKnowledgeQuery(query, options = {}) {
  const text = norm(query);
  if (!text) return "empty_query";
  if (URL_LIKE.test(text)) return "url_in_query";
  if (queryBannedWordIn(text)) return "banned_word";
  const target = key(text);
  for (const seen of Array.isArray(options.seenQueries) ? options.seenQueries : []) {
    if (target && target === key(seen)) return "duplicate_query";
  }
  if (knowledgeQueryTerms(text).length < 2) return "too_few_terms";
  return null;
}

// 这段文字出现在输入的哪一处（回填来源与时间戳，不信模型给的 from/i）
export function sourceOf(quote, input = {}) {
  const text = norm(quote);
  if (!text) return null;
  if (norm(input.claimText).includes(text)) return { from: "claim", i: null, t: null };
  for (const line of Array.isArray(input.neighbors) ? input.neighbors : []) {
    if (norm(line?.text).includes(text)) return { from: "line", i: Number.isInteger(line?.i) ? line.i : null, t: Number.isFinite(line?.t) ? line.t : null };
  }
  if (norm(input.title).includes(text)) return { from: "title", i: null, t: null };
  if (norm(input.desc).includes(text)) return { from: "desc", i: null, t: null };
  return null;
}

function buildAnchors(raw, input) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw) ? raw.slice(0, VERIFY_PLAN.maxAnchors * 2) : []) {
    let quote = norm(typeof entry === "string" ? entry : entry?.quote);
    if (!quote || [...quote].length > 80) continue;
    // 团队/课题组尾缀归一化（设计 §C2）：避免把「英国谢菲尔德大学的研究团队」整串锁成硬锚点。
    // 只剥「的+团队后缀」或以机构名结尾的团队后缀，避免把「国家重点实验室」这类专名剥成残词。
    const teamSuffix = quote.match(/(?:的)?(?:研究团队|研究小组|课题组|团队|实验室|研究组)$/u);
    if (teamSuffix) {
      const stripped = quote.slice(0, quote.length - teamSuffix[0].length).trim();
      const orgTail = /(?:大学|学院|研究所|研究院|科学院|研究中心|中心|公司|集团|医院|政府|局|部|委)$/u.test(stripped);
      if (stripped && stripped !== quote && (teamSuffix[0].startsWith("的") || orgTail) && sourceOf(stripped, input)) quote = stripped;
    }
    const size = [...quote].length;
    if (seen.has(quote)) continue;
    const at = sourceOf(quote, input);
    if (!at) continue; // 锚点回不到输入：丢弃，不猜
    // 没标种类就当软锚点（condition）：宁可少拦一次改写，也不因为凭空假定"这是对象"而拒绝合法查询。
    const kind = typeof entry === "object" && ANCHOR_KINDS.includes(String(entry?.kind ?? "").trim()) ? String(entry.kind).trim() : "condition";
    const rawResolved = typeof entry === "object" && typeof entry?.resolved === "string" ? norm(entry.resolved) : "";
    let resolved = kind === "year" && /^(?:1\d|20)\d{2}\s*年?$/.test(rawResolved) ? rawResolved.replace(/\s*年?$/, "年") : null;
    let finalKind = kind;
    // 只有明确公历年份（四位 18xx/19xx/20xx，或带明确四位 resolved）才是硬 year 锚点；
    // "23亿年前"、"几万年前"、"300年前"、"100年"、"上世纪"等是时间条件，降级为软锚点，不阻断二轮改写。
    if (finalKind === "year" && !resolved && !/(?:1[89]|20)\d{2}/.test(quote)) {
      finalKind = "condition";
    }
    // 带描述/状语结构的过长从句不是对象名（如"人类胚胎发育的最早阶段"），降级为软条件；
    // 机构全称（局/部/院/会/大学/公司/集团/研究所）不在此列。
    if (finalKind === "entity" && size > 10 && ENTITY_CLAUSE_RE.test(quote) && !ORG_NAME_RE.test(quote)) {
      finalKind = "condition";
    }
    // 通用实验器材不含具体商业型号编码时不再接受 hard model（设计 §C2），降级为条件。
    if (finalKind === "model" && EQUIPMENT_RE.test(quote) && !EQUIPMENT_MODEL_CODE_RE.test(quote)) {
      finalKind = "condition";
    }
    if (finalKind !== "year") resolved = null;
    seen.add(quote);
    out.push({ quote, kind: finalKind, from: at.from, i: at.i, t: at.t, ...(resolved ? { resolved } : {}) });
    if (out.length >= VERIFY_PLAN.maxAnchors) break;
  }
  return out;
}

// 描述性从句（不是具体对象名）与机构全称特征：用于过长 entity 锚点的降级防线。
const ENTITY_CLAUSE_RE = /的(?:最早|早期|过程|阶段|时候|时候的|情况)/;
const ORG_NAME_RE = /局|部|院|会|大学|公司|集团|研究所/;
const EQUIPMENT_RE = /(?:试验机|试验台|测试机|光谱仪|显微镜|离心机|示波器|质谱仪|色谱仪|流量计|测力计|温度计|传感器|仪器|装置)/;
const EQUIPMENT_MODEL_CODE_RE = /[A-Za-z]{1,10}[-\s]?\d{1,5}/;

// 待解析记录：原文里有指代/缺条件，本轮不猜也不检索，等后续字幕给出依据。
export function buildDeferred(raw, input) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const quote = norm(entry?.quote);
    const size = [...quote].length;
    if (!quote || size > 120 || seen.has(quote)) continue; // 与断言原句同上限：待解析记录引用的就是原句
    const reason = String(entry?.reason ?? "").trim();
    if (!DEFERRED_REASONS.includes(reason)) continue;
    const at = sourceOf(quote, input);
    if (!at) continue;
    const missing = norm(entry?.missing);
    seen.add(quote);
    out.push({ quote, reason, missing: missing && missing.length <= 60 ? missing : null, from: at.from, i: at.i, t: at.t });
    if (out.length >= VERIFY_PLAN.maxDeferredPerRound) break;
  }
  return out;
}

// 同一条内容的待解析记录有界保存：同一句只留一条，新的在前，总数不超过上限。
export function mergeDeferred(existing, incoming, max = VERIFY_PLAN.maxDeferred) {
  const out = [];
  const seen = new Set();
  for (const entry of [...(Array.isArray(incoming) ? incoming : []), ...(Array.isArray(existing) ? existing : [])]) {
    const quote = norm(entry?.quote);
    if (!quote || seen.has(quote)) continue;
    seen.add(quote);
    out.push({ quote, reason: DEFERRED_REASONS.includes(entry?.reason) ? entry.reason : "missing_condition", missing: norm(entry?.missing) || null, from: entry?.from ?? null, i: Number.isInteger(entry?.i) ? entry.i : null, t: Number.isFinite(entry?.t) ? entry.t : null });
    if (out.length >= max) break;
  }
  return out;
}

export function hardAnchors(anchors) {
  return (Array.isArray(anchors) ? anchors : []).filter((a) => HARD_ANCHOR_KINDS.includes(a?.kind));
}

// 改写后的查询丢了哪几个硬锚点（返回缺失的引文，空数组表示没丢）。
// options.verifiedEntityAliases：纯代码校验通过的等价词（原中文 entity → 等价词列表），
// 只放宽 entity 类硬锚点；model 与 year 锚点零放宽。
export function lostAnchors(query, anchors, options = {}) {
  const text = key(query);
  if (!text) return hardAnchors(anchors).map((a) => (a.kind === "year" && a.resolved ? a.resolved : a.quote));
  const aliases = { ...(options?.verifiedEntityAliases && typeof options.verifiedEntityAliases === "object" ? options.verifiedEntityAliases : {}) };
  if (options?.scienceAliases !== false) {
    for (const anchor of hardAnchors(anchors)) {
      if (anchor?.kind !== "entity" || !anchor.quote) continue;
      aliases[anchor.quote] = [...new Set([...(aliases[anchor.quote] ?? []), ...scienceTermAliases(anchor.quote)])];
    }
  }
  return hardAnchors(anchors).filter((a) => {
    if (text.includes(key(a.quote))) return false;
    if (a.kind === "entity") {
      const list = Array.isArray(aliases[a.quote]) ? aliases[a.quote] : [];
      if (list.some((alias) => typeof alias === "string" && alias && text.includes(key(alias)))) return false;
    }
    if (a.kind === "year" && typeof a.resolved === "string") {
      const rk = key(a.resolved);
      const digits = rk.replace(/年$/, "");
      if (rk && (text.includes(rk) || (digits.length === 4 && text.includes(digits)))) return false;
    }
    return true;
  }).map((a) => (a.kind === "year" && a.resolved ? a.resolved : a.quote));
}

// null = 可以检索；否则返回拒绝原因码
export function queryProblem(query, options = {}) {
  const text = norm(query);
  if (!text) return "empty_query";
  if (URL_LIKE.test(text)) return "url_in_query"; // 模型不许把任意网址塞进检索词
  if (queryBannedWordIn(text)) return "banned_word";
  // Knowledge Track：不再强制查询逐字包含中文硬锚点（设计 §C2）。
  if (options.track === "knowledge") return validateKnowledgeQuery(text, options);
  const aliases = { ...(options.verifiedEntityAliases && typeof options.verifiedEntityAliases === "object" ? options.verifiedEntityAliases : {}) };
  if (options.scienceAliases !== false) {
    for (const anchor of Array.isArray(options.anchors) ? options.anchors : []) {
      if (anchor?.kind !== "entity" || !anchor.quote) continue;
      aliases[anchor.quote] = [...new Set([...(aliases[anchor.quote] ?? []), ...scienceTermAliases(anchor.quote)])];
    }
  }
  if (lostAnchors(text, options.anchors, { ...options, verifiedEntityAliases: aliases }).length) return "lost_anchor";
  const target = key(text);
  for (const seen of Array.isArray(options.seenQueries) ? options.seenQueries : []) {
    if (target && target === key(seen)) return "duplicate_query";
  }
  return null;
}

function sanitiseText(value, max) {
  const text = norm(value).replace(/[\u0000-\u001f]/g, "");
  if (!text || bannedWordIn(text)) return null;
  return [...text].slice(0, max).join("");
}

// 计划的结构化与逐字段校验（ai.js 传入已验证的输入片段，这里只做纯逻辑）。
// 返回 { question, evidence_needed, anchors, query, problem }：
//   problem 非 null 表示模型给的查询不可用；调用方按确定性旧查询兜底，并记录来源，不凭空补。
export function buildPlan(raw, input = {}) {
  const entry = raw && typeof raw === "object" ? raw : {};
  const anchors = buildAnchors(entry.anchors, input);
  const query = normaliseQuery(entry.query);
  return {
    question: sanitiseText(entry.question, VERIFY_PLAN.maxQuestionChars),
    evidence_needed: sanitiseText(entry.evidence_needed, VERIFY_PLAN.maxEvidenceChars),
    anchors,
    query,
    problem: queryProblem(query, { anchors, verifiedEntityAliases: input.verifiedEntityAliases, track: input.track }),
  };
}

// ---- 判定结果 → 缺口码 ----
// 错误召回缺口：已有单源反驳（或弱反驳），但还没达到标准模式的双独立源弹窗门槛。
// 用 options.minContradict / autoOpensWeak 与当前护航档位的弹窗策略对齐：
// - standard：min=2、不自动放行 weak_contradict → 单源 weak / 单票 strong 都需补查；
// - guardian：min=1、已自动放行 weak_contradict → 已有单源错误提醒，不再额外补查。
export function gapOf(verdict, options = {}) {
  if (!verdict) return null;
  const current = hasAssessment(verdict);
  const assessment = current ? verdict.assessment : verdict.verdict;
  if (current && (assessment === "weak_contradict" || assessment === "strong_contradict")) {
    const minContradict = Number.isFinite(options?.minContradict) ? Number(options.minContradict) : VERIFY.thresholds.minIndependentContradict;
    const counts = verdict.assessment_counts?.contradict;
    const votes = counts ? (Number(counts.tier1) || 0) + (Number(counts.tier2) || 0) : 1;
    const weakNeedsMore = assessment === "weak_contradict" && options?.autoOpensWeak !== true;
    if (weakNeedsMore || votes < minContradict) return "single_contradict";
    return null;
  }
  if (assessment !== "undetermined") return null;
  // 网页补查不能确认原话中缺失的年份数位。
  if (current && verdict.assessment_reason === "year_uncertain") return null;
  return GAP_OF_REASON[current ? verdict.assessment_reason : verdict.reason] ?? "no_relevant";
}

// ---- 预算与期限（纯计数，时间由调用方传入）----
export function createBudget(options = {}) {
  const limits = { ...VERIFY_PLAN.budgets, ...(options.limits ?? {}) };
  const startedAt = Number.isFinite(options.startedAt) ? options.startedAt : 0;
  return { limits, started_at: startedAt, deadline_at: startedAt + limits.roundDeadlineMs, external: 0, cached: 0, model: 0, confirm: 0, per_claim: {}, refines: {} };
}

// kind: "search" 真实外部检索 | "cache" 缓存命中（不计外部请求）| "model" 逻辑模型调用
export function budgetCheck(budget, { kind, claimIndex = 0, nowMs = 0 } = {}) {
  if (!budget) return { ok: true, reason: null };
  if (Number.isFinite(nowMs) && nowMs >= budget.deadline_at) return { ok: false, reason: "deadline" };
  // 反驳二阶段复核使用独立余量：已命中的反驳票不能因为常规模型调用额度用尽而被静默吞掉。
  if (kind === "confirm") {
    const limit = Number.isFinite(budget.limits.maxConfirmCallsPerRound) ? budget.limits.maxConfirmCallsPerRound : 8;
    return budget.confirm >= limit ? { ok: false, reason: "over_budget" } : { ok: true, reason: null };
  }
  if (kind === "model") {
    return budget.model >= budget.limits.maxModelCallsPerRound ? { ok: false, reason: "over_budget" } : { ok: true, reason: null };
  }
  if (kind === "cache") return { ok: true, reason: null };
  if (budget.external >= budget.limits.maxExternalRequestsPerRound) return { ok: false, reason: "over_budget" };
  if ((budget.per_claim[claimIndex] ?? 0) >= budget.limits.maxExternalRequestsPerClaim) return { ok: false, reason: "over_budget" };
  return { ok: true, reason: null };
}

export function budgetSpend(budget, { kind, claimIndex = 0, count = 1 } = {}) {
  if (!budget) return budget;
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (kind === "confirm") { budget.confirm += 1; budget.model += 1; }
  else if (kind === "model") budget.model += 1;
  else if (kind === "refine") budget.refines[claimIndex] = (budget.refines[claimIndex] ?? 0) + 1;
  else if (kind === "cache") budget.cached += 1;
  else if (kind === "search") {
    if (!n) return budget;
    budget.external += n;
    budget.per_claim[claimIndex] = (budget.per_claim[claimIndex] ?? 0) + n;
  }
  return budget;
}

export function budgetSummary(budget) {
  if (!budget) return null;
  return { external: budget.external, cached: budget.cached, model: budget.model, confirm: budget.confirm ?? 0, per_claim: { ...budget.per_claim }, refines: { ...budget.refines }, limits: { ...budget.limits }, started_at: budget.started_at, deadline_at: budget.deadline_at };
}

// 该不该问模型"要不要补查"：null = 可以问；否则给出停止原因（不再花一次模型调用）
export function refineStopReason({ gap, budget, claimIndex = 0, nowMs = 0 } = {}) {
  if (!gap || !REFINABLE_GAPS.includes(gap)) return "not_refinable";
  if (!budget) return null;
  if (Number.isFinite(nowMs) && nowMs >= budget.deadline_at) return "deadline";
  if ((budget.refines[claimIndex] ?? 0) >= budget.limits.maxRefinesPerClaim) return "rewrite_used";
  if (budgetCheck(budget, { kind: "search", claimIndex, nowMs }).ok === false) return "over_budget";
  return null;
}

// 仅在检索事件日期时允许用年份找原件，并将已确认世纪的两位年份展开为四位年份。立场判断始终接收原始锚点。
export function retrievalAnchors(anchors, kind) {
  return (anchors ?? []).map((a) => {
    if (a?.kind === "year" && typeof a.resolved === "string" && /^(?:1\d|20)\d{2}年?$/.test(a.resolved)) {
      return { ...a, quote: a.resolved };
    }
    if (kind === "event" || kind === "time") {
      const match = a?.kind === "year" && /^(\d{4})年\s*\d{1,2}月\s*\d{1,2}[日号]$/u.exec(a.quote);
      if (match) return { ...a, quote: match[1] };
    }
    return a;
  });
}

// 模型提出的补查动作：stop / search。search 的查询必须过 queryProblem，否则按拒绝原因改成 stop。
export function validateRefine(raw, options = {}) {
  const entry = raw && typeof raw === "object" ? raw : {};
  if (String(entry.action ?? "").trim() !== "search") return { action: "stop", query: "", reason: "model_stop" };
  const query = normaliseQuery(entry.query);
  const anchors = retrievalAnchors(options.anchors, options.kind);
  // 允许省略月日，但不能把原日期换成另一个日期（Knowledge Track 无日期锚点槽位要求）。
  const knowledge = options.track === "knowledge";
  const changedDate = !knowledge && anchors?.some((a, i) => a !== options.anchors[i] &&
    /\d{1,2}月\s*\d{1,2}[日号]/u.test(query) && !key(query).includes(key(options.anchors[i].quote)));
  const problem = queryProblem(query, { ...options, anchors: changedDate ? options.anchors : anchors });
  if (problem) return { action: "stop", query: "", reason: problem };
  return { action: "search", query, reason: null };
}

// 回退查询去掉明显的口语句子（如"就颁给了这四个人"）：长中文短语里含口语连接/语气词且无数字时不保留。
const COLLOQUIAL_QUERY_RE = /[了们呢吧啊嘛]|这|那|就|还是|然后|其实/;
function cleanFallbackPrimary(primary) {
  return norm(primary).split(/\s+/).filter((token) => {
    if (!token) return false;
    if (!/[\u4e00-\u9fff]/.test(token)) return true;
    if (/\d/.test(token)) return true;
    if ([...token].length < 6) return true;
    return !COLLOQUIAL_QUERY_RE.test(token);
  }).join(" ");
}

// 科普/学术的兜底查询后缀按语义选择"原理/机制/研究"，不再一律拼"教材"或"官方公告"。
function scienceHintOf(text) {
  if (/原理|定理|定律|公式|方程|定义|法则/.test(text)) return "原理";
  if (/机制|过程|通路|反应|机理|代谢|作用/.test(text)) return "机制";
  return "研究";
}

// 当模型无法给出安全的新词时，第二家可带原查询寻找原件，不直接复用被拒绝的模型文字。
// options.timeless / options.englishTerms：科普内容的英文二轮回退优先用简短英文学名（≤5 词）。
export function originalSourceQuery(primary, claim, options = {}) {
  const track = options?.track ?? claim?.track ?? null;
  if (claim?.kind === "time" || claim?.kind === "event") {
    const anchors = retrievalAnchors(claim.plan?.anchors, claim.kind);
    const shorter = norm(primary).replace(/(\d{4}年)\s*\d{1,2}月\s*\d{1,2}[日号]/gu, "$1");
    if (shorter !== norm(primary)) {
      const candidate = normaliseQuery(shorter + " 时间线");
      if (!queryProblem(candidate, { anchors, track })) return candidate;
    }
  }
  const timeless = options?.timeless === true;
  const englishTerms = Array.isArray(options?.englishTerms)
    ? options.englishTerms.filter((term) => typeof term === "string" && term.trim()).slice(0, 5)
    : [];
  if (timeless && englishTerms.length) {
    const candidate = normaliseQuery(englishTerms.join(" ").split(/\s+/).slice(0, 5).join(" "));
    if (candidate && !queryProblem(candidate, { track })) return candidate;
  }
  const text = [primary, claim?.plan?.evidence_needed].filter(Boolean).join(" ");
  const topics = Array.isArray(options?.topics) ? options.topics : [];
  const science = timeless || topics.some((entry) => (entry?.t === "science" || entry?.t === "study") && Number(entry.w) > 0);
  const hint = /统计|人口|同比|环比|年末|年度|增加值|增速|生产总值|收入|财政/.test(text) ? "统计公报"
    : /规格|参数|型号|版本|芯片|处理器|屏幕|容量|电池|刷新率/i.test(text) ? "官方文档"
      : science ? scienceHintOf(text)
        : claim?.kind === "event" || claim?.kind === "time" ? "官方公告" : "原始资料";
  const query = cleanFallbackPrimary(primary);
  if (!query || queryProblem(query, { track })) return "";
  return query.includes(hint) || [...query].length + hint.length + 1 > VERIFY_PLAN.maxQueryChars ? query : query + " " + hint;
}
