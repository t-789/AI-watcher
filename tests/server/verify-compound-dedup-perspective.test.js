import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalClaimKey,
  canonicalPropositionText,
  claimsSemanticallyEquivalent,
  mergeContinuations,
  splitCompoundClaim,
  splitCompoundClauses,
} from "../../src/core/claim-resolution.js";
import {
  bindQuote,
  causalCoverageGaps,
  compoundSubclauseGaps,
} from "../../src/core/claim-context.js";
import { aggregateFactVerification } from "../../src/core/verify.js";
import {
  createAI,
  prepareClaimSources,
  validatePlanClaims,
  validateStances,
} from "../../src/server/ai.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createStore } from "../../src/server/store.js";

test("复合断言按独立事实拆分并保留非可拆边界（因果、转折、比较、区间、单一事件不误拆）", () => {
  const compound = "西方对俄实施了史无前例的金融和贸易制裁 把他踢出了斯威夫特系统 冻结了他3000亿美元的外汇储备";
  assert.deepEqual(splitCompoundClauses(compound), [
    "西方对俄实施了史无前例的金融和贸易制裁",
    "把他踢出了斯威夫特系统",
    "冻结了他3000亿美元的外汇储备",
  ]);
  assert.deepEqual(splitCompoundClauses("把他踢出了斯威夫特系统 冻结了他3000亿美元的外汇储备"), [
    "把他踢出了斯威夫特系统",
    "冻结了他3000亿美元的外汇储备",
  ]);
  assert.deepEqual(splitCompoundClauses("欧盟将多家机构移出名单，并对相关资产实施冻结措施"), [
    "欧盟将多家机构移出名单",
    "并对相关资产实施冻结措施",
  ]);
  assert.deepEqual(splitCompoundClauses("欧盟将多家机构移出名单，暂停相关能源进口协议"), [
    "欧盟将多家机构移出名单",
    "暂停相关能源进口协议",
  ]);

  // 反例：单一事件、因果、区间、比较、比例依存、否定均不得误拆
  for (const keepWhole of [
    "2022年2月24日 俄乌战争全面爆发",
    "战争直接导致了2022年 全球都陷入了能源危机和粮食危机",
    "外逃的难民大概有800万 占了他差不多1/5的人口",
    "当时22年面对卢布的暴跌 娜姐当机立断 直接把利率从9.5% 暴利提升到了20%",
    "乌克兰这边最开始节节败退 但顶住了初期的巨大压力 在秋季发动了哈尔科夫和赫尔松反攻",
    "2022年 乌克兰的GDP增速是负的28.8%",
    "美国跟欧盟 每年会给乌克兰600亿到800亿美元的资助",
    "冻结了他3000亿美元的外汇储备",
  ]) {
    assert.deepEqual(splitCompoundClauses(keepWhole), [], keepWhole);
  }

  // 拆出的子事实应各自携带干净的对象、查询词与锚点，不互相污染
  const parent = {
    text: compound,
    kind: "event",
    t: 84.8,
    context: { entity: "俄罗斯", qualifiers: [], title: "经济分析", lines: [{ t: 77.8, text: "俄罗斯被迫收缩战线" }] },
    plan: { anchors: [{ kind: "entity", quote: "俄罗斯" }, { kind: "entity", quote: "斯威夫特系统" }] },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  };
  const subfacts = splitCompoundClaim(parent);
  assert.equal(subfacts.length, 3);
  assert.equal(subfacts[0].kind, "event");
  assert.equal(subfacts[1].kind, "event");
  assert.equal(subfacts[2].kind, "number");
  assert.ok(subfacts[1].query.includes("SWIFT"));
  assert.ok(!subfacts[0].query.includes("3000亿"));
  assert.ok(!subfacts[2].query.includes("斯威夫特"));
  assert.equal(subfacts[1].context.referent, true);
  assert.equal(subfacts[2].context.referent, true);
});

test("复合断言局部证据覆盖守卫：只证明冻结资产不得给整句复合断言背书", () => {
  const claimText = "西方对俄实施了史无前例的金融和贸易制裁 把他踢出了斯威夫特系统 冻结了他3000亿美元的外汇储备";
  const onlyFreeze = "2022年乌克兰危机升级后，西方国家冻结了俄罗斯约3000亿美元海外资产";
  const gaps = compoundSubclauseGaps(claimText, onlyFreeze);
  assert.equal(gaps.length, 2);

  const bound = bindQuote({
    quote: onlyFreeze,
    subject: "俄罗斯",
    anchors: [{ kind: "entity", quote: "俄罗斯" }],
    claimText,
    stance: "support",
  });
  assert.equal(bound.partial, true);
  assert.ok(bound.uncovered.length >= 2);

  const judged = validateStances(
    [{ source_id: "s1", stance: "support", subject: "俄罗斯", quote: onlyFreeze }],
    [{ source_id: "s1", title: "海外资产分析", snippet: onlyFreeze }],
    { claimText, claimContext: { entity: "俄罗斯" }, anchors: [{ kind: "entity", quote: "俄罗斯" }] },
  );
  assert.equal(judged[0].stance, "irrelevant");
  assert.equal(judged[0].downgraded, "partial_coverage");

  // 聚合层即使收到未降级的局部支持引文，也必须排除计票
  const agg = aggregateFactVerification({
    claim: { text: claimText, kind: "event", context: { entity: "俄罗斯" } },
    judged: [{ source_id: "s1", url: "https://example.org/a", title: "分析", quote: onlyFreeze, stance: "support", tier: 2, fact_source: { tier: 2, group: "example.org" } }],
  });
  assert.equal(agg.assessment, "undetermined");
  assert.equal(agg.assessment_sources[0].fact_exclusion, "partial_coverage");

  // 仅覆盖全部子句的引文才放行
  const fullQuote = "西方对俄罗斯实施金融和贸易制裁，将俄罗斯部分银行踢出SWIFT系统，并冻结俄罗斯约3000亿美元外汇储备";
  assert.deepEqual(compoundSubclauseGaps(claimText, fullQuote), []);
  const fullJudged = validateStances(
    [{ source_id: "s1", stance: "support", subject: "俄罗斯", quote: fullQuote }],
    [{ source_id: "s1", title: "西方对俄制裁综述", snippet: fullQuote }],
    { claimText, claimContext: { entity: "俄罗斯" }, anchors: [{ kind: "entity", quote: "俄罗斯" }] },
  );
  assert.equal(fullJudged[0].stance, "support");
});

test("因果与并列后果覆盖守卫：泛称大宗商品价格冲击不能支持全球能源危机和粮食危机", () => {
  const claimText = "战争直接导致了2022年 全球都陷入了能源危机和粮食危机";
  const wbQuote = "当地时间2022年4月26日,世界银行发布报告说,俄乌冲突对大宗商品市场造成了“重大冲击”,改变了全球贸易、生产和消费模式,将使价格在2024年底前都保持在“历史高位”。";
  const oecdQuote = "Commodity prices have risen substantially, reflecting the importance of supply from Russia and Ukraine in many markets,";
  const exactQuote = "2022年俄乌冲突爆发，美西方制裁俄罗斯及俄罗斯反制，促发全球能源粮食危机";

  assert.ok(causalCoverageGaps(claimText, wbQuote, "causal").length >= 2);
  assert.ok(causalCoverageGaps(claimText, oecdQuote, "causal").length >= 2);
  assert.deepEqual(causalCoverageGaps(claimText, exactQuote, "causal"), []);

  const stances = validateStances(
    [
      { source_id: "s1", stance: "support", subject: "俄乌冲突", quote: wbQuote },
      { source_id: "s2", stance: "support", subject: "Russia", quote: oecdQuote },
      { source_id: "s3", stance: "support", subject: "俄乌冲突", quote: exactQuote },
    ],
    [
      { source_id: "s1", title: "世界银行报告：俄乌冲突对食品能源等大宗商品价格冲击巨大", snippet: wbQuote },
      { source_id: "s2", title: "OECD Economic Outlook, Volume 2022 Issue 1", snippet: oecdQuote },
      { source_id: "s3", title: "2022年十大国际经济新闻", snippet: exactQuote },
    ],
    { claimText, claimKind: "causal", claimContext: { entity: null, qualifiers: ["2022年"] }, anchors: [{ kind: "year", quote: "2022年" }] },
  );
  assert.equal(stances[0].stance, "irrelevant");
  assert.equal(stances[0].downgraded, "partial_coverage");
  assert.equal(stances[1].stance, "irrelevant");
  assert.equal(stances[1].downgraded, "partial_coverage");
  assert.equal(stances[2].stance, "support");
});

test("语义等价断言去重：仅差句首口语衔接词或空白标点视为等价，不同条件/语用/否定/近义阶段不合并", () => {
  const c7 = {
    text: "战争直接导致了2022年 全球都陷入了能源危机和粮食危机",
    kind: "causal",
    t: 96,
    context: { entity: null, qualifiers: ["2022年"] },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  };
  const c8 = {
    text: "所以战争直接导致了2022年 全球都陷入了能源危机和粮食危机",
    kind: "causal",
    t: 96,
    context: { entity: null, qualifiers: [] },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  };
  assert.equal(canonicalPropositionText(c7.text), canonicalPropositionText(c8.text));
  assert.equal(claimsSemanticallyEquivalent(c7, c8), true);
  // 合并时优先保留无多余句首“所以”的更干净原句
  const merged = mergeContinuations([c8, c7]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, c7.text);

  // 已消解代词与实体全称等价
  const refA = { text: "冻结了他3000亿美元的外汇储备", kind: "number", t: 89.5, context: { entity: "俄罗斯", qualifiers: [] }, semantic: c7.semantic };
  const refB = { text: "冻结了俄罗斯3000亿美元的外汇储备", kind: "number", t: 89.5, context: { entity: "俄罗斯", qualifiers: [] }, semantic: c7.semantic };
  assert.equal(canonicalClaimKey(refA), canonicalClaimKey(refB));
  assert.equal(claimsSemanticallyEquivalent(refA, refB), true);

  // 反例：否定、转述、不同限定、不同主体绝不合并
  const negated = { ...c7, text: "并非战争直接导致了2022年 全球都陷入了能源危机和粮食危机" };
  const reported = { ...c7, semantic: { ...c7.semantic, expression: "reported" } };
  const otherRegion = { ...c7, context: { entity: null, qualifiers: ["欧洲"] } };
  assert.equal(claimsSemanticallyEquivalent(c7, negated), false);
  assert.equal(claimsSemanticallyEquivalent(c7, reported), false);
  assert.equal(claimsSemanticallyEquivalent(c7, otherRegion), false);
});

test("事件匹配支持直接参与方视角支持，反驳与矛盾阶段/无来源锚定/缺年份仍严格拦截", () => {
  const claim = validatePlanClaims(
    [{ kind: "time", text: "2022年2月24日 俄乌战争全面爆发" }],
    prepareClaimSources({ segments: [{ t: 63, text: "2022年2月24日 俄乌战争全面爆发" }] }),
  ).claims[0];
  assert.equal(claim.context.entity, "俄乌战争");

  const sources = [
    {
      source_id: "s1",
      title: "12大关键节点，透视俄乌冲突背后真相",
      snippet: "2022年2月24日，俄罗斯总统普京当天清晨发表电视讲话，决定在顿巴斯地区发起特别军事行动。",
      url: "https://news.youth.cn/js/202302/t20230224_14342773.htm",
    },
    {
      source_id: "s2",
      title: "一周军评：2022年的俄乌战争",
      snippet: "2月24日，俄罗斯总统普京发表对俄罗斯民众的特别讲话，决定开始“特别军事行动”。",
      url: "https://www.163.com/dy/article/HPE39173051481US.html",
    },
    {
      source_id: "s3",
      title: "俄乌局势发展时间线",
      snippet: "2022年2月24日,俄罗斯总统普京发表电视讲话称,决定在顿巴斯地区发起特别军事行动。",
      url: "https://zzwb.zznews.gov.cn/content/c1577167.html",
    },
  ];
  const rawStances = sources.map((s) => ({ source_id: s.source_id, stance: "support", subject: "俄罗斯", quote: s.snippet }));
  const judged = validateStances(rawStances, sources, {
    claimText: claim.text,
    claimKind: claim.kind,
    claimContext: claim.context,
    anchors: claim.plan?.anchors,
  });
  for (const item of judged) {
    assert.equal(item.stance, "support", item.source_id + ":" + item.downgraded);
    assert.equal(item.basis, "event_anchored");
  }

  const agg = aggregateFactVerification({
    claim,
    judged: judged.map((j, i) => ({
      ...sources[i],
      ...j,
      tier: 2,
      fact_source: { tier: 2, group: "org-" + i },
    })),
  });
  assert.equal(agg.assessment, "strong_support");

  // 反例 1：反驳绝不走参与方视角通道
  const badContradict = validateStances(
    [{ source_id: "s1", stance: "contradict", subject: "俄罗斯", quote: "2022年2月25日，俄罗斯总统普京发表电视讲话，决定发起特别军事行动。" }],
    [{ source_id: "s1", title: "俄乌局势发展时间线", snippet: "2022年2月25日，俄罗斯总统普京发表电视讲话，决定发起特别军事行动。" }],
    { claimText: claim.text, claimKind: claim.kind, claimContext: claim.context, anchors: claim.plan?.anchors },
  );
  assert.equal(badContradict[0].stance, "irrelevant");

  // 反例 2：标题未锚定该事件、或引文仅写局部/持续/周年纪念、或引文缺年份且标题也无年份
  for (const bad of [
    { title: "国际要闻速览", snippet: "2022年2月24日，俄罗斯总统普京发表电视讲话，决定在顿巴斯地区发起特别军事行动。" },
    { title: "俄乌冲突观察", snippet: "2022年2月24日，俄乌战争局部升级，俄罗斯方面发表声明。" },
    { title: "俄乌冲突一周年", snippet: "2022年2月24日是俄乌战争全面爆发周年纪念，俄罗斯总统普京发表讲话。" },
    { title: "俄乌冲突100天", snippet: "2月24日，俄罗斯总统普京发表电视讲话，决定在顿巴斯地区发起特别军事行动。" },
  ]) {
    const res = validateStances(
      [{ source_id: "s1", stance: "support", subject: "俄罗斯", quote: bad.snippet }],
      [{ source_id: "s1", ...bad }],
      { claimText: claim.text, claimKind: claim.kind, claimContext: claim.context, anchors: claim.plan?.anchors },
    );
    assert.equal(res[0].stance, "irrelevant", bad.title);
  }
});

test("跨语种国名与英文大额美元核验：Russia 与 $300 billion 可核对中文指代「俄罗斯」「3000亿美元」", () => {
  const claimText = "冻结了他3000亿美元的外汇储备";
  const quote = "Since the start of the conflict, Western nations have frozen about $300 billion of Russia's central bank assets.";
  const judged = validateStances(
    [{ source_id: "s1", stance: "support", subject: "Russia", quote }],
    [{ source_id: "s1", title: "Russia central bank assets frozen", snippet: quote }],
    {
      claimText,
      claimKind: "number",
      claimContext: { entity: "俄罗斯", referent: true, qualifiers: [] },
      anchors: [{ kind: "entity", quote: "俄罗斯" }],
    },
  );
  assert.equal(judged[0].stance, "support");
});

test("编排层端到端：复合断言分项核验、局部证据不背书、等价断言与子事实跨条共享结果", async (t) => {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const id = "bv-compound-demo";
  store.upsertItem({
    content_id: id,
    title: "【硬核】俄乌打了四年多，到底谁在买单？",
    origin: "synthetic",
    topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai" },
  });
  store.upsertSegments(id, [
    { t: 77.8, text: "俄罗斯被迫收缩战线" },
    { t: 84.8, text: "西方对俄实施了史无前例的金融和贸易制裁" },
    { t: 87.9, text: "把他踢出了斯威夫特系统" },
    { t: 89.5, text: "冻结了他3000亿美元的外汇储备" },
    { t: 96.0, text: "所以战争直接导致了2022年 全球都陷入了能源危机和粮食危机" },
  ]);

  // 预先在库里放入旧策略 16c 的 5 条重叠旧记录（完整冻结后需用户「重新核验」才按新策略重跑）
  const legacyClaims = [
    {
      text: "西方对俄实施了史无前例的金融和贸易制裁 把他踢出了斯威夫特系统 冻结了他3000亿美元的外汇储备",
      kind: "event",
      t: 84.8,
      context: { entity: "俄罗斯", qualifiers: [] },
      semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    },
    {
      text: "把他踢出了斯威夫特系统 冻结了他3000亿美元的外汇储备",
      kind: "number",
      t: 87.9,
      context: { entity: "俄罗斯", qualifiers: [] },
      semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    },
    {
      text: "冻结了他3000亿美元的外汇储备",
      kind: "number",
      t: 89.5,
      context: { entity: "俄罗斯", referent: true, qualifiers: [] },
      semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    },
    {
      text: "所以战争直接导致了2022年 全球都陷入了能源危机和粮食危机",
      kind: "causal",
      t: 96.0,
      context: { entity: null, qualifiers: ["2022年"] },
      semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    },
    {
      text: "战争直接导致了2022年 全球都陷入了能源危机和粮食危机",
      kind: "causal",
      t: 96.0,
      context: { entity: null, qualifiers: [] },
      semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    },
  ];
  for (const c of legacyClaims) {
    store.upsertVerification({
      content_id: id,
      claim_text: c.text,
      claim_kind: c.kind,
      claim_t: c.t,
      verdict: "undetermined",
      reason: "no_relevant",
      result: { claim: c, assessment: "weak_support", assessment_version: 1, source_policy_version: "2026-12-16c", checked_at: 1000 },
      thresholds_used: {},
      checked_at: 1000,
    });
  }

  const queries = [];
  const search = {
    mode: "live",
    provider: "bocha",
    async search(query) {
      queries.push(query);
      if (/SWIFT|斯威夫特/i.test(query)) {
        return {
          ok: true,
          provider: "bocha",
          results: [
            { title: "美欧将部分俄银行踢出SWIFT", snippet: "新华社报道，美欧发布联合声明将部分俄罗斯银行排除在SWIFT系统之外。", url: "https://www.news.cn/swift-1" },
            { title: "欧盟将7家俄罗斯银行排除在SWIFT之外", snippet: "财新网报道，欧盟决定将7家俄罗斯银行剔除出SWIFT支付系统。", url: "https://finance.caixin.com/swift-2" },
          ],
        };
      }
      if (/3000亿|外汇储备/.test(query)) {
        return {
          ok: true,
          provider: "bocha",
          results: [
            { title: "西方冻结俄罗斯外汇储备", snippet: "新华社报道，西方国家冻结了俄罗斯约3000亿美元外汇储备。", url: "https://www.news.cn/freeze-1" },
          ],
        };
      }
      if (/能源危机|粮食危机/.test(query)) {
        return {
          ok: true,
          provider: "bocha",
          results: [
            { title: "世界银行报告：大宗商品价格冲击", snippet: "2022年世界银行报告说，俄乌冲突对大宗商品市场造成了重大冲击。", url: "https://m.thepaper.cn/wb-1" },
            { title: "2022年十大国际经济新闻", snippet: "2022年俄乌冲突爆发，美西方制裁俄罗斯及俄罗斯反制，促发全球能源粮食危机。", url: "http://paper.ce.cn/ce-1" },
          ],
        };
      }
      // 模拟第 1 项「金融和贸易制裁」暂无足够来源（用于验证整句不因后两项支持而被误判为支持）
      return { ok: true, provider: "bocha", results: [] };
    },
  };

  const ai = createAI({
    apiKey: "synthetic",
    fetchImpl: async (_url, init) => {
      const data = JSON.parse(JSON.parse(init.body).messages[1].content);
      if (data.gap) return Response.json({ choices: [{ message: { content: JSON.stringify({ action: "stop", query: "", reason: "done" }) } }] });
      const stances = (data.sources ?? []).map((s) => ({
        source_id: s.source_id,
        stance: "support",
        subject: /俄乌冲突/.test(s.snippet) ? "俄乌冲突" : "俄罗斯",
        quote: s.snippet,
        diff: null,
        missing: null,
      }));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ stances }) } }] });
    },
  });

  const verifier = createVerifier({
    store,
    strategy: "agent",
    manualLimit: 10,
    // P0-10 起复合断言子项共用父断言的每断言检索预算（默认 2）；这条用例要核到 3 个子项，显式放宽。
    planBudgets: { maxExternalRequestsPerClaim: 4 },
    ai: { ...ai, planVerification: async () => ({ claims: [], deferred: [] }) },
    search,
  });

  const result = await verifier.run(id, { trigger: "manual", force: true });
  const byText = new Map(result.verifications.map((v) => [v.claim.text, v]));

  // 1) 三项复合断言（第 4 条）：第 1 项无证据、第 2 项正确、第 3 项倾向正确 → 整句必须是待补证，绝不背书！
  const v4 = byText.get(legacyClaims[0].text);
  assert.ok(v4);
  assert.equal(v4.assessment, "undetermined");
  assert.equal(v4.parts.length, 3);
  assert.equal(v4.parts[0].assessment, "undetermined");
  assert.equal(v4.parts[1].assessment, "strong_support");
  assert.equal(v4.parts[2].assessment, "weak_support");

  // 2) 两项复合断言（第 5 条）：两项全命中共享结果且均为支持（strong + weak → 木桶短板 weak_support）
  const v5 = byText.get(legacyClaims[1].text);
  assert.ok(v5);
  assert.equal(v5.assessment, "weak_support");
  assert.equal(v5.parts.length, 2);
  assert.equal(v5.parts[0].reused, true);
  assert.equal(v5.parts[1].reused, true);

  // 3) 单项冻结资产（第 6 条）：直接命中共享池复用，不重复检索
  const v6 = byText.get(legacyClaims[2].text);
  assert.ok(v6);
  assert.equal(v6.assessment, "weak_support");
  assert.equal(v6.search_notes.reused_from, "冻结了他3000亿美元的外汇储备");

  // 4) 第 7、8 条在去重视图里合并为一条，且只计入经济日报 1 票 → weak_support（世界银行大宗商品引文被 partial_coverage 过滤）
  const causalItems = result.verifications.filter((v) => v.claim.kind === "causal");
  assert.equal(causalItems.length, 1);
  assert.equal(causalItems[0].assessment, "weak_support");
  assert.equal(queries.filter((q) => /能源危机|粮食危机/.test(q)).length, 1);
  // SWIFT 与 3000亿各只查了 1 次，证明跨第 4/5/6 条共享结果生效
  assert.equal(queries.filter((q) => /SWIFT|斯威夫特/i.test(q)).length, 1);
  assert.equal(queries.filter((q) => /3000亿|外汇储备/.test(q)).length, 1);
});
