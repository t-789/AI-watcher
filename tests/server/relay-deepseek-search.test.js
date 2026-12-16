import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRelayApp } from "../../relay/src/server.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { startServer, tempDir, cleanup } from "./_helpers.mjs";

async function relayFor(t, fetchImpl, opts = {}) {
  const config = loadConfig({
    RELAY_INVITE_CODE: "test-only", RELAY_ADMIN_PASSWORD: "local-password",
    LLM_API_KEY: "model-only", BOCHA_API_KEY: "bocha-only", DEEPSEEK_SEARCH_API_KEY: "supplement-only",
    ...opts,
  });
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const app = createRelayApp({ config, db, fetchImpl, rateLimiter: createRateLimiter(), failDelayMs: 0 });
  const register = await callHandler(app, "POST", "/v1/auth/register", {
    username: "reader", password: "local-password", invite_code: "test-only",
  });
  const token = register.body.token;
  const call = (method, path, body) => callHandler(app, method, path, body, { authorization: "Bearer " + token });
  return { app, token, me: async () => (await call("GET", "/v1/me")).body, search: (body) => call("POST", "/v1/tools/search", body) };
}

test("补查沿用登录、独立计数与个人额度，空结果及失败退回，禁止透传整页和上游异常", async (t) => {
  const requests = [];
  const h = await relayFor(t, async (url, init) => {
    requests.push({ url, key: init.headers.authorization, body: JSON.parse(init.body) });
    if (requests.length === 1) return Response.json({ results: [] });
    if (requests.length === 2) return new Response("private-upstream", { status: 401 });
    return Response.json({ results: [{ title: "测试公报", url: "https://example.org", content: "private-upstream" }] });
  }, { DEFAULT_DAILY_CREDITS: "0.4" });
  const query = "统计公报";
  assert.equal((await callHandler(h.app, "POST", "/v1/tools/search", { query })).status, 401);
  assert.equal((await h.search({ query: "字".repeat(129) })).status, 400);
  assert.equal((await h.search({ query })).status, 200);
  const failed = await h.search({ query });
  assert.equal(failed.status, 502);
  assert.ok(!JSON.stringify(failed.body).includes("private-upstream"));
  assert.equal((await h.me()).used_today, 0);
  const res = await h.search({ query, count: 3, need_content: true, localization: "discard" });
  assert.equal(res.status, 200);
  assert.ok(!JSON.stringify(res.body).includes("private-upstream"));
  assert.deepEqual(requests[2], { url: "https://api.deepseek.com/v1/tools/search", key: "Bearer supplement-only",
    body: { query, count: 3, need_content: false } });
  const me = await h.me();
  assert.equal(me.deepseek_search_enabled, true);
  assert.equal(me.deepseek_search_count_today, 1);
  assert.equal(me.bocha_count_today, 0);
  assert.equal(me.used_today, 0.4);
  assert.equal((await h.search({ query })).status, 403);
  assert.equal(requests.length, 3);
});

test("没有独立补查密钥的 relay 不复用模型密钥", async (t) => {
  const h = await relayFor(t, () => assert.fail("不应调用上游"), { DEEPSEEK_SEARCH_API_KEY: "" });
  assert.equal((await h.me()).deepseek_search_enabled, false);
  assert.equal((await h.search({ query: "统计公报" })).status, 503);
  assert.equal((await h.me()).used_today, 0);
});

test("生产 main.js 通过登录态接入 relay，标准首查、补查与立场判断贯通，退出后停用", { timeout: 15000 }, async (t) => {
  const text = "2024年全国出生人口为954万人";
  const calls = [];
  const h = await relayFor(t, async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(new URL(url).pathname);
    if (url.endsWith("/web-search")) return Response.json({ webPages: { value: [] } });
    if (url.endsWith("/tools/search")) return Response.json({ results: [{
      title: "2024年全国出生人口", summary: text, url: "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html",
    }] });
    const payload = JSON.parse(body.messages[1].content);
    const out = payload.gap ? { action: "search", query: "2024年 全国出生人口 统计公报" }
      : payload.sources ? { stances: [{ source_id: "s1", stance: "support", subject: "全国出生人口", quote: text }] }
        : { claims: [{ text, kind: "number", query: "2024年 全国出生人口", anchors: [{ kind: "entity", quote: "全国出生人口" }],
          expression: "assertion", attitude: "endorsed", object_state: "resolved" }] };
    return Response.json({ choices: [{ message: { content: JSON.stringify(out) } }] });
  });
  const relay = await startServer(h.app);
  const dir = tempDir("relay-runtime");
  const admin = "only-for-local-integration";
  const child = spawn(process.execPath, ["src/server/main.js", "--port", "0", "--data-dir", dir], {
    env: { PATH: process.env.PATH, APP_ADMIN_TOKEN: admin, PERSPECTIVES_ENABLED: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) {
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    }
    await relay.close();
    cleanup(dir);
  });
  const port = await new Promise((resolve, reject) => {
    let log = "";
    child.stdout.on("data", (s) => { log += s; const m = log.match(/port: (\d+)/); if (m) resolve(m[1]); });
    child.once("exit", () => reject(new Error("隔离服务提前退出")));
  });
  async function local(path, data) {
    const res = await fetch("http://127.0.0.1:" + port + "/api/" + path, data ? {
      method: "POST", headers: { "content-type": "application/json", "x-ai-watcher-admin-token": admin }, body: JSON.stringify(data),
    } : {});
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.ok(!JSON.stringify(json).includes(h.token));
    return json;
  }
  const route = "internal/runtime-config";
  const probe = await local("internal/test-connection", { model: { key: "" }, search: { key: "" } });
  assert.equal(probe.model.reason, "not_configured");
  assert.equal(probe.search.reason, "not_configured");
  assert.equal(probe.supplement, null);
  const runtime = { mode: "relay", model: { key: h.token, baseUrl: relay.url + "/v1", model: "deepseek-flash" },
    search: { key: h.token, baseUrl: relay.url + "/v1/web-search" } };
  assert.equal((await local(route, runtime)).search.supplement.mode, "disabled");
  const ready = await local(route, { ...runtime, deepseekSearchEnabled: (await h.me()).deepseek_search_enabled });
  assert.equal(ready.search.supplement.mode, "live");
  const url = "https://www.bilibili.com/video/BV1testAA111/";
  await local("ingest", { origin: "synthetic", session_id: "sample", page_context: "video_related", page: { url, title: text } });
  await local("verify", { url, trigger: "manual", override_gate: true });
  let result;
  for (let i = 0; i < 100; i++) {
    result = await local("verify?peek=1&url=" + encodeURIComponent(url));
    if (result.status !== "running") break;
    await delay(50);
  }
  assert.equal(result.strategy, "agent");
  assert.equal(result.last_round.body_fetch.enabled, true);
  assert.deepEqual(calls.filter((s) => s.endsWith("search")), ["/v1/web-search", "/v1/tools/search"]);
  assert.equal(result.verifications[0].assessment, "strong_support");
  assert.equal((await h.me()).bocha_count_today, 1);
  assert.equal((await h.me()).deepseek_search_count_today, 1);
  assert.equal((await local(route, { mode: "offline" })).search.supplement.mode, "disabled");
});
