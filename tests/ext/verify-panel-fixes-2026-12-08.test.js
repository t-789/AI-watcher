// 2026-12-08 事实核验浮层回归测试（VM 驱动真实 extension/content/verify-panel.js，离线确定性）。
// 覆盖：pending 状态拆分与提前展示未开字幕提示、阶梯退避与超时保留、running/idle 轮询节奏、release_mismatch 来源卡去重。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");

function createFakeEl(tag) {
  return {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    dataset: {},
    hidden: false,
    disabled: false,
    open: false,
    children: [],
    childNodes: [],
    _text: "",
    attributes: {},
    listeners: {},
    get firstChild() { return this.children[0] ?? null; },
    get nextSibling() { return null; },
    get textContent() {
      if (this.childNodes.length) {
        return this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
      }
      return this._text;
    },
    set textContent(v) {
      this._text = String(v ?? "");
      this.children = [];
      this.childNodes = [];
    },
    append(...nodes) {
      for (const n of nodes) {
        this.childNodes.push(n);
        if (n && typeof n === "object") this.children.push(n);
      }
    },
    appendChild(n) {
      this.append(n);
      return n;
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.childNodes = [];
      this.append(...nodes);
    },
    insertBefore(node) {
      if (!this.children.includes(node)) this.append(node);
      return node;
    },
    remove() {},
    replaceWith() {},
    contains() { return false; },
    getBoundingClientRect() { return { top: 0, bottom: 10 }; },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    click() {
      for (const fn of this.listeners.click || []) fn();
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
        return false;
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
}

function mountPanel(mockReply) {
  let now = Date.parse("2026-12-08T10:00:00Z");
  let tickFn = null;
  const pane = createFakeEl("div");
  const shadow = {
    activeElement: null,
    querySelector: (s) => (s === '[data-role="verifyPane"]' ? pane : null),
    appendChild() {},
  };
  const clock = class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const calls = [];
  vm.runInNewContext(PANEL_SRC, {
    document: {
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: createFakeEl,
      createTextNode: (t) => String(t),
    },
    Date: clock,
    location: new URL("https://www.bilibili.com/video/BV1test/"),
    URL,
    URLSearchParams,
    encodeURIComponent,
    queueMicrotask,
    setInterval(fn) { tickFn = fn; },
    __aiWatcher: {
      getState: () => ({ paused: false }),
      progress: () => ({ watched_s: 12, duration_s: 300, chars: 0, visibility: "visible" }),
      flushForVerify: async () => true,
    },
    __aiWatcherDrawer: {
      mountVerify() {},
      setVerifyCount() {},
      isVerifyVisible: () => true,
      openVerify() {},
    },
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          calls.push({ at: now, msg });
          return mockReply(msg, calls.length);
        },
      },
      storage: { local: { get: async () => ({}), set: async () => {} } },
    },
  }, { filename: "verify-panel.js" });

  return {
    pane,
    calls,
    advance(ms) { now += ms; },
    async tick() {
      tickFn();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("pending 状态：不隐藏 verify-facts，立即显示未开字幕提示与分类说明，屏蔽手动触发，并按阶梯退避", async () => {
  const env = mountPanel(async (msg) => {
    if (msg.type === "verify") {
      return {
        ok: true,
        status: 200,
        data: {
          gate: { status: "pending" },
          status: "idle",
          transcript: { subtitle_seen: false, chars: 0 },
          verifications: [],
          popup: null,
        },
      };
    }
    return { ok: true, status: 200, data: {} };
  });

  await env.tick(); // 初始 probe
  const facts = env.pane.querySelector('[data-role="verify-facts"]');
  assert.equal(facts.hidden, true, "未收到 200 前（probe）仍隐藏 facts");

  env.advance(2000);
  await env.tick(); // 第 1 次 peek 收到 pending
  assert.equal(env.calls.length, 1);
  assert.equal(facts.hidden, false, "收到 pending 后不再隐藏 verify-facts");
  const statusEl = env.pane.querySelector('[data-role="verify-status"]');
  assert.equal(statusEl.textContent, "已收到视频信息，正在完成内容分类，稍后自动判断是否核验。");
  const subHint = env.pane.querySelectorAll(".vp-hint").find((el) => el.textContent.includes("开启字幕后可以核对视频里的说法"));
  assert.ok(subHint && subHint.hidden === false, "pending 下应立即显示未开字幕提示");

  const controls = env.pane.querySelector(".vp-controls");
  const actions = controls.querySelector(".vp-btns");
  assert.equal(actions.hidden, true, "pending 期间隐藏手动操作按钮组");
  const primaryBtn = actions.children[0];
  assert.equal(primaryBtn.disabled, true);
  primaryBtn.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(env.calls.some((c) => c.msg.type === "verifyStart"), false, "pending 期间点击不得发起 verifyStart");

  // 验证前 6 次阶梯退避：2000, 3000, 4000, 6000, 8000, 10000
  for (const [idx, expectedDelay] of [2000, 3000, 4000, 6000, 8000, 10000].entries()) {
    const before = env.calls.length;
    env.advance(expectedDelay - 500);
    await env.tick();
    assert.equal(env.calls.length, before, `第 ${idx + 1} 次退避在 ${expectedDelay - 500}ms 时不应提前请求`);
    env.advance(500);
    await env.tick();
    assert.equal(env.calls.length, before + 1, `第 ${idx + 1} 次退避应在 ${expectedDelay}ms 时触发`);
  }

  // 继续消耗到超过 15 次后，仍不隐藏 verify-facts，保留 subHint 并切换较长等待提示
  for (let i = 0; i < 10; i += 1) {
    env.advance(10000);
    await env.tick();
  }
  assert.equal(facts.hidden, false, "pending 超过 15 次后不得隐藏整个 facts 面板");
  assert.equal(subHint.hidden, false, "pending 超过 15 次后仍保留未开字幕提示");
  assert.equal(statusEl.textContent, "视频分类等待时间较长，仍在后台处理，可稍后查看。");
});

test("轮询节奏：running 态按 2000ms 轮询，idle/done 态保持 5000ms", async () => {
  let serverStatus = "running";
  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: serverStatus,
      transcript: { subtitle_seen: true, chars: 200 },
      verifications: [],
      popup: null,
    },
  }));

  await env.tick();
  env.advance(2000);
  await env.tick(); // 第 1 次 peek 收到 running
  assert.equal(env.calls.length, 1);

  env.advance(1500);
  await env.tick();
  assert.equal(env.calls.length, 1);
  env.advance(500);
  await env.tick(); // 2000ms 触发第 2 次 peek
  assert.equal(env.calls.length, 2, "running 态应按 2000ms 轮询");

  // 切回 done 后恢复 5000ms 间隔
  serverStatus = "done";
  env.advance(2000);
  await env.tick(); // 第 3 次 peek 收到 done
  assert.equal(env.calls.length, 3);
  env.advance(4500);
  await env.tick();
  assert.equal(env.calls.length, 3, "done 态在 4500ms 时不应轮询");
  env.advance(500);
  await env.tick();
  assert.equal(env.calls.length, 4, "done 态应在 5000ms 轮询");
});

test("release_mismatch 来源卡：归入对象或条件对不上、不错报缺证据且不重复堆叠排除说明", async () => {
  const env = mountPanel(async () => ({
    ok: true,
    status: 200,
    data: {
      gate: { status: "eligible" },
      status: "done",
      transcript: { subtitle_seen: true, chars: 500 },
      popup: null,
      verifications: [{
        assessment_version: 1,
        assessment: "undetermined",
        assessment_label: "待补证",
        assessment_basis: "已有来源的统计数值存在小幅差异，可能属不同发布口径或修订批次，暂时无法判断。",
        verdict: "undetermined",
        claim: {
          text: "2023年全国结婚登记对数是768.2万 对比上一年增加了84.7万",
          kind: "number",
          t: 128,
          context: { entity: "结婚登记对数", qualifiers: ["2023年"] },
        },
        assessment_sources: [{
          title: "中国网：2023年结婚登记768.0万对",
          url: "https://china.com.cn/a",
          site: "china.com.cn",
          stance: "contradict",
          diff: "number",
          fact_vote: false,
          fact_exclusion: "release_mismatch",
          scope: { matched: ["2023年"], mismatched: [], unknown: ["结婚登记对数", "768.2万"] },
          quote: "2023年全国结婚登记数为768.0万对，同比增加84.5万对。",
        }],
        assessment_related: [],
      }],
    },
  }));

  await env.tick();
  env.advance(2000);
  await env.tick();
  const text = env.pane.textContent;
  assert.ok(text.includes("对象或条件对不上"), "release_mismatch 来源应归入「对象或条件对不上」");
  assert.ok(text.includes("材料与这句数值仅存在小幅差异，可能属不同发布批次"), "应显示 release_mismatch 判据句");
  assert.ok(!text.includes("材料缺少这项条件/数值"), "不得再误报为「材料缺少这项条件/数值」");
  assert.ok(!text.includes("统计数值仅存在小幅差异，可能属不同发布口径或修订批次，未直接计入"), "已展示 why 时不得重复渲染排除说明");
});
