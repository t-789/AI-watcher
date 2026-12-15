import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { buildSnapshot, parseGoalText, rankRecommendations } from "../../src/core/index.js";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { callHttp, cleanup, startServer, tempDir } from "./_helpers.mjs";

test("GET/POST /api/display-settings 支持新字段校验、局部更新、双向兼容与持久化", async (t) => {
  const dir = tempDir("display-settings-ext");
  const dbPath = join(dir, "watcher.db");
  let store = createStore({ file: dbPath });
  let app = createApp({ store, clock: { now: () => 1_760_000_000_000 } });
  let server = await startServer(app);
  t.after(async () => {
    await server.close();
    store.close();
    cleanup(dir);
  });

  // 1) 默认值
  const init = await callHttp(server.url, "GET", "/api/display-settings");
  assert.equal(init.status, 200);
  assert.deepEqual(init.json, {
    ok: true,
    text_size: "standard",
    font_scale: 100,
    orb_size: 56,
    theme: "light",
    browse_reminder_minutes: 0,
  });

  // 2) 仅传 font_scale 同步推导 text_size
  const s1 = await callHttp(server.url, "POST", "/api/display-settings", { font_scale: 120 });
  assert.equal(s1.status, 200);
  assert.equal(s1.json.font_scale, 120);
  assert.equal(s1.json.text_size, "large");
  assert.equal(s1.json.orb_size, 56);
  assert.equal(s1.json.theme, "light");
  assert.equal(s1.json.browse_reminder_minutes, 0);

  const s2 = await callHttp(server.url, "POST", "/api/display-settings", { font_scale: 125 });
  assert.equal(s2.status, 200);
  assert.equal(s2.json.text_size, "largest");

  const s3 = await callHttp(server.url, "POST", "/api/display-settings", { font_scale: 90 });
  assert.equal(s3.status, 200);
  assert.equal(s3.json.text_size, "standard");

  // 3) 仅传旧字段 text_size（含 xlarge 兼容）双向推导 font_scale
  const legacyLarge = await callHttp(server.url, "POST", "/api/display-settings", { text_size: "large" });
  assert.equal(legacyLarge.status, 200);
  assert.equal(legacyLarge.json.text_size, "large");
  assert.equal(legacyLarge.json.font_scale, 115);

  const legacyXlarge = await callHttp(server.url, "POST", "/api/display-settings", { text_size: "xlarge" });
  assert.equal(legacyXlarge.status, 200);
  assert.equal(legacyXlarge.json.text_size, "largest");
  assert.equal(legacyXlarge.json.font_scale, 130);

  // 4) 局部更新 orb_size / theme / browse_reminder_minutes，不覆盖既有 font_scale
  const partial = await callHttp(server.url, "POST", "/api/display-settings", {
    orb_size: 44,
    theme: "dark",
    browse_reminder_minutes: 45,
  });
  assert.equal(partial.status, 200);
  assert.deepEqual(partial.json, {
    ok: true,
    text_size: "largest",
    font_scale: 130,
    orb_size: 44,
    theme: "dark",
    browse_reminder_minutes: 45,
  });

  // 5) 非法参数返回 400，且保持原子性（同请求中的合法字段不得部分落库）
  const badCases = [
    {},
    { font_scale: 84 },
    { font_scale: 131 },
    { font_scale: 100.5 },
    { orb_size: 39 },
    { orb_size: 81 },
    { theme: "sepia" },
    { browse_reminder_minutes: -1 },
    { browse_reminder_minutes: 241 },
    { theme: "system", orb_size: 999 },
  ];
  for (const bad of badCases) {
    const res = await callHttp(server.url, "POST", "/api/display-settings", bad);
    assert.equal(res.status, 400, `期望拒绝非法输入: ${JSON.stringify(bad)}`);
  }

  // 确认最后一次组合失败未把 theme 改成 system
  const still = await callHttp(server.url, "GET", "/api/display-settings");
  assert.equal(still.json.theme, "dark");
  assert.equal(still.json.orb_size, 44);

  // 6) /api/reset 不清空任何显示设置字段
  const reset = await callHttp(server.url, "POST", "/api/reset", { confirm: true });
  assert.equal(reset.status, 200);
  const afterReset = await callHttp(server.url, "GET", "/api/display-settings");
  assert.deepEqual(afterReset.json, {
    ok: true,
    text_size: "largest",
    font_scale: 130,
    orb_size: 44,
    theme: "dark",
    browse_reminder_minutes: 45,
  });

  // 7) 重新打开 SQLite 文件后仍完整持久化
  await server.close();
  store.close();
  store = createStore({ file: dbPath });
  app = createApp({ store, clock: { now: () => 1_760_000_000_000 } });
  server = await startServer(app);
  const reopened = await callHttp(server.url, "GET", "/api/display-settings");
  assert.deepEqual(reopened.json, {
    ok: true,
    text_size: "largest",
    font_scale: 130,
    orb_size: 44,
    theme: "dark",
    browse_reminder_minutes: 45,
  });
});

test("GET /api/profile 延伸浏览增补只读主题与时长字段，并在候选不足时附带服务端搜索入口", async (t) => {
  const store = createStore();
  const now = 1_760_000_000_000;
  const app = createApp({
    store,
    analyze: buildSnapshot,
    recommend: rankRecommendations,
    parseGoal: parseGoalText,
    clock: { now: () => now },
  });
  const server = await startServer(app);
  t.after(async () => {
    await server.close();
    store.close();
  });

  // 设置目标
  const goalRes = await callHttp(server.url, "POST", "/api/goal", {
    goal_text: "系统学习芯片架构与数字电路",
    intent_mode: "skill",
  });
  assert.equal(goalRes.status, 200);

  // 仅写入 1 条已曝光未点开的科技视频（会进入 unique 候选稀缺态）
  store.upsertItem({
    content_id: "bili:BV1rec000001",
    platform: "bilibili",
    canonical_key: "bilibili:video:BV1rec000001",
    title: "芯片架构入门：流水线与缓存一致性",
    url: "https://www.bilibili.com/video/BV1rec000001",
    source_name: "硬件小课堂",
    duration_s: 742,
    topics: [{ t: "tech", w: 0.8 }, { t: "study", w: 0.2 }],
    annotation: { status: "local", model: "stream-classifier", at: now },
  });
  store.addExposure({
    exposure_id: "exp-1",
    content_id: "bili:BV1rec000001",
    session_id: "sess-1",
    page_context: "home",
    exposed_at: now - 60_000,
    origin: "real",
  });

  const profile = await callHttp(server.url, "GET", "/api/profile?days=7");
  assert.equal(profile.status, 200);
  const recs = profile.json.recommendations || [];
  assert.equal(recs.length, 1);
  assert.deepEqual(recs[0].topic_ids, ["tech", "study"]);
  assert.deepEqual(recs[0].topics, ["科技·AI·数码", "学习·考试·求职"]);
  assert.equal(recs[0].duration_s, 742);

  // 候选稀缺时附带服务端提供的搜索入口
  assert.equal(profile.json.recommendation_state?.state, "unique");
  assert.ok(profile.json.recommendation_state?.search?.keyword);
  assert.match(profile.json.recommendation_state?.search?.url || "", /^https:\/\/search\.bilibili\.com\/all\?keyword=/);
});
