// 常见健康/医学/生理词属于知识轨道的科学内容证据，不能因词表缺口掉回 slot。
import test from "node:test";
import assert from "node:assert/strict";
import { classifyVerificationTrack } from "../../src/core/verify-track.js";

const NOW = Date.parse("2026-12-18T08:00:00Z");
const HEALTH_META = { title: "健康辟谣", topics: [{ t: "science", w: 0.4 }, { t: "life", w: 0.6 }], value_notes: { content_type: "教程", timeliness: "dated" } };
const claim = (text) => ({ text, context: { entity: null, qualifiers: [], title: HEALTH_META.title, lines: [] }, plan: { anchors: [] } });

test("健康/医学典型错句命中内容证据后归 knowledge", () => {
  for (const text of [
    "把口香糖吃进去要 7 年才被消化",
    "打屁股能刺激肾上腺素、让孩子变聪明",
    "吃猪尾巴治腰椎间盘突出",
    "耳洞刺激穴位预防近视",
    "长期喝咖啡致癌",
    "女性刮腋毛导致乳腺癌发病率高",
  ]) assert.equal(classifyVerificationTrack(claim(text), HEALTH_META, NOW), "knowledge", text);
});

test("分轨硬否决仍优先：近期年份与统计口径不回 knowledge", () => {
  assert.equal(classifyVerificationTrack(claim("2024 年研究发现喝咖啡致癌"), HEALTH_META, NOW), "slot");
  assert.equal(classifyVerificationTrack(claim("某地胃癌发病率同比下降 12%"), HEALTH_META, NOW), "slot");
});