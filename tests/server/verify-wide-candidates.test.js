import test from "node:test";
import assert from "node:assert/strict";
import { createAI } from "../../src/server/ai.js";
import { createVerificationSearch, postProcess } from "../../src/server/search.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { originalSourceQuery, validateRefine } from "../../src/core/verify-plan.js";
import { selectVerificationCandidates } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";

const subject = "青松博物馆";
const day = "2022年2月24日";
const text = day + " " + subject + "正式开放";
const query = subject + " 正式开放 日期 " + day;
const anchors = [{ kind: "year", quote: day }, { kind: "entity", quote: subject }];
const claim = { text, kind: "time", t: 1, query, context: { entity: subject }, plan: { query, anchors } };
const report = { title: "文化场馆回顾", url: "https://www.news.cn/example", snippet: "2022年2月24日，青松博物馆正式向公众开放。" };

test("事件日期补查允许只查年份，不能替换日期、丢失对象或影响统计查询", () => {
  const check = (q, kind = "time") => validateRefine({ action: "search", query: q }, { kind, anchors, seenQueries: [query] });
  const shorter = subject + " 2022年 开馆时间";
  assert.equal(check(shorter).action, "search");
  assert.equal(check(shorter, "number").reason, "lost_anchor");
  for (const q of [subject + " 2023年 开馆时间", "2022年 开馆时间", subject + " 2022年3月15日"]) {
    assert.equal(check(q).action, "stop");
  }
  assert.equal(originalSourceQuery(query, claim), subject + " 正式开放 日期 2022年 时间线");
  assert.equal(anchors[0].quote, day);
});

test("常规结果排满后仍可发现后排报道，保留原席位且同源不重复", () => {
  const regular = Array.from({ length: 8 }, (_, i) => ({
    title: subject + "消息", snippet: "场馆信息", url: "https://example.org/" + i,
  }));
  const rows = [...regular, report, { ...report, url: "https://www.news.cn/example2" }];
  const p = postProcess(rows, query, { includeAlternatives: true });
  assert.deepEqual(p.results, postProcess(rows, query).results);
  const chosen = selectVerificationCandidates(p.results, p.alternatives, claim, factSourceCatalog);
  assert.equal(chosen.judged.length, 1);
  assert.deepEqual(chosen.extra, [report.url]);
  assert.ok(chosen.leads.length);
  assert.equal(chosen.leads[0].url, undefined);
});

test("三档只提供追溯线索，补查零整词命中的报道可送判，日期仍须逐条对应", async (t) => {
  for (const [quote, expected] of [[report.snippet, "weak_support"], [report.snippet.replace(day, "2022年2月25日"), "undetermined"],
    [report.snippet.replace(day, "2022年"), "undetermined"]]) {
    const store = createStore({ file: ":memory:" });
    t.after(() => store.close());
    store.upsertItem({ content_id: "demo", title: text, origin: "synthetic", topics: [{ t: "news", w: 1 }],
      value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
    store.upsertSegments("demo", [{ t: 1, text }]);
    const requests = [];
    const search = createVerificationSearch({
      primary: { apiKey: "primary" }, supplement: { apiKey: "secondary" }, minIntervalMs: 0,
      async fetchImpl(url) {
        if (url.includes("deepseek")) return Response.json({ results: [{ ...report, snippet: quote }] });
        return Response.json({ webPages: { value: [{ name: subject, url: "https://example.org/notes", summary: "线索来自开馆年表" }] } });
      },
    });
    const ai = createAI({ apiKey: "synthetic", fetchImpl: async (_url, init) => {
      const data = JSON.parse(JSON.parse(init.body).messages[1].content);
      requests.push(data);
      const result = data.gap ? { action: "search", query: subject + "开馆 2022-02" }
        : { stances: [{ source_id: "s1", subject, quote: data.sources[0].snippet, stance: "support" }] };
      return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
    } });
    const verifier = createVerifier({ store, search, strategy: "agent", ai: {
      ...ai, planVerification: async () => ({ claims: [claim] }),
    } });
    await verifier.run("demo", { trigger: "manual" });
    const [v] = store.getVerifications("demo");
    assert.equal(requests[0].leads[0].snippet, "线索来自开馆年表");
    assert.equal(requests[0].sources.length, 0);
    assert.equal(requests[1].sources.length, 1);
    assert.equal(v.search_notes.search_runs[1].results, 0);
    assert.deepEqual(v.search_notes.additional_sources, [report.url]);
    assert.equal(v.assessment, expected, JSON.stringify(v.assessment_sources));
  }
});
