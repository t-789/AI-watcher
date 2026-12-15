import test from "node:test";
import assert from "node:assert/strict";
import { hasUncertainYear, scopeMatch, scopeReport } from "../../src/core/claim-context.js";
import { aggregateFactVerification, pickPopup } from "../../src/core/verify.js";
import { gapOf } from "../../src/core/verify-plan.js";
import { renderAssessmentBasis, renderGuardianSummary } from "../../src/core/verify-text.js";
import { validateStances } from "../../src/server/ai.js";

function review(year, quotedYear, stance, title = "年度报告") {
  const claim = {
    text: "甲公司" + year + "年营业收入增长4.5%", kind: "number", query: "甲公司 2024年 营业收入",
    context: { entity: "甲公司", qualifiers: [], neighbours: ["从2024年说起"] },
  };
  const quote = "甲公司" + quotedYear + "年营业收入增长" + (stance === "support" ? "4.5%" : "6.2%");
  const sources = ["主营业务年度盘点", "证券市场最新公告"].map((heading, i) => ({
    source_id: "s" + i, url: "https://example.org/" + i, title: heading + title, snippet: quote, tier: 2,
    fact_source: { tier: 2, group: "来源" + i },
  }));
  const votes = validateStances(sources.map(({ source_id }) => ({
    source_id, quote, subject: "甲公司", stance, diff: "number",
  })), sources, { claimText: claim.text, claimContext: claim.context, claimQuery: claim.query, claimKind: claim.kind });
  return aggregateFactVerification({ claim, judged: sources.map((s, i) => ({ ...s, ...votes[i] })) });
}

test("统计年份疑似缺位时不采信搜索词、邻句或报道补出的年份，两个方向均保留待补证", () => {
  for (const year of ["202", "二〇四", "１９９"]) {
    for (const direction of ["support", "contradict"]) {
      const result = review(year, "2024", direction);
      assert.equal(result.claim.text, "甲公司" + year + "年营业收入增长4.5%");
      assert.equal(result.assessment, "undetermined");
      assert.equal(result.assessment_reason, "year_uncertain");
      assert.equal(result.verdict, "undetermined");
      assert.equal(result.auto_open_eligible, false);
      assert.equal(pickPopup([result], "guardian"), null);
      assert.equal(gapOf(result), null);
      assert.match(renderAssessmentBasis(result), /年份.*原音/);
      assert.equal(renderGuardianSummary(result).alert, false);
      for (const s of result.assessment_sources) {
        assert.equal(s.stance, direction);
        assert.equal(s.fact_vote, false);
        assert.equal(s.fact_exclusion, "transcription_uncertain");
      }
    }
  }
});

test("同一年的中文与阿拉伯数字互证，错年不能借标题中出现的正确年份计票", () => {
  for (const [claim, source] of [["二零二四", "2024"], ["2024", "二〇二四"], ["二〇二四", "二零二四"]]) {
    assert.equal(review(claim, source, "support").assessment, "strong_support");
    assert.equal(review(claim, source, "contradict").assessment, "strong_contradict");
  }
  for (const direction of ["support", "contradict"]) {
    for (const year of ["2023", "二零二三", "二〇二三"]) {
      assert.equal(review("二零二四", year, direction, "2024年年度报告").assessment, "undetermined");
    }
  }
});

test("断言中的中文年份要求来源提供年份，只有网页发布时间不能补齐", () => {
  const source = {
    title: "年度报告", quote: "甲公司营业收入增长4.5%", published_at: "2024-12-31",
    tier: 1, fact_source: { tier: 1, group: "年报" }, url: "https://example.org/report", stance: "support",
  };
  for (const year of ["2024", "二〇二四"]) {
    const claim = { text: "甲公司" + year + "年营业收入增长4.5%", kind: "number" };
    const result = aggregateFactVerification({ claim, judged: [source] });
    assert.equal(result.assessment_sources[0].fact_exclusion, "condition_missing");
  }
});

test("百分点比较的中文基期可以由本期年份和比上年确定，跨年仍排除", () => {
  const source = {
    title: "年度公报", quote: "2024年就业率比上年下降0.3个百分点", stance: "contradict",
    tier: 2, fact_source: { tier: 2, group: "公报" }, url: "https://example.org/work",
  };
  for (const [year, expected] of [["二零二三", "weak_contradict"], ["二零二二", "undetermined"]]) {
    const claim = { text: "就业率比" + year + "年上升零点三个百分点", kind: "number" };
    assert.equal(aggregateFactVerification({ claim, judged: [source] }).assessment, expected);
  }
});

test("年份限定保留原文，中文零的两种写法都能识别", () => {
  for (const token of ["二〇二四年", "二零二四", "2024年"]) {
    const anchors = [{ kind: "year", quote: token }];
    assert.deepEqual(scopeMatch("二零二四年发布", anchors).matched, [token]);
    assert.deepEqual(scopeReport("2024年发布", anchors).matched, [token]);
    assert.deepEqual(scopeReport("二〇二三年发布", anchors).mismatched, [token]);
  }
});

test("不误拦明确历史纪年、时长、序数、普通数字和完整年份", () => {
  for (const text of ["公元202年的经济", "公元前202年经济变化", "过去202年经济增长", "经济在202年间增长",
    "202年前的经济", "经济连续增长了202年之久", "成立第202年营收", "202年发生了这场战役",
    "经济增长0.202年", "营业收入202万元", "2022年的经济", "二零二二年经济增长"]) {
    assert.equal(hasUncertainYear(text), false, text);
  }
  assert.equal(hasUncertainYear("某地202年的经济 实际上就萎缩了1.4%"), true);
});

test("年份不明不覆盖服务故障原因", () => {
  const claim = { text: "甲公司202年营收增长4.5%" };
  assert.equal(aggregateFactVerification({ claim, search: { ok: false } }).assessment_reason, "search_unavailable");
  assert.equal(aggregateFactVerification({ claim, judgeOk: false }).assessment_reason, "judge_unavailable");
});
