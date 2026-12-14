import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { relayGetMe, relayLogin, relayLogout, relayRegister } from "../../desktop/src/relay-client.mjs";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { callHandler } from "../datasets/offline-http.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");

function createInMemoryRelayFetch(t) {
  const now = () => Date.parse("2026-12-14T15:30:00+08:00");
  const config = loadConfig({
    RELAY_INVITE_CODE: "invite-secret-123",
    RELAY_ADMIN_PASSWORD: "admin-password-123",
    LLM_API_KEY: "test-model-key",
    BOCHA_API_KEY: "test-search-key",
    LLM_BASE_URL: "https://llm.example.invalid/v1",
    BOCHA_BASE_URL: "https://search.example.invalid/v1/web-search",
  });
  const db = createRelayDb({ file: ":memory:", now });
  t.after(() => db.close());
  db.ensureAdminUser({
    username: config.adminUsername,
    password: config.adminPassword,
    dailyLimitUnits: config.defaultDailyUnits,
  });
  const app = createRelayApp({
    config,
    db,
    rateLimiter: createRateLimiter({ now }),
    now,
    failDelayMs: 0,
  });
  const fetchImpl = async (rawUrl, init = {}) => {
    const parsed = new URL(rawUrl);
    const body = typeof init.body === "string" && init.body ? JSON.parse(init.body) : undefined;
    const res = await callHandler(app, init.method || "GET", parsed.pathname + parsed.search, body, init.headers || {});
    return new Response(JSON.stringify(res.body), {
      status: res.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  };
  return { fetchImpl, relayUrl: "https://aiwatcher.wubingchen.com/" };
}

test("桌面端 relay-client 完整覆盖注册、登录、查额度、登出及错误语义", async (t) => {
  const { fetchImpl, relayUrl } = createInMemoryRelayFetch(t);

  // 非 HTTPS 远程地址直接拒绝
  const badUrl = await relayLogin({
    relayUrl: "http://aiwatcher.wubingchen.com",
    username: "alice",
    password: "password123",
    fetchImpl,
  });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.code, "bad_relay_url");

  // 邀请码错误
  const badInvite = await relayRegister({
    relayUrl,
    username: "alice",
    password: "password123",
    inviteCode: "wrong-code",
    fetchImpl,
  });
  assert.equal(badInvite.ok, false);
  assert.equal(badInvite.status, 403);
  assert.equal(badInvite.code, "invalid_invite_code");

  // 正常注册（带末尾斜杠地址会自动规范化）
  const reg = await relayRegister({
    relayUrl,
    username: "alice",
    password: "password123",
    inviteCode: "invite-secret-123",
    fetchImpl,
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.status, 201);
  assert.ok(reg.data.token);
  assert.equal(reg.data.user.username, "alice");

  // 重复注册返回 409
  const dup = await relayRegister({
    relayUrl,
    username: "alice",
    password: "password123",
    inviteCode: "invite-secret-123",
    fetchImpl,
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.status, 409);
  assert.equal(dup.code, "username_taken");

  // 查询个人额度与模型名
  const me = await relayGetMe({ relayUrl, token: reg.data.token, fetchImpl });
  assert.equal(me.ok, true);
  assert.equal(me.data.username, "alice");
  assert.equal(me.data.daily_limit, 100);
  assert.equal(me.data.remaining_today, 100);

  // 登出后原 token 失效
  const out = await relayLogout({ relayUrl, token: reg.data.token, fetchImpl });
  assert.equal(out.ok, true);
  const meAfterOut = await relayGetMe({ relayUrl, token: reg.data.token, fetchImpl });
  assert.equal(meAfterOut.ok, false);
  assert.equal(meAfterOut.status, 401);

  // 错密码登录失败，正确密码登录成功
  const badLogin = await relayLogin({ relayUrl, username: "alice", password: "wrong-password", fetchImpl });
  assert.equal(badLogin.ok, false);
  assert.equal(badLogin.status, 401);

  const okLogin = await relayLogin({ relayUrl, username: "alice", password: "password123", fetchImpl });
  assert.equal(okLogin.ok, true);
  assert.ok(okLogin.data.token);

  // 上游 502 返回非 JSON 页面时返回清晰提示
  const badGateway = await relayLogin({
    relayUrl,
    username: "alice",
    password: "password123",
    fetchImpl: async () => new Response("<html>502 Bad Gateway</html>", { status: 502 }),
  });
  assert.equal(badGateway.ok, false);
  assert.equal(badGateway.status, 502);
  assert.match(badGateway.message, /暂时不可用/);
});

test("桌面端构建默认配置指向 https://aiwatcher.wubingchen.com", () => {
  const prepareSrc = readFileSync(join(REPO_ROOT, "desktop", "scripts", "prepare-build.mjs"), "utf8");
  const pathsSrc = readFileSync(join(REPO_ROOT, "desktop", "src", "paths.mjs"), "utf8");
  assert.match(prepareSrc, /https:\/\/aiwatcher\.wubingchen\.com/);
  assert.match(pathsSrc, /https:\/\/aiwatcher\.wubingchen\.com/);
});
