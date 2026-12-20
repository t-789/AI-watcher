import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createStore } from "../../src/server/store.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
import { ROLES } from "../../src/features/perspectives/roles.js";
import { tempDir, cleanup } from "../server/_helpers.mjs";
import { setup, results, extraction, relations, NOW, QUOTE } from "./helpers.mjs";

const panelSource = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");

function makeExpertAI(label, { overviewText = null, fail = false } = {}) {
  return async (stage, input, opts) => {
    if (stage === "extract") return { value: extraction };
    if (stage === "assess") return { value: relations(input.sources) };
    if (fail) {
      if (stage === "experts") return { value: { cards: [] } };
      return { value: { reviews: [] } };
    }
    const src = input.sources[0];
    if (stage === "experts") {
      return {
        value: {
          overview: input.write_overview && overviewText
            ? [{ text: overviewText, evidence: [{ source_id: src.source_id, quote: src.snippet }] }]
            : [],
          cards: [{
            role_id: opts.roles[0],
            focus: `${label}焦点`,
            facts: [{ text: `${label}事实`, evidence: [{ source_id: src.source_id, quote: src.snippet }] }],
            evaluation: { text: `${label}判断`, basis_fact_indices: [0] },
          }],
        },
      };
    }
    if (stage === "review") {
      return {
        value: {
          overview_reviews: input.overview?.length ? [{ index: 0, valid: true }] : [],
          reviews: input.cards.map((c) => ({ role_id: c.role_id, valid: true, facts: [{ index: 0, result: "supported" }] })),
        },
      };
    }
    return { value: null };
  };
}

test("成功生成后落盘缓存，服务重启和超过24小时仍返回 cached_result，清空数据时同步删除", async (t) => {
  const dir = tempDir("perspectives-success-cache");
  t.after(() => cleanup(dir));
  const file = join(dir, "test.db");
  let clock = NOW;

  const store1 = createStore({ file });
  store1.upsertItem({ content_id: "c1", platform: "bilibili", canonical_key: "c1", title: "电脑评测", topics: [{ t: "tech", w: 1 }], origin: "synthetic" });
  store1.upsertSegments("c1", [{ t: 1, t_end: 4, text: QUOTE }]);
  const search = { search: async () => ({ ok: true, results, notes: { requests: 1, fetched_at: clock } }) };
  const ai1 = { mode: "live", model: "fake", perspective: makeExpertAI("首次工程", { overviewText: "首次成功综述。" }) };
  const service1 = createPerspectives({ store: store1, ai: ai1, search, now: () => clock });
  service1.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await service1.wait("c1");
  service1.reset();
  store1.close();

  // 模拟 3 天后重启服务 + 刷新页面读取
  clock += 3 * 86400000;
  const store2 = createStore({ file });
  t.after(() => store2.close());
  const service2 = createPerspectives({ store: store2, ai: { mode: "live", model: "fake", perspective: makeExpertAI("unused") }, search, now: () => clock });
  t.after(() => service2.reset());
  const afterRestart = service2.peek("c1");
  assert.ok(afterRestart.cached_result);
  assert.equal(afterRestart.cached_result.overview[0].text, "首次成功综述。");
  assert.equal(afterRestart.cached_result.expert_cards[0].evaluation.text, "首次工程判断");
  assert.equal(afterRestart.cached_result.last_role_id, "engineering");
  assert.ok(afterRestart.cached_result.expert_cache.engineering.evidence.length > 0);

  // reset 清空所有缓存
  store2.reset();
  assert.equal(store2.getPerspectiveSuccessCache("c1"), null);
});

test("二次失败（core失败、experts失败、挤出历史12条）不覆盖上次成功缓存；仅二次成功后才按模块和角色替换", async (t) => {
  const x = setup(t);
  x.ai.perspective = makeExpertAI("首轮工程", { overviewText: "首轮综述。" });
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  const firstRunId = x.service.peek("c1").run_id;

  // 1) 同轮重试该角色失败：仍保留上次成功结果
  x.ai.perspective = makeExpertAI("失败", { fail: true });
  x.service.start("c1", { scope: "experts", run_id: firstRunId, role_ids: ["engineering"], force: true });
  await x.service.wait("c1");
  let snap = x.service.peek("c1");
  assert.equal(snap.expert_status, "degraded");
  assert.equal(snap.cached_result.expert_cache.engineering.card.evaluation.text, "首轮工程判断");
  assert.equal(snap.cached_result.overview[0].text, "首轮综述。");

  // 2) 新轮次 core 失败且重复 13 次把历史记录挤出 perspective_runs（上限 12）
  x.ai.perspective = async () => ({ value: null, degraded: true, reason: "model_timeout" });
  for (let i = 0; i < 13; i += 1) {
    x.service.start("c1", { force: true });
    await x.service.wait("c1");
  }
  assert.equal(x.store.getPerspectiveRuns("c1").some((r) => r.run_id === firstRunId), false);
  snap = x.service.peek("c1");
  assert.equal(snap.cached_result.overview[0].text, "首轮综述。");
  assert.equal(snap.cached_result.expert_cache.engineering.card.evaluation.text, "首轮工程判断");

  // 3) 另一角色（economics）第二次成功生成：替换综述为新值、新增 economics 卡片，同时保留 engineering 卡片
  x.ai.perspective = makeExpertAI("经济新版", { overviewText: "第二轮成功综述。" });
  x.service.start("c1", { force: true, with_expert: true, role_ids: ["economics"] });
  await x.service.wait("c1");
  snap = x.service.peek("c1");
  assert.equal(snap.cached_result.overview[0].text, "第二轮成功综述。");
  assert.equal(snap.cached_result.expert_cache.economics.card.evaluation.text, "经济新版判断");
  assert.equal(snap.cached_result.expert_cache.engineering.card.evaluation.text, "首轮工程判断");
  assert.equal(snap.cached_result.last_role_id, "economics");

  // 4) engineering 第二次真正成功：替换旧 engineering 判断
  x.ai.perspective = makeExpertAI("工程新版");
  x.service.start("c1", { scope: "experts", run_id: snap.run_id, role_ids: ["engineering"], force: true });
  await x.service.wait("c1");
  snap = x.service.peek("c1");
  assert.equal(snap.cached_result.expert_cache.engineering.card.evaluation.text, "工程新版判断");
  assert.equal(snap.cached_result.overview[0].text, "第二轮成功综述。");
  assert.equal(snap.cached_result.expert_cache.economics.card.evaluation.text, "经济新版判断");
});

test("角色模板版本升级后旧缓存卡片失效；合集不同 event_id 缓存隔离", async (t) => {
  const x = setup(t);
  x.ai.perspective = makeExpertAI("版本测试", { overviewText: "保留综述。" });
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  const saved = x.store.getPerspectiveSuccessCache("c1");
  saved.expert_cache.engineering.version = "outdated-version";
  x.store.putPerspectiveSuccessCache("c1", "c1", saved, NOW);
  const peeked = x.service.peek("c1");
  assert.equal(peeked.cached_result.expert_cache.engineering, undefined);
  assert.equal(peeked.cached_result.overview[0].text, "保留综述。");

  // 另一 event_id 缓存隔离
  x.store.putPerspectiveSuccessCache("c1|event:headline:abc", "c1", {
    ...saved,
    requested_event_id: "headline:abc",
    overview: [{ text: "合集B综述", evidence: [] }],
    expert_cache: { engineering: { card: { role_id: "engineering", evaluation: { text: "合集B" } }, version: ROLES.engineering.version } },
    expert_cards: [{ role_id: "engineering", evaluation: { text: "合集B" } }],
  }, NOW);
  assert.equal(x.service.peek("c1").cached_result.overview[0].text, "保留综述。");
});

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

function bootPanel(getRecord) {
  let interval;
  let clock = NOW;
  const shadow = new Element(), slot = new Element(), drawer = new Element();
  slot.dataset.role = "perspectives-slot"; drawer.dataset.role = "drawer"; drawer.hidden = false;
  shadow.append(drawer, slot);
  const document = { hidden: false, title: "测试视频", getElementById: () => ({ shadowRoot: shadow }), createElement: (tag) => new Element(tag), addEventListener() {} };
  const g = {
    document,
    location: { origin: "https://www.bilibili.com", pathname: "/video/BVtest/" },
    crypto: { randomUUID: () => "c" },
    URL,
    Date: class extends Date { static now() { return clock; } },
    setInterval: (fn) => { interval = fn; return 1; },
    clearInterval() {},
    addEventListener() {},
    __aiWatcher: { progress: () => ({ watched_s: 30, chars: 100 }), getState: () => ({ paused: false }), flushForVerify: async () => true },
    chrome: { runtime: { sendMessage: async () => ({ ok: true, data: { enabled: true, auto_enabled: false, ...getRecord() } }) } },
  };
  g.globalThis = g; g.window = g;
  new Function(...Object.keys(g), panelSource)(...Object.values(g));
  return {
    slot,
    async tick(ms = 5000) { clock += ms; interval(); await new Promise((r) => setImmediate(r)); },
  };
}

test("前端在刷新仅剩 cached_result 或二次失败时保留显示上次综述与专业卡，二次成功后替换", async () => {
  const roles = [
    { id: "engineering", title: "工程与系统视角", version: "4-overview", questions: [] },
    { id: "economics", title: "经济与成本视角", version: "4-overview", questions: [] },
  ];
  const src1 = { source_id: "s1", title: "来源一", snippet: "来源摘要一。", url: "https://example.org/1", site: "example.org", tier: 2 };
  const oldCard = { role_id: "engineering", focus: "旧焦点", facts: [{ text: "旧事实", evidence: [{ source_id: "s1", quote: "来源摘要一。" }] }], evaluation: { text: "上次成功专业解读" } };
  const newCard = { role_id: "engineering", focus: "新焦点", facts: [{ text: "新事实", evidence: [{ source_id: "s1", quote: "来源摘要一。" }] }], evaluation: { text: "第二次成功新解读" } };
  const cachedResult = {
    overview: [{ text: "上次成功综述段落", evidence: [{ source_id: "s1", quote: "来源摘要一。" }] }],
    overview_references: [src1],
    overview_evidence: [src1],
    references: [src1],
    evidence: [src1],
    expert_cards: [oldCard],
    expert_cache: { engineering: { card: oldCard, version: "4-overview", references: [src1], evidence: [src1] } },
    last_role_id: "engineering",
  };
  let record = {
    run_id: "r-fail",
    status: "partial",
    core_status: "done",
    expert_status: "degraded",
    expert_available: true,
    expert_failure_kind: "model_error",
    expert_notice: "模型响应超时，可稍后重试。",
    roles,
    role_ids: ["engineering"],
    evidence: [],
    references: [],
    context: [],
    overview: [],
    expert_cards: [],
    cached_result: cachedResult,
  };
  const h = bootPanel(() => record);
  await h.tick();
  assert.match(h.slot.querySelector(".ps-overview").textContent, /上次成功综述段落/);
  assert.match(h.slot.querySelector(".ps-overview").textContent, /上次综述/);
  assert.match(h.slot.querySelector(".ps-card").textContent, /上次成功专业解读/);
  assert.match(h.slot.querySelector(".ps-expert-notice").textContent, /已保留上次成功结果/);
  assert.ok(h.slot.querySelector('button[data-focus-key="retry-expert"]'));

  // 模拟第二次真正成功，替换为新结果
  record = {
    ...record,
    run_id: "r-ok",
    status: "done",
    expert_status: "done",
    expert_failure_kind: null,
    expert_notice: null,
    overview: [{ text: "第二次成功新综述", evidence: [{ source_id: "s1", quote: "来源摘要一。" }] }],
    references: [src1],
    evidence: [src1],
    expert_cards: [newCard],
    expert_cache: { engineering: { card: newCard, version: "4-overview", references: [src1], evidence: [src1] } },
  };
  await h.tick();
  assert.match(h.slot.querySelector(".ps-overview").textContent, /第二次成功新综述/);
  assert.match(h.slot.querySelector(".ps-card").textContent, /第二次成功新解读/);
  assert.equal(h.slot.querySelector(".ps-expert-notice"), null);
});
