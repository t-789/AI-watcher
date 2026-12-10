import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { callHandler } from "../datasets/offline-http.mjs";

const invite = "local-test-invite";
const password = "local-test-password";

function setup(t, { fetchImpl = () => assert.fail("不应调用模拟上游"), limits = {} } = {}) {
  const clock = { now: Date.parse("2026-12-08T23:59:59+08:00") };
  const now = () => clock.now;
  const config = loadConfig({
    RELAY_INVITE_CODE: invite, RELAY_ADMIN_PASSWORD: password,
    LLM_API_KEY: "test-only-model", BOCHA_API_KEY: "test-only-search",
    LLM_BASE_URL: "https://llm.example.invalid", BOCHA_BASE_URL: "https://search.example.invalid/v1/web-search",
    ...limits,
  });
  const db = createRelayDb({ file: ":memory:", now });
  t.after(() => db.close());
  db.ensureAdminUser({ username: config.adminUsername, password, dailyLimitUnits: config.defaultDailyUnits });
  const relay = createRelayApp({ config, db, rateLimiter: createRateLimiter({ now }), now, fetchImpl, failDelayMs: 0 });
  const call = (method, path, body, token) => callHandler(relay, method, path, body,
    token ? { authorization: "Bearer " + token } : {});
  const register = (username, inviteCode = invite) => call("POST", "/v1/auth/register", { username, password, invite_code: inviteCode });
  const login = (username, input = password) => call("POST", "/v1/auth/login", { username, password: input });
  return { call, register, login, clock };
}

function assertError(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body.error.code, code);
}

test("中转邀请码、登录退出、账号停用及管理员授权", async (t) => {
  const { call, register, login } = setup(t);
  assertError(await register("reader", "invalid-code"), 403, "invalid_invite_code");
  const registered = await register("reader");
  assert.equal(registered.status, 201);
  assertError(await register("reader"), 409, "username_taken");
  assert.equal((await login("reader", "invalid-password")).status, 401);
  const loggedIn = await login("reader");
  assert.equal(loggedIn.status, 200);
  const userToken = loggedIn.body.token;
  const adminToken = (await login("admin")).body.token;
  assert.equal((await call("GET", "/v1/me", undefined, userToken)).body.role, "user");
  assertError(await call("GET", "/v1/admin/overview", undefined, userToken), 403, "forbidden");
  assertError(await call("PATCH", "/v1/admin/users/reader", { disabled: true }, userToken), 403, "forbidden");
  assert.equal((await call("GET", "/v1/admin/overview", undefined, adminToken)).status, 200);
  assert.equal((await call("POST", "/v1/auth/logout", {}, userToken)).status, 200);
  assertError(await call("GET", "/v1/me", undefined, userToken), 401, "invalid_token");
  assert.equal((await call("PATCH", "/v1/admin/users/reader", { disabled: true }, adminToken)).status, 200);
  assertError(await call("GET", "/v1/me", undefined, registered.body.token), 403, "user_disabled");
  assertError(await login("reader"), 403, "user_disabled");
});

test("中转个人与全站额度原子预扣，跨日失败退回原记账日", { timeout: 5000 }, async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let requests = 0;
  const h = setup(t, {
    limits: { DEFAULT_DAILY_CREDITS: "1", GLOBAL_DAILY_CREDITS_CAP: "1.1", COST_LLM_CREDITS: "0.1" },
    async fetchImpl() {
      requests += 1;
      if (requests === 2) {
        entered.resolve();
        return release.promise;
      }
      return Response.json({ choices: [{ message: { content: "合成回答" } }], usage: { total_tokens: 2 } });
    },
  });
  const a = (await h.register("reader-a")).body.token;
  const b = (await h.register("reader-b")).body.token;
  const c = (await h.register("reader-c")).body.token;
  const admin = (await h.login("admin")).body.token;
  const chat = (token) => h.call("POST", "/v1/chat/completions", { messages: [{ role: "user", content: "合成问题" }] }, token);
  const overview = (day) => h.call("GET", "/v1/admin/overview?date=" + day, undefined, admin);
  assert.equal((await h.call("PATCH", "/v1/admin/users/reader-a", { daily_credits_limit: 0.1 }, admin)).status, 200);
  assert.equal((await h.call("PATCH", "/v1/admin/users/reader-b", { daily_credits_limit: 1 }, admin)).status, 200);
  assert.equal((await chat(a)).status, 200);
  assertError(await chat(a), 403, "quota_exhausted");
  // 其余额度通过真实代理入口消耗，最后一笔让模拟上游保持在途。
  const inFlight = chat(b);
  try {
    await entered.promise;
    for (let i = 0; i < 9; i += 1) assert.equal((await chat(c)).status, 200);
    assertError(await chat(c), 403, "quota_exhausted");
    assert.equal(requests, 11);
    assert.equal((await overview("2026-12-08")).body.used_credits, 1.1);
    h.clock.now += 1000;
    assert.equal((await chat(c)).status, 200);
  } finally {
    release.resolve(Response.json({ error: "模拟上游暂时故障" }, { status: 503 }));
  }
  assertError(await inFlight, 502, "upstream_error");
  const oldDay = (await overview("2026-12-08")).body;
  const newDay = (await overview("2026-12-09")).body;
  assert.deepEqual([oldDay.used_credits, oldDay.llm_count], [1, 10]);
  assert.deepEqual([newDay.used_credits, newDay.llm_count], [0.1, 1]);
  const usage = (await h.call("GET", "/v1/me", undefined, c)).body;
  assert.deepEqual([usage.day, usage.used_today], ["2026-12-09", 0.1]);
});
