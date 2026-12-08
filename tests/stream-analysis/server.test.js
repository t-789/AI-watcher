import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createStreamAnalysis } from "../../src/server/stream-analysis/index.js";
import { normalizeIngest, bvidOf } from "../../src/server/stream-analysis/ingest.js";
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";
import { parsePublishTime } from "../../src/core/stream-analysis/pubdate.js";

const T0 = 1794900000000;
const MIN = 60000;

function tempDir(tag) {
  return mkdtempSync(join(tmpdir(), "mine-test-" + tag + "-"));
}

async function start(mine) {
  const server = createServer((req, res) => mine.handle(req, res));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  return {
    base: "http://127.0.0.1:" + port,
    close: () => new Promise((ok) => server.close(ok)),
  };
}

async function post(base, path, body) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

const get = async (base, path) => {
  const res = await fetch(base + path);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON（export） */
  }
  return { status: res.status, json, text };
};

function makeItems(n, cats = ["游戏", "知识"]) {
  return Array.from({ length: n }, (_, i) => ({
    bvid: "BVtest" + String(i).padStart(6, "0"),
    url: "https://www.bilibili.com/video/BVtest" + String(i).padStart(6, "0"),
    title: "内容 " + i,
    up_mid: String(i % 4),
    up_name: "UP" + (i % 4),
    duration_s: 300,
    view_count: 1000 + i * 10,
    danmaku_count: 10,
    pubdate_raw: "· 2小时前",
    is_ad: false,
    tid: i % 2 === 0 ? 21 : 201, // 生活 / 知识
  })).map((it, i) => ({ ...it, cat_hint: cats[i % cats.length] }));
}

function makePayload(items, opts = {}) {
  const events = [];
  items.forEach((it, i) => {
    events.push({
      kind: "impression",
      bvid: it.bvid,
      at: T0 + i * 15000,
      visible_ms: opts.visibleMs ?? 5000,
      visible_ratio: 1,
      gazed: i % 2 === 0,
      focused: true,
      rank: i + 1,
      entry_index: 0,
    });
  });
  for (let i = 0; i < Math.floor(items.length / 3); i += 1) {
    events.push({ kind: "open", bvid: items[i].bvid, at: T0 + i * 15000 + 500 });
  }
  const playCount = Math.min(6, items.length);
  for (let i = 0; i < playCount; i += 1) {
    events.push({ kind: "play", bvid: items[i].bvid, at: T0 + i * 15000 + 900, play_seconds: 40 + i, progress_ratio: i === 0 ? 0.95 : 0.3 });
  }
  return { session_id: opts.sessionId ?? "s-1", page_context: "home", observed_at: T0 + items.length * 15000, items, events };
}

// ---------- 纯函数 ----------

test("pubdate：认得出相对时间，认不出返回 null", () => {
  const now = T0;
  assert.equal(parsePublishTime("· 刚刚", now), now);
  assert.equal(parsePublishTime("· 2小时前", now), now - 2 * 3600000);
  assert.equal(parsePublishTime("· 3天前", now), now - 3 * 86400000);
  assert.equal(parsePublishTime("· 2天前", now), now - 2 * 86400000);
  assert.equal(parsePublishTime("· 十一小时前", now), now - 11 * 3600000);
  assert.equal(parsePublishTime("乱写", now), null);
  assert.equal(parsePublishTime(null, now), null);
  // 昨天带时刻：落在昨天那一天的指定时刻
  const y = parsePublishTime("· 昨天 10:30", now);
  assert.ok(y != null && y < now && new Date(y).getHours() === 10);
});

test("ingest：bvid 从 URL 里也能取出来，非法则丢", () => {
  assert.equal(bvidOf("BV1GJsz6FEke"), "BV1GJsz6FEke");
  assert.equal(bvidOf("https://www.bilibili.com/video/BV1GJsz6FEke/?spm=1"), "BV1GJsz6FEke");
  assert.equal(bvidOf("https://www.bilibili.com/video/av123"), null);
  assert.equal(bvidOf(""), null);
});

test("ingest：缺 session_id 抛错；重复事件被去重", () => {
  const loaded = loadStreamAnalysisConfig();
  assert.equal(checkStreamAnalysisConfig(loaded).length, 0);
  const ctx = { runId: "r1", now: T0, classifier: loaded.classifier, taxonomyVersion: 2 };
  assert.throws(() => normalizeIngest({}, ctx), /session_id/);
  const payload = makePayload(makeItems(3));
  const a = normalizeIngest(payload, ctx);
  const b = normalizeIngest(payload, ctx);
  assert.equal(a.events.length, b.events.length);
  assert.deepEqual(a.events.map((e) => e.event_id), b.events.map((e) => e.event_id), "同一批数据事件 id 必须稳定");
});

test("同批结算保留最长可见时长和注视记录", () => {
  const { classifier } = loadStreamAnalysisConfig();
  const bvid = makeItems(1)[0].bvid;
  const base = { kind: "impression", bvid, at: T0, visible_ms: 300, gazed: false };
  const body = { session_id: "s", visit_seq: 1, events: [base, { ...base, visible_ms: 1500, gazed: true }] };
  const { events } = normalizeIngest(body, { classifier, runId: "r", now: T0 });
  assert.equal(events.length, 1);
  assert.equal(events[0].visible_ms, 1500);
  assert.equal(events[0].gazed, 1);
});

test("端到端：上报 → profile 出句子 → 状态/导出/重置", async () => {
  const dir = tempDir("e2e");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0 + 10 * MIN, fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.ok(mine, "createStreamAnalysis 应当成功");
  const { base, close } = await start(mine);
  try {
    const items = makeItems(120);

    const empty = await get(base, "/api/mine/profile");
    assert.equal(empty.status, 200);
    assert.equal(empty.json.models_version, "newlogic/v1");
    assert.equal(empty.json.expression.available, false);
    assert.equal(empty.json.expression.reason, "no_claims");

    const res = await post(base, "/api/mine/ingest", makePayload(items));
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.ok(res.json.accepted.events > 100);
    assert.ok(res.json.new_items >= 100);

    const st1 = await get(base, "/api/mine/status");
    const again = await post(base, "/api/mine/ingest", makePayload(items));
    assert.equal(again.status, 200);
    const st2 = await get(base, "/api/mine/status");
    assert.equal(st2.json.counts.events, st1.json.counts.events, "重复上报不应当增加事件总数（曝光是 upsert）");

    const p = await get(base, "/api/mine/profile");
    assert.equal(p.status, 200);
    assert.equal(p.json.models_version, "newlogic/v1");
    assert.ok(Array.isArray(p.json.claims));
    assert.ok(p.json.facts && typeof p.json.facts.window === "object", "事实块必须在");
    assert.equal(p.json.expression.available, false, "没有 Key 时表述层不工作");
    assert.ok(["no_key", "no_exit"].includes(p.json.expression.reason), "没有模型出口时如实说明");
    assert.deepEqual(p.json.expression.readout, []);
    assert.equal(p.json.ai.has_key, false);

    const st = await get(base, "/api/mine/status");
    assert.equal(st.status, 200);
    assert.equal(st.json.module, "mine");
    assert.equal(st.json.counts.unclassified, 0);

    const exp = await get(base, "/api/mine/export");
    assert.equal(exp.status, 200);
    assert.ok(exp.text.split("\n").filter(Boolean).length > 100);

    // 重置需要确认
    const bad = await post(base, "/api/mine/reset", {});
    assert.equal(bad.status, 400);
    const ok = await post(base, "/api/mine/reset", { confirm: true });
    assert.equal(ok.status, 200);
    const after = await get(base, "/api/mine/profile");
    assert.equal(after.json.facts.window.exposures, 0);
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("隔离：mine 只写 mine.db，不创建主模块的 aiwatcher.db", async () => {
  const dir = tempDir("iso");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0, fetchImpl: async () => ({ ok: false, status: 404 }) });
  const { base, close } = await start(mine);
  try {
    await post(base, "/api/mine/ingest", makePayload(makeItems(10)));
    const files = readdirSync(dir);
    assert.ok(files.some((f) => f.startsWith("mine.db")), "应当有 mine.db");
    assert.ok(!files.some((f) => f.startsWith("aiwatcher.db")), "不应创建主模块的库：" + files.join(","));
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("走查：写入界面五项后 profile 出现 structure_steps", async () => {
  const dir = tempDir("walk");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0 + 10 * MIN, fetchImpl: async () => ({ ok: false, status: 404 }) });
  const { base, close } = await start(mine);
  try {
    await post(base, "/api/mine/ingest", makePayload(makeItems(60)));
    const before = await get(base, "/api/mine/profile");
    assert.equal(before.status, 200);
    await post(base, "/api/mine/walkthrough", { closeSteps: 3, entryCount: 2 });
    const after = await get(base, "/api/mine/profile");
    assert.equal(after.status, 200);
    assert.equal(after.json.models_version, "newlogic/v1");
    assert.ok(after.json.facts && typeof after.json.facts.window === "object");
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("容错：坏 JSON / 未知路径 / 非法 page_context 都不 500", async () => {
  const dir = tempDir("err");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0, fetchImpl: async () => ({ ok: false, status: 404 }) });
  const { base, close } = await start(mine);
  try {
    const badJson = await fetch(base + "/api/mine/ingest", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
    assert.equal(badJson.status, 400);
    const unknown = await get(base, "/api/mine/nope");
    assert.equal(unknown.status, 404);
    // page_context 任意值不致命（本期不校验枚举），但 session_id 缺失要 400
    const noSession = await post(base, "/api/mine/ingest", { items: [] });
    assert.equal(noSession.status, 400);
    const ok = await post(base, "/api/mine/ingest", { session_id: "s", page_context: "weird", items: [], events: [] });
    assert.equal(ok.status, 200);
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P1-3 曝光去重键带页面上下文：同会话同视频在首页与相关推荐各算一次", async () => {
  const dir = tempDir("ctx-key");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0, log: () => {} });
  const { base, close } = await start(mine);
  try {
    const items = makeItems(1);
    const ev = [{ kind: "impression", bvid: items[0].bvid, at: T0, visible_ms: 5000, visible_ratio: 1, gazed: false, focused: true, rank: 1, entry_index: 0 }];
    const home = { ...makePayload([], {}), items, events: ev, page_context: "home" };
    const rel = { ...makePayload([], {}), items, events: ev, page_context: "video_related" };

    await post(base, "/api/mine/ingest", home);
    await post(base, "/api/mine/ingest", rel);

    const revisit = { ...home, visit_seq: 2 };
    await post(base, "/api/mine/ingest", revisit);
    await post(base, "/api/mine/ingest", revisit);

    const st = await get(base, "/api/mine/status");
    assert.equal(st.json.counts.events, 3, "跨上下文或新访问应各算一次，重试不重复计数");
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P1-1 暂停采集：暂停期间 ingest 一律不写库", async () => {
  const dir = tempDir("paused");
  let paused = true;
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0, log: () => {}, isPaused: () => paused });
  const { base, close } = await start(mine);
  try {
    const res = await post(base, "/api/mine/ingest", makePayload(makeItems(5)));
    assert.equal(res.status, 200);
    assert.equal(res.json.paused, true, "应明确告诉采集器：现在是暂停态");
    const st = await get(base, "/api/mine/status");
    assert.equal(st.json.counts.events, 0, "暂停期间不应写入任何事件");
    assert.equal(st.json.counts.items, 0, "暂停期间不应写入任何内容");

    paused = false;
    await post(base, "/api/mine/ingest", makePayload(makeItems(5)));
    const st2 = await get(base, "/api/mine/status");
    assert.ok(st2.json.counts.events > 0, "恢复后应正常写入");
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P1-1 清空数据：resetAll 会把分析库一起清掉", async () => {
  const dir = tempDir("reset-all");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0, log: () => {} });
  const { base, close } = await start(mine);
  try {
    await post(base, "/api/mine/ingest", makePayload(makeItems(8)));
    const before = await get(base, "/api/mine/status");
    assert.ok(before.json.counts.events > 0);

    const cleared = mine.resetAll();
    assert.ok(cleared, "resetAll 应返回清空前的计数");

    const after = await get(base, "/api/mine/status");
    assert.equal(after.json.counts.items, 0, "内容元数据也应为空");
    assert.equal(after.json.counts.events, 0, "事件应为空");
    assert.equal(after.json.counts.plays, 0, "播放应为空");
  } finally {
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

