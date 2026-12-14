import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, canonicalizePartUrl, contentIdFor } from "../../src/server/app.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
import { startServer, callHttp } from "./_helpers.mjs";

const NOW = Date.parse("2026-12-14T20:00:00+08:00");
const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG";
const URL_P2 = "https://www.bilibili.com/video/BV1wcxi6zEsG?p=2";
const PANEL_SRC = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");

function makePerspectivesHarness(t, { asrState = null, perspectivesAutomatic = true } = {}) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const calls = [];
  const quote = "星河公司在上海召开新闻发布会说明电池召回进展，现场确认新增两处检测点。";
  const ai = {
    mode: "live",
    model: "fake-model",
    async perspective(stage, input) {
      calls.push({ stage, input });
      if (stage === "extract") {
        const hasPassage = Array.isArray(input.passages) && input.passages.length > 0;
        return {
          value: {
            events: hasPassage
              ? [{
                  entity: "星河公司",
                  action: "电池召回",
                  kind: "event",
                  anchors: [{ from: "passage", passage_id: input.passages[0].id, quote: "星河公司在上海召开新闻发布会说明电池召回进展" }],
                  qualifiers: ["上海"],
                }]
              : [],
            video_facts: hasPassage ? [{ passage_id: input.passages[0].id, quote, attitude: "described" }] : [],
            claims: [],
          },
          degraded: false,
        };
      }
      if (stage === "assess") {
        return {
          value: {
            context: (input.sources || []).map((s) => ({
              kind: "response",
              status: "reported",
              matched_event: true,
              novelty: "new",
              evidence: [{ source_id: s.source_id, quote: s.snippet }],
            })),
            viewpoints: [],
            relations: [],
          },
          degraded: false,
        };
      }
      if (stage === "experts") {
        return {
          value: {
            cards: [{
              role_id: input.roles?.[0] ?? "engineering",
              focus: "流程与条件",
              facts: input.sources?.[0] ? [{ text: "来源通报新增检测网点", evidence: [{ source_id: input.sources[0].source_id, quote: input.sources[0].snippet }] }] : [],
              analysis: [{ text: "网点扩容有助于缩短检测排队周期", basis_fact_indices: [0], assumptions: ["网点设备到位"] }],
              evaluation: { text: "当前披露了检测点扩容条件", basis_fact_indices: [0], value_premises: ["以公开公告为准"], assumptions: [] },
              conditions: [],
            }],
          },
          degraded: false,
        };
      }
      return {
        value: { reviews: [{ role_id: input.cards?.[0]?.role_id ?? "engineering", valid: true, facts: [{ index: 0, result: "supported" }] }] },
        degraded: false,
      };
    },
  };
  const search = {
    mode: "live",
    async search() {
      return {
        ok: true,
        results: [
          { title: "星河公司上海发布最新检测安排", url: "https://news.cn/xinghe-1", snippet: "星河公司在上海新增两处电池检测网点，并公布预约时间。", site: "news.cn", published_at: "2026-12-14" },
          { title: "星河公司检测细则说明", url: "https://std.gov.cn/xinghe-2", snippet: "检测过程对在保车辆免费开放。", site: "std.gov.cn", published_at: "2026-12-14" },
        ],
        notes: { requests: 1, fetched_at: NOW },
      };
    },
  };
  const perspectives = createPerspectives({ store, ai, search, now: () => NOW });
  t.after(() => perspectives.reset());
  const app = createApp({
    store,
    perspectives,
    perspectivesAutomatic,
    asrStatus: asrState ? () => asrState : null,
    clock: { now: () => NOW },
  });
  return { store, calls, perspectives, app, quote };
}

test("无 CC 字幕时，多视角手动与自动分析均消费 source=asr 片段并透传 transcript 与 asr 状态", async (t) => {
  const asrState = { installed: true, enabled: true, running: true, state: "running", bvid: "BV1wcxi6zEsG" };
  const h = makePerspectivesHarness(t, { asrState });
  const srv = await startServer(h.app);
  t.after(() => srv.close());

  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s1",
    page_context: "video_related",
    url: URL1,
    observed_at: NOW,
    cards: [],
    page: { title: "行业动态观察", url: URL1, author: "UP", duration_s: 120 },
  });
  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s1",
    page_context: "video_related",
    url: URL1,
    observed_at: NOW + 1000,
    cards: [],
    transcript: {
      url: URL1,
      source: "asr",
      subtitle_seen: false,
      watched: [[0, 25]],
      duration_s: 120,
      segments: [{ t: 5, t_end: 10, text: h.quote }],
    },
  });

  const peekRes = await callHttp(srv.url, "GET", "/api/perspectives?url=" + encodeURIComponent(URL1));
  assert.equal(peekRes.status, 200);
  assert.deepEqual(peekRes.json.transcript, {
    segments: 1,
    chars: h.quote.length,
    has_asr: true,
    asr_segments: 1,
    cc_segments: 0,
  });
  assert.deepEqual(peekRes.json.asr, asrState);

  const autoRes = await callHttp(srv.url, "POST", "/api/perspectives/auto", {
    url: URL1,
    foreground: true,
    watched_s: 25,
    role_id: "engineering",
  });
  assert.equal(autoRes.status, 200);
  assert.equal(autoRes.json.automatic.scheduled, true);
  assert.deepEqual(autoRes.json.asr, asrState);

  const id = contentIdFor("bilibili", canonicalizeUrl(URL1));
  await h.perspectives.wait(id);

  // 确保传给模型 extract 的输入保持原有字段结构，不泄漏内部统计字段
  const extractCall = h.calls.find((c) => c.stage === "extract");
  assert.ok(extractCall);
  assert.equal(Object.hasOwn(extractCall.input, "has_asr"), false);
  assert.match(extractCall.input.passages[0].text, /星河公司在上海召开新闻发布会/);

  const after = await callHttp(srv.url, "GET", "/api/perspectives?url=" + encodeURIComponent(URL1));
  assert.equal(after.json.status, "done");
  assert.equal(after.json.event.input_basis, "observed_excerpt");
  assert.equal(after.json.observed.has_asr, true);
  assert.equal(after.json.observed.asr_segments, 1);
  assert.equal(after.json.observed.cc_segments, 0);
  assert.equal(after.json.transcript.has_asr, true);
  assert.equal(after.json.expert_cards.length, 1);
});

test("CC 与 ASR 混合及 B 站多分 P 隔离：统计准确且 p=2 读取各自 ASR 材料", async (t) => {
  const h = makePerspectivesHarness(t, { asrState: null });
  const srv = await startServer(h.app);
  t.after(() => srv.close());

  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-p1",
    page_context: "video_related",
    url: URL1,
    observed_at: NOW,
    cards: [],
    page: { title: "系列观察", url: URL1, author: "UP", duration_s: 120 },
    transcript: {
      url: URL1,
      source: "cc",
      subtitle_seen: true,
      watched: [[0, 20]],
      duration_s: 120,
      segments: [{ t: 2, t_end: 5, text: "第一集官方字幕内容" }],
    },
  });
  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-p2",
    page_context: "video_related",
    url: URL_P2,
    observed_at: NOW + 1000,
    cards: [],
    transcript: {
      url: URL_P2,
      source: "asr",
      subtitle_seen: false,
      watched: [[0, 20]],
      duration_s: 120,
      segments: [{ t: 4, t_end: 8, text: h.quote }],
    },
  });

  // p=1 同时间戳 CC 优先且不含 ASR；p=2 仅含 ASR
  const p1 = await callHttp(srv.url, "GET", "/api/perspectives?url=" + encodeURIComponent(URL1));
  const p2 = await callHttp(srv.url, "GET", "/api/perspectives?url=" + encodeURIComponent(URL_P2));
  assert.equal(Object.hasOwn(p1.json, "asr"), false, "asrStatus 为 null 时不额外添加 asr 字段");
  assert.equal(p1.json.transcript.has_asr, false);
  assert.equal(p1.json.transcript.cc_segments, 1);
  assert.equal(p2.json.transcript.has_asr, true);
  assert.equal(p2.json.transcript.asr_segments, 1);
  assert.equal(p2.json.transcript.cc_segments, 0);

  const p2Id = contentIdFor("bilibili", canonicalizePartUrl(URL_P2));
  await callHttp(srv.url, "POST", "/api/perspectives", { url: URL_P2, role_ids: ["engineering"] });
  await h.perspectives.wait(p2Id);
  const p2Done = await callHttp(srv.url, "GET", "/api/perspectives?url=" + encodeURIComponent(URL_P2));
  assert.match(p2Done.json.observed.passages[0].text, /星河公司在上海/);
  assert.doesNotMatch(p2Done.json.observed.passages[0].text, /第一集官方字幕内容/);
});

test("前端 perspectives-panel: 分 P 参数透传，展示 ASR 运行/暂停提示及识别依据与范围披露", async () => {
  class Element {
    constructor(tag = "div") { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.events = {}; this._text = ""; this.className = ""; }
    set textContent(s) { this._text = String(s); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    append(...items) { for (const c of items) { c.parentElement = this; this.children.push(c); } }
    replaceChildren(...items) { this.children = []; this.append(...items); }
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(name, fn) { (this.events[name] ??= []).push(fn); }
    querySelectorAll(selector) {
      return this.children.flatMap((c) => [
        ...(selector.split(",").some((s) => c.matches(s)) ? [c] : []),
        ...c.querySelectorAll(selector),
      ]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    matches(selector) {
      const attr = selector.match(/\[([^=\]]+)(?:="([^"]+)")?\]/);
      const bare = selector.replace(/\[[^\]]*\]/g, "");
      if (bare && bare !== this.tagName) return false;
      if (attr) {
        const key = attr[1].replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const value = attr[1].startsWith("data-") ? this.dataset[key] : this.attributes[attr[1]];
        if (value == null || (attr[2] != null && value !== attr[2])) return false;
      }
      return true;
    }
  }

  let now = 1000000;
  let interval = null;
  let serverPayload = {
    status: "done",
    core_status: "done",
    auto_enabled: false,
    roles: [{ id: "engineering", title: "工程与系统视角", version: "1", questions: [] }],
    event: {
      entity: "星河公司",
      action: "电池召回",
      input_basis: "observed_excerpt",
      anchors: [{ from: "passage", quote: "星河公司在上海召开新闻发布会" }],
    },
    observed: { passages: [{ id: "p0", text: "星河公司在上海召开新闻发布会", t_ms: 5000, end_ms: 10000 }], has_asr: true, asr_segments: 1, cc_segments: 0 },
    transcript: { segments: 1, chars: 42, has_asr: true, asr_segments: 1, cc_segments: 0 },
    asr: { installed: true, enabled: true, running: true, state: "running" },
    fallback: { title: "测试视频", excerpt: "星河公司在上海召开新闻发布会", chars: 42, watched_s: 15, questions: [] },
    context: [],
    evidence: [],
    checked_at: NOW,
  };

  const shadow = new Element();
  const slot = new Element();
  slot.dataset.role = "perspectives-slot";
  const drawer = new Element();
  drawer.dataset.role = "drawer";
  drawer.hidden = false;
  shadow.append(drawer, slot);

  const messages = [];
  const g = {
    document: {
      hidden: false,
      title: "测试视频",
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: (tag) => new Element(tag),
      addEventListener() {},
    },
    location: { origin: "https://www.bilibili.com", pathname: "/video/BV1wcxi6zEsG", search: "?p=2&spm_id_from=333" },
    sessionStorage: { getItem: () => null, setItem() {} },
    crypto: { randomUUID: () => "c-asr" },
    URL,
    URLSearchParams,
    Date: class extends Date { static now() { return now; } },
    setInterval: (fn) => { interval = fn; },
    addEventListener() {},
    __aiWatcher: { progress: () => ({ watched_s: 15, chars: 0 }), getState: () => ({ paused: false }) },
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          messages.push(msg);
          return { ok: true, data: { enabled: true, ...serverPayload } };
        },
      },
    },
  };
  g.globalThis = g;
  g.window = g;
  new Function(...Object.keys(g), PANEL_SRC)(...Object.values(g));

  now += 5000;
  interval();
  await new Promise((r) => setImmediate(r));

  assert.equal(messages[0].url, "https://www.bilibili.com/video/BV1wcxi6zEsG?p=2");
  const text1 = slot.textContent;
  assert.match(text1, /正在本机离线转写视频语音/);
  assert.match(text1, /据本地语音转写片段定位/);
  assert.match(text1, /来自本地语音转写/);
  assert.match(text1, /本地语音转写/);

  serverPayload = {
    ...serverPayload,
    asr: { installed: true, enabled: true, running: false, state: "paused_high_speed" },
    observed: { ...serverPayload.observed, cc_segments: 1 },
    transcript: { segments: 2, chars: 60, has_asr: true, asr_segments: 1, cc_segments: 1 },
  };
  now += 6000;
  interval();
  await new Promise((r) => setImmediate(r));

  const text2 = slot.textContent;
  assert.match(text2, /倍速高于 1\.5x，已暂停本地语音转写/);
  assert.match(text2, /含本地语音转写/);
  assert.match(text2, /含已显示字幕与本地语音转写/);
});
