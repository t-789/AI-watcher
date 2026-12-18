// 回归：浏览分析的数据不足必须直接上屏，不能显示成“正在生成”或“需要连接模型”。
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { panelNode } from "../datasets/panel-dom.mjs";

const PAGE = readFileSync(new URL("../../extension/content/stream-analysis-panel.js", import.meta.url), "utf8");

async function render(expression) {
  const target = panelNode("div");
  const runtime = {
    document: { createElement: panelNode, getElementById: () => null },
    setTimeout() {},
    clearTimeout() {},
    chrome: {
      runtime: {
        sendMessage(_msg, reply) {
          reply({ ok: true, data: { expression, ai: { has_key: true } } });
        },
      },
    },
  };
  vm.runInNewContext(PAGE, runtime, { filename: "stream-analysis-panel.js" });
  runtime.__aiWatcherStreamAnalysis.render(target);
  await setImmediate();
  return target;
}

test("数据不足显示缺少什么，不显示正在生成", async () => {
  const target = await render({
    available: false,
    reason: "insufficient",
    analysis_state: "insufficient",
    blockers: [{ code: "few_opens", text: "这段时间点开的还不到 5 条，先不判断。" }],
    readout: [],
    evidence: [],
  });
  const text = target.textContent;
  assert.match(text, /数据还不够/);
  assert.match(text, /点开的还不到 5 条/);
  assert.doesNotMatch(text, /正在生成解读/);
});

test("no_facts 不会被想当然地显示成需要连接模型", async () => {
  const target = await render({ available: false, reason: "no_facts", readout: [], evidence: [] });
  assert.match(target.textContent, /这次没有算出分析结果/);
  assert.doesNotMatch(target.textContent, /需要连接模型/);
});
