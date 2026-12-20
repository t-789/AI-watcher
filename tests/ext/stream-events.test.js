// 回归：浏览分析先把模型实际判到的事件列出来，记录条件不混成事件。
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { panelNode } from "../datasets/panel-dom.mjs";

const PAGE = readFileSync(new URL("../../extension/content/stream-analysis-panel.js", import.meta.url), "utf8");

async function renderProfile(profile) {
  const target = panelNode("div");
  const runtime = {
    document: { createElement: panelNode, getElementById: () => null },
    setTimeout() {},
    clearTimeout() {},
    chrome: {
      runtime: {
        sendMessage(_msg, reply) {
          reply({ ok: true, data: profile });
        },
      },
    },
  };
  vm.runInNewContext(PAGE, runtime, { filename: "stream-analysis-panel.js" });
  runtime.__aiWatcherStreamAnalysis.render(target);
  await setImmediate();
  return target;
}

async function renderOverviewProfile(profile) {
  const target = panelNode("div");
  const runtime = {
    document: { createElement: panelNode, getElementById: () => null },
    setTimeout() {},
    clearTimeout() {},
    chrome: { runtime: { sendMessage() { throw new Error("概览不应发消息"); } } },
  };
  vm.runInNewContext(PAGE, runtime, { filename: "stream-analysis-panel.js" });
  runtime.__aiWatcherStreamAnalysis.renderOverviewInto(target, profile);
  await setImmediate();
  return target;
}

test("结论先列模型事件，旧四段降为说明，记录条件不冒充事件", async () => {
  const target = await renderProfile({
    expression: { available: false, reason: "no_key", readout: [], evidence: [] },
    ai: { has_key: false },
    conclusion: {
      kind: "event",
      event_count: 2,
      core_event: {
        id: "C09", name: "重复供给", statement: "推荐里同一类内容连着出现，或者同一位作者反复出现",
        fact: "同一类连着出现 6 条", strength: "hint", kind: "pattern", tier: "main", is_core: true,
      },
      other_events: [{
        id: "C10", name: "供给集中", statement: "推荐集中在少数几类内容上",
        fact: "这几类合起来占 18 条曝光", strength: "hint", kind: "pattern", tier: "support", is_core: false,
      }],
      state: { main_type: "optional", type_label: "可选项", role: "diagnostic" },
    },
    event_report: {
      condition_flags: { no_completion: true, no_search: true, unopened_categories: true },
    },
    scope: {
      window_days: 30,
      runs: "all",
      account: "not_separated",
      account_note: "本机最近 30 天、跨全部运行记录合并分析；不采集 B 站账号标识，同一数据目录下的多个账号会合并。",
    },
  });

  const wrap = target.children[0];
  assert.equal(wrap.children[0].dataset.block, "speech");
  assert.equal(wrap.children[0].dataset.role, "explanation");
  assert.equal(wrap.children[1].dataset.block, "conclusion");
  const text = target.textContent;
  assert.match(text, /结论/);
  assert.match(text, /推荐里同一类内容连着出现/);
  assert.doesNotMatch(text, /主要事件/);
  assert.match(text, /推荐集中在少数几类内容上/);
  assert.doesNotMatch(text, /下面是这次的四段说明/);

  assert.doesNotMatch(text, /模型判到的事件/);
  assert.doesNotMatch(text, /没有一条看到底/);
  assert.doesNotMatch(text, /一次都没有自己搜过/);
  assert.doesNotMatch(text, /一条都没点开/);

  assert.doesNotMatch(text, /点开、看完、搜索、点开的类目是判断用的记录/);
  assert.match(text, /本机最近 30 天、跨全部运行记录合并分析/);
});

test("数据不足时不先上结论，避免和“先不判断”打架", async () => {
  const target = await renderProfile({
    expression: {
      available: false,
      reason: "insufficient",
      analysis_state: "insufficient",
      blockers: [{ code: "few_opens", text: "这段时间点开的还不到 5 条，先不判断。" }],
      readout: [],
      evidence: [],
    },
    ai: { has_key: true },
    conclusion: {
      kind: "event", event_count: 1,
      core_event: { id: "C09", statement: "推荐里同一类内容连着出现", fact: null, is_core: true },
      other_events: [],
      state: { main_type: "optional", type_label: "可选项", role: "diagnostic" },
    },
    event_report: {
      condition_flags: { no_completion: true, no_search: true, unopened_categories: true },
    },
  });

  const text = target.textContent;
  assert.equal(target.children[0].children[0].dataset.block, "speech");
  assert.match(text, /数据还不够/);
  assert.doesNotMatch(text, /推荐里同一类内容连着出现/);
});

test("没有模型事件时如实说没有，不拿基础记录凑结论", async () => {
  const target = await renderProfile({
    expression: { available: false, reason: "no_key", readout: [], evidence: [] },
    ai: { has_key: false },
    conclusion: {
      kind: "no_event", event_count: 0, core_event: null, other_events: [],
      state: { main_type: "optional", type_label: "可选项", role: "diagnostic" },
    },
    event_report: {
      condition_flags: { no_completion: true, no_search: true, unopened_categories: false },
    },
    scope: { window_days: 30, runs: "all", account: "not_separated", account_note: "" },
  });

  const text = target.textContent;
  assert.match(text, /这次没有判出独立的模型事件/);
  assert.doesNotMatch(text, /没有一条看到底/);
  assert.doesNotMatch(text, /一次都没有自己搜过/);
});

test("事件结论存在时，四段仍全部保留，不再隐藏第④段", async () => {
  const target = await renderProfile({
    expression: {
      available: true,
      reason: "ok",
      readout: ["第一段事实", "第二段平台", "第三段对照", "旧状态与收口"],
      evidence: [],
    },
    ai: { has_key: true },
    conclusion: {
      kind: "event", event_count: 2,
      core_event: { id: "C09", statement: "同类内容反复出现", fact: null, is_core: true },
      other_events: [{ id: "F5", statement: "越到后面停得越短", fact: null, is_core: false }],
      state: { main_type: "skim", type_label: "空点", role: "diagnostic" },
    },
    event_report: { condition_flags: { no_completion: true } },
  });

  const text = target.textContent;
  assert.doesNotMatch(text, /下面是这次的四段说明/);
  assert.match(text, /第一段事实/);
  assert.match(text, /第二段平台/);
  assert.match(text, /第三段对照/);
  assert.match(text, /旧状态与收口/);
  assert.doesNotMatch(text, /不再显示/);
});

test("没有明确核心事件时全部并列，不强行给一个主要事件", async () => {
  const target = await renderProfile({
    expression: { available: false, reason: "no_key", readout: [], evidence: [] },
    ai: { has_key: false },
    conclusion: {
      kind: "event", event_count: 2, core_event: null,
      other_events: [
        { id: "C09", statement: "同类内容反复出现", is_core: false },
        { id: "F5", statement: "越到后面停得越短", is_core: false },
      ],
      state: { main_type: "none", type_label: "无可说", role: "diagnostic" },
    },
    event_report: { condition_flags: {} },
  });
  const text = target.textContent;
  assert.match(text, /同类内容反复出现/);
  assert.match(text, /越到后面停得越短/);
  assert.doesNotMatch(text, /主要事件/);
});

test("概览方向建议只展示建议句，不附带理由与判据声明", async () => {
  const target = await renderOverviewProfile({
    expression: {
      available: true,
      overview: { headline: "下次刷到影视类，停一下再决定。", basis: "这一类出现过，你一直没点开。" },
    },
    advice: { action: null, text: "下次刷到影视类，停一下再决定。", basis: "main_type" },
    uncalibrated: ["t1"],
  });

  assert.match(target.textContent, /下次刷到影视类，停一下再决定。/);
  assert.doesNotMatch(target.textContent, /这一类出现过，你一直没点开/);
  assert.doesNotMatch(target.textContent, /这条建议按情况类型给出，不是上方的模型事件结论/);
  assert.doesNotMatch(target.textContent, /阈值还没有用真实数据校准/);
});
