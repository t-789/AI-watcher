import assert from "node:assert/strict";
import { aggregateFactVerification } from "../../../../../src/core/verify.js";
import { caseOf, manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("VFY-02-01", "BND-04 同源转载只计一票，独立实测可增加票数", "tests/core/fact-verification.test.js",
    "同稿转载与独立实测按原件计票：support", "同稿转载与独立实测按原件计票：contradict"),
  regression("VFY-02-02", "BND-04 错年份、缺年份、参考链接与同原件冲突的对照", "tests/core/fact-verification.test.js",
    "一手与二档同口径相反走矛盾，错年份、缺年份和同原件冲突都排除",
    "单一一手反驳显示错误，无提醒；检索失败、参考链接与无来源保留各自原因"),
  regression("VFY-02-03", "BND-04 错对象全链路不升级，同款反证可升级", "tests/server/verify-guards.test.js",
    "A4 全链路：两条档位 2 来源都把另一款型号的反驳说成这款 → 不产生自动提示；换成同款引文才升级为 contradicted"),
  regression("VFY-02-04", "BND-04 正向一手资料进入计票，讨论帖只作参考", "tests/core/fact-verification.test.js",
    "Python 官方原件一票足以给正确，讨论帖只作参考，兼容四档只有实际旧档投票"),
  regression("VFY-02-05", "BND-04 字幕与来源术语疑似转写差异时保留差异，缺证据不计支持",
    "tests/core/evidence-match.test.js",
    "电动自行车：政策名更具体不再直接拒绝，但条款字面差异保留为缺证据",
    "数字不同不算「疑似转写差异」：20万 vs 882万、2024年版 vs 2024年7"),
  regression("VFY-02-06", "BND-04 疑似字幕单位差异不能转成有效方向票",
    "tests/core/fact-verification.test.js", "实际引文校验不采信相邻机型，疑似字幕单位差异不给票"),
  regression("VFY-02-07", "BND-04 来源只证明事件的一个环节时不支持整条断言",
    "tests/core/evidence-match.test.js", "嫦娥六号：两种名称对应同一任务，但着陆报道只覆盖后来的结果 → 不是整句支持"),
  manualCase("VFY-02-08", "BND-04 口播、字幕与来源对照，检查单位、漏否定词和纯音频差异",
    "tests/datasets/business/VFY/VFY-02/README.md"),
  caseOf("VFY-02-09", "BND-04 大量转载与参考链接不能跨过两份独立反驳门槛", () => {
    const claim = { text: "甲机在相同负载下比乙机多续航30%", kind: "number" };
    const source = ({ id, quote, group, tier }) => ({
      source_id: id, url: "https://example.test/evidence/" + id,
      title: group, snippet: quote, quote, stance: "contradict", fact_source: { tier, group },
    });
    const copies = Array.from({ length: 24 }, (_, index) => source({
      id: "copy-" + index, group: "甲实验室测试", tier: 2, quote: "甲机和乙机用相同负载，甲机续航比乙机长20%。",
    }));
    const reference = source({
      id: "reference", group: "讨论帖", tier: 3, quote: "看过别人的跑分，感觉甲机长不了30%。",
    });
    const independent = source({
      id: "independent", group: "乙实验室独立测量", tier: 2,
      quote: "固定工作负载，甲机从满电到关机为60分钟，乙机为50分钟，增幅为20%。",
    });
    const onlyCopies = aggregateFactVerification({ claim, judged: [...copies, reference] });
    assert.equal(onlyCopies.assessment, "weak_contradict");
    assert.deepEqual(onlyCopies.assessment_counts.contradict, { tier1: 0, tier2: 1 });
    assert.equal(onlyCopies.assessment_sources.find(({ source_id }) => source_id === "reference").fact_exclusion, "reference_only");
    assert.equal(onlyCopies.auto_open_eligible, false);

    const twoOrigins = aggregateFactVerification({ claim, judged: [independent, ...copies.toReversed(), reference] });
    assert.equal(twoOrigins.assessment, "strong_contradict");
    assert.deepEqual(twoOrigins.assessment_counts.contradict, { tier1: 0, tier2: 2 });
    assert.equal(twoOrigins.assessment_sources.find(({ source_id }) => source_id === "independent").fact_vote, true);
    assert.equal(twoOrigins.auto_open_eligible, true);
  }),
  regression("VFY-02-10", "BND-04 精确数值在门槛两侧及等于门槛时，按比较符与否定短语计票",
    "tests/core/fact-verification.test.js",
    "同指标阈值按大于、小于及含等号判断，满足关系的数值不能投反对票",
    "统计阈值的否定按完整短语解析，歧义留待补证"),
  regression("VFY-02-11", "BND-04 来源舍入区间跨过门槛时双向不计票，精确对照可判",
    "tests/core/fact-verification.test.js",
    "较粗展示值跨过阈值时两边都不能计票，已知精确计数和区间完全落在一侧时仍能判定"),
];
