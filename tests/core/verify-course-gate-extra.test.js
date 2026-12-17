import test from "node:test";
import assert from "node:assert/strict";
import { gateVerification } from "../../src/core/verify.js";
import { VERIFY_PROFILES } from "../../src/core/constants.js";
import { contentTypeOf, createLocalLabel } from "../../src/server/local-label.js";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";

const localLabel = createLocalLabel(loadStreamAnalysisConfig());

function itemOf(input) {
  const label = localLabel(input);
  return {
    title: input.title,
    topics: label.topics,
    value_notes: { content_type: label.content_type },
    annotation: { status: "local" },
  };
}

test("高校基础课/专业课纯讲课与分章分节课程判为「课程」，标准模式 not_applicable", () => {
  const cases = [
    { title: "高等数学精讲" },
    { title: "有机化学期末复习" },
    { title: "线性代数第一章", tags: ["大学课程"] },
  ];
  for (const input of cases) {
    const item = itemOf(input);
    assert.equal(item.value_notes.content_type, "课程", input.title);
    const gate = gateVerification(item, VERIFY_PROFILES.standard);
    assert.equal(gate.status, "not_applicable", input.title);
    assert.equal(gate.reason, "「课程」类系统教学内容默认不自动核验", input.title);
  }
});

test("大学学科名需与课程形态词或分章编号同时出现，才判为课程", () => {
  assert.equal(contentTypeOf({ title: "高等数学精讲" }, "知识"), "课程");
  assert.equal(contentTypeOf({ title: "数据结构 期末速成" }, "科技"), "课程");
  assert.equal(contentTypeOf({ title: "第一章 线性代数" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "线性代数 第三集" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "第一章 为什么天空是蓝色的" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "高等数学精讲" }, "生活"), "课程");
});

test("泛知识科普（含夹带少量理化生知识点）不被判为「课程」", () => {
  const cases = [
    {
      title: "有性生殖：基因的自私博弈",
      source_name: "芳斯塔芙",
      desc: "基因不是“自私”的吗？那为什么所有真核生物都不约而同地放弃一半的基因继承权去搞有性生殖呢？",
      tags: ["科学科普", "生物"],
    },
    {
      title: "困扰男性100年的问题？？小便池飞溅被终结了！",
      source_name: "毕导",
      desc: "用流体力学与物理知识讲解小便池飞溅的成因",
      tags: ["科学科普", "物理"],
    },
    {
      title: "谁在做“毒科普”的帮凶？",
      source_name: "中国食品报融媒体",
      desc: "食品化学知识与科普",
      tags: ["科普"],
    },
  ];
  for (const input of cases) {
    const item = itemOf(input);
    assert.notEqual(item.value_notes.content_type, "课程", input.title);
    assert.notEqual(gateVerification(item, VERIFY_PROFILES.standard).reason, "「课程」类系统教学内容默认不自动核验", input.title);
  }
});

test("新增课程规则只匹配标题且不误伤科普标题/简介分段", () => {
  // 简介里写分章编号 + 教材词，不得把标题普通的科普判成课程
  assert.notEqual(contentTypeOf({ title: "一个视频讲透天空为什么是蓝色的", desc: "第一章 光学 知识点 课本 教材" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "一个视频讲透", desc: "第一章 什么是细胞 课本 教材 知识点" }, "知识"), "课程");
  // 「科普合集」不是课程
  assert.notEqual(contentTypeOf({ title: "微积分科普合集" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "数据结构科普全集" }, "科技"), "课程");
  // 真正的课程标题照常命中
  assert.equal(contentTypeOf({ title: "微积分期末复习" }, "知识"), "课程");
  assert.equal(contentTypeOf({ title: "数据结构第一章 绪论", tags: ["课本"] }, "科技"), "课程");
});

test("「第N讲」仍只在知识/科技类目生效，美食分讲不判课程", () => {
  assert.equal(contentTypeOf({ title: "第3讲 晚餐吃什么" }, "美食"), "vlog");
  assert.notEqual(contentTypeOf({ title: "第3讲 晚餐吃什么" }, "美食"), "课程");
  assert.equal(contentTypeOf({ title: "第3讲 细胞结构" }, "知识"), "课程");
});
