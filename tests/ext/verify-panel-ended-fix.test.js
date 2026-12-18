// 收尾核验调度修复：服务端确认才锁定；结束后 return 防止同 tick 重入普通 auto；待办与本地 ASR 尾部可触发。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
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
  let now = Date.parse("2026-12-18T10:00:00Z");
  let tickFn = null;
  const createEl = makeDom();
  const pane = createEl("div");
  pane._isRoot = true;
  const shadow = { activeElement: null, querySelector: (s) => (s === '[data-role="verifyPane"]' ? pane : null), appendChild() {} };
  const createWithShadow = (tag) => { const node = createEl(tag); node._shadow = shadow; return node; };
  const clock = class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
  const calls = [];
  const progress = () => (opts.progress ? opts.progress(now) : { watched_s: 300, duration_s: 300, chars: 300, visibility: "visible" });
  let flushCount = 0;
  vm.runInNewContext(PANEL_SRC, {
    document: { getElementById: () => ({ shadowRoot: shadow }), createElement: createWithShadow, createTextNode: (t) => String(t) },
    Date: clock,
    location: new URL("https://www.bilibili.com/video/BV1wcxi6zEsG/"),
    URL, URLSearchParams, encodeURIComponent, queueMicrotask, Math, setInterval(fn) { tickFn = fn; },
    __aiWatcher: { getState: () => ({ paused: false }), progress, flushForVerify: async () => (opts.flush ? opts.flush((flushCount += 1)) : true) },
    __aiWatcherDrawer: { mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false, openVerify() {} },
    chrome: { runtime: { sendMessage: async (msg) => { calls.push({ at: now, msg }); return mockReply(msg, calls.length); } },
      storage: { local: { async get() { return {}; }, async set() {} } } },
  });
  return { calls, advance(ms) { now += ms; }, flushCalls: () => flushCount,
    async settle() { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); },
    async tick() { tickFn(); await this.settle(); },
    starts() { return calls.filter((c) => c.msg.type === "verifyStart"); } };
}
async function openPanel(env) { await env.tick(); env.advance(2000); await env.tick(); }

const ENDED = { watched_s: 300, duration_s: 300, chars: 300, visibility: "visible", ended: true, ended_at: 1 };

test("ended 触发后同 tick 不再重入普通 auto（需 return）", async () => {
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "done" }) : reply(BASE_REPLY)), { progress: () => ENDED });
  await openPanel(env);
  const starts = env.starts();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].msg.trigger, "auto");
  assert.equal(starts[0].msg.ended, true);
});

test("flush 失败不锁定 endAutoTriggered，恢复后下一 tick 可重试", async () => {
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(BASE_REPLY)), {
    progress: () => ENDED,
    flush: (n) => n > 1,
  });
  await openPanel(env);
  assert.equal(env.starts().length, 0, "首次 flush 失败未发送");
  env.advance(1000); await env.tick();
  const starts = env.starts();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].msg.ended, true);
  assert.equal(env.flushCalls(), 2);
  env.advance(5000); await env.tick();
  assert.equal(env.starts().length, 1, "服务端确认后只触发一次");
});

test("服务端 pending_count > 0 时即使无新字幕也触发收尾", async () => {
  const done = { ...BASE_REPLY, pending_count: 1, pending_chars: 0, last_round: { received_chars: 300 } };
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(done)), {
    progress: () => ({ ...ENDED, chars: 300, pending_segments: 0 }),
  });
  await openPanel(env);
  assert.equal(env.starts().length, 1);
  assert.equal(env.starts()[0].msg.ended, true);
});

test("本地 pending_segments 有新 ASR 转写时触发收尾（不依赖旧 peek 快照）", async () => {
  const done = { ...BASE_REPLY, pending_count: 0, pending_chars: 0, last_round: { received_chars: 300 } };
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(done)), {
    progress: () => ({ ...ENDED, chars: 300, pending_segments: 1 }),
  });
  await openPanel(env);
  assert.equal(env.starts().length, 1);
  assert.equal(env.starts()[0].msg.ended, true);
});

test("endAutoTriggered 受 auto_daily_limit 约束，超限不触发", async () => {
  const done = { ...BASE_REPLY, auto_runs_24h: 6, pending_count: 0, pending_chars: 0, last_round: { received_chars: 0 } };
  const env = mountPanel((msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(done)), { progress: () => ENDED });
  await openPanel(env);
  assert.equal(env.starts().length, 0);
});