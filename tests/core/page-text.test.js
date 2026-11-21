import test from "node:test";
import assert from "node:assert/strict";
import { htmlToParagraphs, locateParagraphs } from "../../src/core/page-text.js";

// 合成页面（等价公开文本，不含用户材料）：导航/脚本/样式/评论/隐藏块/页脚都不该进正文
const SAMPLE = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>2024年出生人口数据公布</title>
  <meta property="article:published_time" content="2024-11-21T08:00:00+08:00">
  <style>.article{color:red}</style>
  <script>window.__DATA__ = {related: "脚本里的推荐不算正文"};</script>
</head>
<body>
  <nav class="site-nav"><a href="/">首页</a><a href="/news">新闻</a><a href="/sports">体育</a></nav>
  <div class="breadcrumb">首页 &gt; 财经 &gt; 人口</div>
  <main>
    <article>
      <h1>2024年出生人口数据公布</h1>
      <p>国家统计局11月21日公布数据：2024年全年出生人口954万人。</p>
      <p>与上年相比，出生人口增加52万人，人口出生率为6.77&#8240;。</p>
      <div class="comment-list"><div class="comment">评论区第一条不该出现</div></div>
      <p>与上年相比，出生人口增加52万人，人口出生率为6.77&#8240;。</p>
      <div hidden>隐藏区块不该出现</div>
      <span aria-hidden="true">装饰文字不该出现</span>
      <p>这是与人口无关的第三段，用来验证段落顺序。</p>
    </article>
  </main>
  <aside class="sidebar"><h2>相关推荐</h2><p>侧栏推荐不该出现</p></aside>
  <footer>版权所有 &copy; 2024</footer>
  <script>var trailing = "尾部脚本不该出现";</script>
</body>
</html>`;

const BODY = [
  "2024年出生人口数据公布",
  "国家统计局11月21日公布数据：2024年全年出生人口954万人。",
  "与上年相比，出生人口增加52万人，人口出生率为6.77‰。",
  "这是与人口无关的第三段，用来验证段落顺序。",
];

test("合成页面只留正文段落：去导航/评论/脚本/样式/隐藏块，顺序稳定且两次运行一致", () => {
  const paragraphs = htmlToParagraphs(SAMPLE);
  assert.deepEqual(paragraphs.map((p) => p.text), BODY);
  assert.deepEqual(paragraphs.map((p) => p.index), [0, 1, 2, 3]);
  for (const noise of ["脚本", "推荐", "评论", "隐藏", "装饰", "版权所有", "首页", "首页 > 财经"]) {
    assert.equal(paragraphs.some((p) => p.text.includes(noise)), false, "不该出现：" + noise);
  }
  assert.deepEqual(htmlToParagraphs(SAMPLE), paragraphs, "同一输入两次运行必须一致");
});

test("实体解码、空白折叠与段落去重", () => {
  const html = `<p>金额 &amp; 人数 &lt;单位&gt; &#33; &#x21;</p>
<p>   金额   &amp;   人数 &lt;单位&gt;   &#33; &#x21;  </p>
<p>不换行\u00a0空格与零宽\u200b字符</p>`;
  const texts = htmlToParagraphs(html).map((p) => p.text);
  assert.deepEqual(texts, ["金额 & 人数 <单位> ! !", "不换行 空格与零宽 字符"], "重复段只留一条，实体与特殊空白归一");
});

test("抽取有界：段落数、单段字符数、最短段落，非字符串输入返回空数组", () => {
  const many = Array.from({ length: 8 }, (_, i) => `<p>第 ${i} 段：这一段够长，能过最短段落门槛。</p>`).join("");
  assert.equal(htmlToParagraphs(many).length, 8);
  assert.deepEqual(htmlToParagraphs(many, { maxParagraphs: 3 }).map((p) => p.index), [0, 1, 2]);
  assert.deepEqual(htmlToParagraphs(many, { maxParagraphChars: 6 }).map((p) => p.text), Array.from({ length: 8 }, (_, i) => `第 ${i} 段：这一`.slice(0, 6)));
  assert.deepEqual(htmlToParagraphs(many, { minParagraphChars: 30 }), [], "短于门槛的碎片丢弃");
  assert.deepEqual(htmlToParagraphs(""), []);
  assert.deepEqual(htmlToParagraphs(null), []);
  assert.deepEqual(htmlToParagraphs(42), []);
});

test("定位：数值只在正文出现的那一段得分最高，并带着邻句返回", () => {
  const paragraphs = htmlToParagraphs(SAMPLE);
  const located = locateParagraphs(paragraphs, { anchors: ["中国", "出生人口"], numbers: ["954"], metric: "出生人口" });
  assert.equal(located.length, 2, "取 1–2 段");
  assert.deepEqual(located.map((p) => p.index), [0, 1], "按段落序返回：标题算相邻上文");
  const hit = located.find((p) => p.reasons.includes("number:954"));
  assert.equal(hit.index, 1, "带 954 的那一段才是主依据");
  assert.deepEqual(hit.reasons, ["anchor:出生人口", "number:954", "metric:出生人口"]);
  assert.equal(located.find((p) => p.index === 0).reasons.includes("number:954"), false);
  assert.deepEqual(locateParagraphs(paragraphs, { anchors: ["中国", "出生人口"], numbers: ["954"], metric: "出生人口" }), located, "同样输入同样结果");
});

test("定位：正文属另一年份时，reasons 里没有断言要的数值，只留对象与指标", () => {
  const paragraphs = [
    { index: 0, text: "网站介绍与本条断言无关。" },
    { index: 1, text: "2023年全年出生人口902万人，比上年减少54万人。" },
    { index: 2, text: "文章结尾的编辑署名与联系方式。" },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["出生人口"], numbers: ["2025", "954"], metric: "出生人口" });
  assert.equal(located.length, 1, "没有相邻的依据段就只给一段");
  assert.equal(located[0].index, 1);
  assert.deepEqual(located[0].reasons, ["anchor:出生人口", "metric:出生人口"], "2025 与 954 都没命中，缺的年份要能被下游看见");
});

test("定位：正文无相关段时返回空数组（不硬凑）", () => {
  const paragraphs = htmlToParagraphs(SAMPLE);
  assert.deepEqual(locateParagraphs(paragraphs, { anchors: ["电动自行车"], numbers: ["3.5"], metric: "养老金" }), []);
  assert.deepEqual(locateParagraphs([], { anchors: ["出生人口"] }), []);
  assert.deepEqual(locateParagraphs(paragraphs), [], "没有对象、数值、指标就不定位");
});

test("定位：纯数字要整段命中，全角数字与千分位不影响比对", () => {
  const paragraphs = [
    { index: 0, text: "2024年全年出生人口９５４万人，较上年增加５２万人。" },
    { index: 1, text: "另一条与人口统计无关的说明文字，只有年份 2024。" },
  ];
  assert.deepEqual(locateParagraphs(paragraphs, { numbers: ["954"] })[0].reasons, ["number:954"]);
  assert.deepEqual(locateParagraphs(paragraphs, { numbers: ["1,234"] }), [], "千分位归一后仍要求整段命中");
  const thousands = [{ index: 0, text: "全年出生人口 1,234 万人。" }];
  assert.deepEqual(locateParagraphs(thousands, { numbers: ["1234"] })[0].reasons, ["number:1234"]);
  assert.deepEqual(locateParagraphs(paragraphs, { numbers: ["1"] }), [], "单个数字 1 不能靠 2024 里的数字蒙到分数");
});
