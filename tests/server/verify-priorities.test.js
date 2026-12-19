import test from "node:test";
import assert from "node:assert/strict";
import { claimValues } from "../../src/core/claim-context.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";
import { createAI, validateStances } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";

function review(text, subject, quote, { stance = "support", anchors = [], title = "", context = {}, copies = 1 } = {}) {
  const claim = { text, kind: "number", context };
  const sources = Array.from({ length: copies }, (_, i) => ({
    source_id: "s" + i, url: "https://example.org/" + i, tier: 2, title, snippet: quote,
    fact_source: { tier: copies === 1 ? 1 : 2, group: "同一原件", publisher: "发布方" },
  }));
  const raw = sources.map(({ source_id }) => ({ source_id, stance, subject, quote, diff: "number" }));
  const checked = validateStances(raw, sources, { claimText: text, claimContext: context, anchors });
  return aggregateFactVerification({ claim, judged: sources.map((s, i) => ({ ...s, ...checked[i] })) });
}

test("品牌与型号由原话和来源各自确认，同一份原件不重复投票", () => {
  const text = "mini max这次用的M4模型啊 是一个3万亿参数级别的超大模型";
  const anchors = [{ kind: "entity", quote: "MiniMax" }, { kind: "condition", quote: "M4" }];
  for (const subject of ["M4", "MiniMax M4"]) {
    const out = review(text, subject, "MiniMax M4 总参数 2.74 万亿", { anchors, copies: 2 });
    assert.equal(out.assessment, "weak_support");
    assert.deepEqual(out.assessment_sources.map((s) => s.fact_vote), [true, false]);
    assert.equal(out.assessment_sources[1].fact_exclusion, "same_origin");
  }
  assert.equal(review(text, "M4", "M4 总参数 3T 级", { title: "MiniMax M4 技术说明", anchors }).assessment, "strong_support");
  for (const quote of ["M4 总参数3万亿", "苹果 M4 总参数3万亿", "MiniMax M4 激活参数3万亿",
    "MiniMax M4 总参数3万", "MiniMax M4 总参数1.2万亿", "MiniMax M4 Pro 总参数3万亿", "MiniMax M5 总参数3万亿"]) {
    assert.equal(review(text, "M4", quote, { anchors }).assessment, "undetermined", quote);
  }
  for (const quote of ["MiniMax M4 总参数2.74万亿", "MiniMax M4 总参数3T级", "MiniMax M4 总参数3万"]) {
    assert.equal(review("MiniMax M4总参数恰好是3万亿", "M4", quote, { anchors }).assessment, "undetermined", quote);
  }
  for (const quote of ["MiniMax M4 与苹果 M4 总参数3万亿", "苹果 M4 总参数3万亿", "MiniMax M4 与 M5 总参数3万亿"]) {
    assert.equal(review(text, "M4", quote, { title: "MiniMax M4 参数", anchors }).assessment, "undetermined");
  }
  assert.equal(review("MiniMax 发布模型，其他公司的 M4 总参数3万亿", "M4", "MiniMax M4 总参数3万亿", { anchors }).assessment, "undetermined");
});

test("中文和阿拉伯数字共用精度、指标和方向，其他指标不能制造反驳", () => {
  assert.deepEqual(claimValues("总参数二点七四万亿")[0], { number: "2.74", unit: "万亿", raw: "二点七四万亿" });
  for (const value of ["三十五亿元", "35亿元"]) {
    const text = "营业收入为" + value;
    // 2026-12-19 数值冲突升级：同主体、同非空指标、同量纲的明确数值冲突由确定性代码重定为反驳票。
    assert.equal(review(text, "营业收入", "营业收入为42亿元").assessment, "strong_contradict");
    assert.equal(review(text, "营业收入", "营业收入为35亿元，净利润为12亿元", { stance: "contradict" }).assessment, "undetermined");
  }
  for (const value of ["百分之四点九", "4.9%"]) {
    const text = "营业收入增长" + value;
    assert.equal(review(text, "营业收入", "营业收入增长4.9%").assessment, "strong_support");
    assert.equal(review(text, "营业收入", "营业收入下降4.9%").assessment, "undetermined");
    assert.equal(review(text, "营业收入", "营业收入增长8.2%").assessment, "undetermined");
    assert.equal(review(text, "营业收入", "营业收入下降4.9%", { stance: "contradict" }).assessment, "strong_contradict");
    assert.equal(review(text, "营业收入", "营业收入增长4.9%，净利润下降4.9%", { stance: "contradict" }).assessment, "undetermined");
    assert.equal(review(text, null, "营业收入增长4.9%").assessment, "undetermined");
  }
  assert.equal(review("营业收入同比增长4.9%", "营业收入", "营业收入环比增长4.9%").assessment, "undetermined");
  assert.equal(review("观测位置距地球约一百五十万公里", "望远镜", "望远镜已累计飞行约160万公里", { stance: "contradict" }).assessment, "undetermined");
});

test("复合规格、统计口径和短句必须有对应证据", () => {
  const text = "星云 X7 视频播放最长可达34小时，电池容量是三千四百毫安时";
  const quote = "星云 X7 视频播放最长可达34小时";
  const partial = review(text, "星云 X7", quote);
  assert.equal(partial.assessment_sources[0].fact_exclusion, "partial_coverage");
  assert.equal(review(text, "星云 X7", quote + "，电池容量3400mAh").assessment, "strong_support");
  assert.equal(review("星云 X7 电池容量3400毫安时", "星云 X7", "星云 X7 电池容量5000毫安时").assessment, "undetermined");
  assert.equal(review("全年平均全国就业人员为73439万人", "全国就业人员", "全国就业人员73439万人").assessment, "undetermined");
  for (const fragment of ["投入强度为百分之三", "视频播放最长可达34小时", "还有6.2万余项", "达到1779项"]) {
    assert.equal(review(fragment, "星云", "星云" + fragment).assessment_sources[0].downgraded, "subject_unanchored");
  }
});

test("缺成本单位、实验统计量或配置范围的材料不计票，多发布者主机仍须明示出处", () => {
  for (const [text, subject, quote] of [
    ["SSD 每GB价格为1.25美元", "SSD", "SSD 售价1.25美元"],
    ["缓存中位数为5.48GB", "缓存", "缓存成本降低50%"],
    ["两台服务器合计容量10～20TB", "服务器", "服务器容量为20TB"],
    ["显存220美元、内存10美元、SSD 1.25美元", "显存", "显存220美元"],
  ]) assert.equal(review(text, subject, quote).assessment, "undetermined", text);
  const page = { url: "https://news.qq.com/rain/a/20261215", title: "芯片供应报道", snippet: "高端芯片供应受限" };
  assert.equal(factSourceFor(page, {}, factSourceCatalog).tier, 3);
  assert.equal(factSourceFor({ ...page, snippet: "来源：新华社 " + page.snippet }, {}, factSourceCatalog).tier, 2);
});

test("摘要缺金额被降级，正文复判可独立计票且保留摘要历史", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  const id = "income-body";
  const subject = "全国居民人均可支配收入";
  const text = subject + "为41314元";
  const snippet = subject + "增长5.3%";
  const url = "https://www.stats.gov.cn/sj/zxfb/202501/t20250117_1234567.html";
  const now = () => Date.parse("2026-12-15T00:00:00Z");
  store.upsertItem({ content_id: id, canonical_key: id, platform: "bilibili", url: "https://www.bilibili.com/video/BVtestincome/",
    title: subject, origin: "synthetic", topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" },
    annotation: { status: "ai" }, comments: [], duration_s: 300 });
  store.upsertSegments(id, [{ t: 5, text }]);
  const ai = createAI({ apiKey: "test-only", now, fetchImpl: async (_, init) => {
    const { sources } = JSON.parse(JSON.parse(init.body).messages[1].content);
    const stances = sources.map((s) => ({ source_id: s.source_id, subject, stance: "support",
      quote: s.paragraph ? text : snippet, ...(s.paragraph ? {} : { missing: "number" }) }));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ stances }) } }] }) };
  } });
  ai.extractClaims = async () => ({ claims: [{ text, kind: "number", query: subject, t: 5, context: { entity: subject, qualifiers: [] } }], degraded: false });
  const search = { provider: "fake", mode: "live", providerNames: ["fake"], search: async () => ({ ok: true,
    results: [{ url, title: "国家统计局发布" + subject, snippet, site: "stats.gov.cn" }], notes: { requests: 1, dropped: {}, fetched_at: now() } }) };
  const pageReader = { read: async () => ({ ok: true, url, paragraphs: [{ index: 0, text: "统计公报显示，" + text + "，比上年增长5.3%。" }] }) };
  const out = await createVerifier({ store, ai, search, pageReader, now }).run(id, { force: true, trigger: "manual" });
  assert.equal(out.last_round.body_fetch.changed, 1);
  const [result] = store.getVerifications(id);
  const [source] = result.assessment_sources;
  assert.equal(source.evidence, "web_body");
  assert.equal(source.quote, text);
  assert.equal(source.summary_stance, "support");
  assert.equal(source.summary_downgraded, "scope_unknown");
  assert.equal(source.downgraded, undefined);
  assert.equal(source.missing, undefined);
  assert.equal(source.fact_vote, true);
  assert.equal(source.fact_exclusion, undefined);
  assert.equal(result.assessment, "strong_support");
});

test("符号、万位小数、计量单位与半天保留原义，错误立场不能计票", () => {
  for (const [spoken, number, unit] of [
    ["负千分之零点九九", "-0.99", "‰"], ["百分之负三点五", "-3.5", "%"],
    ["−0.99‰", "-0.99", "‰"], ["正三亿元", "3", "亿"], ["+3万元", "3", "万"],
    ["二十五天半", "25.5", "天"], ["两小时半", "2.5", "小时"],
    ["三万九千二百八十八点二亿元", "39288.2", "亿"], ["一点二四千克", "1.24", "千克"],
  ]) {
    const values = claimValues(spoken);
    assert.deepEqual(values.map((q) => [q.number, q.unit]), [[number, unit]], spoken);
  }
  for (const [subject, claim, same, different, differentSupport = "undetermined"] of [
    ["净利润", "为负三亿元", "为-3亿元", "为3亿元", "strong_contradict"],
    ["人口自然增长率", "为负千分之零点九九", "为-0.99‰", "为0.99‰"],
    ["飞船", "历时二十五天半", "历时25.5 days", "历时25天"],
    ["飞船", "历时两小时半", "历时2.5 hours", "历时2小时"],
    ["整机重量", "一点二四千克", "1.24 kg", "1.24吨"],
  ]) {
    const check = (quote, stance) => review(subject + claim, subject, subject + quote, { stance }).assessment;
    assert.equal(check(same, "support"), "strong_support", claim);
    assert.equal(check(same, "contradict"), "undetermined", claim);
    assert.equal(check(different, "support"), differentSupport, claim);
  }
  assert.equal(review("净利润为负三亿元", "净利润", "净利润下降3亿元", { stance: "contradict" }).assessment, "undetermined");
});

test("金额跨量级按十进制比较，保留精度与币种限制", () => {
  for (const [a, b] of [["三万五千元", "3.5万元"], ["35000元", "三万五千元"], ["负三亿元", "-30000万元"],
    ["三万九千二百八十八点二亿元", "3.92882万亿元"], ["35,000元", "0.00035亿元"]]) {
    for (const [claim, quote] of [[a, b], [b, a]]) {
      const check = (stance) => review("净利润为" + claim, "净利润", "净利润为" + quote, { stance }).assessment;
      assert.equal(check("support"), "strong_support", claim);
      assert.equal(check("contradict"), "undetermined", claim);
    }
  }
  for (const [amount, expected] of [["3.5万美元", "undetermined"], ["约3.5万元", "undetermined"], ["35000吨", "undetermined"], ["3.5亿元", "strong_contradict"]]) {
    assert.equal(review("净利润恰好为35000元", "净利润", "净利润为" + amount).assessment, expected, amount);
  }
});

test("分句分别绑定名义与实际增长，不能交换、缺项或跨指标挪用", () => {
  const subject = "甲公司营业收入";
  const text = subject + "名义增长5.3%，实际增长5.1%";
  assert.equal(review(text, subject, text).assessment, "strong_support");
  const claim = subject + "41314元比上年名义增长5.3%扣掉价格因素 实际增长5.1%";
  const full = subject + "41314元，比上年名义增长5.3%，扣除价格因素实际增长5.1%";
  assert.equal(review(claim, subject, full).assessment, "strong_support");
  for (const quote of ["名义增长5.1%，实际增长5.3%", "名义增长5.3%", "名义增长5.3%，净利润实际增长5.1%"]) {
    assert.equal(review(text, subject, subject + quote).assessment, "undetermined", quote);
  }
  assert.equal(review("全国人口是十四万零八百二十八万人", "全国人口",
    "全国人口（包括31个省、自治区、直辖市的人口，不包括港澳台居民和外籍人员）140828万人").assessment, "strong_support");
  assert.equal(review("营业收入下降3.4个百分点", "营业收入", "营业收入下降3.4%").assessment, "undetermined");
});

test("英文吨数按各自的目的轨道核对，缺失或错配的轨道不计票", () => {
  const claim = "火箭送入近地轨道约21.6吨";
  for (const [end, expected] of [["low Earth orbit", "strong_support"], ["l", "undetermined"], ["geostationary transfer orbit", "undetermined"]]) {
    const quote = "火箭 can launch 11.5 tonnes into geostationary transfer orbit and 21.6 tonnes into " + end;
    assert.equal(review(claim, "火箭", quote).assessment, expected);
  }
});

test("新闻发布语句可以绑定品牌和短型号，后置参数须区分总量与激活量", () => {
  const anchors = [{ kind: "entity", quote: "MiniMax" }, { kind: "condition", quote: "M4" }];
  const text = "MiniMax M4 是3万亿参数级别的模型";
  const check = (quote) => review(text, "M4", quote, { anchors }).assessment;
  for (const prefix of ["MiniMax M4", "MiniMax 发布 M4", "MiniMax 推出旗舰 M4", "MiniMax 发布3T级开源旗舰 M4"]) {
    assert.equal(check(prefix + "，拥有2.74万亿总参数"), "strong_support", prefix);
  }
  for (const prefix of ["MiniMax 发布苹果 M4", "MiniMax 发布 M4 Pro", "MiniMax 发布 M5 和 M4", "MiniMax 发布 M4 与苹果 M4"]) {
    assert.equal(check(prefix + "，拥有2.74万亿总参数"), "undetermined", prefix);
  }
  assert.equal(check("MiniMax 发布 M4，拥有2.74万亿激活参数"), "undetermined");
});
