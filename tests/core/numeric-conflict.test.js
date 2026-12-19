import test from "node:test";
import assert from "node:assert/strict";
import {
  comparisonBaseYears, hasMention, numericConflict, reportYears, scopeReport, toSimplifiedForMatch,
} from "../../src/core/claim-context.js";

const BULLETIN_TITLE = "中华人民共和国2023年国民经济和社会发展统计公报[1] - 人民日报 2024年03月01日 星期五";
const BULLETIN_SNIPPET = "# 中华人民共和国2023年国民经济和社会发展统计公报[1] 国家统计局 2024年2月29日 《 人民日报 》（ 2024年03月01日 第 10 版） 一、综合 年末全国人口[5]140967万人，比上年末减少208万人，其中城镇常住人口93267万人。全年出生人口902万人，出生率为6.39‰；死亡人口1110万人，死亡率为7.87‰，自然增长率为-1.48‰。（见表1）";
const N02_ANCHORS = [{ kind: "year", quote: "2023年" }, { kind: "entity", quote: "中国出生人口" }, { kind: "year", quote: "2022年" }];
const N02_CLAIM = "2023年中国出生人口为956万人，比2022年增加了52万人。";
const N02_CONTEXT = { entity: "中国出生人口", qualifiers: [], entity_aliases: { "中国出生人口": ["中国出生人口"] } };

function n02(claimText = N02_CLAIM, source = { title: BULLETIN_TITLE, snippet: BULLETIN_SNIPPET }) {
  return numericConflict({ claimText, anchors: N02_ANCHORS, claimContext: N02_CONTEXT, source });
}

const N04_CLAIM = "2026年10月，日美在距中国台湾约1100公里的与那国岛部署反舰导弹。";
const N04_ANCHORS = [
  { kind: "year", quote: "2026年10月" }, { kind: "entity", quote: "日美" }, { kind: "entity", quote: "与那国岛" },
  { kind: "condition", quote: "距中国台湾约1100公里" }, { kind: "model", quote: "反舰导弹" },
];
const N04_CONTEXT = { entity: "日美", qualifiers: [], entity_aliases: { "日美": ["日美"], "与那国岛": ["与那国岛"] } };
const N04_SOURCE = {
  title: "距離台灣僅110公裡，美日要搞演習，專家：暴露武力介入台海企圖",
  snippet: "# 距離台灣僅110公裡，美日要搞演習，專家：暴露武力介入台海企圖 2026年10月09日10:22 | 來源：環球網222 【環球時報特約記者 晨陽 環球時報記者 馬俊】據美國海軍學會網站10月6日報道，美日計劃於10月下旬在日本開展“利劍”聯合軍演，其中將首次在距離台灣最近的與那國島演練部署海軍陸戰隊遠征艦船攔截系統（NMESIS）和25式岸基反艦導彈系統等遠程攻擊性武器。",
};
function n04(source = N04_SOURCE, claimText = N04_CLAIM) {
  return numericConflict({ claimText, anchors: N04_ANCHORS, claimContext: N04_CONTEXT, source, subject: "與那國島" });
}

const N08_CLAIM = "俄乌战争爆发后，欧盟通过了一项9000亿欧元的援助借款方案。";
const N08_ANCHORS = [{ kind: "entity", quote: "欧盟" }, { kind: "condition", quote: "俄乌战争爆发后" }];
const N08_CONTEXT = { entity: "欧盟", qualifiers: [], entity_aliases: { "欧盟": ["欧盟"] } };
function n08(source, claimText = N08_CLAIM) {
  return numericConflict({ claimText, anchors: N08_ANCHORS, claimContext: N08_CONTEXT, source });
}

test("numericConflict：N02 统计公报 902 万反驳 956 万（含 2024 发布日与 2022 基期）", () => {
  const hit = n02();
  assert.equal(hit?.conflict, true);
  assert.equal(hit.diff, "number");
  assert.equal(hit.metric, "出生人口");
  assert.equal(hit.targetYear, "2023");
  assert.equal(hit.sourceValue.number, "902");
  assert.equal(hit.claimValue.number, "956");
  assert.match(hit.quote, /902万/);
  assert.equal(hit.evidence, "search_snippet");
  assert.ok(BULLETIN_SNIPPET.includes(hit.quote), "引文必须逐字出自来源原文");
});

test("numericConflict：N04 繁体来源与美日/日美顺序归一后反驳 1100 公里", () => {
  const hit = n04();
  assert.equal(hit?.conflict, true);
  assert.equal(hit.metric, "距离:台湾");
  assert.equal(hit.sourceValue.number, "110");
  assert.match(hit.quote, /距離台灣僅110公裡/);
  assert.ok(N04_SOURCE.title.includes(hit.quote), "引文保留繁体原文且逐字出自标题");
  assert.equal(hit.evidence, "search_snippet");
});

test("numericConflict：N08 援助借款/贷款金额指标反驳 9000 亿欧元", () => {
  for (const title of ["欧盟批准向乌克兰提供900亿欧元贷款方案", "欧洲议会批准向乌克兰提供900亿欧元贷款方案"]) {
    const snippet = title + " 2026-02-11 当地时间2月11日，欧洲议会当天表决通过了一项对乌克兰的财政援助方案，该方案准备在2026至2027年度向乌克兰提供900亿欧元的欧盟援助贷款。本月4日，欧盟各成员国就向乌克兰提供900亿欧元援助贷款方案的细节达成一致。";
    const hit = n08({ title, snippet });
    assert.equal(hit?.conflict, true, title);
    assert.equal(hit.metric, "援助贷款金额", title);
    assert.equal(hit.sourceValue.number, "900", title);
    assert.match(hit.quote, /900亿欧元/, title);
    assert.ok(snippet.includes(hit.quote), "引文必须逐字出自来源原文");
  }
});

test("numericConflict：同年同值、不同年份、仅有 published_at 都不构成反驳", () => {
  assert.equal(n02("2023年中国出生人口为902万人", { title: BULLETIN_TITLE, snippet: "全年出生人口902万人" }), null);
  assert.equal(n02("2024年中国出生人口为954万人"), null);
  assert.equal(n02("2022年中国出生人口为956万人"), null);
  assert.equal(n02("2023年中国出生人口为956万人", { title: "出生人口数据", snippet: "全年出生人口902万人", published_at: "2023-01-01" }), null);
});

test("numericConflict：不同指标/量纲/币种/分项/多候选含一致值不构成反驳", () => {
  // 总人口 vs 出生人口
  assert.equal(n02("2023年全国总人口为14亿人"), null);
  // 导弹射程 vs 距台湾距离
  assert.equal(n04({ title: "2026年10月美日演习", snippet: "2026年10月美日军演，导弹射程为200公里" }), null);
  // 年度预算 vs 援助贷款
  assert.equal(n08({ title: "欧盟年度预算1900亿欧元", snippet: "欧盟年度预算为1900亿欧元" }), null);
  // 分项 300 亿 vs 断言 900 亿
  assert.equal(n08({ title: "欧盟援助贷款方案", snippet: "欧盟援助贷款方案中，其中300亿欧元用于乌克兰重建。" }), null);
  // 多候选含与断言一致的数值：不得反驳
  assert.equal(n08({ title: "欧盟批准9000亿欧元贷款方案", snippet: "欧盟批准9000亿欧元贷款方案。另有报道称欧盟批准900亿欧元贷款方案。" }), null);
  // 美元 vs 欧元
  assert.equal(n08({ title: "欧盟批准900亿美元贷款方案", snippet: "欧盟批准900亿美元贷款方案" }), null);
  // 总量 vs 增减量
  assert.equal(n02("2023年中国出生人口为956万人", { title: BULLETIN_TITLE, snippet: "2023年出生人口比2022年增加52万人" }), null);
  // 均值口径 vs 时点口径
  assert.equal(numericConflict({
    claimText: "2023年全国平均出生人口为956万人",
    anchors: [{ kind: "entity", quote: "出生人口" }],
    claimContext: { entity: "出生人口", qualifiers: [] },
    source: { title: "2023年统计公报", snippet: "2023年末出生人口902万人" },
  }), null);
  // 来源没有明确数字，仅未提及断言数字：不推断反驳
  assert.equal(n02("2023年中国出生人口为956万人", { title: "2023年统计公报", snippet: "出生人口数据已公布，未提及具体数字" }), null);
});

test("numericConflict：近似容差 15% 与关系符", () => {
  assert.equal(n02("2023年中国出生人口约1000万人"), null);
  assert.equal(n02("2023年中国出生人口近1000万人"), null);
  assert.equal(n02("2023年中国出生人口约980万人"), null);
  const hit = n04({ title: "2026年10月美日演习", snippet: "2026年10月美日在与那国岛部署反舰导弹，距离台湾仅110公里" }, N04_CLAIM);
  assert.equal(hit?.conflict, true);
  assert.equal(hit.sourceValue.number, "110");
  // 超过阈值时明确冲突；不足/至多与点值区间相交时不冲突
  assert.equal(n02("2023年中国出生人口超过900万人", { title: BULLETIN_TITLE, snippet: "全年出生人口902万人" }), null);
  assert.equal(n02("2023年中国出生人口不足1000万人", { title: BULLETIN_TITLE, snippet: "全年出生人口902万人" }), null);
});

test("numericConflict：同族型号、散落单字与预测/否决不触发", () => {
  const iphone = numericConflict({
    claimText: "iPhone 16 的电池容量为5000mAh",
    anchors: [{ kind: "entity", quote: "iPhone 16" }],
    claimContext: { entity: "iPhone 16", qualifiers: [] },
    source: { title: "iPhone 16 Pro 电池容量6000mAh", snippet: "iPhone 16 Pro 电池容量6000mAh" },
  });
  assert.equal(iphone, null);
  // 「今日…美元…」不得匹配「日美」
  assert.equal(hasMention("今日天气不错，美元指数走强", "日美"), false);
  assert.equal(hasMention("今日美元", "日美"), false);
  assert.equal(hasMention("完美日本之旅", "美日"), false);
  assert.equal(hasMention("上海的海风", "海上"), false);
  for (const phrase of ["美、日举行演习", "日、美举行演习", "美国与日本举行演习", "日本和美国举行演习", "美方与日方举行演习", "日方与美方举行演习"]) {
    assert.equal(hasMention(phrase, "日美"), true, phrase);
  }
  // 预测/展望不得反驳已发生事实
  assert.equal(n08({ title: "欧盟预计将批准900亿欧元贷款方案", snippet: "欧盟预计将批准900亿欧元贷款方案" }), null);
  // 否决不得按数值反驳「通过/批准」
  assert.equal(n08({ title: "欧盟否决900亿欧元贷款方案", snippet: "欧盟否决900亿欧元贷款方案" }), null);
});

test("numericConflict：超过 120 字长句按冲突数值窗口裁剪且逐字出自原文", () => {
  const long = "为核实这一说法，我们查阅了相关年度统计资料并在多个公开渠道交叉比对，现将有关情况说明如下：" + "甲".repeat(70) + "2023年全年出生人口902万人，" + "乙".repeat(70) + "该数据来自官方统计公报。";
  const hit = n02(N02_CLAIM, { title: "2023年统计公报", snippet: long });
  assert.equal(hit?.conflict, true);
  assert.ok(hit.quote.length <= 120, "quote 不超过 120 字");
  assert.match(hit.quote, /902万/);
  assert.ok(long.includes(hit.quote), "裁剪后的 quote 仍逐字出自原文");
});

test("繁简 1-to-1 匹配副本等长，且报告期/基期年份口径正确", () => {
  const traditional = "距離台灣僅110公裡，美日要搞演習，與那國島反艦導彈";
  const simplified = toSimplifiedForMatch(traditional);
  assert.equal(simplified.length, traditional.length);
  assert.equal(simplified, "距离台湾仅110公里，美日要搞演习，与那国岛反舰导弹");
  assert.equal(hasMention(traditional, "台湾"), true);
  assert.equal(hasMention(traditional, "与那国岛"), true);
  // 公报标题里的 2023 报告期可匹配；2024 发布日不算报告期；2022 是断言比较基期不算 mismatch
  const report = scopeReport("全年出生人口902万人，出生率为6.39‰", N02_ANCHORS, {
    context: BULLETIN_TITLE, subject: "出生人口", claimText: N02_CLAIM,
  });
  assert.deepEqual(report.mismatched, []);
  const yearStates = Object.fromEntries(report.components.year.map((item) => [item.quote, item.state]));
  assert.equal(yearStates["2023年"], "matched");
  assert.equal(yearStates["2022年"], "unknown");
  // 断言是 2024 年时，公报标题里的 2024 发布日不充当报告期年份
  const wrongYear = scopeReport("全年出生人口902万人", [{ kind: "year", quote: "2024年" }], {
    context: BULLETIN_TITLE, subject: "出生人口", claimText: "2024年中国出生人口为954万人",
  });
  assert.equal(wrongYear.components.year[0].state, "mismatched");
  // reportYears 识别绝对量同比基期
  assert.deepEqual(reportYears("2023年中国出生人口为956万人，比2022年增加了52万人。", "全年出生人口902万人"), ["2023"]);
  assert.deepEqual(comparisonBaseYears(N02_CLAIM), ["2022"]);
});

test("numericConflict：仅正文段落中的冲突数字带 web_body 证据", () => {
  const source = {
    title: "中华人民共和国2023年国民经济和社会发展统计公报",
    snippet: "全年出生人口数据已公布",
    body: "一、综合 全年出生人口902万人，出生率为6.39‰；死亡人口1110万人。",
  };
  const hit = n02(N02_CLAIM, source);
  assert.equal(hit?.conflict, true);
  assert.equal(hit.evidence, "web_body");
  assert.ok(source.body.includes(hit.quote));
  assert.match(hit.quote, /902万/);
});
