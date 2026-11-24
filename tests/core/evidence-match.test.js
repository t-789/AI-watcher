// 来源匹配修复的回归锁（docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 第 2 步）。
// 用例文本全部来自公开来源的标题/摘要（2026-11-21 现场），只有断言与对象关系被固定下来。
import test from "node:test";
import assert from "node:assert/strict";
import {
  blockingConditionMissing, bindQuote, bindStatistic, claimValues, metricKeysOf, normaliseNumerals,
  sameNamedObject, scopeReport, specifierSubject, splitRegion, temporalState, stateIncompatible, regionOf, isPublisherEntity, hasMention,
} from "../../src/core/claim-context.js";
import { validateStances } from "../../src/server/ai.js";
import { classifySource } from "../../src/core/verify-text.js";
import { aggregateVerdict } from "../../src/core/verify.js";

function aggregatedSource(source, result) {
  return aggregateVerdict({ judged: [{ ...source, ...result }], now: 0 }).sources[0];
}

test("专名里的中文数字做有界归一：嫦娥六号=嫦娥6号、三代=3代，但一车一电不动", () => {
  assert.equal(normaliseNumerals("嫦娥六号"), "嫦娥6号");
  assert.equal(normaliseNumerals("十二代酷睿"), "12代酷睿");
  assert.equal(normaliseNumerals("二十四期"), "24期");
  assert.equal(normaliseNumerals("一车一电"), "一车一电");
  assert.equal(sameNamedObject("嫦娥六号", "嫦娥6号"), true);
  // 归一不外扩：型号后缀与不同数码仍算另一款
  assert.equal(sameNamedObject("X2 Pro", "X2"), false);
  assert.equal(sameNamedObject("X20", "X2"), false);
});

test("区域前缀是条件不是对象身份；公司名不拆", () => {
  assert.deepEqual(splitRegion("中国嫦娥6号"), { region: "中国", rest: "嫦娥6号" });
  assert.deepEqual(splitRegion("中国"), { region: "中国", rest: "" });
  assert.deepEqual(splitRegion("中国联通"), { region: null, rest: "中国联通" });
  assert.equal(regionOf("我国"), "中国");
  // 「全国」按中文统计口径指本国（统计局公告就是这个写法）；出现别的国家时仍判冲突
  assert.equal(regionOf("全国"), "中国");
  const korea = { source_id: "s1", title: "韩国统计厅：全国出生人口 954万人", snippet: "韩国统计厅公布，全国出生人口 954万人。" };
  const blocked = validateStances([{ source_id: "s1", stance: "support", subject: "出生人口", quote: "全国出生人口 954万人" }], [korea], { anchors: [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }], claimText: "2024年中国出生人口为954万人" })[0];
  assert.equal(blocked.stance, "irrelevant", "材料里有别的国家时不能因为「全国」就算中国");
});

test("政策名可以更具体，但只见于有界限定词；换一个限定对象仍算另一个", () => {
  assert.equal(specifierSubject("电动自行车CCC认证新规", "电动自行车新规"), true);
  assert.equal(specifierSubject("电动自行车充电器新规", "电动自行车新规"), false);
  assert.equal(specifierSubject("小米电视6", "小米电视"), false);
});

test("统计资料逐项绑定：地域/年份/指标/每个数值都要对上", () => {
  const claimText = "全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰";
  assert.deepEqual(claimValues(claimText).map((v) => v.raw), ["954万", "52万", "6.77‰"]);
  assert.ok(metricKeysOf("2024年全年出生人口", claimText).includes("出生人口"));
  const evidence = "国家统计局发布的数据显示 2024年全年出生人口 954万人 人口出生率为 6.77‰ 相比2023年 我国出生人口增加了 52万人! 死亡人口1093万人,人口死亡率为7.76‰";
  assert.deepEqual(bindStatistic({ text: "2024年全年出生人口 954万人 人口出生率为 6.77‰ 相比2023年 我国出生人口增加了 52万人!", claimText, evidence, subject: "2024年全年出生人口" }), { ok: true });
  // 数值挂到同一材料里的另一指标（死亡人口）下 → 对不上，不是支持
  assert.deepEqual(bindStatistic({ text: "死亡人口1093万人", claimText: "全年新出生人口是1093万", evidence: "死亡人口1093万人,人口死亡率为7.76‰", subject: "全年出生人口" }), { ok: false, reason: "metric_mismatch" });
  // 数值压根没出现 → 缺证据
  assert.deepEqual(bindStatistic({ text: "2024年出生人口数据公布", claimText, evidence: "2024年出生人口数据公布", subject: "2024年全年出生人口" }), { ok: false, reason: "scope_unknown" });
});

test("统计对象完整短语与同义地点、中文数字可以有限归一", () => {
  const report = "360互联网安全中心发布的《2013年中国手机安全状况报告》显示，平均每天被用户标记的活跃骚扰电话号码数量230万个。";
  assert.deepEqual(bindStatistic({
    text: "2013年平均每天被用户标记的活跃骚扰电话号码数量230万个",
    claimText: "360发布的2013年中国手机安全状况报告统计，平均每天被标记的活跃骚扰电话号码为230万个",
    evidence: report, subject: "活跃骚扰电话号码",
  }), { ok: true });
  assert.equal(hasMention("嫦娥六号在月球背面展开五星红旗", "嫦娥6号"), true);
  assert.equal(hasMention("嫦娥六号在月球背面展开五星红旗", "月球的另一边"), true);
  const multi = bindStatistic({
    text: "2024年全年出生人口954万人，人口出生率为6.77‰",
    claimText: "全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰",
    evidence: "2024年我国出生人口954万人，比上年增52万-中国经营网；2024年全年出生人口954万人，人口出生率为6.77‰",
    subject: "2024年全年出生人口",
  });
  assert.deepEqual(multi, { ok: true });
  assert.deepEqual(bindStatistic({
    text: "平均每天被用户标记的活跃骚扰电话号码数量约230万个",
    claimText: "平均每天被标记的活跃骚扰电话号码为230万个",
    evidence: "平均每天被用户标记的活跃骚扰电话号码数量约230万个",
    subject: "活跃骚扰电话号码",
  }), { ok: true });
});

test("疑似转写差异只差一个字；多/余 是同义修饰，不算差异", () => {
  const anchors = [{ kind: "condition", quote: "一车一电" }, { kind: "condition", quote: "一充一码" }];
  const report = scopeReport("11月1日起,电动自行车新规实施:“一车一池一充一码”", anchors);
  assert.deepEqual(report.components.value.map((x) => [x.quote, x.state, x.near ?? null]), [
    ["一车一电", "suspected_transcription", "一车一池"],
    ["一充一码", "matched", null],
  ]);
  assert.deepEqual(blockingConditionMissing(report), ["一车一池"]);
  const tolerant = scopeReport("42余万条设备记录被倒卖", [{ kind: "condition", quote: "42多万条" }]);
  assert.equal(tolerant.components.value[0].state, "unknown");
  assert.deepEqual(blockingConditionMissing(tolerant), []);
});

test("时点：断言讲进行/将来、来源讲已完成 → 只覆盖后来的结果", () => {
  assert.equal(temporalState("中国月球探测器在返回地球的途中"), "ongoing");
  assert.equal(temporalState("这将使中国成为第一个从月球背面返回样本的国家"), "future");
  assert.equal(temporalState("嫦娥六号返回器安全着陆 实现世界首次月球背面采样返回"), "done");
  assert.equal(stateIncompatible("ongoing", "done"), true);
  assert.equal(stateIncompatible("future", "done"), true);
  assert.equal(stateIncompatible(null, "done"), false);
  assert.equal(stateIncompatible("done", "done"), false);
});

// ---- 端到端：11/21 的六个现场来源 ----
const POP = {
  claimText: "全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰",
  anchors: [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }, { kind: "condition", quote: "954万" }, { kind: "condition", quote: "6.77‰" }],
  source: { source_id: "s1", title: "最新！2024年出生人口，数据公布！", snippet: "国家统计局发布的数据显示 2024年全年出生人口 954万人 人口出生率为 6.77‰ 相比2023年 我国出生人口增加了 52万人! 死亡人口1093万人,人口死亡率为7.76‰" },
};
const CHANG_E = {
  claimText: "中国月球探测器在返回地球的途中 在月球采集土壤和岩石样本后 这将使中国成为第一个从月球背面返回样本的国家",
  anchors: [{ kind: "entity", quote: "中国嫦娥6号" }, { kind: "condition", quote: "月球背面" }],
  source: { source_id: "s1", title: "嫦娥六号返回器安全着陆 实现世界首次月球背面采样返回", snippet: "今天,嫦娥六号返回器准确着陆于内蒙古四子王旗预定区域,标志着探月工程嫦娥六号任务取得圆满成功,实现世界首次月球背面采样返回" },
};
const EBIKE = {
  claimText: "11月1日以后生产的电动自行车 将会实行一车一电 一充一码绑定",
  anchors: [{ kind: "entity", quote: "电动自行车新规" }, { kind: "condition", quote: "11月1日" }, { kind: "condition", quote: "一车一电" }, { kind: "condition", quote: "一充一码" }],
  source: { source_id: "s1", title: "11月1日起,电动自行车新规实施:“一车一池一充一码”", snippet: "市场监管总局今年全面升级CCC认证实施规则,电动自行车、玩具、童车三类产品CCC认证新规将于11月1日起实施。其中,电动自行车CCC认证新规要求严格实施“一车一池一充一码”,生产企业出厂时必须配齐全部必需部件" },
};

test("人口 954万：地域/年份/指标/三个数值逐项对上 → 该来源可记支持", () => {
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "2024年全年出生人口", quote: "2024年全年出生人口 954万人 人口出生率为 6.77‰ 相比2023年 我国出生人口增加了 52万人!" }], [POP.source], { anchors: POP.anchors, claimText: POP.claimText })[0];
  assert.equal(out.stance, "support");
  assert.equal(out.downgraded, undefined);
  assert.equal(out.scope.components.region[0].state, "matched");
});

test("反例：数字相同但来源讲的是另一个国家 → 地域对不上，不给支持票", () => {
  const source = { source_id: "s1", title: "韩国2024年出生人口数据", snippet: "韩国统计厅数据显示 2024年全年出生人口 954万人 比上一年增加了52万" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "2024年全年出生人口", quote: "2024年全年出生人口 954万人 比上一年增加了52万" }], [source], { anchors: POP.anchors, claimText: POP.claimText })[0];
  assert.equal(out.stance, "irrelevant");
  assert.ok(["condition_mismatch", "scope_unknown"].includes(out.downgraded));
});

test("嫦娥六号：两种名称对应同一任务，但着陆报道只覆盖后来的结果 → 不是整句支持", () => {
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "嫦娥六号", quote: "嫦娥六号返回器准确着陆于内蒙古四子王旗预定区域" }], [CHANG_E.source], { anchors: CHANG_E.anchors, claimText: CHANG_E.claimText })[0];
  assert.equal(out.stance, "irrelevant");
  assert.equal(out.downgraded, "partial_coverage");
  assert.equal(out.basis, "cjk_number");
});

test("电动自行车：政策名更具体不再直接拒绝，但条款字面差异保留为缺证据", () => {
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "电动自行车CCC认证新规", quote: "电动自行车CCC认证新规要求严格实施“一车一池一充一码”" }], [EBIKE.source], { anchors: EBIKE.anchors, claimText: EBIKE.claimText })[0];
  assert.equal(out.stance, "irrelevant");
  assert.equal(out.downgraded, "scope_unknown");
  assert.equal(out.basis, "policy_specifier");
  const suspect = out.scope.components.value.find((x) => x.quote === "一车一电");
  assert.equal(suspect.state, "suspected_transcription");
  assert.equal(suspect.near, "一车一池");
});

test("Python 3.6：摘要逐字同句、锚定对象就在引文里 → 支持；f-string 不算另一个对象", () => {
  const source = { source_id: "s1", title: "超好用的 f-string_腾讯新闻", snippet: "Python 中有个非常好用的字符串格式化方法:f-string。什么是f-string?它是python在3.6版本中新增的一种字符串格式化方法。" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "f-string", quote: "它是python在3.6版本中新增的一种字符串格式化方法" }], [source], { anchors: [{ kind: "entity", quote: "Python" }, { kind: "condition", quote: "3.6" }], claimText: "它是Python在3.6版本中新增的一种 字符串格式化方法" })[0];
  assert.equal(out.stance, "support");
  assert.equal(out.basis, "anchor_in_quote");
});

test("Python 3.12：只提到 3.6 的摘要记成「题目相关、缺 3.12 证据」，不冒充支持也不冒充反驳", () => {
  const source = { source_id: "s1", title: "超好用的 f-string_腾讯新闻", snippet: "它是python在3.6版本中新增的一种字符串格式化方法。" };
  const out = validateStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [source], { anchors: [{ kind: "entity", quote: "python3.12" }, { kind: "condition", quote: "3.12" }, { kind: "condition", quote: "f-string" }], claimText: "python3.12的新特性之一 就是扩展了f string的语法" })[0];
  assert.equal(out.stance, "irrelevant");
  assert.equal(out.relevant, true, "题目相关，才谈得上「缺对应证据」");
  assert.equal(out.missing, "number");
  assert.ok(out.scope.unknown.includes("3.12"));
});

test("反例仍被挡住：别款的数字归到这款名下（荣耀 WIN RT2 vs WIN2）", () => {
  const source = { source_id: "s1", title: "12070mAh电池塞进手机?荣耀WIN2系列今日登场", snippet: "荣耀WIN RT2首发12070mAh电池,支持90W快充;荣耀WIN2则内置10100mAh电池" };
  const out = validateStances([{ source_id: "s1", stance: "contradict", subject: "荣耀WIN RT2", quote: "荣耀WIN RT2首发12070mAh电池", diff: "number" }], [source], { anchors: [{ kind: "entity", quote: "荣耀WIN2" }], claimText: "荣耀WIN2用上了12070mAh电池" })[0];
  assert.equal(out.stance, "irrelevant");
  assert.equal(out.downgraded, "subject_mismatch");
});

// ---- 11/21 审核 P1：数值比对 ----
const STAT_SOURCE = {
  source_id: "s1",
  title: "统计局：2024年中国全国出生人口954万人",
  snippet: "1月17日国家统计局公布，2024年中国全国出生人口954万人，人口出生率为6.77‰。",
};
const STAT_ANCHORS = [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }];
const statStance = (claimText, entry, extraAnchors = []) => {
  const out = validateStances([{ source_id: "s1", ...entry }], [STAT_SOURCE], { anchors: [...STAT_ANCHORS, ...extraAnchors], claimText })[0];
  return { stance: out.stance, downgraded: out.downgraded ?? null, diff: out.diff ?? null };
};

test("数值按完整数字+单位比对：正确支持 / 正确反驳 / 模型误给支持三种情况", () => {
  const quote = "中国全国出生人口954万人";
  // 1) 正确支持
  assert.deepEqual(statStance("2024年中国出生人口为954万人", { stance: "support", subject: "全国出生人口", quote }), { stance: "support", downgraded: null, diff: null });
  assert.deepEqual(statStance("2024年中国人口出生率为6.77‰", { stance: "support", subject: "出生率", quote: "人口出生率为6.77‰" }), { stance: "support", downgraded: null, diff: null });
  // 2) 正确反驳：断言的值本来就不在材料里，但同指标同单位给了另一个数 → 保留反驳
  assert.deepEqual(statStance("2024年中国出生人口为1093万人", { stance: "contradict", subject: "全国出生人口", quote, diff: "number" }), { stance: "contradict", downgraded: null, diff: "number" });
  // 3) 模型误给支持：断言 1093万 / 54万，材料只有 954万 → 不许采信（54万 是 954万 的子串）
  assert.equal(statStance("2024年中国出生人口为1093万人", { stance: "support", subject: "全国出生人口", quote }).stance, "irrelevant");
  assert.equal(statStance("2024年中国出生人口为54万人", { stance: "support", subject: "全国出生人口", quote }).stance, "irrelevant");
  assert.equal(statStance("2024年中国出生人口为54万人", { stance: "support", subject: "全国出生人口", quote }, [{ kind: "condition", quote: "54万" }]).stance, "irrelevant");
  // 4) 单位不同不算同一个数：6.77% ≠ 6.77‰
  assert.equal(statStance("2024年中国人口出生率为6.77%", { stance: "support", subject: "出生率", quote: "人口出生率为6.77‰" }).stance, "irrelevant");
  assert.equal(statStance("2024年中国人口出生率为9.54%", { stance: "support", subject: "出生率", quote: "人口出生率为9.54‰" }).stance, "irrelevant");
});

test("数值反驳必须有依据：同值误判、前一年数值都不算反驳（11/21 复核 P1）", () => {
  const quote = "2024年中国全国出生人口954万人，人口出生率为6.77‰。";
  const same = statStance("2024年中国出生人口为954万人", { stance: "contradict", subject: "全国出生人口", quote, diff: "number" });
  assert.equal(same.stance, "irrelevant", "来源写的是同一个数值，不能当反驳");
  assert.equal(same.downgraded, "scope_unknown");
  // 引文给的是上一年的数值（2023 年 902 万），不能拿来反驳 2024 年的数据
  const prevYear = statStance("2024年中国出生人口为954万人", { stance: "contradict", subject: "全国出生人口", quote: "2023年中国出生人口902万人", diff: "number" });
  assert.equal(prevYear.stance, "irrelevant");
  // 同一年、同一指标、同一单位的另一个数值才算反驳
  const real = statStance("2024年中国出生人口为1093万人", { stance: "contradict", subject: "全国出生人口", quote, diff: "number" });
  assert.deepEqual([real.stance, real.diff], ["contradict", "number"]);
});

test("地域判定：「全国」从所在分句继承国家，比较报道按引文判断（11/21 复核 P2）", () => {
  // 韩国的统计公告也写「全国」，不能因此算成中国
  const korea = { source_id: "s1", title: "韩国统计厅：2024年全国出生人口24万人", snippet: "韩国统计厅公布，2024年全国出生人口24万人。" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "全国出生人口", quote: "2024年全国出生人口24万人" }], [korea], { anchors: [{ kind: "entity", quote: "韩国" }, { kind: "year", quote: "2024年" }], claimText: "2024年韩国全国出生人口为24万人" })[0];
  assert.equal(out.downgraded, undefined, "不该判成 condition_mismatch：" + JSON.stringify(out.scope?.components?.region ?? null));
  assert.equal(out.stance, "support");
  // 中韩对照文章：标题提到韩国，但引文写的是中国 → 仍算中国
  const compare = { source_id: "s1", title: "中韩出生人口对比：韩国24万、中国954万", snippet: "2024年中国出生人口954万人，韩国24万人。" };
  const cn = validateStances([{ source_id: "s1", stance: "support", subject: "全国出生人口", quote: "2024年中国出生人口954万人" }], [compare], { anchors: [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }], claimText: "2024年中国出生人口为954万人" })[0];
  assert.equal(cn.downgraded, undefined, "比较报道不能因为标题提到别国就判冲突：" + JSON.stringify(cn.scope?.components?.region ?? null));
  assert.equal(cn.stance, "support");
});

test("排他性说法只看引文、且要落在同一分句：标题说「首次展示国旗」不能给「未被触及」作保", () => {
  const source = { source_id: "s1", title: "嫦娥六号首次展示国旗", snippet: "嫦娥六号着陆器和上升器组合体成功着陆在月球背面南极-艾特肯盆地预选着陆区。" };
  const quote = "嫦娥六号着陆器和上升器组合体成功着陆在月球背面南极-艾特肯盆地预选着陆区";
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "嫦娥六号", quote }], [source], { anchors: [{ kind: "entity", quote: "嫦娥六号" }], claimText: "这个未被触及的区域 南极的艾肯盆地" })[0];
  assert.deepEqual([out.stance, out.downgraded], ["irrelevant", "partial_coverage"]);
  // 同一段引文里写到该区域的排他性说法才算数
  const backed = { source_id: "s1", title: "嫦娥六号着陆月背", snippet: "嫦娥六号着陆在人类从未到达的月球背面南极-艾特肯盆地。" };
  const ok = validateStances([{ source_id: "s1", stance: "support", subject: "嫦娥六号", quote: "嫦娥六号着陆在人类从未到达的月球背面南极-艾特肯盆地" }], [backed], { anchors: [{ kind: "entity", quote: "嫦娥六号" }], claimText: "这个未被触及的区域 南极的艾肯盆地" })[0];
  assert.equal(ok.stance, "support");
});

test("排他性说法（未被触及/首次/唯一）在材料里没有对应说法时不算支持", () => {
  const source = { source_id: "s1", title: "嫦娥六号成功着陆月球背面南极-艾特肯盆地", snippet: "嫦娥六号着陆器和上升器组合体成功着陆在月球背面南极-艾特肯盆地预选着陆区。" };
  const quote = "嫦娥六号着陆器和上升器组合体成功着陆在月球背面南极-艾特肯盆地预选着陆区";
  const anchors = [{ kind: "entity", quote: "嫦娥六号" }];
  const judged = (claimText) => validateStances([{ source_id: "s1", stance: "support", subject: "嫦娥六号", quote }], [source], { anchors, claimText })[0];
  // 「未被触及」是断言自己加的限定，材料只说落在该盆地 → 不给支持票
  assert.deepEqual([judged("这个未被触及的区域 南极的艾肯盆地").stance, judged("这个未被触及的区域 南极的艾肯盆地").downgraded], ["irrelevant", "partial_coverage"]);
  // 没有这层限定时，同一来源仍可支持
  assert.equal(judged("嫦娥六号着陆在月球背面南极-艾特肯盆地").stance, "support");
  // 材料自己写了「首次」就够
  const firstMarker = { source_id: "s1", title: "嫦娥六号实现世界首次月球背面采样返回", snippet: "嫦娥六号实现世界首次月球背面采样返回。" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "嫦娥六号", quote: "嫦娥六号实现世界首次月球背面采样返回" }], [firstMarker], { anchors, claimText: "嫦娥六号成为第一个从月球背面返回样本的探测器" })[0];
  assert.equal(out.stance, "support");
});

test("同比降幅可以由材料里的两个同口径数值算出来（11/21 复核：图 1 漏判）", () => {
  const claimText = "2024年前三个季度 结婚人数是474.7万 对比去年少了94.3万对 同比下跌了16.6%";
  const source = { source_id: "s1", title: "今年前三季度中国结婚登记474.7万对 同比减少94.3万对", snippet: "民政部数据显示，2024年前三季度全国结婚登记474.7万对，同比减少94.3万对。" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "结婚登记", quote: "2024年前三季度全国结婚登记474.7万对，同比减少94.3万对" }], [source], {
    anchors: [{ kind: "year", quote: "2024年" }, { kind: "condition", quote: "474.7万" }, { kind: "condition", quote: "16.6%" }],
    claimText,
  })[0];
  assert.equal(out.stance, "support", "16.6% 能由 474.7 万与 94.3 万算出，不该记成缺证据");
  assert.equal(out.basis, "derived_ratio");
  assert.equal(out.derived.note, "94.3万对 ÷ (474.7万对+94.3万对) = 16.6%");
  assert.equal(out.unit_note, "来源统计单位为万对", "字幕说「人数」、来源说「万对」，要提示统计单位");
  const card = classifySource(aggregatedSource(source, out), { claimText });
  assert.ok(card.notes.includes(out.derived.note));
  assert.ok(card.notes.includes(out.unit_note));
  for (const [rate, expected] of [["16.4", "support"], ["16.2", "irrelevant"], ["16.8", "irrelevant"], ["19.9", "irrelevant"]]) {
    // 模型仅引用本期值时，可由同一来源的摘要或标题补齐同比差值。
    const result = validateStances([{ source_id: "s1", stance: "support", subject: "结婚登记", quote: "全国结婚登记474.7万对" }], [source], { claimText: claimText.replace("16.6", rate) })[0];
    assert.equal(result.stance, expected, rate);
    if (expected === "irrelevant") assert.equal(result.downgraded, "ratio_mismatch");
    else assert.match(result.derived.note, /容差内/);
  }
  const unrelated = "全国结婚登记474.7万对，离婚登记94.3万对";
  const result = validateStances([{ source_id: "s1", stance: "support", subject: "结婚登记", quote: unrelated }], [{ source_id: "s1", title: unrelated }], { claimText })[0];
  assert.equal(result.stance, "irrelevant");
  assert.equal(result.downgraded, "metric_mismatch");
  const increase = "全国结婚登记120万对，同比增长20万对";
  for (const [direction, expected] of [["增长", "support"], ["减少", "irrelevant"]]) {
    const result = validateStances([{ source_id: "s1", stance: "support", subject: "结婚登记", quote: increase }], [{ source_id: "s1", title: increase }], {
      claimText: "全国结婚登记120万对，同比" + direction + "20%",
    })[0];
    assert.equal(result.stance, expected);
    if (expected === "support") assert.equal(result.derived.note, "20万对 ÷ (120万对−20万对) = 20.0%");
  }
});

test("数字和量级一致时允许字幕单位误听，并在最终来源卡显示差异", () => {
  const claimText = "2026年上半年 结婚登记327.5万吨 降幅7.46%";
  const quote = "2026年上半年结婚登记327.5万对，降幅7.46%";
  const source = { source_id: "s1", title: quote };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "结婚登记", quote }], [source], { claimText })[0];
  assert.equal(out.stance, "support");
  const card = classifySource(aggregatedSource(source, out), { claimText });
  assert.ok(card.notes.includes("字幕单位为万吨，来源统计单位为万对，请对照原音"));
});

test("发布/预测方不是核对对象（11/21 复核：图 2）", () => {
  assert.equal(isPublisherEntity("联合国", "联合国发布了世界人口展望 2024年版预测 中国2024年的出生人口是882万"), true);
  assert.equal(isPublisherEntity("荣耀WIN2", "荣耀WIN2用上了12070mAh电池"), false);
  // 去掉发布方锚点后，来源不再被判成"对象对不上"，而是缺比较基数
  const source = { source_id: "s1", title: "联合国预计中国 2024 年出生人口为 882 万", snippet: "联合国《世界人口展望 2024 版》中方案预计中国 2024 年出生人口为 882 万人。" };
  const claimText = "联合国发布了世界人口展望 2024年版预测 中国2024年的出生人口是882万 比2023年还少了20万";
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "中国", quote: "中国 2024 年出生人口为 882 万人" }], [source], {
    anchors: [{ kind: "year", quote: "2024年" }, { kind: "condition", quote: "882万" }, { kind: "condition", quote: "20万" }],
    claimText,
  })[0];
  assert.notEqual(out.downgraded, "subject_mismatch");
  // 主数值核得上、只差"比 2023 年少 20 万"的基数：记支持 + 缺哪半句，不是"缺证据"
  assert.deepEqual([out.stance, out.downgraded], ["support", undefined]);
  assert.deepEqual(out.uncovered, ["20万"]);
  const card = classifySource(aggregatedSource(source, out), { claimText });
  assert.equal(card.kind, "support");
  assert.ok(card.notes.some((note) => note.includes("尚缺比较基数")), "卡片要说清哪半句没核到：" + JSON.stringify(card.notes));
});

test("引文里的国家优先于标题：引文写韩国时不能给「中国」投支持票", () => {
  const source = { source_id: "s1", title: "中韩出生人口对照：中国954万、韩国24万", snippet: "2024年中国出生人口954万人，2024年韩国出生人口为954万人。" };
  const out = validateStances([{ source_id: "s1", stance: "support", subject: "出生人口", quote: "2024年韩国出生人口为954万人" }], [source], { anchors: [{ kind: "entity", quote: "中国" }, { kind: "year", quote: "2024年" }], claimText: "2024年中国出生人口为954万人" })[0];
  assert.equal(out.downgraded, "condition_mismatch", "数值所在分句已写明韩国 → 以分句为准");
  assert.equal(out.stance, "irrelevant");
});

test("数字不同不算「疑似转写差异」：20万 vs 882万、2024年版 vs 2024年7", () => {
  const source = { source_id: "s1", title: "联合国预计中国 2024 年出生人口为 882 万", snippet: "联合国预计中国 2024 年出生人口为 882 万人。" };
  const out = validateStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [source], { anchors: [{ kind: "condition", quote: "20万" }, { kind: "condition", quote: "2024年版" }], claimText: "联合国发布了世界人口展望 2024年版预测 中国2024年的出生人口是882万 比2023年还少了20万" })[0];
  const states = (out.scope?.components?.value ?? []).map((item) => item.state);
  assert.ok(states.every((state) => state !== "suspected_transcription"), "数字差异不是听错，不能提示疑似转写");
  assert.deepEqual(scopeReport("联合国于2024年世界人口日发布报告", [{ kind: "condition", quote: "2024年版" }]).unknown, ["2024年版"]);
});

test("missing 只在与本题相关时采信，且不改变立场", () => {
  const source = { source_id: "s1", title: "电视选购指南", snippet: "如何挑选一台合适的电视" };
  const out = validateStances([{ source_id: "s1", stance: "irrelevant", missing: "number" }], [source], { anchors: [{ kind: "entity", quote: "小米电视" }], claimText: "小米电视的原生刷新率是180Hz" })[0];
  assert.equal(out.missing, undefined, "与本题无关的来源不能靠 missing 进补查");
  assert.equal(out.relevant, undefined);
});

test("统计小数等值及按字幕精度舍入不会变成数值反驳", () => {
  const claimText = "2023年全国结婚登记768.2万对，比上年增加84.7万对";
  const judge = (quote, stance, text = claimText) => validateStances([{
    source_id: "s1", stance, quote, subject: "结婚登记", ...(stance === "contradict" ? { diff: "number" } : {}),
  }], [{ source_id: "s1", title: "2023年结婚登记统计", snippet: quote }], {
    claimText: text, anchors: [{ kind: "entity", quote: "结婚登记" }, { kind: "year", quote: "2023年" }],
  })[0];
  for (const [current, change] of [["768.20", "84.70"], ["768.21", "84.71"], ["768.24", "84.74"]]) {
    const quote = "2023年全国结婚登记" + current + "万对，比上年增加" + change + "万对";
    assert.equal(judge(quote, "contradict").stance, "irrelevant", quote);
    assert.equal(judge(quote, "support").stance, "support", quote);
  }
  for (const [current, change] of [["768.0", "84.5"], ["768.25", "84.71"], ["768.21", "84.5"]]) {
    const quote = "2023年全国结婚登记" + current + "万对，比上年增加" + change + "万对";
    assert.equal(judge(quote, "contradict").stance, "contradict", quote);
    const support = judge(quote, "support");
    if (current === "768.21") assert.deepEqual(support.uncovered, ["84.7万"], "只覆盖本年总数，整句不会获支持票");
    else assert.equal(support.stance, "irrelevant", quote);
  }
  assert.equal(judge("2023年全国结婚登记768.0万人", "contradict").stance, "irrelevant", "万人与万对属于不同单位");
  assert.equal(judge("2023年全国结婚登记768.2万对", "support", "2023年全国结婚登记768.21万对").stance, "irrelevant", "不能补出来源未提供的精度");
  assert.equal(judge("2023年全国结婚登记768.19万对", "support", "2023年全国结婚登记至少768.2万对").stance, "irrelevant", "断言阈值不做展示舍入");
  assert.equal(judge("2023年全国结婚登记至少768.19万对", "support", "2023年全国结婚登记768.2万对").stance, "irrelevant", "来源阈值不做展示舍入");
});
