import { manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("PER-01-01", "FUN-06 切换角色共用同事件和检索材料，复核结果相互隔离", "tests/perspectives/automatic.test.js",
    "切换专家只生成一位，切回使用缓存，无须重新搜索；新字幕不清空当前评价"),
  regression("PER-01-02", "FUN-06 事件来源、响应归属和日期各自有依据", "tests/perspectives/events.test.js",
    "事件补充拒绝同主体其他事件、伪造引文和低档来源，不把概括写成事实",
    "事件日期不能挪用发布日期，无日期或非法日期如实保留未知，时间线按明确日期排序",
    "单方说法保留身份、争议保留待核实；通用背景不能充当事件已知信息"),
  regression("PER-01-03", "FUN-06 角色卡复核、引用与限制", "tests/perspectives/core.test.js"),
  manualCase("PER-01-04", "FUN-06 同事件工程、经济角色盲评与成对区分度", "tests/datasets/business/PER/PER-01/README.md"),
  manualCase("PER-01-06", "FUN-06 同一公共事件按角色逐卡核事实、前提及局限，再比较区分度",
    "tests/datasets/business/PER/PER-01/README.md"),
];

import assert from "node:assert/strict";
import { validateContext, validateEvents, summarizeContext, expertSources } from "../../../../../src/features/perspectives/events.js";
import { caseOf } from "../../../reuse.mjs";

cases.push(caseOf("PER-01-05", "FUN-06 holdout 图书馆预约调整：保留同事件日期，排除另一机构的相似事件", () => {
  const title = "青岩图书馆调整晚间预约";
  const [event] = validateEvents({ events: [{ entity: "青岩图书馆", kind: "event",
    qualifiers: ["晚间预约"], anchors: [{ from: "title", quote: title }] }] }, { title, desc: "", passages: [] });
  assert.equal(event?.input_basis, "metadata_only");
  const evidence = [
    { source_id: "notice-a", tier: 1, title, snippet: "青岩图书馆于2026-11-18实施晚间预约调整。" },
    { source_id: "notice-b", tier: 1, title: "丹石图书馆的预约公告", snippet: "丹石图书馆晚间预约调整于2026-10-21实施。" },
  ];
  const context = validateContext({ context: evidence.map((source, i) => ({
    kind: "timeline", status: "reported", matched_event: true,
    time: i ? "2026-10-21" : "2026-11-18",
    evidence: [{ source_id: source.source_id, quote: source.snippet }],
  })) }, event, evidence);
  assert.deepEqual(context.map(({ at }) => at), ["2026-11-18"]);
  assert.equal(summarizeContext(context).assessment, "event_context");
  assert.deepEqual(expertSources({ context, evidence }).map(({ source_id }) => source_id), ["notice-a"]);
}, { split: "holdout" }));
