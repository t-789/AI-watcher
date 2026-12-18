// 视频结束收尾的扩展侧调度（设计 §E1/E2）：waiting 不扣 autoRuns、短退避、running 才计数、ended 收尾触发。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PANEL_SRC = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
const BACKGROUND_SRC = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");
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
  vm.runInNewContext(PANEL_SRC, {
    document: { getElementById: () => ({ shadowRoot: shadow }), createElement: createWithShadow, createTextNode: (t) => String(t) },
    Date: clock,
    location: new URL(opts.href || "https://www.bilibili.com/video/BV1wcxi6zEsG/"),
    URL, URLSearchParams, encodeURIComponent, queueMicrotask, Math, setInterval(fn) { tickFn = fn; },
    __aiWatcher: { getState: () => ({ paused: false }), progress, flushForVerify: async () => true },
    __aiWatcherDrawer: { mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false, openVerify() {} },
    chrome: { runtime: { sendMessage: async (msg) => { calls.push({ at: now, msg }); return mockReply(msg, calls.length); } },
      storage: { local: { async get() { return {}; }, async set() {} } } },
  });
  return { calls, pane, advance(ms) { now += ms; },
    async settle() { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); },
    async tick() { tickFn(); await this.settle(); },
    starts() { return calls.filter((c) => c.msg.type === "verifyStart"); } };
}
async function openPanel(env) { await env.tick(); env.advance(2000); await env.tick(); }

test("background 只在自动轮次转发 ended 信号", () => {
  assert.match(BACKGROUND_SRC, /if \(body\.trigger === "auto" && msg\.ended === true\) body\.ended = true;/);
});

test("waiting(cooldown) 不扣 autoRuns：短退避 3000ms 可连续重试，不会被 6 次上限锁死", async () => {
  const env = mountPanel(async (msg) => (msg.type === "verifyStart" ? reply({ status: "waiting", reason: "cooldown" }) : reply(BASE_REPLY)));
  await openPanel(env);
  assert.equal(env.starts().length, 1);
  // 立即再 tick：冷却退避未到，不重复发送
  await env.tick();
  assert.equal(env.starts().length, 1);
  // 8 次 waiting 重试仍可触发：说明 autoRuns 没有被 waiting 扣掉
  for (let i = 0; i < 8; i += 1) { env.advance(3000); await env.tick(); }
  const starts = env.starts();
  assert.equal(starts.length, 9);
  for (let i = 1; i < starts.length; i += 1) assert.equal(starts[i].at - starts[i - 1].at, 3000, "cooldown waiting 短退避 3000ms，而非整轮 60s");
});

test("waiting(need_new_text) 退避 5000ms", async () => {
  const env = mountPanel(async (msg) => (msg.type === "verifyStart" ? reply({ status: "waiting", reason: "need_new_text" }) : reply({ ...BASE_REPLY, last_round: { received_chars: 0 } })));
  await openPanel(env);
  assert.equal(env.starts().length, 1);
  env.advance(3000); await env.tick();
  assert.equal(env.starts().length, 1, "need_new_text 退避未满 5000ms 不重试");
  env.advance(2000); await env.tick();
  assert.equal(env.starts().length, 2);
});

test("只有 running 才计一次自动轮次且受 6 次/日上限约束", async () => {
  const env = mountPanel(async (msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(BASE_REPLY)));
  await openPanel(env);
  assert.equal(env.starts().length, 1);
  for (let i = 0; i < 8; i += 1) { env.advance(60000); await env.tick(); }
  assert.equal(env.starts().length, 6, "running 每次 +1，但达到 auto_daily_limit=6 后不再自动触发");
});

test("ended=true 触发收尾轮次（payload 带 ended），每个视频生命周期只触发一次", async () => {
  const env = mountPanel(async (msg) => (msg.type === "verifyStart" ? reply({ status: "running" }) : reply(BASE_REPLY)), {
    progress: () => ({ watched_s: 300, duration_s: 300, chars: 300, visibility: "visible", ended: true, ended_at: 1 }),
  });
  await openPanel(env);
  const starts = env.starts();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].msg.trigger, "auto");
  assert.equal(starts[0].msg.ended, true);
  env.advance(70000); await env.tick();
  assert.equal(env.starts().filter((c) => c.msg.ended === true).length, 1, "收尾自动核验至多一次");
});

test("ASR 尾段容忍 2 秒落库缓冲；running 中等到本轮结束后再评估", async () => {
  const ENDED_AT = Date.parse("2026-12-18T10:00:01Z");
  let pollCount = 0;
  const env = mountPanel(async (msg) => {
    if (msg.type === "verifyStart") return reply({ status: "running" });
    pollCount += 1;
    if (pollCount === 1) return reply({ ...BASE_REPLY, status: "running", transcript: { chars: 300, has_asr: true } });
    return reply({ ...BASE_REPLY, status: "done", transcript: { chars: 300, has_asr: true } });
  }, { progress: () => ({ watched_s: 300, duration_s: 300, chars: 300, visibility: "visible", ended: true, ended_at: ENDED_AT }) });
  await openPanel(env); // now = T0 + 2000，距 endedAt 1000ms；peek 返回 running
  assert.equal(env.starts().length, 0, "running 中不触发，且 ASR 2 秒缓冲未满");
  env.advance(1000); await env.tick();
  assert.equal(env.starts().length, 0, "仍在 running 中（未到下一次轮询）");
  env.advance(1000); await env.tick(); // now = T0 + 4000，peek 返回 done，距 endedAt 3000ms
  assert.equal(env.starts().length, 1, "buffer 满 2000ms 且本轮结束后触发收尾");
  assert.equal(env.starts()[0].msg.ended, true);
});
