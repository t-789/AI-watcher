// 核验结论的展示文案：固定模板，由代码拼，不让模型自由发挥（docs/VERIFY-SPEC.md）。
// 纯函数。我们自己写的措辞不得含 VERIFY.bannedWords；来源原文与断言原句只以「」引用。
import { VERIFY } from "./constants.js";
import { hasAssessment } from "./verify.js";

const HEADLINE = {
  contradicted: "检索到的来源与这句说法不一致。",
  partially_off: "这句说法与来源部分一致，但有出入",
  consistent: "检索到的来源与这句说法一致。",
};

// 新结论文案：存在 assessment 时以它为准，不再沿用旧四档投影的“资料不足”文案。
const ASSESSMENT_HEADLINE = Object.freeze({
  strong_support: "已有来源支持这句说法。",
  weak_support: "已有来源倾向于支持这句说法，但独立来源仍有限。",
  strong_contradict: "检索到的来源与这句说法不一致。",
  weak_contradict: "有公开来源给出了与这句说法不同或不符的内容。",
  conflicting: "不同公开来源之间存在分歧。",
});

const UNDETERMINED = {
  year_uncertain: "原句中的年份可能缺字，请对照视频原音确认。",
  no_sources: "没有检索到相关来源，无法判断。",
  only_low_tier: "找到的来源尚不足以作为判断依据，可展开相关链接查看。",
  no_relevant: "检索摘要没有提供足够的对应信息，暂时无法判断。",
  release_mismatch: "已有来源的统计数值存在小幅差异，可能属不同发布口径或修订批次，暂时无法判断。",
  conflict_unclear: "有来源给出了不同的说法，但不足以下结论。",
  single_source: "已找到 1 个独立来源支持这句说法，仍需交叉验证。",
  insufficient_support: "支持这句说法的独立来源数量不足，不足以确认。",
  judge_unavailable: "未能完成来源比对，无法判断。",
};

const SEARCH_DETAIL = {
  budget_exhausted: "今日核验额度已用完，未能检索。",
  all_engines_suspended: "检索服务暂时不可用，未能检索。",
  unreachable: "检索服务暂时不可用，未能检索。",
  engines_unresponsive: "部分检索引擎暂时无响应，未能完成检索。",
  timeout: "检索超时，未能检索。",
  disabled: "未启用检索，未能核验。",
  auth_failed: "检索服务的密钥无效，未能检索。",
  quota_exhausted: "检索服务余额不足，未能检索。",
  rate_limited: "检索请求过于频繁，暂时未能检索。",
  upstream_error: "检索服务暂时出错，未能检索。",
  bad_query: "没有可用的检索词，未能检索。",
};

const DIFF_LABEL = { number: "数字不同", time: "时间不同", scope: "范围不同" };

// 同音纠错固定提示：不写「错误」「虚假」等定性词，只并列字幕原词与校验后的近音词。
export function homophoneNote(correction) {
  const original = typeof correction?.original === "string" ? correction.original.trim() : "";
  const corrected = typeof correction?.corrected === "string" ? correction.corrected.trim() : "";
  if (!original || !corrected || original === corrected) return "";
  return "字幕写「" + original + "」，按近音词「" + corrected + "」核对。";
}

export function queryCorrectionNote(correction) {
  if (!correction || correction.kind !== "homophone") return "";
  const original = typeof correction.original === "string" ? correction.original.trim() : "";
  const corrected = typeof correction.corrected === "string" ? correction.corrected.trim() : "";
  if (!original || !corrected || original === corrected) return "";
  return correction.verified === true
    ? "检索按「" + corrected + "」核对（字幕写「" + original + "」）。"
    : "检索词把「" + original + "」写作「" + corrected + "」，未通过同音校验。";
}

// ---- 来源卡的四类判据（docs/PLAN-VERIFY-EVIDENCE-IMPL.md §2.2）----
// 逐条来源回答：它到底支持这句、与这句有出入、对象或条件对不上，还是题目相关但缺证据。
// 全部由已存字段（stance / downgraded / scope / subject / basis / evidence）推出：不调模型、不发请求。
// 旧记录缺 downgraded / scope / evidence 时按摘要口径显示，不补编原因。
export const SOURCE_CLASS = Object.freeze({
  support: "支持这句",
  contradict: "与这句有出入",
  mismatch: "对象或条件对不上",
  scope_unknown: "题目相关，缺少对应证据",
  insufficient: "当前材料不足",
});

// 分组顺序：先看有出入，再看对不上，最后才是支持与材料不足。
export const SOURCE_CLASS_ORDER = Object.freeze(["contradict", "mismatch", "scope_unknown", "support", "insufficient"]);

// 判成「对象或条件对不上」的降级码（§2.2）
export const MISMATCH_CODES = Object.freeze(["subject_mismatch", "quote_subject_mismatch", "ambiguous_subject", "condition_mismatch", "value_mismatch", "metric_mismatch", "ratio_mismatch"]);

// 分句绑定的四个降级码（2026-11-25 计划 §18/§19）：材料与这句不是同一事件动作、同一比较基期、
// 同一组的数值，或没覆盖到这句的必要子句。理由单独成码，不并进上面的对象/条件码。
export const CLAUSE_CODES = Object.freeze({
  event_date_mismatch: "mismatch",
  base_period_mismatch: "mismatch",
  cross_group_aggregate: "scope_unknown",
  clause_uncovered: "scope_unknown",
});

// 「为什么」的固定短句。浮层照抄同一份措辞（漂移由 tests/ext/verify-panel-criteria.test.js 锁定）；
// 带变量的句子只在上面接一句原文引用，整句仍有界（WHY_MAX 字）。
export const SOURCE_WHY = Object.freeze({
  support: "引文在对象与条件上对得上这句",
  support_title: "对象取自这条来源的标题，引文带对应数值",
  support_case_name: "字幕案件名疑似漏字，按金额与案情对上来源人名",
  support_anchor: "对象锚点在引文里逐字对上",
  support_cjk_number: "数字写法不同但数值相同",
  support_policy: "来源用的是更完整的政策名称",
  support_derived: "同比比例由来源的两个数值算得一致",
  support_ratio_equivalent: "来源用倍数/百分比表述，换算后与这句一致",
  support_event: "同篇来源锚定同一事件，引文印证对应行为与结果",
  compare_base: "尚缺比较基数",
  contradict_number: "来源写的数字与这句不同",
  contradict_time: "来源写的是另一个时间",
  contradict_scope: "来源的范围与这句不同",
  contradict_other: "来源明确写了与这句不相容的内容",
  subject_mismatch: "引文讲的对象与这句的核对对象不同",
  quote_subject_mismatch: "引文里找不到这句说的对象",
  ambiguous_subject: "引文里同时出现别的对象，无法确定归属",
  condition_mismatch: "来源写的是另一个年份",
  value_mismatch: "来源里这个数值不在讲该对象的那句里",
  metric_mismatch: "来源的数字属于同一材料里的另一个指标",
  ratio_mismatch: "来源的两个数值算出来的比例与这句不同",
  release_mismatch: "材料与这句数值仅存在小幅差异，可能属不同发布批次",
  unknown_code: "来源与这句在对象或条件上对不上",
  scope_unknown: "材料缺少这项条件/数值",
  partial_coverage: "来源讲的是后来的结果，未覆盖这句里的当时状态",
  event_date_mismatch: "材料讲的是同一事件的另一个动作或另一天，不是这句说的事",
  base_period_mismatch: "材料给的是另一个比较基期的增速",
  cross_group_aggregate: "材料把几组合并成一个合计，看不出各组各自的数值",
  clause_uncovered: "材料缺少能对上这句的证据",
  contradict_unconfirmed: "反驳线索尚待进一步确认",
  evidence_conflict: "摘要与正文说法不一致，未据此判断",
  transcription: "，疑似转写差异",
  material_missing: "这条来源没有保存摘要或引文",
  web_body: "网页正文",
  material_used: "参与判断的材料",
});

// 「缺：数值/日期/条件/指标」——模型只指出缺哪一类，不替来源补内容
export const MISSING_LABEL = Object.freeze({ number: "数值", date: "日期", condition: "条件", metric: "指标" });
// evidence_conflict 说明里用到的立场简称（不做判定，只回述两条证据各自的结论）
export const SHORT_STANCE = Object.freeze({ support: "支持", contradict: "有出入", irrelevant: "不相关" });
// 都归「题目相关，缺少对应证据」的降级码（§2.2 定稿表）
const SCOPE_CODES = Object.freeze(["scope_unknown", "partial_coverage", "evidence_conflict", "contradict_unconfirmed"]);

const WHY_MAX = 40; // 判据短句单行上限
const MATERIAL_MAX = 40;

function clipChars(value, max) {
  const chars = [...String(value == null ? "" : value)];
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
}

function flatText(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function quoteList(list, max = 2) {
  const items = (Array.isArray(list) ? list : []).map(flatText).filter(Boolean).slice(0, max);
  return items.length ? items.map((item) => "「" + item + "」").join("") : "";
}

export function sourceEvidence(source) {
  return source?.evidence === "web_body" ? "web_body" : "search_snippet";
}

// evidence 只在正文补查后才有：缺字段（旧记录）按摘要处理，不加标记。
export function sourceEvidenceLabel(source) {
  return sourceEvidence(source) === "web_body" ? SOURCE_WHY.web_body : null;
}

// 实际参与判断的材料：摘要（送给模型的那段）优先；旧记录没有摘要就用引文，再退到标题。
export function sourceMaterial(source, max = MATERIAL_MAX) {
  for (const value of [source?.snippet, source?.quote, source?.title]) {
    const text = flatText(value);
    if (text) return clipChars(text, max);
  }
  return "";
}

function supportWhy(source) {
  const basis = flatText(source?.basis);
  if (basis === "title") return SOURCE_WHY.support_title;
  if (basis === "corroborated_case_name") return SOURCE_WHY.support_case_name;
  if (basis === "anchor_in_quote") return SOURCE_WHY.support_anchor;
  if (basis === "cjk_number") return SOURCE_WHY.support_cjk_number;
  if (basis === "policy_specifier") return SOURCE_WHY.support_policy;
  if (basis === "derived_ratio") return SOURCE_WHY.support_derived;
  if (basis === "ratio_equivalent") return SOURCE_WHY.support_ratio_equivalent;
  if (basis === "event_anchored") return SOURCE_WHY.support_event;
  return SOURCE_WHY.support;
}

function contradictWhy(source) {
  const diff = flatText(source?.diff);
  if (diff === "number") return SOURCE_WHY.contradict_number;
  if (diff === "time") return SOURCE_WHY.contradict_time;
  if (diff === "scope") return SOURCE_WHY.contradict_scope;
  return SOURCE_WHY.contradict_other;
}

function mismatchWhy(code, source, entity) {
  const subject = flatText(source?.subject);
  const anchor = flatText(entity);
  const mismatched = quoteList(source?.scope?.mismatched);
  if (code === "subject_mismatch") {
    if (subject && anchor) return "对象是「" + subject + "」，这句锚定「" + anchor + "」";
    return SOURCE_WHY.subject_mismatch;
  }
  if (code === "quote_subject_mismatch") {
    if (anchor) return SOURCE_WHY.quote_subject_mismatch + "「" + anchor + "」";
    return SOURCE_WHY.quote_subject_mismatch;
  }
  if (code === "ambiguous_subject") {
    if (subject) return SOURCE_WHY.ambiguous_subject + "（「" + subject + "」）";
    return SOURCE_WHY.ambiguous_subject;
  }
  if (code === "condition_mismatch") {
    return mismatched ? SOURCE_WHY.condition_mismatch + "（这句写的是" + mismatched + "）" : SOURCE_WHY.condition_mismatch;
  }
  if (code === "value_mismatch") return SOURCE_WHY.value_mismatch;
  if (code === "metric_mismatch") return SOURCE_WHY.metric_mismatch;
  if (code === "ratio_mismatch") return SOURCE_WHY.ratio_mismatch;
  return SOURCE_WHY.unknown_code;
}

function missingLabel(value) {
  return MISSING_LABEL[flatText(value)] ?? "";
}

// 缺证据的三种情形文案分开写：材料缺条件/数值、只覆盖后来的结果、摘要与正文互相矛盾
function compareBaseNote(claimText) {
  const text = flatText(claimText);
  const match = text.match(/比(?:上年|去年|前一年|(\d{4})年)/);
  if (!match) return "";
  const year = match[1];
  return year ? SOURCE_WHY.compare_base + "（" + year + " 年）" : SOURCE_WHY.compare_base;
}

function scopeWhy(code, source, missing, notes = [], claimText = "") {
  if (code === "contradict_unconfirmed") return SOURCE_WHY.contradict_unconfirmed;
  if (code === "partial_coverage") return SOURCE_WHY.partial_coverage;
  if (code === "evidence_conflict") {
    const stance = SHORT_STANCE[flatText(source?.summary_stance) || flatText(source?.prior_stance)] ?? "";
    return SOURCE_WHY.evidence_conflict + (stance ? "（摘要原判" + stance + "）" : "");
  }
  // 有字面差异时由下面那行并排原文来说，这里只讲缺哪一项，避免同一处重复两遍
  const unknown = notes.length ? "" : quoteList(source?.scope?.unknown);
  const base = compareBaseNote(claimText);
  return SOURCE_WHY.scope_unknown + (unknown ? "（" + unknown + "）" : "") + (base ? "；" + base : "") + (missing ? "（缺：" + missing + "）" : "");
}

// 字幕与来源的字面差异（如「一车一电」/「一车一池」）：不是我们自己下的判断，只是把两边原文并排显示
export function transcriptionNotes(source, max = 2) {
  const components = source?.scope?.components;
  if (!components || typeof components !== "object") return [];
  const out = [];
  for (const key of ["region", "year", "unit", "value", "condition"]) {
    for (const item of Array.isArray(components[key]) ? components[key] : []) {
      if (item?.state !== "suspected_transcription") continue;
      const quote = flatText(item.quote);
      const near = flatText(item.near);
      if (!near) continue;
      out.push(clipChars((quote ? "字幕写「" + quote + "」，" : "") + "来源写「" + near + "」" + SOURCE_WHY.transcription, WHY_MAX));
    }
  }
  return out.slice(0, max);
}

// 单条来源的判定。options.entity 是断言自己的核对对象（claim.context.entity），
// 只用于把「对象对不上」说成两边分别是什么，不参与判定本身。
// 正文来源的段落号：index 从 0 起，显示成「第 N 段」。
export function sourceParagraphLabel(source) {
  const index = source?.paragraph?.index;
  return Number.isInteger(index) && index >= 0 ? "第 " + (index + 1) + " 段" : null;
}

// 由材料算出来的比例（"94.3万 ÷ (94.3万+474.7万) = 16.6%"）与统计单位提醒，都只回述来源原文的算式。
export function sourceDerivedNotes(source, max = 3) {
  const out = [];
  const note = flatText(source?.derived?.note);
  if (note) out.push(clipChars(note, WHY_MAX));
  const unit = flatText(source?.unit_note);
  if (unit) out.push(clipChars(unit, WHY_MAX));
  // 支持了主句、但这半句的比较基数还没核到：写清是哪半句，不推翻这条支持。
  for (const raw of Array.isArray(source?.uncovered) ? source.uncovered : []) {
    const text = flatText(raw);
    if (text) out.push(clipChars(SOURCE_WHY.compare_base + "（「" + text + "」）", WHY_MAX));
  }
  return out.slice(0, max);
}

export function classifySource(source, options = {}) {
  const code = flatText(source?.downgraded);
  const scope = source?.scope && typeof source.scope === "object" ? source.scope : null;
  const mismatched = Array.isArray(scope?.mismatched) ? scope.mismatched.filter((item) => flatText(item)) : [];
  const unknown = Array.isArray(scope?.unknown) ? scope.unknown.filter((item) => flatText(item)) : [];
  const evidence = sourceEvidence(source);
  const missing = missingLabel(source?.missing);
  const base = {
    code: code || null, evidence, evidenceLabel: sourceEvidenceLabel(source), paragraph: sourceParagraphLabel(source),
    missing: missing || null, notes: [...transcriptionNotes(source), ...sourceDerivedNotes(source)], material: sourceMaterial(source),
  };
  const why = (kind, text) => ({ ...base, kind, label: SOURCE_CLASS[kind], why: clipChars(text, WHY_MAX) });
  const releaseMismatch = !code && source?.fact_exclusion === "release_mismatch";
  const voteExcluded = source?.fact_vote === false;
  if (source?.stance === "support" && !code && !(voteExcluded && releaseMismatch)) return why("support", supportWhy(source));
  if (source?.stance === "contradict" && !code && !(voteExcluded && releaseMismatch)) return why("contradict", contradictWhy(source));
  // 分句绑定：材料与这句不是同一件事/同一比较基期/同一组，或没覆盖到这句——只说明这条材料为什么不计票
  if (CLAUSE_CODES[code]) return why(CLAUSE_CODES[code], SOURCE_WHY[code]);
  if (MISMATCH_CODES.includes(code)) return why("mismatch", mismatchWhy(code, source, options.entity));
  // 跨阶段/修订批次的小幅统计差异：不是「缺少这项条件/数值」，单独归入「对象或条件对不上」
  if (releaseMismatch) return why("mismatch", SOURCE_WHY.release_mismatch);
  // 没有降级码、但 scope 明确记了另一年份：同样是「条件对不上」，不塞进「材料不足」
  if (!code && mismatched.length) return why("mismatch", SOURCE_WHY.condition_mismatch + (quoteList(mismatched) ? "（这句写的是" + quoteList(mismatched) + "）" : ""));
  if (SCOPE_CODES.includes(code)) return why("scope_unknown", scopeWhy(code, source, missing, base.notes, options.claimText));
  if (!mismatched.length && unknown.length) return why("scope_unknown", scopeWhy("scope_unknown", source, missing, base.notes, options.claimText));
  // 代码自己核过「这条来源在讲本题」（relevant），只是模型没给降级码：仍是缺对应证据，不是材料不足
  if (source?.relevant === true) return why("scope_unknown", scopeWhy("scope_unknown", source, missing, base.notes, options.claimText));
  // 以上都不成立（模型只给了笼统的 irrelevant，或旧记录没有判据字段）：不下结论，也不猜原因
  return { ...base, kind: "insufficient", label: SOURCE_CLASS.insufficient, why: null };
}

// 按四类分组，顺序固定（SOURCE_CLASS_ORDER）；空组不出现。纯函数，不改入参。
export function groupSources(sources, options = {}) {
  const all = (Array.isArray(sources) ? sources : []).map((source) => ({ source, criteria: classifySource(source, options) }));
  return SOURCE_CLASS_ORDER.map((kind) => ({ kind, label: SOURCE_CLASS[kind], entries: all.filter((entry) => entry.criteria.kind === kind) }))
    .filter((group) => group.entries.length);
}

function headline(v) {
  if (v.verdict === "partially_off") {
    const labels = (v.diffs ?? []).map((d) => DIFF_LABEL[d]).filter(Boolean);
    return HEADLINE.partially_off + (labels.length ? "（" + labels.join("、") + "）" : "") + "。";
  }
  if (v.verdict === "undetermined") {
    if (v.reason === "search_unavailable") return SEARCH_DETAIL[v.detail] ?? SEARCH_DETAIL.unreachable;
    return UNDETERMINED[v.reason] ?? "无法判断。";
  }
  return HEADLINE[v.verdict] ?? "";
}

export function renderAssessmentBasis(value) {
  if (value.assessment === "undetermined") {
    if (value.assessment_reason === "search_unavailable") return SEARCH_DETAIL[value.detail] ?? SEARCH_DETAIL.unreachable;
    if (value.assessment_reason === "no_relevant"
      && Array.isArray(value.assessment_sources)
      && value.assessment_sources.some((s) => s?.fact_exclusion === "release_mismatch")) {
      return UNDETERMINED.release_mismatch;
    }
    return UNDETERMINED[value.assessment_reason] ?? UNDETERMINED.no_relevant;
  }
  const { support, contradict } = value.assessment_counts;
  const positive = support.tier1 + support.tier2;
  const negative = contradict.tier1 + contradict.tier2;
  if (positive && negative) return positive + " 份独立来源支持这句，" + negative + " 份给出了不相符的说法。";
  const votes = positive ? support : contradict;
  const parts = [];
  const voteSources = (Array.isArray(value.assessment_sources) ? value.assessment_sources : [])
    .filter((source) => source?.fact_vote === true && source.stance === (positive ? "support" : "contradict"));
  const categories = { report: 0, encyclopedia: 0, textbook: 0, science_ref: 0, course_platform: 0, answer_bank: 0 };
  for (const source of voteSources) {
    if (source?.fact_source?.tier !== 2) continue;
    const factSource = source?.fact_source ?? {};
    if (factSource.answer_bank === true) categories.answer_bank += 1;
    else if (factSource.textbook === true) categories.textbook += 1;
    else if (factSource.encyclopedia === true) categories.encyclopedia += 1;
    else if (factSource.science_ref === true) categories.science_ref += 1;
    else if (factSource.course_platform === true) categories.course_platform += 1;
    else categories.report += 1;
  }
  const missingTier2 = Math.max(0, votes.tier2 - (categories.report + categories.encyclopedia + categories.textbook + categories.science_ref + categories.course_platform + categories.answer_bank));
  categories.report += missingTier2;
  if (votes.tier1) parts.push(votes.tier1 + " 份一手记录");
  if (votes.tier2) {
    const groups = [];
    if (categories.report) groups.push(categories.report + " 份独立报道或实测");
    if (categories.encyclopedia) groups.push(categories.encyclopedia + " 份百科参考条目");
    if (categories.textbook) groups.push(categories.textbook + " 份官方教材/课程资料");
    if (categories.science_ref) groups.push(categories.science_ref + " 份官方科研/科普机构");
    if (categories.course_platform) groups.push(categories.course_platform + " 份在线课程平台");
    if (categories.answer_bank) groups.push(categories.answer_bank + " 份题库解析");
    if (groups.length) parts.push(groups.join("和"));
  }
  return parts.join("和") + (positive ? "支持这句。" : "给出了与这句不相符的说法。");
}

// ctx: { basis, coverage:{ratio} }。返回多行字符串。
export function renderVerdict(v, ctx = {}) {
  const lines = [];
  lines.push("视频中的这句话：「" + (v.claim?.text ?? "") + "」");
  const homophone = homophoneNote(v.homophone_correction ?? v.claim?.context?.homophone_correction);
  if (homophone) lines.push(homophone);
  const seenCorrections = new Set();
  for (const correction of Array.isArray(v.query_corrections) ? v.query_corrections : (v.claim?.context?.query_corrections ?? [])) {
    if (correction?.kind !== "homophone") continue;
    const key = (correction.original ?? "") + "|" + (correction.corrected ?? "");
    if (seenCorrections.has(key)) continue;
    seenCorrections.add(key);
    const note = queryCorrectionNote(correction);
    if (note) lines.push(note);
  }
  const current = hasAssessment(v);
  if (current) {
    const basis = renderAssessmentBasis(v);
    lines.push(v.assessment === "undetermined" ? basis : (ASSESSMENT_HEADLINE[v.assessment] ?? "") + basis);
  } else {
    lines.push(headline(v));
  }
  const sourceList = current ? (v.assessment_sources ?? v.sources ?? []) : (v.sources ?? []);
  for (const s of sourceList) {
    const date = s.published_at ? "｜" + s.published_at : "";
    const quote = s.quote ? "｜「" + s.quote + "」" : "";
    // 每条来源先写它属于哪一类（§2.2），正文补查来的额外标「网页正文」
    const criteria = classifySource(s);
    const body = criteria.evidenceLabel ? "｜" + criteria.evidenceLabel : "";
    lines.push("· [" + criteria.label + "] " + s.site + "｜" + s.title + "（" + s.url + "）" + date + body + quote);
  }
  const relatedList = current ? (v.assessment_related ?? v.related ?? []) : (v.related ?? []);
  if (relatedList.length) {
    lines.push("相关链接（不作为判断依据）：");
    for (const s of relatedList) lines.push("· " + s.site + "｜" + s.title + "（" + s.url + "）" + (s.published_at ? "｜" + s.published_at : ""));
  }
  lines.push(...renderEvidenceScope(v, ctx, current));

  return lines.join("\n");
}

export function renderEvidenceScope(value, ctx = {}, forAssessment = false) {
  const sources = (forAssessment ? value.assessment_sources : value.sources) ?? [];
  const related = (forAssessment ? value.assessment_related : value.related) ?? [];
  const lines = [];
  if (forAssessment ? value.assessment_stale : value.stale) lines.push("来源较旧，数据可能已变化。");
  const count = sources.length + related.length;
  const bodyUsed = sources.some((source) => sourceEvidence(source) === "web_body");
  let scope = "依据范围：仅基于检索到的 " + count + " 个来源的" + (bodyUsed ? "标题、摘要与网页正文" : "标题与摘要") + "，不代表全部信息。";
  if (ctx.basis === "partial_transcript" && Number.isFinite(ctx.coverage?.ratio)) {
    scope += "（视频你只看了 " + Math.round(ctx.coverage.ratio * 100) + "%，只核验了你看过的部分。）";
  }
  if (ctx.basis === "metadata_only") scope += "（本轮根据标题、简介和热评选取说法。）";
  lines.push(scope);
  if (value.checked_at) lines.push("检索时间：" + new Date(value.checked_at).toISOString().slice(0, 10));
  return lines;
}

// 返回命中的第一个禁用词（没有则 null）。用于单测遍历模板与 check 脚本。
export function findBannedWord(text) {
  const t = String(text ?? "");
  return VERIFY.bannedWords.find((w) => t.includes(w)) ?? null;
}

export const GUARDIAN_BADGE = Object.freeze({
  strong_contradict: "与资料不符",
  weak_contradict: "有不同说法",
  conflicting: "各方说法不一",
  strong_support: "有资料印证",
  weak_support: "有报道印证",
  undetermined: "暂未查到依据",
});

export const GUARDIAN_BANNER = Object.freeze({
  strong_contradict: "注意：权威资料与视频说法不符",
  weak_contradict: "留意：有公开报道说法不同",
  conflicting: "留意：各方资料说法不一致",
});

export const GUARDIAN_REASON = Object.freeze({
  strong_contradict_number: "视频里的数字和官方/权威资料对不上。",
  strong_contradict_time: "视频里说的时间和公开记录对不上。",
  strong_contradict_scope: "视频说的适用范围和原文条件对不上。",
  strong_contradict_other: "权威资料里写的内容和视频这句不一致。",
  weak_contradict: "已有公开报道给出了不同内容，建议先核对再相信。",
  conflicting: "不同公开资料的说法有分歧，建议多看看，别只听一面之词。",
  strong_support: "已有权威资料印证了这句说法。",
  weak_support: "有公开资料提到了相同说法。",
  weak_support_answer_bank: "有题库解析提到了相同说法。",
  undetermined_search: "暂时连不上查证服务，稍后再试。",
  undetermined_other: "暂时没查到足够资料，先保留判断。",
});

const LEGACY_GUARDIAN_MAP = Object.freeze({
  contradicted: "strong_contradict",
  partially_off: "conflicting",
  consistent: "strong_support",
});

// 强护航模式的白话结论模板：纯函数，不调用模型，全部措辞不含 VERIFY.bannedWords。
export function renderGuardianSummary(verdict) {
  const rawAssessment = typeof verdict?.assessment === "string" && Object.hasOwn(GUARDIAN_BADGE, verdict.assessment)
    ? verdict.assessment
    : (LEGACY_GUARDIAN_MAP[verdict?.verdict] ?? "undetermined");
  let reason = GUARDIAN_REASON.undetermined_other;
  if (rawAssessment === "strong_contradict") {
    const diffs = new Set(Array.isArray(verdict?.diffs) ? verdict.diffs : []);
    if (!diffs.size) {
      const list = Array.isArray(verdict?.assessment_sources) ? verdict.assessment_sources : (Array.isArray(verdict?.sources) ? verdict.sources : []);
      for (const s of list) {
        if (s?.stance === "contradict" && s?.fact_vote !== false && typeof s?.diff === "string") diffs.add(s.diff);
      }
    }
    if (diffs.has("number")) reason = GUARDIAN_REASON.strong_contradict_number;
    else if (diffs.has("time")) reason = GUARDIAN_REASON.strong_contradict_time;
    else if (diffs.has("scope")) reason = GUARDIAN_REASON.strong_contradict_scope;
    else reason = GUARDIAN_REASON.strong_contradict_other;
  } else if (rawAssessment === "weak_contradict") {
    reason = GUARDIAN_REASON.weak_contradict;
  } else if (rawAssessment === "conflicting") {
    reason = GUARDIAN_REASON.conflicting;
  } else if (rawAssessment === "strong_support") {
    reason = GUARDIAN_REASON.strong_support;
  } else if (rawAssessment === "weak_support") {
    const supportSources = (Array.isArray(verdict?.assessment_sources) ? verdict.assessment_sources : [])
      .filter((source) => source?.fact_vote === true && source.stance === "support");
    const answerBankOnly = supportSources.length > 0 && supportSources.every((source) => source.fact_source?.answer_bank === true);
    reason = answerBankOnly ? GUARDIAN_REASON.weak_support_answer_bank : GUARDIAN_REASON.weak_support;
  } else {
    const why = verdict?.assessment_reason ?? verdict?.reason;
    reason = why === "year_uncertain" ? UNDETERMINED.year_uncertain
      : why === "search_unavailable" ? GUARDIAN_REASON.undetermined_search : GUARDIAN_REASON.undetermined_other;
  }
  return {
    assessment: rawAssessment,
    badge: GUARDIAN_BADGE[rawAssessment],
    banner: GUARDIAN_BANNER[rawAssessment] ?? null,
    reason,
    alert: rawAssessment === "strong_contradict" || rawAssessment === "weak_contradict" || rawAssessment === "conflicting",
  };
}

// 所有「我们自己写的」固定措辞（不含来源/断言引用），供测试遍历
export const TEMPLATE_STRINGS = [
  ...Object.values(HEADLINE),
  ...Object.values(ASSESSMENT_HEADLINE),
  ...Object.values(UNDETERMINED),
  ...Object.values(SEARCH_DETAIL),
  ...Object.values(DIFF_LABEL),
  ...Object.values(SOURCE_CLASS),
  ...Object.values(SOURCE_WHY),
  ...Object.values(MISSING_LABEL),
  ...Object.values(SHORT_STANCE),
  ...Object.values(GUARDIAN_BADGE),
  ...Object.values(GUARDIAN_BANNER),
  ...Object.values(GUARDIAN_REASON),
  homophoneNote({ original: "甲", corrected: "乙" }),
  queryCorrectionNote({ original: "机制", corrected: "基质", kind: "homophone", verified: true }),
  queryCorrectionNote({ original: "机制", corrected: "基质", kind: "homophone", verified: false }),
];
