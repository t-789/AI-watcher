import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { VERIFY } from "../../src/core/constants.js";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");

function makeDom() {
  const createEl = (tag) => {
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      className: "",
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      open: false,
      type: "",
      href: "",
      target: "",
      rel: "",
      title: "",
      children: [],
      childNodes: [],
      parentNode: null,
      _text: "",
      attributes: {},
      listeners: {},
      get isConnected() {
        let p = this;
        while (p.parentNode) p = p.parentNode;
        return p._isRoot === true;
      },
      get firstChild() { return this.children[0] ?? null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? (this.parentNode.children[idx + 1] ?? null) : null;
      },
      get textContent() {
        if (this.childNodes.length) {
          return this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
        }
        return this._text;
      },
      set textContent(v) {
        this._text = String(v ?? "");
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        this.childNodes = [];
      },
      append(...nodes) {
        for (const n of nodes) {
          this.childNodes.push(n);
          if (n && typeof n === "object") {
            if (n.parentNode) n.parentNode.removeChild(n);
            n.parentNode = this;
            this.children.push(n);
          }
        }
      },
      appendChild(n) { this.append(n); return n; },
      replaceChildren(...nodes) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        this.childNodes = [];
        this.append(...nodes);
      },
      removeChild(n) {
        this.children = this.children.filter((c) => c !== n);
        this.childNodes = this.childNodes.filter((c) => c !== n);
        if (n && typeof n === "object") n.parentNode = null;
      },
      insertBefore(node, ref) {
        if (node.parentNode) node.parentNode.removeChild(node);
        node.parentNode = this;
        if (!ref) {
          this.children.push(node);
          this.childNodes.push(node);
          return node;
        }
        const ci = this.children.indexOf(ref);
        const ni = this.childNodes.indexOf(ref);
        if (ci >= 0) this.children.splice(ci, 0, node);
        else this.children.push(node);
        if (ni >= 0) this.childNodes.splice(ni, 0, node);
        else this.childNodes.push(node);
        return node;
      },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      replaceWith(next) {
        if (!this.parentNode) return;
        const p = this.parentNode;
        p.insertBefore(next, this);
        p.removeChild(this);
      },
      contains(other) {
        if (other === this) return true;
        return this.children.some((c) => c.contains?.(other));
      },
      focus() { if (el._shadow) el._shadow.activeElement = this; },
      getBoundingClientRect() { return { top: 0, bottom: 10 }; },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      click() {
        if (this.disabled) return;
        for (const fn of this.listeners.click || []) fn();
      },
      toggle(val) {
        this.open = typeof val === "boolean" ? val : !this.open;
        for (const fn of this.listeners.toggle || []) fn();
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
      querySelectorAll(sel) {
        const out = [];
        const match = (n) => {
          if (!n || typeof n !== "object") return false;
          if (sel.startsWith("[data-role=")) {
            const val = sel.slice(12, -2);
            return n.dataset?.role === val;
          }
          if (sel.startsWith(".")) return String(n.className || "").split(/\s+/).includes(sel.slice(1));
          return n.tagName === sel.toUpperCase();
        };
        const walk = (n) => {
          for (const c of n.children || []) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };
  return createEl;
}

function mountPanel(mockReply) {
  let now = Date.parse("2026-12-25T10:00:00Z");
  let tickFn = null;
  const createEl = makeDom();
  const pane = createEl("div");
  pane._isRoot = true;
  const storage = {};
  const shadow = {
    activeElement: null,
    querySelector: (s) => (s === '[data-role="verifyPane"]' ? pane : null),
    appendChild() {},
  };
  const createWithShadow = (tag) => {
    const node = createEl(tag);
    node._shadow = shadow;
    return node;
  };
  const clock = class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  vm.runInNewContext(PANEL_SRC, {
    document: {
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: createWithShadow,
      createTextNode: (t) => String(t),
    },
    Date: clock,
    location: new URL("https://www.bilibili.com/video/BV1highlight/"),
    URL,
    URLSearchParams,
    encodeURIComponent,
    queueMicrotask,
    setInterval(fn) { tickFn = fn; },
    __aiWatcher: {
      getState: () => ({ paused: false }),
      progress: () => ({ watched_s: 30, duration_s: 300, chars: 300, visibility: "visible" }),
      flushForVerify: async () => true,
    },
    __aiWatcherDrawer: {
      mountVerify() {},
      setVerifyCount() {},
      isVerifyVisible: () => true,
      openVerify() {},
    },
    chrome: {
      runtime: { sendMessage: async (msg) => mockReply(msg) },
      storage: {
        local: {
          async get(key) { return key in storage ? { [key]: structuredClone(storage[key]) } : {}; },
          async set(patch) { Object.assign(storage, structuredClone(patch)); },
        },
      },
    },
  }, { filename: "verify-panel.js" });

  return {
    pane,
    advance(ms) { now += ms; },
    async tick() {
      tickFn();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("highlight 渲染：原句精准高亮、一眼对比槽、引文默认折叠且展开高亮与跨轮询保态", async () => {
  const verifications = [
    {
      assessment_version: 1,
      assessment: "strong_contradict",
      assessment_label: "错误",
      claim: { text: "2025 年全国粮食产量达到 8 亿吨", kind: "number", t: 42 },
      highlight: {
        mode: "span_pair",
        diff_type: "number",
        diff_label: "数值不同",
        claim_span: { text: "8 亿吨", start: 14, end: 18 },
        source_span: { text: "70650 万吨", start: 13, end: 21 },
        summary: "视频称 8 亿吨，国家统计局数据为 70650 万吨",
        source_url: "https://stats.gov.cn/2025",
        source_title: "2025 年国民经济统计公报",
        source_publisher: "国家统计局",
        origin: "deterministic",
      },
      assessment_sources: [{
        title: "2025 年国民经济统计公报",
        url: "https://stats.gov.cn/2025",
        site: "stats.gov.cn",
        stance: "contradict",
        fact_vote: true,
        fact_source: { tier: 1, publisher: "国家统计局" },
        quote: "2025 年全国粮食总产量 70650 万吨，比上年增加 1.6%。",
      }],
    },
    {
      assessment_version: 1,
      assessment: "weak_contradict",
      assessment_label: "倾向错误",
      claim: { text: "打耳洞可以预防近视", kind: "causal", t: 88 },
      highlight: {
        mode: "summary_only",
        diff_type: "mechanism",
        diff_label: "机制不同",
        summary: "医学指南指出耳部穿孔与预防近视无临床关联",
        source_url: "https://www.who.int/eye",
        source_title: "WHO 视力健康指南",
        source_publisher: "世界卫生组织",
        origin: "rationale",
      },
      assessment_sources: [{
        title: "WHO 视力健康指南",
        url: "https://www.who.int/eye",
        site: "who.int",
        stance: "contradict",
        fact_vote: true,
        fact_source: { tier: 1, publisher: "世界卫生组织" },
        quote: "No clinical evidence supports ear piercing for myopia prevention.",
      }],
    },
    {
      assessment_version: 1,
      assessment: "conflicting",
      assessment_label: "来源矛盾",
      claim: { text: "某地区 2024 年降水量 800 毫米", kind: "number", t: 120 },
      highlight: {
        mode: "span_pair",
        diff_type: "number",
        diff_label: "数值不同",
        claim_span: { text: "800 毫米", start: 12, end: 18 },
        source_span: { text: "650 毫米", start: 13, end: 19 },
        source_url: "https://cma.gov.cn/2024",
        source_title: "气象公报",
        source_publisher: "气象局",
        origin: "deterministic",
        conflict_pair: { contradict: "资料写「650 毫米」", support: "年鉴记约 800 毫米" },
      },
      assessment_sources: [
        { title: "气象公报", url: "https://cma.gov.cn/2024", stance: "contradict", fact_vote: true, fact_source: { tier: 1, publisher: "气象局" }, quote: "2024 年该地区降水量 650 毫米" },
        { title: "地方年鉴", url: "https://yearbook.org/2024", stance: "support", fact_vote: true, fact_source: { tier: 2, publisher: "年鉴" }, quote: "年鉴记约 800 毫米" },
      ],
    },
  ];

  let checkedAt = 1000;
  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: "done",
      transcript: { subtitle_seen: true, chars: 300 },
      verifications: verifications.map((item) => ({ ...item, checked_at: checkedAt })),
      popup: null,
    },
  }));

  await env.tick();
  env.advance(2000);
  await env.tick();

  const claims = env.pane.querySelectorAll(".vp-claim");
  assert.equal(claims.length, 3);

  // 1) 点状冲突卡片（strong_contradict）：原句高亮、对比槽无冗余复述、引文默认折叠、展开后来源引文高亮
  const first = claims[0];
  assert.equal(first.dataset.hasHighlight, "1");
  assert.equal(first.querySelector('[data-role="diff-label"]').textContent, "数值不同");
  assert.equal(first.querySelector(".vp-claim-text").textContent, "「2025 年全国粮食产量达到 8 亿吨」");
  assert.equal(first.querySelector(".vp-claim-text").querySelector(".vp-mark-claim").textContent, "8 亿吨");
  const diffBox = first.querySelector('[data-role="diff-box"]');
  assert.ok(diffBox.textContent.includes("8 亿吨"));
  assert.ok(diffBox.textContent.includes("70650 万吨"));
  // summary 同时包含两端短语时自动去重，不重复叠字
  assert.equal(diffBox.querySelector(".vp-diff-summary"), null);
  assert.ok(diffBox.querySelector(".vp-quote-source").querySelector("a"));

  const fold = first.querySelector('[data-role="evidence-fold"]');
  assert.equal(fold.open, false);
  assert.equal(fold.querySelector(".vp-evidence-summary").textContent, "查看引文原文（1 份依据）");
  assert.equal(fold.querySelector(".vp-quote-body").querySelector(".vp-mark-source").textContent, "70650 万吨");

  // 展开引文原文，触发轮询更新（checked_at 变化引起节点重建），验证展开状态被保留
  fold.toggle(true);
  checkedAt = 2000;
  env.advance(5000);
  await env.tick();
  assert.equal(env.pane.querySelectorAll(".vp-claim")[0].querySelector('[data-role="evidence-fold"]').open, true);

  // 2) 来源矛盾卡片（排第 2）：首屏并列双边要点
  const conflict = env.pane.querySelectorAll(".vp-claim")[1];
  assert.equal(conflict.dataset.assessment, "conflicting");
  const conflictBox = conflict.querySelector('[data-role="diff-box"]');
  assert.ok(conflictBox.textContent.includes("不符"));
  assert.ok(conflictBox.textContent.includes("相符"));
  assert.ok(conflictBox.textContent.includes("650 毫米"));

  // 3) 逻辑冲突卡片（summary_only，排第 3）：不强行标字，展示冲突维度与精炼摘要
  const logic = env.pane.querySelectorAll(".vp-claim")[2];
  assert.equal(logic.querySelector('[data-role="diff-label"]').textContent, "机制不同");
  assert.equal(logic.querySelector(".vp-claim-text").querySelector(".vp-mark-claim"), null);
  assert.equal(logic.querySelector(".vp-diff-summary").textContent, "医学指南指出耳部穿孔与预防近视无临床关联");

  // 确认扩展源码不含禁用定性词
  for (const word of VERIFY.bannedWords) {
    assert.ok(!PANEL_SRC.includes(word), "verify-panel.js 不得包含禁用词：" + word);
  }
});
