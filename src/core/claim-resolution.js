// 仅使用输入原文消解指代。模型提供候选，查询词和搜索结果均不能充当字幕依据。
import { claimEvent, eventKey } from "./event-fact.js";
import { applyResolvedYears, claimValues, findTwoDigitYearMentions, isBareUnanchoredClaim, isIndependentFactClause, isPublisherEntity, isYearLike, normaliseText, hasMention, resolveTwoDigitYears, sameNamedObject, splitCompoundClauses } from "./claim-context.js";
import { buildPlan, queryProblem, normaliseQuery, lostAnchors, sourceOf, validateKnowledgeQuery } from "./verify-plan.js";
export { isIndependentFactClause, splitCompoundClauses };

const PERSONAL = /(?:^|[，,。！？；;\s]|报道|称|表示|随后|后来|当时|因为|而|但|把|将|对|向|给|了)(?:他|她|该公司|该机构|该组织|该集团|这家公司|这家机构|该行|该国|该校)(?!们|人|方|业|为)/u;
export const needsReferent = (text) => PERSONAL.test(text);
export const concreteName = (name, text) => typeof name === "string" && name.trim().length > 0 &&
  !isYearLike(name) && !isBareUnanchoredClaim(name) && !isPublisherEntity(name, text) &&
  !/^(?:他|她|它|其|该|此|这个|那个|这家|这位|该位)(?:们|人|公司|机构|组织|集团|行|国|校|官员|负责人|行长|总统)?$/.test(name.trim()) &&
  !/^[\d年月日号.%-]+$/.test(name.trim());

// 指代只向前扩大，仍受同一字幕段和媒体时间限制。
export function nearbyLines(lines, index, reference = false) {
  if (index < 0) return [];
  let start = index, end = index;
  while (start > 0 && index - start < (reference ? 20 : 3) && (!reference || lines[index].t - lines[start - 1].t <= 60) && lines[start].t - (lines[start - 1].t_end ?? lines[start - 1].t) <= 12) start--;
  while (end + 1 < lines.length && end - index < 3 && lines[end + 1].t - (lines[end].t_end ?? lines[end].t) <= 12) end++;
  return lines.slice(start, end + 1).map(({ t, text }, offset) => ({ i: start + offset, t, text }));
}

export function resolveReference(entry, text, lines, t) {
  const prior = lines.filter((line) => line.t < t - 0.05).map((line) => line.text);
  const current = lines.find((line) => Math.abs(line.t - t) <= 0.05)?.text ?? "";
  const at = current.indexOf(text.split(" ")[0]);
  if (at > 0) prior.push(current.slice(0, at));
  const prefix = text.slice(0, Math.max(0, text.search(PERSONAL)));
  const local = [...prior, prefix].filter(Boolean);
  const candidates = [entry.entity, ...(Array.isArray(entry.anchors) ? entry.anchors : [])
    .filter((a) => a?.kind === "entity").map((a) => a.quote)];
  const names = [...new Set(candidates.filter((name) => concreteName(name, text) && name.length >= 2 && name.length <= 80 &&
    local.some((s) => hasMention(s, name))))];
  const entity = names[0];
  if (!entity) return null;
  const aliases = explicitAliases(entity, local);
  if (names.some((n) => n !== entity && !aliases.includes(n))) return null;
  return { entity, aliases };
}

// 仅接受同一句中明确的「全称（简称…）」或「全称，又名…」关系。
export function explicitAliases(entity, lines) {
  if (!entity) return [];
  const names = new Set();
  for (const line of lines) {
    const s = normaliseText(line);
    for (const m of s.matchAll(/(?:\(\s*|[,，]\s*|\s+)(?:简称|又名|又称|别名|下称|也叫|英文名)(?:为|是)?\s*[“"]?([\p{L}\d·.-]{2,40})(?=[”"),，。；\s]|$)/gu)) {
      if (s.slice(0, m.index).trimEnd().endsWith(entity) && concreteName(m[1], s) && m[1] !== entity) names.add(m[1]);
    }
  }
  return [...names].slice(0, 3);
}

// 事件身份不依赖模型是否把动作、日期一并写进了主体。
export function normalizeEventClaim(claim, action) {
  const event = claimEvent({ ...claim, action });
  if (!event) return claim;
  const { subject, date } = event;
  const context = claim.context ?? {};
  const local = (s) => [subject, date, event.action, subject + event.action, claim.text].includes(s) ||
    date.includes(s);
  const qualifiers = (context.qualifiers ?? []).filter((q) => !local(q));
  const aliases = explicitAliases(subject, (context.lines ?? []).map((l) => l.text));
  const next = { ...context, entity: subject, entity_source: "local", event, qualifiers };
  if (aliases.length) next.aliases = aliases;
  else if (context.entity !== subject) delete next.aliases;
  const query = normaliseQuery([subject, date, event.action, ...qualifiers].join(" "));
  const track = claim?.track === "knowledge" ? "knowledge" : null;
  const out = { ...claim, context: next, query };
  if (claim.plan) {
    const anchors = [
      { kind: "entity", quote: subject, ...sourceOf(subject, { claimText: claim.text }) },
      { kind: "year", quote: date, ...sourceOf(date, { claimText: claim.text }) },
      ...(claim.plan.anchors ?? []).filter((a) => a.kind !== "entity" && (a.kind === "model" || !local(a.quote))),
    ];
    // Knowledge Track：保留模型检索词（含既有 query_en），按 knowledge 规则校验，不被 slot 的锚点锁覆盖。
    const keepQuery = track === "knowledge" && typeof claim.plan.query === "string" && claim.plan.query ? claim.plan.query : query;
    const problem = track === "knowledge" ? validateKnowledgeQuery(keepQuery, { seenQueries: [] }) : queryProblem(query, { anchors });
    out.plan = { ...claim.plan, anchors, query: keepQuery, query_source: track === "knowledge" ? claim.plan.query_source ?? "model" : "fallback", problem };
  }
  return out;
}

export function eventIdentity(claim) {
  const fact = claimEvent(claim);
  if (!fact) return null;
  const { context, plan } = normalizeEventClaim(claim);
  const other = (plan?.anchors ?? []).slice(2).map((a) => [a.kind, a.quote]).sort();
  return JSON.stringify([eventKey(fact), [...context.qualifiers].sort(), other, claim.semantic?.expression,
    claim.semantic?.attitude, claim.semantic?.object_state]);
}

export function restoreClaim(claim, savedPlan) {
  if (!claim?.text) return claim;
  const context = claim.context ?? {};
  const prior = claim.plan?.anchors?.length || !savedPlan?.anchors?.length ? claim.plan ?? savedPlan : savedPlan;
  const lines = Array.isArray(context.lines) ? context.lines : [];
  const anchors = (Array.isArray(prior?.anchors) ? prior.anchors : [])
    .filter((a) => typeof a?.quote === "string" && (a.kind !== "entity" || concreteName(a.quote, claim.text)));
  const input = { claimText: claim.text, title: context.title, neighbors: lines };
  const usable = buildPlan({ anchors }, input).anchors;
  const entity = concreteName(context.entity, claim.text) ? context.entity :
    usable.find((a) => ["entity", "model"].includes(a.kind) && concreteName(a.quote, claim.text))?.quote;
  if (entity && !anchors.some((a) => a.quote === entity)) anchors.unshift({ kind: "entity", quote: entity, ...sourceOf(entity, input) });
  if (!prior?.anchors?.length) {
    for (const m of claim.text.matchAll(/(?:19|20)\d{2}年/g)) anchors.push({ kind: "year", quote: m[0] });
  }
  if (!prior && !anchors.length && !context.entity) return normalizeEventClaim(claim);
  const raw = { ...prior, query: prior?.query || claim.query, anchors };
  const checked = buildPlan(raw, input);
  // 已经逐字校验并持久化的锚点可能来自简介或上轮邻行，沿用其出处与行号。
  const kept = anchors.filter((a) => checked.anchors.some((x) => x.quote === a.quote) ||
    (a?.from === "desc" || a?.from === "line") && typeof a.quote === "string" && a.quote.length <= 80);
  const yearRes = resolveTwoDigitYears(claim.text, {
    neighbors: lines,
    title: context.title ?? "",
    desc: context.desc ?? "",
    existing: context.resolved_years ?? null,
    query: raw.query ?? "",
  });
  const resolvedYears = Object.keys(yearRes.resolved).length ? yearRes.resolved : (context.resolved_years ?? null);
  const enrichedAnchors = kept.slice(0, 6).map((a) => (
    a?.kind === "year" && !a.resolved && resolvedYears?.[a.quote] ? { ...a, resolved: resolvedYears[a.quote] } : a
  ));
  const plan = { ...prior, anchors: enrichedAnchors, query: raw.query };
  const nextContext = { ...context, entity: entity ?? null, ...(resolvedYears ? { resolved_years: resolvedYears } : {}) };
  return ensureQuery(normalizeEventClaim({ ...claim, plan, context: nextContext }));
}

// 首查也保留重写阶段需要的对象和年份。截断后仍缺关键字时使用原文。
export function ensureQuery(claim) {
  const { plan, context } = claim;
  if (!plan) return claim;
  const rawResolved = context?.resolved_years && typeof context.resolved_years === "object" ? context.resolved_years : null;
  const autoYearRes = !rawResolved && findTwoDigitYearMentions(claim.text).length
    ? resolveTwoDigitYears(claim.text, {
      neighbors: context?.lines ?? [],
      title: context?.title ?? "",
      desc: context?.desc ?? "",
      query: plan.query || claim.query || "",
    })
    : null;
  const resolvedYears = rawResolved ?? (autoYearRes && !autoYearRes.ambiguous.length && Object.keys(autoYearRes.resolved).length ? autoYearRes.resolved : null);
  const nextContext = resolvedYears && !rawResolved ? { ...(context ?? {}), resolved_years: resolvedYears } : context;
  const anchors = plan.anchors.map((a) => (
    a?.kind === "year" && !a.resolved && resolvedYears?.[a.quote] ? { ...a, resolved: resolvedYears[a.quote] } : a
  ));
  const entity = nextContext?.entity;
  if (entity && !anchors.some((a) => a.quote === entity) && concreteName(entity, claim.text)) {
    const at = sourceOf(entity, { claimText: claim.text, title: nextContext.title, neighbors: nextContext.lines });
    anchors.unshift({ kind: "entity", quote: entity, ...at });
  }
  if (resolvedYears) {
    for (const [rawYear, fullYear] of Object.entries(resolvedYears)) {
      if (!anchors.some((a) => a.kind === "year" && (a.quote === rawYear || a.resolved === fullYear || a.quote.includes(fullYear)))) {
        anchors.push({ kind: "year", quote: rawYear, resolved: fullYear, from: "claim" });
      }
    }
  }
  if (nextContext?.referent) {
    for (const [year] of claim.text.matchAll(/(?:19|20)?\d{2}年/g)) {
      const fullYear = resolvedYears?.[year] ?? null;
      if (!anchors.some((a) => a.kind === "year" && (a.quote.includes(year) || (fullYear && a.resolved === fullYear)))) {
        anchors.push({ kind: "year", quote: year, ...(fullYear ? { resolved: fullYear } : {}), from: "claim" });
      }
    }
  }
  let query = plan.query || claim.query;
  let queryExpanded = false;
  if (resolvedYears && query) {
    // 将检索词中未展开的两位年份替换为已确认世纪的四位年份，同时去掉与四位年份重复的裸两位年份。
    let nextQuery = query;
    for (const [rawYear, fullYear] of Object.entries(resolvedYears)) {
      const digits4 = fullYear.replace(/年$/, "");
      if (nextQuery.includes(digits4)) {
        nextQuery = nextQuery.replace(new RegExp("(?<!\\d)" + rawYear + "(?!\\d)", "g"), " ");
      }
    }
    nextQuery = applyResolvedYears(nextQuery, resolvedYears);
    nextQuery = normaliseQuery(nextQuery);
    if (nextQuery && nextQuery !== query) {
      query = nextQuery;
      queryExpanded = true;
    }
  }
  const queryAliases = {};
  for (const correction of Array.isArray(plan.query_corrections) ? plan.query_corrections : []) {
    if (correction?.kind !== "homophone" || correction.verified !== true) continue;
    queryAliases[correction.original] = [...new Set([...(queryAliases[correction.original] ?? []), correction.corrected])];
  }
  const queryOptions = Object.keys(queryAliases).length ? { verifiedEntityAliases: queryAliases } : {};
  if (claim?.track === "knowledge" || plan.track === "knowledge") {
    const knowledgeProblem = validateKnowledgeQuery(query, { seenQueries: [] });
    if (!knowledgeProblem) {
      const nextPlan = { ...plan, anchors, ...(queryExpanded ? { query, problem: null } : {}) };
      return { ...claim, ...(queryExpanded ? { query } : {}), context: nextContext, plan: nextPlan };
    }
    const expandedClaimText = resolvedYears ? applyResolvedYears(claim.text, resolvedYears) : claim.text;
    const candidate = normaliseQuery(claim.query && claim.query !== query ? claim.query : expandedClaimText);
    const fallback = validateKnowledgeQuery(candidate, { seenQueries: [] }) ? normaliseQuery(expandedClaimText) : candidate;
    return { ...claim, context: nextContext, plan: { ...plan, anchors, query: fallback, query_source: "fallback", problem: plan.problem || knowledgeProblem } };
  }
  const lost = lostAnchors(query, anchors, queryOptions);
  if (!lost.length && !queryProblem(query, queryOptions)) {
    const nextPlan = { ...plan, anchors, ...(queryExpanded ? { query, problem: null } : {}) };
    return { ...claim, ...(queryExpanded ? { query } : {}), context: nextContext, plan: nextPlan };
  }
  const expandedClaimText = resolvedYears ? applyResolvedYears(claim.text, resolvedYears) : claim.text;
  const candidate = normaliseQuery([...lost, queryProblem(query, queryOptions) ? expandedClaimText : query].join(" "));
  const fallback = queryProblem(candidate, { anchors, ...queryOptions }) ? normaliseQuery([
    ...anchors.filter((a) => ["entity", "year", "model"].includes(a.kind)).map((a) => (a.kind === "year" && a.resolved ? a.resolved : a.quote)),
    expandedClaimText,
  ].join(" ")) : candidate;
  return { ...claim, context: nextContext, plan: { ...plan, anchors, query: fallback, query_source: "fallback", problem: plan.problem || queryProblem(query, { anchors, ...queryOptions }) } };
}

// 仅剥离句首不改变命题真值的纯语篇衔接/口语话语标记；绝不剥离否定、条件、转折、转述或限定词。
const DISCOURSE_PREFIX = /^(?:所以说?|因此|于是|然后|接着|其实吧?|那么|就是说?|也就是说|你看|你想|总之呢?|反正|另外|此外|换句话说)(?:[，,、\s]+|(?=[\u3400-\u9fff\dA-Za-z]))/u;
const PAUSED_LEAD = /^(?:那|好|嗯|啊|哎)[，,、\s]+/u;
const PRONOUN_ENTITY_RE = /(?:^|(?<=[\u3400-\u9fff，,；;\s把将被对向给从]))(?:他|她|它|该公司|该机构|该组织|该集团|这家公司|这家机构|该行|该国|该校)(?!们|人|方|业|为)/gu;
const STRIP_QUALIFIER_YEAR = /^(?:19|20)\d{2}年?$/;

export function canonicalPropositionText(value, context = null) {
  let text = normaliseText(value);
  if (!text) return "";
  for (let i = 0; i < 2; i += 1) {
    const next = text.replace(DISCOURSE_PREFIX, "").replace(PAUSED_LEAD, "").trim();
    if (!next || next === text || [...next].length < 8) break;
    text = next;
  }
  text = text.replace(/[。！!，,；;\s]+$/u, "").trim();
  const entity = typeof context?.entity === "string" && concreteName(context.entity, text) ? context.entity.trim() : "";
  if (entity && !text.includes(entity)) {
    const replaced = text.replace(PRONOUN_ENTITY_RE, entity);
    if (replaced !== text) text = replaced;
  }
  return text
    .replace(/[，,、；;]+/gu, " ")
    .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff\d])/gu, "")
    .replace(/(?<=\d)\s+(?=[\u3400-\u9fff])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalClaimKey(claim) {
  if (!claim?.text) return null;
  const ev = eventIdentity(claim);
  if (ev) return ev;
  const prop = canonicalPropositionText(claim.text, claim.context);
  if (!prop) return null;
  const entity = claim.context?.entity ?? null;
  const qualifiers = [...new Set((Array.isArray(claim.context?.qualifiers) ? claim.context.qualifiers : [])
    .map((q) => normaliseText(q)).filter(Boolean))].sort();
  return JSON.stringify([
    "prop",
    prop,
    entity,
    qualifiers,
    claim.context?.focus_year ?? null,
    claim.semantic?.expression ?? null,
    claim.semantic?.attitude ?? null,
    claim.semantic?.object_state ?? null,
  ]);
}

function qualifiersCompatible(a, b, prop) {
  const normList = (list) => [...new Set((Array.isArray(list) ? list : []).map((q) => normaliseText(q)).filter(Boolean))];
  const qa = normList(a);
  const qb = normList(b);
  const setA = new Set(qa);
  const setB = new Set(qb);
  // 仅允许在原文命题里已经字面出现的年份限定在两者之间显隐差异，其他限定必须完全一致。
  const extraOnlyInProp = (src, other) => src.every((q) => other.has(q) || (STRIP_QUALIFIER_YEAR.test(q) && prop.includes(q.replace(/年$/, ""))));
  return extraOnlyInProp(qa, setB) && extraOnlyInProp(qb, setA);
}

// 同一视频内的语义等价复述判定：严格保持不同对象、条件、阶段、语用不合并。
export function claimsSemanticallyEquivalent(a, b) {
  if (!a?.text || !b?.text) return false;
  const evA = eventIdentity(a);
  const evB = eventIdentity(b);
  if (evA || evB) return Boolean(evA && evB && evA === evB);
  const keyA = canonicalClaimKey(a);
  const keyB = canonicalClaimKey(b);
  if (keyA && keyB && keyA === keyB) return true;
  if ((a.context?.focus_year ?? null) !== (b.context?.focus_year ?? null)) return false;
  if (["expression", "attitude", "object_state"].some((k) => (a.semantic?.[k] ?? null) !== (b.semantic?.[k] ?? null))) return false;
  const ea = a.context?.entity ?? null;
  const eb = b.context?.entity ?? null;
  if (ea && eb && ea !== eb && !sameNamedObject(ea, eb)) return false;
  const sharedCtx = ea ? a.context : eb ? b.context : null;
  const propA = canonicalPropositionText(a.text, sharedCtx);
  const propB = canonicalPropositionText(b.text, sharedCtx);
  if (!propA || propA !== propB) return false;
  if (!qualifiersCompatible(a.context?.qualifiers, b.context?.qualifiers, propA)) return false;
  if (ea && eb) return true;
  // 若仅一方带 entity，另一方缺省，只在同时间点（同一处口播）或原文不含未解析代词时视作等价。
  const sameSpot = Number.isFinite(a.t) && Number.isFinite(b.t) && Math.abs(a.t - b.t) <= 1;
  return sameSpot || (!needsReferent(a.text) && !needsReferent(b.text));
}

// ---- 复合断言拆分（独立并列事实子句，纯文本切分复用 claim-context.js）----
function buildSubfactQuery(partText, entity, sharedYear, aliases = []) {
  const cleaned = partText.replace(/[，,；;。！!]+/gu, " ").trim();
  const terms = [];
  const push = (t) => {
    const v = normaliseText(t);
    if (!v || terms.some((x) => x.toLowerCase() === v.toLowerCase())) return;
    terms.push(v);
  };
  if (entity) push(entity);
  if (sharedYear && !cleaned.includes(sharedYear)) push(sharedYear);
  const replaced = entity && needsReferent(cleaned) ? cleaned.replace(PRONOUN_ENTITY_RE, entity) : cleaned;
  // 口播常见音译补标准拉丁简称，便于检索定位英文或规范报道。
  if (/斯威夫特/u.test(replaced) && !/SWIFT/i.test(replaced)) push("SWIFT");
  push(replaced);
  for (const a of aliases) {
    if (a && replaced.includes(a)) push(a);
  }
  return normaliseQuery(terms.join(" "));
}

export function splitCompoundClaim(claim) {
  if (!claim?.text) return [];
  if (claim.semantic?.expression && claim.semantic.expression !== "assertion") return [];
  if (claim.semantic?.attitude === "rejected") return [];
  if (claimEvent(claim) || yearChecks(claim).length) return [];
  const clauses = splitCompoundClauses(claim.text);
  if (clauses.length < 2) return [];
  const context = claim.context ?? {};
  const plan = claim.plan ?? {};
  const parentEntity = concreteName(context.entity, claim.text) ? context.entity.trim() : null;
  const aliases = Array.isArray(context.aliases) ? context.aliases : [];
  const parentAnchors = Array.isArray(plan.anchors) ? plan.anchors : [];
  const sharedYearAnchor = parentAnchors.find((a) => a?.kind === "year") ?? null;
  const sharedYear = sharedYearAnchor?.resolved ?? sharedYearAnchor?.quote
    ?? (context.qualifiers ?? []).find((q) => /^(?:19|20)\d{2}年?$/.test(String(q))) ?? null;
  const parentResolvedYears = context.resolved_years && typeof context.resolved_years === "object" ? context.resolved_years : null;
  return clauses.map((partText) => {
    const hasRef = needsReferent(partText);
    const hasNumeric = claimValues(partText).length > 0;
    const partKind = hasNumeric ? "number" : (claim.kind === "time" && /\d{4}年/.test(partText) ? "time" : "event");
    const entityInPart = parentEntity && (hasMention(partText, parentEntity) || hasRef
      || (parentEntity === "俄罗斯" && /对俄|俄方|俄军|俄央行/.test(partText))
      || (parentEntity === "乌克兰" && /对乌|乌方|乌军/.test(partText))
      || (parentEntity.length >= 2 && /对[\u3400-\u9fff]/.test(partText) && partText.includes("对" + parentEntity[0])));
    const partEntity = entityInPart ? parentEntity : null;
    const partQualifiers = (context.qualifiers ?? []).filter((q) => partText.includes(q) || q === sharedYear);
    const partAnchors = [];
    const seenAnchor = new Set();
    const addAnchor = (anchor) => {
      if (!anchor?.quote || seenAnchor.has(anchor.quote)) return;
      seenAnchor.add(anchor.quote);
      partAnchors.push(anchor);
    };
    if (partEntity) {
      addAnchor({ kind: "entity", quote: partEntity, ...(sourceOf(partEntity, { claimText: partText, title: context.title, neighbors: context.lines }) ?? { from: "line", i: null, t: null }) });
    }
    for (const a of parentAnchors) {
      if (!a?.quote) continue;
      if (a.kind === "year" && (partText.includes(a.quote) || a.quote === sharedYear)) addAnchor(a);
      else if (partText.includes(a.quote)) addAnchor(a);
    }
    const query = buildSubfactQuery(partText, partEntity, sharedYear, aliases);
    const partResolvedYears = parentResolvedYears
      ? Object.fromEntries(Object.entries(parentResolvedYears).filter(([rawY, fullY]) => partText.includes(rawY) || fullY === sharedYear))
      : null;
    const partContext = {
      ...context,
      entity: partEntity,
      ...(partEntity && aliases.length ? { aliases } : {}),
      ...(hasRef && partEntity ? { referent: true } : { referent: false }),
      ...(partResolvedYears && Object.keys(partResolvedYears).length ? { resolved_years: partResolvedYears } : {}),
      qualifiers: partQualifiers,
    };
    if (!partResolvedYears || !Object.keys(partResolvedYears).length) delete partContext.resolved_years;
    if (!partEntity) delete partContext.aliases;
    if (!partContext.referent) delete partContext.referent;
    return {
      ...claim,
      text: partText,
      kind: partKind,
      query,
      context: partContext,
      plan: {
        ...plan,
        question: null,
        evidence_needed: null,
        anchors: partAnchors.slice(0, 6),
        query,
        query_source: "fallback",
        problem: queryProblem(query, { anchors: partAnchors }),
      },
    };
  });
}

// 同时点同对象的口播续句 + 语义等价复述合并。保留更完整/规范的一句，独立分句、否定修正、不同指标不互相吞并。
export function mergeContinuations(items, get = (item) => item) {
  const complete = items.filter((item) => {
    const a = get(item);
    if (!Number.isFinite(a?.t) || !a.text || a.source && a.source !== "transcript") return true;
    return !items.some((other) => {
      const b = get(other);
      if (b?.t !== a.t || !b.text?.startsWith(a.text) || b.text === a.text || b.source && b.source !== "transcript") return false;
      if (a.context?.entity && b.context?.entity && a.context.entity !== b.context.entity) return false;
      if (["expression", "attitude", "object_state"].some((k) => a.semantic?.[k] !== b.semantic?.[k])) return false;
      const extra = b.text.slice(a.text.length).trim();
      return /^(?:[，,]\s*)?(?:就|结果|随后|但|却|最终|后来|被|都|并且|从而|也就是|也就是说)/.test(extra) &&
        !/否认|并非|其实|而是|纠正|更正|说错|[0-9%％]|[。；;]/.test(extra);
    });
  });
  const kept = [];
  for (const item of complete) {
    const cur = get(item);
    const dupIdx = kept.findIndex((existing) => claimsSemanticallyEquivalent(get(existing), cur));
    if (dupIdx < 0) {
      kept.push(item);
    } else {
      // 同批次内（顺序已由调用方排定，例如 storedFor 已按策略新旧排序），仅当双方都不是已存结论时优先保留无多余句首衔接词的更干净原句。
      const prev = get(kept[dupIdx]);
      const isPlainClaim = kept[dupIdx] === prev && item === cur;
      if (isPlainClaim && !eventIdentity(prev) && DISCOURSE_PREFIX.test(normaliseText(prev.text)) && !DISCOURSE_PREFIX.test(normaliseText(cur.text))) {
        kept[dupIdx] = item;
      }
    }
  }
  return kept;
}

// 只处理两年共用同一事件的并列句。比较、区间与总量不能按年分摊。
export function yearChecks(claim) {
  const { text, kind, context = {}, plan = {} } = claim;
  if (!["event", "time", "quote", "number"].includes(kind) || !context.entity ||
      /(?:相比|相较|之间|从.+到|截至|共计|累计|合计|总共|相隔|因而|导致|如果|年均|连续|分别.{1,20}(?:和|与|、))/.test(text)) return [];
  const pair = /(?<!\d)((?:19|20)?\d{2})年\s*(?:和|与|及|、)\s*((?:19|20)?\d{2})年\s*(?:分别|先后|均|都|各)?(?:两次|2次|各一次)?/.exec(text);
  if (!pair || pair[1] === pair[2] || [...text.matchAll(/\d{2,4}年/g)].length !== 2) return [];
  const action = text.slice(pair.index + pair[0].length).trim();
  if (action.length < 2 || /[；;。%％]|[0-9]|[三四五六七八九十]次|合共|共发生|分别为|累计|合计|一共|总计|共两次/.test(action)) return [];
  if (kind === "number" && !/(?:两次|2次|各一次)/.test(pair[0])) return [];
  const query = plan.query || claim.query || "";
  const resolvedMap = context.resolved_years && typeof context.resolved_years === "object" ? context.resolved_years : {};
  const years = pair.slice(1).map((s) => {
    if (s.length === 4) return s;
    const fromResolved = typeof resolvedMap[s + "年"] === "string" ? resolvedMap[s + "年"].replace(/年$/, "") : "";
    if (/^(?:1\d|20)\d{2}$/.test(fromResolved)) return fromResolved;
    const matches = [...new Set(query.match(/(?:19|20)\d{2}/g))].filter((y) => y.endsWith(s));
    return matches.length === 1 ? matches[0] : null;
  });
  // 两位年份若无法确认世纪，不再拆成两位数直接检索。
  if (years.some((y) => !y) || years[0] === years[1]) return [];
  const original = pair.slice(1).map((s) => s + "年");
  const anchors = (plan.anchors ?? []).filter((a) => a.kind !== "year" && !/\d{2}年/.test(a.quote));
  const terms = query.replace(/(?<!\d)(?:19|20)?\d{2}年?(?!\d)|两次|2次/g, " ").replace(context.entity, "").trim();
  const checks = years.map((y, i) => {
    const year = y + "年";
    const query = normaliseQuery([context.entity, year, terms || action].join(" "));
    const partResolved = original[i] !== year ? { [original[i]]: year } : null;
    const partContext = {
      ...context,
      focus_year: year,
      qualifiers: (context.qualifiers ?? []).filter((v) => !/\d{2}/.test(v)),
      ...(partResolved ? { resolved_years: partResolved } : {}),
    };
    if (!partResolved) delete partContext.resolved_years;
    const yearAnchor = { kind: "year", quote: original[i], ...(original[i] !== year ? { resolved: year } : {}), from: "claim" };
    return {
      ...claim, query,
      context: partContext,
      plan: { ...plan, query, anchors: [...anchors, yearAnchor] },
      // 仅供纯函数核对该项，外发原话及存储仍用逐字原文。
      comparisonText: text.slice(0, pair.index) + year + action,
    };
  });
  return checks.some((c) => queryProblem(c.query, { anchors: c.plan.anchors })) ? [] : checks;
}

export function matchesFocusYear(year, quote) {
  const target = normaliseText(year);
  const years = [...normaliseText(quote).matchAll(/(?<!\d)((?:19|20)\d{2})(?:\s*年|\b)/g)].map((m) => m[1]);
  if (new Set(years).size !== 1) return false;
  const full = years[0] + "年";
  return /^\d{4}年$/.test(target) ? full === target : full.endsWith(target);
}

// 模型没有返回 parts 时，只拆两个各自带主语、年份、动作的明确陈述。
export function independentEvents(entry) {
  if (!entry || entry.kind !== "event" || entry.expression !== "assertion" || entry.attitude !== "endorsed" ||
      entry.object_state !== "resolved" || entry.is_opinion || entry.parts || typeof entry.text !== "string" ||
      /(?:并非|没有|否认|传言|据称|如果|因为|所以|导致|相比|分别|累计|合计|并不|不是|而是|[?？])/.test(entry.text)) return [entry];
  const names = [entry.entity, ...(Array.isArray(entry.anchors) ? entry.anchors : [])
    .filter((a) => a?.kind === "entity").map((a) => a.quote)].filter((n) => concreteName(n, entry.text));
  const phrases = entry.text.split(/[，,；;。]\s*(?=(?:19|20)\d{2}年)/u);
  if (phrases.length !== 2) return [entry];
  const parts = [];
  for (const text of phrases) {
    const year = text.match(/^(?:19|20)\d{2}年/)?.[0];
    const entity = names.find((name) => text.includes(name));
    if (!year || !entity || [...text].length < 8 || !/成立|开业|投产|发布|启用|建成|获批|举办|签署|启动|完成|开放|关闭|上市/.test(text.slice(text.indexOf(entity) + entity.length))) return [entry];
    parts.push({ ...entry, text, entity, query: text, question: null, evidence_needed: null,
      qualifiers: [year], anchors: [{ kind: "entity", quote: entity }, { kind: "year", quote: year }] });
  }
  return parts;
}
