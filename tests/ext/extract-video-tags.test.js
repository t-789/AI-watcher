// 视频页标签只从已渲染 DOM 读取；结构变化时返回空数组，不抛错。
import assert from "node:assert/strict";
import test from "node:test";
import { extractVideoPage } from "../../src/adapters/bilibili/extract.js";

function fakePage(tags, selector = ".video-tag-container a.tag-link") {
  return {
    location: { href: "https://www.bilibili.com/video/BV1Ke1tzXEVr/" },
    title: "有性生殖：基因的自私博弈_哔哩哔哩",
    querySelector: () => null,
    querySelectorAll: (s) => (s === selector ? tags.map((textContent) => ({ textContent })) : []),
  };
}

test("视频页标签按可见 DOM 提取，去重并限量", () => {
  const tags = [" 生命科学 ", "演化", "生命科学", "", "有性生殖", "  "];
  assert.deepEqual(extractVideoPage(fakePage(tags)).tags, ["生命科学", "演化", "有性生殖"]);
  const many = Array.from({ length: 20 }, (_, i) => "标签" + i);
  assert.equal(extractVideoPage(fakePage(many)).tags.length, 12);
});

test("旧版页面结构走 video_tag 链接兜底；没有标签时返回空数组", () => {
  const fallback = fakePage(["生物", "科普"], 'a[href*="from_source=video_tag"]');
  assert.deepEqual(extractVideoPage(fallback).tags, ["生物", "科普"]);
  assert.deepEqual(extractVideoPage(fakePage([])).tags, []);
});
