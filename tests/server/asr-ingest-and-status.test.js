import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { startServer, callHttp, tempDir, cleanup } from "./_helpers.mjs";

const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const ID1 = contentIdFor("bilibili", canonicalizeUrl(URL1));

test("store：旧库无 source 列时自动迁移，且 CC 优先于 ASR（ASR 不覆盖 CC，CC 可覆盖 ASR）", (t) => {
  const dir = tempDir("asr-store-mig");
  t.after(() => cleanup(dir));
  const dbFile = join(dir, "legacy.db");

  // 模拟旧表结构（不含 source 列）
  const legacyDb = new DatabaseSync(dbFile);
  legacyDb.exec(`
    CREATE TABLE transcript_segments (
      content_id TEXT NOT NULL,
      t_ms INTEGER NOT NULL,
      t_end_ms INTEGER,
      text TEXT,
      observed_at INTEGER,
      origin TEXT,
      PRIMARY KEY (content_id, t_ms)
    );
    INSERT INTO transcript_segments (content_id, t_ms, t_end_ms, text, observed_at, origin)
    VALUES ('${ID1}', 1000, 3000, '旧字幕句子', 100, 'real');
  `);
  legacyDb.close();

  const store = createStore({ file: dbFile });
  t.after(() => store.close());

  const initial = store.getSegments(ID1);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].source, "cc");

  // ASR 不能覆盖同时间戳 CC
  store.upsertSegments(ID1, [{ t: 1, t_end: 5, text: "ASR 误写", source: "asr" }], { observed_at: 200 });
  // ASR 可以写入新时间戳
  store.upsertSegments(ID1, [{ t: 10, t_end: 13, text: "ASR 新句", source: "asr" }], { observed_at: 200 });

  let segs = store.getSegments(ID1);
  assert.equal(segs.find((s) => s.t === 1).text, "旧字幕句子");
  assert.equal(segs.find((s) => s.t === 1).source, "cc");
  assert.equal(segs.find((s) => s.t === 10).text, "ASR 新句");
  assert.equal(segs.find((s) => s.t === 10).source, "asr");

  // 官方 CC 可以覆盖同时间戳 ASR
  store.upsertSegments(ID1, [{ t: 10, t_end: 14, text: "官方 CC 字幕", source: "cc" }], { observed_at: 300 });
  segs = store.getSegments(ID1);
  assert.equal(segs.find((s) => s.t === 10).text, "官方 CC 字幕");
  assert.equal(segs.find((s) => s.t === 10).source, "cc");
});

test("ingest transcript：source=asr 落库且不把 subtitle_seen 置为 true，返回值保持兼容三字段", async (t) => {
  const store = createStore();
  let nowMs = 1_700_000_000_000;
  let asrState = { installed: true, enabled: true, running: true, state: "running" };
  const app = createApp({
    store,
    clock: { now: () => nowMs },
    asrStatus: () => asrState,
  });
  const server = await startServer(app);
  t.after(() => server.close());

  await callHttp(server.url, "POST", "/api/ingest", {
    session_id: "s1",
    page_context: "video_related",
    url: URL1,
    observed_at: nowMs,
    cards: [],
    page: { title: "测试视频", url: URL1, author: "UP", desc: "", comments: [], duration_s: 120 },
  });

  const res = await callHttp(server.url, "POST", "/api/ingest", {
    session_id: "s1",
    page_context: "video_related",
    url: URL1,
    observed_at: nowMs + 1000,
    cards: [],
    transcript: {
      url: URL1,
      source: "asr",
      subtitle_seen: false,
      watched: [],
      duration_s: 120,
      segments: [{ t: 12.5, t_end: 15.2, text: "今年芯片销量增长了百分之二十" }],
    },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.transcript, { stored: true, segments: 1, watched_s: 0 });

  const segs = store.getSegments(ID1);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].source, "asr");
  assert.equal(store.getCoverage(ID1).subtitle_seen, false);

  const st = await callHttp(server.url, "GET", "/api/status");
  assert.equal(st.status, 200);
  assert.deepEqual(st.json.asr, asrState);
});

test("POST /api/playback-state：TTL 过期失效，全局暂停或重置时清空", async (t) => {
  const store = createStore();
  let nowMs = 1_700_000_000_000;
  const app = createApp({ store, clock: { now: () => nowMs } });
  const server = await startServer(app);
  t.after(() => server.close());

  const pbRes = await callHttp(server.url, "POST", "/api/playback-state", {
    session_id: "s1",
    url: URL1,
    bvid: "BV1wcxi6zEsG",
    title: "测试视频",
    current_time: 12.3,
    duration_s: 300,
    playback_rate: 1.25,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });
  assert.equal(pbRes.status, 200);
  const got = app.getPlaybackState();
  assert.equal(got.bvid, "BV1wcxi6zEsG");
  assert.equal(got.playback_rate, 1.25);

  // 超过 6 秒 TTL 失效
  nowMs += 7000;
  assert.equal(app.getPlaybackState(), null);

  // 重新上报，然后全局暂停清空
  await callHttp(server.url, "POST", "/api/playback-state", {
    url: URL1,
    bvid: "BV1wcxi6zEsG",
    current_time: 20,
    paused: false,
    visible: true,
  });
  assert.ok(app.getPlaybackState());
  await callHttp(server.url, "POST", "/api/pause", { paused: true });
  assert.equal(app.getPlaybackState(), null);
  assert.equal(app.isPaused(), true);
});

test("GET /api/verify：transcript 披露 has_asr / asr_segments / cc_segments", async (t) => {
  const store = createStore();
  store.upsertItem({
    content_id: ID1,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(URL1),
    title: "科普视频",
    url: URL1,
    duration_s: 300,
    topics: [{ t: "science", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai", model: "m", at: 1 },
  });
  store.upsertSegments(ID1, [
    { t: 5, t_end: 8, text: "第一句 ASR 识别结果", source: "asr" },
    { t: 15, t_end: 18, text: "第二句 CC 字幕", source: "cc" },
  ]);
  store.setCoverage({ content_id: ID1, intervals: [[0, 60]], duration_s: 300, subtitle_seen: true, updated_at: 1 });

  const verifier = createVerifier({
    store,
    ai: {
      extractClaims: async () => ({ claims: [], model: "m", degraded: false, truncated: false }),
    },
  });
  const app = createApp({ store, verifier });
  const server = await startServer(app);
  t.after(() => server.close());

  const peekRes = await callHttp(server.url, "GET", "/api/verify?peek=1&content_id=" + ID1);
  assert.equal(peekRes.status, 200);
  assert.equal(peekRes.json.transcript.has_asr, true);
  assert.equal(peekRes.json.transcript.asr_segments, 1);
  assert.equal(peekRes.json.transcript.cc_segments, 1);
});
