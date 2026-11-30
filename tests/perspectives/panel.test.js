// 用最小 DOM 与可控时钟运行真实内容脚本，验证交互和异步边界，不代替浏览器布局验收。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");
class Element {
  constructor(tag = "div") { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.events = {}; this._text = ""; this.className = ""; }
  set textContent(s) { this._text = String(s); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  append(...items) { for (const c of items) { c.parentElement = this; this.children.push(c); } }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, fn) { (this.events[name] ??= []).push(fn); }
  async trigger(name) { for (const fn of this.events[name] || []) await fn(); }
  focus() {}
  matches(selector) {
    const attr = selector.match(/\[([^=\]]+)(?:="([^"]+)")?\]/);
    const bare = selector.replace(/\[[^\]]*\]/g, "");
    if (bare.startsWith(".") && !this.className.split(" ").includes(bare.slice(1))) return false;
    if (bare && !bare.startsWith(".") && bare !== this.tagName) return false;
    if (attr) {
      const key = attr[1].replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const value = attr[1].startsWith("data-") ? this.dataset[key] : this.attributes[attr[1]];
      if (value == null || attr[2] != null && value !== attr[2]) return false;
    }
    return true;
  }
  querySelectorAll(selector) { return this.children.flatMap((c) => [...(selector.split(",").some((s) => c.matches(s)) ? [c] : []), ...c.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}
function boot({ empty = false, delayAuto = false, autoEnabled = true, metadataOnly = false, searchUnavailable = false } = {}) {
  let now = 1000000, watched = 0, chars = 0, paused = false, record, flushes = 0;
  const roles = [{ id: "engineering", title: "工程与系统视角", version: "2-event", questions: ["实际使用条件是什么？"] },
    { id: "economics", title: "经济与成本视角", version: "2-event", questions: ["收益和成本由谁承担？"] }];
  const fallback = { title: "视频线索标题", topics: ["星河公司调整夜班安排", "另一个事件"], excerpt: "收到一段尚未核实的视频字幕", chars: 80, watched_s: 15, questions: ["哪些信息有直接证据？"] };
  const evidence = [{ source_id: "s1", title: "合成来源 <img onerror=alert(1)>", snippet: "星河公司正在协商夜班安排。", url: "https://example.org/source", site: "example.org" }];
  const card = (id) => ({ role_id: id, focus: id === "engineering" ? "工程条件" : "成本分担", facts: [{ text: "报道提到正在协商", evidence: [{ source_id: "s1", quote: evidence[0].snippet }] }],
    analysis: [], evaluation: { text: id === "engineering" ? "先确认实施条件" : "应关注成本承担者", value_premises: ["可解释的评价标准"] }, conditions: [] });
  const initial = () => ({ status: "idle", roles, recommended_role: "engineering", fallback });
  const complete = () => empty ? { ...initial(), run_id: "r", status: "done", core_status: "done", expert_status: "idle", summary: "尚未定位事件", context: [] }
    : { ...initial(), run_id: "r", status: "done", core_status: "done", expert_status: "done", summary: "找到补充信息", role_ids: ["engineering"], event: { entity: "星河公司", action: "调整夜班", anchors: [], input_basis: metadataOnly ? "metadata_only" : "observed_excerpt" },
      evidence, observed: { passages: [] }, context: [{ kind: "response", label: "各方回应", status: "party_statement", novelty: metadataOnly ? "uncompared" : "new", text: evidence[0].snippet, evidence: [{ source_id: "s1", quote: evidence[0].snippet }] }],
      claim: metadataOnly ? null : { quote: "我认为应立即实施。", t_ms: 12000 }, viewpoint_status: metadataOnly ? "not_applicable" : "complete",
      viewpoints: metadataOnly ? [] : [{ speaker: "员工代表", quote: "员工代表认为应先协商再实施。", relation: "conditional_support", source_id: "s1" }],
      expert_cards: [card("engineering")], expert_cache: { engineering: { card: card("engineering"), version: "2-event" } }, related_picks: [{ title: "相关视频", url: "https://bilibili.com/video/BVtest" }] };
  record = initial();
  const shadow = new Element(), slot = new Element(), drawer = new Element(); slot.dataset.role = "perspectives-slot"; drawer.dataset.role = "drawer"; drawer.hidden = true;
  shadow.append(drawer, slot); const documentEvents = {}, windowEvents = {}, messages = []; let interval, releaseAuto;
  const document = { hidden: false, title: "当前视频标题", getElementById: () => ({ shadowRoot: shadow }), createElement: (tag) => new Element(tag),
    addEventListener: (name, fn) => { documentEvents[name] = fn; } };
  const location = { origin: "https://www.bilibili.com", pathname: "/video/BVtest/" };
  const sessionStorage = { getItem: () => null, setItem() {} };
  const g = { document, location, sessionStorage, crypto: { randomUUID: () => "consumer" }, URL,
    Date: class extends Date { static now() { return now; } }, setInterval: (fn) => { interval = fn; },
    addEventListener: (name, fn) => { windowEvents[name] = fn; },
    __aiWatcher: { progress: () => ({ watched_s: watched, chars }), getState: () => ({ paused }), flushForVerify: async () => { flushes += 1; return true; } },
    chrome: { runtime: { sendMessage: async (msg) => {
      messages.push(msg);
      if (msg.type === "perspectivesSettings") {
        autoEnabled = msg.auto_enabled;
        return { ok: true, data: { enabled: true, auto_enabled: autoEnabled } };
      }
      if (msg.type === "perspectivesAuto") {
        if (delayAuto) await new Promise((r) => { releaseAuto = r; });
        record = complete();
        if (searchUnavailable) record = { ...record, status: "degraded", core_status: "degraded", context: [], viewpoints: [],
          viewpoint_status: "not_applicable", expert_cards: [], expert_cache: {}, summary: "已初步识别主题。检索服务未配置。" };
      }
      if (msg.type === "perspectivesStart" && msg.scope === "core") record = complete();
      if (msg.type === "perspectivesStart" && msg.scope === "experts") {
        const id = msg.role_ids[0]; record = { ...record, expert_cards: [card(id)], role_ids: [id], expert_cache: { ...record.expert_cache, [id]: { card: card(id), version: "2-event" } } };
      }
      return { ok: true, data: { enabled: true, auto_enabled: autoEnabled, ...record } };
    } } } };
  g.globalThis = g; g.window = g;
  new Function(...Object.keys(g), source)(...Object.values(g));
  const settle = async () => { await new Promise((r) => setImmediate(r)); };
  return { slot, drawer, messages, document, location, get flushes() { return flushes; }, setProgress(s, n = 100) { watched = s; chars = n; }, setPaused(v) { paused = v; },
    async tick(ms = 5000) { now += ms; interval(); await settle(); }, async hidden(v) { document.hidden = v; documentEvents.visibilitychange?.(); await settle(); },
    async release() { releaseAuto(); await settle(); } };
}
test("默认按需模式允许先选角色，观看达标也只在点击后提交片段并启动", async () => {
  const h = boot({ autoEnabled: false }); h.setProgress(30); await h.tick(); await h.tick();
  const select = h.slot.querySelector("select"); select.value = "economics"; await select.trigger("change");
  assert.equal(h.flushes, 0);
  assert.equal(h.messages.every((m) => m.type === "perspectives"), true);
  await h.slot.querySelectorAll("button").find((b) => b.textContent === "分析当前视频").trigger("click");
  assert.equal(h.flushes, 1);
  const started = h.messages.find((m) => m.type === "perspectivesStart");
  assert.deepEqual(started.role_ids, ["economics"]);
  assert.equal(started.with_expert, true);
});
test("前台观看后无需按钮或打开抽屉就自动补充，不会自动打开窗口", async () => {
  const h = boot(); await h.tick(); assert.equal(h.messages.some((m) => m.type === "perspectivesAuto"), false);
  h.setProgress(15); await h.tick();
  assert.equal(h.messages.filter((m) => m.type === "perspectivesAuto").length, 1); assert.equal(h.drawer.hidden, true);
  assert.equal(h.slot.querySelectorAll(".ps-card").length, 1); assert.equal(h.slot.querySelectorAll("img").length, 0);
});
test("无需等待联网，进页先看标题线索，三秒后显示离线保留的初步事件", async () => {
  const h = boot({ searchUnavailable: true }); await h.tick();
  assert.deepEqual(h.slot.querySelector(".ps-topics").children.map((n) => n.textContent), ["星河公司调整夜班安排", "另一个事件"]);
  assert.match(h.slot.textContent, /标题线索 · 未核实/);
  assert.equal(h.messages.some((m) => m.type === "perspectivesAuto"), false);
  h.setProgress(3, 18); await h.tick();
  assert.equal(h.messages.filter((m) => m.type === "perspectivesAuto").length, 1);
  assert.match(h.slot.textContent, /初步识别：星河公司/);
  assert.match(h.slot.textContent, /检索服务未配置/);
  assert.equal(h.slot.querySelector(".ps-card"), null);
});
test("专业评价常驻于相关内容前，下拉切换只显示一位，切回缓存不请求", async () => {
  const h = boot(); await h.tick(); h.setProgress(15); await h.tick();
  const root = h.slot.children[0]; const expertIndex = root.children.findIndex((n) => n.className === "ps-experts");
  assert.ok(expertIndex >= 0); assert.ok(expertIndex < root.children.findIndex((n) => n.dataset.key === "related"));
  const choose = async (id) => { const select = h.slot.querySelectorAll("select").find((s) => s.dataset.focusKey === "roles"); select.value = id; await select.trigger("change"); await h.tick(1000); };
  await choose("economics"); assert.equal(h.slot.querySelectorAll(".ps-card").length, 1); assert.match(h.slot.querySelector(".ps-card").textContent, /成本承担者/);
  await choose("engineering"); assert.match(h.slot.querySelector(".ps-card").textContent, /实施条件/);
  assert.equal(h.messages.filter((m) => m.type === "perspectivesStart").length, 1);
});
test("区分事件增量、公开观点与 AI 评价，仅标题不展示新增标签", async () => {
  const h = boot(); await h.tick(); h.setProgress(20); await h.tick();
  assert.match(h.slot.querySelector(".ps-context").textContent, /正在协商/);
  assert.ok(h.slot.querySelector(".ps-context").querySelector("a"));
  assert.match(h.slot.querySelector(".ps-viewpoints").textContent, /员工代表 · 有条件支持/);
  assert.match(h.slot.querySelector(".ps-viewpoints").textContent, /我认为应立即实施/);
  assert.match(h.slot.querySelector(".ps-experts").textContent, /非真实专家发言/);
  const title = boot({ metadataOnly: true }); await title.tick(); title.setProgress(20); await title.tick();
  assert.equal(title.slot.querySelector(".ps-context"), null);
  assert.equal(title.slot.querySelector(".ps-viewpoints"), null);
  assert.match(title.slot.querySelector('details[data-key="context"]').textContent, /未对照视频/);
});
test("未识别事件仍有视频线索、观看进度和所选框架的问题，不伪造专家结论", async () => {
  const h = boot({ empty: true }); await h.tick(); h.setProgress(15); await h.tick();
  assert.match(h.slot.querySelector(".ps-fallback").textContent, /尚未核实/);
  assert.match(h.slot.querySelector(".ps-fallback").textContent, /15 秒/);
  assert.ok(h.slot.querySelector(".ps-experts")); assert.equal(h.slot.querySelectorAll(".ps-card").length, 0);
  const select = h.slot.querySelector("select"); select.value = "economics"; await select.trigger("change");
  assert.match(h.slot.querySelector(".ps-experts").textContent, /收益和成本/);
  assert.equal(h.messages.filter((m) => m.type === "perspectivesStart").length, 0);
});
test("后台与采集暂停不自动启动，关闭自动后仍可阅读并重新开启", async () => {
  const h = boot(); h.setProgress(15); await h.hidden(true); await h.tick();
  assert.equal(h.messages.length, 0); await h.hidden(false); h.setPaused(true); await h.tick();
  assert.equal(h.messages.some((m) => m.type === "perspectivesAuto"), false);
  const toggle = () => h.slot.querySelector('button[role="switch"]');
  h.setPaused(false); assert.equal(toggle().attributes["aria-checked"], "true");
  await toggle().trigger("click"); await h.tick();
  assert.equal(h.messages.some((m) => m.type === "perspectivesAuto"), false); assert.ok(h.slot.querySelector(".ps-experts"));
  assert.equal(toggle().attributes["aria-checked"], "false");
  await toggle().trigger("click"); await h.tick();
  assert.equal(toggle().attributes["aria-checked"], "true");
  assert.equal(h.messages.filter((m) => m.type === "perspectivesAuto").length, 1);
});
test("自动请求发出后切页，迟到结果不会填入下一视频", async () => {
  const h = boot({ delayAuto: true }); await h.tick(); h.setProgress(15); await h.tick();
  h.location.pathname = "/video/BVnext/"; await h.tick(); await h.release();
  assert.equal(h.slot.textContent.includes("找到补充信息"), false);
});
