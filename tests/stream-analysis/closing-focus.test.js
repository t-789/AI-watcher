// 回归：收口焦点只决定第④段最后一句落在哪里，不改四段结构。
import assert from "node:assert/strict";
import test from "node:test";

import { buildClosingFocus, closingTextOk } from "../../src/core/stream-analysis/expression/closing.js";
import { buildEventConclusion } from "../../src/core/stream-analysis/expression/model-events.js";
import { validateReadout } from "../../src/core/stream-analysis/expression/validate.js";

const EVENT_IDS = [
  "C06", "C09", "C10", "C11", "C15", "C16", "C17", "C18", "C19", "C20",
  "C21", "C22", "C28", "C29", "F1", "F2", "F4", "F5", "F6", "F7",
];

const eventOf = (id) => ({
  id,
  name: id,
  statement: "关于 " + id + " 的真实事件",
  fact: null,
  kind: "pattern",
  strength: "hint",
  tier: "main",
  is_core: false,
});

test("没有事件时不造收口点", () => {
  const focus = buildClosingFocus({ events: [] });
  assert.equal(focus.kind, "no_event");
  assert.equal(focus.points.length, 0);
  assert.equal(focus.event_id, null);
});

test("每个现有事件都能落到自己的收口点，不被通用句子吞掉", () => {
  for (const id of EVENT_IDS) {
    const event = eventOf(id);
    const focus = buildClosingFocus({ events: [event] });
    assert.equal(focus.kind, "event", id);
    assert.equal(focus.event_id, id, id);
    assert.equal(focus.event_statement, event.statement, id + " 的完整命题必须保留");
    assert.ok(focus.points.length > 0, id + " 必须有可写的收口点");
  }
});

test("搜过且仍从推荐里点：收口点同时带搜索记录和推荐事件", () => {
  const focus = buildClosingFocus({
    events: [eventOf("C09"), eventOf("F6")],
    base: { sources: { searches: 1, directed_opens: 0 } },
  });
  assert.equal(focus.angle, "search_return");
  assert.equal(focus.event_id, "F6");
  assert.deepEqual(focus.points, ["你自己搜过", "点的基本来自推荐", "同类反复出现"]);
  assert.equal(focus.secondary_event_id, "C09");
  assert.equal(closingTextOk(focus, "你搜过，后来点的还是推荐给的那些。"), true);
  assert.equal(closingTextOk(focus, "于是你一直沿着它给的往下走，很少真正停下来。"), false);
});

test("供给主事件带一条用户行为反差，不只盯着一个供给词", () => {
  const focus = buildClosingFocus({ events: [eventOf("C09"), eventOf("C10"), eventOf("F1"), eventOf("F6")] });
  assert.equal(focus.event_id, "C09");
  assert.equal(focus.secondary_event_id, "F1");
  assert.deepEqual(focus.points, ["同类反复出现", "划得快、点开的少"]);
});

test("越看越快优先于笼统的划得快", () => {
  const focus = buildClosingFocus({ events: [eventOf("F5"), eventOf("F1")] });
  assert.equal(focus.event_id, "F5");
  assert.equal(focus.angle, "accelerating");
  assert.equal(closingTextOk(focus, "你越到后面翻得越快。"), true);
});

test("机制块已经写来源时，不再把跟随推荐塞进收口，避免同一件事说两遍", () => {
  const without = buildClosingFocus({ events: [eventOf("C09"), eventOf("F6")] });
  assert.deepEqual(without.points, ["同类反复出现", "点的基本来自推荐"]);
  const withMech = buildClosingFocus({ events: [eventOf("C09"), eventOf("F6")], mechanismOk: true });
  assert.deepEqual(withMech.points, ["同类反复出现"]);
  assert.equal(withMech.secondary_event_id, null);
});

test("看得完整时带上供给反差（看了，但能看的范围在少）", () => {
  const focus = buildClosingFocus({ events: [eventOf("C09"), eventOf("C15"), eventOf("C28"), eventOf("F2"), eventOf("F6")] });
  assert.equal(focus.event_id, "F2");
  assert.equal(focus.secondary_event_id, "C15");
  assert.deepEqual(focus.points, ["点开的多数看到了底", "能看到的类比上一段少"]);

  const userNarrow = buildClosingFocus({ events: [eventOf("C09"), eventOf("C15"), eventOf("C28"), eventOf("F6")], mechanismOk: true });
  assert.equal(userNarrow.event_id, "C28", "用户侧构成变窄优先于供给侧收窄");
  assert.equal(userNarrow.secondary_event_id, null);
});


test("出现新类目优先于普通重复供给：收口不再总落在供给重复", () => {
  const focus = buildClosingFocus({ events: [eventOf("C09"), eventOf("C18")] });
  assert.equal(focus.event_id, "C18");
  assert.equal(focus.angle, "new_categories");
});

test("目标对不上时带上用户选的那一项与这次原因", () => {
  const focus = buildClosingFocus({
    events: [eventOf("C29")],
    intent: { mode: "relax", reason: "repeat_without_fatigue" },
  });
  assert.equal(focus.angle, "goal_mismatch");
  assert.deepEqual(focus.points, ["你想放松", "同类反复，你也没有越翻越快"]);
  assert.equal(focus.reason, "repeat_without_fatigue");
  assert.equal(closingTextOk(focus, "你想放松，可同类一直反复，你也没有越翻越快。"), true);
  assert.equal(closingTextOk(focus, "你想放松，可点开的没有看完。"), false, "原因也要对上，不能只重复目标");
  assert.equal(closingTextOk(focus, "于是你一直沿着它给的往下走，很少真正停下来。"), false);
});

test("五种意图各自落到自己的目标与原因，不把目标句收成同一句", () => {
  const cases = [
    ["relax", "repeat_without_fatigue", "你想放松", "同类反复"],
    ["learn_event", "stale_content", "你想知道最近发生了什么", "偏旧"],
    ["skill", "low_completion", "你想学会", "看完"],
    ["exam", "low_completion", "你想准备考试", "看完"],
    ["cure", "no_decrease", "你想少刷一点", "比上一段多"],
  ];
  for (const [mode, reason, modeText, reasonText] of cases) {
    const focus = buildClosingFocus({ events: [eventOf("C29")], intent: { mode, reason } });
    assert.ok(focus.points[0].includes(modeText), mode + " 要带用户选的那一项");
    assert.ok(focus.points[1].includes(reasonText), mode + " 要带这次原因");
  }
});

test("收口校验按事件语义认，不靠内部编号", () => {
  const deep = buildClosingFocus({ events: [eventOf("F2")] });
  assert.equal(closingTextOk(deep, "这次你点开的多数看到了底。"), true);
  assert.equal(closingTextOk(deep, "这次你一直在顺着往下划。"), false);
  const narrow = buildClosingFocus({ events: [eventOf("C15")] });
  assert.equal(closingTextOk(narrow, "你能看到的类比上一段少了。"), true);
  assert.equal(closingTextOk(narrow, "你点开的还是推荐给的那些。"), false);
});

test("明确的核心事件按事件依据选，不强行把第一条事件抬成核心", () => {
  const mismatch = buildEventConclusion({
    report: { events: [eventOf("C16"), eventOf("C29")] },
    state: { main_type: "mismatch", type_label: "对不上" },
  });
  assert.equal(mismatch.kind, "event");
  assert.equal(mismatch.core_event?.id, "C29", "对不上时核心应优先解释目标落差的 C29");

  const noCore = buildEventConclusion({
    report: { events: [eventOf("C09"), eventOf("C10")] },
    state: { main_type: "none", type_label: "无可说" },
  });
  assert.equal(noCore.kind, "event");
  assert.equal(noCore.core_event, null);
  assert.deepEqual(noCore.other_events.map((e) => e.id), ["C09", "C10"], "没有明确核心时全部并列保留");
});

function contractSheet() {
  const focus = buildClosingFocus({ events: [eventOf("C09")] });
  return {
    conclusion_contract: true,
    claims: [{
      id: "C09", name: "重复供给", proposition: "推荐里同一类内容连着出现",
      strength: "hint", stats: [{ id: "C09.run", text: "同类连着出现 6 条", tokens: ["6"] }],
    }],
    judgements: { main: [{ id: "C09", name: "重复供给", statement: "推荐里同一类内容连着出现" }], support: [] },
    base: { opens: { accepted: 5, completed: 0 }, sources: { searches: 0, directed_opens: 0 } },
    stages: {
      verdict: { main_type: "skim", mechanism: null, mechanism_ok: false },
      contrast: { relation: "same", unopened: [] },
    },
    conclusions: {
      verdict: { state: "skim", variant: null, statement: "这一段时间你点开了一些内容，但没有真正看进去。" },
      findings: [{ id: "C09", statement: "推荐里同一类内容连着出现" }],
    },
    closing_focus: focus,
  };
}

function readoutWith(closing) {
  return {
    readout: [
      "你点开的不多，翻得很快，几乎没有看到底。你也没有自己搜过。",
      "平台给的内容里，同一类连着出现好几条。它也推过别的类，你一条都没有点开。",
      "它给什么，你就从那里点什么，中间没有一次是你自己挑的。",
      "这段时间你没有在看，只是在划。这一次还说不清是哪一环。不过" + closing,
    ],
    evidence: [{ claim_id: "C09", text: "同类连着出现 6 条。" }],
  };
}

test("结论契约：最后一句落在收口点上才通过；只说通用句会被判 closing_missing", () => {
  const sheet = contractSheet();
  const good = validateReadout(readoutWith("同类一直反复，你翻过去之后，还是它递过来的这一批。"), sheet);
  assert.equal(good.available, true, JSON.stringify(good.dropped.slice(0, 6)));

  const old = validateReadout(readoutWith("你一直沿着它给的往下走，很少真正停下来。"), sheet);
  assert.equal(old.available, false);
  assert.ok(old.dropped.some((d) => d.why === "closing_missing"), JSON.stringify(old.dropped.slice(0, 6)));
});
