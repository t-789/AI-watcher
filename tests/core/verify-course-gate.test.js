import test from "node:test";
import assert from "node:assert/strict";
import { gateVerification } from "../../src/core/verify.js";
import { VERIFY_PROFILES, VERIFY_MODES } from "../../src/core/constants.js";
import { createLocalLabel } from "../../src/server/local-label.js";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";

const localLabel = createLocalLabel(loadStreamAnalysisConfig());

function itemOf(title, extra = {}) {
  const label = localLabel({ title, ...extra });
  return {
    title,
    topics: label.topics,
    value_notes: { content_type: label.content_type },
    annotation: { status: "local", label_version: "local-13-v2" },
  };
}

const COURSE_TITLES = ["【高考系统课】化学反应原理", "光合作用知识详解【高中生物必修1】"];

test("系统课程标题被判为「课程」并在三档模式下默认 not_applicable（含理由）", () => {
  for (const title of COURSE_TITLES) {
    const item = itemOf(title);
    assert.equal(item.value_notes.content_type, "课程", title);
    for (const mode of VERIFY_MODES) {
      const gate = gateVerification(item, VERIFY_PROFILES[mode]);
      assert.equal(gate.status, "not_applicable", mode + " " + title);
      assert.equal(gate.reason, "「课程」类系统教学内容默认不自动核验");
    }
  }
});

test("三档 VERIFY_PROFILES 都显式排除「课程」", () => {
  for (const mode of VERIFY_MODES) {
    assert.deepEqual([...VERIFY_PROFILES[mode].gate.excludedTypes], ["课程"], mode);
  }
});

test("科普/生活/数码视频不被判为课程，标准模式与强护航正常放行", () => {
  const items = [
    itemOf("有性生殖：基因的自私博弈", { tags: ["科学科普", "生物"] }),
    itemOf("困扰男性100年的问题？？小便池飞溅被终结了！", { desc: "用流体力学与物理知识讲解小便池飞溅的成因", tags: ["科学科普", "物理"] }),
    itemOf("10 分钟讲透相对论", { desc: "科普：光速不变与相对时空", tags: ["科普"] }),
    itemOf("为什么天空是蓝色的", { desc: "大气散射与光学常识", tags: ["科普"] }),
  ];
  for (const item of items) {
    assert.notEqual(item.value_notes.content_type, "课程", item.title);
    const standard = gateVerification(item, VERIFY_PROFILES.standard);
    assert.equal(standard.status, "eligible", item.title + " => " + JSON.stringify(standard));
    const guardian = gateVerification(item, VERIFY_PROFILES.guardian);
    assert.equal(guardian.status, "eligible", item.title);
  }
});

test("「第N讲」只有知识/科技类目才视为课程，美食分讲不误伤", () => {
  const lecture = itemOf("第3讲 细胞结构", { tags: ["生物"] });
  assert.equal(lecture.value_notes.content_type, "课程");
  const food = itemOf("第3讲 晚餐吃什么", { tags: ["美食"] });
  assert.notEqual(food.value_notes.content_type, "课程");
});

test("旧策略/自定义策略未声明 excludedTypes 时沿用 standard 的排除表", () => {
  const item = itemOf(COURSE_TITLES[0]);
  const gate = gateVerification(item, { eligibleTopics: ["science", "study"], eligibleTypes: ["资讯", "课程"] });
  assert.equal(gate.status, "not_applicable");
  const relaxed = gateVerification(item, { excludedTypes: [], eligibleTopics: ["science", "study"], eligibleTypes: ["资讯", "课程"] });
  assert.equal(relaxed.status, "eligible");
});
