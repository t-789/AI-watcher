// 所有语义模型输出均在此校验；纯函数，无时钟与 I/O。
import { DIMENSIONS, LIMITS, THRESHOLDS } from "./config.js";
import { registrableDomain, similarity, tierFor } from "../../core/sources.js";
import { VENDOR_SITES } from "../../core/constants.js";
import { mergeTranscriptTracks } from "../../core/transcript-window.js";
import { safeUrl } from "./related.js";
export const short = (s, n = 100) => typeof s === "string" ? s.trim().slice(0, n) : "";
const list = (s) => Array.isArray(s) ? s : [];
const types = ["factual", "causal", "generalization", "recommendation", "value", "experience"];
const attitudes = ["endorsed", "quoted", "questioned", "rejected", "ambiguous"];
export function makePassages(segments = []) {
  const out = [];
  const merged = mergeTranscriptTracks(segments);
  const normalized = merged.map((s) => {
    const tMs = s.t_ms != null && s.t_ms !== "" && Number.isFinite(Number(s.t_ms)) ? Number(s.t_ms) : Number(s.t) * 1000;
    const tEndMs = s.t_end_ms != null && s.t_end_ms !== "" && Number.isFinite(Number(s.t_end_ms))
      ? Number(s.t_end_ms)
      : Number(s.t_end ?? s.t) * 1000;
    return { ...s, t_ms: tMs, t_end_ms: Number.isFinite(tEndMs) ? tEndMs : tMs };
  });
  for (const s of normalized.filter((s) => s.text && Number.isFinite(s.t_ms)).sort((a, b) => a.t_ms - b.t_ms || String(a.text).localeCompare(String(b.text)))) {
    const text = short(s.text, 1000);
    const prev = out.at(-1);
    if (prev && prev.text === text && s.t_ms - prev.end_ms <= 3000) continue;
    const segEnd = Math.max(s.t_ms, s.t_end_ms ?? s.t_ms);
    if (prev && s.t_ms - prev.end_ms <= 6000 && prev.text.length + text.length < 1400) {
      prev.text += "\n" + text;
      prev.end_ms = Math.max(prev.end_ms, segEnd);
    } else out.push({ id: "p" + out.length, text, t_ms: s.t_ms, end_ms: segEnd });
  }
  const selected = []; let chars = 0;
  for (const p of out.toReversed()) {
    if (chars + p.text.length > LIMITS.maxPassageChars) break;
    selected.unshift(p); chars += p.text.length;
  }
  return { passages: selected, truncated: selected.length < out.length || normalized.some((s) => String(s.text).length > 1000),
    gaps: selected.slice(1).some((p, i) => p.t_ms - selected[i].end_ms > 6000) };
}
export function validateClaims(raw, passages) {
  const seen = new Set();
  return list(raw?.claims).slice(0, 3).flatMap((c) => {
    const p = passages.find((p) => p.id === c?.passage_id), quote = short(c?.quote, 600), entity = short(c?.entity, 80);
    if (!p || quote.length < 4 || !p.text.includes(quote) || seen.has(quote) || !types.includes(c.type) || !attitudes.includes(c.attitude)) return [];
    seen.add(quote);
    const dimensions = [...new Set(list(c.dimensions))].filter((d) => Object.hasOwn(DIMENSIONS, d)).slice(0, 3);
    const queries = [...new Set(list(c.queries).map((q) => short(q, 120)))].filter((q) => entity.length >= 2 && quote.includes(entity)
      && q.includes(entity) && !/https?:|www\.|BV[\w]{8,}|uid\s*[:=]/i.test(q)).slice(0, 3);
    const focus = short(c.focus, 45);
    return [{ id: p.id + ":" + quote, quote, passage_id: p.id, t_ms: p.t_ms, entity: quote.includes(entity) ? entity : "",
      ...(focus.length >= 2 && quote.includes(focus) && !/https?:|www\.|BV[\w]{8,}|uid\s*[:=]/i.test(focus) ? { focus } : {}),
      type: c.type, attitude: c.attitude, scope: ["universal", "bounded"].includes(c.scope) ? c.scope : "unknown",
      qualified: c.qualified !== false, context_clear: c.context_clear === true, dimensions, queries }];
  });
}
export function selectSources(results, claim, domainOf) {
  const list = Array.isArray(results) ? results : [];
  const sorted = list.filter((s) => safeUrl(s?.url) && s.title && s.snippet)
    .map((s, rank) => ({ title: short(s.title, 200), snippet: short(s.snippet, 600), url: s.url,
      published_at: s.published_at ?? null, site: domainOf(new URL(s.url).hostname),
      interested: Object.keys(VENDOR_SITES).some((d) => new URL(s.url).hostname === d || new URL(s.url).hostname.endsWith("." + d)),
      origin_refs: [...(s.title + s.snippet).matchAll(/《([^》]{4,80})》|\b(10\.\d{4,9}\/[^\s，。]+)/g)].map((m) => m[1] || m[2]),
      rank,
      tier: tierFor(s, { text: claim.quote, query: claim.entity }),
      // 同站只留一条时，先留真正回应这件事的那篇；只看 URL 顺序会让同站的财报挤掉召回回应。
      relevance: similarity(s.title + s.snippet, claim.quote) }))
    .sort((a, b) => a.tier - b.tier || b.relevance - a.relevance || a.rank - b.rank);
  const out = [];
  for (const s of sorted) {
    if (out.some((k) => k.site === s.site || s.origin_refs.some((ref) => k.origin_refs.includes(ref)) || similarity(k.title + k.snippet, s.title + s.snippet) >= 0.6)) continue;
    // 域名/文本分组只近似独立性，无法排除所有转述同一报告的情况。
    out.push({ ...s, source_id: "s" + (out.length + 1) });
    if (out.length === LIMITS.maxSources) break;
  }
  return out;
}

export function titleSearchQuery(title) {
  const query = short(title, 100).replace(/https?:\/\/\S+|www\.\S+|\bBV\w{8,}|[@＠][\p{L}\p{N}_-]+/giu, " ")
    .replace(/\s+/g, " ").trim();
  return (query.match(/\p{L}/gu)?.length || 0) >= 6 ? query : "";
}

export function rankReferences(results, topic) {
  const ranked = results.filter((result) => safeUrl(result?.url) && typeof result.title === "string" && typeof result.snippet === "string")
    .map((result, rank) => {
      const title = short(result.title, 200), snippet = short(result.snippet, 300);
      return { title, snippet, url: result.url, published_at: result.published_at ?? null,
        site: registrableDomain(new URL(result.url).hostname), tier: tierFor(result, { query: topic }),
        score: 2 * similarity(topic, title) + similarity(topic, snippet), rank };
    }).filter((r) => r.title && r.snippet && r.score > 0)
    .sort((a, b) => b.score - a.score || a.rank - b.rank);
  const unique = [];
  for (const item of ranked) {
    if (unique.some((other) => other.site === item.site || similarity(other.title, item.title) >= 0.75
      || similarity(other.snippet, item.snippet) >= 0.6)) continue;
    unique.push(item);
    if (unique.length === LIMITS.maxSources) break;
  }
  // 第二条在相关的候选中优先补充不同信息，避免首屏被同一篇报道的改写占满。
  if (unique.length > 2) {
    const first = unique[0];
    const gain = (s) => s.score * (1 - Math.max(similarity(first.title, s.title), similarity(first.snippet, s.snippet)));
    let second = 1;
    for (let i = 2; i < unique.length; i++) {
      if (unique[i].score >= unique[1].score * 0.65 && gain(unique[i]) > gain(unique[second])) second = i;
    }
    unique.splice(1, 0, ...unique.splice(second, 1));
  }
  return unique.map(({ score, rank, ...item }) => item);
}
export function validateRelations(raw, claim, sources) {
  const seen = new Set();
  return list(raw?.relations).flatMap((r) => {
    const s = sources.find((s) => s.source_id === r?.source_id), quote = short(r?.quote, 600);
    const key = r?.source_id + ":" + r?.dimension;
    if (!s || seen.has(key) || !claim.dimensions.includes(r.dimension)
      || !["supports_original", "supports_limitation", "different_values", "related_only", "unclear"].includes(r.relation)) return [];
    seen.add(key);
    const validQuote = quote.length >= 4 && (s.title.includes(quote) || s.snippet.includes(quote));
    const matched = validQuote && r.matched_entity === true && r.matched_conditions === true && claim.entity && (s.title + s.snippet).includes(claim.entity);
    return [{ source_id: s.source_id, dimension: r.dimension,
      relation: matched ? r.relation : "unclear", quote: validQuote ? quote : "",
      material_effect: r.material_effect === true, already_addressed: r.already_addressed !== false }];
  }).sort((a, b) => a.dimension.localeCompare(b.dimension) || a.source_id.localeCompare(b.source_id));
}
export function aggregate(claim, relations, sources, { complete = true, contextGaps = false } = {}) {
  const angles = relations.filter((r) => r.quote && r.relation === "supports_limitation" && !r.already_addressed && r.material_effect)
    .map((r) => ({ dimension: r.dimension, label: DIMENSIONS[r.dimension], source_id: r.source_id, quote: r.quote }))
    .sort((a, b) => a.dimension.localeCompare(b.dimension) || a.source_id.localeCompare(b.source_id));
  const strong = Object.keys(DIMENSIONS).filter((dimension) => {
    const refs = [...new Map(angles.filter((a) => a.dimension === dimension).map((a) => sources.find((s) => s.source_id === a.source_id)).filter((s) => s?.tier <= 3).map((s) => [s.site || s.source_id, s])).values()];
    return refs.filter((s) => !s.interested).length >= THRESHOLDS.independent && refs.filter((s) => s.tier <= 2 && !s.interested).length >= THRESHOLDS.highTier;
  });
  const strict = strong.length && complete && !contextGaps && claim.attitude === "endorsed" && claim.context_clear
    && !claim.qualified && ["universal"].includes(claim.scope) && ["generalization", "recommendation", "causal"].includes(claim.type);
  if (strict) return { assessment: "limited_scope", summary: `这句概括可能片面：需要核对${strong.map((d) => DIMENSIONS[d]).join("、")}。`, angles };
  if (angles.length) return { assessment: "additional_context", summary: "还有一些相关条件值得一起看。", angles };
  if (!complete || !sources.some((s) => s.tier <= 3) || !relations.length || relations.some((r) => r.relation === "unclear")) return { assessment: "insufficient_evidence", summary: "当前资料不足以支持判断。", angles: [] };
  return { assessment: "no_supported_limitation", summary: "本次未发现有证据支持的明显局限。", angles: [] };
}
const prose = (s) => {
  const text = typeof s === "string" ? s.trim() : "";
  return text.length > 220 || /真相|你被误导|骗局|造谣|我是.*专家|作为.*教授/.test(text) ? "" : text;
};

function citations(evidence, sources) {
  return list(evidence).slice(0, 3).flatMap(e => {
    const quote = short(e?.quote, 600);
    const supported = quote.length >= 4 && sources.some(s => s.source_id === e?.source_id && !(s.tier > 3)
      && (s.title.includes(quote) || s.snippet.includes(quote)));
    return supported ? [{ source_id: e.source_id, quote }] : [];
  });
}

// 综述按段落独立校验；不能用另一段的出处或专业卡的复核结果放行。
export function validateOverview(raw, sources) {
  return list(raw?.overview).slice(0, 4).flatMap(p => {
    const text = prose(p?.text);
    const evidence = citations(p?.evidence, sources);
    return text && evidence.length && evidence.length === p.evidence.length ? [{ text, evidence }] : [];
  });
}

export function reviewedOverview(paragraphs, raw) {
  return paragraphs.filter((_, index) => {
    const verdicts = list(raw?.overview_reviews).filter(v => v?.index === index);
    return verdicts.length === 1 && verdicts[0].valid === true;
  });
}
export function validateCards(raw, roles, sources) {
  const seen = new Set();
  return list(raw?.cards).flatMap((c) => {
    if (!c || !roles.includes(c.role_id) || seen.has(c.role_id)) return [];
    seen.add(c.role_id);
    const facts = list(c.facts).map(f => ({ text: prose(f?.text), evidence: citations(f?.evidence, sources) }));
    // 不压缩事实数组索引，避免 analysis 指向删除后错位的事实。
    if (!facts.length || facts.length > 4 || facts.some((f) => !f.text || !f.evidence.length)) return [];
    const analysis = list(c.analysis).slice(0, 3).flatMap((a) => {
      const indices = list(a?.basis_fact_indices).filter((i) => Number.isInteger(i) && i >= 0 && i < facts.length);
      return prose(a?.text) && indices.length ? [{ text: prose(a.text), basis_fact_indices: indices, assumptions: list(a.assumptions).map(prose).filter(Boolean).slice(0, 3) }] : [];
    });
    const evaluationIndices = list(c.evaluation?.basis_fact_indices).filter((i) => Number.isInteger(i) && i >= 0 && i < facts.length);
    const evaluation = prose(c.evaluation?.text) && evaluationIndices.length ? { text: prose(c.evaluation.text), basis_fact_indices: evaluationIndices,
      value_premises: list(c.evaluation.value_premises).map(prose).filter(Boolean).slice(0, 3),
      assumptions: list(c.evaluation.assumptions).map(prose).filter(Boolean).slice(0, 3) } : null;
    return [{ role_id: c.role_id, focus: prose(c.focus), recognizes: prose(c.recognizes), facts, analysis,
      evaluation,
      tradeoff: prose(c.tradeoff?.text) ? { text: prose(c.tradeoff.text), value_premises: list(c.tradeoff.value_premises).map(prose).filter(Boolean).slice(0, 3) } : null,
      conditions: list(c.conditions).map(prose).filter(Boolean).slice(0, 3), uncertainty: prose(c.uncertainty), question: prose(c.question) }];
  });
}
export function reviewedCards(cards, raw) {
  return cards.filter((c) => {
    const reviews = list(raw?.reviews).filter((r) => r?.role_id === c.role_id);
    return reviews.length === 1 && reviews[0].valid === true && c.facts.every((_, i) => {
      const verdicts = list(reviews[0].facts).filter((f) => f?.index === i);
      return verdicts.length === 1 && verdicts[0].result === "supported";
    });
  });
}
