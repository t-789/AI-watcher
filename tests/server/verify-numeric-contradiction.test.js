import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAI, stanceCacheKey, validateStances } from "../../src/server/ai.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { VERIFY } from "../../src/core/constants.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";

const tier2 = (group = "测试发布方") => ({ tier: 2, group, publisher: "测试发布方" });
const optionsOf = (claim) => ({
  claimText: claim.text,
  claimKind: claim.kind,
  claimContext: claim.context,
  anchors: claim.plan?.anchors ?? [],
  claimQuery: claim.query ?? "",
});

const N02_CLAIM = {
  text: "2023年中国出生人口为956万人，比2022年增加了52万人。",
  kind: "number",
  context: { entity: "中国出生人口", qualifiers: [], entity_aliases: { "中国出生人口": ["中国出生人口"] } },
  plan: { anchors: [{ quote: "2023年", kind: "year" }, { quote: "中国出生人口", kind: "entity" }, { quote: "2022年", kind: "year" }] },
};
const N02_SOURCE = {
  source_id: "s1",
  title: "中华人民共和国2023年国民经济和社会发展统计公报[1] - 人民日报 2024年03月01日 星期五",
  snippet: "# 中华人民共和国2023年国民经济和社会发展统计公报[1] 国家统计局 2024年2月29日 《 人民日报 》（ 2024年03月01日 第 10 版） 一、综合 年末全国人口[5]140967万人，比上年末减少208万人，其中城镇常住人口93267万人。全年出生人口902万人，出生率为6.39‰；死亡人口1110万人，死亡率为7.87‰，自然增长率为-1.48‰。（见表1）",
  url: "https://example.org/bulletin-2023",
  fact_source: tier2("人民日报／人民网"),
};

test("N02：模型判 irrelevant 时统计公报 902 万重定为数值反驳，聚合为 weak_contradict", () => {
  const [stance] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [N02_SOURCE], optionsOf(N02_CLAIM));
  assert.equal(stance.stance, "contradict");
  assert.equal(stance.diff, "number");
  assert.equal(stance.basis, "numeric_conflict");
  assert.equal(stance.relevant, true);
  assert.match(stance.quote, /全年出生人口902万人/);
  assert.equal(stance.downgraded, undefined);
  assert.equal(stance.prior_stance, undefined);
  assert.equal(stance.rejected_quote, undefined);
  assert.deepEqual(stance.scope.mismatched, []);
  const verdict = aggregateFactVerification({ claim: N02_CLAIM, judged: [{ ...N02_SOURCE, ...stance }], search: { ok: true }, judgeOk: true });
  assert.equal(verdict.assessment, "weak_contradict");
  assert.equal(verdict.assessment_counts.contradict.tier2, 1);
  assert.equal(verdict.assessment_sources[0].fact_vote, true);
  assert.equal(verdict.assessment_sources[0].basis, "numeric_conflict");
});

test("N02：模型原判 support 但因 956 万 vs 902 万被降级时，重定为数值反驳", () => {
  const [stance] = validateStances([{
    source_id: "s1", stance: "support", quote: "全年出生人口902万人，出生率为6.39‰", subject: "全年出生人口",
  }], [N02_SOURCE], optionsOf(N02_CLAIM));
  assert.equal(stance.stance, "contradict");
  assert.equal(stance.diff, "number");
  assert.equal(stance.basis, "numeric_conflict");
  assert.match(stance.quote, /902万/);
  const verdict = aggregateFactVerification({ claim: N02_CLAIM, judged: [{ ...N02_SOURCE, ...stance }], search: { ok: true }, judgeOk: true });
  assert.equal(verdict.assessment, "weak_contradict");
});

test("N04：繁体来源与美日/日美顺序归一后反驳 1100 公里，保留繁体原文引文", () => {
  const claim = {
    text: "2026年10月，日美在距中国台湾约1100公里的与那国岛部署反舰导弹。",
    kind: "event",
    context: { entity: "日美", qualifiers: [], entity_aliases: { "日美": ["日美"], "与那国岛": ["与那国岛"] } },
    plan: { anchors: [
      { quote: "2026年10月", kind: "year" }, { quote: "日美", kind: "entity" }, { quote: "与那国岛", kind: "entity" },
      { quote: "距中国台湾约1100公里", kind: "condition" }, { quote: "反舰导弹", kind: "model" },
    ] },
  };
  const source = {
    source_id: "s1",
    title: "距離台灣僅110公裡，美日要搞演習，專家：暴露武力介入台海企圖",
    snippet: "# 距離台灣僅110公裡，美日要搞演習，專家：暴露武力介入台海企圖 2026年10月09日10:22 | 來源：環球網222 【環球時報特約記者 晨陽 環球時報記者 馬俊】據美國海軍學會網站10月6日報道，美日計劃於10月下旬在日本開展“利劍”聯合軍演，其中將首次在距離台灣最近的與那國島演練部署海軍陸戰隊遠征艦船攔截系統（NMESIS）和25式岸基反艦導彈系統等遠程攻擊性武器。",
    url: "https://example.org/people-tw",
    fact_source: tier2("人民日报／人民网"),
  };
  const quote = "其中將首次在距離台灣最近的與那國島演練部署海軍陸戰隊遠征艦船攔截系統（NMESIS）和25式岸基反艦導彈系統等遠程攻擊性武器。";
  const [stance] = validateStances([{ source_id: "s1", stance: "contradict", quote, subject: "與那國島", diff: "number" }], [source], optionsOf(claim));
  assert.equal(stance.stance, "contradict");
  assert.equal(stance.diff, "number");
  assert.equal(stance.basis, "numeric_conflict");
  assert.equal(stance.quote, "距離台灣僅110公裡，美日要搞演習，專家：暴露武力介入台海企圖");
  assert.ok(source.title.includes(stance.quote));
  assert.equal(stance.subject, "与那国岛");
  assert.deepEqual(stance.scope.mismatched, []);
  const verdict = aggregateFactVerification({ claim, judged: [{ ...source, ...stance }], search: { ok: true }, judgeOk: true });
  assert.equal(verdict.assessment, "weak_contradict");
});

test("N08：欧盟/欧洲议会来源与援助借款↔贷款同义均重定为反驳，最终 strong_contradict", () => {
  const claim = {
    text: "俄乌战争爆发后，欧盟通过了一项9000亿欧元的援助借款方案。",
    kind: "event",
    context: { entity: "欧盟", qualifiers: [], entity_aliases: { "欧盟": ["欧盟"] } },
    plan: { anchors: [{ quote: "欧盟", kind: "entity" }, { quote: "俄乌战争爆发后", kind: "condition" }] },
  };
  const sources = [
    { source_id: "s1", title: "欧盟委员会公布对乌克兰900亿欧元贷款方案", snippet: "# 欧盟委员会公布对乌克兰900亿欧元贷款方案 2026-01-14 20:48来源： 央视新闻客户端 当地时间1月14日，欧盟委员会主席冯德莱恩举行联合新闻发布会。会上公布一项共计900亿欧元的贷款方案，以支持乌克兰2026年至2027年的资金需求。", url: "https://example.org/eu-1", fact_source: tier2("光明日报／光明网") },
    { source_id: "s2", title: "欧洲议会批准向乌克兰提供900亿欧元贷款方案", snippet: "# 欧洲议会批准向乌克兰提供900亿欧元贷款方案 2026-02-11 19:24:30 当地时间2月11日，欧洲议会议长梅措拉表示，欧洲议会当天表决通过了一项对乌克兰的财政援助方案，该方案准备在2026至2027年度向乌克兰提供900亿欧元的欧盟援助贷款。本月4日，欧盟各成员国就向乌克兰提供900亿欧元援助贷款方案的细节达成一致。", url: "https://example.org/eu-2", fact_source: tier2("中央广播电视总台") },
    { source_id: "s3", title: "欧盟批准向乌克兰提供900亿欧元贷款方案", snippet: "## 欧盟批准向乌克兰提供900亿欧元贷款方案 2026-04-23 20:25 来源：新华网 新华社布鲁塞尔4月23日电 欧洲理事会主席科斯塔23日在社交媒体上说，欧盟已正式批准向乌克兰提供900亿欧元贷款方案。", url: "https://example.org/eu-3", fact_source: tier2("中国经济网") },
  ];
  const raw = [
    { source_id: "s1", stance: "irrelevant" },
    { source_id: "s2", stance: "support", subject: "欧洲议会", quote: "欧洲议会当天表决通过了一项对乌克兰的财政援助方案，该方案准备在2026至2027年度向乌克兰提供900亿欧元的欧盟援助贷款" },
    { source_id: "s3", stance: "support", subject: "欧盟", quote: "欧盟已正式批准向乌克兰提供900亿欧元贷款方案" },
  ];
  const checked = validateStances(raw, sources, optionsOf(claim));
  for (const stance of checked) {
    assert.equal(stance.stance, "contradict");
    assert.equal(stance.diff, "number");
    assert.equal(stance.basis, "numeric_conflict");
    assert.match(stance.quote, /900亿欧元/);
  }
  assert.equal(checked[1].scope.components.region[0].state, "matched", "欧洲议会命中欧盟地域锚点");
  const judged = sources.map((source, index) => ({ ...source, ...checked[index] }));
  const verdict = aggregateFactVerification({ claim, judged, search: { ok: true }, judgeOk: true });
  assert.equal(verdict.assessment, "strong_contradict");
  assert.equal(verdict.assessment_counts.contradict.tier2, 3);
});

test("正文补查：冲突数字只在正文段落时带 evidence=web_body，并被 fetchBodyForClaim 保留", async (t) => {
  // 1) validateStances 直接输出 web_body
  const body = "一、综合 2023年全年出生人口902万人，出生率为6.39‰；死亡人口1110万人。";
  const bodySource = { source_id: "s1", title: "中华人民共和国2023年国民经济和社会发展统计公报", snippet: "全年出生人口数据已公布", body, fact_source: tier2("国家统计局") };
  const [stance] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [bodySource], optionsOf(N02_CLAIM));
  assert.equal(stance.stance, "contradict");
  assert.equal(stance.basis, "numeric_conflict");
  assert.equal(stance.evidence, "web_body");
  assert.ok(body.includes(stance.quote));
  assert.match(stance.quote, /902万/);

  // 2) 端到端：摘要无数字 → 正文补查 → 反驳票保留 web_body 并计票
  const store = createStore();
  t.after(() => store.close());
  const id = "numeric-body";
  const subject = "中国出生人口";
  const snippet = "全年出生人口数据已公布";
  const url = "https://www.stats.gov.cn/sj/zxfb/202501/t20250117_1234567.html";
  const now = () => Date.parse("2026-12-15T00:00:00Z");
  store.upsertItem({ content_id: id, canonical_key: id, platform: "bilibili", url: "https://www.bilibili.com/video/BVtestnumeric/", title: "人口数据", origin: "synthetic", topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" }, comments: [], duration_s: 300 });
  store.upsertSegments(id, [{ t: 5, text: N02_CLAIM.text }]);
  const ai = createAI({ apiKey: "test-only", now, fetchImpl: async (_, init) => {
    const payload = JSON.parse(init.body);
    const content = JSON.parse(payload.messages[1].content);
    const sources = content.sources ?? [];
    const stances = sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant" }));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ stances }) } }] }) };
  } });
  ai.extractClaims = async () => ({ claims: [{ text: N02_CLAIM.text, kind: "number", query: subject, t: 5, context: { entity: subject, qualifiers: [] } }], degraded: false });
  const search = { provider: "fake", mode: "live", providerNames: ["fake"], search: async () => ({ ok: true, results: [{ url, title: "中华人民共和国2023年国民经济和社会发展统计公报", snippet, site: "stats.gov.cn" }], notes: { requests: 1, dropped: {}, fetched_at: now() } }) };
  const pageReader = { read: async () => ({ ok: true, url, paragraphs: [{ index: 0, text: body }] }) };
  const out = await createVerifier({ store, ai, search, pageReader, now }).run(id, { force: true, trigger: "manual" });
  assert.equal(out.last_round.body_fetch.changed, 1);
  const [result] = store.getVerifications(id);
  const [source] = result.assessment_sources;
  assert.equal(source.evidence, "web_body");
  assert.equal(source.basis, "numeric_conflict");
  assert.equal(source.stance, "contradict");
  assert.equal(source.fact_vote, true);
  assert.equal(source.fact_exclusion, undefined);
  assert.equal(result.assessment, "strong_contradict");
});

test("门禁：Tier 3/缺失 fact_source、jevRescue、focus_year 不符不升级", () => {
  const claim = {
    text: "欧盟通过了一项9000亿欧元的援助借款方案。", kind: "event",
    context: { entity: "欧盟", qualifiers: [] },
    plan: { anchors: [{ quote: "欧盟", kind: "entity" }] },
  };
  const base = { source_id: "s1", title: "欧盟批准向乌克兰提供900亿欧元贷款方案", snippet: "欧盟批准向乌克兰提供900亿欧元贷款方案。", url: "https://example.org/eu" };
  const [tier3] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [{ ...base, fact_source: { tier: 3, group: "参考" } }], optionsOf(claim));
  assert.equal(tier3.stance, "irrelevant");
  const [noFact] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [base], optionsOf(claim));
  assert.equal(noFact.stance, "irrelevant");
  const [jev] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [{ ...base, fact_source: tier2() }], { ...optionsOf(claim), jevRescue: { kind: "semantic" } });
  assert.equal(jev.stance, "irrelevant");
  const focusClaim = { ...N02_CLAIM, context: { ...N02_CLAIM.context, focus_year: "2025年" } };
  const [focus] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [N02_SOURCE], optionsOf(focusClaim));
  assert.equal(focus.stance, "irrelevant");
});

test("防误报回归：同值、不同年份、分项、近似值、同族型号不升级为反驳", () => {
  const same = { ...N02_SOURCE, source_id: "s1", title: "中国2023年出生人口统计公报", snippet: "全年出生人口902万人" };
  const [sameStance] = validateStances([{ source_id: "s1", stance: "support", quote: "全年出生人口902万人", subject: "出生人口" }], [same], optionsOf({ ...N02_CLAIM, text: "2023年中国出生人口为902万人，比2022年增加了52万人。" }));
  assert.equal(sameStance.stance, "support");
  const [wrongYear] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [N02_SOURCE], optionsOf({ ...N02_CLAIM, text: "2024年中国出生人口为954万人" }));
  assert.notEqual(wrongYear.stance, "contradict");
  const itemClaim = { text: "欧盟通过9000亿欧元援助贷款方案", kind: "event", context: { entity: "欧盟", qualifiers: [] }, plan: { anchors: [{ quote: "欧盟", kind: "entity" }] } };
  const itemSource = { source_id: "s1", title: "欧盟援助贷款方案", snippet: "欧盟援助贷款方案中，其中300亿欧元用于乌克兰重建。", url: "https://example.org/item", fact_source: tier2() };
  const [item] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [itemSource], optionsOf(itemClaim));
  assert.notEqual(item.stance, "contradict");
  const [approx] = validateStances([{ source_id: "s1", stance: "support", quote: "全年出生人口980万人", subject: "出生人口" }], [{ source_id: "s1", title: "2023年统计公报", snippet: "全年出生人口980万人", url: "https://example.org/approx", fact_source: tier2() }], optionsOf({ ...N02_CLAIM, text: "2023年中国出生人口约1000万人" }));
  assert.notEqual(approx.stance, "contradict");
  const phoneClaim = { text: "iPhone 16 的电池容量为5000mAh", kind: "number", context: { entity: "iPhone 16", qualifiers: [] }, plan: { anchors: [{ quote: "iPhone 16", kind: "entity" }] } };
  const phoneSource = { source_id: "s1", title: "iPhone 16 Pro 电池容量6000mAh", snippet: "iPhone 16 Pro 电池容量6000mAh", url: "https://example.org/phone", fact_source: tier2() };
  const [phone] = validateStances([{ source_id: "s1", stance: "irrelevant" }], [phoneSource], optionsOf(phoneClaim));
  assert.notEqual(phone.stance, "contradict");
});

test("factExclusion：basis=numeric_conflict 的同日事件不被 event_date_mismatch 清票", () => {
  const claim = { text: "2024年5月1日，甲公司发布新品", kind: "event", context: { entity: "甲公司", qualifiers: [] }, plan: { anchors: [{ quote: "甲公司", kind: "entity" }] } };
  const source = {
    source_id: "s1", title: "甲公司发布新品", quote: "2024年5月1日，甲公司发布新品，售价100元",
    stance: "contradict", diff: "number", basis: "numeric_conflict", tier: 1,
    fact_source: { tier: 1, group: "甲公司" }, url: "https://example.org/event", subject: "甲公司", relevant: true,
  };
  const withBasis = aggregateFactVerification({ claim, judged: [source], search: { ok: true }, judgeOk: true });
  assert.equal(withBasis.assessment, "strong_contradict");
  const { basis, ...withoutBasis } = source;
  const plain = aggregateFactVerification({ claim, judged: [withoutBasis], search: { ok: true }, judgeOk: true });
  assert.equal(plain.assessment, "undetermined");
});

test("版本与缓存：STANCE_PROMPT_VERSION=v40、sourcePolicyVersion=2026-12-19a，缓存键绑定正文摘要", () => {
  const src = readFileSync(new URL("../../src/server/ai.js", import.meta.url), "utf8");
  assert.match(src, /const STANCE_PROMPT_VERSION = "v40";/);
  assert.equal(VERIFY.sourcePolicyVersion, "2026-12-19a");
  const claim = { text: N02_CLAIM.text, kind: "number", context: N02_CLAIM.context };
  const a = stanceCacheKey(claim, [{ source_id: "s1", title: "t", snippet: "s", body: "正文一" }]);
  const b = stanceCacheKey(claim, [{ source_id: "s1", title: "t", snippet: "s", body: "正文二" }]);
  assert.notEqual(a, b);
  assert.equal(a, stanceCacheKey(claim, [{ source_id: "s1", title: "t", snippet: "s", body: "正文一" }]));
});
