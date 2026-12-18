// 确定性分轨器（设计 §B1）：宁可保守归 slot，绝不让新闻/规格混入 knowledge；默认回落 slot。
import test from "node:test";
import assert from "node:assert/strict";
import { classifyVerificationTrack, validateQueryEn, validateProposition } from "../../src/core/verify-track.js";

const NOW = Date.parse("2026-12-18T08:00:00Z");
const SCIENCE = { title: "落叶为何让火车打滑", topics: [{ t: "science", w: 0.6 }, { t: "study", w: 0.4 }], value_notes: { content_type: "教程", timeliness: "dated" } };
const claim = (text, extra = {}) => ({ text, context: { entity: null, qualifiers: [], title: SCIENCE.title, lines: [] }, plan: { anchors: [] }, ...extra });

test("混合视频：统计句强制 slot，科学机制/历史论文归 knowledge", () => {
  assert.equal(classifyVerificationTrack(claim("英国铁路一年累计晚点 4.7 万分钟"), SCIENCE, NOW), "slot");
  assert.equal(classifyVerificationTrack(claim("2006 年菲利帕凯恩用球盘摩擦试验机测量了叶膜压力"), SCIENCE, NOW), "knowledge");
  assert.equal(classifyVerificationTrack(claim("2018 年果胶溶液复现实验表明该现象可以重现"), SCIENCE, NOW), "knowledge");
  assert.equal(classifyVerificationTrack(claim("谢菲尔德大学 Roger Lewis 通过去除丹宁对照实验验证了机理"), SCIENCE, NOW), "knowledge");
  assert.equal(classifyVerificationTrack(claim("冲洗后残留 10–15 微米叶膜会显著降低摩擦系数"), SCIENCE, NOW), "knowledge");
  assert.equal(classifyVerificationTrack(claim("叶膜会降低轮轨摩擦系数"), SCIENCE, NOW), "knowledge");
});

test("硬件型号/软件版本、近期年份、完整日历日、评测、新闻强制 slot", () => {
  // model 硬锚点（非实验器材）
  assert.equal(classifyVerificationTrack({ ...claim("该设备支持 65W 充电功率"), plan: { anchors: [{ kind: "model", quote: "小米电视X2" }] } }, SCIENCE, NOW), "slot");
  // 软件版本号 / 硬件型号参数（复用 isStrictModelEntity 与版本号正则）
  assert.equal(classifyVerificationTrack(claim("系统升级到 v2.3.1 后功能变化明显"), SCIENCE, NOW), "slot");
  assert.equal(classifyVerificationTrack(claim("小米电视X2标准版支持 65W 充电功率"), SCIENCE, NOW), "slot");
  // 近 3 年四位年份（2023–2026）
  assert.equal(classifyVerificationTrack(claim("2024 年的研究发现这种材料更强"), SCIENCE, NOW), "slot");
  // 明确完整日历日期（无论年份是否久远）
  assert.equal(classifyVerificationTrack(claim("2006 年 5 月 1 日的实验显示该机制成立"), SCIENCE, NOW), "slot");
  // 评测与 news 主题
  assert.equal(classifyVerificationTrack(claim("叶膜会降低摩擦系数"), { ...SCIENCE, value_notes: { content_type: "评测" } }, NOW), "slot");
  assert.equal(classifyVerificationTrack(claim("叶膜会降低摩擦系数"), { ...SCIENCE, topics: [{ t: "news", w: 0.6 }, { t: "science", w: 0.4 }] }, NOW), "slot");
});

test("通用实验器材 model 锚点不锁死 knowledge；非学术视频/缺主题信息保守回落 slot", () => {
  assert.equal(classifyVerificationTrack({ ...claim("球盘摩擦试验机的测量显示叶膜降低摩擦"), plan: { anchors: [{ kind: "model", quote: "球盘摩擦试验机" }] } }, SCIENCE, NOW), "knowledge");
  assert.equal(classifyVerificationTrack(claim("叶膜会降低轮轨摩擦系数"), null, NOW), "slot");
  assert.equal(classifyVerificationTrack(claim("叶膜会降低轮轨摩擦系数"), { ...SCIENCE, topics: [{ t: "game", w: 1 }] }, NOW), "slot");
  assert.equal(classifyVerificationTrack({ ...claim("叶膜会降低轮轨摩擦系数"), track: "knowledge" }, { ...SCIENCE, topics: [{ t: "game", w: 1 }] }, NOW), "slot");
});

test("泛化分轨：视频主题、时效谓词与模型 track 不能单独推升 knowledge", () => {
  const mixed = { title: "游戏机制分析", topics: [{ t: "game", w: 0.8 }, { t: "science", w: 0.2 }], value_notes: { content_type: "观点" } };
  // 没有科学内容证据的泛化句子，即使视频有 science 权重且模型建议 knowledge，也回退 slot
  assert.equal(classifyVerificationTrack({ ...claim("这个数值会随温度升高而增大", { track: "knowledge" }) }, mixed, NOW), "slot");
  assert.equal(classifyVerificationTrack({ ...claim("这个数值会随温度升高而增大", { track: "knowledge" }) }, SCIENCE, NOW), "slot");
  // 有科学内容证据的断言不依赖模型建议
  assert.equal(classifyVerificationTrack({ ...claim("叶膜会降低轮轨摩擦系数", { track: "slot" }) }, SCIENCE, NOW), "knowledge");
  // 资讯/教程等视频标签不能压过明确的科学内容证据（上游分类器可能误标）；真正新闻仍由内容回落 slot
  assert.equal(classifyVerificationTrack(claim("叶膜会降低轮轨摩擦系数"), { ...SCIENCE, value_notes: { content_type: "资讯" } }, NOW), "knowledge");
});

test("泛化分轨：未见词表的新闻/财政/公共事件/社会统计断言因缺科学证据回落 slot", () => {
  const unseen = [
    "2022年纽约华裔女性被推下地铁站案",
    "2021年纽约华人遇袭身亡案",
    "冻结了他3000亿美元的外汇储备",
    "当时把利率从9.5%提升到了20%",
    "俄罗斯的经济实际上萎缩了1.4%",
    "这波停摆的损失在110亿美元",
    "某球队本赛季主场门票收入增长18%",
    "这家公司宣布明年在全部门店停售该产品",
    "今年新生儿数量比去年少了三成",
    "小明说他更喜欢夏天",
  ];
  for (const text of unseen) assert.equal(classifyVerificationTrack(claim(text), SCIENCE, NOW), "slot", text);
});

test("泛化分轨：机制类科学断言保持 knowledge", () => {
  for (const text of ["叶膜会降低轮轨摩擦系数", "紫外线照射会损伤细菌 DNA", "叶绿素主要吸收红光和蓝紫光", "硫化叶菌在紫外线照射后会交换 DNA"]) {
    assert.equal(classifyVerificationTrack(claim(text), SCIENCE, NOW), "knowledge", text);
  }
});

test("query_en 与 proposition 的字段校验", () => {
  assert.equal(validateQueryEn("meandering rivulet instability water flow"), "meandering rivulet instability water flow");
  assert.equal(validateQueryEn("one two three four five six seven eight nine"), null, "超过 8 个实词丢弃");
  assert.equal(validateQueryEn("叶膜 friction"), null, "只允许拉丁字母/数字/连字符/空格");
  assert.equal(validateQueryEn("https://example.com a b"), null);
  assert.equal(validateProposition("叶膜会降低轮轨界面的摩擦系数"), "叶膜会降低轮轨界面的摩擦系数");
  assert.equal(validateProposition("字".repeat(81)), null);
});
