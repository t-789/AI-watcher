import test from "node:test";
import assert from "node:assert/strict";
import { claimValues, hasMultipleSmallDifferences } from "../../src/core/claim-context.js";
import { validateStances } from "../../src/server/ai.js";
import { aggregateFactVerification } from "../../src/core/verify.js";

// 使用独立的二档来源，分别检查模型立场校验与聚合后的计票结果。
function check(text, quote, stance = "support", subject = "甲公司") {
  const source = {
    source_id: "s1", url: "https://example.org/report", title: subject, snippet: quote,
    tier: 2, fact_source: { tier: 2, group: "report" },
  };
  const [checked] = validateStances([{ source_id: "s1", subject, stance, quote, diff: "number" }],
    [source], { claimText: text, claimKind: "number", claimContext: {} });
  return aggregateFactVerification({ claim: { text, kind: "number" }, judged: [{ ...source, ...checked }] });
}

test("计数词与数值一并核对，中文、阿拉伯数字及常用英文单位可互证", () => {
  for (const [claim, same, other] of [
    ["新增客户三家", "新增客户3家", "新增客户8家"],
    ["设有3个部门", "设有三个部门", "设有8个部门"],
    ["建筑高度为六层", "建筑高度为6层", "建筑高度为16层"],
    ["质保二十四个月", "质保24 months", "质保36 months"],
    ["运行三个小时", "运行3小时", "运行8小时"],
    ["利率上调五个基点", "利率上调5基点", "利率下调5基点"],
  ]) {
    assert.equal(check("甲公司" + claim, "甲公司" + same).assessment, "weak_support", claim);
    assert.equal(check("甲公司" + claim, "甲公司" + other).assessment, "undetermined", claim);
    assert.equal(check("甲公司" + claim, "甲公司" + other, "contradict").assessment, "weak_contradict", claim);
  }
});

test("表格序号、缺少单位和不支持的量词不能代替计量证据", () => {
  for (const [text, quote] of [
    ["甲公司甲类一剂次，乙类三剂次", "甲公司 甲类 1 2 乙类 3 4"],
    ["甲公司有3家分店", "甲公司第3家分店开业"],
    ["甲公司有3家分店", "甲公司有3家供应商"],
    ["甲公司有3个部门", "甲公司有3个工作日"],
    ["甲公司有三十余家分店", "甲公司有3家分店"],
    ["甲公司购入8套设备", "甲公司购入3套设备"],
    ["甲公司有三家分店及八套设备", "甲公司有3家分店"],
  ]) {
    for (const stance of ["support", "contradict"]) {
      const result = check(text, quote, stance);
      assert.equal(result.assessment, "undetermined", text);
      assert.equal(result.assessment_sources[0].fact_vote, false);
    }
  }
  assert.equal(check("甲公司登记为三剂次", "甲公司登记为3剂次").assessment, "weak_support");
});

test("累计报告期不能拆成数量，也不能和单季混用", () => {
  const text = "甲公司前三个季度营业收入100亿元";
  assert.deepEqual(claimValues(text).map((v) => v.raw), ["100亿"]);
  assert.equal(check(text, "甲公司前三季度营业收入100亿元").assessment, "weak_support");
  assert.equal(check(text, "甲公司第三季度营业收入100亿元").assessment, "undetermined");
  assert.equal(claimValues("连续三个季度增长")[0].number, "3");
});

test("上限、相对时间、序号和型号不得被拆成独立计数", () => {
  assert.equal(check("甲公司包装不应超过3层", "甲公司包装不超过三层").assessment, "weak_support");
  assert.equal(check("甲公司车辆限7座以下", "甲公司车辆限7座以下").assessment, "weak_support");
  assert.deepEqual(claimValues("第3层、第2个、X7、2025年12月、上一个月"), []);
  assert.deepEqual(claimValues("上一个交易日上调五个基点").map((v) => v.unit), ["基点"]);
  assert.deepEqual(claimValues("一个3万亿参数的模型").map((v) => v.unit), ["万亿"]);
});

test("其他季度即使出现接近的增速，也不应抵消本季度的反证", () => {
  const text = "国内生产总值一季度同比增长百分之五点三二季度增长百分之五点四";
  const first = "分季度看，一季度同比增长5.3%，二季度增长4.7%";
  for (const suffix of ["", "，三季度增长4.6%，四季度增长5.4%"]) {
    const result = check(text, first + suffix, "contradict", "国内生产总值");
    assert.equal(result.assessment, "weak_contradict");
    assert.equal(result.assessment_sources[0].fact_vote, true);
  }
});

test("修订保护只计同指标同报告期的不同分项，一份差异不能反复计数", () => {
  const text = "一季度营业收入100亿元，二季度营业收入101亿元";
  assert.equal(hasMultipleSmallDifferences(text, "第1季度营业收入99亿元，第2季度营业收入100亿元"), true);
  assert.equal(hasMultipleSmallDifferences(text, "一季度营业收入100亿元，二季度营业收入101亿元"), false);
  assert.equal(hasMultipleSmallDifferences(text, "一季度净利润99亿元，二季度净利润100亿元"), false);
  assert.equal(hasMultipleSmallDifferences(text, "三季度营业收入99亿元，四季度营业收入100亿元"), false);
  assert.equal(hasMultipleSmallDifferences("营业收入100亿元，营业收入101亿元", "营业收入99亿元"), false);
  const boundary = "一季度营业收入1亿元，二季度营业收入2亿元";
  assert.equal(hasMultipleSmallDifferences(boundary, "一季度营业收入1.02亿元，二季度营业收入2.04亿元"), true);
  assert.equal(hasMultipleSmallDifferences(boundary, "一季度营业收入1.02亿元，二季度营业收入2.041亿元"), false);
  const close = check(text, "甲公司一季度营业收入99亿元，二季度营业收入100亿元", "contradict");
  assert.equal(close.assessment_sources[0].fact_exclusion, "release_mismatch");
});
