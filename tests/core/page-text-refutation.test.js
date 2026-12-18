// 错句召回：同页直接否定/辟谣结论优先作为第二段送判，即使不与最高分段落相邻。
import test from "node:test";
import assert from "node:assert/strict";
import { locateParagraphs } from "../../src/core/page-text.js";

test("定位优先补入同页直接否定的非相邻段落", () => {
  const paragraphs = [
    { index: 0, text: "打屁股可能刺激肾上腺素分泌，被认为能提高智商。" },
    { index: 1, text: "文章接着介绍作者的童年经历。" },
    { index: 2, text: "总的来说，打屁股提高智商的结论并不成立。" },
    { index: 3, text: "编者按。" },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["打屁股", "肾上腺素"], keywords: ["提高智商"] });
  assert.deepEqual(located.map((entry) => entry.index), [0, 2]);
});

test("没有否定线索时保留相邻段上下文", () => {
  const paragraphs = [
    { index: 0, text: "研究对象是叶膜，关注摩擦系数。" },
    { index: 1, text: "实验显示叶膜降低摩擦系数。" },
    { index: 2, text: "无关附录。" },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["叶膜", "摩擦系数"] });
  assert.deepEqual(located.map((entry) => entry.index), [0, 1]);
});
