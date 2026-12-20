import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAI } from "../../src/server/ai.js";
import { createStore } from "../../src/server/store.js";
import { createApp } from "../../src/server/app.js";
import { nextBeijingMidnightMs } from "../../src/server/usage-store.js";
import { startServer, callHttp, tempDir, cleanup } from "./_helpers.mjs";

const MAIN_PATH = fileURLToPath(new URL("../../src/server/main.js", import.meta.url));

test("nextBeijingMidnightMs：准确计算下一个北京时间 00:00:00", () => {
  // 2026-12-20T15:00:00+08:00 -> 2026-12-21T00:00:00+08:00
  const noonMs = Date.parse("2026-12-20T15:00:00+08:00");
  assert.equal(nextBeijingMidnightMs(noonMs), Date.parse("2026-12-21T00:00:00+08:00"));

  // 2026-12-20T23:59:59+08:00 -> 2026-12-21T00:00:00+08:00
  const lateMs = Date.parse("2026-12-20T23:59:59+08:00");
  assert.equal(nextBeijingMidnightMs(lateMs), Date.parse("2026-12-21T00:00:00+08:00"));

  // 2026-12-21T00:00:00+08:00 -> 2026-12-22T00:00:00+08:00
  const midnightMs = Date.parse("2026-12-21T00:00:00+08:00");
  assert.equal(nextBeijingMidnightMs(midnightMs), Date.parse("2026-12-22T00:00:00+08:00"));
});

test("ai.availability：402/403 被动置位、非结构化 403 不误判、成功/跨日/手动清除恢复", async () => {
  let nowMs = Date.parse("2026-12-20T15:00:00+08:00");
  let nextResp = () => new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":"OK"}' } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const ai = createAI({
    resolveConfig: async () => ({ baseUrl: "https://example.invalid/v1", model: "test-model", key: "k-test" }),
    cachePath: null,
    now: () => nowMs,
    fetchImpl: async () => nextResp(),
  });

  assert.deepEqual(ai.availability, { state: "ok", since: null, resets_at: null, source: "none" });

  // 1) HTTP 402 -> quota_exhausted
  nextResp = () => new Response(JSON.stringify({ error: { message: "payment required" } }), { status: 402 });
  await ai.testConnection();
  assert.equal(ai.availability.state, "quota_exhausted");
  assert.equal(ai.availability.source, "passive");
  assert.equal(ai.availability.since, nowMs);
  assert.equal(ai.availability.resets_at, Date.parse("2026-12-21T00:00:00+08:00"));

  // 2) 后续 2xx 请求自动清除
  nextResp = () => new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":"OK"}' } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  await ai.testConnection();
  assert.deepEqual(ai.availability, { state: "ok", since: null, resets_at: null, source: "none" });

  // 3) 非结构化 403 不误判为额度耗尽
  nextResp = () => new Response("forbidden by waf", { status: 403 });
  await ai.testConnection();
  assert.equal(ai.availability.state, "ok");

  // 4) HTTP 403 + error.code=quota_exhausted -> quota_exhausted，跨北京 0 点自动清除
  nextResp = () => new Response(JSON.stringify({ error: { code: "quota_exhausted" } }), {
    status: 403,
    headers: { "content-type": "application/json" },
  });
  await ai.testConnection();
  assert.equal(ai.availability.state, "quota_exhausted");
  nowMs = Date.parse("2026-12-21T00:00:00+08:00");
  assert.deepEqual(ai.availability, { state: "ok", since: null, resets_at: null, source: "none" });

  // 5) HTTP 403 + error.code=user_disabled -> account_disabled，clearAvailability 可手动清除
  nextResp = () => new Response(JSON.stringify({ error: { code: "user_disabled" } }), {
    status: 403,
    headers: { "content-type": "application/json" },
  });
  await ai.testConnection();
  assert.equal(ai.availability.state, "account_disabled");
  assert.equal(ai.availability.resets_at, null);
  ai.clearAvailability();
  assert.deepEqual(ai.availability, { state: "ok", since: null, resets_at: null, source: "none" });
});

test("/api/status：默认输出 ok，并透出与规范化注入的 aiAvailability", async (t) => {
  const dir = tempDir("status-ai-availability");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "test.db") });
  t.after(() => store.close());

  let current = { state: "quota_exhausted", since: 1766214000000, resets_at: 1766246400000, source: "desktop" };
  const app = createApp({
    store,
    aiAvailability: () => current,
  });
  const srv = await startServer(app);
  t.after(() => srv.close());

  const res1 = await callHttp(srv.url, "GET", "/api/status");
  assert.equal(res1.status, 200);
  assert.deepEqual(res1.json.ai.availability, current);

  // 非法值安全降级为 ok
  current = { state: "unknown_weird", since: 123, source: "hacked" };
  const res2 = await callHttp(srv.url, "GET", "/api/status");
  assert.equal(res2.status, 200);
  assert.deepEqual(res2.json.ai.availability, { state: "ok", since: null, resets_at: null, source: "none" });
});

test("托管模式 /api/internal/quota-sync：鉴权、同步到 /api/status、runtime-config 切换清空", async (t) => {
  const dir = tempDir("internal-quota-sync");
  t.after(() => cleanup(dir));
  const token = "test-admin-token-0123456789abcdef";

  const child = spawn(process.execPath, [MAIN_PATH, "--port", "0", "--data-dir", dir], {
    env: { ...process.env, APP_ADMIN_TOKEN: token, SEARCH_PROVIDER: "none" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    try { child.kill("SIGTERM"); } catch { /* ignore */ }
  });

  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("server startup timeout: " + buf)), 10_000);
    child.stdout.on("data", (chunk) => {
      buf += String(chunk);
      const m = buf.match(/port:\s*(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited early with code " + code + ": " + buf));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const adminHeaders = { "content-type": "application/json", "x-ai-watcher-admin-token": token };

  // 未带令牌 -> 401
  const noAuth = await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: "quota_exhausted" }),
  });
  assert.equal(noAuth.status, 401);

  // 带 Origin -> 403
  const withOrigin = await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: { ...adminHeaders, origin: "https://www.bilibili.com" },
    body: JSON.stringify({ state: "quota_exhausted" }),
  });
  assert.equal(withOrigin.status, 403);

  // 非法 state -> 400
  const badState = await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ state: "bogus" }),
  });
  assert.equal(badState.status, 400);

  // 正常推送 quota_exhausted -> /api/status 立即可见
  const pushExhausted = await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ state: "quota_exhausted" }),
  });
  assert.equal(pushExhausted.status, 200);
  const st1 = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(st1.ai.availability.state, "quota_exhausted");
  assert.equal(st1.ai.availability.source, "desktop");

  // 推送 ok -> 立即恢复
  const pushOk = await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ state: "ok" }),
  });
  assert.equal(pushOk.status, 200);
  const st2 = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(st2.ai.availability.state, "ok");

  // 再次置位后，切换 runtime-config 自动清空旧状态
  await fetch(`${baseUrl}/api/internal/quota-sync`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ state: "quota_exhausted" }),
  });
  const switchRes = await fetch(`${baseUrl}/api/internal/runtime-config`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ mode: "offline" }),
  });
  assert.equal(switchRes.status, 200);
  const st3 = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(st3.ai.availability.state, "ok");
});
