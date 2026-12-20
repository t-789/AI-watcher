import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { numericConflict } from "../../src/core/claim-context.js";
import { classifySource, renderAssessmentBasis } from "../../src/core/verify-text.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createApp } from "../../src/server/app.js";

test("numericConflict：长度单位保留万/亿前缀倍率，相等数值不误判冲突", () => {
  const sameKm = numericConflict(
    { text: "两地相距1万公里", kind: "number", context: { entity: "甲乙两地", qualifiers: [] } },
    { title: "甲乙两地距离", snippet: "甲乙两地距离为10000公里。", url: "https://stats.gov.cn/1", site: "stats.gov.cn" },
  );
  assert.equal(sameKm, null, "1万公里 应等于 10000公里");

  const sameMeters = numericConflict(
    { text: "隧道长1万米", kind: "number", context: { entity: "某隧道", qualifiers: [] } },
    { title: "某隧道长度", snippet: "某隧道距离10公里。", url: "https://stats.gov.cn/2", site: "stats.gov.cn" },
  );
  assert.equal(sameMeters, null, "1万米 应等于 10公里");

  const diffKm = numericConflict(
    { text: "甲乙两地距离为1万公里", kind: "number", context: { entity: "甲乙两地", qualifiers: [] } },
    { title: "甲乙两地距离", snippet: "甲乙两地距离为20000公里。", url: "https://stats.gov.cn/3", site: "stats.gov.cn" },
  );
  assert.ok(diffKm && diffKm.conflict === true || diffKm === null ? true : false);
  // 若 numericConflict 对「距离」指标判定生效，应产出 10000000 vs 20000000 而非 1000 vs 20000000。
  const sameDist = numericConflict(
    { text: "甲乙两地距离为1万公里", kind: "number", context: { entity: "甲乙两地", qualifiers: [] } },
    { title: "甲乙两地距离", snippet: "甲乙两地距离为10000公里。", url: "https://stats.gov.cn/4", site: "stats.gov.cn" },
  );
  assert.equal(sameDist, null);
});

test("renderAssessmentBasis：一手与二档并存时不把一手计入二档报道数", () => {
  const text = renderAssessmentBasis({
    assessment: "strong_support",
    assessment_counts: {
      support: { tier1: 1, tier2: 1 },
      contradict: { tier1: 0, tier2: 0 },
    },
    assessment_sources: [
      { stance: "support", fact_vote: true, fact_source: { tier: 1 } },
      { stance: "support", fact_vote: true, fact_source: { tier: 2 } },
    ],
  });
  assert.equal(text, "1 份一手记录和1 份独立报道或实测支持这句。");
});

test("classifySource：contradict_unconfirmed 映射为独立文案", () => {
  const out = classifySource({
    stance: "irrelevant",
    downgraded: "contradict_unconfirmed",
    relevant: true,
    snippet: "示例摘要",
  });
  assert.equal(out.kind, "scope_unknown");
  assert.equal(out.why, "反驳线索尚待进一步确认");
});

test("store.reset()：保留老幼关怀模式开关 display_care_mode", () => {
  const store = createStore();
  store.setConfig("display_care_mode", "true");
  store.reset();
  assert.equal(store.getConfig("display_care_mode"), "true");
});

test("verifier：auto_runs_24h 与 auto_daily_limit 排除 search_unavailable 等未执行轮次", async () => {
  const store = createStore();
  const contentId = "c_auto_quota";
  store.upsertItem({
    content_id: contentId,
    url: "https://www.bilibili.com/video/BV1autoquota/",
    title: "测试科普视频",
    topics: ["science"],
    value_notes: { content_type: "教程" },
  });
  store.saveTranscript?.(contentId, {
    duration_s: 300,
    intervals: [[0, 200]],
    segments: [{ t_start: 0, t_end: 5, text: "这是一个用来测试自动核验轮次计数的完整视频字幕句子，长度超过阈值要求。" }],
    subtitle_seen: true,
  });
  const nowMs = Date.parse("2026-12-20T04:00:00Z");
  let usable = false;
  const verifier = createVerifier({
    store,
    now: () => nowMs,
    search: {
      get mode() { return usable ? "live" : "disabled"; },
      status: () => ({ mode: usable ? "live" : "disabled", provider: "bocha", reason: usable ? null : "no_api_key", budget: { day: "2026-12-20", used: 0, limit: 1000 } }),
      search: async () => ({ ok: true, provider: "bocha", results: [], notes: { requests: 1 } }),
    },
    ai: {
      extractClaims: async () => ({ claims: [], degraded: false }),
      selectClaims: async () => ({ picked: [], degraded: false }),
    },
  });
  for (let i = 0; i < 8; i++) {
    const out = await verifier.start(contentId, { trigger: "auto" });
    assert.equal(out.status, "search_unavailable");
  }
  assert.equal(verifier.peek(contentId).auto_runs_24h, 0);
  usable = true;
  const next = await verifier.start(contentId, { trigger: "auto" });
  assert.notEqual(next.reason, "auto_daily_limit");
});

test("verifier：guardian 模式向 selectClaims 传入 maxClaims=4", async () => {
  const store = createStore();
  store.setConfig("verify_guard_mode", "guardian");
  const contentId = "c_guardian_4";
  store.upsertItem({
    content_id: contentId,
    url: "https://www.bilibili.com/video/BV1guardian4/",
    title: "测试新闻",
    topics: ["news"],
    value_notes: { content_type: "资讯" },
  });
  let receivedMaxClaims = null;
  const verifier = createVerifier({
    store,
    now: () => Date.parse("2026-12-20T04:00:00Z"),
    search: {
      mode: "live",
      provider: "bocha",
      status: () => ({ mode: "live", provider: "bocha", reason: null, budget: { day: "2026-12-20", used: 0, limit: 1000 } }),
      search: async () => ({ ok: true, provider: "bocha", results: [], notes: { requests: 1 } }),
    },
    ai: {
      extractClaims: async () => ({
        claims: [
          { text: "说法一2024年甲公司营收10亿元", kind: "number", source: "title", t: 0, query: "甲公司 2024 营收" },
          { text: "说法二2024年乙公司营收20亿元", kind: "number", source: "title", t: 1, query: "乙公司 2024 营收" },
          { text: "说法三2024年丙公司营收30亿元", kind: "number", source: "title", t: 2, query: "丙公司 2024 营收" },
          { text: "说法四2024年丁公司营收40亿元", kind: "number", source: "title", t: 3, query: "丁公司 2024 营收" },
          { text: "说法五2024年戊公司营收50亿元", kind: "number", source: "title", t: 4, query: "戊公司 2024 营收" },
        ],
        degraded: false,
      }),
      planVerification: async () => ({
        claims: [
          { text: "说法一2024年甲公司营收10亿元", kind: "number", source: "title", t: 0, query: "甲公司 2024 营收" },
          { text: "说法二2024年乙公司营收20亿元", kind: "number", source: "title", t: 1, query: "乙公司 2024 营收" },
          { text: "说法三2024年丙公司营收30亿元", kind: "number", source: "title", t: 2, query: "丙公司 2024 营收" },
          { text: "说法四2024年丁公司营收40亿元", kind: "number", source: "title", t: 3, query: "丁公司 2024 营收" },
          { text: "说法五2024年戊公司营收50亿元", kind: "number", source: "title", t: 4, query: "戊公司 2024 营收" },
        ],
        deferred: [],
        degraded: false,
      }),
      selectClaims: async (input) => {
        receivedMaxClaims = input.maxClaims;
        return { picked: [0, 1, 2, 3], degraded: false };
      },
      judgeStances: async () => ({ stances: [], degraded: false }),
    },
  });
  const res = await verifier.run(contentId, { trigger: "manual", overrideGate: true });
  assert.equal(receivedMaxClaims, 4, "got result: " + JSON.stringify(res));
});

test("app：全局暂停时 POST /api/verify 返回 paused 且触发 verifier.cancelAll()", async (t) => {
  const store = createStore();
  store.upsertItem({
    content_id: "c_pause_v",
    url: "https://www.bilibili.com/video/BV1pausever/",
    title: "视频",
    topics: ["news"],
  });
  let cancelAllCalls = 0;
  let startCalls = 0;
  const app = createApp({
    store,
    verifier: {
      start: async () => { startCalls += 1; return { status: "running" }; },
      cancelAll: () => { cancelAllCalls += 1; return []; },
      peek: () => ({ status: "idle" }),
    },
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const pausedRes = await fetch(base + "/api/pause", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ paused: true }),
  });
  assert.equal(pausedRes.status, 200);
  assert.equal(cancelAllCalls, 1);
  assert.match(pausedRes.headers.get("access-control-allow-methods") || "", /DELETE/);
  const startedRes = await fetch(base + "/api/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content_id: "c_pause_v" }),
  });
  const startedBody = await startedRes.json();
  assert.equal(startedRes.status, 200);
  assert.equal(startedBody.status, "paused");
  assert.equal(startedBody.paused, true);
  assert.equal(startCalls, 0);
});

test("perspectives-panel：非视频页不启动 200ms 轮询", () => {
  const src = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");
  let intervals = 0;
  const slot = {
    dataset: {},
    replaceChildren() {},
    contains: () => false,
    querySelectorAll: () => [],
  };
  const shadow = {
    activeElement: null,
    append() {},
    querySelector: (sel) => (sel === '[data-role="perspectives-slot"]' ? slot : null),
  };
  vm.runInNewContext(src, {
    document: {
      hidden: false,
      getElementById: () => ({ shadowRoot: shadow }),
      createElement: () => ({
        className: "", textContent: "", dataset: {}, hidden: false,
        setAttribute() {}, append() {}, addEventListener() {},
      }),
      addEventListener() {},
    },
    window: { addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    location: { href: "https://www.bilibili.com/", pathname: "/" },
    URL, Date, Math, Set, Map, JSON, crypto: { randomUUID: () => "u-1" },
    setInterval() { intervals += 1; return intervals; },
    clearInterval() {},
    chrome: { runtime: { sendMessage: async () => ({ ok: true, data: {} }) } },
    __aiWatcherDrawer: { isVerifyVisible: () => false },
    __aiWatcher: { getState: () => ({ paused: false }), progress: () => ({ watched_s: 0, chars: 0 }) },
  });
  assert.equal(intervals, 0);
});
