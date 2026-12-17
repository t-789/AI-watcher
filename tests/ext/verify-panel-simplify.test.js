import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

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
      appendChild(n) {
        this.append(n);
        return n;
      },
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
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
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
      focus() {
        if (el._shadow) el._shadow.activeElement = this;
      },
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
          if (sel === "details" || sel === "details[open]") return n.tagName === "DETAILS" && (sel !== "details[open]" || n.open);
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

function mountPanel(mockReply, opts = {}) {
  let now = Date.parse("2026-12-12T10:00:00Z");
  let tickFn = null;
  const createEl = makeDom();
  const pane = createEl("div");
  pane._isRoot = true;
  const storage = { ...(opts.storage || {}) };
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
  const calls = [];
  let verifyCount = 0;
  vm.runInNewContext(PANEL_SRC, {
    document: {
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: createWithShadow,
      createTextNode: (t) => String(t),
    },
    Date: clock,
    location: new URL("https://www.bilibili.com/video/BV1simplify/"),
    URL,
    URLSearchParams,
    encodeURIComponent,
    queueMicrotask,
    setInterval(fn) { tickFn = fn; },
    __aiWatcher: {
      getState: () => ({ paused: opts.paused === true }),
      progress: () => ({ watched_s: 10, duration_s: 300, chars: 0, visibility: "visible" }),
      flushForVerify: async () => opts.flush !== false,
    },
    __aiWatcherDrawer: {
      mountVerify() {},
      setVerifyCount(n) { verifyCount = n; },
      isVerifyVisible: () => opts.visible !== false,
      openVerify() {},
    },
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          calls.push({ at: now, msg });
          return mockReply(msg, calls.length);
        },
      },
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
    calls,
    storage,
    verifyCount: () => verifyCount,
    advance(ms) { now += ms; },
    async tick() {
      tickFn();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("可疑项按档位与时间排序、来源矛盾标不符/相符、长引文支持展开全文、缺引文回退模板", async () => {
  const longQuote = "统计局最新公布的年度数据显示当年全国粮食总产量达到七亿零六百五十万吨比上年增长百分之一点六这是一个很长的原文引用内容";
  const verifications = [
    {
      assessment_version: 1,
      assessment: "weak_contradict",
      assessment_label: "倾向错误",
      claim: { text: "弱反驳说法", kind: "number", t: 20 },
      assessment_sources: [{
        title: "澎湃报道", url: "https://thepaper.cn/1", site: "thepaper.cn",
        stance: "contradict", fact_vote: true, fact_source: { tier: 2, publisher: "澎湃新闻" }, quote: "",
      }],
    },
    {
      assessment_version: 1,
      assessment: "strong_contradict",
      assessment_label: "错误",
      claim: { text: "强反驳较晚说法", kind: "number", t: 90 },
      assessment_sources: [{
        title: "统计公报", url: "https://stats.gov.cn/1", site: "stats.gov.cn",
        stance: "contradict", fact_vote: true, fact_source: { tier: 1, publisher: "国家统计局" }, quote: longQuote,
      }],
    },
    {
      assessment_version: 1,
      assessment: "strong_contradict",
      assessment_label: "错误",
      claim: { text: "强反驳较早说法", kind: "number", t: 30 },
      assessment_sources: [{
        title: "公报原文", url: "https://stats.gov.cn/2", site: "stats.gov.cn",
        stance: "contradict", fact_vote: true, fact_source: { tier: 1, publisher: "国家统计局" }, quote: "实际数值为 70650 万吨。",
      }],
    },
    {
      assessment_version: 1,
      assessment: "conflicting",
      assessment_label: "来源矛盾",
      claim: { text: "矛盾说法", kind: "event", t: 45 },
      assessment_sources: [
        { title: "新华网报道", url: "https://xinhuanet.com/c1", site: "xinhuanet.com", stance: "contradict", fact_vote: true, fact_source: { tier: 2, publisher: "新华网" }, quote: "版本 A 数据不同。" },
        { title: "财新报道", url: "https://caixin.com/c2", site: "caixin.com", stance: "support", fact_vote: true, fact_source: { tier: 2, publisher: "财新" }, quote: "版本 B 口径一致。" },
      ],
    },
  ];

  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: "done",
      transcript: { subtitle_seen: true, chars: 300 },
      verifications,
      popup: null,
    },
  }));

  await env.tick();
  env.advance(2000);
  await env.tick();

  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "发现 4 处可疑说法");
  const claims = env.pane.querySelectorAll(".vp-claim");
  assert.equal(claims.length, 4);
  // 排序：strong_contradict(30s) -> strong_contradict(90s) -> conflicting(45s) -> weak_contradict(20s)
  assert.deepEqual(
    claims.map((c) => c.querySelector(".vp-num").textContent + ":" + c.querySelector(".vp-claim-text").textContent),
    ["1:「强反驳较早说法」", "2:「强反驳较晚说法」", "3:「矛盾说法」", "4:「弱反驳说法」"],
  );
  // 第 2 条长引文默认折叠且可展开
  const qBody = claims[1].querySelector(".vp-quote-body");
  assert.equal(qBody.dataset.clamped, "1");
  const expandBtn = claims[1].querySelector('[data-role="expand-quote"]');
  assert.equal(expandBtn.textContent, "展开全文");
  expandBtn.click();
  assert.equal(qBody.dataset.clamped, "0");
  assert.equal(expandBtn.textContent, "收起");

  // 第 3 条矛盾标「不符」「相符」，非矛盾项不标
  const stanceLabels = claims[2].querySelectorAll(".vp-stance-label").map((n) => n.textContent);
  assert.deepEqual(stanceLabels, ["不符", "相符"]);
  assert.equal(claims[0].querySelectorAll(".vp-stance-label").length, 0);

  // 第 4 条无 quote 回退本地模板理由
  assert.ok(claims[3].querySelector(".vp-fallback-reason").textContent.includes("已有公开报道给出了不同内容"));
});

test("折叠区展示支持、资料不足/服务不可用、旧结果，及底部核验范围与自适应信号", async () => {
  const verifications = [
    {
      assessment_version: 1,
      assessment: "strong_contradict",
      assessment_label: "错误",
      checked_at: Date.parse("2026-12-11T08:00:00Z"),
      claim: { text: "可疑项一", kind: "number", t: 10 },
      assessment_sources: [{ title: "官网", url: "https://stats.gov.cn/a", stance: "contradict", fact_vote: true, quote: "原文不符", evidence: "web_body" }],
    },
    {
      assessment_version: 1,
      assessment: "strong_support",
      assessment_label: "正确",
      claim: { text: "支持项一", kind: "number", t: 15 },
      assessment_sources: [{ title: "统计公报全文链接", url: "https://stats.gov.cn/b", stance: "support", fact_vote: true }],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_relevant",
      claim: { text: "待补证项一", kind: "number", t: 25 },
      assessment_sources: [],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "search_unavailable",
      claim: { text: "服务故障项", kind: "number", t: 35 },
      assessment_sources: [],
    },
    {
      assessment_version: 1,
      assessment: "strong_support",
      assessment_label: "正确",
      needs_reverification: true,
      claim: { text: "旧版本结果", kind: "number", t: 45 },
      assessment_sources: [],
    },
  ];

  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: "done",
      coverage: { ratio: 0.45 },
      transcript: { subtitle_seen: true, chars: 200 },
      deferred: [
        { quote: "它很强", reason: "ambiguous_entity" },
        { quote: "地球绕太阳转", reason: "common_knowledge" },
      ],
      verifications,
      popup: null,
    },
  }));

  await env.tick();
  env.advance(2000);
  await env.tick();

  const otherFold = env.pane.querySelector('[data-role="other-fold"]');
  assert.equal(otherFold.open, false);
  assert.equal(otherFold.querySelector('[data-role="summary-other"]').textContent, "查看已核对的其他 4 处说法");

  const rows = otherFold.querySelectorAll(".vp-other-row");
  assert.deepEqual(rows.map((r) => r.querySelector(".vp-num").textContent), ["2", "3", "4", "5"]);
  assert.equal(rows[0].querySelector(".vp-other-note").querySelector("a").textContent, "统计公报全文链接");
  assert.equal(rows[1].querySelector(".vp-other-note").textContent, "已联网检索，摘要未覆盖该说法");
  assert.equal(rows[2].querySelector(".vp-other-note").textContent, "查证服务不可用");
  assert.equal(rows[3].querySelector(".vp-badge").textContent, "旧结果");
  assert.equal(rows[3].querySelector(".vp-other-note").textContent, "需重新核验");

  // 展开折叠区触发 expand_sources 自适应信号
  otherFold.toggle(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(env.storage.aiwatcher_verify_adaptive_events?.at(-1)?.kind, "expand_sources");

  // 失败项存在时同时出现「重试」按钮，点击触发 retry_failed: true
  const retryBtn = env.pane.querySelector('[data-role="verify-retry"]');
  assert.equal(retryBtn.hidden, false);
  retryBtn.click();
  await new Promise((r) => setImmediate(r));
  const startCall = env.calls.find((c) => c.msg.type === "verifyStart");
  assert.equal(startCall.msg.retry_failed, true);
  assert.equal(startCall.msg.trigger, "manual");

  // 核验范围披露观看比例、网页正文、日期和未核验句数
  const scopeFold = env.pane.querySelector('[data-role="scope-fold"]');
  assert.equal(scopeFold.open, false);
  const scopeText = scopeFold.textContent;
  assert.ok(scopeText.includes("45%"));
  assert.ok(scopeText.includes("标题、摘要及网页正文"));
  assert.ok(scopeText.includes("2026-12-11"));
  assert.ok(scopeText.includes("另有 2 句"));
});

test("主结论状态机：pending 屏蔽、manual 有结果隐藏门控、服务故障重试与字幕不再提示", async () => {
  let replyData = {
    gate: { status: "pending" },
    status: "idle",
    transcript: { subtitle_seen: false, chars: 0 },
    verifications: [],
    popup: null,
  };
  const env = mountPanel(async () => ({ ok: true, status: 200, data: replyData }));

  await env.tick();
  env.advance(2000);
  await env.tick();

  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "正在分析视频分类…");
  const btns = env.pane.querySelector(".vp-btns");
  assert.equal(btns.hidden, true);
  assert.equal(btns.children[0].disabled, true);
  const subHint = env.pane.querySelector(".vp-subhint");
  assert.equal(subHint.hidden, false);
  assert.ok(subHint.textContent.includes("开启字幕后可核对更多说法"));
  subHint.querySelector(".vp-subhint-dismiss").click();
  await new Promise((r) => setImmediate(r));
  assert.equal(env.storage.aiwatcher_verify_subhint_off, true);
  assert.equal(subHint.hidden, true);

  // 切到 manual 无结果 -> 有结果后隐藏门控提示
  replyData = {
    gate: { status: "not_applicable" },
    status: "idle",
    transcript: { subtitle_seen: true, chars: 100 },
    verifications: [],
    popup: null,
  };
  env.advance(5000);
  await env.tick();
  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "这类视频默认不自动核验");
  assert.equal(btns.children[0].textContent, "现在核验");

  replyData = {
    gate: { status: "not_applicable" },
    status: "done",
    transcript: { subtitle_seen: true, chars: 100 },
    verifications: [{
      assessment_version: 1,
      assessment: "strong_support",
      assessment_label: "正确",
      gate_override: true,
      claim: { text: "手动核对说法", kind: "number" },
      assessment_sources: [{ title: "官网", url: "https://stats.gov.cn/1", stance: "support", fact_vote: true }],
    }],
    popup: null,
  };
  env.advance(5000);
  await env.tick();
  const conclusionText = env.pane.querySelector('[data-role="verify-conclusion"]').textContent;
  assert.equal(conclusionText, "已核对 1 处说法，未发现与资料不符的内容");
  assert.ok(!env.pane.textContent.includes("这类视频默认不自动核验"));
  assert.equal(btns.children[0].textContent, "核验新内容");

  // 切到全服务不可用：主结论提示服务不可用且按钮为「重试」
  replyData = {
    gate: { status: "eligible" },
    status: "done",
    transcript: { subtitle_seen: true, chars: 100 },
    verifications: [{
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "judge_unavailable",
      claim: { text: "服务故障说法", kind: "number" },
      assessment_sources: [],
    }],
    popup: null,
  };
  env.advance(5000);
  await env.tick();
  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "查证服务暂不可用，可稍后重试");
  assert.equal(btns.children[0].textContent, "重试");
});

test("三种护航模式布局统一、不含旧筛选/进度条/白话提示，轮询保留展开态", async () => {
  const longQuote = "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十";
  const reply = {
    gate: { status: "eligible" },
    status: "done",
    policy: { mode: "guardian" },
    transcript: { subtitle_seen: true, chars: 300 },
    verifications: [
      {
        assessment_version: 1,
        assessment: "strong_contradict",
        assessment_label: "错误",
        claim: { text: "高关注可疑项", kind: "number", t: 10 },
        assessment_sources: [{ title: "官网", url: "https://stats.gov.cn/1", stance: "contradict", fact_vote: true, quote: longQuote }],
      },
      {
        assessment_version: 1,
        assessment: "undetermined",
        assessment_label: "待补证",
        assessment_reason: "no_sources",
        claim: { text: "其他待补证", kind: "number", t: 20 },
        assessment_sources: [],
      },
    ],
    popup: null,
  };
  const env = mountPanel(async () => ({ ok: true, status: 200, data: reply }), {
    storage: {
      aiwatcher_verify_adaptive_events: [
        { kind: "manual_trigger", at: 1 },
        { kind: "expand_sources", at: 2 },
        { kind: "click_source_link", at: 3 },
        { kind: "manual_trigger", at: 4 },
        { kind: "expand_sources", at: 5 },
      ],
    },
  });

  await env.tick();
  env.advance(2000);
  await env.tick();

  // guardian 模式下统一简洁布局：无 guardian-banner、无筛选 tabs、无采集进度；核验结果操作区保留「重新核验」
  assert.equal(env.pane.querySelectorAll(".vp-guardian-banner").length, 0);
  assert.equal(env.pane.querySelectorAll(".vp-tab").length, 0);
  assert.equal(env.pane.querySelector('[data-role="verify-recheck"]').textContent, "重新核验");
  assert.ok(!env.pane.textContent.includes("采集与核验进度"));

  // 展开折叠区与长引文后，再次轮询保留展开态
  const otherFold = env.pane.querySelector('[data-role="other-fold"]');
  otherFold.open = true;
  const expandBtn = env.pane.querySelector('[data-role="expand-quote"]');
  expandBtn.click();
  env.advance(5000);
  await env.tick();
  assert.equal(otherFold.open, true);
  assert.equal(env.pane.querySelector('[data-role="expand-quote"]').textContent, "收起");
});

test("待补证按原因区分文案、展示参考链接并保留展开态、顶栏汇总已检索来源数", async () => {
  const verifications = [
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "only_low_tier",
      claim: { text: "有性生殖的定义", kind: "quote", t: 10 },
      assessment_sources: [],
      assessment_related: [
        { title: "维基百科条目一", url: "https://zh.wikipedia.org/wiki/A", site: "zh.wikipedia.org" },
        { title: "百科条目二", url: "https://www.zgbk.com/ecph/words?ID=1", site: "zgbk.com" },
      ],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_sources",
      claim: { text: "没有任何结果的断言", kind: "quote", t: 20 },
      assessment_sources: [],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_relevant",
      claim: { text: "摘要没覆盖的断言", kind: "quote", t: 30 },
      assessment_sources: [{ title: "某来源", url: "https://example.com/a", fact_vote: false }],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_relevant",
      claim: { text: "空来源的断言", kind: "quote", t: 40 },
      assessment_sources: [],
    },
  ];

  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: "done",
      transcript: { subtitle_seen: true, chars: 200 },
      verifications,
      popup: null,
      policy: { mode: "standard", auto_open_assessments: [], ui: {} },
    },
  }));
  await env.tick();
  env.advance(2000);
  await env.tick();

  const fold = env.pane.querySelector('[data-role="other-fold"]');
  const rows = fold.querySelectorAll(".vp-other-row");
  const notes = rows.map((r) => r.querySelector(".vp-other-note").textContent);
  assert.deepEqual(notes, [
    "已搜到 2 条参考（权威度不足）",
    "已联网检索，未找到相关来源",
    "已查 1 条来源，摘要未覆盖该说法",
    "已联网检索，摘要未覆盖该说法",
  ]);
  // 顶栏按 URL 去重汇总来源数（2 条参考 + 1 条送判来源）
  assert.equal(env.pane.querySelector(".vp-conclusion").textContent,
    "已联网核对 4 处说法（共检索 3 条来源），暂无足够权威依据");
  // 参考链接折叠区只在有参考链接的条目下出现
  const related = rows[0].querySelector('[data-role="related-links"]');
  assert.ok(related);
  assert.equal(related.querySelector(".vp-related-summary").textContent, "参考链接（未计入判定）");
  assert.equal(rows[0].querySelectorAll(".vp-related-item").length, 2);
  assert.ok(rows[0].querySelectorAll(".vp-related-item")[0].querySelector("a"));
  assert.equal(rows[1].querySelector('[data-role="related-links"]'), null);
  // 展开状态跨轮询重绘保留
  related.open = true;
  for (const fn of related.listeners.toggle || []) fn();
  await env.tick();
  env.advance(2000);
  await env.tick();
  const again = env.pane.querySelector('[data-role="other-fold"]').querySelectorAll(".vp-other-row")[0]
    .querySelector('[data-role="related-links"]');
  assert.equal(again.open, true);
  // 点击参考链接记录自适应信号
  again.querySelectorAll(".vp-related-item")[0].querySelector("a").click();
  await new Promise((r) => setImmediate(r));
  assert.ok(env.storage.aiwatcher_verify_adaptive_events?.some((entry) => entry.kind === "click_source_link"));
});

test("同音纠错在可疑卡片与折叠条目展示固定提示，且不进入禁用词", async () => {
  const verifications = [
    {
      assessment_version: 1,
      assessment: "weak_contradict",
      assessment_label: "倾向错误",
      homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" },
      claim: { text: "穆勒吉伦越来越容易出错", kind: "causal", t: 10 },
      assessment_sources: [],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_relevant",
      homophone_correction: { original: "穆勒吉伦", corrected: "穆勒棘轮" },
      claim: { text: "穆勒吉伦是一个机制", kind: "quote", t: 20 },
      assessment_sources: [],
    },
  ];
  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: { gate: { status: "eligible" }, status: "done", transcript: { subtitle_seen: true, chars: 200 }, verifications, popup: null },
  }));
  await env.tick();
  env.advance(2000);
  await env.tick();
  const cardHint = env.pane.querySelector(".vp-claim")?.querySelector(".vp-homophone")?.textContent ?? "";
  const otherHint = env.pane.querySelector(".vp-other-row")?.querySelector(".vp-homophone")?.textContent ?? "";
  assert.equal(cardHint, "字幕写「穆勒吉伦」，按近音词「穆勒棘轮」核对");
  assert.equal(otherHint, "字幕写「穆勒吉伦」，按近音词「穆勒棘轮」核对");
  for (const word of ["虚假", "谣言", "错误", "造谣", "不实", "骗局", "欺骗"]) {
    assert.ok(!cardHint.includes(word) && !otherHint.includes(word), "提示含禁用词：" + word);
  }
});

test("首轮查询词替换在卡片与折叠条目显示固定提示", async () => {
  const verifications = [
    {
      assessment_version: 1,
      assessment: "weak_contradict",
      assessment_label: "倾向错误",
      query_corrections: [{ original: "叶绿体的机制", corrected: "叶绿体基质", kind: "homophone", verified: true }],
      claim: { text: "暗反应的场所是叶绿体的机制", kind: "event", t: 10 },
      assessment_sources: [],
    },
    {
      assessment_version: 1,
      assessment: "undetermined",
      assessment_label: "待补证",
      assessment_reason: "no_relevant",
      query_corrections: [{ original: "机制", corrected: "基质", kind: "homophone", verified: false }],
      claim: { text: "另一句机制", kind: "event", t: 20 },
      assessment_sources: [],
    },
  ];
  const env = mountPanel(async () => ({
    ok: true, status: 200,
    data: { gate: { status: "eligible" }, status: "done", transcript: { subtitle_seen: true, chars: 200 }, verifications, popup: null },
  }));
  await env.tick();
  env.advance(2000);
  await env.tick();
  const cardHint = env.pane.querySelector(".vp-claim")?.querySelector(".vp-homophone")?.textContent ?? "";
  const otherHint = env.pane.querySelector(".vp-other-row")?.querySelector(".vp-homophone")?.textContent ?? "";
  assert.equal(cardHint, "检索按「叶绿体基质」核对（字幕写「叶绿体的机制」）");
  assert.equal(otherHint, "检索词把「机制」写作「基质」，未通过同音校验");
});
