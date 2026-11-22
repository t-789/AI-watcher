// 用最小 DOM 验证轮询时的焦点与展开状态。布局由浏览器验收。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const script = readFileSync(new URL("../../extension/content/stream-analysis-panel.js", import.meta.url), "utf8");

test("浏览分析只在展示数据变化时重绘，并保留依据、键盘焦点和阅读位置", async () => {
  let root, tick, response;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.dataset = {};
      this.children = [];
      this.open = false;
      this.scrollTop = 0;
      this.text = "";
    }
    set textContent(value) { this.text = value; this.replaceChildren(); }
    get textContent() { return this.text + this.children.map((child) => child.textContent).join(""); }
    get firstChild() { return this.children[0]; }
    get childElementCount() { return this.children.length; }
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.append(child); }
    replaceChildren(...children) {
      if (this.children.length) root.activeElement = null;
      this.children = children;
    }
    setAttribute() {}
    addEventListener() {}
    focus() { root.activeElement = this; }
    querySelectorAll(selector) {
      const matches = (child) => {
        if (selector.startsWith("#")) return "#" + child.id === selector;
        if (selector === "details[open]") return child.tag === "details" && child.open;
        if (selector === "details[data-view-key]") return child.tag === "details" && child.dataset.viewKey;
        if (selector === "[data-view-key]") return child.dataset.viewKey;
        throw new Error("未支持的测试选择器 " + selector);
      };
      return this.children.flatMap((child) => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  }
  root = new Element("shadow");
  const pane = new Element("div");
  root.append(pane);
  const env = {
    document: { getElementById: () => ({ shadowRoot: root }), createElement: (tag) => new Element(tag) },
    chrome: { runtime: { sendMessage: (_, callback) => callback(response) } },
    setInterval: (callback) => { tick = callback; return 1; },
    clearInterval() {},
  };
  const profile = (gaze) => ({
    run: { span_min: 2 },
    samples: { impressions: 40, gazed: gaze },
    summary: { text: "合成摘要", vars: { shortStayMs: 3000 } },
    blocks: [{ id: "A", sentences: [{ key: "gaze_ratio", vars: { ratio: gaze / 40, imp: 40, gaze } }] }],
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const byKey = (key) => pane.querySelectorAll("[data-view-key]").find((element) => element.dataset.viewKey === key);
  response = { ok: true, data: profile(20) };
  new Function("document", "chrome", "setInterval", "clearInterval", "globalThis", script)(
    env.document, env.chrome, env.setInterval, env.clearInterval, env,
  );
  env.__aiWatcherStreamAnalysis.render(pane);
  await settle();
  const original = byKey("evidence-A");
  assert.match(pane.textContent, /50% 的推荐卡片达到可见停留门槛/);
  assert.match(pane.textContent, /推荐曝光40/);
  const summaryRows = byKey("summary-details").children.find((element) => element.tag === "dl");
  const [thresholdLabel, thresholdValue] = summaryRows.children;
  assert.equal(thresholdLabel.textContent, "短停留阈值（毫秒）");
  assert.equal(thresholdLabel.firstChild.className, "stream-analysis-unit");
  assert.equal(thresholdLabel.firstChild.textContent, "（毫秒）");
  assert.equal(thresholdValue.textContent, "3000");
  byKey("block-A").open = true;
  original.focus();
  pane.scrollTop = 123;
  response = { ok: true, data: { ...profile(20), run: { span_min: 2.03 } } };
  tick();
  await settle();
  assert.equal(byKey("evidence-A"), original);

  response = { ok: true, data: profile(24) };
  tick();
  await settle();
  assert.notEqual(byKey("evidence-A"), original);
  assert.equal(root.activeElement, byKey("evidence-A"));
  assert.equal(byKey("block-A").open, true);
  assert.equal(pane.scrollTop, 123);
  assert.match(pane.textContent, /60% 的推荐卡片达到可见停留门槛/);

  response = { ok: false };
  tick();
  await settle();
  assert.equal(byKey("block-A").open, true);
  assert.match(pane.textContent, /更新失败，正在显示上次结果/);
  assert.match(pane.textContent, /60% 的推荐卡片达到可见停留门槛/);
});
