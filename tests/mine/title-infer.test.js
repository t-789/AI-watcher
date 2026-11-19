import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createTitleInferencer } from "../../src/core/mine/title-infer.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const lexicon = JSON.parse(readFileSync(join(ROOT, "config/mine/lexicon.json"), "utf8"));
const infer = createTitleInferencer(lexicon);
const cat = (t) => infer.infer(t).cat_l1;

test("标题推断：明确品类能认出来", () => {
  assert.equal(cat("上分攻略：这局打野怎么开"), "游戏");
  assert.equal(cat("考研数学基础班第 3 讲"), "知识");
  assert.equal(cat("显卡开箱实测 4090"), "科技");
  assert.equal(cat("家常菜 红烧肉做法"), "美食");
});

test("标题推断：认不出就返回 null，绝不硬猜", () => {
  assert.equal(cat(""), null);
  assert.equal(cat("今天天气不错"), null);
  assert.equal(cat(null), null);
  assert.equal(infer.infer("今天天气不错").cat_conf, 0);
});

test("标题推断：歧义（两类打平）时不给结论", () => {
  // 构造一个同时命中两个类且权重相同的标题
  const r = infer.infer("美食 游戏");
  assert.equal(r.cat_l1, null, "两类打平应当不给类别，实际：" + r.cat_l1);
});

test("标题推断：置信度落在合理区间，且来源标 inferred", () => {
  const r = infer.infer("游戏攻略 上分技巧 开黑");
  assert.equal(r.cat_l1, "游戏");
  assert.ok(r.cat_conf >= 0.45 && r.cat_conf <= 0.75);
  assert.ok(r.hits.length >= 1);
});

test("标题推断：长词优先（不会被短词拆走）", () => {
  // "游戏解说" 在词表里属于游戏，命中后不应该再被别的类别抢走
  const r = infer.infer("游戏解说合集");
  assert.equal(r.cat_l1, "游戏");
});
