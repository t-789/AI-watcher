import test from "node:test";
import assert from "node:assert/strict";
import { htmlToParagraphs, locateParagraphs } from "../../src/core/page-text.js";

test("citation_abstract meta 摘要作为高优先级段落，大小写/属性顺序/实体兼容", () => {
  const html = `<!doctype html><html><head>
    <meta content="Background: Diatom &amp; cell proliferation was measured after perturbation." name="CITATION_ABSTRACT">
  </head><body>
    <p>This is a normal body paragraph that should follow the abstract.</p>
  </body></html>`;
  const paragraphs = htmlToParagraphs(html);
  assert.deepEqual(paragraphs.map((p) => p.text), [
    "Background: Diatom & cell proliferation was measured after perturbation.",
    "This is a normal body paragraph that should follow the abstract.",
  ]);
  assert.deepEqual(paragraphs.map((p) => p.index), [0, 1], "摘要排在最前并重新编号");
});

test("dc.description meta 摘要（单引号、大小写混合）同样兜底", () => {
  const html = `<html><head><meta name='DC.Description' content='The study reports that diatom cell proliferation depends on light.'></head><body>
    <p>The article body paragraph is long enough to be extracted as well.</p></body></html>`;
  const paragraphs = htmlToParagraphs(html);
  assert.equal(paragraphs[0].text, "The study reports that diatom cell proliferation depends on light.");
  assert.equal(paragraphs[1].text, "The article body paragraph is long enough to be extracted as well.");
});

test("meta 摘要仍受 minParagraphChars / maxParagraphChars / maxParagraphs 约束", () => {
  const longAbstract = "Abstract: " + "diatom cell proliferation evidence ".repeat(10);
  const html = `<html><head><meta name="citation_abstract" content="${longAbstract}"></head><body>
    <p>Body paragraph long enough to survive the minimum length threshold.</p></body></html>`;

  const truncated = htmlToParagraphs(html, { maxParagraphChars: 24 });
  assert.equal(truncated[0].text.length, 24, "超过上限的摘要被裁剪");

  const onlyOne = htmlToParagraphs(html, { maxParagraphs: 1 });
  assert.equal(onlyOne.length, 1);
  assert.equal(onlyOne[0].index, 0);
  assert.ok(onlyOne[0].text.startsWith("Abstract: diatom cell proliferation"), "高优先级摘要占掉唯一名额");

  const shortMeta = `<html><head><meta name="citation_abstract" content="too short"></head><body><p>Body paragraph long enough to survive the minimum length threshold.</p></body></html>`;
  const shortOut = htmlToParagraphs(shortMeta, { minParagraphChars: 30 });
  assert.equal(shortOut.some((p) => p.text === "too short"), false, "短于门槛的摘要不纳入");
});

test("abstract / article-body 容器不被 NOISE_ATTR 误删，评论噪声仍被剔除", () => {
  const html = `<html><body>
    <section class="abstract"><h2>Abstract</h2><p>The diatom study abstract paragraph is long enough to keep.</p></section>
    <div class="article-body"><p>The article body paragraph is long enough to keep as well.</p></div>
    <div class="comment-list"><p>Comment noise should be removed entirely from the output.</p></div>
  </body></html>`;
  const texts = htmlToParagraphs(html).map((p) => p.text);
  assert.ok(texts.includes("The diatom study abstract paragraph is long enough to keep."));
  assert.ok(texts.includes("The article body paragraph is long enough to keep as well."));
  assert.equal(texts.some((text) => text.includes("Comment noise")), false, "明确 noise 列表内的评论容器继续丢弃");
});

test("英文 anchors / keywords 大小写不敏感命中并计分", () => {
  const paragraphs = [
    { index: 0, text: "Background: The diatom Thalassiosira pseudonana was cultured under controlled light." },
    { index: 1, text: "Cell proliferation was measured after CRISPR-Cas9 perturbation of the target gene." },
    { index: 2, text: "The rate of catalyst decay was unrelated to the reported organism." },
  ];
  const located = locateParagraphs(paragraphs, { anchors: ["DIATOM", "crispr-cas9"], keywords: ["cell proliferation"] });
  const hit = located.find((entry) => entry.index === 1);
  assert.ok(hit, "含英文别名与关键词的段落应命中");
  assert.ok(hit.reasons.includes("anchor:crispr-cas9"));
  assert.ok(hit.reasons.includes("keyword:cell proliferation"));
  assert.equal(hit.score, 6, "anchor 3 + keyword 3");
  const abstractHit = located.find((entry) => entry.index === 0);
  assert.ok(abstractHit.reasons.includes("anchor:DIATOM"), "reasons 保留原始大小写");
});

test("拉丁短词按词边界匹配：避免 rat→rate、gene→general 这类碎片误命中", () => {
  const paragraphs = [
    { index: 0, text: "The rate of reaction increased after treatment." },
    { index: 1, text: "A single rat was observed in the cage." },
    { index: 2, text: "General gene expression was quantified by PCR." },
  ];
  assert.deepEqual(locateParagraphs(paragraphs, { anchors: ["rat"] }), [
    { index: 1, score: 3, reasons: ["anchor:rat"] },
  ]);
  const geneHits = locateParagraphs(paragraphs, { anchors: ["gene"] });
  assert.deepEqual(geneHits.map((entry) => entry.index), [2], "gene 只命中独立词，不命中 General");
  assert.equal(locateParagraphs([{ index: 0, text: "Catalyst activity was measured." }], { anchors: ["cat"] }).length, 0);
});

test("拉丁词支持屈折词尾、连字符/空格互换与数字相邻单位", () => {
  const paragraphs = [
    { index: 0, text: "Diatoms and their diatomaceous earth were studied." },
    { index: 1, text: "CRISPR Cas9 editing and CRISPR-Cas9 delivery were compared." },
    { index: 2, text: "The 344ppi display density was reported." },
  ];
  assert.ok(locateParagraphs(paragraphs, { anchors: ["diatom"] })[0].reasons.includes("anchor:diatom"));
  assert.ok(locateParagraphs(paragraphs, { anchors: ["CRISPR-Cas9"] })[0].reasons.includes("anchor:CRISPR-Cas9"));
  assert.ok(locateParagraphs(paragraphs, { keywords: ["ppi"] })[0].reasons.includes("keyword:ppi"));
});

test("中文锚点、数字与指标打分保持原样", () => {
  const paragraphs = [{ index: 0, text: "国家统计局公布：2024年全年出生人口954万人。" }];
  const located = locateParagraphs(paragraphs, { anchors: ["出生人口"], numbers: ["954"], metric: "出生人口" });
  assert.deepEqual(located, [{ index: 0, score: 9, reasons: ["anchor:出生人口", "number:954", "metric:出生人口"] }]);
});
