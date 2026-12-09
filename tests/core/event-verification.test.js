import test from "node:test";
import assert from "node:assert/strict";
import {
  bindQuote,
  claimValues,
  eventOutcomeUnbacked,
  extractIdentifierTokens,
} from "../../src/core/claim-context.js";
import { classifySource, SOURCE_WHY } from "../../src/core/verify-text.js";
import { validateStances } from "../../src/server/ai.js";

test("通用编号形态区分：定语编号与待核 B 类数值互不误伤（无需行业枚举）", () => {
  // 1) K1373次、第23条 等定语编号不得被 claimValues 误解析为统计计数
  assert.deepEqual(
    claimValues("此前一趟K1373次列车滞留车厢内闷热不适，有乘客用安全锤破窗通风，事后受到批评教育"),
    [],
  );
  assert.deepEqual(claimValues("根据第23条规定，该项审批自下月起施行"), []);

  // 2) 混合事件：A 类定语编号剥离，B 类待核数值（3小时、500元、12名）完整保留
  const mixed = claimValues("K1373次列车滞留约3小时，另有12名乘客被罚款500元");
  assert.deepEqual(
    mixed.map((v) => v.raw),
    ["3小时", "12名", "500元"],
  );

  // 3) 跨领域通用编号识别（车次/航班/漏洞/国标/药品批号/案号/航天任务/序数）
  const samples = [
    ["K1373次列车滞留", "k1373"],
    ["MU5735航班失事", "mu5735"],
    ["3U8633航班备降", "3u8633"],
    ["漏洞编号 CVE-2024-3094 影响系统", "cve-2024-3094"],
    ["依据 GB 2760-2024 执行", "gb2760-2024"],
    ["国药准字H20051234胶囊", "h20051234"],
    ["神舟十九号成功发射", "神舟19号"],
    ["(2024)京01刑初12号判决", "2024京01刑初12号"],
    ["依据第23条规定", "第23条"],
    ["055型驱逐舰下水", "055型"],
  ];
  for (const [text, expectedCode] of samples) {
    const tokens = extractIdentifierTokens(text);
    assert.ok(
      tokens.some((t) => t.code === expectedCode),
      `应识别通用编号 ${expectedCode}，实际：${JSON.stringify(tokens)}`,
    );
  }

  // 4) 硬件规格、统计数值、日期与宏观经济缩写不得被误识别为编号
  assert.deepEqual(extractIdentifierTokens("荣耀电池10100mAh，刷新率180Hz，充电66W，内存12GB"), []);
  assert.deepEqual(extractIdentifierTokens("2024年全国出生人口954万人，GDP 1349084亿元，PMI 50.1"), []);
  assert.deepEqual(extractIdentifierTokens("2025年7月5号发生降雨，滞留约3小时"), []);
});

test("bindQuote（事件正例 #1/#2/#7）：多角色事件锚定、混合时长校验与处置结果反驳", () => {
  const anchors = [{ kind: "entity", quote: "K1373次列车" }];

  // 正例 #1：本例 K1373 破窗事件（北京日报锐评，引文主语为「砸窗男子」）
  const case1 = bindQuote({
    claimText: "此前一趟K1373次列车滞留车厢内闷热不适，有乘客用安全锤破窗通风，事后受到批评教育",
    claimKind: "event",
    anchors,
    title: "锐评｜官方通报“乘客破窗通风”！乘客安全是能否砸窗的底线",
    evidence: "7月2日晚，K1373次列车滞留车厢内闷热，警方通报称已对砸窗男子进行了批评教育。",
    quote: "警方对砸窗男子进行了批评教育",
    subject: "砸窗男子",
    stance: "support",
  });
  assert.deepEqual(case1, { ok: true, reason: null, basis: "event_anchored" });

  // 正例 #2：混合事件 + B 类待核数值一致（3小时）
  const case2 = bindQuote({
    claimText: "K1373次列车滞留约3小时，乘客破窗通风后受到批评教育",
    claimKind: "event",
    anchors,
    title: "官方通报K1373次列车乘客破窗通风",
    evidence: "K1373次列车滞留约3小时，警方对砸窗男子批评教育。",
    quote: "滞留约3小时，警方对砸窗男子批评教育",
    subject: "砸窗男子",
    stance: "support",
  });
  assert.deepEqual(case2, { ok: true, reason: null, basis: "event_anchored" });

  // 正例 #3：混合事件 + B 类数值冲突反驳（5小时 vs 3小时）
  const case3 = bindQuote({
    claimText: "K1373次列车滞留5小时，乘客破窗通风",
    claimKind: "event",
    anchors,
    title: "官方通报K1373次列车乘客破窗通风",
    evidence: "K1373次列车因故障滞留约3小时，有乘客用安全锤破窗通风。",
    quote: "列车滞留约3小时",
    subject: "列车",
    stance: "contradict",
    diff: "number",
  });
  assert.equal(case3.ok, true);
  assert.equal(case3.basis, "event_anchored");

  // 反防线：混合事件中 B 类待核数值不符（5小时 vs 3小时），模型误判 support 时必须拦下
  const case3FakeSupport = bindQuote({
    claimText: "K1373次列车滞留5小时，乘客破窗通风",
    claimKind: "event",
    anchors,
    title: "官方通报K1373次列车乘客破窗通风",
    evidence: "K1373次列车滞留约3小时，有乘客破窗通风。",
    quote: "列车滞留约3小时，有乘客破窗通风",
    subject: "乘客",
    stance: "support",
  });
  assert.deepEqual(case3FakeSupport, { ok: false, reason: "scope_unknown" });

  // 正例 #7：处置结果直接互斥（行政拘留 vs 仅批评教育、未予行政拘留）
  const case7 = bindQuote({
    claimText: "K1373次列车乘客破窗后被行政拘留",
    claimKind: "event",
    anchors,
    title: "官方通报K1373次列车乘客破窗通风",
    evidence: "K1373次列车事件通报显示，警方仅对砸窗男子批评教育，未予行政拘留。",
    quote: "警方仅对砸窗男子批评教育，未予行政拘留",
    subject: "砸窗男子",
    stance: "contradict",
    diff: "other",
  });
  assert.deepEqual(case7, { ok: true, reason: null, basis: "event_anchored" });
});

test("bindQuote（事件反例 #4/#5/#6/#8/#9）：串编号、无关事件、缺处置结果及原护栏回归", () => {
  const anchors = [{ kind: "entity", quote: "K1373次列车" }];

  // 反例 #4A：来源全文无 K1373，仅讲另一车次 Z123 → 拦截 subject_mismatch
  const case4a = bindQuote({
    claimText: "K1373次列车有乘客破窗通风，事后受到批评教育",
    claimKind: "event",
    anchors,
    title: "Z123次列车乘客破窗通风被批评教育",
    evidence: "Z123次列车因故障滞留，警方对砸窗男子批评教育。",
    quote: "警方对砸窗男子批评教育",
    subject: "砸窗男子",
    stance: "support",
  });
  assert.deepEqual(case4a, { ok: false, reason: "subject_mismatch" });

  // 反例 #4B：同一篇综合报道提了 K1373 和 Z123，但引文实际讲的是 Z123 → 竞争编号互斥拦截
  const case4b = bindQuote({
    claimText: "K1373次列车有乘客破窗通风，事后受到批评教育",
    claimKind: "event",
    anchors,
    title: "多趟列车破窗通风通报汇总",
    evidence: "此前K1373次列车发生破窗；另据通报，Z123次列车上警方对砸窗男子批评教育。",
    quote: "Z123次列车上警方对砸窗男子批评教育",
    subject: "砸窗男子",
    stance: "support",
  });
  assert.deepEqual(case4b, { ok: false, reason: "subject_mismatch" });

  // 反例 #5：同车次无关事件（暴雨停运 vs 破窗通风）→ 实词共现不足拦截
  const case5 = bindQuote({
    claimText: "K1373次列车有乘客破窗通风，事后受到批评教育",
    claimKind: "event",
    anchors,
    title: "K1373次列车因暴雨临时停运",
    evidence: "受强降雨影响，K1373次列车临时停运，铁路部门向旅客致歉。",
    quote: "铁路部门向旅客致歉",
    subject: "铁路部门",
    stance: "support",
  });
  assert.deepEqual(case5, { ok: false, reason: "subject_mismatch" });

  // 反例 #6：半真半假 / 缺处置结果（只覆盖破窗通风，未覆盖「批评教育」）→ partial: true
  assert.equal(
    eventOutcomeUnbacked(
      "K1373次列车有乘客用安全锤破窗通风，事后受到批评教育",
      "K1373次列车因闷热有乘客用安全锤破窗通风",
    ),
    true,
  );
  assert.equal(
    eventOutcomeUnbacked(
      "K1373次列车乘客破窗后被行政拘留",
      "警方仅对砸窗男子批评教育，未予行政拘留",
    ),
    true,
  );
  const case6 = bindQuote({
    claimText: "K1373次列车有乘客用安全锤破窗通风，事后受到批评教育",
    claimKind: "event",
    anchors,
    title: "官方通报K1373次列车乘客破窗通风",
    evidence: "K1373次列车因闷热有乘客用安全锤破窗通风。",
    quote: "K1373次列车因闷热有乘客用安全锤破窗通风",
    subject: "K1373次列车",
    stance: "support",
  });
  assert.equal(case6.ok, true);
  assert.equal(case6.partial, true);

  // 反例 #8：硬件型号串款护栏回归（含规格单位与型号后缀，绝不进事件分支）
  const case8 = bindQuote({
    claimText: "荣耀WIN2内置10100mAh电池",
    anchors: [{ kind: "entity", quote: "荣耀WIN2" }],
    title: "荣耀WIN2与荣耀WIN RT2对比评测",
    evidence: "荣耀WIN2对比荣耀WIN RT2首发12070mAh电池。",
    quote: "荣耀WIN RT2首发12070mAh电池",
    subject: "荣耀WIN RT2",
    stance: "contradict",
    diff: "number",
  });
  assert.deepEqual(case8, { ok: false, reason: "subject_mismatch" });

  // 反例 #9：统计数值串指标护栏回归
  const case9 = bindQuote({
    claimText: "2024年全国出生人口954万",
    anchors: [{ kind: "year", quote: "2024年" }],
    title: "2024年人口数据公布",
    evidence: "2024年死亡人口954万人。",
    quote: "2024年死亡人口954万人",
    subject: "出生人口",
    stance: "support",
  });
  assert.deepEqual(case9, { ok: false, reason: "metric_mismatch" });
});

test("validateStances 与 classifySource：事件锚定端到端放行、缺结果降级 partial_coverage 与文案映射", () => {
  const claimText = "此前一趟K1373次列车滞留车厢内闷热不适，有乘客用安全锤破窗通风，事后受到批评教育";
  const anchors = [{ kind: "entity", quote: "K1373次列车" }];
  const sources = [
    {
      source_id: "s1",
      title: "锐评｜官方通报“乘客破窗通风”！乘客安全是能否砸窗的底线",
      snippet: "7月2日晚，K1373次列车滞留车厢内闷热，警方通报称已对砸窗男子进行了批评教育。",
    },
    {
      source_id: "s2",
      title: "K1373次列车乘客破窗通风现场",
      snippet: "此前一趟K1373次列车滞留车厢内闷热不适，有乘客用安全锤破窗通风。",
    },
  ];
  const stances = validateStances(
    [
      { source_id: "s1", stance: "support", quote: "警方通报称已对砸窗男子进行了批评教育", subject: "砸窗男子", diff: null, missing: null },
      { source_id: "s2", stance: "support", quote: "K1373次列车滞留车厢内闷热不适，有乘客用安全锤破窗通风", subject: "K1373次列车", diff: null, missing: null },
    ],
    sources,
    { anchors, claimText, claimKind: "event" },
  );

  // s1 通过 event_anchored 放行并映射正确中文说明
  assert.equal(stances[0].stance, "support");
  assert.equal(stances[0].basis, "event_anchored");
  const card1 = classifySource(stances[0], { entity: "K1373次列车", claimText });
  assert.equal(card1.kind, "support");
  assert.equal(card1.why, SOURCE_WHY.support_event);

  // s2 缺少「批评教育」处置结果，降级为 partial_coverage，不给支持票
  assert.equal(stances[1].stance, "irrelevant");
  assert.equal(stances[1].downgraded, "partial_coverage");
  assert.equal(stances[1].prior_stance, "support");
});
