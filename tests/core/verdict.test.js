import test from "node:test";
import assert from "node:assert/strict";
import { aggregateFactVerification, aggregateVerdict, pickPopup } from "../../src/core/verify.js";
import { renderVerdict, findBannedWord, TEMPLATE_STRINGS } from "../../src/core/verify-text.js";
import { VERIFY } from "../../src/core/constants.js";

const NOW = Date.parse("2026-11-06T00:00:00Z");
const claim = { text: "原生刷新率提高到了180Hz", kind: "number", t: 97.4, query: "小米电视 180Hz" };
let n = 0;
const src = (site, tier, stance, extra = {}) => ({ source_id: "s" + ++n, title: site + " 的文章", url: "https://" + site + "/a" + n, site, tier, stance, quote: stance === "irrelevant" ? null : "原生4K 180Hz", diff: null, published_at: "2026-09-23", ...extra });
const run = (judged, extra = {}) => aggregateVerdict({ claim, judged, related: [], now: NOW, checkedAt: NOW, ...extra });

test("contradicted：≥2 个独立有效反驳、0 支持、且至少 1 个档位 ≤2", () => {
  const v = run([src("xinhuanet.com", 2, "contradict", { diff: "number" }), src("ithome.com", 3, "contradict", { diff: "number" })]);
  assert.equal(v.verdict, "contradicted");
  assert.deepEqual(v.counts, { S: 0, C: 2, independent: 2 });
  assert.deepEqual(v.diffs, ["number"]);
});

test("严：单一来源的反驳不下结论 → undetermined/conflict_unclear（哪怕它是官方来源）", () => {
  for (const tier of [1, 2, 3]) {
    const v = run([src("a" + tier + ".com", tier, "contradict")]);
    assert.equal(v.verdict, "undetermined", "tier " + tier);
    assert.equal(v.reason, "conflict_unclear");
  }
});

test("严：2 个反驳但全是档位 3 → 只到 partially_off，不到 contradicted", () => {
  const v = run([src("ithome.com", 3, "contradict", { diff: "time" }), src("smzdm.com", 3, "contradict", { diff: "time" })]);
  assert.equal(v.verdict, "partially_off");
  assert.deepEqual(v.diffs, ["time"]);
});

test("partially_off：来源之间有分歧（至少 1 个反驳且至少 1 个支持），差异类型去重排序", () => {
  const v = run([src("xinhuanet.com", 2, "contradict", { diff: "scope" }), src("cctv.com", 2, "contradict", { diff: "number" }), src("sohu.com", 3, "support")]);
  assert.equal(v.verdict, "partially_off");
  assert.deepEqual(v.diffs, ["number", "scope"]);
  assert.equal(run([src("gov.cn", 1, "contradict"), src("sina.cn", 3, "support")]).verdict, "partially_off");
});

test("consistent：≥2 个独立有效支持且 0 反驳；1 个支持 → single_source", () => {
  assert.equal(run([src("sina.cn", 3, "support"), src("ithome.com", 3, "support")]).verdict, "consistent");
  const one = run([src("sina.cn", 3, "support"), src("ithome.com", 3, "irrelevant")]);
  assert.equal(one.verdict, "undetermined");
  assert.equal(one.reason, "single_source");
});

test("undetermined 的各原因码", () => {
  assert.equal(run([]).reason, "no_sources");
  assert.equal(run([], { related: [{ title: "知乎", url: "https://zhihu.com/1", site: "zhihu.com", tier: 4 }] }).reason, "only_low_tier");
  assert.equal(run([src("sina.cn", 3, "irrelevant"), src("sohu.com", 3, "irrelevant")]).reason, "no_relevant");
  const off = run([src("sina.cn", 3, "support")], { search: { ok: false, reason: "budget_exhausted" } });
  assert.deepEqual([off.verdict, off.reason, off.detail], ["undetermined", "search_unavailable", "budget_exhausted"]);
  assert.equal(run([src("sina.cn", 3, "support")], { judgeOk: false }).reason, "judge_unavailable");
});

test("检索不可用时即使带了来源也不下结论（绝不假装核验过）", () => {
  const v = run([src("xinhuanet.com", 2, "contradict"), src("cctv.com", 2, "contradict")], { search: { ok: false, reason: "unreachable" } });
  assert.equal(v.verdict, "undetermined");
});

test("阈值可调（取向可放松/收紧）：提高支持阈值后 2 个支持不再 consistent，且原因码合理", () => {
  const two = [src("sina.cn", 3, "support"), src("ithome.com", 3, "support")];
  const v = run(two, { thresholds: { minIndependentSupport: 3 } });
  assert.equal(v.verdict, "undetermined");
  assert.equal(v.reason, "insufficient_support");
  assert.equal(v.thresholds_used.minIndependentSupport, 3, "实际用到的阈值原样披露");
  const c = run([src("xinhuanet.com", 2, "contradict"), src("cctv.com", 2, "contradict")], { thresholds: { minIndependentContradict: 3 } });
  assert.equal(c.verdict, "undetermined");
  assert.equal(c.reason, "conflict_unclear");
});

test("时效 stale：number/event/time 类且所有有效来源都有日期且都早于 365 天才算；有一个新的/无日期/因果类都不算", () => {
  const old = (site) => src(site, 3, "support", { published_at: "2024-01-01" });
  assert.equal(run([old("a.com"), old("b.com")]).stale, true);
  assert.equal(run([old("a.com"), src("b.com", 3, "support", { published_at: "2026-10-01" })]).stale, false);
  assert.equal(run([old("a.com"), src("b.com", 3, "support", { published_at: null })]).stale, false);
  assert.equal(aggregateVerdict({ claim: { ...claim, kind: "causal" }, judged: [old("a.com"), old("b.com")], now: NOW }).stale, false);
});

test("确定性：输入顺序打乱结果逐字节一致；不读系统时钟；不修改入参", () => {
  const judged = [src("xinhuanet.com", 2, "contradict", { diff: "number" }), src("ithome.com", 3, "contradict", { diff: "scope" }), src("sina.cn", 3, "irrelevant")];
  const snapshot = JSON.stringify(judged);
  const realNow = Date.now;
  Date.now = () => { throw new Error("aggregateVerdict 不得读时钟"); };
  try {
    const a = run(judged);
    const b = run([...judged].reverse());
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  } finally {
    Date.now = realNow;
  }
  assert.equal(JSON.stringify(judged), snapshot);
});

test("档位 4 不会出现在判定里：聚合只看传入的 judged，related 原样作为相关链接", () => {
  const v = run([src("sina.cn", 3, "support")], { related: [{ title: "知乎回答", url: "https://zhuanlan.zhihu.com/p/1", site: "zhihu.com", tier: 4 }] });
  assert.equal(v.counts.independent, 1);
  assert.equal(v.related.length, 1);
});

test("pickPopup：contradicted 优先于 partially_off；同档取 t 最早；没有则 null；忽略空项", () => {
  const mk = (verdict, t) => ({ verdict, claim: { t } });
  assert.equal(pickPopup([mk("partially_off", 10), mk("contradicted", 90), mk("consistent", 1)]), 1);
  assert.equal(pickPopup([mk("partially_off", 50), mk("partially_off", 20)]), 1);
  assert.equal(pickPopup([mk("consistent", 1), mk("undetermined", 2), null]), null);
  assert.equal(pickPopup([]), null);
  assert.equal(pickPopup([null, mk("contradicted", null)]), 1);
});

// ---- 文案 ----
const allVerdicts = () => {
  const out = [];
  const base = [src("xinhuanet.com", 2, "contradict", { diff: "number" }), src("cctv.com", 2, "contradict", { diff: "time" })];
  out.push(run(base));
  out.push(run([...base, src("sina.cn", 3, "support")]));
  out.push(run([src("sina.cn", 3, "support"), src("ithome.com", 3, "support", { published_at: "2020-01-01" })]));
  for (const reason of ["budget_exhausted", "all_engines_suspended", "unreachable", "timeout", "disabled", "bad_query", "engines_unresponsive", "auth_failed", "quota_exhausted", "rate_limited", "upstream_error"]) out.push(run([], { search: { ok: false, reason } }));
  out.push(run([]), run([], { related: [{ title: "t", url: "https://zhihu.com/1", site: "zhihu.com", tier: 4 }] }));
  out.push(run([src("sina.cn", 3, "irrelevant")]), run([src("sina.cn", 3, "contradict")]), run([src("sina.cn", 3, "support")]), run([src("a.com", 3, "support")], { judgeOk: false }));
  out.push(run([src("a.com", 3, "support"), src("b.com", 3, "support")], { thresholds: { minIndependentSupport: 3 } }));
  return out;
};

test("文案：所有档位/原因的模板都不含定性词（我们自己写的措辞）", () => {
  for (const s of TEMPLATE_STRINGS) assert.equal(findBannedWord(s), null, "模板含禁用词：" + s);
  for (const v of allVerdicts()) {
    const text = renderVerdict(v, { basis: "partial_transcript", coverage: { ratio: 0.27 } });
    assert.equal(findBannedWord(text), null, v.verdict + "/" + v.reason + "\n" + text);
  }
  assert.ok(VERIFY.bannedWords.includes("谣言") && VERIFY.bannedWords.includes("虚假"));
});

test("文案：必含 原句 + 档位文案 + 依据范围 + 检索时间；来源带标题与链接；partially_off 只写差异类型", () => {
  const v = run([src("xinhuanet.com", 2, "contradict", { diff: "number", quote: "原生 144Hz" }), src("sohu.com", 3, "support")], { related: [{ title: "知乎回答", url: "https://zhuanlan.zhihu.com/p/1", site: "zhihu.com", tier: 4 }] });
  const text = renderVerdict(v, {});
  assert.match(text, /视频中的这句话：「原生刷新率提高到了180Hz」/);
  assert.match(text, /这句说法与来源部分一致，但有出入（数字不同）/);
  assert.match(text, /xinhuanet\.com｜xinhuanet\.com 的文章（https:\/\/xinhuanet\.com\/a\d+）｜2026-09-23｜「原生 144Hz」/);
  assert.match(text, /相关链接（不作为判断依据）/);
  assert.match(text, /依据范围：仅基于检索到的 3 个来源的标题与摘要，不代表全部信息。/);
  assert.match(text, /检索时间：2026-11-06/);
});

test("文案：只看过一部分时追加『你只看了 X%』；来源较旧时追加提示；无来源时依据范围写 0 个", () => {
  const v = run([src("sina.cn", 3, "support", { published_at: "2020-01-01" }), src("ithome.com", 3, "support", { published_at: "2020-02-01" })]);
  const text = renderVerdict(v, { basis: "partial_transcript", coverage: { ratio: 0.274 } });
  assert.match(text, /视频你只看了 27%，只核验了你看过的部分/);
  assert.match(text, /来源较旧，数据可能已变化/);
  assert.match(renderVerdict(run([]), {}), /仅基于检索到的 0 个来源/);
  assert.doesNotMatch(renderVerdict(run([]), { basis: "transcript" }), /你只看了/);
});

test("分句绑定：只覆盖部分子句的支持票在计票层分开记原因，且不进旧投影、不触发自动展开", () => {
  const claim = { text: "国内生产总值1349084亿元比2019年增长5.0%", kind: "number" };
  const page = (id, tier) => ({ source_id: "s" + id, title: "模拟来源" + id, url: "https://source" + id + ".example/a", site: "source" + id + ".example", tier, fact_source: { tier, group: "g" + id } });
  const vote = (id, tier, extra) => ({ ...page(id, tier), stance: "support", quote: "2024年全年国内生产总值1349084亿元,比上年增长5.0%。", ...extra });
  // 比较基期不同与缺少基期各自留痕
  const base = aggregateFactVerification({ claim, judged: [vote(1, 2, { gap: "base_period", uncovered: ["比2019年增长5.0%"] })] });
  assert.equal(base.assessment_sources[0].fact_exclusion, "base_period_mismatch");
  assert.equal(base.assessment_sources[0].gap, "base_period");
  const unknown = aggregateFactVerification({ claim, judged: [vote(1, 2, { gap: "clause", uncovered: ["比2019年增长5.0%"] })] });
  assert.equal(unknown.assessment_sources[0].fact_exclusion, "partial_coverage");
  for (const result of [base, unknown]) {
    assert.deepEqual(result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
    assert.equal(result.assessment, "undetermined");
    assert.equal(result.verdict, "undetermined", "旧四档投影也不得把排除掉的票算成一致");
    assert.equal(result.auto_open_eligible, false);
    assert.equal(pickPopup([result]), null);
  }
  // 对照：同一张来源卡不带这些字段时仍照常计票
  const plainClaim = { text: "国内生产总值1349084亿元", kind: "number" };
  const plain = aggregateFactVerification({ claim: plainClaim, judged: [{ ...page(1, 2), stance: "support", quote: "2024年全年国内生产总值1349084亿元,比上年增长5.0%。" }] });
  assert.equal(plain.assessment, "weak_support");
});

