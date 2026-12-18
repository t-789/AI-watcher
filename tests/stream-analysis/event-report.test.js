// 回归：模型事件与记录事实分开。
//
// “没有看完 / 没有自己搜过 / 有类没点开”来自 base / stages，是记录或条件；
// 只有 claims / forms 里实际成立的事件才能进 event_report.events。
// 这个测试同时钉住：事件报告不能偷偷进入表述层 payload，避免改变现有四段写法。
import assert from "node:assert/strict";
import test from "node:test";

import { runModels } from "../../src/core/stream-analysis/newlogic/index.mjs";
import { buildFactSheet } from "../../src/core/stream-analysis/expression/facts.js";
import { buildEventReport, buildEventConclusion } from "../../src/core/stream-analysis/expression/model-events.js";
import { payloadOfReadout } from "../../src/server/stream-analysis/express.js";
import { createProfileService } from "../../src/server/stream-analysis/profile.js";
import { supplyTrace } from "./newlogic-scenarios.mjs";

test("记录事实只进 conditions，不冒充模型事件", () => {
  const report = buildEventReport({
    judged: [{
      id: "C09", name: "重复供给", proposition: "推荐里同一类内容连着出现，或者同一位作者反复出现",
      fact: "同一类连着出现 6 条", kind: "pattern", strength: "hint", tier: "main",
    }],
    judgements: { main: [{ id: "C09" }], support: [] },
    stages: {
      base: {
        opens: { accepted: 4, completed: 0 },
        sources: { searches: 0, directed_opens: 0 },
      },
      did: [
        { text: "没有一条看到底", from: "base.opens.completed" },
        { text: "一次都没有自己搜过", from: "base.sources.searches" },
      ],
      platform: [
        { text: "它也推过知识、美食，你一条都没点开", from: "base.supply.cat_count" },
      ],
      contrast: { unopened: [{ cat: "美食", n: 5 }] },
    },
  });

  assert.deepEqual(report.events.map((e) => e.id), ["C09"]);
  assert.equal(report.core_event_id, "C09");
  assert.equal(report.events[0].is_core, true);
  assert.deepEqual(report.condition_flags, {
    no_completion: true,
    no_search: true,
    unopened_categories: true,
  });
  assert.ok(report.conditions.every((c) => c.is_event === false), "conditions 必须明确不是事件");
  assert.match(report.conditions.map((c) => c.text).join(" "), /没有一条看到底/);
  assert.match(report.conditions.map((c) => c.text).join(" "), /一条都没点开/);
});

test("事件结论只来自事件；没有事件时是 no_event，不拿情况类型补位", () => {
  const withEvent = buildEventConclusion({
    report: {
      events: [
        { id: "C09", statement: "同类连着出现", is_core: false },
        { id: "F5", statement: "越看越急", is_core: true },
      ],
      condition_flags: { no_completion: true },
    },
    state: { main_type: "optional", type_label: "可选项" },
  });
  assert.equal(withEvent.kind, "event");
  assert.equal(withEvent.core_event.id, "F5");
  assert.equal(withEvent.core_event.is_core, true);
  assert.deepEqual(withEvent.other_events.map((e) => e.id), ["C09"]);
  assert.equal(withEvent.state.role, "diagnostic", "情况类型只能随行，不能成为结论");

  const noEvent = buildEventConclusion({
    report: { events: [], condition_flags: { no_completion: true } },
    state: { main_type: "optional", type_label: "可选项" },
  });
  assert.equal(noEvent.kind, "no_event");
  assert.equal(noEvent.core_event, null);
  assert.deepEqual(noEvent.other_events, []);
  assert.equal(noEvent.state.main_type, "optional");
});

test("事实单输出模型事件报告，核心事件来自实际成立的事件", () => {
  const sheet = buildFactSheet(runModels(supplyTrace()));
  const report = sheet.event_report;

  assert.ok(report.events.length > 0, "这个样例应该有实际成立的事件");
  assert.ok(report.events.some((e) => e.id === "C09"));
  assert.equal(report.core_event_id, sheet.judgements.main[0]?.id ?? null);
  assert.equal(report.events[0].id, report.core_event_id, "主要事件排在前面");
  assert.ok(report.events.every((e) => e.is_core === (e.id === report.core_event_id)));

  // 记录事实不会凭空变成事件；即使事件为空，也不能拿它们凑 events。
  assert.equal(report.events.some((e) => e.id === "unopened" || e.id === "search"), false);
  assert.ok(report.conditions.some((c) => c.text === "没有一条看到底"));
  assert.equal(report.condition_flags.no_completion, true);
  assert.equal(report.condition_flags.unopened_categories, true);

  const conclusion = sheet.event_conclusion;
  assert.equal(conclusion.kind, "event");
  assert.ok(conclusion.core_event, "结论必须有实际事件");
  assert.equal(conclusion.core_event.id, report.core_event_id);
  assert.equal(conclusion.state.role, "diagnostic");
});

test("模型事件报告不进入 READOUT 模型载荷；收口焦点单独进入", () => {
  const sheet = buildFactSheet(runModels(supplyTrace()));
  const payload = payloadOfReadout(sheet);
  assert.equal(Object.hasOwn(payload, "event_report"), false);
  assert.equal(Object.hasOwn(payload, "event_conclusion"), false);
  assert.equal(Object.hasOwn(payload, "conditions"), false);
  assert.equal(payload.closing_focus?.kind, "event");
  assert.equal(payload.closing_focus?.event_id, sheet.closing_focus.event_id);
  assert.ok(payload.closing_focus.points.length > 0);
});

test("profile 同时给出 event_report 与 scope，不把事实条件放进模型事件", async () => {
  const NOW = 1_800_000_000_000;
  const RUN = "event-report-profile";
  const items = [];
  const impressions = [];
  for (let i = 0; i < 20; i += 1) {
    const bvid = "BVevent" + String(i).padStart(4, "0");
    items.push({
      bvid, title: "合成的测试内容 " + i, cat_l1: i < 15 ? "游戏" : "知识",
      up_mid: "up-" + (i % 4), up_name: "测试UP", duration_s: 300,
      view_count: 1000, pubdate_ts: NOW - 86400000, is_ad: false, cat_source: "tag", cat_conf: 0.8,
    });
    impressions.push({
      bvid, session_id: "s1", page_context: "home", at: NOW - 120000 + i * 2000,
      visible_ms: 4000, visible_ratio: 1, gazed: true, entry_index: 0,
    });
  }
  const opens = items.slice(0, 5).map((it, i) => ({ bvid: it.bvid, session_id: "s1", at: NOW - 60000 + i * 1000 }));
  const plays = opens.map((op, i) => ({ ...op, at: NOW - 50000 + i * 1000, play_seconds: 60, progress_ratio: 0.2 }));
  const store = {
    getRun: () => ({ run_id: RUN, started_at: NOW - 86400000 }),
    getItems: () => items,
    getImpressionsSince: () => impressions,
    getEventsSince: (kind, _since) => (kind === "open" ? opens : kind === "search" ? [] : []),
    getPlaysSince: () => plays,
    metaGet: () => null,
    recordGoalHistory: () => {},
    getGoalHistory: () => [],
  };
  const express = {
    available: false,
    model: null,
    async express() {
      return { available: false, reason: "no_key", readout: [], evidence: [], overview: null, dropped: [], coverageMissing: [] };
    },
  };
  const service = createProfileService({
    store, cfg: { classes: ["游戏", "知识"] }, configHash: "h", taxonomyVersion: "v",
    express, now: () => NOW, getGoal: () => null,
  });

  const profile = await service.buildProfile(RUN);
  assert.equal(profile.scope.window_days, 30);
  assert.equal(profile.scope.runs, "all");
  assert.equal(profile.scope.account, "not_separated");
  assert.ok(profile.event_report, "profile 应带事件投影");
  assert.ok(profile.event_report.events.length > 0, "这个样例应该判出事件");
  assert.equal(profile.event_report.events.some((e) => e.id === "unopened" || e.id === "search"), false);
  assert.ok(profile.event_report.conditions.some((c) => c.text === "没有一条看到底"));
  assert.equal(profile.event_report.condition_flags.unopened_categories, true);
  assert.ok(profile.conclusion, "profile 应带事件结论");
  assert.equal(profile.conclusion.kind, "event");
  assert.equal(profile.conclusion.core_event.id, "C09");
  assert.equal(profile.conclusion.state.role, "diagnostic");
  assert.equal(profile.advice.basis, "main_type", "旧建议必须标明仍由情况类型驱动");
});
