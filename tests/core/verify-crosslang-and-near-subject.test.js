import test from "node:test";
import assert from "node:assert/strict";
import { bindQuote, isStrictModelEntity } from "../../src/core/claim-context.js";
import { selectFactSources } from "../../src/core/fact-sources.js";
import { factSourceCatalog as catalog } from "../../src/server/fact-source-catalog.js";
import { validateStances } from "../../src/server/ai.js";

// P0-2：中英跨语言学术主体通道与中文非型号近义主体（PLAN-VERIFY-POPULAR-SCIENCE-P0-P1-2026-12-17 第二节 P0-2）。

test("isStrictModelEntity：型号/尺寸/版本/硬件规格/统计公报口径按宁严勿宽识别", () => {
  assert.equal(isStrictModelEntity({ kind: "model", quote: "中心硅藻" }), true, "kind=model 一律严格");
  for (const quote of ["荣耀WIN2", "RTX 4090", "iPhone 16 Pro", "M4", "85英寸", "软件版本 v3.12"]) {
    assert.equal(isStrictModelEntity({ kind: "entity", quote }, quote), true, quote);
  }
  assert.equal(isStrictModelEntity({ kind: "entity", quote: "软件版本 3.12" }, "该软件版本 3.12 支持新接口"), true);
  assert.equal(isStrictModelEntity({ kind: "entity", quote: "电池容量" }, "这款手机的电池容量是5000mAh"), true);
  assert.equal(isStrictModelEntity({ kind: "entity", quote: "国家统计局" }, "国家统计局统计公报口径与发布会数据对比"), true);
  for (const quote of ["中心硅藻", "硫化叶菌", "克隆小鼠", "搞笑诺贝尔物理奖"]) {
    assert.equal(isStrictModelEntity({ kind: "entity", quote }, quote), false, quote);
  }
});

test("中英跨语言学术主体：Tier 1 国际期刊与 science_ref 来源经 en_aliases 命中英文原文", () => {
  const diatoms = bindQuote({
    quote: "Centric diatoms are a major group of marine phytoplankton.",
    subject: "Centric diatoms",
    title: "Centric diatoms in marine ecosystems",
    anchors: [{ kind: "entity", quote: "中心硅藻" }],
    claimText: "中心硅藻是海洋浮游植物的重要类群",
    claimContext: { entity: "中心硅藻", en_aliases: ["Centric diatoms"] },
    factSource: { tier: 1 },
  });
  assert.equal(diatoms.ok, true);
  assert.equal(diatoms.basis, "cross_lang_academic");

  const sulfolobus = bindQuote({
    quote: "Sulfolobus is a genus of archaea that thrives in hot acidic environments.",
    subject: "Sulfolobus",
    title: "Sulfolobus archaea in acidic hot springs",
    anchors: [{ kind: "entity", quote: "硫化叶菌" }],
    claimText: "硫化叶菌能在高温强酸环境中生存",
    claimContext: { entity: "硫化叶菌", en_aliases: ["Sulfolobus"] },
    factSource: { tier: 2, science_ref: true },
  });
  assert.equal(sulfolobus.ok, true);
  assert.equal(sulfolobus.basis, "cross_lang_academic");
});

test("中英跨语言学术主体反例：非学术/中文来源不触发，model 锚点与非法 en_aliases 不放行", () => {
  const base = {
    quote: "Centric diatoms are a major group of marine phytoplankton.",
    subject: "Centric diatoms",
    title: "Centric diatoms in marine ecosystems",
    anchors: [{ kind: "entity", quote: "中心硅藻" }],
    claimText: "中心硅藻是海洋浮游植物的重要类群",
    claimContext: { entity: "中心硅藻", en_aliases: ["Centric diatoms"] },
  };
  const tier2 = bindQuote({ ...base, factSource: { tier: 2 } });
  assert.equal(tier2.ok, false);
  assert.equal(tier2.reason, "subject_mismatch");
  const noFactSource = bindQuote(base);
  assert.equal(noFactSource.ok, false);
  assert.equal(noFactSource.reason, "subject_mismatch");

  // 中文来源：即使 en_aliases 出现在中文引文的括号里，也不走 cross_lang_academic。
  const chinese = bindQuote({
    quote: "中心硅藻（centric diatoms）是一类重要的海洋浮游植物。",
    subject: "中心硅藻",
    title: "中心硅藻",
    anchors: [{ kind: "entity", quote: "中心硅藻" }],
    claimText: "中心硅藻是海洋浮游植物的重要类群",
    claimContext: { entity: "中心硅藻", en_aliases: ["centric diatoms"] },
    factSource: { tier: 1 },
  });
  assert.equal(chinese.ok, true);
  assert.notEqual(chinese.basis, "cross_lang_academic");

  // en_aliases 不得救 model 锚点。
  const model = bindQuote({
    quote: "Honor WIN2 features a 10100mAh battery.",
    subject: "Honor WIN2",
    title: "Honor WIN2 battery review",
    anchors: [{ kind: "model", quote: "荣耀WIN2" }],
    claimText: "荣耀WIN2的电池容量是10100mAh",
    claimContext: { entity: "荣耀WIN2", en_aliases: ["Honor WIN"] },
    factSource: { tier: 1, science_ref: true },
  });
  assert.equal(model.ok, false);
  assert.equal(model.reason, "subject_mismatch");

  // 即使 kind=model 的锚点字面不含型号特征，kind 本身就禁止跨语言别名放行。
  const modelKind = bindQuote({
    quote: "Centric diatoms are a major group of marine phytoplankton.",
    subject: "Centric diatoms",
    title: "Centric diatoms in marine ecosystems",
    anchors: [{ kind: "model", quote: "中心硅藻" }],
    claimText: "中心硅藻是海洋浮游植物的重要类群",
    claimContext: { entity: "中心硅藻", en_aliases: ["Centric diatoms"] },
    factSource: { tier: 1 },
  });
  assert.equal(modelKind.ok, false);
  assert.equal(modelKind.reason, "subject_mismatch");

  // 含数字/过长/非拉丁的 en_aliases 被代码侧校验丢弃。
  const invalidAlias = bindQuote({
    quote: "Centric2 diatoms are a major group of marine phytoplankton.",
    subject: "Centric2 diatoms",
    title: "Centric2 diatoms in marine ecosystems",
    anchors: [{ kind: "entity", quote: "中心硅藻" }],
    claimText: "中心硅藻是海洋浮游植物的重要类群",
    claimContext: { entity: "中心硅藻", en_aliases: ["Centric2 diatoms"] },
    factSource: { tier: 1 },
  });
  assert.equal(invalidAlias.ok, false);
  assert.equal(invalidAlias.reason, "subject_mismatch");
});

test("中文非型号近义主体：奖项后缀微差与组合锚点拆落放行", () => {
  const suffixes = [
    ["物理奖", "物理学奖", "今年的诺贝尔物理学奖授予了三位科学家。"],
    ["生物奖", "生物学奖", "诺贝尔生物学奖授予了该研究团队。"],
    ["医学奖", "生理学或医学奖", "诺贝尔生理学或医学奖授予了两位学者。"],
  ];
  for (const [anchor, subject, quote] of suffixes) {
    const out = bindQuote({
      quote,
      subject,
      title: quote,
      anchors: [{ kind: "entity", quote: anchor }],
      claimText: `他获得了${anchor}`,
    });
    assert.equal(out.ok, true, anchor);
    assert.ok(["award_suffix", "anchor_in_quote"].includes(out.basis), `${anchor} → ${out.basis}`);
  }
  const physical = bindQuote({
    quote: "今年的诺贝尔物理学奖授予了三位科学家。",
    subject: "物理学奖",
    title: "诺贝尔奖公布",
    anchors: [{ kind: "entity", quote: "物理奖" }],
    claimText: "他获得了物理奖",
  });
  assert.equal(physical.basis, "award_suffix");

  const compound = bindQuote({
    quote: "今年的搞笑诺贝尔奖物理学奖授予了一组研究者。",
    subject: "搞笑诺贝尔奖",
    title: "搞笑诺贝尔奖公布",
    anchors: [{ kind: "entity", quote: "搞笑诺贝尔物理奖" }],
    claimText: "搞笑诺贝尔物理奖授予了研究哺乳动物排便规律的研究者",
  });
  assert.equal(compound.ok, true);
  assert.equal(compound.basis, "compound_award_subject");
});

test("中文非型号近义主体：生物同根修饰（克隆小鼠 ↔ 第58代克隆鼠 / 这些小鼠）", () => {
  const clone = bindQuote({
    quote: "研究人员报告了第58代克隆鼠的健康状况。",
    subject: "第58代克隆鼠",
    title: "克隆研究进展",
    anchors: [{ kind: "entity", quote: "克隆小鼠" }],
    claimText: "克隆小鼠已连续繁育到第58代",
  });
  assert.equal(clone.ok, true);
  assert.equal(clone.basis, "near_subject_root");

  const these = bindQuote({
    quote: "这些小鼠表现出与野生型不同的表观遗传特征。",
    subject: "这些小鼠",
    title: "克隆动物的表观遗传研究",
    anchors: [{ kind: "entity", quote: "克隆小鼠" }],
    claimText: "克隆小鼠的表观遗传特征与野生型不同",
  });
  assert.equal(these.ok, true);
  assert.equal(these.basis, "near_subject_root");

  // 来源多出的代次若不在断言/邻句/锚点中，仍视为冲突新数字。
  const unknownNumber = bindQuote({
    quote: "研究人员报告了第60代克隆鼠的健康状况。",
    subject: "第60代克隆鼠",
    title: "克隆研究进展",
    anchors: [{ kind: "entity", quote: "克隆小鼠" }],
    claimText: "克隆小鼠已连续繁育到第58代",
  });
  assert.equal(unknownNumber.ok, false);
  assert.equal(unknownNumber.reason, "subject_mismatch");
});

test("严禁放水：型号、尺寸、软件版本与不同年份统计继续拦截", () => {
  const model = bindQuote({
    quote: "荣耀WIN RT2内置12070mAh电池",
    subject: "荣耀WIN RT2",
    title: "荣耀WIN RT2评测",
    anchors: [{ kind: "entity", quote: "荣耀WIN2" }],
    claimText: "荣耀WIN2的电池容量是10100mAh",
    claimContext: { entity: "荣耀WIN2", en_aliases: ["Honor WIN"] },
    factSource: { tier: 1 },
  });
  assert.equal(model.ok, false);
  assert.equal(model.reason, "subject_mismatch");

  const size = bindQuote({
    quote: "这款电视配备65英寸屏幕，支持4K分辨率。",
    subject: "65英寸",
    title: "电视新品发布",
    anchors: [{ kind: "entity", quote: "85英寸" }],
    claimText: "这款电视的85英寸版本售价过万",
    factSource: { tier: 1 },
  });
  assert.equal(size.ok, false);
  assert.equal(size.reason, "subject_mismatch");

  const version = bindQuote({
    quote: "该软件版本3.13修复了多项兼容性问题。",
    subject: "3.13",
    title: "版本更新说明",
    anchors: [{ kind: "entity", quote: "3.12" }],
    claimText: "该软件版本3.12新增了批量导出功能",
    factSource: { tier: 1 },
  });
  assert.equal(version.ok, false);
  assert.equal(version.reason, "subject_mismatch");

  const year = bindQuote({
    quote: "2023年全国粮食总产量为69541万吨。",
    subject: "全国粮食总产量",
    title: "2023年粮食产量公报",
    anchors: [{ kind: "entity", quote: "全国粮食总产量" }, { kind: "year", quote: "2024年" }],
    claimText: "2024年全国粮食总产量是70650万吨",
    claimContext: { entity: "全国粮食总产量", en_aliases: ["national grain output"] },
    factSource: { tier: 1 },
  });
  assert.equal(year.ok, false);
  assert.equal(year.reason, "condition_mismatch");
});

test("coverageOf：en_aliases 让英文学术来源获得对象匹配分并改善排序", () => {
  const claim = {
    text: "中心硅藻是海洋浮游植物的重要类群",
    context: { entity: "中心硅藻", en_aliases: ["Centric diatoms"] },
  };
  const unrelated = {
    url: "https://pubmed.ncbi.nlm.nih.gov/12345678/",
    title: "Effects of ocean warming on coral reefs",
    snippet: "Ocean warming affects coral reef ecosystems worldwide.",
  };
  const relevant = {
    url: "https://www.nature.com/articles/s41421-022-00494-z",
    title: "Centric diatoms in marine ecosystems",
    snippet: "Centric diatoms are a major group of marine phytoplankton.",
  };
  const withAlias = selectFactSources([unrelated, relevant], claim, catalog);
  const withoutAlias = selectFactSources([unrelated, relevant], { ...claim, context: { entity: "中心硅藻" } }, catalog);
  assert.equal(withAlias.judged.length, 2);
  assert.equal(withAlias.judged[0].url, relevant.url, "en_aliases 命中英文来源应排第一");
  assert.equal(withoutAlias.judged[0].url, unrelated.url, "无 en_aliases 时原排名优先");
});

test("含日期的奖项断言：事件名未出现时不抢先判死（回到近义主体通道），日期冲突仍硬拦截", () => {
  const title = "2026搞笑诺贝尔奖来了:“蟑螂奶”获化学奖,其能量据称是牛奶的4倍;物理学奖是“小便池如何设计才能不乱溅”";
  const quote = "今年物理学奖颁给了研究“小便池到底怎样设计,才能少往外溅?”的团队";
  const claimText = "2026年9月 搞笑诺贝尔物理奖就颁给了这四个人 表彰他们设计出了理论上绝不飞溅的小便池";
  const base = { quote, subject: "物理学奖", title, evidence: title + " " + quote, materials: [title, quote], stance: "support", claimKind: "event" };
  const anchors = [{ kind: "entity", quote: "搞笑诺贝尔物理奖" }, { kind: "year", quote: "2026年9月" }, { kind: "unit", quote: "四个人" }];
  const bound = bindQuote({ ...base, anchors, claimText });
  // 主体匹配已通过（不再是 subject_mismatch）；但「四个人」是待核数量，来源引文没写人数，仍按数值校验返回 scope_unknown。
  assert.equal(bound.ok, false);
  assert.equal(bound.reason, "scope_unknown");
  const simple = bindQuote({ ...base, anchors: anchors.slice(0, 2), claimText: "2026年9月 搞笑诺贝尔物理奖颁给了研究团队" });
  assert.equal(simple.ok, true);
  assert.equal(simple.basis, "compound_award_subject");
  const conflict = bindQuote({
    quote: "2025年9月，搞笑诺贝尔物理奖颁给了研究团队",
    subject: "物理学奖",
    anchors: [{ kind: "entity", quote: "搞笑诺贝尔物理奖" }, { kind: "year", quote: "2026年9月" }],
    claimText: "2026年9月 搞笑诺贝尔物理奖颁给了研究团队",
    title: "2025年9月 搞笑诺贝尔物理奖揭晓",
    evidence: "2025年9月 搞笑诺贝尔物理奖揭晓",
    materials: ["2025年9月 搞笑诺贝尔物理奖揭晓"],
    stance: "support",
    claimKind: "event",
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason, "event_date_mismatch", "事件日期冲突仍是硬拦截");
});
test("validateStances：事件名未出现时不提前判死（数量未覆盖记 scope_unknown），日期冲突仍硬拦截", () => {
  const claimText = "2026年9月 搞笑诺贝尔物理奖就颁给了这四个人 表彰他们设计出了理论上绝不飞溅的小便池";
  const claimContext = { entity: "搞笑诺贝尔物理奖" };
  const anchors = [{ kind: "entity", quote: "搞笑诺贝尔物理奖" }, { kind: "year", quote: "2026年9月" }];
  const source = { source_id: "s1", title: "2026搞笑诺贝尔奖揭晓:防溅小便池实验实现0飞溅", snippet: "2026年搞笑诺贝尔奖揭晓。其中物理学奖授予防溅小便池研究团队。", site: "mydrivers.com", fact_source: { tier: 2 } };
  const [vote] = validateStances([{ source_id: "s1", stance: "support", subject: "物理学奖", quote: "其中物理学奖授予防溅小便池研究团队" }], [source], { anchors, claimText, claimContext, claimKind: "event" });
  assert.equal(vote.stance, "irrelevant");
  assert.equal(vote.downgraded, "scope_unknown", "主体已放行，仅剩「四个人」数量未在引文里");
  const dated = validateStances([{ source_id: "s1", stance: "support", subject: "物理学奖", quote: "2025年9月，搞笑诺贝尔物理奖颁给了研究团队" }], [{ ...source, title: "2025年9月 搞笑诺贝尔物理奖揭晓", snippet: "2025年9月，搞笑诺贝尔物理奖颁给了研究团队" }], { anchors, claimText: "2026年9月 搞笑诺贝尔物理奖颁给了研究团队", claimContext: { entity: "搞笑诺贝尔物理奖" }, claimKind: "event" });
  assert.equal(dated[0].downgraded, "event_date_mismatch");
});