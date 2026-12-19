// relay 审查修复回归：P0-4 上游 4xx 退款、P0-5 超时/断连退款与结算、P0-6 流式文件、
// P1-7 优雅停机、P1-8/P1-14/P2-2 下载页文案、P1-11 日志与备份、P1-12 管理员保护与密码重置。
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { Agent, createServer, request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { streamFile } from "../../relay/src/stream-file.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { cleanup, startServer, tempDir } from "./_helpers.mjs";

const INVITE = "test-invite";
const ADMIN_PASSWORD = "admin-password-123";
const READER_PASSWORD = "reader-password-123";
const CHAT_BODY = { messages: [{ role: "user", content: "测试问题" }] };

function baseEnv(extra = {}) {
  return {
    RELAY_INVITE_CODE: INVITE,
    RELAY_ADMIN_USERNAME: "admin",
    RELAY_ADMIN_PASSWORD: ADMIN_PASSWORD,
    LLM_API_KEY: "sk-test-model-key",
    BOCHA_API_KEY: "sk-test-bocha-key",
    DEEPSEEK_SEARCH_API_KEY: "",
    LLM_BASE_URL: "https://llm.example.invalid/v1",
    BOCHA_BASE_URL: "https://search.example.invalid/v1/web-search",
    ...extra,
  };
}

function setupRelay(t, { env = {}, fetchImpl = () => assert.fail("不应调用模拟上游"), nowMs = Date.parse("2026-12-16T10:00:00+08:00") } = {}) {
  const now = () => nowMs;
  const config = loadConfig(baseEnv(env));
  const db = createRelayDb({ file: ":memory:", now });
  t.after(() => db.close());
  db.ensureAdminUser({ username: config.adminUsername, password: config.adminPassword, dailyLimitUnits: config.defaultDailyUnits });
  const relay = createRelayApp({ config, db, rateLimiter: createRateLimiter({ now }), now, fetchImpl, failDelayMs: 0 });
  const auth = (token) => ({ authorization: "Bearer " + token });
  const call = (method, path, body, token) => callHandler(relay, method, path, body, token ? auth(token) : {});
  const register = (username, password = READER_PASSWORD) => call("POST", "/v1/auth/register", { username, password, invite_code: INVITE });
  const login = (username, password = READER_PASSWORD) => call("POST", "/v1/auth/login", { username, password });
  return { config, db, relay, call, register, login, auth, now };
}

async function registerReader(h, username = "reader") {
  const res = await h.register(username);
  assert.equal(res.status, 201);
  return { username, token: res.body.token, password: READER_PASSWORD };
}

async function waitFor(cond, timeoutMs = 2000, label = "条件") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail("等待超时：" + label);
}

const ME_QUERY = async (h, token) => (await h.call("GET", "/v1/me", undefined, token)).body;

function withConsoleCapture(t, method) {
  const original = console[method];
  const lines = [];
  console[method] = (...args) => { lines.push(args.map(String).join(" ")); };
  t.after(() => { console[method] = original; });
  return lines;
}

function stubFetchThatAbortsOnSignal(flags) {
  return (url, init) => {
    flags.started += 1;
    if (flags.onStart) flags.onStart();
    return new Promise((resolve, reject) => {
      const signal = init.signal;
      const onAbort = () => {
        flags.aborted = true;
        reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
    });
  };
}

// P0-4：chat 与博查上游 4xx 一律退款，返回本服务自己的错误码与中文提示，不透传上游 body。
test("P0-4 chat/博查上游 4xx 一律退款且不透传上游响应体", async (t) => {
  const warns = withConsoleCapture(t, "warn");
  let nextStatus = 402;
  const fetchImpl = async () => new Response(
    JSON.stringify({ error: { message: "UPSTREAM_SECRET_LEAK" } }),
    { status: nextStatus, headers: { "content-type": "application/json" } },
  );
  const h = setupRelay(t, { fetchImpl });
  const reader = await registerReader(h);
  const expected = {
    400: { status: 400, code: "invalid_request" },
    422: { status: 400, code: "invalid_request" },
    401: { status: 502, code: "upstream_auth_error" },
    402: { status: 502, code: "upstream_quota" },
    403: { status: 502, code: "upstream_quota" },
    429: { status: 429, code: "upstream_rate_limited" },
  };
  for (const upstreamStatus of [400, 422, 401, 402, 403, 429]) {
    nextStatus = upstreamStatus;
    const expect = expected[upstreamStatus];
    for (const [label, path, body] of [
      ["chat", "/v1/chat/completions", CHAT_BODY],
      ["bocha", "/v1/web-search", { query: "测试检索" }],
    ]) {
      const res = await h.call("POST", path, body, reader.token);
      assert.equal(res.status, expect.status, label + " 上游 " + upstreamStatus + " 的 HTTP 状态");
      assert.equal(res.body?.ok, false, label + " 应返回 ok:false");
      assert.equal(res.body?.error?.code, expect.code, label + " 上游 " + upstreamStatus + " 的错误码");
      assert.match(res.body?.error?.message ?? "", /[\u4e00-\u9fa5]/, label + " 应返回中文提示");
      assert.ok(!res.text.includes("UPSTREAM_SECRET_LEAK"), label + " 不得透传上游响应体");
    }
  }
  const me = await ME_QUERY(h, reader.token);
  assert.equal(me.used_today, 0, "上游 4xx 不得扣减用户额度");
  assert.equal(me.llm_count_today, 0);
  assert.equal(me.bocha_count_today, 0);
  assert.ok(warns.some((line) => line.includes("[relay] upstream_failure") && line.includes("route=llm") && line.includes("status=402") && line.includes("category=upstream_quota") && line.includes("category_count=")), "应有带分类计数的结构化上游告警日志");
  for (const line of warns) {
    assert.ok(!line.includes("sk-test-model-key"), "日志不得包含上游 Key");
    assert.ok(!line.includes("sk-test-bocha-key"), "日志不得包含博查 Key");
    assert.ok(!line.includes("UPSTREAM_SECRET_LEAK"), "日志不得包含上游正文");
  }
});

test("P0-4 正常 200 仍结算积分", async (t) => {
  const fetchImpl = async (url) => {
    if (new URL(url).pathname.endsWith("/chat/completions")) {
      return Response.json({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } });
    }
    return Response.json({ code: 200, data: { webPages: { value: [] } } });
  };
  const h = setupRelay(t, { fetchImpl });
  const reader = await registerReader(h);
  const chatRes = await h.call("POST", "/v1/chat/completions", CHAT_BODY, reader.token);
  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.body?.choices?.[0]?.message?.content, "ok");
  const searchRes = await h.call("POST", "/v1/web-search", { query: "测试检索" }, reader.token);
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body?.code, 200);
  const me = await ME_QUERY(h, reader.token);
  assert.equal(me.used_today, 0.4, "chat 0.1 + 博查 0.3");
  assert.equal(me.llm_count_today, 1);
  assert.equal(me.bocha_count_today, 1);
});

// P0-5：未收到上游 200 前客户端断开 → 中止上游并退款。
test("P0-5 客户端在收到上游 200 前断开：中止上游并退款", { timeout: 15000 }, async (t) => {
  for (const [label, path, body] of [
    ["chat", "/v1/chat/completions", CHAT_BODY],
    ["bocha", "/v1/web-search", { query: "断连测试" }],
  ]) {
    const flags = { started: 0, aborted: false };
    const h = setupRelay(t, { fetchImpl: stubFetchThatAbortsOnSignal(flags) });
    const reader = await registerReader(h, label === "chat" ? "reader_chat" : "reader_bocha");
    const srv = await startServer(h.relay);
    const started = Promise.withResolvers();
    flags.onStart = () => started.resolve();
    try {
      const controller = new AbortController();
      const pending = fetch(srv.url + path, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + reader.token },
        body: JSON.stringify(body),
        signal: controller.signal,
      }).catch(() => null);
      await started.promise;
      assert.equal(flags.started, 1);
      controller.abort();
      await pending;
      await waitFor(() => flags.aborted, 2000, label + " 上游应收到 abort");
      await waitFor(async () => (await ME_QUERY(h, reader.token)).used_today === 0, 2000, label + " 积分应退回");
      const me = await ME_QUERY(h, reader.token);
      assert.equal(me.llm_count_today + me.bocha_count_today, 0, label + " 不应计次");
    } finally {
      await srv.close();
    }
  }
});

// P0-5：已收到上游 200 后客户端断开 → 仍结算（成本已发生）。
test("P0-5 已收到上游 200 后客户端断开：仍结算积分", { timeout: 15000 }, async (t) => {
  for (const [label, path, body, payload, expectedUsed, countField] of [
    ["chat", "/v1/chat/completions", CHAT_BODY, { choices: [{ message: { content: "OK" } }], usage: { total_tokens: 3 } }, 0.1, "llm_count_today"],
    ["bocha", "/v1/web-search", { query: "200 后断连" }, { code: 200, data: { webPages: { value: [] } } }, 0.3, "bocha_count_today"],
  ]) {
    const release = Promise.withResolvers();
    const reachedUpstream = Promise.withResolvers();
    let upstreamSignal = null;
    const fetchImpl = async (url, init) => {
      upstreamSignal = init.signal;
      reachedUpstream.resolve();
      const encoded = new TextEncoder().encode(JSON.stringify(payload));
      const stream = new ReadableStream({
        async start(controller) {
          await release.promise;
          controller.enqueue(encoded);
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    };
    const h = setupRelay(t, { fetchImpl });
    const reader = await registerReader(h, label === "chat" ? "reader_after_chat" : "reader_after_bocha");
    const srv = await startServer(h.relay);
    try {
      const controller = new AbortController();
      const pending = fetch(srv.url + path, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + reader.token },
        body: JSON.stringify(body),
        signal: controller.signal,
      }).catch(() => null);
      await reachedUpstream.promise;
      // 给 relay 的 fetch 续体留出执行时间，确保已观察到上游响应。
      await new Promise((r) => setTimeout(r, 100));
      controller.abort();
      await pending;
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(upstreamSignal.aborted, false, label + "：已收到上游响应后不应再中止上游");
      release.resolve();
      await waitFor(async () => (await ME_QUERY(h, reader.token)).used_today === expectedUsed, 3000, label + " 应仍结算");
      const me = await ME_QUERY(h, reader.token);
      assert.equal(me[countField], 1, label + " 应计次");
    } finally {
      release.resolve();
      await srv.close();
    }
  }
});

// P0-5：上游超时 → 504 且退款（chat 与博查都走独立超时）。
test("P0-5 上游超时返回 504 并退款", { timeout: 10000 }, async (t) => {
  // Node 22 的 AbortSignal.timeout 定时器是 unref 的；本用例没有监听中的服务器，
  // 需要一个 ref 的定时器撑住事件循环，直到上游超时触发。
  const keepAlive = setTimeout(() => {}, 8000);
  t.after(() => clearTimeout(keepAlive));
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    const signal = init.signal;
    const onAbort = () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError"));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
  const h = setupRelay(t, { env: { LLM_TIMEOUT_MS: "1000" }, fetchImpl });
  assert.equal(h.config.llmTimeoutMs, 1000);
  assert.equal(h.config.bochaTimeoutMs, 1000, "博查超时默认取 min(LLM_TIMEOUT_MS, 7500)");
  const hOverride = setupRelay(t, { env: { BOCHA_TIMEOUT_MS: "2500" } });
  assert.equal(hOverride.config.bochaTimeoutMs, 2500, "BOCHA_TIMEOUT_MS 可显式覆盖");
  assert.equal(hOverride.config.llmTimeoutMs, 45000, "模型超时不受博查超时影响");
  const reader = await registerReader(h);
  const [chatRes, searchRes] = await Promise.all([
    h.call("POST", "/v1/chat/completions", CHAT_BODY, reader.token),
    h.call("POST", "/v1/web-search", { query: "超时测试" }, reader.token),
  ]);
  assert.equal(chatRes.status, 504);
  assert.equal(chatRes.body?.error?.code, "upstream_error");
  assert.match(chatRes.body?.error?.message ?? "", /超时/);
  assert.equal(searchRes.status, 504);
  assert.equal(searchRes.body?.error?.code, "upstream_error");
  assert.match(searchRes.body?.error?.message ?? "", /超时/);
  const me = await ME_QUERY(h, reader.token);
  assert.equal(me.used_today, 0);
  assert.equal(me.llm_count_today, 0);
  assert.equal(me.bocha_count_today, 0);
});

// P0-6：streamFile 读流失败不崩、未发头回 404/500、已发头销毁响应；res close 销毁读流。
class FakeResponse extends EventEmitter {
  constructor() {
    super();
    this.headersSent = false;
    this.statusCode = 0;
    this.body = "";
    this.destroyed = false;
    this.writableEnded = false;
  }
  writeHead(status, headers) {
    this.statusCode = status;
    this.headers = headers;
    this.headersSent = true;
  }
  end(chunk = "") {
    this.body += String(chunk);
    this.writableEnded = true;
  }
  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
}

test("P0-6 streamFile 处理读取错误与客户端断开", async (t) => {
  const dir = tempDir("relay-stream-file");
  t.after(() => cleanup(dir));
  const missing = join(dir, "missing.bin");

  const res404 = new FakeResponse();
  streamFile(res404, missing);
  await waitFor(() => res404.writableEnded, 1000, "未发头时应返回错误响应");
  assert.equal(res404.statusCode, 404);
  assert.match(res404.body, /asset_not_found/);

  const resDestroy = new FakeResponse();
  resDestroy.headersSent = true;
  streamFile(resDestroy, missing);
  await waitFor(() => resDestroy.destroyed, 1000, "已发头时读流失败应销毁响应");
  assert.equal(resDestroy.statusCode, 0, "已发头后不得再写状态行");

  const file = join(dir, "payload.bin");
  writeFileSync(file, Buffer.alloc(1024 * 1024, 7));
  const resClose = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  resClose.headersSent = true;
  const rs = streamFile(resClose, file);
  await once(rs, "open");
  resClose.destroy();
  await waitFor(() => rs.destroyed, 1000, "res close 后应销毁读流");
  assert.equal(rs.destroyed, true);
});

test("P0-6 下载中断不崩溃且服务继续可用", async (t) => {
  const dir = tempDir("relay-stream-http");
  t.after(() => cleanup(dir));
  const dlDir = join(dir, "downloads");
  mkdirSync(dlDir, { recursive: true });
  const big = Buffer.alloc(2 * 1024 * 1024, 65);
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.dmg"), big);
  const h = setupRelay(t, { env: { RELAY_DOWNLOADS_DIR: dlDir } });
  const srv = await startServer(h.relay);
  t.after(() => srv.close());
  const ac = new AbortController();
  const res = await fetch(srv.url + "/downloads/AI-Watcher-0.1.0-mac-arm64.dmg", { signal: ac.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  ac.abort();
  await new Promise((r) => setTimeout(r, 80));
  const health = await fetch(srv.url + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
});

// P1-7：有 keep-alive 连接时 SIGTERM 在 1s 内正常退出。
test("P1-7 relay 存在 keep-alive 空闲连接时 SIGTERM 快速退出", {
  timeout: 20000,
  // Windows 没有 POSIX SIGTERM 语义（kill 会直接终止进程），优雅停机由 Linux relay/systemd 部署验证。
  skip: process.platform === "win32" ? "Windows 无 POSIX SIGTERM" : false,
}, async (t) => {
  const stub = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
    });
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => stub.close(resolve)));
  const stubPort = stub.address().port;
  const dir = tempDir("relay-shutdown");
  t.after(() => cleanup(dir));
  const mainPath = fileURLToPath(new URL("../../relay/src/main.js", import.meta.url));
  const child = spawn(process.execPath, [mainPath], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: {
      ...process.env,
      RELAY_PORT: "0",
      RELAY_HOST: "127.0.0.1",
      RELAY_DATA_DIR: dir,
      RELAY_INVITE_CODE: INVITE,
      RELAY_ADMIN_PASSWORD: ADMIN_PASSWORD,
      LLM_API_KEY: "sk-test-model-key",
      LLM_BASE_URL: "http://127.0.0.1:" + stubPort + "/v1",
      BOCHA_API_KEY: "sk-test-bocha-key",
      BOCHA_STARTUP_CHECK: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (child.exitCode == null) child.kill("SIGKILL"); });
  let output = "";
  child.stderr.on("data", (d) => { output += String(d); });
  const port = await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      output += String(d);
      const m = output.match(/listening=http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) resolve(m[1]);
    });
    child.once("exit", (code) => reject(new Error("relay 提前退出 code=" + code + " " + output)));
  });
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  await new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: "/health", agent }, (res) => {
      res.resume();
      res.once("end", resolve);
    });
    req.once("error", reject);
    req.end();
  });
  const startedAt = Date.now();
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  const [code] = await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(() => resolve(["timeout"]), 4000)),
  ]);
  const elapsed = Date.now() - startedAt;
  assert.notEqual(code, "timeout", "SIGTERM 后应退出");
  assert.equal(code, 0, "优雅停机应返回退出码 0；输出：" + output);
  assert.ok(elapsed < 1500, "keep-alive 空闲连接不应拖满 5s，实际 " + elapsed + "ms");
});

// P1-12：管理员不能停用自己；重置密码后旧会话失效、新临时密码可登录、写入审计。
test("P1-12 管理员自停用保护、重置密码与审计日志", async (t) => {
  const h = setupRelay(t);
  const reader = await registerReader(h, "reader");
  const adminLogin = await h.call("POST", "/v1/auth/login", { username: "admin", password: ADMIN_PASSWORD });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.body.token;

  const selfDisable = await h.call("PATCH", "/v1/admin/users/admin", { disabled: true }, adminToken);
  assert.equal(selfDisable.status, 403);
  assert.equal(selfDisable.body?.error?.code, "cannot_disable_self");
  const adminMe = await h.call("GET", "/v1/me", undefined, adminToken);
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.body.role, "admin");

  const rolePatch = await h.call("PATCH", "/v1/admin/users/reader", { role: "user" }, adminToken);
  assert.equal(rolePatch.status, 400);
  assert.equal(rolePatch.body?.error?.code, "invalid_request");

  await registerReader(h, "audited");
  const limitPatch = await h.call("PATCH", "/v1/admin/users/audited", { daily_credits_limit: 5 }, adminToken);
  assert.equal(limitPatch.status, 200);

  const adminPage = await h.call("GET", "/admin");
  assert.equal(adminPage.status, 200);
  assert.match(adminPage.text, /重置密码/);
  assert.match(adminPage.text, /reset-password/);
  assert.match(adminPage.text, /管理员操作审计/);

  const forbiddenReset = await h.call("POST", "/v1/admin/users/reader/reset-password", {}, reader.token);
  assert.equal(forbiddenReset.status, 403);

  const resetRes = await h.call("POST", "/v1/admin/users/reader/reset-password", {}, adminToken);
  assert.equal(resetRes.status, 200);
  const tempPassword = resetRes.body.temporary_password;
  assert.equal(typeof tempPassword, "string");
  assert.ok(tempPassword.length >= 8, "临时密码长度应满足注册下限");
  assert.ok(!resetRes.text.includes(reader.password));

  const oldSession = await h.call("GET", "/v1/me", undefined, reader.token);
  assert.equal(oldSession.status, 401, "重置密码后旧会话应失效");
  const oldPasswordLogin = await h.call("POST", "/v1/auth/login", { username: "reader", password: reader.password });
  assert.equal(oldPasswordLogin.status, 401);
  const newLogin = await h.call("POST", "/v1/auth/login", { username: "reader", password: tempPassword });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.user.username, "reader");

  const audit = await h.call("GET", "/v1/admin/audit?limit=20", undefined, adminToken);
  assert.equal(audit.status, 200);
  const resetEntries = audit.body.items.filter((it) => it.action === "reset_password" && it.target_username === "reader");
  assert.equal(resetEntries.length, 1);
  assert.equal(resetEntries[0].admin_username, "admin");
  const updateEntries = audit.body.items.filter((it) => it.action === "update_user" && it.target_username === "audited");
  assert.equal(updateEntries.length, 1);
  assert.match(updateEntries[0].detail, /daily_credits_limit=5/);
  assert.ok(!JSON.stringify(audit.body).includes(tempPassword), "审计日志不得记录临时密码");
  const deniedAudit = await h.call("GET", "/v1/admin/audit", undefined, newLogin.body.token);
  assert.equal(deniedAudit.status, 403);

  const notFound = await h.call("POST", "/v1/admin/users/no-such-user/reset-password", {}, adminToken);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body?.error?.code, "user_not_found");
});

// P1-11：顶层 500 与上游告警日志均不含 Key/正文。
test("P1-11 顶层 catch 记录 500 日志且不含 Key/正文", async (t) => {
  const errors = withConsoleCapture(t, "error");
  const h = setupRelay(t);
  const reader = await registerReader(h);
  h.db.getUserUsage = () => { throw new Error("boom-secret-body"); };
  const res = await h.call("GET", "/v1/me", undefined, reader.token);
  assert.equal(res.status, 500);
  assert.equal(res.body?.error?.code, "internal_error");
  const line = errors.find((entry) => entry.includes("[relay] 500"));
  assert.ok(line, "应打印 [relay] 500 日志");
  assert.ok(line.includes("GET"));
  assert.ok(line.includes("/v1/me"));
  assert.ok(line.includes("boom-secret-body"), "应包含错误栈/错误信息");
  assert.ok(!line.includes(reader.token), "日志不得包含访问令牌");
});

// P1-11：备份脚本、systemd timer 与 StateDirectory。
test("P1-11 备份脚本可用、每日 timer 与 StateDirectory 就位", (t) => {
  const service = readFileSync(new URL("../../relay/deploy/ai-watcher-relay.service", import.meta.url), "utf8");
  assert.match(service, /^StateDirectory=ai-watcher-relay$/m);
  const timer = readFileSync(new URL("../../relay/deploy/ai-watcher-relay-backup.timer", import.meta.url), "utf8");
  assert.match(timer, /OnCalendar=/);
  assert.match(timer, /Persistent=true/);
  const backupService = readFileSync(new URL("../../relay/deploy/ai-watcher-relay-backup.service", import.meta.url), "utf8");
  assert.match(backupService, /ExecStart=\/opt\/ai-watcher-relay\/deploy\/backup\.sh/);
  const readme = readFileSync(new URL("../../relay/README.md", import.meta.url), "utf8");
  assert.match(readme, /backup\.sh/);
  assert.match(readme, /ai-watcher-relay-backup\.timer/);

  const script = fileURLToPath(new URL("../../relay/deploy/backup.sh", import.meta.url));
  // backup.sh 面向 Linux systemd 部署（bash + sqlite3）；Windows 上只校验文件内容，跳过权限位与脚本实跑。
  if (process.platform === "win32") {
    t.skip("backup.sh 面向 Linux 部署，Windows 仅校验文件内容");
    return;
  }
  assert.ok(statSync(script).mode & 0o111, "backup.sh 应可执行");
  if (spawnSync("bash", ["-c", "command -v sqlite3"]).status !== 0) {
    t.skip("本机没有 sqlite3 命令，跳过脚本实跑");
    return;
  }
  const dir = tempDir("relay-backup");
  t.after(() => cleanup(dir));
  const db = createRelayDb({ file: join(dir, "relay.db") });
  db.ensureAdminUser({ username: "admin", password: ADMIN_PASSWORD, dailyLimitUnits: db.getAdminUsers("2026-12-16")[0]?.daily_limit_units ?? 1000 });
  db.close();
  const backupDir = join(dir, "backups");
  mkdirSync(backupDir, { recursive: true });
  const oldBackup = join(backupDir, "relay-20000101-000000.db");
  writeFileSync(oldBackup, "old");
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 3600 * 1000);
  utimesSync(oldBackup, tenDaysAgo, tenDaysAgo);

  const result = spawnSync("bash", [script], {
    env: { ...process.env, RELAY_DATA_DIR: dir },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, "backup.sh 应执行成功：" + result.stderr + result.stdout);
  const backups = readdirSync(backupDir).filter((name) => /^relay-\d{8}-\d{6}\.db$/.test(name));
  assert.ok(backups.length >= 1, "应生成带时间戳的备份文件");
  assert.ok(!existsSync(oldBackup), "超过 7 天的旧备份应被清理");
  const backupDb = new DatabaseSync(join(backupDir, backups[0]));
  const row = backupDb.prepare("SELECT COUNT(*) AS n FROM users").get();
  backupDb.close();
  assert.equal(row.n, 1, "备份库应包含原始数据");
});

// P1-8 / P1-14 / P2-2：下载页「首次使用」可折叠指引与版本口径。
test("P1-8/P1-14/P2-2 下载页首次使用指引与新文案", async (t) => {
  const h = setupRelay(t, { env: { RELAY_DOWNLOADS_DIR: join(tempDir("relay-copy"), "downloads") } });
  const page = await h.call("GET", "/download");
  assert.equal(page.status, 200);
  const html = page.text;
  assert.match(html, /<details class="release-guide" aria-label="首次使用">/, "首次使用指引应默认收起为 details");
  assert.match(html, /<span class="release-guide-title">首次使用<\/span>/);
  assert.match(html, /拖入「应用程序」/);
  assert.ok(html.includes('xattr -dr com.apple.quarantine "/Applications/AI Watcher.app"'));
  assert.ok(html.includes('id="copy-xattr-btn"'));
  assert.match(html, /已损坏，无法打开/);
  assert.ok(html.includes("chmod +x AI-Watcher-*.AppImage"));
  assert.ok(html.includes('id="copy-chmod-btn"'));
  assert.match(html, /更多信息」→「仍要运行/);
  assert.match(html, /macOS 14\.2 及以上 · Apple Silicon/);
  assert.ok(!html.includes("macOS 12"), "不应再出现 macOS 12");
  assert.match(html, /SHA-256 校验信息/);
  assert.ok(!html.includes("SECURITY_TIPS"), "安全提示不应再藏在弹窗脚本里");
  assert.ok(!html.includes("open-security-tip"), "安全提示按钮已移除");
  assert.match(html, /在访达\/资源管理器中显示/);
  assert.ok(!html.includes("在文件中显示"));

  const manifest = await h.call("GET", "/downloads/manifest.json");
  assert.equal(manifest.status, 200);
  const mac = manifest.body.platforms.find((p) => p.id === "darwin-arm64");
  assert.equal(mac.requirement, "macOS 14.2 及以上 · Apple Silicon");
});
