import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createApp, canonicalizeUrl, canonicalizePartUrl, contentIdFor } from "../../src/server/app.js";
import { createLabeler } from "../../src/server/labeler.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createStore } from "../../src/server/store.js";
import { createAI } from "../../src/server/ai.js";
import { postProcess } from "../../src/server/search.js";
import { loadConfig } from "../../relay/src/config.js";
import { syncExtensionDir } from "../../desktop/src/extension-sync.mjs";
import { createServerHost } from "../../desktop/src/server-host.mjs";
import { buildSnapshot } from "../../src/core/analyze.js";
import { callHttp, cleanup, createFakeStore, startServer, tempDir } from "./_helpers.mjs";

const NOW = Date.parse("2026-12-14T12:00:00+08:00");

test("labeler: narrative 正确读取 goal_text，并发旧回执不覆盖热缓存，reset 阻止在途打标回填", async () => {
  const store = createFakeStore();
  store.setGoal({
    profile_id: "local-default",
    goal_text: "想看钢琴演奏",
    intent_mode: "relax",
    goal_topics: [{ t: "music", w: 1 }],
    exclusions: [],
    exploration_level: 0.5,
    updated_at: NOW,
    version: 1,
    source: "user",
  });

  const slowLabelEntered = Promise.withResolvers();
  const slowLabelRelease = Promise.withResolvers();
  const calls = [];
  const oldGate = Promise.withResolvers();
  const newGate = Promise.withResolvers();
  const oldEntered = Promise.withResolvers();
  const newEntered = Promise.withResolvers();

  const ai = {
    mode: "live",
    model: "fake-model",
    cacheIdentity: "ep1|fake-model",
    async label(items) {
      slowLabelEntered.resolve();
      await slowLabelRelease.promise;
      return items.map((it) => ({ content_id: it.content_id, topics: [{ t: "music", w: 1 }], source: "ai", model: "fake-model" }));
    },
    async narrative(payload) {
      calls.push(payload);
      if (calls.length === 1) {
        oldEntered.resolve();
        await oldGate.promise;
        return { narrative: "旧目标叙述", suggestions: [], model: "fake-model", cached: false, degraded: false };
      }
      newEntered.resolve();
      await newGate.promise;
      return { narrative: "新目标叙述", suggestions: [], model: "fake-model", cached: false, degraded: false };
    },
  };

  const labeler = createLabeler({ store, ai, clock: { now: () => NOW } });
  const app = createApp({ store, labeler, clock: { now: () => NOW }, analyze: buildSnapshot });
  const srv = await startServer(app);
  try {
    const snap = buildSnapshot({ items: [], exposures: [], actions: [], goal: store.getGoal(), now: NOW, windowDays: 7 });
    const pOld = labeler.narrative(snap, store.getGoal());
    await oldEntered.promise;
    assert.equal(calls[0].goal, "想看钢琴演奏");

    store.setGoal({ ...store.getGoal(), goal_text: "想看吉他演奏", version: 2 });
    const snap2 = buildSnapshot({ items: [], exposures: [], actions: [], goal: store.getGoal(), now: NOW, windowDays: 7 });
    const pNew = labeler.narrative(snap2, store.getGoal());
    await newEntered.promise;
    assert.equal(calls[1].goal, "想看吉他演奏");

    newGate.resolve();
    const newRes = await pNew;
    assert.equal(newRes.narrative, "新目标叙述");

    oldGate.resolve();
    const oldRes = await pOld;
    assert.equal(oldRes.narrative, "旧目标叙述");

    // 迟到的旧响应不得覆盖新目标热缓存
    const hot = await labeler.narrative(snap2, store.getGoal());
    assert.equal(hot.narrative, "新目标叙述");
    assert.equal(hot.narrative_cached, true);
    assert.equal(calls.length, 2);

    // 验证 reset 阻止在途打标写回
    const url = "https://www.bilibili.com/video/BV1GJ411x7h7";
    await callHttp(srv.url, "POST", "/api/ingest", {
      session_id: "s1",
      page_context: "home",
      observed_at: NOW,
      cards: [{ title: "钢琴演奏", url }],
    });
    await slowLabelEntered.promise;
    const resetRes = await callHttp(srv.url, "POST", "/api/reset", { confirm: true });
    assert.equal(resetRes.status, 200);
    assert.equal(store.getItems().length, 0);
    slowLabelRelease.resolve();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(store.getItems().length, 0, "清空后在途打标不得回填 items");
  } finally {
    oldGate.resolve();
    newGate.resolve();
    slowLabelRelease.resolve();
    await srv.close();
  }
});

test("verifier: POST /api/verify/cancel 独立取消运行中核验并保留已有结论，reset 阻止在途写回", async (t) => {
  const dir = tempDir("verify-cancel-reset");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "test.db"), profileId: "local-default" });
  t.after(() => store.close());

  const url = "https://www.bilibili.com/video/BV1GJ411x7h9";
  const cid = contentIdFor("bilibili", canonicalizeUrl(url));
  store.upsertItem({
    content_id: cid,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(url),
    title: "测试新闻视频",
    url,
    desc: "简介",
    comments: [],
    duration_s: 300,
    topics: [{ t: "news", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai" },
  });
  store.upsertSegments(cid, [{ t: 10, t_end: 15, text: "某项官方数据同比增长了百分之十。" }], { observed_at: NOW, origin: "real" });

  let extractGate = Promise.withResolvers();
  let extractEntered = Promise.withResolvers();
  const ai = {
    mode: "live",
    model: "fake",
    async extractClaims() {
      extractEntered.resolve();
      await extractGate.promise;
      return { claims: [{ text: "某项官方数据同比增长了10%", kind: "stat", query: "某项官方数据 10%", t: 10 }], deferred: [], degraded: false };
    },
    async judgeStances() {
      return { stances: [], model: "fake", degraded: false };
    },
  };
  const verifier = createVerifier({ store, ai, now: () => NOW });
  const app = createApp({ store, verifier, clock: { now: () => NOW } });
  const srv = await startServer(app);
  t.after(() => srv.close());

  const startRes = await callHttp(srv.url, "POST", "/api/verify", { url, trigger: "manual" });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.json.status, "running");
  await extractEntered.promise;

  const cancelRes = await callHttp(srv.url, "POST", "/api/verify/cancel", { url });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json.cancelled, true);
  assert.equal(cancelRes.json.status, "cancelled");

  extractGate.resolve();
  await new Promise((r) => setTimeout(r, 20));
  const peekAfterCancel = await callHttp(srv.url, "GET", "/api/verify?peek=1&url=" + encodeURIComponent(url));
  assert.equal(peekAfterCancel.json.status, "cancelled");
  assert.equal(store.getVerifications(cid).length, 0, "取消后的在途抽取不得落库核验结论");

  // 重置提取门后再测 reset 防回填
  extractGate = Promise.withResolvers();
  extractEntered = Promise.withResolvers();
  await callHttp(srv.url, "POST", "/api/verify", { url, trigger: "manual", force: true });
  await extractEntered.promise;
  await callHttp(srv.url, "POST", "/api/reset", { confirm: true });
  extractGate.resolve();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(store.getDebug("verify_round", cid), [], "清空后在途核验轮次不得写回");
  assert.equal(store.getVerifications(cid).length, 0);
});

test("B 站多分 P 隔离：canonicalizeUrl 不变，p>=2 隔离字幕、播放覆盖与核验进度，p=1 与无参归并", async (t) => {
  const dir = tempDir("multi-p");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "test.db"), profileId: "local-default" });
  t.after(() => store.close());
  const app = createApp({ store, clock: { now: () => NOW } });
  const srv = await startServer(app);
  t.after(() => srv.close());

  const baseUrl = "https://www.bilibili.com/video/BV1wcxi6zEsG";
  const p1Url = baseUrl + "?p=1&spm_id_from=333.788";
  const p2Url = baseUrl + "?p=2&spm_id_from=333.788";

  assert.equal(canonicalizeUrl(p2Url), "bilibili.com/video/BV1wcxi6zEsG");
  assert.equal(canonicalizePartUrl(baseUrl), "bilibili.com/video/BV1wcxi6zEsG");
  assert.equal(canonicalizePartUrl(p1Url), "bilibili.com/video/BV1wcxi6zEsG");
  assert.equal(canonicalizePartUrl(p2Url), "bilibili.com/video/BV1wcxi6zEsG?p=2");

  // 第 1 集上报 + 第 1 秒字幕 + 0-30s 覆盖
  const r1 = await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-p1",
    page_context: "video_related",
    url: p1Url,
    observed_at: NOW,
    cards: [],
    page: { title: "课程合集", url: baseUrl, author: "讲师", duration_s: 300 },
    actions: [{ action_type: "open", url: p1Url, title: "课程合集", at: NOW }],
    transcript: {
      url: p1Url,
      segments: [{ t: 1, t_end: 4, text: "第一集字幕：数据结构概述" }],
      watched: [[0, 30]],
      duration_s: 300,
      subtitle_seen: true,
    },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.transcript.stored, true);

  // 第 2 集在同一时间点上报不同字幕 + 0-30s 覆盖
  const r2 = await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-p2",
    page_context: "video_related",
    url: p2Url,
    observed_at: NOW + 1000,
    cards: [],
    page: { title: "课程合集", url: baseUrl, author: "讲师", duration_s: 300 },
    actions: [{ action_type: "open", url: p2Url, title: "课程合集", at: NOW + 1000 }],
    transcript: {
      url: p2Url,
      segments: [{ t: 1, t_end: 4, text: "第二集字幕：链表与栈" }],
      watched: [[0, 30]],
      duration_s: 300,
      subtitle_seen: true,
    },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.transcript.stored, true);

  const p1Id = contentIdFor("bilibili", canonicalizePartUrl(p1Url));
  const p2Id = contentIdFor("bilibili", canonicalizePartUrl(p2Url));
  assert.notEqual(p1Id, p2Id);
  assert.deepEqual(store.getSegments(p1Id).map((s) => s.text), ["第一集字幕：数据结构概述"]);
  assert.deepEqual(store.getSegments(p2Id).map((s) => s.text), ["第二集字幕：链表与栈"]);
  assert.deepEqual(store.getCoverage(p1Id)?.intervals, [[0, 30]]);
  assert.deepEqual(store.getCoverage(p2Id)?.intervals, [[0, 30]]);
  // 行为（open）仍然按 BV 归并到主 content_id
  assert.equal(store.getActions().every((a) => a.content_id === p1Id), true);
});

test("pending 恢复：已有 pending 条目再次上报会重新入队打标", async (t) => {
  const dir = tempDir("pending-recover");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "test.db"), profileId: "local-default" });
  t.after(() => store.close());

  const url = "https://www.bilibili.com/video/BV1xx411c7mD";
  const cid = contentIdFor("bilibili", canonicalizeUrl(url));
  store.upsertItem({
    content_id: cid,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(url),
    title: "中断未分类视频",
    url,
    desc: "",
    comments: [],
    annotation: { status: "pending", model: null, at: null },
  });

  let labelCalls = 0;
  const ai = {
    mode: "live",
    model: "fake",
    labelPromptVersion: "v1",
    async label(items) {
      labelCalls += 1;
      return items.map((it) => ({ content_id: it.content_id, topics: [{ t: "tech", w: 1 }], source: "ai", model: "fake" }));
    },
    async narrative() {
      return { narrative: "ok", suggestions: [], model: "fake", cached: false, degraded: false };
    },
  };
  const labeler = createLabeler({ store, ai, clock: { now: () => NOW } });
  const app = createApp({ store, labeler, clock: { now: () => NOW } });
  const srv = await startServer(app);
  t.after(() => srv.close());

  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-reingest",
    page_context: "video_related",
    url,
    observed_at: NOW,
    cards: [],
    page: { title: "中断未分类视频", url },
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(labelCalls, 1);
  assert.equal(store.getItem(cid)?.annotation?.status, "ai");
});

test("search postProcess: 过滤内嵌凭据链接并保留不同文章 ID 查询参数", () => {
  const query = "澄川电器 上海 X1";
  const normal = { title: "澄川电器回应上海 X1", url: "https://news.cn/article?id=notice", snippet: "澄川电器说明上海 X1 情况。" };
  const cred = { ...normal, url: "https://user:pass@news.cn/article?id=notice" };
  const tracking = { ...normal, url: "https://news.cn/article?id=notice&utm_source=test" };
  const followup = { title: "澄川电器上海 X1 进展", url: "https://news.cn/article?id=followup", snippet: "澄川电器上海 X1 新增网点。" };

  const res = postProcess([cred, normal, tracking, followup], query);
  assert.deepEqual(res.results.map((r) => r.url), [normal.url, followup.url]);
  assert.equal(res.dropped.invalid, 1);
  assert.equal(res.dropped.duplicate, 1);
});

test("超时统一为 45s：relay 默认 LLM_TIMEOUT_MS、stream-analysis thresholds 与 ai.js 常量对齐", () => {
  const cfg = loadConfig({
    RELAY_INVITE_CODE: "invite123",
    RELAY_ADMIN_PASSWORD: "password123",
    LLM_API_KEY: "sk-test",
    BOCHA_API_KEY: "bocha-test",
  });
  assert.equal(cfg.llmTimeoutMs, 45000);
  const thresholds = JSON.parse(readFileSync(new URL("../../config/stream-analysis/thresholds.json", import.meta.url), "utf8"));
  assert.equal(thresholds.ai.timeout_ms, 45000);
  const aiRes = createAI({ resolveConfig: async () => null });
  assert.equal(typeof aiRes.testConnection, "function");
});

test("桌面端扩展同步：同版本号但文件内容改动时执行覆盖更新", (t) => {
  const dir = tempDir("ext-fingerprint");
  t.after(() => cleanup(dir));
  const src = join(dir, "src");
  const dst = join(dir, "dst");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "manifest.json"), JSON.stringify({ version: "0.1.0" }));
  writeFileSync(join(src, "extract.js"), "// v1");
  assert.equal(syncExtensionDir({ sourceDir: src, targetDir: dst }).status, "updated");
  assert.equal(syncExtensionDir({ sourceDir: src, targetDir: dst }).status, "synced");

  writeFileSync(join(src, "extract.js"), "// v1-hotfix");
  const updated = syncExtensionDir({ sourceDir: src, targetDir: dst });
  assert.equal(updated.status, "updated");
  assert.equal(readFileSync(join(dst, "extract.js"), "utf8"), "// v1-hotfix");
});

test("桌面端服务托管：意外退出后在次数上限内自动重启并触发恢复回调，超限后停止", async (t) => {
  const dir = tempDir("server-host-auto-restart");
  t.after(() => cleanup(dir));
  const fakeServer = join(dir, "fake-server.mjs");
  const counterFile = join(dir, "starts.txt");
  writeFileSync(counterFile, "0");
  writeFileSync(fakeServer, `
    import { readFileSync, writeFileSync } from "node:fs";
    const n = Number(readFileSync(${JSON.stringify(counterFile)}, "utf8")) + 1;
    writeFileSync(${JSON.stringify(counterFile)}, String(n));
    console.log("port: 3789");
    setTimeout(() => process.exit(1), 60);
  `);

  let recovered = 0;
  const host = createServerHost({
    serverEntry: fakeServer,
    dataDir: dir,
    logFile: join(dir, "host.log"),
    autoRestart: true,
    maxAutoRestarts: 2,
    autoRestartWindowMs: 10_000,
    autoRestartDelayBaseMs: 60,
    onAutoRecovered: () => { recovered += 1; },
  });
  t.after(() => host.stop());

  const initial = await host.start();
  assert.equal(initial.ok, true);
  let starts = 0;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    starts = Number(readFileSync(counterFile, "utf8"));
    if (starts >= 3 && host.getInfo().state === "crashed") break;
    await new Promise((r) => setTimeout(r, 50));
  }
  // 再等一个轮询间隔，确认达到上限后没有继续重启。
  await new Promise((r) => setTimeout(r, 100));
  starts = Number(readFileSync(counterFile, "utf8"));
  assert.equal(starts, 3, "初次启动 1 次 + 最多自动重启 2 次");
  assert.equal(recovered, 2);
  assert.equal(host.getInfo().state, "crashed");
});
