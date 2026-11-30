import assert from "node:assert/strict";
import { automaticDecision } from "../../../../../src/features/perspectives/automatic.js";
import { selectSources } from "../../../../../src/features/perspectives/core.js";
import { validateContext, validateEvents } from "../../../../../src/features/perspectives/events.js";
import { createPerspectives } from "../../../../../src/features/perspectives/service.js";
import { registrableDomain } from "../../../../../src/core/sources.js";
import { createSearch } from "../../../../../src/server/search.js";
import { createStore } from "../../../../../src/server/store.js";
import { NOW } from "../../../pilot-fixture.mjs";
import { caseOf } from "../../../reuse.mjs";

const entity = "澄川电器";
const x1 = "澄川电器宣布在上海召回 X1 型电池";
const x2 = "澄川电器另行在北京召回 X2 型电池";
const title = x1 + "，" + x2;
const eventInput = { title, desc: "", passages: [] };
const candidate = (quote, qualifiers) => ({
  entity, kind: "event", anchors: [{ from: "title", quote }], qualifiers,
  queries: [entity + " " + qualifiers.join(" ") + " 经过", entity + " " + qualifiers.join(" ") + " 回应"],
});
const x1Candidate = candidate(x1, ["上海", "X1"]);
const x2Candidate = candidate(x2, ["北京", "X2"]);
const x1Source = {
  title: "澄川电器发布上海 X1 电池召回安排",
  snippet: "澄川电器称上海消费者可把 X1 型电池交回登记点。",
  url: "https://news.cn/z-recall",
};
const x2Source = {
  title: "澄川电器发布北京 X2 电池召回安排",
  snippet: "澄川电器称北京消费者可把 X2 型电池交回登记点。",
  url: "https://news.cn/x2-recall",
};
const response = (source) => ({
  kind: "response", status: "party_statement", matched_event: true,
  evidence: [{ source_id: source.source_id, quote: source.snippet }],
});
const fetched = (results) => ({ ok: true, results, notes: { requests: 1, fetched_at: NOW } });

const bochaResponse = (results) => Response.json({
  code: 200,
  data: {
    webPages: {
      value: results.map(({ title, url, snippet }) => ({ name: title, url, summary: snippet })),
    },
  },
});

function mockBocha(fetchImpl) {
  return createSearch({ provider: "bocha", apiKey: "test-key", minIntervalMs: 0, now: () => NOW, fetchImpl });
}

async function withService(check, { extract, search, expert, limits } = {}) {
  const store = createStore({ file: ":memory:" });
  const queries = [];
  const service = createPerspectives({
    store, now: () => NOW, limits,
    ai: {
      mode: "live",
      async perspective(stage, input) {
        if (stage === "extract") return { value: { events: extract?.() ?? [x1Candidate] } };
        if (stage === "assess") return { value: { context: input.sources.map(response) } };
        if (expert) return { value: expert(stage, input) };
        throw new Error("未预期的模型阶段 " + stage);
      },
    },
    search: {
      search(query, options) {
        queries.push(query);
        return search?.(query, queries.length, options) ?? fetched(
          query.includes("X2") ? [x2Source] : [x1Source]);
      },
    },
  });
  try {
    store.upsertItem({ content_id: "recall-video", title, origin: "synthetic" });
    const run = async (options = {}) => {
      service.start("recall-video", options);
      await service.wait("recall-video");
      return service.peek("recall-video");
    };
    return await check({ run, queries });
  } finally {
    service.reset();
    store.close();
  }
}

export const evidenceLossCases = [
  caseOf("PER-02-06", "FUN-06 同主体的两起独立召回都可被选中", () => {
    const events = validateEvents({ events: [x1Candidate, x2Candidate] }, eventInput);
    assert.deepEqual(events.map(({ qualifiers }) => qualifiers), [["上海", "X1"], ["北京", "X2"]],
      "同一主体的两组原文分别标明不同地区和型号");
  }),
  caseOf("PER-02-07", "FUN-06 选择第二事件时引文标点变化不丢失该事件", async () => {
    let round = 0;
    await withService(async ({ run, queries }) => {
      const first = await run();
      assert.deepEqual(first.event?.qualifiers, ["上海", "X1"], "默认展示第一起事件");
      const selected = first.events.find(({ qualifiers }) => qualifiers.includes("X2"));
      assert.ok(selected, "首轮候选包含北京 X2");
      const selectedRun = await run({ event_id: selected.id, force: true });
      assert.deepEqual(selectedRun.event?.qualifiers, ["北京", "X2"], "回选后仍分析选中的事件");
      assert.equal(selectedRun.context[0]?.text, x2Source.snippet, "资料须对应北京 X2");
      assert.ok(queries.slice(2).length > 0 && queries.slice(2).every((query) => query.includes("X2")));
    }, {
      extract: () => ++round === 1
        ? [{ ...x1Candidate, entity: "X1 型电池", queries: [] }, x2Candidate]
        : [{ ...x1Candidate, entity: "X1 型电池", queries: [] }, candidate("，" + x2, ["北京", "X2"])],
    });
  }),
  caseOf("PER-02-08", "BND-07 同站无关稿不能挤掉直接回应", async () => {
    const unrelated = { title: "澄川电器发布财报", snippet: "澄川电器披露季度营收。", url: "https://news.cn/a-quarterly" };
    for (const results of [[x1Source], [x1Source, unrelated]]) {
      await withService(async ({ run }) => {
        const result = await run();
        assert.deepEqual(result.context.map(({ text }) => text), [x1Source.snippet],
          "加入同站无关稿后，仍保留召回回应及其原句");
      }, { search: () => fetched(results) });
    }
  }),
  caseOf("PER-02-09", "BND-08 后续检索耗尽总时限时保留已返回的来源", async () => {
    await withService(async ({ run, queries }) => {
      const result = await run();
      assert.equal(queries.length, 2, "第一条检索已返回，第二条已发起");
      assert.ok(result.evidence.some(({ url }) => url === x1Source.url),
        "总时限到达后仍应能回看已返回的来源链接");
    }, {
      limits: { coreMs: 80 },
      search: (_query, call, { signal }) => call === 1 ? fetched([x1Source])
        : new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
    });
  }),
  caseOf("PER-02-10", "BND-07 同一回应的地名全称、简称和错地名对照", () => {
    const [event] = validateEvents({ events: [x1Candidate] }, eventInput);
    const options = [
      { place: "上海", expected: 1 },
      { place: "沪", expected: 0 },
      { place: "北京", expected: 0 },
    ];
    for (const { place, expected } of options) {
      const [source] = selectSources([{
        ...x1Source, title: "澄川电器回应 X1 电池召回",
        snippet: "澄川电器称在" + place + "的消费者可把 X1 型电池交回登记点。",
      }], { quote: x1, entity }, registrableDomain);
      const context = validateContext({ context: [response(source)] }, event, [source]);
      assert.equal(context.length, expected, "地名写法 " + place);
      for (const item of context) assert.equal(item.text, source.snippet);
    }
  }),
  caseOf("PER-02-11", "BND-07 上下文不足后对照关键短线索及 99／100 字边界", () => {
    const hint = x1;
    const decide = (chars, elapsed) => automaticDecision({
      previous: { attempts: [NOW], keys: ["old"], input_hash: "before", title_hash: "same" },
      observation: {
        chars: 60 + chars, keys: [{ key: "old", chars: 60 }, { key: "new", chars }],
        hasTitle: true, titleHash: "same",
      },
      inputHash: "after", watchedS: 30, foreground: true,
      latest: { eligibility: "needs_context", core_status: "done" }, now: NOW + elapsed,
    }).state;
    assert.equal(decide(hint.length, 125000), "waiting_new_material", "短但完整的事件线索仍受字数门槛限制");
    assert.equal(decide(99, 20000), "waiting_new_material");
    assert.equal(decide(100, 19999), "cooldown");
    assert.equal(decide(100, 20000), "ready");
  }),
  caseOf("PER-02-12", "FUN-06 复核漏一条事实时保留事件资料且不发布专业卡", async () => {
    for (const reviewed of [1, 2]) {
      await withService(async ({ run }) => {
        const result = await run({ with_expert: true, role_ids: ["engineering"] });
        assert.deepEqual(result.context.map(({ text }) => text), [x1Source.snippet]);
        assert.equal(result.expert_cards.length, reviewed === 2 ? 1 : 0, "逐项完整复核才可发布");
      }, {
        expert(stage, input) {
          if (stage === "experts") {
            const evidence = [{ source_id: input.sources[0].source_id, quote: x1Source.snippet }];
            return { cards: [{
              role_id: "engineering",
              facts: [{ text: "召回范围是 X1 型电池。", evidence }, { text: "可交回登记点。", evidence }],
              evaluation: { text: "评价履约需确认登记点实际可达。", basis_fact_indices: [0, 1] },
            }] };
          }
          assert.equal(stage, "review");
          return { reviews: [{
            role_id: "engineering", valid: true,
            facts: Array.from({ length: reviewed }, (_, index) => ({ index, result: "supported" })),
          }] };
        },
      });
    }
  }),
  caseOf("PER-02-13", "BND-07 博查混入格式无效网址时保留正常来源，无有效网址时降级", async () => {
    const invalidUrls = ["", "https://", "ftp://news.cn/recall", "https://stub:stub@news.cn/a-recall"];
    const invalid = invalidUrls.map((url) => ({ ...x1Source, url }));
    const scenarios = [
      { results: [...invalid, x1Source], expectedUrls: [x1Source.url], expectedText: [x1Source.snippet] },
      { results: invalid, expectedUrls: [], expectedText: [] },
    ];
    for (const { results, expectedUrls, expectedText } of scenarios) {
      const bocha = mockBocha(async () => bochaResponse(results));
      await withService(async ({ run }) => {
        const result = await run();
        assert.deepEqual(result.evidence.map(({ url }) => url), expectedUrls, "面板可引用的来源只含合规网址");
        assert.deepEqual(result.context.map(({ text }) => text), expectedText, "保留有效来源的原句");
        assert.equal(result.assessment, expectedUrls.length ? "event_context" : "insufficient_evidence");
      }, { search: (query, _call, options) => bocha.search(query, options) });
    }
  }),
  caseOf("PER-02-15", "BND-07 带用户名密码的同路径链接不能挤掉正常来源", async () => {
    const invalid = { ...x1Source, url: x1Source.url.replace("https://", "https://stub:stub@") };
    for (const results of [[x1Source, invalid], [invalid, x1Source]]) {
      const bocha = mockBocha(async () => bochaResponse(results));
      await withService(async ({ run }) => {
        const result = await run();
        assert.deepEqual(result.evidence.map(({ url }) => url), [x1Source.url],
          "正常来源能否保留与带凭据链接的排序无关");
        assert.deepEqual(result.context.map(({ text }) => text), [x1Source.snippet]);
      }, { search: (query, _call, options) => bocha.search(query, options) });
    }
  }),
  caseOf("PER-02-16", "BND-07 同路径不同文章 ID 分开保留，追踪参数副本合并", async () => {
    const notice = { ...x1Source, url: "https://news.cn/article?id=notice" };
    const trackingCopy = { ...notice, url: notice.url + "&utm_source=search" };
    const followup = {
      title: "澄川电器上海 X1 电池召回进展",
      snippet: "该公司在第二周新增两个 X1 电池登记点，服务范围包括上海近郊。",
      url: "https://news.cn/article?id=followup",
    };
    const bocha = mockBocha(async () => bochaResponse([notice, trackingCopy, followup]));
    const result = await bocha.search("澄川电器 上海 X1");
    assert.deepEqual(result.results.map(({ url }) => url), [notice.url, followup.url],
      "公告与后续报道分别保留，公告的追踪副本只留一份");
  }),
  caseOf("PER-02-17", "BND-07 只有格式破损链接的空结果不妨碍同查询恢复", async () => {
    let calls = 0;
    const bocha = mockBocha(async () => bochaResponse(++calls === 1
      ? [{ ...x1Source, url: "https://" }, { ...x1Source, url: "//news.cn/recall" }]
      : [x1Source]));
    const query = "澄川电器 上海 X1";
    const empty = await bocha.search(query);
    assert.equal(empty.ok, true, "博查成功返回，条目在本地被过滤");
    assert.deepEqual(empty.results, []);

    const recovered = await bocha.search(query);
    assert.equal(recovered.notes.from_cache, false, "首轮无可用条目，不复用空结果");
    assert.deepEqual(recovered.results.map(({ url }) => url), [x1Source.url]);

    const cached = await bocha.search(query);
    assert.equal(cached.notes.from_cache, true);
    assert.equal(calls, 2, "恢复后的结果进入缓存");
  }),
  caseOf("PER-02-18", "BND-07 格式合法的来源可展示，当前分析阶段不访问发布站", async () => {
    const scenarios = [
      { path: "missing", publisherReply: () => new Response(null, { status: 404 }) },
      { path: "removed", publisherReply: () => new Response(null, { status: 410 }) },
      { path: "moved", publisherReply: () => Response.redirect("https://news.cn/", 302) },
    ];
    for (const { path, publisherReply } of scenarios) {
      const article = { ...x1Source, url: "https://news.cn/" + path };
      const requests = [];
      const bocha = mockBocha(async (url) => {
        requests.push(String(url));
        return new URL(url).hostname === "news.cn" ? publisherReply() : bochaResponse([article]);
      });
      await withService(async ({ run }) => {
        const result = await run();
        assert.deepEqual(result.evidence.map(({ url }) => url), [article.url]);
        assert.ok(requests.length > 0 && requests.every((url) => new URL(url).hostname === "api.bocha.cn"),
          "格式检查不代表已请求发布站，也不代表链接可打开");
      }, { search: (query, _call, options) => bocha.search(query, options) });
    }
  }),
  caseOf("PER-02-19", "BND-08 博查接口返回 404 时保留另一条查询的有效资料", async () => {
    let calls = 0;
    const bocha = mockBocha(async () => ++calls === 1
      ? new Response(null, { status: 404 })
      : bochaResponse([x1Source]));
    await withService(async ({ run }) => {
      const result = await run();
      assert.equal(result.coverage.search_complete, false, "标记本轮检索不完整");
      assert.deepEqual(result.context.map(({ text }) => text), [x1Source.snippet]);
      assert.deepEqual(result.evidence.map(({ url }) => url), [x1Source.url]);
    }, { search: (query, _call, options) => bocha.search(query, options) });
  }),
];
