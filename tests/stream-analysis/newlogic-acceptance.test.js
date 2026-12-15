import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { runModels } from "../../src/core/stream-analysis/newlogic/index.mjs";
import { buildLedgers } from "../../src/core/stream-analysis/newlogic/02_ledger.mjs";
import { buildFactSheet } from "../../src/core/stream-analysis/expression/facts.js";
import { createExpress } from "../../src/server/stream-analysis/express.js";
import { createStreamAnalysis } from "../../src/server/stream-analysis/index.js";
import { expressionFixture, supplyTrace } from "./newlogic-scenarios.mjs";
import { callHandler } from "../datasets/offline-http.mjs";
import { panelNode } from "../datasets/panel-dom.mjs";
import { cleanup, tempDir } from "../server/_helpers.mjs";

test("新版供给、直接打开条目、重复判定与事实单按固定轨迹一致", () => {
  const trace = supplyTrace();
  const { items } = buildLedgers(trace);
  const direct = items.get(trace.currentBvid);
  assert.equal(direct.n_exposures, 0);
  assert.ok(direct.unobserved.includes("not_rendered"));
  assert.equal(direct.opens.length, 1);
  assert.equal(direct.plays[0]?.play_seconds, 20);

  const result = runModels(trace);
  assert.equal(result.supply.n, 20);
  assert.deepEqual(result.supply.tier, { home: 0.75, video_related: 0.25 });
  assert.deepEqual(result.supply.comp, { 知识: 0.75, 科技: 0.25 });
  assert.equal(result.supply.rep_run, 15);
  assert.equal(result.supply.rep_up, 0.75);
  const duplicate = result.claims.find(({ id }) => id === "C09");
  assert.deepEqual(duplicate?.inputs, ["supply"]);
  const fact = buildFactSheet(result).claims.find(({ id }) => id === "C09");
  assert.ok(fact?.stats.some(({ tokens }) => tokens.includes("15")));
  assert.ok(fact?.stats.some(({ id, text }) => id === "C09.up" && text.includes("75%")));
});

test("正式入口下仅打开、仅播放和仅搜索均进对应账本，视频页相关推荐不进首页供给", async () => {
  const { now } = supplyTrace();
  const dir = tempDir("brw-entry");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => now });
  const get = (resource) => callHandler(mine.handle, "GET", "/api/mine/" + resource);
  async function ingest(page_context, items, events) {
    const result = await callHandler(mine.handle, "POST", "/api/mine/ingest", { origin: "synthetic", session_id: "supply-accounting",
      page_context, observed_at: now, items, events });
    assert.equal(result.status, 200);
    return result.body.accepted;
  }
  const [a, b, openOnly, playOnly] = ["BVsource0001", "BVsource0002", "BVopened0001", "BVplayed0001"];
  const item = (bvid, up_mid) => ({ bvid, up_mid, tid: 36, duration_s: 300, title: "合成技术课程", url: "https://www.bilibili.com/video/" + bvid });
  const impression = (bvid, index) => ({ kind: "impression", bvid, at: now - 120_000 + index * 5000,
    entry_index: index, rank: index + 1, visible_ms: 3500, visible_ratio: 0.75 });
  try {
    assert.deepEqual(await ingest("home", [item(a, "up-a"), item(b, "up-b")], [impression(a, 0), impression(a, 1), impression(b, 2)]),
      { events: 3, plays: 0 });
    assert.deepEqual(await ingest("video_related", [], [impression(a, 3)]), { events: 1, plays: 0 });
    const before = (await get("profile")).body;
    assert.equal(before.supply.n, 3, "视频页相关推荐不计入首页推荐供给");
    assert.deepEqual(before.supply.tier, { home: 1 });
    assert.equal(before.supply.rep_up, 0.6667);

    assert.deepEqual(await ingest("video_related", [item(openOnly, "up-c"), item(playOnly, "up-d")], [
      { kind: "open", bvid: openOnly, at: now - 60_000 },
      { kind: "play", bvid: playOnly, at: now - 40_000, play_seconds: 20, progress_ratio: 0.2 },
      { kind: "search", keyword: "公开课程", at: now - 20_000 },
    ]), { events: 2, plays: 1 });
    const after = (await get("profile")).body;
    assert.equal(after.supply.n, before.supply.n);
    assert.deepEqual(after.supply.tier, before.supply.tier);
    assert.equal(after.supply.rep_up, before.supply.rep_up);
    assert.equal(after.facts.window.items, before.facts.window.items + 2);
    assert.equal(after.facts.behavior.accepted, 1);
    assert.equal(after.facts.behavior.plays, 1);
    assert.equal(after.facts.behavior.searches, 1);

    const result = await get("export");
    assert.equal(result.status, 200);
    const rows = result.text.trim().split("\n").map((line) => JSON.parse(line));
    const rowsOf = (kind) => rows.filter((row) => row.kind === kind);
    const ledgers = buildLedgers({ now, items: rowsOf("items"), impressions: rowsOf("impressions"),
      opens: rowsOf("opens"), plays: rowsOf("plays") }).items;
    for (const [id, opens, plays] of [[openOnly, 1, 0], [playOnly, 0, 1]]) {
      const ledger = ledgers.get(id);
      assert.equal(ledger.n_exposures, 0);
      assert.ok(ledger.unobserved.includes("not_rendered"));
      assert.deepEqual([ledger.opens.length, ledger.plays.length], [opens, plays]);
    }
  } finally {
    mine?.close();
    cleanup(dir);
  }
});

test("新版无计划保持未知，悬浮球前瞻弃判；有数据无结论独立于未配置", async () => {
  const trace = supplyTrace();
  const result = runModels(trace);
  assert.equal(result.gaps.length, 2);
  assert.ok(result.gaps.every(({ state }) => state === "unknown"));
  assert.equal(result.intentForm.state, "unknown");
  assert.equal(result.intentForm.reason, "no_goal");
  assert.equal(result.prospective ?? null, null);

  const { sheet } = expressionFixture();
  const express = createExpress({ ai: { mode: "degraded", rawChat: () => assert.fail("不应调用模型") } });
  const dataWithoutClaims = { ...sheet, window: { n: 30 }, claims: [], judgements: { main: [], support: [] } };
  assert.equal((await express.express(dataWithoutClaims)).reason, "no_claims");
  assert.equal((await express.express(sheet)).reason, "no_key");
});

test("新版表述失败可以恢复，未配置及失败回执不进入成功缓存", async () => {
  const { sheet, good } = expressionFixture();
  let calls = 0;
  const ai = { mode: "degraded", async rawChat() {
    calls += 1;
    if (calls === 1) throw new Error("模拟模型故障");
    return good;
  } };
  const express = createExpress({ ai });
  assert.equal((await express.express(sheet)).reason, "no_key");
  assert.equal(calls, 0);
  ai.mode = "live";
  const failed = await express.express(sheet);
  assert.equal(failed.reason, "failed");
  assert.equal(failed.cached, false);
  const recovery = await express.express(sheet);
  assert.equal(recovery.available, true);
  assert.equal(recovery.cached, false);
  assert.equal((await express.express(sheet)).cached, true);
  assert.equal(calls, 2);
});

test("新版拒绝错绑依据和推断平台意图，合格表述保留事实绑定", async () => {
  const { sheet, good } = expressionFixture();
  let reply = { ...good, evidence: good.evidence.map(({ claim_id }, index) => ({ claim_id, text: good.evidence[1 - index].text })) };
  const express = createExpress({ ai: { mode: "live", rawChat: async () => reply } });
  const mismatch = await express.express(sheet);
  assert.equal(mismatch.reason, "noncompliant");
  assert.equal(mismatch.attempts, 6);
  assert.deepEqual(mismatch.evidence, []);
  reply = { ...good, readout: [good.readout[0], "平台想让你多看同一类。", good.readout[2], good.readout[3]] };
  assert.equal((await express.express(sheet)).reason, "noncompliant");
  reply = good;
  const accepted = await express.express(sheet);
  assert.equal(accepted.available, true);
  assert.equal(accepted.cached, false);
  assert.deepEqual(accepted.evidence, good.evidence);
});

test("新版分别核对样本门槛、有数据无结论与页面依据", async () => {
  const { now } = supplyTrace();
  const categories = ["知识", "科技", "音乐", "生活", "游戏", "体育"];
  const items = Array.from({ length: 24 }, (_, i) => ({ bvid: "sample-" + i, cat_l1: categories[i % 6], up_mid: "author-" + i, duration_s: 300 }));
  const impressions = items.map(({ bvid }, i) => ({ bvid, session_id: "sample", at: now - 240_000 + i * 5000,
    page_context: "home", visible_ms: 3500, visible_ratio: 0.75 }));
  const goal = { goal_text: "读完一条公开课程", intent_mode: "skill" };
  const insufficient = runModels({ now, goal, items, impressions: impressions.slice(0, 19) });
  assert.equal(insufficient.intentForm.state, "unknown");
  assert.equal(insufficient.intentForm.reason, "few_samples");
  const enough = runModels({ now, goal, items, impressions: impressions.slice(0, 20) });
  assert.notEqual(enough.intentForm.reason, "few_samples");
  const noFinding = runModels({ now, items, impressions });
  assert.equal(noFinding.supply.n, 24);
  assert.deepEqual(noFinding.claims, []);

  const { sheet, good } = expressionFixture();
  const express = createExpress({ ai: { mode: "live", rawChat: async () => good } });
  const pageSource = readFileSync(new URL("../../extension/content/stream-analysis-panel.js", import.meta.url), "utf8");
  async function render(expression) {
    const target = panelNode("div");
    const runtime = { document: { createElement: panelNode, getElementById: () => null }, setTimeout() {}, clearTimeout() {},
      chrome: { runtime: { sendMessage(_msg, reply) { reply({ ok: true, data: { expression, ai: { has_key: true } } }); } } } };
    vm.runInNewContext(pageSource, runtime, { filename: "stream-analysis-panel.js" });
    runtime.__aiWatcherStreamAnalysis.render(target);
    await setImmediate();
    return target.children[0].children;
  }
  const [readout, evidence] = await render(await express.express(sheet));
  assert.ok(readout.textContent.includes(good.readout[0]));
  for (const fact of good.evidence) {
    assert.ok(evidence.textContent.includes(fact.text));
    assert.ok(!readout.textContent.includes(fact.text));
  }
  const noClaims = await express.express(buildFactSheet(noFinding));
  assert.equal(noClaims.reason, "no_claims");
  assert.match((await render(noClaims))[0].textContent, /没有能立住的结论/);
});

test("浏览分析正式接口保留打开和播放，前瞻弃判时不返回球环", async () => {
  const { now } = supplyTrace();
  const dir = tempDir("brw-api");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => now });
  try {
    const bvid = "BVdirect0001";
    const url = "https://www.bilibili.com/video/" + bvid;
    const ingest = await callHandler(mine.handle, "POST", "/api/mine/ingest", { origin: "synthetic",
      session_id: "open-only-session", page_context: "video_related", observed_at: now,
      items: [{ bvid, url, title: "公开课程合成样本" }],
      events: [{ kind: "open", bvid, at: now - 1500 }, { kind: "play", bvid, at: now - 500, play_seconds: 20 }],
    });
    assert.equal(ingest.status, 200);
    const profile = await callHandler(mine.handle, "GET", "/api/mine/profile");
    assert.equal(profile.body.models_version, "newlogic/v1");
    assert.equal(profile.body.supply.n, 0);
    assert.equal(profile.body.facts.behavior.accepted, 1);
    assert.equal(profile.body.facts.behavior.plays, 1);
    const ball = await callHandler(mine.handle, "GET", "/api/mine/ball?bvid=" + bvid);
    assert.equal(ball.status, 200);
    assert.equal(ball.body.prospective, null);
    assert.equal(ball.body.ball, null);
  } finally {
    mine?.close();
    cleanup(dir);
  }
});
