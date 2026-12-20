// P4（2026-12-19）：生产读取路径的第④段改成事件结论。
//
// 这组测试不修改旧的 v14 / closing-focus 固定样本；它们继续验证旧调用方。
// P4 样本显式带 conclusion_contract + event_conclusion：
//   · ④ 第一句必须是实际事件（core_event，或 other_events 中至少一件）；
//   · 无事件时必须明确说没有，不能拿 optional/skim 状态补位；
//   · 旧 optional 状态句、旧模板收口、句内重复、条件复述不再能通过；
//   · 模型载荷只带 event_conclusion，不再把旧 conclusions.verdict 送进去。
import test from "node:test";
import assert from "node:assert/strict";
import { runModels } from "../../src/core/stream-analysis/newlogic/index.mjs";
import { buildFactSheet } from "../../src/core/stream-analysis/expression/facts.js";
import { buildEventConclusion } from "../../src/core/stream-analysis/expression/model-events.js";
import { validateReadout } from "../../src/core/stream-analysis/expression/validate.js";
import { createExpress, payloadOfReadout, P4_READOUT_PROMPT } from "../../src/server/stream-analysis/express.js";
import { supplyTrace } from "./newlogic-scenarios.mjs";

const sheet = buildFactSheet(runModels(supplyTrace()), { conclusionContract: true });
const relaxSheet = buildFactSheet(runModels({
  ...supplyTrace(),
  goal: { goal_text: "想放松一下", intent_mode: "relax" },
}), { conclusionContract: true });
const sheetWithMechanism = {
  ...sheet,
  stages: {
    ...sheet.stages,
    verdict: {
      ...sheet.stages.verdict,
      mechanism_ok: true,
      mechanism: {
        supply: { text: "它给的那些都很短，点开就是下一条", from: "base.time.med_play_s" },
        decision: null,
        motive: null,
      },
    },
  },
};
const byId = new Map((sheet.claims ?? []).map((c) => [c.id, c]));

function evidence() {
  return (sheet.judgements.main ?? []).map((j) => ({
    claim_id: j.id,
    text: byId.get(j.id)?.stats?.[0]?.text ?? "",
  }));
}

function sheetWithF5Core() {
  const f5 = (sheet.event_report?.events ?? []).find((e) => e.id === "F5")
    ?? (sheet.claims ?? []).find((c) => c.id === "F5");
  const core = {
    id: "F5",
    name: "越看越急",
    statement: "越到后面，你停留的时间越短",
    fact: f5?.fact ?? f5?.stats?.[0]?.text ?? "前半段中位停留 33 秒，后半段 5 秒",
    kind: "form",
    strength: "on",
    tier: "main",
    is_core: true,
  };
  return {
    ...sheet,
    event_conclusion: {
      kind: "event",
      event_count: sheet.event_conclusion?.event_count ?? 1,
      core_event: core,
      other_events: (sheet.event_conclusion?.other_events ?? []).filter((e) => e?.id !== "F5"),
    },
  };
}

const good = {
  readout: [
    "你点开的很少，没有一条看到底。你自己搜过一次。",
    "平台推给你的大半是知识、科技这几类。连着好几条都是同一类，其中知识，你一条都没点开。",
    "它给过别的类，你一条都没碰，除此之外基本都来自它递过来的。",
    "推荐里的内容反复落在同一类上。同一类还是反复出现，换了几条位置还是同一批。",
  ],
  evidence: evidence(),
};

const oldAiTaste = {
  readout: [
    "你点开的不多，没有一条看到底。翻下去的时候，你几乎没有停，点开没多久就划走了。一次都没有自己搜过，也没有自己挑过什么。从打开到关掉，你一直顺着它递过来的往下翻。",
    "平台推给你的大半是生活、知识、影视这几类。其中生活、影视，你一条都没点开。连着好几条都是同一类，同一类连着出现了好几条。别的类目也出现过，只是没有这几类多。",
    "它给过别的类，你一条都没碰，两边只有这一处没对上。除此之外，你点开的基本都来自它递过来的，从头到尾没有一次例外。",
    "它给过别的类，你一直没点开，其实还有没碰的选择。它给的那些都很短，点开就是下一条，所以你不需要自己去找，也就没有一次自己搜过。你想知道最近发生了什么，可它递过来的内容和你点开的那些，热度都比平时更高。三件事合起来：它给过别的类，你一条都没点开，而推的热度比你点的更高。",
  ],
  evidence: evidence(),
};

test("P4 载荷只投事件结论，不再投旧 conclusions 和旧状态", () => {
  const payload = payloadOfReadout(sheet);
  assert.equal(Object.hasOwn(payload, "event_conclusion"), true);
  assert.equal(Object.hasOwn(payload, "conclusions"), false);
  assert.equal(Object.hasOwn(payload.stages, "verdict"), false);
  assert.equal(payload.event_conclusion.kind, "event");
  assert.equal(payload.event_conclusion.core_event.id, "C09");
  assert.equal(payload.mechanism.ok, false);
});

test("P4 接受事件开头的四段，不再要求旧 optional 状态句", () => {
  const r = validateReadout(good, sheet);
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
  assert.match(r.readout[3], /同一类/);
  assert.doesNotMatch(r.readout[3], /还有没碰的选择|三件事合起来/);
});

test("P4 对 C29 的命题句也能当作事件首句，不强迫它再补“对不上”", () => {
  const relaxById = new Map((relaxSheet.claims ?? []).map((c) => [c.id, c]));
  const r = validateReadout({
    readout: [
      "你点开的很少，没有一条看到底，自己搜过一次。",
      "平台推给你的大半是知识、科技这几类，其中连着好几条都是同一类，知识这一类你一条都没点开。",
      "它还给过别的类，你一条没碰，你点开的仍基本来自它推的。",
      "你想放松一下，可推荐里同一类反复出现，你也没有越翻越快。",
    ],
    evidence: (relaxSheet.judgements.main ?? []).map((j) => ({
      claim_id: j.id,
      text: relaxById.get(j.id)?.stats?.[0]?.text ?? "",
    })),
  }, relaxSheet);
  assert.equal(relaxSheet.event_conclusion.core_event?.id, "C29");
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
});

test("P4 拒绝这次测试里出现的旧状态/旧模板文本", () => {
  const r = validateReadout(oldAiTaste, sheet);
  assert.equal(r.available, false);
  const whys = r.dropped.map((d) => d.why).join(" ");
  assert.match(whys, /template_phrase/);
  assert.match(whys, /event_lead_missing/);
  assert.match(whys, /clause_repeat/);
  assert.match(whys, /condition_repeat/);
});

test("P4 把③的小句原样搬进④会被当作跨段重复", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      "它给过别的类，你一条都没碰，你点开的那一条是最近才发布的。",
      "推荐里同一类内容反复落在同一类上。你点开的那一条是最近才发布的。",
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "cross_repeat"), JSON.stringify(r.dropped.slice(0, 8)));
});

test("P4 句内换词重复会被拦下", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      "平台推给你的大半是知识、科技这几类。连着好几条都是同一类，同一类连着出现了好几条。",
      good.readout[2],
      good.readout[3],
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "clause_repeat"), JSON.stringify(r.dropped.slice(0, 6)));
});

test("P4 的 mixed 关系下，②不能写“别的类没有出现”", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      "平台推给你的大半是知识、科技这几类，其中一类连着好几条，别的类几乎没有出现。",
      good.readout[2],
      good.readout[3],
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "platform_missing_other"), JSON.stringify(r.dropped.slice(0, 6)));
});

test("P4 的 mixed 关系不能写成“一头在收”", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      "你点开的很少，平台给的却大半集中在少数几类上，一头在收一头没动。",
      good.readout[3],
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "relation_mismatch"), JSON.stringify(r.dropped.slice(0, 6)));
});

test("P4 把“没对上”也算进误判对不上型", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      "它给过别的类，你一条都没碰，两边只有这一处没对上。",
      good.readout[3],
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "false_mismatch"), JSON.stringify(r.dropped.slice(0, 6)));
});

test("P4.1 载荷不送旧诊断机制，也不漏未成立分支", () => {
  const payload = payloadOfReadout(sheetWithMechanism);
  assert.equal(payload.mechanism.ok, false);
  assert.equal(payload.event_conclusion.core_event.statement.includes("作者"), false);
  assert.equal(payload.main[0].statement.includes("作者"), false);
  assert.equal(payload.main[0].judgement.includes("作者"), false);
});

test("P4.1 同一事件换词再说一遍会被拦下", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "推荐里同一类内容连着出现，同一类连着出现了好几条。",
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "clause_repeat"), JSON.stringify(r.dropped.slice(0, 8)));
});

test("P4.2 C09 为核心时优先把 main 级 F5 提成核心", () => {
  const events = [
    { id: "C09", name: "重复供给", statement: "推荐里同一类内容连着出现", fact: "同一类连着出现 37 条", tier: "main", strength: "hint", is_core: true },
    { id: "F5", name: "越看越急", statement: "越到后面，你停留的时间越短", fact: "前半段中位停留 33 秒，后半段 5 秒", tier: "main", strength: "on", is_core: false },
    { id: "F6", name: "跟着推荐走", statement: "你点开的基本都是推荐里给的", fact: "点开的 7 条里 6 条来自推荐", tier: "main", strength: "on", is_core: false },
  ];
  const ec = buildEventConclusion({ report: { events }, state: { main_type: "optional" } });
  assert.equal(ec.core_event.id, "F5");
  assert.deepEqual(ec.other_events.map((e) => e.id), ["C09", "F6"]);
});

test("P4.2 没有 F5 时保持原核心", () => {
  const events = [
    { id: "C09", name: "重复供给", statement: "推荐里同一类内容连着出现", fact: "同一类连着出现 37 条", tier: "main", strength: "hint", is_core: true },
    { id: "F7", name: "换位置重出", statement: "同一次浏览里，这一条被摆到过不止一个位置", fact: "有 66 条内容出现过不止一个位置", tier: "main", strength: "on", is_core: false },
  ];
  const ec = buildEventConclusion({ report: { events }, state: { main_type: "optional" } });
  assert.equal(ec.core_event.id, "C09");
});

test("P4.3 F5 核心的④只补最近一次翻看的范围头，前三段不动", async () => {
  const bundle = {
    ...good,
    readout: [good.readout[0], good.readout[1], good.readout[2], "越到后面，你停留的时间越短。"],
  };
  const express = createExpress({ ai: { mode: "live", rawChat: async () => bundle } });
  const r = await express.express(sheetWithF5Core());
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
  assert.deepEqual(r.readout.slice(0, 3), good.readout.slice(0, 3));
  assert.equal(r.readout[3], "最近一次翻看里，越到后面，你停留的时间越短。");
});

test("P4.3 模型已经点了范围时不重复加", async () => {
  const fourth = "最近一次翻看里，越到后面，你停留的时间越短。";
  const bundle = {
    ...good,
    readout: [good.readout[0], good.readout[1], good.readout[2], fourth],
  };
  const express = createExpress({ ai: { mode: "live", rawChat: async () => bundle } });
  const r = await express.express(sheetWithF5Core());
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
  assert.equal(r.readout[3], fourth);
});

test("P4.3 非 F5 核心的④保持原文", async () => {
  const express = createExpress({ ai: { mode: "live", rawChat: async () => good } });
  const r = await express.express(sheet);
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
  assert.equal(r.readout[3], good.readout[3]);
  assert.doesNotMatch(r.readout[3], /^最近一次翻看里/);
});

test("P4.2 对不上型仍优先 C29，不被 F5 抢走", () => {
  const events = [
    { id: "C09", name: "重复供给", statement: "推荐里同一类内容连着出现", fact: "同一类连着出现 37 条", tier: "main", strength: "hint", is_core: true },
    { id: "C29", name: "按你选的目标", statement: "你想放松，可推荐里同一类反复出现", fact: "同一类连着出现 15 条", tier: "main", strength: "on", is_core: false },
    { id: "F5", name: "越看越急", statement: "越到后面，你停留的时间越短", fact: "前半段中位停留 33 秒，后半段 5 秒", tier: "main", strength: "on", is_core: false },
  ];
  const ec = buildEventConclusion({ report: { events }, state: { main_type: "mismatch" } });
  assert.equal(ec.core_event.id, "C29");
});

test("P4.1 提示词不再保留旧字数目标", () => {
  assert.doesNotMatch(P4_READOUT_PROMPT, /280\s*[–-]\s*520|80\s*[–-]\s*180/);
  assert.match(P4_READOUT_PROMPT, /不设字数下限/);
});

test("P4.1 拒绝整条照抄带“或者”的事件定义", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "推荐里同一类内容连着出现，或者同一位作者反复出现。",
    ],
  }, sheet);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "event_definition_lead"), JSON.stringify(r.dropped.slice(0, 8)));

  const singleOr = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "推荐里同一类内容连着出现，或同一位作者反复出现。",
    ],
  }, sheet);
  assert.equal(singleOr.available, false);
  assert.ok(singleOr.dropped.some((d) => d.why === "event_definition_lead"), JSON.stringify(singleOr.dropped.slice(0, 8)));
});

test("P4.1 精确照抄机制原句会被拦下", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "推荐里同一类内容连着出现。它给的那些都很短，点开就是下一条。",
    ],
  }, sheetWithMechanism);
  assert.equal(r.available, false);
  assert.ok(r.dropped.some((d) => d.why === "mechanism_copy:supply"), JSON.stringify(r.dropped.slice(0, 8)));
});

test("P4.1 机制改写后不会被复制规则误伤", () => {
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "推荐里同一类内容连着出现。平台给的这些普遍很短，一条结束后下一条紧接着出现。",
    ],
  }, sheetWithMechanism);
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));
  assert.match(r.readout[3], /一条结束后下一条紧接着出现/);
});

test("P4 无事件时首句必须明确说没有，不能用状态句补位", () => {
  const noEvent = {
    ...sheet,
    event_conclusion: {
      kind: "no_event",
      event_count: 0,
      core_event: null,
      other_events: [],
      state: { main_type: "skim", type_label: "空点", role: "diagnostic" },
    },
    closing_focus: {
      kind: "no_event", angle: null, event_id: null, event_name: null,
      event_statement: null, secondary_event_id: null, secondary_event_name: null,
      points: [], reason: null,
    },
  };
  const r = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "这段时间没有出现能单独说的情况。到这里就可以停。",
    ],
  }, noEvent);
  assert.equal(r.available, true, JSON.stringify(r.dropped.slice(0, 12)));

  const old = validateReadout({
    ...good,
    readout: [
      good.readout[0],
      good.readout[1],
      good.readout[2],
      "这一段时间你点开了一些内容，但没有真正看进去。到这里就可以停。",
    ],
  }, noEvent);
  assert.equal(old.available, false);
  assert.ok(old.dropped.some((d) => d.why === "no_event_lead_missing"), JSON.stringify(old.dropped.slice(0, 6)));
});
