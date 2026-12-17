import test from "node:test";
import assert from "node:assert/strict";
import { extractLeadEnglishTerms, selectFactSources, selectVerificationCandidates } from "../../src/core/fact-sources.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";
import { lostAnchors, queryProblem, validateRefine } from "../../src/core/verify-plan.js";
import { fuzzyPinyin, readingsOf, validateHomophoneCorrection } from "../../src/core/pinyin.js";
import { validateStances } from "../../src/server/ai.js";

test("extractLeadEnglishTerms 从白名单百科的原文抽学名，生成 ASCII 变体并过滤引文与缩写", () => {
  const related = [
    { url: "https://zh.wikipedia.org/wiki/中心硅藻", title: "中心硅藻", snippet: "中心硅藻（Centric diatoms）是一类硅藻。" },
    { url: "https://zh.wikipedia.org/wiki/穆勒棘轮", title: "穆勒棘轮", snippet: "穆勒棘轮（Müller's ratchet）由穆勒（Muller, 1964）提出。" },
    { url: "https://baike.baidu.com/item/脱氧核糖核酸", title: "脱氧核糖核酸", snippet: "脱氧核糖核酸（DNA）是遗传物质。" },
    { url: "https://example.com/x", title: "无关站点", snippet: "中心硅藻（Fake English Name）" },
  ];
  const diatoms = extractLeadEnglishTerms(related, "中心硅藻");
  assert.ok(diatoms.includes("Centric diatoms"));
  assert.ok(!diatoms.some((term) => term.includes("Fake")), "非白名单站点不得提供学名");
  const ratchet = extractLeadEnglishTerms(related, "穆勒棘轮");
  assert.ok(ratchet.includes("Müller's ratchet"));
  assert.ok(ratchet.includes("Muller's ratchet"), "应生成 ASCII 变体");
  assert.ok(!ratchet.some((term) => term.includes("1964")), "应过滤人名+年份引文");
  assert.ok(!ratchet.includes("Muller"), "引文分段后的姓名单词也不得混入");
  assert.deepEqual(extractLeadEnglishTerms([
    { url: "https://zh.wikipedia.org/wiki/穆勒棘轮", title: "穆勒棘轮", snippet: "穆勒棘轮（Muller, 1964）提出该机制。" },
  ], "穆勒棘轮"), []);
  // 括号内的标签写法不被括号边界污染；含变音符的拉丁词按 ASCII 变体判定长度
  const label = extractLeadEnglishTerms([
    { url: "https://zh.wikipedia.org/wiki/棘轮", title: "棘轮", snippet: "棘轮（学名：Böhm's ratchet）是示例。" },
  ], "棘轮");
  assert.ok(label.includes("Böhm's ratchet"));
  assert.ok(label.includes("Bohm's ratchet"));
  const dna = extractLeadEnglishTerms(related, "脱氧核糖核酸");
  assert.ok(!dna.includes("DNA"), "过短纯缩写应被过滤");
  // 没有原文背书/没有原文对象时不抽
  assert.deepEqual(extractLeadEnglishTerms(related, "不存在的对象"), []);
  assert.deepEqual(extractLeadEnglishTerms([], "中心硅藻"), []);
});

test("verifiedEntityAliases 只放宽 entity 锚点，model/year 零放宽；validateRefine 据此放行英文查询", () => {
  const anchors = [
    { quote: "中心硅藻", kind: "entity" },
    { quote: "1964年", kind: "year", resolved: "1964年" },
    { quote: "X2", kind: "model" },
  ];
  const options = { verifiedEntityAliases: { 中心硅藻: ["Centric diatoms"] } };
  assert.deepEqual(lostAnchors("Centric diatoms mitosis", anchors, options).sort(), ["1964年", "X2"]);
  assert.equal(lostAnchors("Centric diatoms 1964 X2", anchors, options).length, 0);
  // 未提供别名时英文查询仍被拒绝
  assert.equal(queryProblem("Centric diatoms mitosis", { anchors: anchors.slice(0, 1) }), "lost_anchor");
  assert.equal(queryProblem("Centric diatoms mitosis", { anchors: anchors.slice(0, 1), ...options }), null);
  const decision = validateRefine({ action: "search", query: "Centric diatoms mitosis" }, { anchors: anchors.slice(0, 1), ...options });
  assert.equal(decision.action, "search");
  // 与中文原名重复时仍是 duplicate_query
  assert.equal(queryProblem("Centric diatoms mitosis", { anchors: anchors.slice(0, 1), ...options, seenQueries: ["centricdiatomsmitosis"] }), "duplicate_query");
});

test("静态拼音表覆盖常用字与多音字，模糊音折算可用", () => {
  assert.ok(readingsOf("穆").includes("mu"));
  assert.ok(readingsOf("重").length >= 2, "多音字应有多个读音");
  assert.equal(fuzzyPinyin("zhang"), "zan");
  assert.equal(fuzzyPinyin("chang"), "can");
  assert.equal(fuzzyPinyin("lang"), "nan");
  assert.ok(readingsOf("龘") === null || Array.isArray(readingsOf("龘")));
});

test("同音纠错四道硬门槛：3–6 字同音通过，2 字模糊音、跨音字、非对象、数字与表外字拦截", () => {
  const ok = validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒棘轮", entity: "穆勒吉伦" });
  assert.equal(ok.ok, true);
  assert.equal(ok.score, 1);
  // 2 字精确同音允许，2 字模糊音拦截
  assert.equal(validateHomophoneCorrection({ original: "吉伦", corrected: "棘轮", entity: "吉伦" }).ok, true);
  const shortFuzzy = validateHomophoneCorrection({ original: "知道", corrected: "资道", entity: "知道" });
  assert.equal(shortFuzzy.ok, false);
  assert.equal(shortFuzzy.reason, "short_fuzzy");
  // 跨音字拦截
  const cross = validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒吉马", entity: "穆勒吉伦" });
  assert.equal(cross.ok, false);
  assert.equal(cross.reason, "different_reading");
  // 非当前对象不加改
  assert.equal(validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒棘轮", entity: "别的对象" }).reason, "not_entity");
  // entity 锚点也允许
  assert.equal(validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒棘轮", anchors: [{ kind: "entity", quote: "穆勒吉伦" }] }).ok, true);
  // 数字、型号、等长约束
  assert.equal(validateHomophoneCorrection({ original: "穆勒吉伦2", corrected: "穆勒棘轮2", entity: "穆勒吉伦2" }).reason, "not_chinese");
  assert.equal(validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒棘", entity: "穆勒吉伦" }).reason, "length_mismatch");
  // 表外生僻字不允许猜测替换；原字保留可以
  assert.equal(readingsOf("龘"), null);
  assert.equal(validateHomophoneCorrection({ original: "龘穆", corrected: "齉穆", entity: "龘穆" }).ok, false);
  assert.equal(validateHomophoneCorrection({ original: "龘吉伦", corrected: "龘棘轮", entity: "龘吉伦" }).ok, true);
  // 同字不算纠错
  assert.equal(validateHomophoneCorrection({ original: "穆勒吉伦", corrected: "穆勒吉伦", entity: "穆勒吉伦" }).reason, "unchanged");
});

test("同音通道经 bindQuote 绑定：来源写纠错词而原句写字幕词时仍能计票", () => {
  const out = validateStances(
    [{ source_id: "s1", stance: "support", quote: "穆勒棘轮是一种演化机制。", subject: "穆勒棘轮" }],
    [{ source_id: "s1", title: "穆勒棘轮", snippet: "穆勒棘轮是一种演化机制。" }],
    {
      claimText: "穆勒吉伦是一种演化机制", claimKind: "quote",
      claimContext: { entity: "穆勒吉伦", homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" } },
      anchors: [{ kind: "entity", quote: "穆勒吉伦" }],
    },
  );
  assert.equal(out[0].stance, "support");
  assert.equal(out[0].downgraded, undefined);
  // 没有受控通道时，同样的来源与对象对不上
  const without = validateStances(
    [{ source_id: "s1", stance: "support", quote: "穆勒棘轮是一种演化机制。", subject: "穆勒棘轮" }],
    [{ source_id: "s1", title: "穆勒棘轮", snippet: "穆勒棘轮是一种演化机制。" }],
    { claimText: "穆勒吉伦是一种演化机制", claimKind: "quote", claimContext: { entity: "穆勒吉伦" }, anchors: [{ kind: "entity", quote: "穆勒吉伦" }] },
  );
  assert.notEqual(without[0].stance, "support");
});

test("同音纠错词参与选源覆盖度，alternatives 中的百科页带 url 进入 leadSources", () => {
  const claim = {
    text: "穆勒吉伦是一种演化机制", kind: "quote",
    context: { entity: "穆勒吉伦", homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" } },
  };
  const corrected = { url: "https://www.news.cn/a/1", title: "穆勒棘轮是一种演化机制", snippet: "穆勒棘轮是一种演化机制。" };
  const noise = { url: "https://www.xinhuanet.com/a/2", title: "城市天气预报", snippet: "今天多云转晴。" };
  const selected = selectFactSources([noise, corrected], claim, catalog);
  assert.equal(selected.judged[0].url, corrected.url, "纠错词的覆盖度应参与排序");

  const alternative = {
    url: "https://baike.baidu.com/item/穆勒棘轮", title: "穆勒棘轮（Muller's ratchet）",
    snippet: "穆勒棘轮（Muller's ratchet）是一种演化机制。", site: "baike.baidu.com",
  };
  const candidates = selectVerificationCandidates([], [alternative], claim, catalog);
  assert.equal(candidates.leadSources.length, 1);
  assert.equal(candidates.leadSources[0].url, alternative.url);
  assert.equal(candidates.leads[0].url, undefined, "面向模型的 leads 仍不带 url");
});
