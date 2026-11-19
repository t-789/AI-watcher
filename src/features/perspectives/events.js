// 事件不要求作者立场明确；主题身份、原文定位和外部引用仍逐项校验。
import { short } from "./core.js";
import { CONTEXT_KINDS } from "./config.js";
const list = (s) => Array.isArray(s) ? s : [];
const cleanQuery = (q) => !/https?:|www\.|BV[\w]{8,}|uid\s*[:=]/i.test(q);
const dateQualifier = (q) => /^(?:\d{4}(?:年|[-/]\d{1,2}(?:[-/]\d{1,2})?)?|\d{4}年\d{1,2}月(?:\d{1,2}日)?)$/.test(q);
export function validateEvents(raw, input) {
  const seen = new Set();
  return list(raw?.events).slice(0, 3).flatMap((e) => {
    const entity = short(e?.entity, 80);
    if (entity.length < 2 || /^(这件事|这个事件|该事件|他们|有人|某公司|一家公司|事件|新闻|事情|它)$/.test(entity)
      || !["event", "issue"].includes(e?.kind)) return [];
    const anchors = list(e.anchors).slice(0, 3).flatMap((a) => {
      const p = input.passages.find((p) => p.id === a?.passage_id);
      const text = a?.from === "passage" ? p?.text : ["title", "desc"].includes(a?.from) ? input[a.from] : null;
      const quote = short(a?.quote, 600);
      return quote.length >= 4 && text?.includes(quote) ? [{ from: a.from, quote,
        ...(a.from === "passage" ? { passage_id: p.id, t_ms: p.t_ms } : {}) }] : [];
    });
    const original = anchors.map((a) => a.quote).join("\n");
    if (!original.includes(entity) || seen.has(entity)) return [];
    seen.add(entity);
    const qualifiers = [...new Set(list(e.qualifiers).map((q) => short(q, 60)))].filter((q) => q.length >= 2 && original.includes(q)).slice(0, 3);
    const queries = [...new Set(list(e.queries).map((q) => short(q, 120)))].filter((q) => q.includes(entity)
      && qualifiers.every((term) => q.includes(term)) && cleanQuery(q)).slice(0, 3);
    // 模型没给出可用查询时，从已有身份和限定构造中性检索，不回退到观点归属门槛。
    const prefix = [...new Set([entity, ...qualifiers])].join(" ");
    if (!queries.length) queries.push(prefix + " 背景 经过", prefix + " 各方回应 后续");
    else if (queries.length === 1) queries.push(prefix + (queries[0] === prefix + " 各方回应 后续" ? " 背景 经过" : " 各方回应 后续"));
    return [{ id: "event:" + entity + ":" + anchors[0].quote, entity, kind: e.kind, anchors, qualifiers, queries,
      input_basis: anchors.some((a) => a.from === "passage") ? "observed_excerpt" : "metadata_only" }];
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
export function validateContext(raw, event, sources) {
  const seen = new Set();
  return list(raw?.context).slice(0, 10).flatMap((c) => {
    if (!c || !Object.hasOwn(CONTEXT_KINDS, c.kind) || !["reported", "party_statement", "disputed", "general_context"].includes(c.status)) return [];
    const general = c.status === "general_context";
    if ((general && c.kind !== "background") || (!general && c.matched_event !== true)) return [];
    const evidence = list(c.evidence).slice(0, 3).flatMap((e) => {
      const s = sources.find((s) => s.source_id === e?.source_id), quote = short(e?.quote, 260);
      if (!s || s.tier > 3 || quote.length < 4 || !(s.title.includes(quote) || s.snippet.includes(quote))) return [];
      const text = s.title + "\n" + s.snippet;
      // 后续回应可能只写后续日期；不要求它重复首发日，同一事件的时间关联由 matched_event 语义校验。
      if (!general && (!text.includes(event.entity) || !event.qualifiers.filter((term) => !dateQualifier(term)).every((term) => text.includes(term)))) return [];
      return [{ source_id: s.source_id, quote }];
    });
    if (!evidence.length) return [];
    const text = evidence[0].quote;
    if (seen.has(text)) return [];
    seen.add(text);
    // 首屏事实用来源原话，避免模型的概括悄悄增加事实；日期只从事件引文提取。
    const time = short(c.time, 30), at = c.kind === "timeline" && time && text.includes(time) ? eventDate(time) : null;
    return [{ kind: c.kind, label: CONTEXT_KINDS[c.kind], text, status: c.status, evidence, at }];
  }).sort((a, b) => Object.keys(CONTEXT_KINDS).indexOf(a.kind) - Object.keys(CONTEXT_KINDS).indexOf(b.kind)
    || (a.kind === "timeline" ? (a.at ?? "9999").localeCompare(b.at ?? "9999") : 0));
}
export function summarizeContext(context, { complete = true } = {}) {
  const covered = Object.keys(CONTEXT_KINDS).filter((kind) => context.some((c) => c.kind === kind && c.status !== "general_context"));
  const missing = Object.keys(CONTEXT_KINDS).filter((kind) => !covered.includes(kind));
  const questions = { background: "事件的起因和前置背景是什么？", timeline: "事件先后发生了什么，时间是否已核实？",
    stakeholders: "有哪些直接相关方，他们的处境有何差异？", response: "各方是否已有回应，能否独立印证？", impact: "实际影响和后续进展有哪些依据？" };
  const eventCount = context.filter((c) => c.status !== "general_context").length;
  return { assessment: eventCount ? "event_context" : "insufficient_evidence",
    summary: eventCount ? `找到${eventCount}条相关资料，可补充了解${covered.map((k) => CONTEXT_KINDS[k]).join("、")}。`
      : context.length ? "目前仅找到通用背景，事件本身仍待补充依据。" : "暂未找到能可靠对应这件事的补充资料。",
    coverage: { covered, missing, search_complete: complete },
    open_questions: [...(context.some((c) => c.status === "disputed") ? ["不同说法之间仍有哪些分歧，需要什么材料确认？"] : []), ...missing.map((kind) => questions[kind])] };
}
export function expertSources(record) {
  const ids = new Set((record.context || []).flatMap((c) => c.evidence.map((e) => e.source_id)));
  return (record.evidence || []).filter((s) => s.tier <= 3 && ids.has(s.source_id));
}
