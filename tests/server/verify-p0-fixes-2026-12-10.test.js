// 2026-12-10 v2 评测 P0 修复回归单测：
// 1) 裁断上下文无主语裸断言拦截（subject_unanchored）
// 2) 增减方向反转反驳放行（polarityConflict）
// 3) 正文补查链路四重断路修复（sourceOnTopic / keywords+中文数字+小数点边界 / tier1 同站不同文 / 空壳页顺延择优）
import test from "node:test";
import assert from "node:assert/strict";
import {
  bindQuote, extractLocatorKeywords, extractLocatorNumbers, isBareUnanchoredClaim, polarityConflict,
} from "../../src/core/claim-context.js";
import { locateParagraphs } from "../../src/core/page-text.js";
import { selectFactSources } from "../../src/core/fact-sources.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";
import { createAI, validateStances } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { canonicalizeUrl, contentIdFor } from "../../src/server/app.js";

test("P0-1：裁断上下文无主语裸断言禁止借用来源主语升级，正常有主语或有标题断言不受影响", () => {
  const cases = [
    {
      claimText: "二零二二年十一月",
      context: { entity: null, title: null, qualifiers: ["往前追的话 这几个词头是国际上先定下来的"], neighbours: ["往前追的话 这几个词头是国际上先定下来的", "名字定了以后 教材和论文里就用这套中文译名"] },
      subject: "第27届国际计量大会",
      quote: "2022年11月,第27届国际计量大会通过决议,引入4个SI新词头ronna、ronto、quetta、quecto",
    },
    {
      claimText: "比上个月上升了零点一个百分点",
      context: { entity: null, title: null, qualifiers: ["这个月的调查结果刚出来", "分项里面生产指数是五十点五"], neighbours: ["这个月的调查结果刚出来", "分项里面生产指数是五十点五"] },
      subject: "制造业采购经理指数(PMI)",
      quote: "11月份,制造业采购经理指数(PMI)为49.4%,比上月上升0.1个百分点。",
    },
    {
      claimText: "同比是百分之五点七",
      context: { entity: null, title: null, qualifiers: ["再回头说整体这个数"], neighbours: ["再回头说整体这个数", "这个分化在月度数据里常被一句话带过"] },
      subject: "全国工业生产者出厂价格",
      quote: "2026年10月份,全国工业生产者出厂价格同比上涨5.7%,环比上涨0.7%。",
    },
    {
      claimText: "第六百七十八次",
      context: { entity: null, title: null, qualifiers: ["新闻稿最后一句就是这个数"], neighbours: ["新闻稿最后一句就是这个数", "这发卫星的轨道高度是五百公里"] },
      subject: "长征系列运载火箭",
      quote: "此次任务是长征系列运载火箭的第678次飞行。",
    },
  ];
  for (const c of cases) {
    assert.equal(isBareUnanchoredClaim(c.claimText), true, c.claimText);
    const [res] = validateStances(
      [{ source_id: "s1", stance: "support", quote: c.quote, subject: c.subject }],
      [{ source_id: "s1", title: c.subject, snippet: c.quote }],
      { claimText: c.claimText, claimContext: c.context },
    );
    assert.equal(res.stance, "irrelevant", c.claimText);
    assert.equal(res.downgraded, "subject_unanchored", c.claimText);
  }

  // 有明确标题锚定主语的短断言仍可正常支持
  const [anchored] = validateStances(
    [{ source_id: "s1", stance: "support", quote: "11月份,制造业采购经理指数(PMI)为49.4%,比上月上升0.1个百分点。", subject: "制造业采购经理指数(PMI)" }],
    [{ source_id: "s1", title: "11月制造业采购经理指数公布", snippet: "11月份,制造业采购经理指数(PMI)为49.4%,比上月上升0.1个百分点。" }],
    { claimText: "比上个月上升了零点一个百分点", claimContext: { entity: null, title: "11月制造业采购经理指数解读", neighbours: [] } },
  );
  assert.equal(anchored.stance, "support");
  assert.equal(isBareUnanchoredClaim("营业收入利润率是百分之五点六八"), false);
});

test("P0-3：金额/绝对值相同但增减方向相反时，bindQuote 确认数值方向反驳而不降级为 scope_unknown", () => {
  const pair1 = bindQuote({
    quote: "1-10月,全国一般公共预算收入195671亿元,同比增长4.9%。",
    subject: "全国一般公共预算收入",
    anchors: [],
    claimText: "全国一般公共预算收入195671亿元，同比下降4.9%",
    title: "财政部公布1-10月财政收支",
    evidence: "1-10月,全国一般公共预算收入195671亿元,同比增长4.9%。",
    materials: ["1-10月,全国一般公共预算收入195671亿元,同比增长4.9%。"],
    stance: "contradict",
    diff: "number",
  });
  assert.equal(pair1.ok, true);

  const pair2 = bindQuote({
    quote: "第二产业投资142333亿元,下降3.6%",
    subject: "第二产业投资",
    anchors: [],
    claimText: "第二产业投资142333亿元，同比增长3.6%",
    title: "1-10月份全国固定资产投资",
    evidence: "第二产业投资142333亿元,下降3.6%",
    materials: ["第二产业投资142333亿元,下降3.6%"],
    stance: "contradict",
    diff: "number",
  });
  assert.equal(pair2.ok, true);

  // 同向同值（非冲突）仍应拦截，不能放行误反驳
  assert.equal(polarityConflict({
    quote: "1-10月,全国一般公共预算收入195671亿元,同比增长4.9%。",
    value: { number: "4.9", unit: "%" },
    claimText: "全国一般公共预算收入195671亿元，同比增长4.9%",
  }), false);
});

test("P0-2：正文补查主题相关性、关键词与小数点边界定位及摘要去重", () => {
  // 1) 无锚点且摘要截断缺分项指标词时，凭标题/查询主题词仍判定 relevant=true 并保留 missing
  const [st] = validateStances(
    [{ source_id: "s1", stance: "irrelevant", missing: "number" }],
    [{ source_id: "s1", title: "11月官方制造业PMI为49.4%", snippet: "国家统计局发布11月份中国采购经理指数，制造业采购经理指数为49.4%。" }],
    {
      claimText: "新订单指数的权数是三成",
      claimContext: { entity: null, title: "十一月采购经理指数里的权重怎么分", neighbours: [] },
      claimQuery: "2026年11月 制造业采购经理指数 PMI",
    },
  );
  assert.equal(st.relevant, true);
  assert.equal(st.missing, "number");

  // 2) 中文数词转换与关键词提取
  assert.ok(extractLocatorNumbers("新订单指数的权数是三成").includes("30"));
  assert.ok(extractLocatorNumbers("新订单指数的权数是四分之一").includes("25"));
  assert.ok(extractLocatorNumbers("从遥二失利到遥三发射成功 中间隔了九百零八天").includes("908"));
  assert.ok(extractLocatorKeywords("像素密度是344ppi").includes("ppi"));
  assert.ok(extractLocatorKeywords("资产总计189.10万亿元").includes("资产总计"));

  // 3) 假断言 12 吨不得因 12.2 米的小数部分误定位，应精准命中含“芯二级+真空推力”的段落
  const paras = [
    { index: 0, text: "芯一级直径5米、芯二级直径5米、助推器直径3.35米，整流罩直径5.2米、长约12.2米。" },
    { index: 1, text: "芯二级配置真空推力8.83吨的YF-75D新型膨胀循环氢氧发动机。" },
  ];
  const loc = locateParagraphs(paras, {
    numbers: extractLocatorNumbers("芯二级的真空推力是12吨"),
    keywords: extractLocatorKeywords("芯二级的真空推力是12吨"),
  });
  const top = [...loc].sort((a, b) => b.score - a.score)[0];
  assert.equal(top.index, 1, "得分最高段应为含真空推力 8.83 吨的段落，而非因 12.2 误命中 12 的段落");
  assert.ok(!loc.find((x) => x.index === 0)?.reasons.some((r) => r.startsWith("number:")), "整数 12 不得匹配小数 12.2");

  // 4) excludeText 对已被摘要高度覆盖的段落做软降权，优先选中摘要外新增正文段落
  const dedup = locateParagraphs(
    [
      { index: 0, text: "11月份，制造业采购经理指数为49.4%，比上月上升0.1个百分点。" },
      { index: 1, text: "5个分类指数及其权数包括：新订单指数，权数为30%；生产指数，权数为25%。" },
    ],
    {
      numbers: ["30"],
      keywords: ["新订单指数", "权数"],
      excludeText: "11月份,制造业采购经理指数为49.4%,比上月上升0.1个百分点。",
    },
  );
  assert.equal(dedup[0].index, 1);
  assert.ok(!dedup[0].reasons.includes("covered_by_snippet"));
});

test("P0-2：selectFactSources 保持 1 组 1 代表并把 tier 1 官方同站低相似度文档收入 alternates 供正文补查择优", () => {
  const claim = { text: "芯二级的真空推力是12吨", context: { title: "长征五号的两个细节参数" } };
  const docA = {
    url: "https://www.cnsa.gov.cn/n6758824/n6759008/n6759011/c6794064/content.html",
    title: "长征五号(CZ-5)",
    snippet: "长征五号运载火箭是捆绑四个助推器的两级半构型火箭，起飞重量854.5吨，起飞推力1062吨，2016年11月3日首飞成功。",
  };
  const docB = {
    url: "https://www.cnsa.gov.cn/n6758968/n6758973/c6808556/content.html",
    title: "“数”说长五：5米腰身“灵活胖子”飞天的背后",
    snippet: "芯一级直径5米、芯二级直径5米、助推器直径3.35米，整流罩直径5.2米、长约12.2米，自身结构重量约占10%。",
  };
  const sel = selectFactSources([docA, docB], claim, factSourceCatalog);
  assert.equal(sel.judged.length, 1, "摘要送判阶段仍保持 1 组 1 代表");
  assert.equal(sel.alternates.length, 1, "同官网低相似度另一文档应保留在 alternates 供正文补查择优");
  assert.equal(sel.alternates[0].representative_url, sel.judged[0].url);
});

test("P0-2：fetchBodyForClaim 遇到 0 段空壳页时自动顺延尝试下一候选页，成功产出正文证据", async () => {
  const T0 = Date.parse("2026-12-10T08:00:00Z");
  const videoUrl = "https://www.bilibili.com/video/BVtestfallback/";
  const contentId = contentIdFor("bilibili", canonicalizeUrl(videoUrl));
  const store = createStore();
  store.upsertItem({
    content_id: contentId, platform: "bilibili", canonical_key: canonicalizeUrl(videoUrl), url: videoUrl,
    title: "十一月采购经理指数里的权重怎么分", origin: "synthetic",
    topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" }, comments: [], duration_s: 300,
  });
  const claim = {
    text: "新订单指数的权数是三成",
    kind: "number", t: 5, query: "2026年11月 制造业采购经理指数 PMI",
    context: { entity: null, qualifiers: [], title: "十一月采购经理指数里的权重怎么分", lines: [] },
  };
  store.upsertSegments(contentId, [{ t: 5, text: claim.text }]);

  const urlEmpty = "https://www.cls.cn/detail/2547634";
  const urlFull = "https://finance.eastmoney.com/a/202611303942616943.html";
  const results = [
    { title: "11月份中国制造业采购经理指数为49.4%", url: urlEmpty, snippet: "财联社11月30日讯，国家统计局发布11月份中国采购经理指数，制造业PMI为49.4%。", site: "cls.cn", published_at: "2026-11-30" },
    { title: "国家统计局：11月官方制造业PMI为49.4%", url: urlFull, snippet: "国家统计局发布11月份中国采购经理指数运行情况，制造业采购经理指数为49.4%。", site: "eastmoney.com", published_at: "2026-11-30" },
  ];
  const bodyQuote = "具体包括：新订单指数，权数为30%；生产指数，权数为25%";
  const fetchImpl = async (_, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    const hasBody = payload.sources.some((s) => typeof s.paragraph === "string");
    const body = hasBody
      ? { stances: [{ source_id: payload.sources[0].source_id, stance: "support", subject: "新订单指数", quote: bodyQuote }] }
      : { stances: payload.sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", missing: null })) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }) };
  };
  const ai = createAI({ apiKey: "test-only", fetchImpl, now: () => T0 });
  ai.extractClaims = async () => ({ claims: [claim], degraded: false });

  const readUrls = [];
  const pageReader = {
    read: async (url) => {
      readUrls.push(url);
      if (url === urlEmpty) return { ok: true, url, final_url: url, paragraphs: [], fetched_at: T0, elapsed_ms: 5 };
      return {
        ok: true, url, final_url: url, fetched_at: T0, elapsed_ms: 8,
        paragraphs: [
          { index: 0, text: "国家统计局发布11月份中国采购经理指数运行情况。" },
          { index: 1, text: "制造业PMI是由5个扩散指数加权计算而成。" + bodyQuote + "。" },
        ],
      };
    },
  };
  const search = {
    provider: "fake", mode: "live", providerNames: ["fake"],
    status: () => ({ mode: "live", provider: "fake", reason: null, budget: {} }),
    search: async (q) => ({ ok: true, provider: "fake", mode: "live", query: q, notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 }, results }),
  };

  const verifier = createVerifier({ store, ai, search, pageReader, now: () => T0 });
  const out = await verifier.run(contentId, { force: true, trigger: "manual" });
  assert.equal(out.last_round.status, "done");
  assert.deepEqual(readUrls, [urlEmpty, urlFull], "遇到 0 段空壳页后应顺延读取下一候选页");
  assert.equal(out.last_round.body_fetch.changed, 1);
  const stored = store.getVerifications(contentId)[0];
  assert.equal(stored.assessment, "weak_support");
  const hit = (stored.assessment_sources ?? stored.sources ?? []).find((s) => s.url === urlFull);
  assert.ok(hit, "应保留命中正文的来源记录");
  assert.equal(hit.stance, "support");
  assert.equal(hit.evidence, "web_body");
});
