import { createStore } from "../../src/server/store.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
export const QUOTE = "星河电脑跑分最高，所以所有人都应该买星河电脑。";
export const NOW = Date.parse("2026-11-19T10:00:00Z");
export const extraction = { claims: [{ quote: QUOTE, passage_id: "p0", type: "recommendation", attitude: "endorsed", entity: "星河电脑", scope: "universal", qualified: false, context_clear: true, dimensions: ["metric"], queries: ["星河电脑性能", "星河电脑使用条件"] }] };
export const results = [
  { title: "专业测试的适用条件", url: "https://nature.com/test", snippet: "星河电脑的测试仅比较编译任务，不能代表所有使用情境。" },
  { title: "选购的评价维度", url: "https://news.cn/choice", snippet: "消费者购买星河电脑还需考虑预算、兼容性和便携需求，单项跑分并不是唯一的标准。" },
];
export function relations(sources) {
  return { context: sources.map((s, i) => ({ kind: i ? "stakeholders" : "background", status: "reported", matched_event: true,
    evidence: [{ source_id: s.source_id, quote: s.snippet }] })),
    relations: sources.map((s) => ({ source_id: s.source_id, quote: s.snippet, dimension: "metric", relation: "supports_limitation", matched_entity: true, matched_conditions: true, material_effect: true, already_addressed: false })) };
}
export function setup(t, overrides = {}) {
  const store = createStore({ file: ":memory:" }); t.after(() => store.close());
  store.upsertItem({ content_id: "c1", platform: "bilibili", canonical_key: "bilibili.com/video/BVtest", title: "电脑评测", topics: [{ t: "tech", w: 1 }], origin: "synthetic" });
  store.upsertSegments("c1", [{ t: 1, t_end: 4, text: QUOTE }]);
  const calls = [], queries = [];
  const ai = { mode: "live", model: "fake", perspective: async (stage, input, opts) => {
    calls.push({ stage, input, opts });
    return { value: stage === "extract" ? extraction : stage === "assess" ? relations(input.sources) : stage === "experts" ? { cards: [] } : { reviews: [] }, degraded: false };
  } };
  const search = { search: async (q, opts) => { queries.push({ q, opts }); return { ok: true, results, notes: { requests: 1, fetched_at: NOW } }; } };
  const deps = { store, ai, search, now: () => NOW, ...overrides };
  const service = createPerspectives(deps); t.after(() => service.reset());
  return { store, ai: deps.ai, search: deps.search, calls, queries, service };
}
