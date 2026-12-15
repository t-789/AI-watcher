// 2026-12-15 审核修复回归测试：
//   - #04 统计采样池与推荐候选池拆分
//   - #06 核验静音提前到服务端候选选择之前
//   - #07 /api/reset 同步等待二级清空并在部分失败时报错
//   - #08 DELETE /api/goal 单独清除目标
//   - #10 + 方案 C 核验「判错了」单条脱敏上报、中转站存储/限流与管理员接口
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createRelayFeedbackSender } from "../../src/server/search.js";
import { buildSnapshot } from "../../src/core/analyze.js";
import { VERIFY } from "../../src/core/constants.js";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { createFakeLabeler, tempDir, cleanup } from "./_helpers.mjs";

const NOW = Date.parse("2026-12-15T20:00:00+08:00");

function makeTestStore(t) {
  const dir = tempDir("audit-fixes");
  const store = createStore(join(dir, "test.db"));
  t.after(() => {
    store.close();
    cleanup(dir);
  });
  return store;
}

test("#04 拆分主画像采样池与推荐候选池：首页第 8 条与相关推荐不进 P 但可进按需推荐", async (t) => {
  const store = makeTestStore(t);
  const app = createApp({
    store,
    labeler: createFakeLabeler(),
    analyze: buildSnapshot,
    clock: { now: () => NOW, mode: "real" },
  });

  store.setGoal({
    profile_id: "local-default",
    goal_text: "想看 Linux 内核入门",
    intent_mode: "skill",
    goal_topics: [{ t: "tech", w: 1 }],
    exclusions: [],
    exploration_level: 0.5,
    updated_at: NOW - 10_000,
    version: 1,
    source: "user",
  });

  for (let i = 1; i <= 6; i += 1) {
    const id = `bilibili:BV1game00000${i}`;
    store.upsertItem({
      content_id: id,
      url: `https://www.bilibili.com/video/BV1game00000${i}`,
      title: `热门游戏实况 ${i}`,
      source_id: `up_g_${i}`,
      source_name: `游戏UP_${i}`,
      topics: [{ t: "game", w: 1 }],
      origin: "real",
    });
    store.addExposure({
      exposure_id: `exp_g_${i}`,
      session_id: "s1",
      content_id: id,
      page_context: "home",
      observable_rank: i,
      exposed_at: NOW - 5_000,
      origin: "real",
    });
  }

  const home8Id = "bilibili:BV1linux00008";
  store.upsertItem({
    content_id: home8Id,
    url: "https://www.bilibili.com/video/BV1linux00008",
    title: "Linux 内核入门实战（首页第 8 条）",
    source_id: "up_linux_1",
    source_name: "内核作者A",
    topics: [{ t: "tech", w: 1 }],
    origin: "real",
  });
  store.addExposure({
    exposure_id: "exp_home_8",
    session_id: "s1",
    content_id: home8Id,
    page_context: "home",
    observable_rank: 8,
    exposed_at: NOW - 4_000,
    origin: "real",
  });

  const relId = "bilibili:BV1linux00009";
  store.upsertItem({
    content_id: relId,
    url: "https://www.bilibili.com/video/BV1linux00009",
    title: "Linux 内核入门精讲（视频页相关推荐）",
    source_id: "up_linux_2",
    source_name: "内核作者B",
    topics: [{ t: "tech", w: 1 }],
    origin: "real",
  });
  store.addExposure({
    exposure_id: "exp_rel_1",
    session_id: "s1",
    content_id: relId,
    page_context: "video_related",
    observable_rank: 1,
    exposed_at: NOW - 3_000,
    origin: "real",
  });

  const res = await callHandler(app, "GET", "/api/profile");
  assert.equal(res.status, 200);
  // 主画像统计 P 只计首页前 6 条
  assert.equal(res.body.window.exposure_count, 6);
  // 按需推荐候选池包含首页第 8 条与视频页相关推荐
  const recIds = res.body.recommendations.map((r) => r.content_id).sort();
  assert.deepEqual(recIds, [home8Id, relId]);
  assert.equal(res.body.recommendation_state.state, "ok");
});

test("#06 核验静音某类断言时，服务端自动顺延选择同视频内下一条符合条件的未静音断言", (t) => {
  const store = makeTestStore(t);
  const contentId = "bilibili:BV1verify0001";
  store.upsertItem({
    content_id: contentId,
    url: "https://www.bilibili.com/video/BV1verify0001",
    title: "测试核验视频",
    topics: [{ t: "science", w: 1 }],
    annotation: { status: "local", at: NOW },
    origin: "real",
  });
  const baseResult = {
    source_policy_version: VERIFY.sourcePolicyVersion,
    assessment_version: 1,
    assessment: "strong_contradict",
    assessment_label: "错误",
    auto_open_eligible: true,
    assessment_counts: {
      contradict: { tier1: 2, tier2: 0, tier3: 0 },
      support: { tier1: 0, tier2: 0, tier3: 0 },
    },
    counts: { C: 2, S: 0, N: 0 },
    sources: [],
  };
  store.upsertVerification({
    content_id: contentId,
    claim_text: "第一条数字断言",
    claim_kind: "number",
    claim_t: 10,
    verdict: "contradicted",
    result: { claim: { text: "第一条数字断言", kind: "number", t: 10 }, ...baseResult },
    checked_at: NOW - 1000,
  });
  store.upsertVerification({
    content_id: contentId,
    claim_text: "第二条事件断言",
    claim_kind: "event",
    claim_t: 20,
    verdict: "contradicted",
    result: { claim: { text: "第二条事件断言", kind: "event", t: 20 }, ...baseResult },
    checked_at: NOW - 1000,
  });

  const verifier = createVerifier({ store, ai: { mode: "disabled" }, now: () => NOW });
  // 未静音时命中第 0 条（number）
  assert.equal(verifier.peek(contentId).popup, 0);

  // 静音 number 后，服务端应顺延选中第 1 条（event），而不是返回 null
  store.setConfig("verify_muted_kinds", JSON.stringify(["number"]));
  assert.equal(verifier.peek(contentId).popup, 1);

  // 两者都静音时才返回 null
  store.setConfig("verify_muted_kinds", JSON.stringify(["number", "event"]));
  assert.equal(verifier.peek(contentId).popup, null);
});

test("#07 /api/reset 同步等待二级清空；失败时返回 500 明确提示部分失败", async (t) => {
  const store = makeTestStore(t);
  let called = false;
  const app = createApp({
    store,
    labeler: createFakeLabeler(),
    analyze: buildSnapshot,
    clock: { now: () => NOW, mode: "real" },
    onReset: async () => {
      called = true;
      return { ok: false, message: "浏览分析数据库被锁定" };
    },
  });

  const res = await callHandler(app, "POST", "/api/reset", { confirm: true });
  assert.equal(called, true);
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.partial, true);
  assert.equal(res.body.error.code, "PARTIAL_RESET_FAILED");
  assert.match(res.body.error.message, /浏览分析数据库被锁定/);
});

test("#08 DELETE /api/goal 单独清除目标且保留浏览记录", async (t) => {
  const store = makeTestStore(t);
  const app = createApp({
    store,
    labeler: createFakeLabeler(),
    analyze: buildSnapshot,
    clock: { now: () => NOW, mode: "real" },
  });

  store.upsertItem({
    content_id: "bilibili:BV1keep000001",
    url: "https://www.bilibili.com/video/BV1keep000001",
    title: "应保留的视频记录",
    topics: [{ t: "tech", w: 1 }],
    origin: "real",
  });
  const setRes = await callHandler(app, "POST", "/api/goal", { goal_text: "想看数据结构", intent_mode: "exam" });
  assert.equal(setRes.status, 200);
  assert.equal((await callHandler(app, "GET", "/api/goal")).body.present, true);

  const delRes = await callHandler(app, "DELETE", "/api/goal");
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.ok, true);
  assert.equal(delRes.body.cleared, true);
  assert.equal(delRes.body.present, false);

  const afterGoal = await callHandler(app, "GET", "/api/goal");
  assert.equal(afterGoal.body.present, false);
  assert.equal(afterGoal.body.goal, null);
  assert.ok(store.getItem("bilibili:BV1keep000001"));
});

test("#10 + 方案 C 端到端脱敏上报：本地标记存疑 + 中转站白名单落库 + 管理员查询", async (t) => {
  const now = () => NOW;
  const relayConfig = loadConfig({
    RELAY_INVITE_CODE: "invite-2026",
    RELAY_ADMIN_PASSWORD: "admin-password-123",
    LLM_API_KEY: "test-only-model",
    BOCHA_API_KEY: "test-only-search",
    LLM_BASE_URL: "https://llm.example.invalid",
    BOCHA_BASE_URL: "https://search.example.invalid/v1/web-search",
  });
  const relayDb = createRelayDb({ file: ":memory:", now });
  t.after(() => relayDb.close());
  relayDb.ensureAdminUser({
    username: relayConfig.adminUsername,
    password: "admin-password-123",
    dailyLimitUnits: relayConfig.defaultDailyUnits,
  });
  const relay = createRelayApp({
    config: relayConfig,
    db: relayDb,
    rateLimiter: createRateLimiter({ now }),
    now,
    failDelayMs: 0,
  });

  const reg = await callHandler(relay, "POST", "/v1/auth/register", {
    username: "tester_01",
    password: "password-123",
    invite_code: "invite-2026",
  });
  assert.equal(reg.status, 201);
  const userToken = reg.body.token;

  const adminLogin = await callHandler(relay, "POST", "/v1/auth/login", {
    username: relayConfig.adminUsername,
    password: "admin-password-123",
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.body.token;

  const sentBodies = [];
  const relayFeedback = createRelayFeedbackSender({
    resolveTarget: () => ({ baseUrl: "https://relay.example.invalid", token: userToken }),
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      const bodyObj = JSON.parse(init.body);
      sentBodies.push(bodyObj);
      const out = await callHandler(relay, init.method, parsed.pathname + parsed.search, bodyObj, init.headers);
      return {
        ok: out.status >= 200 && out.status < 300,
        status: out.status,
        json: async () => out.body,
      };
    },
  });

  const store = makeTestStore(t);
  const contentId = "bilibili:BV1fb0000001";
  store.upsertItem({
    content_id: contentId,
    url: "https://www.bilibili.com/video/BV1fb0000001?spm_id_from=333.1007.tianma&vd_source=secret",
    title: "包含隐私参数的测试视频标题",
    topics: [{ t: "science", w: 1 }],
    origin: "real",
  });
  store.upsertVerification({
    content_id: contentId,
    claim_text: "某项实验在 2020 年首次完成",
    claim_kind: "time",
    claim_t: 35,
    verdict: "contradicted",
    result: {
      claim: { text: "某项实验在 2020 年首次完成", kind: "time", t: 35 },
      source_policy_version: VERIFY.sourcePolicyVersion,
      assessment_version: 1,
      assessment: "strong_contradict",
      assessment_label: "错误",
      sources: [],
    },
    checked_at: NOW - 1000,
  });

  const app = createApp({
    store,
    labeler: createFakeLabeler(),
    analyze: buildSnapshot,
    clock: { now: () => NOW, mode: "real" },
    relayFeedback,
    appVersion: "0.2.0",
  });

  const fbRes = await callHandler(app, "POST", "/api/verify/feedback", {
    content_id: contentId,
    claim_text: "某项实验在 2020 年首次完成",
    kind: "wrong",
    upload: true,
    note: "论文原文确实写的是 2020 年",
  });
  assert.equal(fbRes.status, 200);
  assert.equal(fbRes.body.ok, true);
  assert.equal(fbRes.body.local_saved, true);
  assert.equal(fbRes.body.uploaded, true, JSON.stringify(fbRes.body));
  assert.ok(fbRes.body.upload_id > 0);

  const localVerifs = store.getVerifications(contentId);
  assert.equal(localVerifs[0].user_disputed, true);

  // 严格脱敏断言：只含白名单字段，不含 URL 参数、标题、浏览记录
  assert.equal(sentBodies.length, 1);
  assert.deepEqual(Object.keys(sentBodies[0]).sort(), [
    "app_version", "assessment", "assessment_label", "bvid", "claim_kind", "claim_text", "feedback_kind", "note",
  ]);
  assert.equal(sentBodies[0].bvid, "BV1fb0000001");
  assert.equal(sentBodies[0].app_version, "0.2.0");

  // 普通用户无权看管理员反馈接口
  const forbidden = await callHandler(relay, "GET", "/v1/admin/feedback", undefined, {
    authorization: `Bearer ${userToken}`,
  });
  assert.equal(forbidden.status, 403);

  // 管理员可查到刚提交的脱敏反馈
  const adminList = await callHandler(relay, "GET", "/v1/admin/feedback", undefined, {
    authorization: `Bearer ${adminToken}`,
  });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.body.total, 1);
  assert.equal(adminList.body.items[0].username, "tester_01");
  assert.equal(adminList.body.items[0].bvid, "BV1fb0000001");
  assert.equal(adminList.body.items[0].note, "论文原文确实写的是 2020 年");

  // 离线 / 未登录中转站时，本地依然保存成功并如实返回 uploaded: false
  const localOnlyApp = createApp({
    store,
    labeler: createFakeLabeler(),
    analyze: buildSnapshot,
    clock: { now: () => NOW, mode: "real" },
  });
  const localOnlyRes = await callHandler(localOnlyApp, "POST", "/api/verify/feedback", {
    content_id: contentId,
    claim_text: "某项实验在 2020 年首次完成",
    kind: "wrong",
    upload: true,
  });
  assert.equal(localOnlyRes.status, 200);
  assert.equal(localOnlyRes.body.local_saved, true);
  assert.equal(localOnlyRes.body.uploaded, false);
  assert.equal(localOnlyRes.body.upload_reason, "not_relay_mode");
});
