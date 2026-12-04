import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createApp } from "../../src/server/app.js";
import { FETCH } from "../../src/core/constants.js";
import { callHttp, startServer } from "./_helpers.mjs";

const T0 = Date.parse("2026-12-04T08:00:00Z");

function makeTestEnv(options = {}) {
  const store = createStore({ file: ":memory:" });
  store.upsertItem({
    content_id: "c_life",
    platform: "bilibili",
    canonical_key: "bilibili.com/video/BVlife1",
    url: "https://www.bilibili.com/video/BVlife1/",
    title: "生活消费评测",
    origin: "synthetic",
    topics: [{ t: "life", w: 1 }],
    value_notes: { content_type: "评测" },
    annotation: { status: "ai" },
  });
  store.upsertItem({
    content_id: "c_tech",
    platform: "bilibili",
    canonical_key: "bilibili.com/video/BVtech1",
    url: "https://www.bilibili.com/video/BVtech1/",
    title: "数码硬件测试",
    origin: "synthetic",
    topics: [{ t: "tech", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai" },
  });
  const claims = [1, 2, 3, 4].map((i) => ({
    text: "第" + i + "句测试事实说明",
    kind: "number",
    t: i * 10,
    query: "测试 " + i,
  }));
  const ai = {
    async extractClaims() { return { claims, degraded: false }; },
    async planVerification() {
      return {
        claims: claims.map((c) => ({ ...c, plan: { query: c.query, anchors: [] } })),
        deferred: [],
        degraded: false,
      };
    },
    async judgeStances({ sources }) {
      return {
        stances: sources.map((s) => ({ source_id: s.source_id, stance: "irrelevant", relevant: true, missing: "date" })),
        degraded: false,
      };
    },
    async refineSearchPlan() {
      return { action: "stop", query: "", reason: "model_stop", degraded: false };
    },
  };
  const search = {
    provider: "bocha",
    mode: "live",
    providerNames: ["bocha"],
    status: () => ({ mode: "live", provider: "bocha", reason: null, budget: {} }),
    async search(q) {
      return {
        ok: true,
        provider: "bocha",
        mode: "live",
        query: q,
        notes: { from_cache: false, fetched_at: T0, dropped: {}, requests: 1 },
        results: [
          { title: "公开报道", url: "https://xinhuanet.com/a/1", snippet: "报道摘要", site: "xinhuanet.com", published_at: "2026-10-01" },
        ],
      };
    },
  };
  let bodyReads = 0;
  const pageReader = {
    async read() {
      bodyReads += 1;
      return { ok: false, reason: "unreachable" };
    },
  };
  const verifier = createVerifier({
    store,
    ai,
    search,
    pageReader,
    bodyFetch: { defaultEnabled: options.defaultBodyFetch ?? false },
    now: () => T0,
  });
  const app = createApp({ store, verifier, clock: { now: () => T0 } });
  return { store, verifier, app, getBodyReads: () => bodyReads };
}

test("GET / POST /api/verify/settings 持久化、参数校验与 peek 策略联动", async (t) => {
  const { store, app } = makeTestEnv();
  const server = await startServer(app);
  t.after(() => {
    server.close();
    store.close();
  });

  const initial = await callHttp(server.url, "GET", "/api/verify/settings");
  assert.equal(initial.status, 200);
  assert.equal(initial.json.mode, "standard");
  assert.equal(initial.json.profile.schedule.min_seconds, 30);
  assert.equal(initial.json.profile.ui.linked_text_size, "standard");

  const bad = await callHttp(server.url, "POST", "/api/verify/settings", { mode: "invalid_mode" });
  assert.equal(bad.status, 400);

  const setLight = await callHttp(server.url, "POST", "/api/verify/settings", { mode: "light" });
  assert.equal(setLight.status, 200);
  assert.equal(setLight.json.mode, "light");
  assert.equal(store.getConfig("verify_guard_mode"), "light");

  const peekLight = await callHttp(server.url, "GET", "/api/verify?peek=1&content_id=c_tech");
  assert.equal(peekLight.status, 200);
  assert.equal(peekLight.json.policy.mode, "light");
  assert.equal(peekLight.json.schedule.min_seconds, 60);
  assert.equal(peekLight.json.gate.status, "not_applicable");

  const setGuardian = await callHttp(server.url, "POST", "/api/verify/settings", { mode: "guardian" });
  assert.equal(setGuardian.status, 200);
  assert.equal(setGuardian.json.mode, "guardian");

  const peekGuardian = await callHttp(server.url, "GET", "/api/verify?peek=1&content_id=c_life");
  assert.equal(peekGuardian.status, 200);
  assert.equal(peekGuardian.json.policy.mode, "guardian");
  assert.equal(peekGuardian.json.policy.ui.plain_copy, true);
  assert.equal(peekGuardian.json.strategy, "agent");
  assert.equal(peekGuardian.json.schedule.min_seconds, 20);
  assert.equal(peekGuardian.json.schedule.max_seconds, 90);
  assert.equal(peekGuardian.json.gate.status, "eligible");
});

test("createVerifier 按护航模式切换 maxClaims（2/3/4）、策略（legacy/agent）与正文补查开关", async (t) => {
  const { store, verifier, getBodyReads } = makeTestEnv({ defaultBodyFetch: false });
  t.after(() => store.close());

  store.setConfig("verify_guard_mode", "light");
  store.upsertItem({
    content_id: "c_news",
    platform: "bilibili",
    canonical_key: "bilibili.com/video/BVnews1",
    url: "https://www.bilibili.com/video/BVnews1/",
    title: "新闻速报",
    origin: "synthetic",
    topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai" },
  });
  const lightOut = await verifier.run("c_news", { force: true, trigger: "manual" });
  assert.equal(lightOut.verifications.length, 2, "light 单轮最多核 2 条");
  assert.equal(lightOut.last_round.strategy, "legacy");
  assert.equal(lightOut.last_round.body_fetch.enabled, false);
  assert.equal(getBodyReads(), 0);

  store.setConfig("verify_guard_mode", "standard");
  const stdOut = await verifier.run("c_tech", { force: true, trigger: "manual" });
  assert.equal(stdOut.verifications.length, 3, "standard 单轮最多核 3 条");
  assert.equal(stdOut.last_round.body_fetch.enabled, false);
  assert.equal(getBodyReads(), 0);

  store.setConfig("verify_guard_mode", "guardian");
  const guardianOut = await verifier.run("c_life", { force: true, trigger: "manual" });
  assert.equal(guardianOut.verifications.length, 4, "guardian 单轮最多核 4 条");
  assert.equal(guardianOut.last_round.guard_mode, "guardian");
  assert.equal(guardianOut.last_round.strategy, "agent");
  assert.equal(guardianOut.last_round.body_fetch.enabled, true);
  assert.equal(guardianOut.last_round.body_fetch.limit_pages, FETCH.maxPagesPerRound);
  assert.ok(getBodyReads() > 0 && getBodyReads() <= FETCH.maxPagesPerRound);
  assert.equal(typeof guardianOut.verifications[0].guardian_summary.badge, "string");
  assert.equal(guardianOut.verifications[0].guardian_summary.assessment, "undetermined");
});
