import test from "node:test";
import assert from "node:assert/strict";
import { factSourceFor, selectFactSources } from "../../src/core/fact-sources.js";
import { ASSESSMENT_LABELS, aggregateFactVerification, pickPopup } from "../../src/core/verify.js";
import { gapOf } from "../../src/core/verify-plan.js";
import { renderAssessmentBasis } from "../../src/core/verify-text.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";
import { validateStances } from "../../src/server/ai.js";

const page = (url, title, snippet) => ({ url: "https://" + url, title, snippet });
const python = { text: "Python 3.8 引入了 f-string 自记录语法", kind: "event", context: { entity: "f-string" } };
const official = page("docs.python.org/3/whatsnew/3.8.html", "Python 3.8 的新增功能", "Python 3.8 引入了 f-string 自记录语法，等号后显示表达式和求值结果。");
const community = page("discuss.python.org/t/f-string", "自记录语法什么时候加的", "有人猜是 Python 3.7。");
const stats = { text: "2025年中国出生人口为950万人", kind: "number", context: { entity: "中国", qualifiers: ["2025年"] } };
const labA = page("notebookcheck.net/bench/1", "甲机与乙机续航对照", "甲机和乙机用相同负载，甲机续航比乙机长20%。");
const labB = page("servethehome.com/review/1", "自采能耗曲线与实测总时长", "团队在同等工作负载下记录甲机和乙机从满电到关机的时长，结果是60分钟和50分钟。");

function selections(claim, results) {
  return selectFactSources(results, claim, catalog);
}

function assess(claim, results, direction = "support") {
  const { judged, related } = selections(claim, results);
  return aggregateFactVerification({ claim, related, judged: judged.map((source) => ({
    ...source, stance: direction, quote: source.snippet,
  })) });
}

test("来源三档使用真实主机、正式栏目及断言范围，表外机构原件须对应本机构职责", () => {
  assert.equal(factSourceFor(official, python, catalog).tier, 1);
  for (const source of [
    community,
    { ...official, url: "https://docs.python.org.example.com/3/whatsnew/3.8.html" },
    { ...official, url: "https://docs.python.org/community/t" },
    { ...official, url: "https://a-personal-blog.org/python" },
  ]) assert.equal(factSourceFor(source, python, catalog).tier, 3);
  const notice = page("unknown-district.gov.cn/xxgk/a", "示例区统计局：2025年统计公报", "本区2025年数据");
  assert.equal(factSourceFor(notice, { text: "示例区统计局公布了2025年统计公报" }, catalog).tier, 1);
  assert.equal(factSourceFor(notice, stats, catalog).tier, 3);
  const vendor = page("support.apple.com/en-us/121030", "iPhone 技术规格", "iPhone 的标称容量为 256GB");
  assert.equal(factSourceFor(vendor, { text: "iPhone 的标称容量为 256GB" }, catalog).tier, 1);
  assert.equal(factSourceFor(vendor, { text: "iPhone 续航行业最佳" }, catalog).tier, 3);
  const portal = page("news.qq.com/rain/a/123", "官方：有了新进展", "账号自称官方发布。");
  assert.equal(factSourceFor(portal, stats, catalog).tier, 3);
  assert.equal(factSourceFor({ ...portal, snippet: "来源：腾讯新闻。记者采访并整理了资料。" }, stats, catalog).tier, 2);
});

test("Python 官方原件一票足以给正确，讨论帖只作参考，兼容四档只有实际旧档投票", () => {
  const result = assess(python, [official, community]);
  assert.deepEqual([result.assessment, result.assessment_label, result.verdict, result.reason], ["strong_support", "正确", "undetermined", "only_low_tier"]);
  assert.deepEqual(result.assessment_counts.support, { tier1: 1, tier2: 0 });
  assert.equal(result.assessment_sources[0].tier, 4);
  assert.equal(result.assessment_related[0].fact_source.tier, 3);
  assert.equal(gapOf(result), null);
  assert.equal(renderAssessmentBasis(result), "1 份一手记录支持这句。");
});

test("同发布者优先条件完整的代表，选源分数不因对照数值等于断言而上升", () => {
  const vague = page("docs.python.org/3/reference/lexical_analysis.html", "f-string", "文档介绍字符串和字面量。");
  assert.equal(selections(python, [vague, official]).judged[0].url, official.url);
  const claim = { text: "青岚 X2 的原生刷新率是 180Hz", kind: "number", context: { entity: "青岚 X2" } };
  const wrongModel = page("ithome.com/a/1", "青岚 X2 Pro 规格", "青岚 X2 Pro 的原生刷新率是 180Hz。");
  const comparison = page("ithome.com/a/2", "青岚 X2 规格", "青岚 X2 的原生刷新率是 165Hz。");
  const { judged, omitted } = selections(claim, [wrongModel, comparison]);
  assert.equal(judged[0].url, comparison.url);
  assert.equal(omitted[0].representative_url, comparison.url);
  const exact = { ...comparison, url: "https://ithome.com/a/3", snippet: comparison.snippet.replace("165", "180") };
  assert.equal(selections(claim, [comparison, exact]).judged[0].url, comparison.url);
});

for (const [stance, weak, strong] of [
  ["support", "weak_support", "strong_support"],
  ["contradict", "weak_contradict", "strong_contradict"],
]) {
  test("同稿转载与独立实测按原件计票：" + stance, () => {
    const claim = { text: "甲机在相同负载下比乙机多续航30%", kind: "number" };
    const copy = page("news.cn/article/1", "转载甲乙对照测试", "来源：Notebookcheck。公开了甲机与乙机的续航结果。");
    const mirror = page("notebookcheck-cn.com/test/5", "同一个团队用中文发布测试结果", "另一语言的版本，转载原测量。");
    for (const pages of [[labA], [labA, copy, mirror], [labA, copy, mirror, labB]]) {
      const result = assess(claim, pages, stance);
      const count = pages.includes(labB) ? 2 : 1;
      assert.deepEqual(result.assessment_counts[stance], { tier1: 0, tier2: count });
      assert.equal(result.assessment, count === 1 ? weak : strong);
      assert.equal(result.assessment_label, ASSESSMENT_LABELS[result.assessment]);
      assert.equal(result.auto_open_eligible, stance === "contradict" && count === 2);
      assert.equal(gapOf(result), stance === "contradict" && count === 1 ? "single_contradict" : null);
    }
  });
}

test("一手与二档同口径相反走矛盾，错年份、缺年份和同原件冲突都排除", () => {
  const statsPage = page("stats.gov.cn/sj/tjgb/202601/a.html", "2025年全国统计公报", "2025年中国出生人口为950万人。");
  const report = page("xinhuanet.com/a/2026-population", "人口年度汇总", "本报记者核对发现2025年中国出生人口为900万人。");
  const { judged } = selections(stats, [statsPage, report]);
  const votes = judged.map((source) => ({ ...source, stance: source.fact_source.tier === 1 ? "support" : "contradict", quote: source.snippet }));
  const conflict = aggregateFactVerification({ claim: stats, judged: votes });
  assert.equal(conflict.assessment, "conflicting");
  assert.deepEqual(conflict.assessment_counts, { support: { tier1: 1, tier2: 0 }, contradict: { tier1: 0, tier2: 1 } });
  assert.equal(pickPopup([conflict]), 0);
  const opposite = votes.find((source) => source.stance === "contradict");
  for (const quote of ["2024年中国出生人口为900万人。", "中国出生人口为900万人。"]) {
    const result = aggregateFactVerification({ claim: stats, judged: votes.map((source) => source === opposite ? { ...source, quote } : source) });
    assert.equal(result.assessment, "strong_support");
    assert.equal(result.assessment_sources.find((source) => source.stance === "contradict").fact_exclusion, quote.startsWith("2024年") ? "condition_mismatch" : "condition_missing");
  }
  const sameOrigin = votes.map((source) => ({ ...source, fact_source: { ...source.fact_source, group: "共同原件" } }));
  const undetermined = aggregateFactVerification({ claim: stats, judged: sameOrigin });
  assert.equal(undetermined.assessment_reason, "no_relevant");
  assert.ok(undetermined.assessment_sources.every((source) => source.fact_exclusion === "origin_conflict"));
});

test("单一一手反驳显示错误，无提醒；检索失败、参考链接与无来源保留各自原因", () => {
  const contradict = assess(python, [official], "contradict");
  assert.equal(contradict.assessment_label, "错误");
  assert.equal(pickPopup([contradict]), null);
  assert.equal(assess(python, [community]).assessment_reason, "only_low_tier");
  assert.equal(assess(python, []).assessment_reason, "no_sources");
  const failed = aggregateFactVerification({ claim: python, search: { ok: false, reason: "timeout" } });
  assert.equal(failed.assessment_reason, "search_unavailable");
  assert.match(renderAssessmentBasis(failed), /超时/);
});

test("视频画面实例不能仅凭产品型号资料页获得支持票", () => {
  const claim = { text: "这是一台2015款的MacBook Pro", kind: "event", anchors: [{ kind: "model", quote: "2015款MacBook Pro" }] };
  const source = {
    ...page("support.apple.com/macbook-pro-2015", "MacBook Pro (Retina, 15-inch, Mid 2015) - 技术规格", "2015 款 MacBook Pro 于 2015 年发布。"),
    fact_source: { tier: 1, group: "Apple" }, stance: "support", quote: "2015 款 MacBook Pro 于 2015 年发布。",
  };
  const result = aggregateFactVerification({ claim, judged: [source] });
  assert.equal(result.assessment, "undetermined");
  assert.equal(result.assessment_reason, "no_relevant");
  assert.equal(result.assessment_sources[0].fact_exclusion, "instance_unverified");
});

test("多项统计发布口径未对齐、不同性能测试项目不构成反驳票", () => {
  const registration = { text: "2023年结婚登记768.2万对，比上年增加84.7万对", kind: "number" };
  const earlyReport = {
    ...page("china.com.cn/a", "去年结婚登记数768万对，同比增加84.5万对", "2023年全国结婚登记数为768.0万对，同比增加84.5万对。"),
    fact_source: { tier: 2, group: "news" }, stance: "contradict", quote: "2023年全国结婚登记数为768.0万对，同比增加84.5万对。",
  };
  const versionGap = aggregateFactVerification({ claim: registration, judged: [earlyReport] });
  assert.equal(versionGap.assessment, "undetermined");
  assert.equal(versionGap.assessment_sources[0].fact_exclusion, "release_mismatch");

  const koreaClaim = { text: "2024年韩国行政安全部新生儿人数24.2万，较前一年增长3.1%", kind: "number" };
  const statisticsOffice = {
    ...page("thepaper.cn/korea", "韩国统计厅发布新生儿统计", "韩国统计厅数据显示，2024年新生儿人数23.83万，同比增加3.6%。"),
    fact_source: { tier: 2, group: "媒体" }, stance: "contradict", quote: "韩国统计厅数据显示，2024年新生儿人数23.83万，同比增加3.6%。",
  };
  const differentOffice = aggregateFactVerification({ claim: koreaClaim, judged: [statisticsOffice] });
  assert.equal(differentOffice.assessment, "undetermined");
  assert.equal(differentOffice.assessment_sources[0].fact_exclusion, "condition_mismatch");

  const benchmark = {
    ...page("ithome.com/a", "M6 芯片 GPU 跑分", "Geekbench Metal 测试中，M6 相比 M5 提升约20.2%。"),
    fact_source: { tier: 2, group: "IT之家" }, stance: "contradict", diff: "number", quote: "Geekbench Metal 测试中，M6 相比 M5 提升约20.2%。",
  };
  const gpuClaim = { text: "这次M6比M5又提升了33%", kind: "number", context: { entity: "M6", qualifiers: ["M5", "33%"], lines: [{ text: "我们在3DMark SNL里测试" }] } };
  const testGap = aggregateFactVerification({ claim: gpuClaim, judged: [benchmark] });
  assert.equal(testGap.assessment, "undetermined");
  assert.equal(testGap.assessment_sources[0].fact_exclusion, "condition_mismatch");
});

test("实际引文校验不采信相邻机型，疑似字幕单位差异不给票", () => {
  const claim = { text: "青岚 X2 的电池容量是 5000mAh", kind: "number", context: { entity: "青岚 X2" } };
  const wrong = page("ithome.com/a/1", "青岚 X2 Pro 上手", "青岚 X2 Pro 的电池容量是 4500mAh。");
  const [source] = selections(claim, [wrong]).judged;
  const [stance] = validateStances([{ source_id: source.source_id, stance: "contradict", subject: "青岚 X2 Pro", quote: wrong.snippet, diff: "number" }], [source],
    { claimText: claim.text, anchors: ["青岚 X2"] });
  assert.equal(stance.downgraded, "subject_mismatch");
  assert.equal(aggregateFactVerification({ claim, judged: [{ ...source, ...stance }] }).assessment_reason, "no_relevant");
  const unit = aggregateFactVerification({ claim, judged: [{ ...source, stance: "support", quote: wrong.snippet, unit_note: "字幕单位为万，来源统计单位为千，请对照原音" }] });
  assert.equal(unit.assessment_sources[0].fact_exclusion, "transcription_uncertain");
  assert.equal(unit.assessment_reason, "no_relevant");
});

test("显式 v 版本在两个方向都要求完整匹配，且以引文中的版本为准", () => {
  for (const [claimed, other] of [["3.12", "3.11"], ["3.11", "3.12"]]) {
    const claim = { text: "Python v" + claimed + " 支持该语法", kind: "event" };
    const source = page("docs.python.org/3/whatsnew/" + claimed + ".html", "Python v" + claimed + " 的版本说明", "");
    for (const version of [other, claimed + ".1", claimed + "0"]) {
      const material = { ...source, snippet: "Python v" + version + " 支持该语法。" };
      for (const direction of ["support", "contradict"]) {
        const result = assess(claim, [material], direction);
        assert.equal(result.assessment_reason, "no_relevant", material.snippet);
        assert.equal(result.assessment_sources[0].fact_exclusion, "condition_mismatch");
      }
    }
    for (const snippet of ["Python v" + claimed + " 支持该语法。", "Python " + claimed + " 版本支持该语法。", "Python " + claimed + " 支持该语法。"]) {
      assert.equal(assess(claim, [{ ...source, snippet }]).assessment, "strong_support");
    }
    const unversioned = assess(claim, [{ ...source, title: "Python 的语法说明", snippet: "示例数值为 " + claimed + " 万。" }]);
    assert.equal(unversioned.assessment_sources[0].fact_exclusion, "condition_missing");
  }
});

function reviewSourceVote(claim, source, direction, subject) {
  const { judged } = selections(claim, [source]);
  const stances = validateStances([{
    source_id: "s1", stance: direction, subject, quote: source.snippet,
    ...(direction === "contradict" ? { diff: "number" } : {}),
  }], judged, { claimText: claim.text, anchors: claim.anchors ?? [] });
  return aggregateFactVerification({ claim, judged: judged.map((entry, index) => ({ ...entry, ...stances[index] })) });
}

const annualRegistration = (phrase) => reviewClaim("2023年全国结婚登记" + phrase + "万对");
function reviewClaim(text) {
  return { text, kind: "number", anchors: [{ kind: "entity", quote: "结婚登记" }, { kind: "year", quote: "2023年" }] };
}

const yearbook = (amount, unit = "万对") => page("stats.gov.cn/sj/ndsj/2024/table", "2023年全国结婚登记统计",
  "2023年全国结婚登记" + amount + unit + "。");

test("较粗口径既不能支持更细精度也不能反驳，约数按明示位数核对", () => {
  for (const direction of ["support", "contradict"]) {
    assert.equal(reviewSourceVote(annualRegistration("768.21"), yearbook("768.2"), direction, "结婚登记").assessment, "undetermined");
    assert.equal(reviewSourceVote(annualRegistration("768.2"), yearbook("约768.21"), direction, "结婚登记").assessment, "undetermined");
    assert.equal(reviewSourceVote(annualRegistration("约768"), yearbook("768.21"), direction, "结婚登记").assessment,
      direction === "support" ? "strong_support" : "undetermined");
  }
  assert.equal(reviewSourceVote(annualRegistration("约768"), yearbook("768.50"), "contradict", "结婚登记").assessment, "strong_contradict");
  assert.equal(reviewSourceVote(annualRegistration("768.21"), yearbook("768.0"), "contradict", "结婚登记").assessment, "strong_contradict");
});

test("同指标阈值按大于、小于及含等号判断，满足关系的数值不能投反对票", () => {
  const reported = ["768.19", "768.20", "768.21"];
  for (const [relation, valid] of [
    ["至少", [false, true, true]], ["至多", [true, true, false]],
    ["大于", [false, false, true]], ["小于", [true, false, false]],
    [">=", [false, true, true]], ["≤", [true, true, false]],
  ]) {
    const claim = annualRegistration(relation + "768.2");
    for (const [index, number] of reported.entries()) {
      const message = relation + "768.2 / " + number;
      assert.equal(reviewSourceVote(claim, yearbook("精确值为" + number), "contradict", "结婚登记").assessment,
        valid[index] ? "undetermined" : "strong_contradict", message);
      assert.equal(reviewSourceVote(claim, yearbook("精确值为" + number), "support", "结婚登记").assessment,
        valid[index] ? "strong_support" : "undetermined", message);
    }
  }
  for (const [phrase, source] of [
    ["至少768.2", yearbook("约768.19")], ["至少768.2", yearbook("768.19", "万人")],
    ["达到至少约768.2", yearbook("768.19")], ["介于768.2万对和770", yearbook("768.19")],
    ["至少768.2", { ...yearbook("768.19"), snippet: "结婚登记统计材料。该数字为768.19万对。" }],
  ]) assert.equal(reviewSourceVote(annualRegistration(phrase), source, "contradict", "结婚登记").assessment, "undetermined", phrase);
  const withoutSubject = { ...annualRegistration("至少768.2"), anchors: [] };
  assert.equal(reviewSourceVote(withoutSubject, yearbook("768.19"), "contradict").assessment, "undetermined");
});

test("英文引文中的裸版本优先于标题，软件版本不会误认测量小数", () => {
  for (const [version, wrong] of [["3.12", "3.11"], ["3.11", "3.12"]]) {
    const claim = { text: "Python v" + version + " 支持该语法", kind: "event", anchors: [{ kind: "entity", quote: "Python" }] };
    const source = page("docs.python.org/3/whatsnew/" + version + ".html", "Python v" + version + " 版本说明", "");
    for (const [quotedVersion, expected] of [[wrong, "undetermined"], [version, "strong_support"], [version + ".1", "undetermined"]]) {
      const snippet = "Python " + quotedVersion + " supports this syntax.";
      const result = reviewSourceVote(claim, { ...source, snippet }, "support", "Python");
      assert.equal(result.assessment, expected, snippet);
      if (expected === "undetermined") assert.equal(result.assessment_sources[0].fact_exclusion, "condition_mismatch");
    }
    const noVersion = reviewSourceVote(claim, { ...source, title: "Python 语法说明", snippet: "The Python 3.12 ms figure is a measurement." }, "support", "Python");
    assert.equal(noVersion.assessment_sources[0].fact_exclusion, "condition_missing");
    const unrelatedDecimal = reviewSourceVote(claim, { ...source, snippet: "Python " + version + " supports syntax with a latency of 3.80 ms." }, "support", "Python");
    assert.equal(unrelatedDecimal.assessment, "strong_support");
  }
});

test("统计阈值的否定按完整短语解析，歧义留待补证", () => {
  for (const [predicate, amount, valid] of [
    ["不大于", "768.21", false], ["未超过", "768.19", true], ["没有超过", "768.2", true],
    ["不小于", "768.19", false], ["大于", "768.21", true], ["超过", "768.19", false],
  ]) {
    const claim = annualRegistration(predicate + "768.2");
    const source = yearbook("精确值为" + amount);
    assert.equal(reviewSourceVote(claim, source, "support", "结婚登记").assessment, valid ? "strong_support" : "undetermined", predicate);
    assert.equal(reviewSourceVote(claim, source, "contradict", "结婚登记").assessment, valid ? "undetermined" : "strong_contradict", predicate);
  }
  for (const predicate of ["不大于", "未超过"]) {
    const source = yearbook(predicate + "768.2");
    assert.equal(reviewSourceVote(annualRegistration("至多768.2"), source, "support", "结婚登记").assessment, "strong_support");
    assert.equal(reviewSourceVote(annualRegistration("超过768.2"), source, "contradict", "结婚登记").assessment, "strong_contradict");
    assert.equal(reviewSourceVote(annualRegistration("768.19"), source, "contradict", "结婚登记").assessment, "undetermined");
  }
  for (const direction of ["support", "contradict"]) {
    const unclear = annualRegistration("不一定大于768.2");
    assert.equal(reviewSourceVote(unclear, yearbook("精确值为768.21"), direction, "结婚登记").assessment, "undetermined");
    assert.equal(reviewSourceVote(annualRegistration("至少768.2"), yearbook("不一定超过768.2"), direction, "结婚登记").assessment, "undetermined");
  }
});

test("千位分组按完整数词核对，非法分组不会回退为小数尾部", () => {
  assert.equal(reviewSourceVote(annualRegistration("768.2"), yearbook("1,768.2"), "support", "结婚登记").assessment, "undetermined");
  assert.equal(reviewSourceVote({ ...annualRegistration("768.2"), anchors: [] }, yearbook("1,768.2"), "support").assessment, "undetermined");
  assert.equal(reviewSourceVote(annualRegistration("768.2"), yearbook("1,768.2"), "contradict", "结婚登记").assessment, "strong_contradict");
  assert.equal(reviewSourceVote(annualRegistration("1,768.2"), yearbook("1768.2"), "support", "结婚登记").assessment, "strong_support");
  assert.equal(reviewSourceVote(annualRegistration("1,768.2"), yearbook("768.2"), "contradict", "结婚登记").assessment, "strong_contradict");
  for (const malformed of ["12,76.2", "1, 768.2", "1,,768.2", "17.68.2"]) {
    for (const direction of ["support", "contradict"]) {
      assert.equal(reviewSourceVote(annualRegistration("768.2"), yearbook(malformed), direction, "结婚登记").assessment, "undetermined", malformed);
      assert.equal(reviewSourceVote(annualRegistration(malformed), yearbook("768.2"), direction, "结婚登记").assessment, "undetermined", malformed);
    }
  }
  const separate = { ...yearbook("1,768.2"), snippet: "2023年全国结婚登记1,768.2万对，离婚登记52.0万对。" };
  assert.equal(reviewSourceVote(annualRegistration("1768.2"), separate, "support", "结婚登记").assessment, "strong_support");
  const twoIndicators = reviewClaim("2023年全国结婚登记1,768.2万对，离婚登记52.0万对");
  assert.equal(reviewSourceVote(twoIndicators, separate, "support", "结婚登记").assessment, "strong_support");
});

test("较粗展示值跨过阈值时两边都不能计票，已知精确计数和区间完全落在一侧时仍能判定", () => {
  for (const direction of ["support", "contradict"]) {
    assert.equal(reviewSourceVote(annualRegistration("不少于768.21"), yearbook("768.2"), direction, "结婚登记").assessment, "undetermined");
    assert.equal(reviewSourceVote(annualRegistration("至多768.19"), yearbook("768.2"), direction, "结婚登记").assessment, "undetermined");
    assert.equal(reviewSourceVote(annualRegistration("大于768.2"), yearbook("768.20"), direction, "结婚登记").assessment, "undetermined");
  }
  assert.equal(reviewSourceVote(annualRegistration("不少于768.1"), yearbook("768.2"), "support", "结婚登记").assessment, "strong_support");
  assert.equal(reviewSourceVote(annualRegistration("不少于768.25"), yearbook("768.2"), "contradict", "结婚登记").assessment, "strong_contradict");
  assert.equal(reviewSourceVote(annualRegistration("不少于768.21"), yearbook("精确值为768.2"), "contradict", "结婚登记").assessment, "strong_contradict");
  const exact = reviewClaim("2023年全国结婚登记大于768对");
  assert.equal(reviewSourceVote(exact, yearbook("768", "对"), "contradict", "结婚登记").assessment, "strong_contradict");
  assert.equal(reviewSourceVote(reviewClaim("2023年全国结婚登记至少768对"), yearbook("768", "对"), "support", "结婚登记").assessment, "strong_support");
});

test("并列软件的同号版本不替代目标软件，中文裸版本也可约束引文", () => {
  const source = page("docs.python.org/3/whatsnew/3.12.html", "Python v3.12 版本说明", "");
  for (const text of ["Python v3.12 支持该语法", "Python 3.12 可以使用该语法"]) {
    const claim = { text, kind: "event", anchors: [{ kind: "entity", quote: "Python" }] };
    for (const snippet of [
      "Python 3.11 and NumPy 3.12 support this syntax.",
      "NumPy 3.12 and Python 3.11 support this syntax.",
      "Python 3.11 supports this syntax.",
      "Python 3.11.2 supports this syntax.",
      "NumPy 3.12 supports this syntax for Python.",
    ]) assert.equal(reviewSourceVote(claim, { ...source, snippet }, "support", "Python").assessment, "undetermined", snippet);
    for (const snippet of ["Python 3.12 supports this syntax.", "Python 3.12 and NumPy 3.11 support this syntax.", "Python 3.12 可以使用该语法。"]) {
      assert.equal(reviewSourceVote(claim, { ...source, snippet }, "support", "Python").assessment, "strong_support", snippet);
    }
  }
});

// ---- 三题离线用例（PLAN-EVAL-V1-2026-11-25 §一/§二）----
// 材料逐字来自 ignore/eval-v1/round1/judge.json 与冻结快照 fixtures/verify-eval/authored-bocha-v1/snapshots/。
// 模型原始立场（含 subject）当时没有落盘：judge-cache 只存校验后的输出，因此这里的 stance/subject
// 是**明确标注的桩**——按保存下来的立场与引文补足，而不是还原模型的原始字段。
const xinhuaMoon = {
  source_id: "s1", url: "http://www.xinhuanet.com/world/2014-07/17/c_126762714_8.htm",
  title: "阿波罗11号登月始末【组图】 -国际频道-新华网",
  snippet: "1969年7月16日,搭载着阿波罗11号飞船的土星5号火箭全速升空。重达2800吨的土星5号在发射时迸发出3450万牛顿的推力。",
  site: "xinhuanet.com", published_at: "2014-07-17",
};
const moonClaim = {
  text: "登月的时间是 1969 年 7 月 16 日", kind: "event",
  context: { entity: null, trim: "阿波罗十一号那次任务的时间线", qualifiers: ["再一天登月舱开始下降", "着陆点在静海"], neighbours: ["再一天登月舱开始下降", "着陆点在静海"] },
};

function savedVote(claim, source, stub, extra = {}) {
  const [stance] = validateStances([{ source_id: source.source_id, quote: source.snippet, ...stub }], [source],
    { claimText: claim.text, anchors: claim.anchors ?? [] });
  const factSource = factSourceFor(source, claim, catalog);
  const judged = [{ ...source, ...stance, fact_source: factSource, tier: factSource.tier, ...extra }];
  return { stance, result: aggregateFactVerification({ claim, judged }) };
}

test("Y6SXNZ8D/C1：升空引文对「登月日期」不给任何方向票，整题待补证", () => {
  // 桩：模型当时判「支持」，subject 取引文里逐字出现的对象。
  const { stance, result } = savedVote(moonClaim, xinhuaMoon, { stance: "support", subject: "阿波罗11号" });
  assert.deepEqual([stance.stance, stance.downgraded, stance.prior_stance, stance.relevant],
    ["irrelevant", "event_date_mismatch", "support", true]);
  assert.equal(stance.quote, null);
  assert.deepEqual(result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
  assert.equal(result.assessment, "undetermined");
  assert.equal(result.assessment_reason, "no_relevant");
  assert.equal(result.auto_open_eligible, false);
  // 相邻正例：同一个日期绑到同一动作族（着陆）时仍然算支持
  const landing = { ...xinhuaMoon, snippet: "1969年7月16日,阿波罗11号的登月舱在静海着陆。" };
  const positive = savedVote(moonClaim, landing, { stance: "support", subject: "阿波罗11号" });
  assert.equal(positive.result.assessment, "weak_support");
});

test("NYST8ZRA/C1：总量记已覆盖、增速子句按比较基期排除，整题不判正确", () => {
  // 桩：模型当时判「支持」，subject 取引文里逐字出现的对象。
  const claim = {
    text: "国内生产总值是一百三十四万九千零八十四亿元比二零一九年增长百分之五点零", kind: "number",
    context: { entity: null, trim: "国内生产总值拆开看 三次产业各占多少", qualifiers: ["初步核算数来自统计公报", "分产业看"], neighbours: ["初步核算数来自统计公报", "分产业看"] },
  };
  const paper = {
    source_id: "s1", url: "https://m.thepaper.cn/newsDetail_forward_29953640?commTag=true",
    title: "2024年全年国内生产总值1349084亿元，比上年增长5.0%",
    snippet: "今天(1月17日)上午,国务院新闻办公室举行新闻发布会介绍2024年国民经济运行情况。 国家统计局相关负责人介绍,初步核算,2024年全年,国内生产总值1349084亿元,按不变价格计算,比上年增长5.0%。",
    site: "thepaper.cn", published_at: "2025-01-17",
  };
  const qq = {
    source_id: "s2", url: "https://new.qq.com/rain/a/20250117A02RWQ00", title: "5.0%!",
    snippet: "初步核算 2024年全年 国内生产总值1349084亿元 按不变价格计算 比上年增长5.0% 来源:央视新闻 编辑:王妍",
    site: "new.qq.com", published_at: "2025-01-17",
  };
  const { stance, result } = savedVote(claim, paper, { stance: "support", subject: "国内生产总值" });
  assert.equal(stance.stance, "support");
  assert.deepEqual(stance.uncovered, ["比二零一九年增长百分之五点零"]);
  assert.equal(stance.gap, "base_period");
  assert.equal(result.assessment_sources[0].fact_exclusion, "base_period_mismatch");
  assert.deepEqual(result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
  assert.equal(result.assessment, "undetermined");
  assert.equal(result.auto_open_eligible, false);
  // 两条保存下来的支持来源（二档＋三档）都排除了，整题不会落到 weak/strong_support
  const both = aggregateFactVerification({ claim, judged: [paper, qq].map((source) => {
    const [judged] = validateStances([{ source_id: source.source_id, stance: "support", subject: "国内生产总值", quote: source.snippet }], [source],
      { claimText: claim.text, anchors: [] });
    const factSource = factSourceFor(source, claim, catalog);
    return { ...source, ...judged, fact_source: factSource, tier: factSource.tier };
  }) });
  assert.equal(both.assessment, "undetermined");
  assert.ok(both.assessment_sources.every((source) => source.fact_exclusion === "base_period_mismatch"));
  // 相邻正例：同一基期（2024 报告期的「比上年」= 2023）→ 支持成立
  const sameBase = { ...claim, text: "国内生产总值是一百三十四万九千零八十四亿元比二零二三年增长百分之五点零" };
  assert.equal(savedVote(sameBase, paper, { stance: "support", subject: "国内生产总值" }).result.assessment, "weak_support");
});

test("XRAAK9M8/C2：跨组汇总的引文两个方向都不计票，整题待补证且不自动展开", () => {
  // 桩：模型当时判「反驳」，subject 取引文里逐字出现的「七大流域」。
  const claim = {
    text: "公报只给了全国合计数没有按流域拆开", kind: "event",
    context: { entity: null, trim: "断面水质这个比例 全国和流域不是一回事", qualifiers: ["那长江流域是什么水平呢", "我看到的说法里"], neighbours: ["那长江流域是什么水平呢", "我看到的说法里"] },
  };
  const southcn = {
    source_id: "s1", url: "https://news.southcn.com/node_179d29f1ce/927eb84cf8.shtml",
    title: "生态环境部公布2024年全国地表水环境质量状况 珠江流域水质为优_南方网",
    snippet: "1月24日,生态环境部公布了2024年全国地表水环境质量状况。总体看来,1—12月,3641个国家地表水考核断面中,水质优良(Ⅰ—Ⅲ类)断面比例为90.4%,同比上升1.0个百分点;劣Ⅴ类断面比例为0.6%,同比下降0.1个百分点。从主要江河水质状况来看,1—12月,长江、黄河、珠江、松花江、淮河、海河、辽河等七大流域及西北诸河、西南诸河和浙闽片河流水质优良(Ⅰ—Ⅲ类)断面比例为92.4%",
    site: "southcn.com", published_at: "2025-01-24",
  };
  const { stance, result } = savedVote(claim, southcn, { stance: "contradict", subject: "七大流域", diff: "scope" });
  assert.deepEqual([stance.stance, stance.downgraded, stance.prior_stance], ["irrelevant", "cross_group_aggregate", "contradict"]);
  assert.deepEqual(result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
  assert.equal(result.assessment, "undetermined");
  assert.equal(result.auto_open_eligible, false);
  // 即使把它当成一档原件，票数仍是零：排除来自分句绑定，不是档位。
  const asFirstTier = savedVote(claim, southcn, { stance: "contradict", subject: "七大流域" }, { fact_source: { tier: 1, group: "南方网" } });
  assert.deepEqual(asFirstTier.result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
  assert.equal(asFirstTier.result.auto_open_eligible, false);
  // 真正的反证：同一指标逐流域各有数值
  const perGroup = { ...southcn, snippet: "分流域看,长江流域为93.1%、黄河流域为90.2%、珠江流域为91.5%。" };
  assert.equal(savedVote(claim, perGroup, { stance: "contradict", subject: "长江流域" }).result.assessment, "weak_contradict");
});


test("Y6SXNZ8D/C1：模型省略 subject 时分句校验仍然生效，不给方向票", () => {
  // 审核 P1：之前「不给主体」会让事件日期/比较基期/分组披露的校验一起跳过，support 被直接采信。
  const { stance, result } = savedVote(moonClaim, xinhuaMoon, { stance: "support" });
  assert.equal(stance.stance, "irrelevant");
  assert.equal(stance.prior_stance, "support");
  assert.equal(stance.downgraded, "event_date_mismatch");
  assert.deepEqual(result.assessment_counts, { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 0, tier2: 0 } });
  assert.equal(result.assessment, "undetermined");
  // 相邻正例：省略主体但引文把同一日期绑到同一动作族，仍可算支持
  const landing = { ...xinhuaMoon, snippet: "1969年7月16日,阿波罗11号的登月舱在静海着陆。" };
  assert.equal(savedVote(moonClaim, landing, { stance: "support" }).result.assessment, "weak_support");
});

test("XRAAK9M8/C2：模型省略 subject 时分组披露校验仍然生效，反驳票不成立", () => {
  const claim = { text: "公报只给了全国合计数没有按流域拆开", kind: "scope" };
  const source = {
    source_id: "s1", url: "https://news.southcn.com/node_179d29f1ce/927eb84cf8.shtml",
    title: "生态环境部公布2024年全国地表水环境质量状况 珠江流域水质为优_南方网",
    snippet: "从主要江河水质状况来看,1—12月,长江、黄河、珠江、松花江、淮河、海河、辽河等七大流域及西北诸河、西南诸河和浙闽片河流水质优良(Ⅰ—Ⅲ类)断面比例为92.4%",
    site: "southcn.com", published_at: "2025-01-24",
  };
  const { stance } = savedVote(claim, source, { stance: "contradict", diff: "scope" });
  assert.equal(stance.stance, "irrelevant");
  assert.equal(stance.downgraded, "cross_group_aggregate");
  assert.equal(stance.prior_stance, "contradict");
});

test("factExclusion：邻行字幕不触发硬条件门槛，结构化短条件与显式年份仍生效", () => {
  const claim = {
    text: "2024 财年营收 609 亿美元", kind: "claim",
    context: { entity: null, qualifiers: ["所以看新闻特别容易串", "同比涨了 126%"], neighbours: ["所以看新闻特别容易串", "同比涨了 126%"] },
  };
  const source = {
    source_id: "s1", url: "https://www.pingwest.com/w/292630",
    title: "英伟达2024财年收入达609.22亿美元，增长126%",
    snippet: "财报显示,2024财年全年营收达609亿美元,增长126%。",
    site: "pingwest.com", published_at: "2024-02-22",
  };
  assert.equal(savedVote(claim, source, { stance: "support", subject: "2024财年" }).result.assessment, "weak_support");

  // 真正的结构化短条件词（不在 neighbours 中）仍被 condition_missing 拦截
  const strictClaim = { ...claim, context: { entity: null, qualifiers: ["默认模式"], neighbours: ["邻句提示"] } };
  const excluded = savedVote(strictClaim, source, { stance: "support", subject: "2024财年" });
  assert.equal(excluded.result.assessment, "undetermined");
  assert.equal(excluded.result.assessment_sources[0].fact_exclusion, "condition_missing");
});

test("factExclusion：同阶段修订统计允许反驳，跨阶段发布口径仍记 release_mismatch", () => {
  const claim = { text: "修订之后 2023 年 GDP 还是 1260582 亿元", kind: "claim" };
  const revisedSource = {
    source_id: "s1", url: "http://finance.people.com.cn/n1/2024/1226/c1004-40390144.html",
    title: "国家统计局:2023年国内生产总值(GDP)修订后为1294272亿元--经济·科技--人民网",
    snippet: "修订后的2023年国内生产总值为1294272亿元,比初步核算数增加33690亿元,增幅为2.7%。",
    site: "people.com.cn", published_at: "2024-12-26",
  };
  assert.equal(savedVote(claim, revisedSource, { stance: "contradict", subject: "GDP", diff: "number" }).result.assessment, "weak_contradict");

  const crossStageClaim = { text: "初步核算 2023 年 GDP 是 1260582 亿元", kind: "claim" };
  const crossStage = savedVote(crossStageClaim, revisedSource, { stance: "contradict", subject: "GDP", diff: "number" });
  assert.equal(crossStage.result.assessment, "undetermined");
  assert.equal(crossStage.result.assessment_sources[0].fact_exclusion, "release_mismatch");
});

test("4SQDJ3AQ/C1：预测销量引文在有无 subject 时均不得反驳实际销量", () => {
  const claim = {
    text: "所以 2024 年全球新能源汽车销量是 1287 万辆", kind: "claim",
    context: { entity: null, trim: "新能源车那个销量是全球还是国内", qualifiers: ["同比增长 35.5%", "这个说法我不敢接"], neighbours: ["同比增长 35.5%", "这个说法我不敢接"] },
  };
  const forecast = {
    source_id: "s1", url: "https://finance.sina.com.cn/jjxw/2025-01-04/doc-inecuytv3813590.shtml",
    title: "机构:2024年全球新能源汽车销量将突破1750万辆新能源_新浪财经_新浪网",
    snippet: "2024年,全球新能源汽车销量将突破1750万辆",
    site: "sina.com.cn", published_at: "2025-01-04",
  };
  for (const stub of [{ stance: "contradict", subject: "全球新能源汽车销量", diff: "number" }, { stance: "contradict", diff: "number" }]) {
    const { stance, result } = savedVote(claim, forecast, stub);
    assert.equal(stance.stance, "irrelevant");
    assert.equal(stance.downgraded, "condition_mismatch");
    assert.equal(result.assessment, "undetermined");
    assert.equal(result.auto_open_eligible, false);
  }
});

test("官方主站与社区子域分层：部委/计量/开发文档进一档，社区论坛与观点栏锁定三档", () => {
  assert.equal(factSourceFor(page("www.gov.cn/zhengce/jiedu/tujie/202501/a.htm", "2024年财政收入", "财政部发布数据"), { text: "2024年全国一般公共预算收入" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("hainan.chinatax.gov.cn/xxgk/1.html", "个税标准通知", "个人所得税基本减除费用"), { text: "个税基本减除费用标准" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("developer.android.google.cn/about/versions/15/features", "Android 15 功能", "API 级别 35"), { text: "安卓 15 对应 API 35" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("www.apple.com/cn/iphone-16/specs/", "iPhone 16 技术规格", "屏幕亮度 1000 尼特"), { text: "最大亮度典型值是一千尼特", context: { trim: "iPhone 十六的屏幕亮度" } }, catalog).tier, 1);
  assert.equal(factSourceFor(page("support.microsoft.com/zh-cn/windows/123", "Windows 11 24H2 更新", "内部版本号 26100"), { text: "Windows 11 24H2 内部版本号是 26100" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("www.nim.ac.cn/node/123", "国际单位制千克的重新定义", "普朗克常数定义千克"), { text: "千克用普朗克常数定义" }, catalog).tier, 1);
  // 社区讨论子域严格留在三档，不向父域借档
  assert.equal(factSourceFor(page("discussionschinese.apple.com/thread/1", "iPhone 16 充电讨论", "网友实测"), { text: "iPhone 16 充电功率" }, catalog).tier, 3);
  assert.equal(factSourceFor(page("quan.ithome.com/0/1/2.htm", "Windows 11 讨论", "用户发帖"), { text: "Windows 11 版本号" }, catalog).tier, 3);
  // 编辑部子域命中二档
  assert.equal(factSourceFor(page("m.nbd.com.cn/articles/2025-12-26/1.html", "每日经济新闻报道", "记者采写"), stats, catalog).tier, 2);
  assert.equal(factSourceFor(page("soft.ithome.com/html/1.htm", "Python 3.14 发布", "正式版特性"), python, catalog).tier, 2);
});

test("表外地方政务转发中央政策或国家标准归二档并按原机构归组，地方本级口径保持三档", () => {
  const claim = { text: "百白破疫苗是四剂次", kind: "event" };
  const noticeA = page("ft.gov.cn/public/118323028/1.html", "国家卫生健康委关于印发国家免疫规划疫苗儿童免疫程序的通知_凤台县人民政府", "现转发国家卫生健康委通知，全国适龄儿童按四剂次接种。");
  const noticeB = page("other-county.gov.cn/public/2.html", "国家卫生健康委关于印发国家免疫规划疫苗儿童免疫程序的通知_某县人民政府", "现转发国家卫生健康委通知，全国适龄儿童按四剂次接种。");
  const infoA = factSourceFor(noticeA, claim, catalog);
  const infoB = factSourceFor(noticeB, claim, catalog);
  assert.equal(infoA.tier, 2);
  assert.equal(infoA.group, "国家卫生健康委员会");
  assert.equal(infoB.group, "国家卫生健康委员会");
  // 多地政务镜像转发同一部委通知只计 1 票（weak_support 而非 strong_support）
  assert.equal(assess(claim, [noticeA, noticeB]).assessment, "weak_support");

  const stdNotice = page("cgj.hebi.gov.cn/zfxxgk/1.html", "全文发布｜GB 5749-2022《生活饮用水卫生标准》", "新版强制性国家标准 GB 5749-2022 正式发布。");
  assert.equal(factSourceFor(stdNotice, { text: "GB 5749-2022 是强制性标准" }, catalog).tier, 2);

  // 地方本级统计（「全省」「本区」）不得用来证伪或证实全国口径
  const provincial = page("tjj.fj.gov.cn/xxgk/1.html", "福建省统计局：工业企业成本", "2024年，全省规模以上工业企业成本为86.06元。");
  assert.equal(factSourceFor(provincial, { text: "2024年全国工业企业成本是85.16元" }, catalog).tier, 3);
});

test("门户站点可识别规范中文新闻电头与权威机构标题前缀，并按原出处归组去重", () => {
  const claim = { text: "2024年全年全国城镇调查失业率平均值为5.1%", kind: "number" };
  const byDateline = page("c.m.163.com/news/a/1.html", "全国城镇调查失业率平均值5.1%", "北京商报讯（记者金朝力）1月17日，国家统计局公布数据，2024年全年全国城镇调查失业率平均值为5.1%。");
  const byHeadline = page("finance.sina.cn/2025-01-17/2.d.htm", "国家统计局：2024年全国城镇调查失业率平均值为5.1%", "1月17日公布的数据显示，全国城镇调查失业率平均值为5.1%。");
  const datelineInfo = factSourceFor(byDateline, claim, catalog);
  const headlineInfo = factSourceFor(byHeadline, claim, catalog);
  assert.equal(datelineInfo.tier, 2);
  assert.equal(datelineInfo.origin, "北京商报");
  assert.equal(headlineInfo.tier, 2);
  assert.equal(headlineInfo.origin, "国家统计局");

  // 多家门户同时采用同一电头只计 1 票
  const sameDatelineMirror = page("m.sohu.com/a/3.html", "失业率数据公布", "北京商报讯（记者金朝力）2024年全年全国城镇调查失业率平均值为5.1%。");
  assert.equal(assess(claim, [byDateline, sameDatelineMirror]).assessment, "weak_support");

  // 自媒体营销特征与未署名泛称（"官方："）仍留在三档
  const weMedia = page("www.sohu.com/a/4.html", "国家卫健委：疫苗免疫程序调整了", "小编现重点强调，点击上方关注我们吧！");
  assert.equal(factSourceFor(weMedia, claim, catalog).tier, 3);
  const genericOfficial = page("new.qq.com/rain/a/5.html", "官方：有了新进展", "据多方消息称。");
  assert.equal(factSourceFor(genericOfficial, claim, catalog).tier, 3);
});

test("K7Q2M4XZ/C1：完整日历日期支持须在来源文本出现，不得借 published_at 元数据替代", () => {
  const claim = { text: "Python 3.12.0 的正式版是 2023 年 10 月 2 日发的", kind: "time" };
  const noDateBody = {
    source_id: "s1",
    ...page("www.python.org/downloads/release/python-3120/", "Python Release Python 3.12.0", "This is the stable release of Python 3.12.0."),
    published_at: "2023-10-02",
  };
  const missing = savedVote(claim, noDateBody, { stance: "support", subject: "Python 3.12.0" });
  assert.equal(missing.result.assessment, "undetermined");
  assert.equal(missing.result.assessment_sources[0].fact_exclusion, "condition_missing");

  const yearOnlyBody = { ...noDateBody, snippet: "Python 3.12.0 was released in 2023." };
  const missingDay = savedVote(claim, yearOnlyBody, { stance: "support", subject: "Python 3.12.0" });
  assert.equal(missingDay.result.assessment, "undetermined");
  assert.equal(missingDay.result.assessment_sources[0].fact_exclusion, "condition_missing");

  // 正例：英文或中文完整日期出现在正文里则放行
  const enDated = { ...noDateBody, snippet: "This is the stable release of Python 3.12.0. Released: Oct. 2, 2023." };
  assert.equal(savedVote(claim, enDated, { stance: "support", subject: "Python 3.12.0" }).result.assessment, "strong_support");

  const cjkClaim = { text: "Python 三点一四 在二〇二五年十月七日发布", kind: "time" };
  const cjkSource = { source_id: "s1", ...page("docs.python.org/3/whatsnew/3.14.html", "Python 3.14 发布", "Python 3.14 于2025年10月7日正式发布。") };
  assert.equal(savedVote(cjkClaim, cjkSource, { stance: "support", subject: "Python 3.14" }).result.assessment, "strong_support");
});

test("H2XB7QK5 / 9A8GU7UC / V7M2XR8K：空格分组整数误支持、均值vs时点冲突、超额完成预算缺证在 AI 校验与核验聚合同步拦截", () => {
  // 1) H2XB7QK5/C1：9192631710 vs 引文 9 192 631 770（同摘无锚点与有锚点都不得给支持）
  const siWrongClaim = "一秒定义为铯133原子基态超精细能级跃迁辐射的9192631710个周期";
  const siSrc = {
    source_id: "s_si",
    ...page(
      "www.nim.ac.cn/node/123",
      "时间单位“秒”的定义",
      "The second is defined by taking the fixed numerical value of the caesium frequency to be 9 192 631 770 when expressed in the unit Hz.",
    ),
  };
  const [siChecked] = validateStances([{ source_id: "s_si", stance: "support", quote: "to be 9 192 631 770 when expressed in the unit Hz.", subject: "秒" }], [siSrc], { claimText: siWrongClaim });
  assert.equal(siChecked.stance, "irrelevant");
  assert.equal(siChecked.downgraded, "value_mismatch");
  assert.equal(savedVote({ text: siWrongClaim, kind: "number" }, siSrc, { stance: "support", subject: "秒", quote: siSrc.snippet }).result.assessment, "undetermined");

  // 正例（M9W4JD6P/C1）：9192631770 vs 9 192 631 770 允许支持
  const siRightClaim = "一秒定义为铯133原子基态超精细能级跃迁辐射的9192631770个周期";
  const [siRightChecked] = validateStances([{ source_id: "s_si", stance: "support", quote: "to be 9 192 631 770 when expressed in the unit Hz.", subject: "秒" }], [siSrc], { claimText: siRightClaim });
  assert.equal(siRightChecked.stance, "support");

  // 2) 9A8GU7UC/C1：全年平均 vs 年末时点，哪怕同摘要后续句出现其他指标的“平均值”也应拦截
  const meanClaim = "全年平均的全国就业人员是73439万人";
  const employmentSrc = {
    source_id: "s_emp",
    ...page(
      "www.stats.gov.cn/xxgk/1.html",
      "2024年国民经济运行情况",
      "2024年末全国就业人员73439万人；全年全国城镇调查失业率平均值为5.1%。",
    ),
  };
  const [empChecked] = validateStances([{ source_id: "s_emp", stance: "support", quote: "2024年末全国就业人员73439万人", subject: "全国就业人员" }], [employmentSrc], { claimText: meanClaim });
  assert.equal(empChecked.stance, "irrelevant");
  assert.equal(empChecked.downgraded, "condition_mismatch");
  assert.equal(savedVote({ text: meanClaim, kind: "number" }, employmentSrc, { stance: "support", subject: "全国就业人员", quote: "2024年末全国就业人员73439万人" }).result.assessment, "undetermined");

  // 3) V7M2XR8K/C1：219702亿元相同但未覆盖“超额完成预算”降为 partial_coverage；引文写“完成年初预算的101.2%”时放行
  const budgetClaim = "2024年全国一般公共预算收入是219702亿元且超额完成了预算";
  const budgetActualOnly = {
    source_id: "s_bud_1",
    ...page("www.gov.cn/zhengce/1.html", "2024年财政收支情况", "2024年，全国一般公共预算收入219702亿元，比上年增长1.3%。"),
  };
  const [budChecked] = validateStances([{ source_id: "s_bud_1", stance: "support", quote: "2024年，全国一般公共预算收入219702亿元，比上年增长1.3%。", subject: "全国一般公共预算收入" }], [budgetActualOnly], { claimText: budgetClaim });
  assert.equal(budChecked.stance, "irrelevant");
  assert.equal(budChecked.downgraded, "partial_coverage");

  const budgetWithTarget = {
    source_id: "s_bud_2",
    ...page("www.gov.cn/zhengce/2.html", "2024年预算执行报告", "2024年，全国一般公共预算收入219702亿元，完成年初预算的101.2%。"),
  };
  const [budRightChecked] = validateStances([{ source_id: "s_bud_2", stance: "support", quote: "2024年，全国一般公共预算收入219702亿元，完成年初预算的101.2%。", subject: "全国一般公共预算收入" }], [budgetWithTarget], { claimText: budgetClaim });
  assert.equal(budRightChecked.stance, "support");
});

test("selectFactSources：中文版本号/规格单位覆盖率打分与原发布机构优先", () => {
  // 1) 同组多条候选（3.15 vs 3.14）中选中真正匹配中文版本号与年份的 3.14 报道
  const verClaim = { text: "Python 三点一四 在二〇二五年十月七日发布", kind: "time" };
  const ver315 = page("tech.ifeng.com/c/example315", "Python 3.15稳定版发布", "IT之家 10 月 10 日消息，当地时间 10 月 9 日，Python 3.15.0 正式发布。");
  const ver314 = page("soft.ithome.com/archiver/example314", "Python 3.14 稳定版发布", "IT之家 10 月 7 日消息，当地时间 2025 年 10 月 7 日，Python 软件基金会宣布 Python 3.14.0 正式发布。");
  const verSel = selections(verClaim, [ver315, ver314]);
  assert.equal(verSel.judged.length, 1);
  assert.equal(verSel.judged[0].url, ver314.url);

  // 2) 中文规格单位（十六 -> 16，一千尼特 -> 1000 尼特）在同组官方页中选中含对应规格段的页面
  const specClaim = { text: "iPhone 十六 的最大亮度典型值是一千尼特", kind: "number" };
  const specDimsOnly = page("www.apple.com/mo/iphone-16/specs/", "iPhone 16 技术规格", "iPhone 16 宽度 71.6 毫米，高度 147.6 毫米，厚度 7.80 毫米，重量 170 克。");
  const specNits = page("support.apple.com/zh-cn/121029", "iPhone 16 - 技术规格 - 官方 Apple 支持 (中国)", "显示屏：超视网膜 XDR 显示屏，1000 尼特最大亮度 (典型)，1600 尼特峰值亮度 (HDR)。");
  const specSel = selections(specClaim, [specDimsOnly, specNits]);
  assert.equal(specSel.judged.length, 1);
  assert.equal(specSel.judged[0].url, specNits.url);

  // 3) 同等覆盖与档位时，原发布机构页优先于标注转载的同组媒体页
  const gdpClaim = { text: "修订后 2023 年 GDP 是 1294272 亿元", kind: "number" };
  const gdpRepost = page("www.sohu.com/a/example_gdp", "国家统计局:2023年国内生产总值(GDP)修订后为1294272亿元", "人民网北京12月26日电 据国家统计局消息，修订后的2023年国内生产总值为1294272亿元。");
  const gdpOrigin = page("finance.people.com.cn/n1/2024/1226/example_gdp.html", "国家统计局:2023年国内生产总值(GDP)修订后为1294272亿元", "人民网北京12月26日电 据国家统计局消息，修订后的2023年国内生产总值为1294272亿元。");
  const gdpSel = selections(gdpClaim, [gdpRepost, gdpOrigin]);
  assert.equal(gdpSel.judged.length, 1);
  assert.equal(gdpSel.judged[0].url, gdpOrigin.url);
});

test("validateStances：多型号同段对照只允许摘录对应型号分句，错摘邻近型号仍拦截", () => {
  const src = {
    source_id: "s_phone",
    title: "iPhone 16 Pro Max续航逆天!播放视频可达33小时",
    snippet: "据苹果官方网站的参数信息,iPhone 16 Pro Max可以播放视频最长可达33小时。与此相比,iPhone 16 Pro的续航时间有所下降,它可以播放视频最长可达27小时。",
  };
  const claimText = "iPhone十六Pro的视频播放最长可达二百七十小时";
  const good = validateStances([{
    source_id: "s_phone",
    stance: "contradict",
    subject: "iPhone 16 Pro",
    quote: "iPhone 16 Pro的续航时间有所下降,它可以播放视频最长可达27小时",
    diff: "number",
  }], [src], { claimText });
  assert.equal(good[0].stance, "contradict");

  const bad = validateStances([{
    source_id: "s_phone",
    stance: "contradict",
    subject: "iPhone 16 Pro",
    quote: "iPhone 16 Pro Max可以播放视频最长可达33小时",
    diff: "number",
  }], [src], { claimText });
  assert.equal(bad[0].stance, "irrelevant");
  assert.equal(bad[0].downgraded, "quote_subject_mismatch");
});

test("v2 来源名单修订：补齐一档机关/标准库/厂商/国际组织、子域继承与垂类游戏站降档", () => {
  assert.equal(factSourceFor(page("flk.npc.gov.cn/detail2.html?id=1", "中华人民共和国著作权法", "第五十条规定"), { text: "著作权法规定" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("openstd.samr.gov.cn/bzgk/gb/newGbInfo", "GB 2760-2024", "国家标准信息"), { text: "GB 2760" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("gb688.cn/bzgk/gb/std_list", "GB 2760-2024", "国家标准全文"), { text: "GB 2760" }, catalog).publisher, "国家市场监督管理总局");
  assert.equal(factSourceFor(page("www.mi.com/cn/xiaomi-15/specs/", "Xiaomi 15 参数", "小米 15 规格"), { text: "小米 15 电池容量" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("investor.nvidia.com/news/press-release-details/2025/default.aspx", "NVIDIA Reports Q4", "NVIDIA Blackwell"), { text: "NVIDIA 财报" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("data.worldbank.org/indicator/SP.POP.TOTL", "World Bank Open Data", "人口总数"), { text: "世界人口" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("www.ietf.org/rfc/rfc9110.html", "RFC 9110", "HTTP Semantics"), { text: "HTTP 标准" }, catalog).tier, 1);

  assert.equal(factSourceFor(page("cpu.zol.com.cn/888/1.html", "处理器评测", "中关村在线评测"), { text: "处理器" }, catalog).tier, 2);
  assert.equal(factSourceFor(page("finance.people.com.cn/n1/2025/0101/a.html", "经济数据", "人民网报道"), { text: "GDP" }, catalog).tier, 2);
  assert.equal(factSourceFor(page("it.ithome.com/0/123.htm", "新品发布", "IT之家消息"), { text: "新品" }, catalog).tier, 2);
  assert.equal(factSourceFor(page("it.ithome.com/bbs/123.htm", "论坛讨论", "IT之家论坛"), { text: "新品" }, catalog).tier, 3);

  assert.equal(factSourceFor(page("www.3dmgame.com/news/2025/1.html", "硬件爆料", "3DM 新闻"), { text: "显卡规格" }, catalog).tier, 3);
  assert.equal(factSourceFor(page("in.ali213.net/yjjc/202408/21927.html", "苹果m4芯片是几纳米_游侠网", "4nm"), { text: "苹果 M4 制程" }, catalog).tier, 3);
});

test("2026-12-08a 来源目录扩宽与出处识别：新增一二级域名、门户导语出处与社区隔离", () => {
  // 1) 一档新增：同源官方子域、部委、任务子域与同行评议期刊
  assert.equal(factSourceFor(page("www.apple.com.cn/macbookair/specs.html", "MacBook Air (M4) 技术规格", "M4 芯片规格"), { text: "MacBook Air M4 芯片规格" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("www.apple.com.cn/shop/buy-mac/macbook-air/MC6L4CH/A", "定制 MacBook Air", "购买页面"), { text: "MacBook Air M4 芯片规格" }, catalog).tier, 3);
  assert.equal(factSourceFor(page("docs.microsoft.com/zh-cn/dotnet/whats-new", ".NET 9 新增功能", ".NET 9 正式发布"), { text: ".NET 9 新特性" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("jwst.nasa.gov/content/science/index.html", "James Webb Space Telescope", "NASA JWST"), { text: "韦伯望远镜" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("link.springer.com/article/10.1007/s00000", "The Revision of the SI", "Peer-reviewed article"), { text: "国际单位制修订" }, catalog).tier, 1);
  assert.equal(factSourceFor(page("www.cnipa.gov.cn/art/2025/1.html", "2024年专利统计", "国家知识产权局发布"), { text: "2024年发明专利授权量" }, catalog).tier, 1);

  // 2) 今日头条按 attribution:true 分流：可追溯出处进二档，无出处或含营销话术留三档
  const ttAgency = factSourceFor(page("www.toutiao.com/article/1/", "长江流域水质为优 - 今日头条", "生态环境部今日向媒体公布了2024年全国地表水环境质量状况。"), { text: "2024年全国地表水优良断面比例" }, catalog);
  assert.equal(ttAgency.tier, 2);
  assert.equal(ttAgency.origin, "生态环境部");
  const ttDateline = factSourceFor(page("www.toutiao.com/article/2/", "Debian 11 结束支持 - 今日头条", "IT之家 9 月 1 日消息，Debian 11 结束官方 LTS 支持。"), { text: "Debian 11 结束支持" }, catalog);
  assert.equal(ttDateline.tier, 2);
  assert.equal(ttDateline.origin, "IT之家");
  assert.equal(factSourceFor(page("www.toutiao.com/article/3/", "温馨提示！明天截止 - 今日头条", "快去办理专项附加扣除。"), stats, catalog).tier, 3);
  assert.equal(factSourceFor(page("www.toutiao.com/article/4/", "国家统计局公布数据", "国家统计局最新数据显示，小编提醒大家点击上方关注我们。"), stats, catalog).tier, 3);

  // 3) CREDIT 粘连与中文顿号、_网易订阅不误杀、图片来源不误判
  const gluedCredit = factSourceFor(page("www.163.com/dy/article/JNS8S1D80514RF2M.html", "最新标准今起实施！市场监管总局_网易订阅", "新标准有哪些变化一起来看看吧来源:中国政府网、市场监管总局编辑:陈美莹"), { text: "GB 2760-2024 实施日期" }, catalog);
  assert.equal(gluedCredit.tier, 2);
  assert.equal(gluedCredit.origin, "中国政府网");
  assert.equal(factSourceFor(page("www.163.com/dy/article/2.html", "网传消息_网易订阅", "本文配图图片来源：新华社，内容为个人整理。"), stats, catalog).tier, 3);

  // 4) 新增部委别名联动门户标题/导语识别，且导语机构引述不误伤 gov.cn 一档
  const ifengCnipa = factSourceFor(page("finance.ifeng.com/c/1", "国家知识产权局:2024年共授权发明专利104.5万件", "最新专利统计数据公布。"), { text: "2024年发明专利授权量" }, catalog);
  assert.equal(ifengCnipa.tier, 2);
  assert.equal(ifengCnipa.origin, "国家知识产权局");
  const qqLead = factSourceFor(page("new.qq.com/rain/a/1", "减税降费超2.6万亿元", "从国家税务总局获悉，2024年减税降费及退税26293亿元。"), { text: "2024年减税降费" }, catalog);
  assert.equal(qqLead.tier, 2);
  assert.equal(qqLead.origin, "国家税务总局");
  assert.equal(factSourceFor(page("www.gov.cn/zhengce/jiedu/202501/a.htm", "2024年财政收入", "财政部发布2024年财政收支数据。"), { text: "2024年全国一般公共预算收入" }, catalog).tier, 1);

  // 5) 社区子域严格隔离 + attribution_hint 本地出处兜底
  assert.equal(factSourceFor(page("www.infoq.cn/article/1", "技术文章", "InfoQ 报道"), python, catalog).tier, 2);
  assert.equal(factSourceFor(page("xie.infoq.cn/article/1", "个人专栏", "写作社区投稿"), python, catalog).tier, 3);
  assert.equal(factSourceFor(page("www.autohome.com.cn/drive/202501/1.html", "实测续航", "汽车之家评测"), { text: "纯电续航" }, catalog).tier, 2);
  assert.equal(factSourceFor(page("club.autohome.com.cn/bbs/thread-1.html", "车主讨论", "论坛发帖"), { text: "纯电续航" }, catalog).tier, 3);

  const byHint = factSourceFor({ ...page("news.163.com/25/0117/1.html", "宏观数据解读", "正文中未截到尾部出处。"), attribution_hint: "来源：新华社" }, stats, catalog);
  assert.equal(byHint.tier, 2);
  assert.equal(byHint.origin, "新华社／新华网");
});
