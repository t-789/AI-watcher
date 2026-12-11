// 2026-12-08 事实核验缺陷修复与响应提速回归测试（开发侧回归保护，不改动既有测试与 fixture）。
// 覆盖：release_mismatch 展示、qualifiers 统计数值过滤与兜底、reasoning_effort 条件附加与 400 回退、
// 分级超时防盲等重试、legacy 并发度 2 与顺序确定性。
import test from "node:test";
import assert from "node:assert/strict";
import { classifySource, renderAssessmentBasis, SOURCE_WHY } from "../../src/core/verify-text.js";
import { createAI, prepareClaimSources, validateClaims, claimCacheKey, planCacheKey } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";

const okJson = (payload) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
});

test("release_mismatch：classifySource 归入 mismatch 且不误报缺少条件/数值", () => {
  const baseSource = {
    title: "去年结婚登记数768万对，同比增加84.5万对",
    url: "https://china.com.cn/a",
    site: "china.com.cn",
    fact_vote: false,
    fact_exclusion: "release_mismatch",
    scope: { matched: ["2023年"], mismatched: [], unknown: ["结婚登记对数", "768.2万"] },
  };
  // 前端分组前覆写为 irrelevant 的场景
  const front = classifySource({ ...baseSource, stance: "irrelevant" });
  assert.equal(front.kind, "mismatch");
  assert.equal(front.why, SOURCE_WHY.release_mismatch);

  // 服务端直接传入 fact_vote=false 且 stance=contradict 的场景
  const server = classifySource({ ...baseSource, stance: "contradict", diff: "number" });
  assert.equal(server.kind, "mismatch");
  assert.equal(server.why, SOURCE_WHY.release_mismatch);

  // 有显式 downgraded 码时优先走 downgraded，不被 release_mismatch 覆盖
  const downgraded = classifySource({
    ...baseSource,
    stance: "irrelevant",
    downgraded: "condition_mismatch",
    scope: { matched: [], mismatched: ["2022年"], unknown: [] },
  });
  assert.equal(downgraded.kind, "mismatch");
  assert.match(downgraded.why, /另一个年份/);

  // 有效计票（fact_vote !== false）的 contradict 不受影响
  const voted = classifySource({ stance: "contradict", diff: "number", fact_vote: true });
  assert.equal(voted.kind, "contradict");
  assert.equal(voted.why, SOURCE_WHY.contradict_number);
});

test("release_mismatch：renderAssessmentBasis 针对 no_relevant 区分小幅统计差异与常规缺证", () => {
  const withRelease = renderAssessmentBasis({
    assessment: "undetermined",
    assessment_reason: "no_relevant",
    assessment_sources: [{ stance: "contradict", fact_vote: false, fact_exclusion: "release_mismatch" }],
  });
  assert.equal(withRelease, "已有来源的统计数值存在小幅差异，可能属不同发布口径或修订批次，暂时无法判断。");

  const withoutRelease = renderAssessmentBasis({
    assessment: "undetermined",
    assessment_reason: "no_relevant",
    assessment_sources: [{ stance: "irrelevant" }],
  });
  assert.equal(withoutRelease, "检索摘要没有提供足够的对应信息，暂时无法判断。");
});

test("qualifiers 过滤：剔除待核纯统计数值，放行年份/型号/硬件规格/条件词，并递增抽取与规划缓存版本", () => {
  const statText = "2023年全国结婚登记对数是768.2万对 对比上一年增加了84.7万 出生人口954万 出生率6.77‰ 增长33% 默认模式 同比";
  const statSources = prepareClaimSources({
    title: "生育率数据盘点",
    desc: "",
    comments: [],
    segments: [{ t: 10, text: statText }],
  });
  const statOut = validateClaims([{
    text: statText,
    kind: "number",
    entity: "结婚登记对数",
    qualifiers: ["2023年", "768.2万", "768.2万对", "84.7万", "954万", "6.77‰", "33%", "默认模式", "同比"],
    query: "2023年 结婚登记 768.2万",
  }], statSources);
  assert.equal(statOut.length, 1);
  assert.deepEqual(statOut[0].context.qualifiers, ["2023年", "默认模式", "同比"]);
  assert.match(statOut[0].query, /768\.2万/, "检索 query 仍保留待核核心数值");

  const hwText = "2025款 M5 原生刷新率达到180Hz 算力53.8TOPs 电池6000mAh 运行Python 3.12";
  const hwSources = prepareClaimSources({
    title: "2024年上半年评测",
    desc: "",
    comments: [],
    segments: [{ t: 5, text: hwText }],
  });
  const hwOut = validateClaims([{
    text: hwText,
    kind: "number",
    entity: "M5",
    qualifiers: ["2024年上半年", "2025款", "3.12", "180Hz", "53.8TOPs", "6000mAh"],
    query: "M5 180Hz",
  }], hwSources);
  assert.equal(hwOut.length, 1);
  assert.deepEqual(hwOut[0].context.qualifiers, ["2024年上半年", "2025款", "3.12", "180Hz", "53.8TOPs", "6000mAh"]);

  // 提示词版本已递增，旧 v10 / v7 缓存自然失效
  assert.notEqual(claimCacheKey(statSources, "v10"), claimCacheKey(statSources));
  assert.notEqual(planCacheKey(statSources, "v7"), planCacheKey(statSources));
});

test("reasoning_effort：5 类核验调用对 deepseek 附带 none，非核验调用与非 deepseek 模型不附带", async () => {
  const sent = [];
  const fetchImpl = async (_, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const sys = body.messages[0].content;
    if (sys.includes("断言抽取器")) return okJson({ claims: [] });
    if (sys.includes("检索规划器")) return okJson({ claims: [], deferred: [] });
    if (sys.includes("核验对象筛选器")) return okJson({ picked: [{ i: 0, why: "关键数据" }], skipped_known: [] });
    if (sys.includes("来源比对器")) return okJson({ stances: [] });
    if (sys.includes("检索计划修订器")) return okJson({ action: "stop", query: "", reason: "ok" });
    if (sys.includes("内容标注器")) return okJson({ results: [] });
    return okJson({ narrative: "观察到近期视频题材较为集中。", suggestions: [], reasons: [] });
  };
  const ai = createAI({ apiKey: "k", model: "deepseek-v4.1-flash", fetchImpl });

  await ai.extractClaims({ title: "测试标题", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  await ai.planVerification({ title: "测试标题", segments: [{ t: 2, text: "2024年全国人口数据954万" }] });
  await ai.selectClaims({
    title: "测试标题",
    claims: [
      { text: "2024年全国出生人口954万人", kind: "number", context: { entity: "中国", qualifiers: ["2024年"] } },
      { text: "2023年结婚登记768.2万对", kind: "number", context: { entity: "中国", qualifiers: ["2023年"] } },
    ],
  });
  await ai.judgeStances({
    claim: { text: "2024年出生人口954万", kind: "number" },
    sources: [{ source_id: "s1", title: "统计公报", snippet: "2024年出生人口954万人", site: "stats.gov.cn" }],
  });
  await ai.refineSearchPlan({
    claim: { text: "2024年出生人口954万", kind: "number" },
    plan: { question: "2024年出生人口是多少", evidence_needed: "统计公报", anchors: [] },
    gap: "no_sources",
    asked: ["2024年 出生人口"],
    sources: [],
  });
  assert.equal(sent.length, 5);
  for (const body of sent) {
    assert.equal(body.reasoning_effort, "none", "5 类事实核验调用均应附带 reasoning_effort=none");
  }

  // 非事实核验调用不附带 reasoning_effort
  await ai.label([{ content_id: "c1", title: "普通测试视频", desc: "", comments: [] }]);
  await ai.narrative({ summary: {}, evidence: [], goal: "", candidates: [] });
  assert.equal("reasoning_effort" in sent[5], false, "label 不应附带 reasoning_effort");
  assert.equal("reasoning_effort" in sent[6], false, "narrative 不应附带 reasoning_effort");

  // 非 deepseek 模型不附带 reasoning_effort
  const otherSent = [];
  const otherAi = createAI({
    apiKey: "k",
    model: "gpt-4o-mini",
    fetchImpl: async (_, init) => {
      otherSent.push(JSON.parse(init.body));
      return okJson({ claims: [] });
    },
  });
  await otherAi.extractClaims({ title: "非deepseek测试", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  assert.equal(otherSent.length, 1);
  assert.equal("reasoning_effort" in otherSent[0], false);
});

test("reasoning_effort 400 兼容回退：仅当错误体提及 reasoning_effort 时去掉参数重试并记住", async () => {
  const bodies = [];
  const ai = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async (_, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if ("reasoning_effort" in body) {
        return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }) };
      }
      return okJson({ claims: [] });
    },
  });
  const first = await ai.extractClaims({ title: "标题A", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  assert.equal(first.degraded, false);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning_effort, "none");
  assert.equal("reasoning_effort" in bodies[1], false);

  // 同一 identity 的后续请求直接不再携带 reasoning_effort
  const second = await ai.extractClaims({ title: "标题B", segments: [{ t: 2, text: "2023年结婚登记768.2万对" }] });
  assert.equal(second.degraded, false);
  assert.equal(bodies.length, 3);
  assert.equal("reasoning_effort" in bodies[2], false);

  // 400 错误体未提及 reasoning_effort（含仅有 json() 的空桩响应）：立刻降级，不重试
  let plain400Calls = 0;
  const aiPlain = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async () => {
      plain400Calls += 1;
      return { ok: false, status: 400, json: async () => ({}) };
    },
  });
  const failed = await aiPlain.extractClaims({ title: "标题C", segments: [{ t: 3, text: "2024年全国人口数据954万" }] });
  assert.equal(failed.degraded, true);
  assert.equal(plain400Calls, 1);
});

test("分级超时：45s 长超时调用遇 TimeoutError 不重复盲等，遇 5xx 仍重试；25s 调用遇 TimeoutError 照常重试", async () => {
  const timeoutErr = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

  // extractClaims（45s）遇 TimeoutError：只请求 1 次即降级
  let extractTimeoutCalls = 0;
  const aiExtractTimeout = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async () => { extractTimeoutCalls += 1; throw timeoutErr(); },
  });
  const r1 = await aiExtractTimeout.extractClaims({ title: "长超时1", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  assert.equal(r1.degraded, true);
  assert.equal(extractTimeoutCalls, 1);

  // planVerification（45s）遇 TimeoutError：同样只请求 1 次即降级
  let planTimeoutCalls = 0;
  const aiPlanTimeout = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async () => { planTimeoutCalls += 1; throw timeoutErr(); },
  });
  const r2 = await aiPlanTimeout.planVerification({ title: "长超时2", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  assert.equal(r2.degraded, true);
  assert.equal(planTimeoutCalls, 1);

  // extractClaims 遇 500：仍保留 1 次重试能力
  let extract500Calls = 0;
  const aiExtract500 = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async () => {
      extract500Calls += 1;
      if (extract500Calls === 1) return { ok: false, status: 500, json: async () => ({}) };
      return okJson({ claims: [] });
    },
  });
  const r3 = await aiExtract500.extractClaims({ title: "500重试", segments: [{ t: 1, text: "2024年全国人口数据954万" }] });
  assert.equal(r3.degraded, false);
  assert.equal(extract500Calls, 2);

  // judgeStances（默认 25s 超时）遇 TimeoutError：仍重试 1 次
  let stanceTimeoutCalls = 0;
  const aiStanceTimeout = createAI({
    apiKey: "k",
    model: "deepseek-flash",
    fetchImpl: async () => {
      stanceTimeoutCalls += 1;
      if (stanceTimeoutCalls === 1) throw timeoutErr();
      return okJson({ stances: [] });
    },
  });
  const r4 = await aiStanceTimeout.judgeStances({
    claim: { text: "2024年出生人口954万", kind: "number" },
    sources: [{ source_id: "s1", title: "统计公报", snippet: "2024年出生人口954万人", site: "stats.gov.cn" }],
  });
  assert.equal(r4.degraded, false);
  assert.equal(stanceTimeoutCalls, 2);
});

test("legacy 并发度 2 与顺序确定性 + anchorsOf 兜底过滤 + 正文补查/agent 保持串行", async () => {
  function makeSeededStore(id, claims) {
    const store = createStore();
    store.upsertItem({
      content_id: id,
      platform: "bilibili",
      canonical_key: id,
      url: "https://www.bilibili.com/video/" + id,
      title: "统计核验测试视频",
      desc: "",
      comments: [],
      origin: "synthetic",
      topics: [{ t: "news", w: 1 }],
      value_notes: { content_type: "资讯" },
      annotation: { status: "ai" },
      duration_s: 300,
    });
    store.upsertSegments(id, claims.map((c) => ({ t: c.t, text: c.text })));
    return store;
  }

  const claims = [0, 1, 2].map((i) => ({
    text: `2023年全国第${i + 1}项结婚登记对数是768.2万对 同比增加84.7万`,
    kind: "number",
    source: "transcript",
    t: 10 + i * 10,
    query: `q${i}`,
    // 模拟历史缓存里混入 qualifiers 的纯统计数值
    context: { entity: "结婚登记对数", qualifiers: ["2023年", "768.2万", "84.7万"], title: "统计核验测试视频", lines: [] },
    plan: { question: `问题${i}`, evidence_needed: "统计公报", query: `q${i}`, anchors: [{ kind: "year", quote: "2023年" }] },
  }));

  const makeSearch = () => ({
    provider: "bocha",
    mode: "live",
    providerNames: ["bocha"],
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    search: async (q) => ({
      ok: true,
      provider: "bocha",
      mode: "live",
      query: q,
      notes: { from_cache: false, fetched_at: Date.now(), dropped: {}, requests: 1 },
      results: [{ title: "测试来源 " + q, url: "https://www.xinhuanet.com/" + q, snippet: "2023年结婚登记768.0万对", site: "xinhuanet.com", published_at: "2024-03-01" }],
    }),
  });

  // 1) legacy + 无正文补查：并发度恰好为 2；即使 q1 比 q0 更早完成，结果仍按 [q0, q1, q2] 排序
  {
    const store = makeSeededStore("BVpar1", claims);
    let active = 0;
    let maxActive = 0;
    const seenAnchors = [];
    const gates = new Map();
    const waitGate = (q) => new Promise((resolve) => { gates.set(q, resolve); });

    const ai = {
      extractClaims: async () => ({ claims, degraded: false }),
      selectClaims: async ({ claims: list }) => ({ picked: list.map((_, i) => i), skipped_known: [], reasons: {}, degraded: false }),
      judgeStances: async ({ claim, sources, anchors }) => {
        seenAnchors.push(anchors.map((a) => a.quote));
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (claim.query === "q0") {
          // 等 q1 进入后再释放 q0，刻意制造 q1 先完成、q0 后完成
          await waitGate("q0");
        } else if (claim.query === "q1") {
          // 放行 q1 先完成，再释放 q0
          queueMicrotask(() => gates.get("q0")?.());
        }
        active -= 1;
        return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", quote: null, diff: null })), degraded: false, model: "deepseek-flash" };
      },
    };
    const verifier = createVerifier({ store, ai, search: makeSearch() });
    const out = await verifier.run("BVpar1", { force: true, trigger: "manual" });
    assert.equal(out.last_round.status, "done");
    assert.equal(maxActive, 2, "legacy 无正文补查并发度应达到 2");
    assert.equal(out.last_round.checked, 3);
    assert.deepEqual(out.last_round.results.map((r) => r.claim.query), ["q0", "q1", "q2"]);
    for (const list of seenAnchors) {
      assert.ok(list.includes("2023年"));
      assert.ok(!list.includes("768.2万") && !list.includes("84.7万"), "anchorsOf 兜底必须跳过历史 qualifiers 中的纯统计数值");
    }
  }

  // 2) 开启正文补查（pageReader 存在）：保持串行（maxActive === 1）
  {
    const store = makeSeededStore("BVserBody", claims);
    let active = 0;
    let maxActive = 0;
    const ai = {
      extractClaims: async () => ({ claims, degraded: false }),
      selectClaims: async ({ claims: list }) => ({ picked: list.map((_, i) => i), skipped_known: [], reasons: {}, degraded: false }),
      judgeStances: async ({ sources }) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", quote: null, diff: null })), degraded: false, model: "deepseek-flash" };
      },
    };
    const verifier = createVerifier({
      store,
      ai,
      search: makeSearch(),
      pageReader: { read: async () => ({ ok: false, reason: "unreachable" }) },
    });
    const out = await verifier.run("BVserBody", { force: true, trigger: "manual" });
    assert.equal(out.last_round.status, "done");
    assert.equal(maxActive, 1, "开启正文补查时必须保持串行");
  }

  // 3) agent 策略：保持串行（maxActive === 1）
  {
    const store = makeSeededStore("BVserAgent", claims);
    let active = 0;
    let maxActive = 0;
    const ai = {
      planVerification: async () => ({ claims, deferred: [], degraded: false }),
      selectClaims: async ({ claims: list }) => ({ picked: list.map((_, i) => i), skipped_known: [], reasons: {}, degraded: false }),
      judgeStances: async ({ sources }) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return { stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", quote: null, diff: null })), degraded: false, model: "deepseek-flash" };
      },
      refineSearchPlan: async () => ({ action: "stop", query: "", reason: "model_stop", degraded: false }),
    };
    const verifier = createVerifier({ store, ai, search: makeSearch(), strategy: "agent" });
    const out = await verifier.run("BVserAgent", { force: true, trigger: "manual" });
    assert.equal(out.last_round.status, "done");
    assert.equal(maxActive, 1, "agent 策略必须保持串行");
  }
});

test("共享队列并发：后台 2 批 label 阻塞时，前台 extractClaims 仍可直接发出而不排队", async () => {
  let releaseLabels;
  const labelGate = new Promise((resolve) => { releaseLabels = resolve; });
  let labelsInFlight = 0;
  let extractCompletedWhileLabelsBlocked = false;
  const fetchImpl = async (_, init) => {
    const body = JSON.parse(init.body);
    const sys = body.messages[0].content;
    if (sys.includes("内容标注器")) {
      labelsInFlight += 1;
      await labelGate;
      return okJson({ results: [] });
    }
    extractCompletedWhileLabelsBlocked = labelsInFlight === 2;
    return okJson({ claims: [] });
  };
  const ai = createAI({ apiKey: "k", model: "deepseek-v4.1-flash", fetchImpl, perspectiveQueue: true });
  const mkItem = (id) => ({ content_id: id, title: "测试视频 " + id, desc: "", comments: [] });
  const l1 = ai.label([mkItem("l1")]);
  const l2 = ai.label([mkItem("l2")]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(labelsInFlight, 2);
  const extracted = await ai.extractClaims({ title: "前台核验视频", segments: [{ t: 1, text: "2024年全国出生人口954万人" }] });
  assert.equal(extracted.degraded, false);
  assert.equal(extractCompletedWhileLabelsBlocked, true, "后台 2 批 label 占槽时，extractClaims 应直接拿到空槽完成");
  releaseLabels();
  await Promise.all([l1, l2]);
});
