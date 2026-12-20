// 2026-12-16 审查修复（扩展侧）回归：P0-11 / P0-12 / P1-6 / P1-13 / P1-14 / P2-3。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
const CAPTURE_SRC = readFileSync(new URL("../../extension/content/capture.js", import.meta.url), "utf8");
const BACKGROUND_SRC = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");
const MANIFEST = JSON.parse(readFileSync(new URL("../../extension/manifest.json", import.meta.url), "utf8"));
const EXTRACT_HREF = pathToFileURL(fileURLToPath(new URL("../../src/adapters/bilibili/extract.js", import.meta.url))).href;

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

const BASE_REPLY = {
  gate: { status: "eligible" }, status: "done",
  transcript: { subtitle_seen: true, chars: 200 }, verifications: [], popup: null,
};
const reply = (data) => ({ ok: true, status: 200, data });

function mountPanel(mockReply, opts = {}) {
  let now = Date.parse("2026-12-16T10:00:00Z");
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
  let refreshVerify = null;
  const drawer = {
    mountVerify() {},
    setVerifyRefreshHandler(fn) { refreshVerify = fn; },
    refreshVerify: () => refreshVerify?.(),
    setVerifyCount(n) { verifyCount = n; },
    isVerifyVisible: () => opts.visible !== false,
    openVerify() {},
  };
  const progress = () => (opts.progress ? opts.progress() : { watched_s: 10, duration_s: 300, chars: 0, visibility: "visible" });
  vm.runInNewContext(PANEL_SRC, {
    document: {
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: createWithShadow,
      createTextNode: (t) => String(t),
    },
    Date: clock,
    location: new URL(opts.href || "https://www.bilibili.com/video/BV1wcxi6zEsG/"),
    URL, URLSearchParams, encodeURIComponent, queueMicrotask, Math,
    setInterval(fn) { tickFn = fn; },
    __aiWatcher: {
      getState: () => ({ paused: opts.paused === true }),
      progress,
      flushForVerify: async () => opts.flush !== false,
    },
    __aiWatcherDrawer: drawer,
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
  });
  return {
    pane, calls, storage, drawer,
    verifyCount: () => verifyCount,
    advance(ms) { now += ms; },
    async settle() { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); },
    async tick() { tickFn(); await this.settle(); },
  };
}

async function openPanel(env) {
  await env.tick();
  env.advance(2000);
  await env.tick();
}

test("P0-11 番剧页不再被当视频页轮询", async () => {
  const env = mountPanel(async () => reply({ ...BASE_REPLY }), { href: "https://www.bilibili.com/bangumi/play/ep123456" });
  await env.tick();
  env.advance(5000);
  await env.tick();
  assert.equal(env.calls.length, 0);
  const unavailable = env.pane.querySelector(".vp-unavailable");
  assert.match(unavailable.textContent, /打开 B 站视频后/);
});

test("P0-11 已 done 的视频自动触发收到 waiting 时保持 done", async () => {
  const verifications = [{
    assessment_version: 1, assessment: "strong_contradict", assessment_label: "错误",
    claim: { text: "说法一", kind: "number", t: 10 },
    assessment_sources: [{ title: "官网", url: "https://stats.gov.cn/1", stance: "contradict", fact_vote: true, quote: "原文" }],
  }];
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyStart") return reply({ status: "waiting", reason: "cooldown" });
    return reply({ ...BASE_REPLY, verifications });
  }, { progress: () => ({ watched_s: 300, duration_s: 300, chars: 300, visibility: "visible" }) });
  await openPanel(env);
  await env.settle();
  const starts = env.calls.filter((c) => c.msg.type === "verifyStart");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].msg.trigger, "auto");
  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "发现 1 处可疑说法");
  assert.equal(env.pane.querySelector('[data-role="suspicious-list"]').hidden, false);
});

test("P0-12 ASR 状态仅在与当前视频 bvid 一致时显示本视频提示", async () => {
  const mountAsr = (asr) => mountPanel(async () => reply({
    ...BASE_REPLY, transcript: { subtitle_seen: false, chars: 0 }, asr,
  }));
  const mismatch = mountAsr({ running: true, state: "running", bvid: "BV1abcdefghj" });
  await openPanel(mismatch);
  const mismatchHint = mismatch.pane.querySelector('[data-role="asr-status-hint"]');
  assert.equal(mismatchHint.hidden, true);
  assert.ok(!mismatchHint.textContent.includes("正在本机离线转写"));

  const pausedOther = mountAsr({ running: false, state: "paused_multi_audible", bvid: "BV1abcdefghj" });
  await openPanel(pausedOther);
  assert.equal(pausedOther.pane.querySelector('[data-role="asr-status-hint"]').hidden, true);

  const match = mountAsr({ running: true, state: "running", bvid: "BV1wcxi6zEsG" });
  await openPanel(match);
  const matchHint = match.pane.querySelector('[data-role="asr-status-hint"]');
  assert.equal(matchHint.hidden, false);
  assert.equal(matchHint.textContent, "正在本机离线转写视频语音…");
});

test("P1-13 无字幕且 ASR 未安装/未开启时给出桌面端开启引导", async () => {
  for (const state of ["not_installed", "disabled"]) {
    const env = mountPanel(async () => reply({
      ...BASE_REPLY, transcript: { subtitle_seen: false, chars: 0 },
      asr: { state, running: false, bvid: null, reason: "未开启本地语音增强" },
    }));
    await openPanel(env);
    const hint = env.pane.querySelector('[data-role="asr-status-hint"]');
    assert.equal(hint.hidden, false, state);
    assert.equal(hint.textContent, "无字幕时可在 AI Watcher 桌面端开启本地语音增强", state);
  }
});

test("P1-14 ASR unsupported 时提示当前浏览器不支持并附带原因", async () => {
  const env = mountPanel(async () => reply({
    ...BASE_REPLY, transcript: { subtitle_seen: false, chars: 0 },
    asr: { state: "unsupported", running: false, bvid: null, reason: "当前浏览器不在本地语音增强支持列表" },
  }));
  await openPanel(env);
  const hint = env.pane.querySelector('[data-role="asr-status-hint"]');
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, "当前浏览器不支持本地语音增强：当前浏览器不在本地语音增强支持列表");
});

test("P1-13 peek 返回 search_unavailable：显示未配置检索服务，停止轮询并可通过顶栏刷新触发 force 重新核验", async () => {
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyStart") return reply({ status: "running" });
    return reply({ gate: { status: "eligible" }, status: "search_unavailable", transcript: { subtitle_seen: true, chars: 10 }, verifications: [], popup: null });
  }, { progress: () => ({ watched_s: 300, duration_s: 300, chars: 300, visibility: "visible" }) });
  await openPanel(env);
  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "未配置检索服务");
  const peekCount = () => env.calls.filter((c) => c.msg.type === "verify").length;
  assert.equal(peekCount(), 1);
  env.advance(600000);
  await env.tick();
  env.advance(600000);
  await env.tick();
  assert.equal(peekCount(), 1);
  assert.equal(env.calls.filter((c) => c.msg.type === "verifyStart").length, 0);
  assert.equal(env.pane.querySelector('[data-role="verify-recheck"]'), null);
  await env.drawer.refreshVerify();
  await env.settle(); await env.settle();
  const start = env.calls.find((c) => c.msg.type === "verifyStart");
  assert.equal(start.msg.force, true);
  assert.equal(start.msg.trigger, "manual");
});

test("P1-13 start 返回 search_unavailable：不启动轮询并保留顶栏刷新重新核验（force）入口", async () => {
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyStart") return reply({ status: "search_unavailable" });
    return reply({ ...BASE_REPLY, status: "idle", verifications: [] });
  }, { progress: () => ({ watched_s: 0, duration_s: 300, chars: 0, visibility: "visible" }) });
  await openPanel(env);
  const primary = env.pane.querySelector(".vp-btns").children[0];
  assert.equal(primary.textContent, "现在核验");
  primary.click();
  await env.settle(); await env.settle();
  assert.equal(env.calls.filter((c) => c.msg.type === "verifyStart").length, 1);
  assert.equal(env.pane.querySelector('[data-role="verify-conclusion"]').textContent, "未配置检索服务");
  env.advance(600000);
  await env.tick();
  assert.equal(env.calls.filter((c) => c.msg.type === "verify").length, 1);
  assert.equal(env.pane.querySelector('[data-role="verify-recheck"]'), null);
  await env.drawer.refreshVerify();
  await env.settle(); await env.settle();
  const starts = env.calls.filter((c) => c.msg.type === "verifyStart");
  assert.equal(starts.length, 2);
  assert.equal(starts[1].msg.force, true);
});

test("P1-13 核验页右上角刷新回调发送 force: true", async () => {
  const verifications = [{
    assessment_version: 1, assessment: "weak_support", assessment_label: "倾向正确",
    claim: { text: "有来源说法", kind: "event", t: 5 }, assessment_sources: [],
  }];
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyStart") return reply({ status: "running" });
    return reply({ ...BASE_REPLY, verifications });
  }, { progress: () => ({ watched_s: 0, duration_s: 300, chars: 0, visibility: "visible" }) });
  await openPanel(env);
  assert.equal(env.pane.querySelector('[data-role="verify-recheck"]'), null);
  await env.drawer.refreshVerify();
  await env.settle(); await env.settle();
  const start = env.calls.find((c) => c.msg.type === "verifyStart");
  assert.equal(start.msg.force, true);
  assert.equal(start.msg.trigger, "manual");
});

test("P1-13 正确/待补证卡片也提供「判错了」反馈入口并复用提交机制", async () => {
  const verifications = [
    { assessment_version: 1, assessment: "strong_support", assessment_label: "正确", claim: { text: "有资料支持的说法", kind: "event", t: 12 }, assessment_sources: [] },
    { assessment_version: 1, assessment: "undetermined", assessment_label: "待补证", assessment_reason: "no_sources", claim: { text: "资料不足的说法", kind: "event", t: 18 }, assessment_sources: [] },
  ];
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyFeedback") return reply({ ok: true });
    return reply({ ...BASE_REPLY, verifications });
  });
  await openPanel(env);
  const fold = env.pane.querySelector('[data-role="other-fold"]');
  const triggers = fold.querySelectorAll('[data-role="feedback-open"]');
  assert.equal(triggers.length, 2);
  assert.equal(triggers[0].textContent, "判错了");
  triggers[1].click();
  await env.settle();
  assert.ok(fold.querySelector('[data-role="feedback-form"]'));
  fold.querySelector('[data-role="feedback-submit"]').click();
  await env.settle(); await env.settle();
  const fb = env.calls.find((c) => c.msg.type === "verifyFeedback");
  assert.ok(fb);
  assert.equal(fb.msg.kind, "wrong");
  assert.equal(fb.msg.claim_text, "资料不足的说法");
  assert.equal(fold.querySelector('[data-role="feedback-status"]').textContent, "已在本机标记存疑，后续不再自动提醒这条。");
});

// ---- capture.js：心跳、part_key、选择器兜底 ----
async function bootCapture({ href = "https://www.bilibili.com/video/BV1wcxi6zEsG/", queryAll }) {
  const timers = [];
  const sent = [];
  const warnings = [];
  let nowMs = 1_700_000_000_000;
  const location = { href };
  const document = {
    title: "测试视频_哔哩哔哩_bilibili", location, documentElement: {}, visibilityState: "visible",
    querySelectorAll: queryAll,
    querySelector() { return null; },
  };
  const g = {
    chrome: {
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
      runtime: { getURL: () => EXTRACT_HREF, sendMessage: async (msg) => { sent.push(msg); return { ok: true }; } },
    },
    document, location,
    crypto: { randomUUID: () => "sess-1" },
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    console: { ...console, warn: (...a) => warnings.push(a.join(" ")) },
    Date: { now: () => nowMs },
    URL, URLSearchParams, encodeURIComponent,
    globalThis: null,
  };
  g.globalThis = g;
  new Function(...Object.keys(g), CAPTURE_SRC)(...Object.values(g));
  await new Promise((r) => setTimeout(r, 50));
  return {
    sent, warnings,
    advance(ms) { nowMs += ms; },
    tick() { timers.find((t) => t.ms === 1000).fn(); },
    playbackStates: () => sent.filter((m) => m.type === "playbackState").map((m) => m.body),
  };
}
const VIDEO_STUB = () => ({ currentTime: 10, duration: 300, paused: false, muted: false, playbackRate: 1, clientWidth: 800, clientHeight: 450 });

test("P0-12 播放心跳统一 1000ms 并显式上报 part_key", async () => {
  const video = VIDEO_STUB();
  const env = await bootCapture({
    href: "https://www.bilibili.com/video/BV1wcxi6zEsG/?p=2",
    queryAll: (sel) => (sel.includes("bilibili-player") ? [video] : []),
  });
  env.tick();
  const first = env.playbackStates().length;
  assert.ok(first >= 1);
  env.advance(500);
  env.tick();
  assert.equal(env.playbackStates().length, first);
  env.advance(500);
  env.tick();
  assert.equal(env.playbackStates().length, first + 1);
  const body = env.playbackStates().at(-1);
  assert.equal(body.bvid, "BV1wcxi6zEsG");
  assert.equal(body.part_key, "https://www.bilibili.com/video/BV1wcxi6zEsG/?p=2");
  assert.equal(body.current_time, 10);
});

test("P2-3 固定选择器失效时回退通用 video，并只告警一次未找到播放器", async () => {
  const video = VIDEO_STUB();
  const queried = [];
  const fallback = await bootCapture({
    queryAll: (sel) => { queried.push(sel); return sel === "video" ? [video] : []; },
  });
  fallback.tick();
  const state = fallback.playbackStates().at(-1);
  assert.ok(state);
  assert.equal(state.current_time, 10);
  assert.ok(queried.includes("video"));
  assert.equal(fallback.warnings.filter((w) => w.includes("未找到 B 站播放器 video 元素")).length, 0);

  const empty = await bootCapture({ queryAll: () => [] });
  empty.tick(); empty.tick(); empty.advance(5000); empty.tick();
  assert.equal(empty.warnings.filter((w) => w.includes("未找到 B 站播放器 video 元素")).length, 1);
});

// ---- background.js：audible 标签过滤与 tabs 权限 ----
function bootBackground({ audibleTabs }) {
  let nowMs = 1_700_000_000_000;
  let listener;
  const stored = {};
  const chrome = {
    tabs: { query: async (q) => (q.audible ? audibleTabs : []), onRemoved: { addListener() {} } },
    storage: {
      local: {
        get: async (key) => (key in stored ? { [key]: structuredClone(stored[key]) } : {}),
        set: async (patch) => { Object.assign(stored, structuredClone(patch)); },
      },
      session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { onMessage: { addListener(fn) { listener = fn; } } },
  };
  vm.runInNewContext(BACKGROUND_SRC, {
    chrome,
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ ok: true }) }),
    console: { warn() {}, log() {}, error() {} },
    crypto: { randomUUID: () => "id" },
    URL, URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, structuredClone,
    Date: class extends Date { static now() { return nowMs; } },
  });
  return {
    send: (message, sender) => new Promise((resolve) => listener(message, sender, resolve)),
    advance(ms) { nowMs += ms; },
  };
}

test("P1-6 申请 tabs 权限；url 缺失的发声标签与无 sender.url 的消息不再当作 B 站", async () => {
  assert.ok(Array.isArray(MANIFEST.permissions) && MANIFEST.permissions.includes("tabs"));
  const tickMsg = { type: "browseReminderTick", limit_minutes: 30, visible: true, focused: false, playing: false };

  // 发声标签但读不到 url：不算 B 站
  const noUrl = bootBackground({ audibleTabs: [{ id: 1, url: undefined, audible: true }, { id: 2, audible: true }] });
  const otherSender = { url: "https://example.org/page", tab: { id: 9, active: true } };
  await noUrl.send(tickMsg, otherSender);
  noUrl.advance(60000);
  let res = await noUrl.send(tickMsg, otherSender);
  assert.equal(res.data.accumulatedMs, 0);

  // sender.url 缺失：不推断为 B 站
  const blankSender = bootBackground({ audibleTabs: [] });
  await blankSender.send({ ...tickMsg, focused: true }, { tab: { id: 3, active: true } });
  blankSender.advance(60000);
  res = await blankSender.send({ ...tickMsg, focused: true }, { tab: { id: 3, active: true } });
  assert.equal(res.data.accumulatedMs, 0);

  // B 站发声标签正常计入
  const bili = bootBackground({ audibleTabs: [{ id: 4, url: "https://www.bilibili.com/video/BV1wcxi6zEsG/", audible: true }] });
  await bili.send(tickMsg, otherSender);
  bili.advance(60000);
  res = await bili.send(tickMsg, otherSender);
  assert.equal(res.data.accumulatedMs, 60000);
  assert.equal(res.data.elapsedMinutes, 1);
});

