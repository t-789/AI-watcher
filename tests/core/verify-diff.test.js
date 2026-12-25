import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVerificationHighlight,
  deriveDeterministicMismatch,
  locateSpanInText,
  sanitizeMismatch,
} from "../../src/core/verify-diff.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import { validateKnowledgeStances, validateStances } from "../../src/server/ai.js";

test("locateSpanInText：精确匹配、全半角与空白折叠映射回原偏移、防滥标比例拦截", () => {
  const exact = locateSpanInText("2025 年全国粮食产量 8 亿吨", "8 亿吨");
  assert.deepEqual(exact, { text: "8 亿吨", start: 13, end: 17 });

  const folded = locateSpanInText("原生刷新率达到　180Hz", "180hz");
  assert.ok(folded);
  assert.equal(folded.text, "180Hz");
  assert.equal("原生刷新率达到　180Hz".slice(folded.start, folded.end), "180Hz");

  // 占比超过 75% 视作整句滥标，直接拦截
  const tooWide = locateSpanInText("味精会致癌", "味精会致癌", { maxRatio: 0.75 });
  assert.equal(tooWide, null);
});

test("sanitizeMismatch：逐字校验 span，丢弃编造片段与含禁用词 summary", () => {
  const ok = sanitizeMismatch(
    { claim_span: "8 亿吨", source_span: "70650 万吨", summary: "视频称 8 亿吨，统计局公报为 70650 万吨" },
    { claimText: "2025 年全国粮食产量 8 亿吨", quote: "2025 年全国粮食总产量 70650 万吨，比上年增加 1.6%" },
  );
  assert.deepEqual(ok, {
    claim_span: "8 亿吨",
    source_span: "70650 万吨",
    summary: "视频称 8 亿吨，统计局公报为 70650 万吨",
  });

  // 编造的 span 丢弃，含禁用词「错误」的 summary 丢弃 → 全空返回 null
  const bad = sanitizeMismatch(
    { claim_span: "9 亿吨", source_span: "不存在的词", summary: "视频说法是错误的谣言" },
    { claimText: "2025 年全国粮食产量 8 亿吨", quote: "2025 年全国粮食总产量 70650 万吨" },
  );
  assert.equal(bad, null);
});

test("deriveDeterministicMismatch：覆盖同量纲数值、日期、版本号，等价数值与歧义场景不误标", () => {
  const num = deriveDeterministicMismatch(
    "2025 年全国粮食产量达到 8 亿吨",
    "2025 年全国粮食总产量 70650 万吨，比上年增长 1.6%",
    { diff: "number" },
  );
  assert.equal(num?.claim_span?.text, "8 亿吨");
  assert.equal(num?.source_span?.text, "70650 万吨");
  assert.equal(num?.diff_type, "number");

  // 1000米 与 1公里 数值等价，不误标
  const eq = deriveDeterministicMismatch("全程共 1000米", "实测距离为 1公里", { diff: "number" });
  assert.equal(eq, null);

  const date = deriveDeterministicMismatch(
    "这项条例于 2022年5月1日 正式实施",
    "该条例自 2023年5月1日 起施行",
    { diff: "time" },
  );
  assert.equal(date?.claim_span?.text, "2022年5月1日");
  assert.equal(date?.source_span?.text, "2023年5月1日");
  assert.equal(date?.diff_type, "time");

  const ver = deriveDeterministicMismatch(
    "该特性是在 Python 3.11 中首次引入的",
    "官方发行说明指出该特性由 Python 3.12 引入",
    { diff: "number" },
  );
  assert.equal(ver?.claim_span?.text, "3.11");
  assert.equal(ver?.source_span?.text, "3.12");

  // 同一量纲出现多个数值时宁缺毋滥，不乱配对
  const ambig = deriveDeterministicMismatch(
    "A 模式 180Hz，B 模式 360Hz",
    "标准模式 144Hz，电竞模式 240Hz",
    { diff: "number" },
  );
  assert.equal(ambig, null);
});

test("validateStances 与 validateKnowledgeStances：校验并仅在合法 contradict 时透传 mismatch", () => {
  const sources = [
    { source_id: "s1", title: "星云电视X65参数", snippet: "星云电视X65的原生刷新率为 144Hz", site: "example.com" },
  ];
  const slot = validateStances([{
    source_id: "s1",
    stance: "contradict",
    subject: "星云电视X65",
    quote: "星云电视X65的原生刷新率为 144Hz",
    diff: "number",
    mismatch: { claim_span: "180Hz", source_span: "144Hz", summary: "原句称 180Hz，参数表为 144Hz" },
  }], sources, {
    claimText: "星云电视X65的原生刷新率是 180Hz",
    anchors: [{ kind: "entity", quote: "星云电视X65" }],
  });
  assert.equal(slot[0].stance, "contradict");
  assert.deepEqual(slot[0].mismatch, {
    claim_span: "180Hz",
    source_span: "144Hz",
    summary: "原句称 180Hz，参数表为 144Hz",
  });

  // Knowledge Track 透传合法 mismatch 并丢弃含禁用词 summary
  const kn = validateKnowledgeStances([{
    source_id: "s1",
    stance: "contradict",
    quote: "No evidence shows MSG causes cancer in humans",
    rationale: "权威机构指出没有证据表明味精致癌",
    conflict_type: "consensus",
    mismatch: { claim_span: "会致癌", source_span: "No evidence shows MSG", summary: "这是虚假谣言" },
  }], [{
    source_id: "s1",
    title: "WHO Food Safety",
    snippet: "No evidence shows MSG causes cancer in humans.",
    site: "who.int",
  }], { claimText: "长期吃味精会致癌" });
  assert.equal(kn[0].stance, "contradict");
  assert.deepEqual(kn[0].mismatch, {
    claim_span: "会致癌",
    source_span: "No evidence shows MSG",
  });
});

test("aggregateFactVerification 与 buildVerificationHighlight：模型优先、旧结论确定性兜底、逻辑类走 summary_only、支持项无 highlight", () => {
  const claim = { text: "2025 年全国粮食产量达到 8 亿吨", kind: "number" };
  // 无模型 mismatch 时，聚合层自动通过纯代码确定性兜底生成 span_pair
  const agg = aggregateFactVerification({
    claim,
    judged: [{
      source_id: "s1",
      title: "2025 年国民经济和社会发展统计公报",
      url: "https://www.stats.gov.cn/2025",
      site: "stats.gov.cn",
      tier: 1,
      stance: "contradict",
      diff: "number",
      quote: "2025 年全国粮食总产量 70650 万吨，比上年增加 1.6%。",
      fact_source: { tier: 1, publisher: "国家统计局", group: "stats.gov.cn" },
    }],
    now: Date.parse("2026-12-25T00:00:00Z"),
  });
  assert.equal(agg.assessment, "strong_contradict");
  assert.equal(agg.highlight?.mode, "span_pair");
  assert.equal(agg.highlight?.origin, "deterministic");
  assert.equal(agg.highlight?.diff_label, "数值不同");
  assert.equal(agg.highlight?.claim_span?.text, "8 亿吨");
  assert.equal(agg.highlight?.source_span?.text, "70650 万吨");

  // Knowledge Track 逻辑冲突走 summary_only
  const logicHl = buildVerificationHighlight({
    assessment: "strong_contradict",
    claim: { text: "打耳洞可以预防近视" },
    assessment_sources: [{
      url: "https://www.who.int/eye",
      title: "WHO 眼科指南",
      stance: "contradict",
      fact_vote: true,
      conflict_type: "mechanism",
      rationale: "医学指南指出耳部穴位穿孔与预防近视无关",
      quote: "There is no clinical evidence that ear piercing prevents myopia.",
      fact_source: { tier: 1, publisher: "世界卫生组织" },
    }],
  });
  assert.equal(logicHl?.mode, "summary_only");
  assert.equal(logicHl?.diff_label, "机制不同");
  assert.equal(logicHl?.origin, "rationale");
  assert.equal(logicHl?.summary, "医学指南指出耳部穴位穿孔与预防近视无关");

  // conflicting 输出双边 conflict_pair
  const conflictHl = buildVerificationHighlight({
    assessment: "conflicting",
    claim: { text: "某地区 2024 年降水量 800 毫米" },
    assessment_sources: [
      {
        url: "https://a.gov.cn/1",
        title: "气象公报",
        stance: "contradict",
        fact_vote: true,
        diff: "number",
        quote: "2024 年该地区降水量为 650 毫米",
        fact_source: { tier: 1, publisher: "气象局" },
      },
      {
        url: "https://b.org/2",
        title: "年度报告",
        stance: "support",
        fact_vote: true,
        quote: "2024 年实测降水量约 800 毫米",
        fact_source: { tier: 2, publisher: "地方年鉴" },
      },
    ],
  });
  assert.equal(conflictHl?.conflict_pair?.contradict, "资料写「650 毫米」");
  assert.ok(conflictHl?.conflict_pair?.support?.includes("800 毫米"));

  // 支持与待补证不生成 highlight
  assert.equal(buildVerificationHighlight({ assessment: "strong_support", claim, assessment_sources: [] }), null);
  assert.equal(buildVerificationHighlight({ assessment: "undetermined", claim, assessment_sources: [] }), null);
});
