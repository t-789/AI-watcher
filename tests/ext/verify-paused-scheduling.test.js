// 暂停播放时不应继续定时自动核验（2026-12-20 用户报障）：
// watched_s 是累计前台媒体秒，暂停后不回落；客户端必须再用「当前正在播放」节流普通自动轮次。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PANEL_SRC = readFileSync(join(ROOT, "extension/content/verify-panel.js"), "utf8");
const CAPTURE_SRC = readFileSync(join(ROOT, "extension/content/capture.js"), "utf8");
const EXTRACT_URL = pathToFileURL(join(ROOT, "src/adapters/bilibili/extract.js")).href;
const BASE_REPLY = { gate: { status: "eligible" }, status: "done", transcript: { subtitle_seen: true, chars: 300, has_asr: false }, verifications: [], popup: null };
const reply = (data) => ({ ok: true, status: 200, data });

function makeDom() {
  const createEl = (tag) => {
    const el = {
      tagName: String(tag || "div").toUpperCase(), className: "", dataset: {}, style: {}, hidden: false, disabled: false, open: false,
      type: "", href: "", target: "", rel: "", title: "", children: [], childNodes: [], parentNode: null, _text: "", attributes: {}, listeners: {},
      get isConnected() { let p = this; while (p.parentNode) p = p.parentNode; return p._isRoot === true; },
      get firstChild() { return this.children[0] ?? null; },
      get nextSibling() { if (!this.parentNode) return null; const idx = this.parentNode.children.indexOf(this); return idx >= 0 ? (this.parentNode.children[idx + 1] ?? null) : null; },
      get textContent() { if (this.childNodes.length) return this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); return this._text; },
      set textContent(v) { this._text = String(v ?? ""); for (const c of this.children) c.parentNode = null; this.children = []; this.childNodes = []; },
      append(...nodes) { for (const n of nodes) { this.childNodes.push(n); if (n && typeof n === "object") { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.children.push(n); } } },
      appendChild(n) { this.append(n); return n; },
      replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this.childNodes = []; this.append(...nodes); },
      removeChild(n) { this.children = this.children.filter((c) => c !== n); this.childNodes = this.childNodes.filter((c) => c !== n); if (n && typeof n === "object") n.parentNode = null; },
      insertBefore(node, ref) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; if (!ref) { this.children.push(node); this.childNodes.push(node); return node; } const ci = this.children.indexOf(ref); const ni = this.childNodes.indexOf(ref); if (ci >= 0) this.children.splice(ci, 0, node); else this.children.push(node); if (ni >= 0) this.childNodes.splice(ni, 0, node); else this.childNodes.push(node); return node; },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      replaceWith(next) { if (!this.parentNode) return; const p = this.parentNode; p.insertBefore(next, this); p.removeChild(this); },
      contains(other) { if (other === this) return true; return this.children.some((c) => c.contains?.(other)); },
      focus() { if (el._shadow) el._shadow.activeElement = this; },
      getBoundingClientRect() { return { top: 0, bottom: 10 }; },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      click() { if (this.disabled) return; for (const fn of this.listeners.click || []) fn(); },
      toggle(val) { this.open = typeof val === "boolean" ? val : !this.open; for (const fn of this.listeners.toggle || []) fn(); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
      querySelectorAll(sel) {
        const out = [];
        const match = (n) => {
          if (!n || typeof n !== "object") return false;
          if (sel.startsWith("[data-role=")) return n.dataset?.role === sel.slice(12, -2);
          if (sel.startsWith(".")) return String(n.className || "").split(/\s+/).includes(sel.slice(1));
          if (sel === "details" || sel === "details[open]") return n.tagName === "DETAILS" && (sel !== "details[open]" || n.open);
          return n.tagName === sel.toUpperCase();
        };
        const walk = (n) => { for (const c of n.children || []) { if (match(c)) out.push(c); walk(c); } };
        walk(this);
        return out;
      },
    };
    return el;
  };
  return createEl;
}

function mountPanel(mockReply, opts = {}) {
  let now = Date.parse("2026-12-20T03:00:00Z");
  let tickFn = null;
  const createEl = makeDom();
  const pane = createEl("div");
  pane._isRoot = true;
  const shadow = { activeElement: null, querySelector: (s) => (s === '[data-role="verifyPane"]' ? pane : null), appendChild() {} };
  const createWithShadow = (tag) => { const node = createEl(tag); node._shadow = shadow; return node; };
  const clock = class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
  const calls = [];
  const progress = () => (opts.progress ? opts.progress(now) : { watched_s: 300, duration_s: 300, chars: 300, visibility: "visible", playing: true });
  vm.runInNewContext(PANEL_SRC, {
    document: { getElementById: () => ({ shadowRoot: shadow }), createElement: createWithShadow, createTextNode: (t) => String(t), addEventListener() {} },
    Date: clock,
    location: new URL(opts.href || "https://www.bilibili.com/video/BV1wcxi6zEsG/"),
    URL, URLSearchParams, encodeURIComponent, queueMicrotask, Math, setInterval(fn) { tickFn = fn; },
    __aiWatcher: { getState: () => ({ paused: false }), progress, flushForVerify: async () => true },
    __aiWatcherDrawer: { mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false, openVerify() {} },
    chrome: { runtime: { sendMessage: async (msg) => { calls.push({ at: now, msg }); return mockReply(msg, calls.length); } },
      storage: { local: { async get() { return {}; }, async set() {} }, onChanged: { addListener() {} } } },
  });
  return { calls, pane, advance(ms) { now += ms; },
    async settle() { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); },
    async tick() { tickFn(); await this.settle(); },
    starts() { return calls.filter((c) => c.msg.type === "verifyStart"); } };
}

async function openPanel(env) { await env.tick(); env.advance(2000); await env.tick(); }

const PENDING_REPLY = { ...BASE_REPLY, last_round: { received_chars: 100 }, pending_chars: 500, pending_count: 1, auto_runs_24h: 1 };

test("暂停播放后：累计时长与新增字幕已够，也不再发送普通自动核验", async () => {
  let playing = false;
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(PENDING_REPLY)), {
    progress: () => ({ watched_s: 300, duration_s: 300, chars: 600, visibility: "visible", playing }),
  });
  await openPanel(env);
  assert.equal(env.starts().length, 0, "暂停时首次进页不应自动核验");
  for (let i = 0; i < 6; i += 1) { env.advance(60000); await env.tick(); }
  assert.equal(env.starts().length, 0, "暂停期间跨过多个冷却周期也不应自动核验");
  playing = true;
  env.advance(1000); await env.tick();
  assert.equal(env.starts().length, 1, "恢复播放后按原规则触发");
  assert.equal(env.starts()[0].msg.trigger, "auto");
});

test("暂停时仍是原样（playing=true）会触发普通自动核验：排除测试空过", async () => {
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(PENDING_REPLY)), {
    progress: () => ({ watched_s: 300, duration_s: 300, chars: 600, visibility: "visible", playing: true }),
  });
  await openPanel(env);
  assert.equal(env.starts().length, 1);
});

test("播放结束收尾（ended）不受普通自动轮次暂停限制", async () => {
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply({ ...PENDING_REPLY, status: "done", pending_count: 0 })), {
    progress: () => ({ watched_s: 300, duration_s: 300, chars: 600, visibility: "visible", playing: false, ended: true, ended_at: 1 }),
  });
  await openPanel(env);
  const starts = env.starts();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].msg.trigger, "auto");
  assert.equal(starts[0].msg.ended, true);
});

async function bootCapture() {
  const timers = [];
  let nowMs = 1_700_000_000_000;
  const video = { currentTime: 0, duration: 300, paused: false, clientWidth: 800, clientHeight: 450, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } };
  const location = { href: "https://www.bilibili.com/video/BV1wcxi6zEsG/" };
  const document = { title: "测试视频_哔哩哔哩_bilibili", location, documentElement: {}, visibilityState: "visible",
    querySelectorAll(selector) {
      if (selector === "#bilibili-player video, .bpx-player-container video, .bilibili-player-video video") return [video];
      return [];
    }, querySelector() { return null; } };
  const g = {
    chrome: { storage: { local: { get: async () => ({ aiwatcher_paused: false }) }, onChanged: { addListener() {} } },
      runtime: { getURL: () => EXTRACT_URL, sendMessage: async () => ({ ok: true }) } },
    document, location, crypto: { randomUUID: () => "sess-" + Math.random().toString(16).slice(2) },
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    console, Date: { now: () => nowMs }, URL, globalThis: null,
  };
  g.globalThis = g;
  new Function(...Object.keys(g), CAPTURE_SRC)(...Object.values(g));
  await new Promise((r) => setTimeout(r, 50));
  return { video, api: g.__aiWatcher, step(sec = 1) { for (let i = 0; i < sec; i += 1) { nowMs += 1000; if (!video.paused) video.currentTime += 1; for (const t of timers.filter((x) => x.ms === 1000)) t.fn(); } } };
}

test("capture.progress() 上报当前是否正在播放", async () => {
  const h = await bootCapture();
  h.step(2);
  assert.equal(h.api.progress().playing, true, "播放中 playing=true");
  h.video.paused = true;
  h.step(2);
  assert.equal(h.api.progress().playing, false, "暂停后 playing=false");
  h.video.paused = false;
  h.video.currentTime = 300;
  h.video.ended = true;
  assert.equal(h.api.progress().playing, false, "播完（ended）不再算播放中");
});
