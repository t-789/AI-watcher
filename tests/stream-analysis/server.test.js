import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createStreamAnalysis } from "../../src/server/stream-analysis/index.js";
import { normalizeIngest, bvidOf } from "../../src/server/stream-analysis/ingest.js";
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";
import { checkRewrite, createLlmJoin, splitSentences } from "../../src/server/stream-analysis/llm-join.js";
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

test("改写闸门：主结论不得出现数字、禁词、替用户下判断的句式", () => {
  // 合格：没有数字、没有禁词、不预设用户想法
  assert.equal(checkRewrite("它给的东西越来越集中在同一类。你已经很难停下来。"), null);
  // 不合格：出现任何数字（结论正文本来就没有数字）
  assert.equal(checkRewrite("这次 62% 是游戏。"), "digits");
  assert.equal(checkRewrite("你看了 999 条。"), "digits");
  // 不合格：禁词
  assert.match(checkRewrite("你可能已经成瘾。"), /^tone:/);
  // 不合格：替用户下判断
  assert.equal(checkRewrite("不是你想看的，而是它想给的。"), "presumptive");
  assert.equal(checkRewrite("你其实并不想看。"), "presumptive");
  // 不合格：空 / 过长 / 句数超限
  assert.equal(checkRewrite(""), "empty");
  assert.equal(checkRewrite("好。".repeat(60)), "line_count");
});

test("改写闸门：切句保留句末标点", () => {
  const lines = splitSentences("第一句。第二句？第三句！");
  assert.deepEqual(lines, ["第一句。", "第二句？", "第三句！"]);
});

// ---------- HTTP 端到端 ----------

test("端到端：上报 → profile 出句子 → 状态/导出/重置", async () => {
  const dir = tempDir("e2e");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0 + 10 * MIN, fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.ok(mine, "createStreamAnalysis 应当成功");
  const { base, close } = await start(mine);
  try {
    const items = makeItems(120);

    const empty = await get(base, "/api/mine/profile");
    assert.equal(empty.status, 200);
    assert.equal(empty.json.samples.empty, true);
    assert.equal(empty.json.conclusion.kind, "insufficient");
    assert.equal(empty.json.conclusion.lines[0], "现在还看不出什么。");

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
    assert.ok(p.json.conclusion.lines.length >= 1, "主结论必须出句");
    assert.ok(p.json.display.you.length + p.json.display.it.length >= 1, "数据区必须有行");
    assert.equal(p.json.conclusion.source, "template", "无 key 时结论由本地模板生成");
    assert.equal(p.json.ai.enabled, false, "默认不开 AI");
    assert.equal(p.json.diagnostics.calibration_tier, "T0");
    assert.ok(p.json.samples.known_rate > 0.9, "tid 都在映射表里");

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
    assert.equal(after.json.samples.impressions, 0);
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
    assert.ok(!before.json.events.some((e) => e.id === "E15"), "没走查时不应判「想关不容易」");
    await post(base, "/api/mine/walkthrough", { closeSteps: 3, entryCount: 2 });
    const after = await get(base, "/api/mine/profile");
    assert.ok(after.json.events.some((e) => e.id === "E15"), "填了走查应判「想关不容易」");
    assert.ok(after.json.events.some((e) => e.id === "E16"), "入口少应判「入口很少」");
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

test("AI：默认关闭；开启但无 key 仍然降级为模板段", async () => {
  const dir = tempDir("ai");
  const mine = createStreamAnalysis({ dataDir: dir, now: () => T0 + 10 * MIN, fetchImpl: async () => ({ ok: false, status: 404 }) });
  const { base, close } = await start(mine);
  const saved = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  try {
    await post(base, "/api/mine/ingest", makePayload(makeItems(40)));
    const on = await post(base, "/api/mine/ai", { enabled: true });
    assert.equal(on.status, 200);
    assert.equal(on.json.ai.has_key, false);
    const p = await get(base, "/api/mine/profile");
    assert.equal(p.json.conclusion.source, "template", "没有 key 时结论必须还是本地模板");
    assert.equal(p.json.ai.enabled, false, "无 key 时 llm 不启用");
  } finally {
    if (saved != null) process.env.DEEPSEEK_API_KEY = saved;
    await close();
    mine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 组员审查回归（PR #2） ----------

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

test("P2-2 AI 改写：模型输出含禁用短语时整段丢弃，且不写缓存", async () => {
  const dir = tempDir("tone");
  const cachePath = join(dir, "cache.jsonl");
  const profile = {
    conclusion: { kind: "single", lines: ["它给你的东西越来越集中在同一类。"] },
  };

  const fakeAi = {
    mode: "live",
    model: "stub",
    rawChat: async () => ({ text: "你已经成瘾，停不下来。" }),
  };
  const join1 = createLlmJoin({ enabled: true, ai: fakeAi, timeoutMs: 2000, cachePath, log: () => {} });
  assert.equal(await join1.join(profile), null, "含「成瘾」的改写必须丢弃");

  // 被丢弃的结果不写缓存，所以第二次仍会重新请求
  let called = 0;
  const fakeAi2 = {
    mode: "live",
    model: "stub",
    rawChat: async () => {
      called += 1;
      return { text: "你已经成瘾。" };
    },
  };
  const join2 = createLlmJoin({ enabled: true, ai: fakeAi2, timeoutMs: 2000, cachePath, log: () => {} });
  await join2.join(profile);
  await join2.join(profile);
  assert.equal(called, 2, "被丢弃的结果不得写缓存");
});

test("AI 改写：合格的输出会替换结论，但不改判定", async () => {
  const fakeAi = {
    mode: "live",
    model: "stub",
    rawChat: async () => ({ text: "它反复给你同一类东西。你很难停下来。" }),
  };
  const join = createLlmJoin({ enabled: true, ai: fakeAi, timeoutMs: 2000, log: () => {} });
  const profile = {
    conclusion: {
      kind: "multi",
      main_group: "G2",
      used: ["E6", "E1"],
      truncated: 1,
      lines: ["它给你的东西越来越集中在同一类。", "你已经很难停下来。"],
    },
  };
  const out = await join.join(profile);
  assert.ok(out, "合格输出应被接受");
  assert.equal(out.source, "llm");
  assert.deepEqual(out.lines, ["它反复给你同一类东西。", "你很难停下来。"]);
  // 判定字段不在改写结果里，调用方也不会动它们
  assert.equal(profile.conclusion.main_group, "G2");
  assert.deepEqual(profile.conclusion.used, ["E6", "E1"]);
  assert.equal(profile.conclusion.truncated, 1);
});

test("AI 改写：空态不请求模型（没有改写价值）", async () => {
  let called = 0;
  const fakeAi = {
    mode: "live",
    model: "stub",
    rawChat: async () => {
      called += 1;
      return { text: "随便写。" };
    },
  };
  const join = createLlmJoin({ enabled: true, ai: fakeAi, timeoutMs: 2000, log: () => {} });
  const out = await join.join({ conclusion: { kind: "insufficient", lines: ["现在还看不出什么。"] } });
  assert.equal(out, null);
  assert.equal(called, 0, "空态不应发请求");
});
// 审核 P2：凭据就绪之前创建的改写模块，凭据加载后必须自己恢复，不能让用户再拨一次开关。
test("AI 改写：凭据就绪后自动恢复，不需要重新拨开关", async () => {
  const ai = { mode: "degraded", model: "stub", rawChat: async () => ({ text: "它反复给你同一类东西。你很难停下来。" }) };
  const join = createLlmJoin({ enabled: () => true, ai, timeoutMs: 2000, log: () => {} });
  const profile = { conclusion: { kind: "multi", lines: ["反复出现同一类内容"] } };
  assert.equal(join.enabled, false, "模型还没就绪时不开启");
  assert.equal(await join.join(profile), null);
  ai.mode = "live"; // 凭据加载完成
  assert.equal(join.enabled, true);
  assert.equal(join.mode, "live");
  const out = await join.join(profile);
  assert.equal(out?.source, "llm");
});

// 审核 P2：重试途中换了端点，改写结果不能记到调用前那份身份上。
test("AI 改写：重试换了端点后，结果记在实际使用的端点下，切回原端点会重新请求", async (t) => {
  const dir = tempDir("ai-join-attr");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = { identity: "id-a", calls: 0 };
  const ai = {
    mode: "live",
    model: "stub",
    get cacheIdentity() { return state.identity; },
    async refresh() {},
    async rawChat(_system, _user, options) {
      state.calls += 1;
      if (state.calls === 1) {
        // 端点 A 失败后由 B 重试成功：结果属于 B
        state.identity = "id-b";
        options.used.identity = "id-b";
        return { text: "它反复给你同一类东西。" };
      }
      options.used.identity = "id-a";
      return { text: "它反复给你同一类东西。你很难停下来。" };
    },
  };
  const rewrite = createLlmJoin({ enabled: true, ai, timeoutMs: 2000, cachePath: join(dir, "mine-ai-cache.jsonl"), log: () => {} });
  const profile = { conclusion: { kind: "multi", lines: ["反复出现同一类内容"] } };
  const first = await rewrite.join(profile);
  assert.equal(first.cached, false);
  // 切回端点 A：必须重新请求，不能命中 B 写下的改写
  state.identity = "id-a";
  const second = await rewrite.join(profile);
  assert.equal(state.calls, 2, "切回原端点后不能复用另一个端点的改写");
  assert.equal(second.cached, false);
});

