import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { VERIFY } from "../../src/core/constants.js";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { panelNode } from "../datasets/panel-dom.mjs";

const start = Date.parse("2026-12-08T23:55:00+08:00");
const day = 86_400_000;
const contentId = "rolling-budget-video";
const modes = [
  { mode: "light", threshold: 150, cooldown: 90_000, chars: 180 },
  { mode: "standard", threshold: 120, cooldown: 60_000, chars: 120 },
  { mode: "guardian", threshold: 72, cooldown: 45_000, chars: 80 },
];

function seedVideo(store, id) {
  store.upsertItem({ content_id: id, title: "望山气象观测记录", origin: "synthetic", topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
}

async function setup(t, mode) {
  const store = createStore({ file: ":memory:" });
  t.after(() => store.close());
  const clock = { now: start };
  let calls = 0;
  const verifier = createVerifier({ store, now: () => clock.now, ai: { async extractClaims() {
    calls += 1;
    return { claims: [], degraded: false };
  } } });
  const app = createApp({ store, verifier, clock: { now: () => clock.now } });
  const saved = await callHandler(app, "POST", "/api/verify/settings", { mode });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.mode, mode);
  seedVideo(store, contentId);
  return {
    clock, store, app,
    calls: () => calls,
    cover(seconds) { store.setCoverage({ content_id: contentId, intervals: [[0, seconds]], duration_s: 600, subtitle_seen: true }); },
    subtitle(t, count, char = "字") { store.upsertSegments(contentId, [{ t, text: char.repeat(count) }]); },
    async attempt() {
      const result = await verifier.start(contentId, { trigger: "auto" });
      if (result.status === "running") {
        await verifier.run(contentId, { trigger: "auto" });
        assert.equal(verifier.peek(contentId).policy.mode, mode);
      }
      return result.reason ?? result.status;
    },
  };
}

test("设置三档后，播放门槛、冷却与新字幕按该档规则执行", async (t) => {
  for (const { mode, threshold, cooldown, chars } of modes) {
    await t.test(mode, async (t) => {
      const h = await setup(t, mode);
      h.cover(threshold - 1);
      assert.equal(await h.attempt(), "need_watch");
      assert.equal(h.calls(), 0);
      h.cover(threshold);
      h.subtitle(1, 200);
      assert.equal(await h.attempt(), "running");
      h.clock.now = start + cooldown - 1;
      h.subtitle(2, chars - 1, "研");
      assert.equal(await h.attempt(), "cooldown");
      h.clock.now += 1;
      assert.equal(await h.attempt(), "need_new_text");
      h.subtitle(2, chars, "研");
      assert.equal(await h.attempt(), "running");
      assert.equal(h.calls(), 2);
    });
  }
});

async function tryPopup({ source, app, clock, bvid, id = contentId, stored = {} }) {
  let tick;
  let openCount = 0;
  let peeks = 0;
  const pane = panelNode("div");
  vm.runInNewContext(source, {
    document: { getElementById: () => ({ shadowRoot: { querySelector: () => pane, appendChild() {} } }),
      createElement: panelNode, createTextNode: (text) => text },
    Date: class extends Date { static now() { return clock.now; } },
    location: new URL("https://www.bilibili.com/video/" + bvid), URL, URLSearchParams,
    setInterval(fn) { tick = fn; },
    __aiWatcherDrawer: { mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false, openVerify() { openCount += 1; } },
    chrome: { storage: { local: {
      async get(key) { return { [key]: structuredClone(stored[key]) }; },
      async set(patch) { Object.assign(stored, structuredClone(patch)); },
    } }, runtime: { async sendMessage(msg) {
      if (msg.type !== "verify") return { ok: false };
      peeks += 1;
      const fresh = await callHandler(app, "GET", "/api/verify?peek=1&content_id=" + id);
      return { ok: fresh.status === 200, data: fresh.body };
    } } },
  }, { filename: "verify-panel.js" });
  tick();
  await setImmediate();
  clock.now += 60_000;
  tick();
  await setImmediate();
  return { peeks, openCount };
}

function saveContradiction(store, votes, id = contentId) {
  const claim = { text: "望山站昨日降水量为十毫米", kind: "number", t: 1 };
  const result = { claim, verdict: "contradicted", source_policy_version: VERIFY.sourcePolicyVersion,
    assessment_version: 1, assessment: "strong_contradict", auto_open_eligible: votes === 2,
    assessment_counts: { contradict: { tier1: 1, tier2: votes - 1 } } };
  store.upsertVerification({ content_id: id, claim_text: claim.text, claim_kind: claim.kind, claim_t: claim.t,
    checked_at: start, verdict: result.verdict, result });
}

test("扩展轮询使用设置保存后的服务端策略按档位展开", async (t) => {
  const source = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
  const matrix = [
    { mode: "light", votes: 2, opens: false },
    { mode: "standard", votes: 1, opens: false },
    { mode: "standard", votes: 2, opens: true },
    { mode: "guardian", votes: 1, opens: true },
  ];
  for (const { mode, votes, opens } of matrix) {
    await t.test(mode + "/" + votes, async (t) => {
      const { store, app, clock } = await setup(t, mode);
      saveContradiction(store, votes);
      const current = await callHandler(app, "GET", "/api/verify?peek=1&content_id=" + contentId);
      assert.equal(current.status, 200);
      assert.equal(current.body.policy.mode, mode);
      assert.equal(current.body.popup === 0, opens);

      const popup = await tryPopup({ source, app, clock, bvid: "BVtest000001" });
      assert.ok(popup.peeks >= 1);
      assert.equal(popup.openCount, opens ? 1 : 0);
    });
  }
});

test("同一日四个不同合资格视频均展开，回访首条仍去重", async (t) => {
  const source = readFileSync(new URL("../../extension/content/verify-panel.js", import.meta.url), "utf8");
  const { store, app, clock } = await setup(t, "guardian");
  clock.now = Date.parse("2026-12-08T12:00:00+08:00");
  const stored = {};
  const ids = ["BVtest000001", "BVtest000002", "BVtest000003", "BVtest000004"];
  for (const bvid of ids) {
    seedVideo(store, bvid);
    saveContradiction(store, 1, bvid);
    const result = await tryPopup({ source, app, clock, bvid, id: bvid, stored });
    assert.equal(result.openCount, 1, bvid);
  }
  assert.equal((await tryPopup({ source, app, clock, bvid: ids[0], id: ids[0], stored })).openCount, 0);
});

test("三档第七次都受每视频滚动预算限制，满二十四小时才释放最早轮次", async (t) => {
  for (const { mode, threshold, cooldown } of modes) {
    await t.test(mode, async (t) => {
      const h = await setup(t, mode);
      h.cover(threshold);
      for (let i = 0; i < 6; i += 1) {
        h.clock.now = start + i * cooldown;
        h.subtitle(i + 1, 195, String(i));
        assert.equal(await h.attempt(), "running");
      }
      h.subtitle(7, 195, "新");
      h.clock.now = start + day - 1;
      assert.equal(await h.attempt(), "auto_daily_limit");
      assert.equal(h.calls(), 6);
      h.clock.now += 1;
      assert.equal(await h.attempt(), "running");
      assert.equal(h.calls(), 7);
    });
  }
});
