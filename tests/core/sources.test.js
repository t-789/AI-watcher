import test from "node:test";
import assert from "node:assert/strict";
import { hostOf, similarity, selectForJudgement, tierFor, tierOfHost } from "../../src/core/sources.js";

test("tierOfHost：按完整主机名最长后缀匹配；表外与空串一律档位 4", () => {
  assert.equal(tierOfHost("www.gov.cn"), 1);
  assert.equal(tierOfHost("stats.gov.cn"), 1);
  assert.equal(tierOfHost("zh.wikipedia.org"), 2);
  assert.equal(tierOfHost("baike.baidu.com"), 2);
  assert.equal(tierOfHost("finance.sina.com.cn"), 3);
  assert.equal(tierOfHost("news.qq.com"), 3);
  assert.equal(tierOfHost("zhuanlan.zhihu.com"), 4);
  assert.equal(tierOfHost("tieba.baidu.com"), 4, "同属 baidu.com，但贴吧是 4、百科是 2");
  assert.equal(tierOfHost("mp.weixin.qq.com"), 4, "最长后缀优先：公众号压过 qq.com 的档位 3");
  assert.equal(tierOfHost("mp.sohu.com"), 4);
  assert.equal(tierOfHost("some-unknown-site.example"), 4);
  assert.equal(tierOfHost(""), 4);
  assert.equal(tierOfHost("notsina.com.cn"), 4, "后缀必须按域名边界匹配，不能是字符串后缀");
});

test("hostOf：只认 http(s)，去掉 www，非法返回空串", () => {
  assert.equal(hostOf("https://www.Sina.com.cn/a"), "sina.com.cn");
  assert.equal(hostOf("javascript:alert(1)"), "");
  assert.equal(hostOf("not a url"), "");
  assert.equal(hostOf(null), "");
});

test("tierFor：厂商官网只对自家产品的断言算档位 1，其余降为档位 3", () => {
  const mi = { url: "https://www.mi.com/tv/s-pro" };
  assert.equal(tierFor(mi, { text: "小米电视 S Pro 原生刷新率 180Hz", query: "" }), 1);
  assert.equal(tierFor(mi, { text: "华为手机的屏幕刷新率", query: "华为 屏幕" }), 3, "小米官网说华为的事，不是第一手来源");
  assert.equal(tierFor(mi, { text: "刷新率 180Hz", query: "Xiaomi TV 180Hz" }), 1, "查询词里的英文品牌也算");
  assert.equal(tierFor({ url: "https://www.sina.com.cn/x" }, { text: "小米电视" }), 3, "非厂商站点走普通分级");
});

test("tierFor：ASCII 关键词要求单词边界（arm 不能命中 warm）", () => {
  const arm = { url: "https://www.arm.com/products" };
  assert.equal(tierFor(arm, { text: "warm weather this winter", query: "" }), 3);
  assert.equal(tierFor(arm, { text: "Cortex-X1 的解码器", query: "" }), 1);
  assert.equal(tierFor(arm, { text: "Arm 发布新架构", query: "" }), 1);
});

test("similarity：完全相同=1，无关≈0，空文本=0，忽略空白与标点", () => {
  assert.equal(similarity("小米首款RGB-Mini LED电视", "小米首款 RGB Mini LED 电视！"), 1);
  assert.ok(similarity("小米电视 180Hz 刷新率", "骁龙865 的 A77 大核") < 0.1);
  assert.equal(similarity("", "abc"), 0);
  assert.equal(similarity("a", "a"), 0, "太短不据此合并");
});

const R = (title, url, snippet, extra = {}) => ({ title, url, snippet, site: new URL(url).hostname.split(".").slice(-2).join("."), published_at: null, ...extra });
const claim = { text: "原生刷新率提高到了180Hz", kind: "number", query: "小米电视S Pro 2027 原生刷新率 180Hz" };

test("selectForJudgement：同一篇通稿被多家转载只算 1 个独立来源（真实例子：凤凰/17173/新浪摘要一字不差）", () => {
  const same = "屏幕搭载0.5%LR超低反射率低反屏，强光环境下减少反光干扰，刷新率方面原生4K 180Hz，开启3";
  const { judged, related, dropped } = selectForJudgement([
    R("小米首款RGB-Mini LED电视！S Pro RGB 2027正式发布", "https://feng.ifeng.com/c/1", same),
    R("小米首款RGB-Mini LED电视！S Pro RGB 2027正式发布", "https://news.17173.com/c/2", same),
    R("小米首款RGB-Mini LED电视！S Pro RGB 2027正式发布", "https://finance.sina.com.cn/c/3", same),
    R("小米电视 S Pro 2027 评测：画质与游戏体验", "https://www.ithome.com/c/4", "原生 180Hz，竞技模式 360Hz，3744 控色分区的实际表现"),
  ], claim);
  assert.equal(judged.length, 2, JSON.stringify(judged.map((j) => j.site)));
  assert.equal(dropped.similar, 2);
  assert.deepEqual(judged.map((j) => j.source_id), ["s1", "s2"]);
});

test("selectForJudgement：同一注册域名只留 1 个；档位 4 不送去判断，只进 related", () => {
  const { judged, related, dropped } = selectForJudgement([
    R("甲站点第一篇关于 180Hz 刷新率", "https://finance.sina.com.cn/a", "刷新率提高到了180Hz 的详细说明与参数对比"),
    R("甲站点第二篇完全不同的评测内容", "https://tech.sina.com.cn/b", "这里是另一篇讲电视画质与背光分区的文章内容"),
    R("知乎回答：180Hz 有必要吗", "https://zhuanlan.zhihu.com/p/1", "我觉得 180Hz 刷新率对大多数人没有意义"),
    R("B 站测评", "https://www.bilibili.com/video/BV1", "测评视频简介 180Hz"),
  ], claim);
  assert.equal(judged.length, 1);
  assert.equal(dropped.same_site, 1);
  assert.deepEqual(related.map((r) => r.site).sort(), ["bilibili.com", "zhihu.com"]);
  assert.ok(judged.every((j) => j.tier <= 3));
});

test("selectForJudgement：按档位升序、同档按检索排名；最多 6 个并编号 s1..s6；非法条目丢弃", () => {
  const results = [
    R("门户 A 的文章 180Hz 详解一二三", "https://www.sohu.com/a", "门户内容 aaa 刷新率 180Hz 的第一篇详解文章"),
    R("百科条目 刷新率 180Hz 概述四五六", "https://zh.wikipedia.org/wiki/x", "百科 bbb 刷新率 180Hz 的概述性介绍条目"),
    ...[
      ["ifeng.com", "发布会回顾", "雷军谈到今年的整体战略，强调生态联动与高端化路线持续推进"],
      ["sina.cn", "背光技术科普", "三色独立灯珠带来更纯净的色彩表现，同时降低串色与光晕现象"],
      ["163.com", "价格对比", "与上一代相比起售价下调八百元，65 英寸版本成为性价比之选"],
      ["qq.com", "游戏玩家体验", "竞技模式下输入延迟明显降低，主机与电脑连接都很顺畅稳定"],
      ["ithome.com", "拆解报告", "面板边框更窄，内部散热模组重新设计，整机重量略有增加"],
      ["smzdm.com", "购买建议", "预算充足可以直接入手，等促销也许会有更低的到手价格出现"],
      ["17173.com", "电竞适配", "支持可变刷新率与低延迟模式，对战类游戏的画面流畅度提升"],
    ].map(([d, title, snippet], i) => R(title + " 刷新率相关" + i, "https://www." + d + "/p" + i, snippet, { site: d })),
    { title: "", url: "https://bad.example/x", snippet: "x" },
    { title: "无效链接", url: "javascript:1", snippet: "x" },
  ];
  const { judged, dropped } = selectForJudgement(results, claim);
  assert.equal(judged.length, 6);
  assert.deepEqual(judged.map((j) => j.source_id), ["s1", "s2", "s3", "s4", "s5", "s6"]);
  assert.equal(judged[0].tier, 2, "档位 2 的维基排在档位 3 的前面，尽管检索排名靠后");
  assert.equal(dropped.invalid, 2);
});

test("评测媒体按行业媒体参与比对，论坛不升级；中英文 Notebookcheck 只算同一出版方", () => {
  for (const host of ["notebookcheck.net", "www.notebookcheck-cn.com", "macworld.com", "cnet.com"]) assert.equal(tierOfHost(host), 3);
  for (const host of ["forum.notebookcheck.net", "forums.macworld.com", "unknown-health.example", "notnotebookcheck.net"]) assert.equal(tierOfHost(host), 4);
  const result = selectForJudgement([
    R("中文独立测试文章", "https://www.notebookcheck-cn.com/a", "关于机身设计与键盘的中文描述", { site: "notebookcheck-cn.com" }),
    R("English lab review", "https://www.notebookcheck.net/b", "Battery life measurements and stress tests", { site: "notebookcheck.net" }),
    R("论坛交流", "https://forum.notebookcheck.net/a", "用户讨论内容", { site: "notebookcheck.net" }),
  ], claim);
  assert.equal(result.judged.length, 1);
  assert.equal(result.dropped.same_site, 2);
});
