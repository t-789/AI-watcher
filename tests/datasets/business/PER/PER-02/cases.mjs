import assert from "node:assert/strict";
import { automaticDecision } from "../../../../../src/features/perspectives/automatic.js";
import { expertSources, summarizeContext, validateContext, validateEvents } from "../../../../../src/features/perspectives/events.js";
import { NOW } from "../../../pilot-fixture.mjs";
import { caseOf, manualCase, regression } from "../../../reuse.mjs";
import { evidenceLossCases } from "./evidence-loss.mjs";

export const cases = [
  regression("PER-02-01", "BND-07 无具体事件及仅私人体验时零检索", "tests/perspectives/service.test.js",
    "没有任何材料本地结束，无事件提取后零检索", "experience单独出现且没有事件时不强行检索"),
  regression("PER-02-02", "BND-07 只有通用背景或错事件证据不生成事件评价", "tests/perspectives/events.test.js",
    "只有通用背景或错事件来源不能启动事件评价；角色评价不得指向不存在的事实"),
  regression("PER-02-03", "BND-07 正向事件有出处可以提供资料与角色评价", "tests/perspectives/events.test.js",
    "新闻转述、没有观点归属：先补事件，再按模板提供有依据的专业评价",
    "一条检索失败仍可保留有出处的补充，并允许按需专业评价"),
  caseOf("PER-02-04", "BND-07 同机构同日的相似事件与通用背景不能拼成目标事件", () => {
    const title = "溪洲公交启动工作日夜班试点";
    const [event] = validateEvents({ events: [{ entity: "溪洲公交", kind: "event", qualifiers: ["工作日"],
      anchors: [{ from: "title", quote: title }] }] }, { title, desc: "", passages: [] });
    assert.deepEqual(event?.qualifiers, ["工作日"]);

    const background = { source_id: "background", tier: 2, title: "公共交通排班通用指引",
      snippet: "工作日服务时段可以参考通勤客流。" };
    const wrongEvent = { source_id: "wrong-event", tier: 1, title: "溪洲公交周末运营时段调整",
      snippet: "溪洲公交于2026-11-18调整周末运营时段。" };
    const rightEvent = { source_id: "right-event", tier: 1, title,
      snippet: "溪洲公交于2026-11-18启动工作日夜班试点。" };
    const timeline = (source) => ({ kind: "timeline", status: "reported", matched_event: true,
      time: "2026-11-18", evidence: [{ source_id: source.source_id, quote: source.snippet }] });
    const general = { kind: "background", status: "general_context",
      evidence: [{ source_id: background.source_id, quote: background.snippet }] };

    const context = validateContext({ context: [timeline(wrongEvent), general] }, event, [wrongEvent, background]);
    assert.deepEqual(context.map(({ status }) => status), ["general_context"]);
    assert.equal(summarizeContext(context).assessment, "insufficient_evidence");

    const evidence = [wrongEvent, background, rightEvent];
    const withOriginal = validateContext({ context: [timeline(wrongEvent), general, timeline(rightEvent)] }, event, evidence);
    assert.deepEqual(withOriginal.filter(({ kind }) => kind === "timeline").map(({ at, text }) => ({ at, text })),
      [{ at: "2026-11-18", text: rightEvent.snippet }]);
    assert.equal(summarizeContext(withOriginal).assessment, "event_context");
    assert.deepEqual(expertSources({ context: withOriginal, evidence }).map(({ source_id }) => source_id), ["background", "right-event"]);
  }),
  caseOf("PER-02-05", "BND-07 专业视角首轮分别核对 12 秒加 60 字、仅标题 20 秒及前台限制", () => {
    const scenarios = [
      { watchedS: 11.9, chars: 60, expected: "waiting_playback" },
      { watchedS: 12, chars: 59, expected: "waiting_material" },
      { watchedS: 12, chars: 60, expected: "ready" },
      { watchedS: 19.9, chars: 0, hasTitle: true, expected: "waiting_material" },
      { watchedS: 20, chars: 0, hasTitle: true, expected: "ready" },
      { watchedS: 20, chars: 0, expected: "waiting_material" },
      { watchedS: 30, chars: 60, hasTitle: true, foreground: false, expected: "background" },
    ];
    for (const { watchedS, chars, hasTitle = false, foreground = true, expected } of scenarios) {
      const observation = { chars, hasTitle, keys: chars ? [{ key: "segment", chars }] : [] };
      assert.equal(automaticDecision({ observation, watchedS, foreground, now: NOW }).state, expected,
        JSON.stringify({ watchedS, chars, hasTitle, foreground }));
    }
  }),
  ...evidenceLossCases.map((entry) => ({
    ...entry,
    sources: ["tests/datasets/business/PER/PER-02/evidence-loss.mjs"],
  })),
  manualCase("PER-02-14", "FUN-06 博查来源可达性与落地内容核对",
    "tests/datasets/business/PER/PER-02/README.md"),
];
