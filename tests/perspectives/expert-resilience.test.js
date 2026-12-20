import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateCards, reviewedCards, diagnoseCardFailure } from "../../src/features/perspectives/core.js";
import { setup, results, NOW } from "./helpers.mjs";

const panelSource = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");

const SOURCES = [
  { source_id: "s1", tier: 1, site: "wuhan.gov.cn", title: "武汉试点公告", snippet: "武汉市发布智能网联汽车试点管理办法。" },
  { source_id: "s2", tier: 2, site: "xinhuanet.com", title: "运行观察", snippet: "试点车辆在部分区域开展商业化载客测试。" },
];

test("validateCards 保留通过校验的事实并重映射索引，剔除仅依赖无效事实的段落", () => {
  const raw = {
    cards: [{
      role_id: "engineering",
      facts: [
        { text: "无效事实（引文不存在）", evidence: [{ source_id: "s1", quote: "完全编造的引文" }] },
        { text: "有效事实一", evidence: [{ source_id: "s1", quote: SOURCES[0].snippet }] },
        { text: "含禁用词的真相事实", evidence: [{ source_id: "s2", quote: SOURCES[1].snippet }] },
        { text: "有效事实二", evidence: [{ source_id: "s2", quote: SOURCES[1].snippet }] },
      ],
      evaluation: { text: "基于有效事实的条件性判断", basis_fact_indices: [0, 1, 3] },
      analysis: [
        { text: "仅依赖无效事实的段落", basis_fact_indices: [0, 2] },
        { text: "同时依赖有效事实一和二", basis_fact_indices: [0, 1, 3] },
        { text: "仅依赖有效事实二", basis_fact_indices: [3] },
      ],
    }],
  };
  const cards = validateCards(raw, ["engineering"], SOURCES);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].facts.map((f) => f.text), ["有效事实一", "有效事实二"]);
  assert.deepEqual(cards[0].evaluation.basis_fact_indices, [0, 1]);
  assert.equal(cards[0].analysis.length, 2);
  assert.deepEqual(cards[0].analysis[0].basis_fact_indices, [0, 1]);
  assert.deepEqual(cards[0].analysis[1].basis_fact_indices, [1]);

  const noValidFacts = validateCards({
    cards: [{ role_id: "engineering", facts: [{ text: "坏事实", evidence: [{ source_id: "s1", quote: "不存在" }] }], evaluation: { text: "结论", basis_fact_indices: [0] } }],
  }, ["engineering"], SOURCES);
  assert.deepEqual(noValidFacts, []);

  const evalOnlyBad = validateCards({
    cards: [{
      role_id: "engineering",
      facts: [
        { text: "坏事实", evidence: [{ source_id: "s1", quote: "不存在" }] },
        { text: "好事实", evidence: [{ source_id: "s1", quote: SOURCES[0].snippet }] },
      ],
      evaluation: { text: "只依赖坏事实的判断", basis_fact_indices: [0] },
    }],
  }, ["engineering"], SOURCES);
  assert.equal(evalOnlyBad.length, 1);
  assert.equal(evalOnlyBad[0].evaluation, null);
});

test("reviewedCards 部分保留 supported 事实并重映射索引；评估依赖被否决事实时整卡丢弃", () => {
  const card = {
    role_id: "engineering",
    facts: [
      { text: "被否决事实", evidence: [{ source_id: "s1", quote: SOURCES[0].snippet }] },
      { text: "通过事实", evidence: [{ source_id: "s2", quote: SOURCES[1].snippet }] },
    ],
    evaluation: { text: "依赖两者的结论", basis_fact_indices: [0, 1] },
    analysis: [
      { text: "只讲被否决事实", basis_fact_indices: [0] },
      { text: "只讲通过事实", basis_fact_indices: [1] },
    ],
  };
  const kept = reviewedCards([card], {
    reviews: [{ role_id: "engineering", valid: true, facts: [{ index: 0, result: "unsupported" }, { index: 1, result: "supported" }] }],
  });
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0].facts.map((f) => f.text), ["通过事实"]);
  assert.deepEqual(kept[0].evaluation.basis_fact_indices, [0]);
  assert.deepEqual(kept[0].analysis.map((a) => [a.text, a.basis_fact_indices]), [["只讲通过事实", [0]]]);
  assert.equal(card.facts.length, 2, "不应就地修改原卡片");

  const droppedEval = reviewedCards([{ ...card, evaluation: { text: "只靠被否决事实", basis_fact_indices: [0] } }], {
    reviews: [{ role_id: "engineering", valid: true, facts: [{ index: 0, result: "unsupported" }, { index: 1, result: "supported" }] }],
  });
  assert.deepEqual(droppedEval, []);

  const missingCoverage = reviewedCards([card], {
    reviews: [{ role_id: "engineering", valid: true, facts: [{ index: 1, result: "supported" }] }],
  });
  assert.deepEqual(missingCoverage, []);
});

test("diagnoseCardFailure 在空草稿时返回 hasDraft=false，在本地失败或复核失败时提供具体原因", () => {
  assert.equal(diagnoseCardFailure({ cards: [] }, ["engineering"], SOURCES).hasDraft, false);
  const localFail = diagnoseCardFailure({
    cards: [{ role_id: "wrong_role", facts: [{ text: "这是真相", evidence: [{ source_id: "s1", quote: "编造引文" }] }], evaluation: { text: "", basis_fact_indices: [] } }],
  }, ["engineering"], SOURCES, []);
  assert.equal(localFail.hasDraft, true);
  assert.ok(localFail.issues.some((i) => i.includes("role_id")));
  assert.ok(localFail.issues.some((i) => i.includes("引文")));
  assert.ok(localFail.issues.some((i) => i.includes("禁用词")));
  assert.ok(localFail.issues.some((i) => i.includes("evaluation")));

  const validCard = { role_id: "engineering", facts: [{ text: "有效事实", evidence: [{ source_id: "s1", quote: SOURCES[0].snippet }] }], evaluation: { text: "条件判断", basis_fact_indices: [0] } };
  const reviewFail = diagnoseCardFailure({ cards: [validCard] }, ["engineering"], SOURCES, [validCard], {
    reviews: [{ role_id: "engineering", valid: false, facts: [{ index: 0, result: "wrong_condition" }] }],
  });
  assert.equal(reviewFail.hasDraft, true);
  assert.ok(reviewFail.issues.some((i) => i.includes("整体解读")));
  assert.ok(reviewFail.issues.some((i) => i.includes("wrong_condition")));
});

test("service 专业视角首轮未通过时自动纠正一次，不覆盖已有综述；纠正通过即发布", async (t) => {
  const x = setup(t);
  let expertCalls = 0;
  let reviewCalls = 0;
  const original = x.ai.perspective;
  const capturedInputs = [];
  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") {
      expertCalls += 1;
      capturedInputs.push(input);
      const src = input.sources[0];
      if (expertCalls === 1) {
        return {
          value: {
            overview: input.write_overview ? [{ text: "首轮已通过的综述。", evidence: [{ source_id: src.source_id, quote: src.snippet }] }] : [],
            cards: [{
              role_id: opts.roles[0],
              facts: [{ text: "首轮事实", evidence: [{ source_id: src.source_id, quote: src.snippet }] }],
              evaluation: { text: "首轮过于武断的判断", basis_fact_indices: [0] },
            }],
          },
        };
      }
      return {
        value: {
          overview: [],
          cards: [{
            role_id: opts.roles[0],
            facts: [{ text: "修正后事实", evidence: [{ source_id: src.source_id, quote: src.snippet }] }],
            evaluation: { text: "仅基于当前材料，适用范围限于所涉测试任务。", basis_fact_indices: [0] },
          }],
        },
      };
    }
    if (stage === "review") {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return {
          value: {
            overview_reviews: input.overview?.length ? [{ index: 0, valid: true }] : [],
            reviews: [{ role_id: input.cards[0].role_id, valid: false, facts: [{ index: 0, result: "wrong_condition" }] }],
          },
        };
      }
      return {
        value: {
          overview_reviews: [],
          reviews: [{ role_id: input.cards[0].role_id, valid: true, facts: [{ index: 0, result: "supported" }] }],
        },
      };
    }
    return original(stage, input, opts);
  };
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  const out = x.service.peek("c1");
  assert.equal(expertCalls, 2);
  assert.equal(reviewCalls, 2);
  assert.equal(capturedInputs[1].revision.attempt, 1);
  assert.ok(capturedInputs[1].revision.issues.length > 0);
  assert.equal(capturedInputs[1].write_overview, false, "已有综述不应被重写");
  assert.equal(out.overview.length, 1);
  assert.equal(out.overview[0].text, "首轮已通过的综述。");
  assert.equal(out.expert_status, "done");
  assert.equal(out.expert_cards.length, 1);
  assert.equal(out.expert_notice, null);
  assert.equal(out.expert_failure_kind, null);
});

test("service 自动纠正最多执行一次，仍失败时归类为 insufficient_evidence 并给出明确原因", async (t) => {
  const x = setup(t);
  let expertCalls = 0;
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") {
      expertCalls += 1;
      return {
        value: {
          cards: [{
            role_id: opts.roles[0],
            facts: [{ text: "坏引文", evidence: [{ source_id: input.sources[0].source_id, quote: "不存在的引文" }] }],
            evaluation: { text: "结论", basis_fact_indices: [0] },
          }],
        },
      };
    }
    return original(stage, input, opts);
  };
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  const out = x.service.peek("c1");
  assert.equal(expertCalls, 2, "纠正最多触发一次");
  assert.equal(out.expert_status, "degraded");
  assert.deepEqual(out.reason_codes, ["no_verified_cards"]);
  assert.equal(out.expert_failure_kind, "insufficient_evidence");
  assert.match(out.expert_notice, /核验/);
});

test("service 区分空卡片证据不足、模型超时与模型服务异常", async (t) => {
  const x = setup(t);
  let calls = 0;
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") { calls += 1; return { value: { cards: [] } }; }
    return original(stage, input, opts);
  };
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  let out = x.service.peek("c1");
  assert.equal(calls, 1, "明确返回空卡片时不触发纠偏");
  assert.deepEqual(out.reason_codes, ["insufficient_evidence_for_role"]);
  assert.equal(out.expert_failure_kind, "insufficient_evidence");
  assert.match(out.expert_notice, /资料不足/);

  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") return { value: null, degraded: true, reason: "model_timeout" };
    return original(stage, input, opts);
  };
  x.service.start("c1", { scope: "experts", run_id: out.run_id, role_ids: ["economics"] });
  await x.service.wait("c1");
  out = x.service.peek("c1");
  assert.equal(out.expert_failure_kind, "model_error");
  assert.match(out.expert_notice, /超时/);

  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") return new Promise(() => {});
    return original(stage, input, opts);
  };
  const y = setup(t, { limits: { expertsMs: 15 } });
  const origY = y.ai.perspective;
  y.ai.perspective = async (stage, input, opts) => stage === "experts" ? new Promise(() => {}) : origY(stage, input, opts);
  y.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await y.service.wait("c1");
  const deadlineOut = y.service.peek("c1");
  assert.equal(deadlineOut.expert_failure_kind, "model_error");
  assert.match(deadlineOut.expert_notice, /时限/);
});

test("service 构造专家包时过滤 references 中 tier>3 的低档来源", async (t) => {
  const x = setup(t);
  let capturedRefs = null;
  x.search.search = async () => ({
    ok: true,
    results: [...results, { title: "低档参考", url: "https://example.invalid/low", snippet: "星河电脑测试相关。" }],
    notes: { requests: 1, fetched_at: NOW },
  });
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") { capturedRefs = input.references; return { value: { cards: [] } }; }
    return original(stage, input, opts);
  };
  x.service.start("c1", { with_expert: true, role_ids: ["engineering"] });
  await x.service.wait("c1");
  assert.ok(Array.isArray(capturedRefs));
  assert.ok(capturedRefs.every((r) => !(r.tier > 3)));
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

function bootPanel(record) {
  let interval;
  const shadow = new Element(), slot = new Element(), drawer = new Element();
  slot.dataset.role = "perspectives-slot"; drawer.dataset.role = "drawer"; drawer.hidden = false;
  shadow.append(drawer, slot);
  const document = { hidden: false, title: "测试视频", getElementById: () => ({ shadowRoot: shadow }), createElement: (tag) => new Element(tag), addEventListener() {} };
  const g = {
    document,
    location: { origin: "https://www.bilibili.com", pathname: "/video/BVtest/" },
    crypto: { randomUUID: () => "c" },
    URL,
    Date: class extends Date { static now() { return NOW; } },
    setInterval: (fn) => { interval = fn; return 1; },
    clearInterval() {},
    addEventListener() {},
    __aiWatcher: { progress: () => ({ watched_s: 30, chars: 100 }), getState: () => ({ paused: false }), flushForVerify: async () => true },
    chrome: { runtime: { sendMessage: async () => ({ ok: true, data: { enabled: true, auto_enabled: false, ...record } }) } },
  };
  g.globalThis = g; g.window = g;
  new Function(...Object.keys(g), panelSource)(...Object.values(g));
  return {
    slot,
    async tick() { interval(); await new Promise((r) => setImmediate(r)); },
  };
}

test("前端面板区分证据不足、模型异常、自动修正中，且切换角色时不串显失败原因", async () => {
  const base = {
    run_id: "r1",
    core_status: "done",
    expert_available: true,
    roles: [
      { id: "engineering", title: "工程与系统视角", version: "4-overview", questions: [] },
      { id: "economics", title: "经济与成本视角", version: "4-overview", questions: [] },
    ],
    role_ids: ["engineering"],
    evidence: [],
    references: [],
    context: [],
  };

  const insufficient = bootPanel({
    ...base,
    status: "partial",
    expert_status: "degraded",
    expert_failure_kind: "insufficient_evidence",
    expert_notice: "已生成并复核该视角解读，但可用依据未通过核验。",
  });
  await insufficient.tick();
  const insNotice = insufficient.slot.querySelector(".ps-expert-notice");
  assert.ok(insNotice);
  assert.match(insNotice.textContent, /^证据不足：已生成并复核/);
  assert.equal(insNotice.querySelector(".ps-warn"), null);

  // 切换至另一个未失败角色时不串显上一角色的失败提示
  const select = insufficient.slot.querySelector('select[data-focus-key="roles"]');
  select.value = "economics";
  await select.trigger("change");
  assert.equal(insufficient.slot.querySelector(".ps-expert-notice"), null);

  const modelErr = bootPanel({
    ...base,
    status: "partial",
    expert_status: "degraded",
    expert_failure_kind: "model_error",
    expert_notice: "模型响应超时，可稍后重试。",
  });
  await modelErr.tick();
  const errNotice = modelErr.slot.querySelector(".ps-expert-notice");
  assert.ok(errNotice);
  assert.match(errNotice.textContent, /^模型异常：模型响应超时/);
  assert.ok(errNotice.querySelector(".ps-warn"));

  const revising = bootPanel({
    ...base,
    status: "running",
    expert_status: "running",
    stage: "revise",
  });
  await revising.tick();
  assert.match(revising.slot.querySelector(".ps-experts").textContent, /自动修正/);
});
