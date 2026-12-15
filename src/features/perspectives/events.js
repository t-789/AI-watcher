// 事件不要求作者立场明确；主题身份、原文定位和外部引用仍逐项校验。
import { short } from "./core.js";
import { CONTEXT_KINDS, LIMITS } from "./config.js";
import { SEARCH } from "../../core/constants.js";
const list = (s) => Array.isArray(s) ? s : [];
const cleanQuery = (q) => [...q].length <= SEARCH.maxQueryChars && !/https?:|www\.|BV[\w]{8,}|uid\s*[:=]|[@＠][^\s，。]+/i.test(q);
const dateQualifier = (q) => /^(?:\d{4}(?:年|[-/]\d{1,2}(?:[-/]\d{1,2})?)?|\d{4}年\d{1,2}月(?:\d{1,2}日)?)$/.test(q);
const normalize = (s) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, "");
const captionSeparator = /[\s，。！？、,.!?；;：:“”‘’]/g;
const captionText = (s) => s.replace(captionSeparator, "");

function literalAnchor(text, quote, caption) {
  if (quote.length < 4 || !text) return "";
  if (text.includes(quote)) return quote;
  const key = captionText(quote);
  if (!caption || key.length < 4) return "";
  const original = captionText(text), start = original.indexOf(key);
  if (start < 0 || start !== original.lastIndexOf(key)) return "";
  // 只容忍字幕分隔符的变化，返回字幕里实际出现的原句。
  const positions = Array.from(text.matchAll(/[^\s，。！？、,.!?；;：:“”‘’]/g), (m) => m.index);
  const found = text.slice(positions[start], positions[start + key.length - 1] + 1);
  return found.length <= 600 ? found : "";
}
const datesIn = (text) => [...text.matchAll(/(?<!\d)((?:19|20)\d{2})(?:年(?:(\d{1,2})月(?:(\d{1,2})日)?)?|[-/](\d{1,2})(?:[-/](\d{1,2}))?|(?=$|\s))/g)]
  .map((m) => [Number(m[1]), Number(m[2] || m[4] || 0), Number(m[3] || m[5] || 0)]);
const sameDate = (a, b) => a[0] === b[0] && a.slice(1).every((part, i) => !part || !b[i + 1] || part === b[i + 1]);
const exactDate = (a, b) => sameDate(a, b) && a.slice(1).every((part, i) => !part || b[i + 1] === part);
const progresses = /回应|反馈|后续|进展|复核|跟进|复盘|追踪|协商|延期|实施后|影响|结果/;

function eventQuery(terms, suffix) {
  const distinct = [...new Set(terms.filter(Boolean))];
  const query = distinct.filter((term) => !distinct.some((other) => other !== term && other.includes(term))).join(" ") + " " + suffix;
  return cleanQuery(query) ? query : null;
}

export function validateEvents(raw, input) {
  const seen = new Set();
  return list(raw?.events).slice(0, 3).flatMap((e) => {
    const entity = short(e?.entity, 80);
    if (entity.length < 2 || /^(这件事|这个事件|该事件|他们|有人|某公司|一家公司|事件|新闻|事情|它)$/.test(entity)
      || !["event", "issue"].includes(e?.kind)) return [];
    const anchors = list(e.anchors).slice(0, 3).flatMap((a) => {
      const p = input.passages.find((p) => p.id === a?.passage_id);
      const text = a?.from === "passage" ? p?.text : ["title", "desc"].includes(a?.from) ? input[a.from] : null;
      const quote = literalAnchor(text, short(a?.quote, 600), a?.from === "passage");
      return quote ? [{ from: a.from, quote,
        ...(a.from === "passage" ? { passage_id: p.id, t_ms: p.t_ms } : {}) }] : [];
    });
    const inAnchor = (s, from) => anchors.some((a) => (!from || a.from === from) && (a.quote.includes(s)
      || a.from === "passage" && captionText(s).length >= 2 && captionText(a.quote).includes(captionText(s))));
    if (!inAnchor(entity)) return [];
    const qualifiers = [...new Set(list(e.qualifiers).map((q) => short(q, 60)))].filter((q) => q.length >= 2 && inAnchor(q)).slice(0, 3);
    const action = short(e.action, 60);
    if ((e.action != null || Array.isArray(raw.video_facts))
      && (action.length < 2 || normalize(action) === normalize(entity) || !inAnchor(action) || !cleanQuery(action))) return [];
    const hasPassage = anchors.some((a) => a.from === "passage");
    if (input.roundup && (!action || !inAnchor(entity, "passage") || !inAnchor(action, "passage"))) return [];
    const identity = JSON.stringify([e.kind, entity, action, [...qualifiers].sort()]);
    if (seen.has(identity)) return [];
    seen.add(identity);
    const queries = [...new Set(list(e.queries).map((q) => short(q, 120)))].filter((q) => q.includes(entity)
      && qualifiers.every((term) => q.includes(term)) && cleanQuery(q)).slice(0, 3);
    // 模型没给出可用查询时，从已有身份和限定构造中性检索，不回退到观点归属门槛。
    const prefix = [...new Set([entity, ...qualifiers])].join(" ");
    if (action) {
      const terms = [entity, action, ...[...qualifiers].sort()];
      const primary = eventQuery(terms, "背景 经过"), secondary = eventQuery(terms, "各方回应 后续");
      if (!primary || !secondary) return [];
      queries.splice(0, queries.length, primary, secondary);
    } else if (!queries.length) queries.push(prefix + " 背景 经过", prefix + " 各方回应 后续");
    else if (queries.length === 1) queries.push(prefix + (queries[0] === prefix + " 各方回应 后续" ? " 背景 经过" : " 各方回应 后续"));
    // 事件身份不能依赖模型这一次引用里的标点。同一句在重抽时前后多一个逗号，
    // 旧 id 就对不上 job.event_id，回选第二事件会静默掉回第一事件。
    return [{ id: "event:" + (action ? identity : entity + ":" + normalize(anchors[0].quote)), entity, action, kind: e.kind, anchors, qualifiers, queries,
      input_basis: hasPassage ? "observed_excerpt" : "metadata_only" }];
  });
}
// 兼容前版提取结果；即使只是转述/提问/事实，也能提供事件入口。
export function eventsFromClaims(claims, input) {
  return validateEvents({ events: claims.filter((c) => !["value", "experience"].includes(c.type)).map((c) => ({
    entity: c.entity, kind: "issue", anchors: [{ from: "passage", passage_id: c.passage_id, quote: c.quote }], queries: c.queries,
  })) }, input);
}
function eventDate(text) {
  const m = /^(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?$/.exec(text);
  if (!m) return null;
  const value = Date.UTC(+m[1], +m[2] - 1, +m[3]), date = new Date(value);
  return date.getUTCFullYear() === +m[1] && date.getUTCMonth() === +m[2] - 1 && date.getUTCDate() === +m[3]
    ? date.toISOString().slice(0, 10) : null;
}

export function knownVideoFacts(raw, input, previous = [], event = null, multiEvent = false) {
  const facts = list(raw?.video_facts).slice(0, LIMITS.maxKnownFacts).flatMap((f) => {
    if (multiEvent && (f?.event_entity !== event?.entity || f?.event_action !== event?.action)) return [];
    const p = input.passages.find((p) => p.id === f?.passage_id);
    const quote = short(f?.quote, 180);
    if (!p || quote.length < 4 || !p.text.includes(quote) || !["described", "endorsed", "quoted", "questioned"].includes(f.attitude)) return [];
    return [{ quote, attitude: f.attitude, t_ms: p.t_ms, end_ms: p.end_ms }];
  });
  return [...new Map([...previous, ...facts].map((f) => [normalize(f.quote), f])).values()].slice(-LIMITS.maxKnownFacts);
}

export function alreadyInVideo(quote, passages = [], facts = []) {
  const text = normalize(quote);
  return text.length >= 4 && [...passages.map((p) => p.text), ...facts.map((f) => f.quote)].some((s) => normalize(s).includes(text));
}

function matchesEvent(event, source, quote, kind, linkQuote) {
  const text = source.title + "\n" + source.snippet;
  const terms = event.qualifiers.filter((term) => !dateQualifier(term));
  if (!text.includes(event.entity) || !terms.every((term) => text.includes(term))) return false;
  const expected = event.qualifiers.filter(dateQualifier).flatMap(datesIn);
  const dates = datesIn(quote), sourceDates = datesIn(text);
  const link = typeof linkQuote === "string" && linkQuote.length >= 4 && linkQuote.length <= 160
    && (source.title.includes(linkQuote) || source.snippet.includes(linkQuote)) ? linkQuote : "";
  const followUp = progresses.test(quote) && (kind === "timeline" || kind === "response" || kind === "impact" || kind === "viewpoint");
  if (expected.length && sourceDates.length) {
    const reportsOtherDate = (dates.length ? dates : sourceDates).every((actual) => expected.every((date) => !sameDate(date, actual)));
    if (reportsOtherDate && (!followUp || !expected.some((date) => datesIn(link).some((d) => exactDate(date, d)))
      && (event.action || !terms.length || !sourceDates.some((d) => expected.some((date) => d[0] === date[0]))))) return false;
  }
  if (!event.action || normalize(text).includes(normalize(event.action))) return true;
  // 可放行不同措辞，但引文或明确回指必须提供同一事件的第二个身份线索。
  return Boolean(link && link.includes(event.entity) && (terms.some((term) => link.includes(term))
    || expected.some((date) => datesIn(link).some((d) => exactDate(date, d)))));
}

export function validateContext(raw, event, sources, observed = {}) {
  const seen = new Set();
  return list(raw?.context).slice(0, 10).flatMap((c) => {
    if (!c || !Object.hasOwn(CONTEXT_KINDS, c.kind) || !["reported", "party_statement", "disputed", "general_context"].includes(c.status)) return [];
    const general = c.status === "general_context";
    if ((general && c.kind !== "background") || (!general && c.matched_event !== true)) return [];
    const evidence = list(c.evidence).slice(0, 3).flatMap((e) => {
      const s = sources.find((s) => s.source_id === e?.source_id), quote = short(e?.quote, 260);
      if (!s || s.tier > 3 || quote.length < 4 || !(s.title.includes(quote) || s.snippet.includes(quote))) return [];
      if (!general && !matchesEvent(event, s, quote, c.kind, e.event_link)) return [];
      return [{ source_id: s.source_id, quote }];
    });
    if (!evidence.length) return [];
    const text = evidence[0].quote;
    const key = normalize(text);
    if (seen.has(key)) return [];
    seen.add(key);
    // 首屏事实用来源原话，避免模型的概括悄悄增加事实；日期只从事件引文提取。
    const time = short(c.time, 30), at = c.kind === "timeline" && time && text.includes(time) ? eventDate(time) : null;
    const novelty = general || event.input_basis !== "observed_excerpt" ? "uncompared"
      : alreadyInVideo(text, observed.passages, observed.facts) || c.novelty === "covered" ? "covered"
      : c.novelty === "new" && observed.passages?.length ? "new" : "uncertain";
    return [{ kind: c.kind, label: CONTEXT_KINDS[c.kind], text, status: c.status, evidence, at, novelty }];
  }).sort((a, b) => Object.keys(CONTEXT_KINDS).indexOf(a.kind) - Object.keys(CONTEXT_KINDS).indexOf(b.kind)
    || (a.kind === "timeline" ? (a.at ?? "9999").localeCompare(b.at ?? "9999") : 0));
}

export function viewpointQuery(event, claim) {
  if (!claim?.context_clear || claim.attitude !== "endorsed" || !claim.focus || ["factual", "experience"].includes(claim.type)) return null;
  return eventQuery([event.entity, event.action, ...event.qualifiers, claim.focus], "各方观点 回应");
}

export function validateViewpoints(raw, event, claim, sources, observed) {
  if (!viewpointQuery(event, claim)) return [];
  const seen = new Set();
  return list(raw?.viewpoints).flatMap((v) => {
    const speaker = short(v?.speaker, 60), quote = short(v?.quote, 220);
    const source = sources.find((s) => s.source_id === v?.source_id);
    if (!source || source.tier > 3 || speaker.length < 2 || /^(有人|专家|有专家|网友|媒体|研究者|舆论|公众|各方|多方)$/.test(speaker)
      || !quote.includes(speaker) || !(source.snippet.includes(quote) || source.title.includes(quote))
      || !["disagrees", "conditional_support", "different_priority"].includes(v.relation) || v.matched_event !== true
      || v.novelty !== "new" || alreadyInVideo(quote, observed.passages, observed.facts)
      || !matchesEvent(event, source, quote, "viewpoint", v.event_link)) return [];
    const key = normalize(quote);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ speaker, quote, relation: v.relation, source_id: source.source_id }];
  }).slice(0, 3);
}
export function summarizeContext(context, { complete = true } = {}) {
  const covered = Object.keys(CONTEXT_KINDS).filter((kind) => context.some((c) => c.kind === kind && c.status !== "general_context"));
  const missing = Object.keys(CONTEXT_KINDS).filter((kind) => !covered.includes(kind));
  const questions = { background: "事件的起因和前置背景是什么？", timeline: "事件先后发生了什么，时间是否已核实？",
    stakeholders: "有哪些直接相关方，他们的处境有何差异？", response: "各方是否已有回应，能否独立印证？", impact: "实际影响和后续进展有哪些依据？" };
  const eventCount = context.filter((c) => c.status !== "general_context").length;
  const novelCount = context.filter((c) => c.novelty === "new").length;
  return { assessment: eventCount ? "event_context" : "insufficient_evidence",
    summary: novelCount ? `找到${novelCount}条已观察片段未提及的事件资料。`
      : eventCount ? context.some((c) => c.novelty === "uncompared") ? "找到事件参考资料，尚不能判断视频是否提及。"
        : "找到事件参考资料，暂未确认有新增信息。"
      : context.length ? "目前仅找到通用背景，事件本身仍待补充依据。" : "暂未找到能可靠对应这件事的补充资料。",
    coverage: { covered, missing, search_complete: complete },
    open_questions: [...(context.some((c) => c.status === "disputed") ? ["不同说法之间仍有哪些分歧，需要什么材料确认？"] : []), ...missing.map((kind) => questions[kind])] };
}
export function expertSources(record, { excerptsOnly = false } = {}) {
  if (excerptsOnly) {
    // 同一来源可能同时包含声明与后续报道；引文分别保留归属，不能跨段拼接。
    return (record.context || []).filter(c => c.status !== "general_context").flatMap(c =>
      c.evidence.flatMap(({ source_id, quote }) => {
        const source = record.evidence?.find(s => s.source_id === source_id && s.tier <= 3);
        return source ? [{ source_id, tier: source.tier, site: source.site, title: "", snippet: quote,
          kind: c.kind, status: c.status, novelty: c.novelty, at: c.at }] : [];
      }));
  }
  const ids = new Set((record.context || []).flatMap((c) => c.evidence.map((e) => e.source_id)));
  return (record.evidence || []).filter((s) => s.tier <= 3 && ids.has(s.source_id));
}
