// 正文段落定位：相邻反驳段优先于非反驳邻段；英文裸 do not/cannot 不再当作反驳线索。
import test from "node:test";
import assert from "node:assert/strict";
import { locateParagraphs } from "../../src/core/page-text.js";

test("相邻段带明确反驳线索时优先于得分更高的非反驳邻段", () => {
  const paragraphs = [
    { index: 0, text: "叶膜 摩擦系数 试验机 30 人 40 人" },
    { index: 1, text: "叶膜 30 人 并不成立" },
    { index: 2, text: "叶膜 摩擦系数 试验机 40 人" },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["叶膜", "摩擦系数", "试验机"], numbers: ["30", "40"] });
  assert.deepEqual(located.map((entry) => entry.index), [0, 1]);
});

test("英文免责声明中的 does not 不再抢走第二段；明确反驳段仍优先", () => {
  const paragraphs = [
    { index: 0, text: "叶膜 摩擦系数 试验机 30 人 40 人" },
    { index: 1, text: "叶膜 摩擦系数 试验机" },
    { index: 2, text: "叶膜 30 人. This page does not provide medical advice." },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["叶膜", "摩擦系数", "试验机"], numbers: ["30", "40"] });
  assert.deepEqual(located.map((entry) => entry.index), [0, 1]);
});

test("同页非相邻段明确写没有证据时仍优先作为第二段", () => {
  const paragraphs = [
    { index: 0, text: "叶膜 摩擦系数 试验机 30 人 40 人" },
    { index: 1, text: "叶膜 摩擦系数 试验机" },
    { index: 2, text: "叶膜 30 人 没有证据表明它有效" },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["叶膜", "摩擦系数", "试验机"], numbers: ["30", "40"] });
  assert.deepEqual(located.map((entry) => entry.index), [0, 2]);
});
