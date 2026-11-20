import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createTitleInferencer } from "../../src/core/stream-analysis/title-infer.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const lexicon = JSON.parse(readFileSync(join(ROOT, "config/stream-analysis/lexicon.json"), "utf8"));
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
  const r = infer.infer("美食 游戏");
  assert.equal(r.cat_l1, null, "两类打平应当不给类别，实际：" + r.cat_l1);
});

test("标题推断：置信度落在合理区间", () => {
  const r = infer.infer("游戏攻略 上分技巧 开黑");
  assert.equal(r.cat_l1, "游戏");
  assert.ok(r.cat_conf >= 0.45 && r.cat_conf <= 0.8);
  assert.ok(r.hits.length >= 1);
});

test("标题推断：长词优先，整体词不被拆碎", () => {
  assert.equal(infer.infer("游戏解说合集").cat_l1, "游戏");
  assert.equal(infer.infer("今天吃鸡了").cat_l1, "游戏");
});

test("标题推断：UP 名是弱证据，冲突时标题赢", () => {
  const r = infer.infer({ title: "原神新版本开服", upName: "荒草音乐" });
  assert.equal(r.cat_l1, "游戏", "标题证据必须压过 UP 名，实际：" + r.cat_l1);
});

test("标题推断：只有 UP 名时也能给出类别（弱信号成立）", () => {
  const r = infer.infer({ title: "9月9日", upName: "江小志讲动物" });
  assert.equal(r.cat_l1, "生活");
});

// 真实标题回归集：全部来自一次真实的未登录 B 站首页采集。
// 词表改动如果把这些弄错，测试会立刻红。
const GOLDEN = [
  ["小鸟俯卧撑", "成吉思鸡", "生活"],
  ["尝试一些奇奇怪怪的小众火锅食材…", "某UP", "美食"],
  ["冷知识：Bin 是老饭友了", "某UP", "知识"],
  ["流落日本近 400 年的明代音乐，找回来了", "某UP", "音乐"],
  ["《哈利波特与死亡火器》", "推背兔", "影视"],
  ["特朗普访华座驾 空军一号都有哪些秘密？", "Chris的军事基地", "资讯"],
  ["一个视频告诉你 GTA6 多真实", "EdmundDZhang", "游戏"],
  ["怪不得都叫 Faker 绝境之王", "荒草音乐", "游戏"],
  ["每年发钱、不调休，人均 GDP 最高的城市", "隔壁刘同学", "知识"],
  ["印度街头廉价中餐厅！5 元一份！阿三炒饭有多离谱？", "子文又饿了", "美食"],
  ["俄乌战争打了四年多，前线为什么几乎不动？", "世界的形状", "资讯"],
  ["斯内普演唱《Someone Like You》", "王与也行", "音乐"],
  ["英伟达拒绝黄仁勋，史上最大的泡沫更脆弱了", "汤山老王", "科技"],
  ["玩刀锋宝贝后再玩阿珂以为自己开挂了。", "流夜一动不动", "游戏"],
  ["全世界最顶级的鲍鱼！到底有多好吃？", "渣叔爱酒", "美食"],
  ["CS2 海克斯大乱 go 来了！", "是橘长呀", "游戏"],
  ["冬天住房车里舒服吗？下雪天房车旅行是什么体验？", "杨旭游记", "生活"],
  ["我亲眼看到了量子力学，真的太诡异了！", "Veritasium真理元素", "知识"],
  ["CBS：最新法医证据显示爱泼斯坦应死于谋杀", "波士顿圆脸", "资讯"],
  ["探秘日本最贵关东煮，价格差 50 倍！", "Meetfood觅食", "美食"],
];

test("真实标题回归集：20 条真实标题必须全部认得对（含不得分错）", () => {
  const wrong = [];
  for (const [title, upName, expect] of GOLDEN) {
    const got = infer.infer({ title, upName }).cat_l1;
    if (got !== expect) wrong.push(title.slice(0, 24) + " → " + got + "（应为 " + expect + "）");
  }
  assert.deepEqual(wrong, [], "分错或没分出来：" + wrong.join("；"));
});
