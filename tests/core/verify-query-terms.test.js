import test from "node:test";
import assert from "node:assert/strict";
import { detectQueryTermSubstitutions, sanitizeQueryCorrections, scienceTermAliases } from "../../src/core/science-terms.js";
import { lostAnchors, originalSourceQuery, queryProblem, validateRefine } from "../../src/core/verify-plan.js";
import { aggregateFactVerification, pickPopup } from "../../src/core/verify.js";
import { queryCorrectionNote } from "../../src/core/verify-text.js";
import { prepareClaimSources, validatePlanClaims, validateStances } from "../../src/server/ai.js";

test("术语归一化只处理大小写、的/分子/状态下，不把不同对象混为一谈", () => {
  const aliases = scienceTermAliases("特殊状态的叶绿素A分子");
  assert.ok(aliases.includes("特殊状态下的叶绿素a"));
  assert.ok(aliases.includes("特殊状态叶绿素a"));
  assert.ok(aliases.includes("特殊状态的叶绿素a"));
  assert.ok(scienceTermAliases("叶绿体的基质").includes("叶绿体基质"));
  assert.ok(scienceTermAliases("叶绿素A分子").includes("叶绿素a"));
  assert.ok(!scienceTermAliases("叶绿素A").some((alias) => alias.includes("叶绿素b")));
});

test("查询词替换：机制→基质通过，特殊状态叶绿素a是归一化，新增词不误报", () => {
  const context = { entity: "暗反应", anchors: [{ kind: "entity", quote: "暗反应" }, { kind: "entity", quote: "叶绿体" }] };
  const corrections = detectQueryTermSubstitutions("暗反应的场所是叶绿体的机制", "暗反应 场所 叶绿体基质", context);
  assert.deepEqual(corrections.map((entry) => [entry.kind, entry.verified, entry.corrected]), [["homophone", true, "叶绿体基质"]]);
  const normalization = detectQueryTermSubstitutions("特殊状态的叶绿素A分子可以把光能转化成电能", "特殊状态叶绿素a 光能 转化 电能", {
    entity: "特殊状态的叶绿素A分子", anchors: [{ kind: "entity", quote: "特殊状态的叶绿素A分子" }],
  });
  assert.equal(normalization[0].kind, "normalization");
  assert.equal(normalization[0].verified, true);
  assert.deepEqual(detectQueryTermSubstitutions("暗反应的场所是叶绿体的机制", "暗反应 场所 总色素 机制", context), []);
});

test("首轮计划记录替换与术语别名；已验证别名可过 lostAnchors，model/year 零放宽", () => {
  const text = "暗反应的场所是叶绿体的机制";
  const sources = prepareClaimSources({ segments: [{ t: 10, text }] });
  const raw = [{
    text, kind: "event", query: "暗反应 场所 叶绿体基质",
    anchors: [{ quote: "暗反应", kind: "entity" }, { quote: "叶绿体", kind: "entity" }],
    expression: "assertion", attitude: "endorsed", object_state: "resolved",
  }];
  const [claim] = validatePlanClaims(raw, sources).claims;
  assert.equal(claim.plan.query, "暗反应 场所 叶绿体基质");
  assert.equal(claim.plan.query_source, "model");
  assert.equal(claim.plan.query_corrections[0].kind, "homophone");
  assert.equal(claim.context.query_corrections[0].corrected, "叶绿体基质");
  assert.ok(claim.context.entity_aliases["暗反应"].includes("暗反应"));

  const anchors = [
    { quote: "特殊状态的叶绿素A分子", kind: "entity" },
    { quote: "2024年", kind: "year", resolved: "2024年" },
    { quote: "X2", kind: "model" },
  ];
  assert.deepEqual(lostAnchors("特殊状态叶绿素a 光能", anchors), ["2024年", "X2"]);
  assert.deepEqual(lostAnchors("特殊状态叶绿素a 2024年 X2", anchors), []);
  assert.equal(queryProblem("特殊状态叶绿素a 光能", { anchors: anchors.slice(0, 1) }), null);
  assert.equal(validateRefine({ action: "search", query: "特殊状态叶绿素a 光能" }, { anchors: anchors.slice(0, 1) }).action, "search");
});

test("首轮查询用同音纠正词替换 entity 锚点时仍保留模型查询，不退回 fallback", () => {
  const text = "ATP的移动方向是由类囊体到机制";
  const sources = prepareClaimSources({ segments: [{ t: 10, text }] });
  const raw = [{
    text, kind: "event", query: "ATP 光合作用 移动方向 类囊体 基质",
    anchors: [{ quote: "ATP", kind: "entity" }, { quote: "类囊体", kind: "entity" }, { quote: "机制", kind: "entity" }],
    expression: "assertion", attitude: "endorsed", object_state: "resolved",
  }];
  const [claim] = validatePlanClaims(raw, sources).claims;
  assert.equal(claim.plan.query_source, "model");
  assert.equal(claim.plan.problem, null);
  assert.equal(claim.plan.query, "ATP 光合作用 移动方向 类囊体 基质");
  assert.deepEqual(claim.context.query_corrections.map((entry) => [entry.original, entry.corrected, entry.verified]), [["机制", "基质", true]]);
});

test("普通副词与功能词不参与查询同音替换：一直不会被当成抑制的字幕错字", () => {
  const text = "实际上在我们人类胚胎发育的最早阶段 来自精子的基因甚至都直接被禁止表达 一直到胚胎发育到一定复杂度 只靠卵子的那一份基因忙不过来的时候 才开始给精子基因一点点解禁";
  const context = { entity: "人类胚胎发育的最早阶段", anchors: [{ quote: "人类胚胎发育的最早阶段", kind: "entity" }] };
  const corrections = detectQueryTermSubstitutions(
    text,
    "人类胚胎发育的最早阶段 人类 胚胎 早期 精子 基因 表达 抑制 卵子",
    context,
  );
  assert.deepEqual(corrections, []);
});

test("旧记录清理：功能词上的同音替换被移除，已校验的术语替换保留", () => {
  const kept = sanitizeQueryCorrections([
    { original: "一直", corrected: "抑制", verified: true, kind: "homophone", score: 1 },
    { original: "机制", corrected: "基质", verified: true, kind: "homophone", score: 1 },
    { original: "特殊状态的叶绿素A", corrected: "特殊状态叶绿素a", verified: true, kind: "normalization", score: 1 },
  ]);
  assert.deepEqual(kept.map((entry) => [entry.original, entry.corrected, entry.kind]), [
    ["机制", "基质", "homophone"],
    ["特殊状态的叶绿素A", "特殊状态叶绿素a", "normalization"],
  ]);
});

test("特殊状态的叶绿素A分子与来源的特殊状态下的叶绿素a可以绑定", () => {
  const claimText = "他们就会把光能传给极少数处 有特殊状态的叶绿素A分子 那这部分处有特殊状态的叶绿素A分子 就可以把光能进一步转化成电能";
  const quote = "特殊状态下的叶绿素a分子有将光能转变成电能的作用。";
  const out = validateStances(
    [{ source_id: "s1", stance: "support", quote, subject: "特殊状态下的叶绿素a" }],
    [{ source_id: "s1", title: "少数特殊状态的叶绿素a分子有将光能转变成电能的作用", snippet: quote }],
    { claimText, claimKind: "event", claimContext: { entity: "特殊状态的叶绿素A分子", lines: [] }, anchors: [{ kind: "entity", quote: "特殊状态的叶绿素A分子" }] },
  );
  assert.equal(out[0].stance, "support");
  assert.equal(out[0].downgraded, undefined);
});

test("首轮同音替换封顶 weak_* 并抑制标准弹窗；固定提示不含禁用词", () => {
  const claim = {
    text: "暗反应的场所是叶绿体的机制", kind: "quote",
    context: { entity: "暗反应", query_corrections: [{ original: "叶绿体的机制", corrected: "叶绿体基质", kind: "homophone", verified: true }] },
  };
  const source = (url, stance, group) => ({
    source_id: url.slice(-1), title: "暗反应场所", url, site: "news.cn", stance,
    quote: "暗反应的场所是叶绿体的基质", fact_source: { tier: 1, group },
  });
  const support = aggregateFactVerification({ claim, judged: [source("https://www.news.cn/1", "support", "g1"), source("https://www.news.cn/2", "support", "g2")], now: 1000 });
  assert.equal(support.assessment, "weak_support");
  assert.equal(support.standard_popup_suppressed, true);
  assert.equal(support.query_corrections[0].corrected, "叶绿体基质");
  const conflict = aggregateFactVerification({ claim, judged: [source("https://www.news.cn/1", "support", "g1"), source("https://www.news.cn/2", "contradict", "g2")], now: 1000 });
  assert.equal(conflict.assessment, "conflicting");
  assert.equal(pickPopup([conflict], "standard"), null);
  assert.equal(pickPopup([conflict], "guardian"), 0);
  assert.ok(queryCorrectionNote({ original: "机制", corrected: "基质", kind: "homophone", verified: true }).includes("检索按"));
  assert.ok(queryCorrectionNote({ original: "机制", corrected: "基质", kind: "homophone", verified: false }).includes("未通过同音校验"));
});

test("补查兜底后缀按主题选择：科普按语义用研究，不再用教材或官方公告", () => {
  const query = originalSourceQuery("特殊状态叶绿素a 光能 转化 电能", { kind: "event" }, { topics: [{ t: "science", w: 1 }] });
  assert.ok(query.endsWith("研究"));
  assert.ok(!query.includes("官方公告"));
  assert.ok(!query.includes("教材"));
  const eventQuery = originalSourceQuery("某事件 发生", { kind: "event" }, { topics: [] });
  assert.ok(eventQuery.endsWith("官方公告"));
});
