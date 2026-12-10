import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { waitForChildOutput, ROOT } from "../../../../../tools/e2e/harness.mjs";
import { cleanup, startServer, tempDir } from "../../../../server/_helpers.mjs";
import { caseOf, manualCase, runNode } from "../../../reuse.mjs";
import { within } from "../barrier.mjs";

const entrypoint = "relay/src/main.js";
const password = "synthetic-relay-password";
const invite = "synthetic-relay-invite";
const credentials = { username: "stability-reader", password };
const ready = /\[relay\] listening=(http:\/\/127\.0\.0\.1:\d+)/;
const card = "tests/datasets/cross-module/STB/STB-04/README.md";
const sources = [card, entrypoint, "tools/e2e/harness.mjs", "tests/server/_helpers.mjs",
  "tests/datasets/cross-module/STB/barrier.mjs", "tests/datasets/reuse.mjs"];

const modelOK = () => Response.json({
  choices: [{ message: { content: "合成模型响应" } }], usage: { total_tokens: 5 },
});
const searchOK = () => Response.json({ code: 200, data: { webPages: { value: [] } } });

async function withUpstreams(handle, check) {
  const requests = [];
  const dir = tempDir("relay-process");
  const mock = async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const call = { method: req.method, path: req.url, model: payload.model,
        input: payload.messages?.[0]?.content ?? payload.query };
      requests.push(call);
      const reply = handle(call);
      if (!reply) return; // 保持连接直至中转自己的启动超时。
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(await reply.text());
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  };
  let upstream;
  try {
    upstream = await startServer(mock);
    // 测试子进程仅接收显式设置的合成凭据和本机上游地址。
    const env = {
      SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
      RELAY_HOST: "127.0.0.1", RELAY_PORT: "0", RELAY_DATA_DIR: dir,
      RELAY_INVITE_CODE: invite, RELAY_ADMIN_PASSWORD: password,
      LLM_PROVIDER: "deepseek", LLM_MODEL: "synthetic-first",
      LLM_API_KEY: "synthetic-model-key", LLM_BASE_URL: upstream.url + "/first/v1",
      LLM_STARTUP_CHECK_TIMEOUT_MS: "1000",
      BOCHA_API_KEY: "synthetic-search-key", BOCHA_BASE_URL: upstream.url + "/bocha/v1/web-search",
      BOCHA_STARTUP_CHECK: "0", QUOTA_TIMEZONE: "Asia/Shanghai",
      DEFAULT_DAILY_CREDITS: "0.5", GLOBAL_DAILY_CREDITS_CAP: "1",
      COST_LLM_CREDITS: "0.1", COST_BOCHA_CREDITS: "0.3",
    };
    return await check({ env, upstream: upstream.url, requests });
  } finally {
    try {
      await upstream?.close();
    } finally {
      cleanup(dir);
    }
  }
}

function failedStartup(reply, expected) {
  return () => withUpstreams(() => reply(), async ({ env, requests }) => {
    const result = await runNode([entrypoint], env, 10000);
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.stdout, ready, "自检失败前后均不应发布就绪地址");
    assert.match(result.stderr, /LLM 上游连通性自检失败/);
    assert.match(result.stderr, expected);
    assert.deepEqual(requests, [{
      method: "POST", path: "/first/v1/chat/completions", model: "synthetic-first", input: "Reply with OK",
    }]);
    return "正式中转进程退出 1，未报告监听地址，模拟模型收到 1 次探测";
  });
}

async function stop(child, closed) {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  try {
    return await within(closed, "中转进程停止");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
}

async function withRelay(env, check) {
  // 固定账本业务时间，避免测试正好跨越北京时间午夜。网络超时仍由真实计时器触发。
  const now = Date.parse("2026-12-10T12:00:00+08:00");
  const clockModule = "data:text/javascript," + encodeURIComponent("Date.now = () => " + now);
  const child = spawn(process.execPath, ["--import", clockModule, entrypoint],
    { cwd: ROOT, env: { ...env, LLM_STARTUP_CHECK_TIMEOUT_MS: "5000" }, stdio: ["ignore", "pipe", "pipe"] });
  const closed = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
    child.once("error", (error) => resolve({ error }));
  });
  try {
    const { match } = await waitForChildOutput(child, ready);
    child.stdout.resume();
    child.stderr.resume();
    const base = match[1];
    return await check(async (method, path, { data, token } = {}) => {
      const response = await fetch(base + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { ...(data ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}) },
        body: data ? JSON.stringify(data) : undefined });
      return { status: response.status, body: await response.json() };
    });
  } finally {
    await stop(child, closed);
  }
}

async function assertUsage(call, token, admin, expected) {
  const { status, body } = await call("GET", "/v1/me", { token });
  assert.equal(status, 200);
  assert.deepEqual([body.used_today, body.llm_count_today, body.bocha_count_today], expected.slice(0, 3));
  const overview = await call("GET", "/v1/admin/overview?date=" + body.day, { token: admin });
  assert.equal(overview.status, 200);
  assert.deepEqual([overview.body.used_credits, overview.body.llm_count, overview.body.bocha_count, overview.body.total_tokens],
    expected);
  return [body.provider, body.model];
}

const modelCall = (call, token) => call("POST", "/v1/chat/completions", {
  token, data: { messages: [{ role: "user", content: "合成问题" }] },
});
const searchCall = (call, token) => call("POST", "/v1/web-search", { token, data: { query: "合成检索" } });

export const cases = [
  caseOf("STB-04-01", "ENG-06 模型启动自检收到 401 时拒绝启动",
    failedStartup(() => Response.json({}, { status: 401 }), /status=401/), { sources }),
  caseOf("STB-04-02", "ENG-06 模型启动自检收到非 JSON 时拒绝启动",
    failedStartup(() => new Response("{", { headers: { "content-type": "application/json" } }), /响应格式非 OpenAI 兼容/), { sources }),
  caseOf("STB-04-03", "ENG-06 模型启动自检真实超时时拒绝启动",
    failedStartup(() => null, /reason=请求超时/), { sources }),
  caseOf("STB-04-04", "ENG-06 启用博查启动自检时，上游业务失败码阻止启动", () =>
    withUpstreams(({ path }) => path.startsWith("/bocha")
      ? Response.json({ code: 503 }) : modelOK(), async ({ env, requests }) => {
      const result = await runNode([entrypoint], { ...env, BOCHA_STARTUP_CHECK: "1" }, 10000);
      assert.equal(result.code, 1);
      assert.doesNotMatch(result.stdout, ready);
      assert.match(result.stderr, /博查上游连通性自检失败.*status=503/);
      assert.deepEqual(requests.map(({ method, path }) => [method, path]), [
        ["POST", "/first/v1/chat/completions"], ["POST", "/bocha/v1/web-search"],
      ]);
      return "模型探测成功后执行博查探测，HTTP 200 中业务码 503 触发退出 1";
    }), { sources }),
  caseOf("STB-04-05", "ENG-06 中转进程重启后保留会话与账本，并切换模型上游", () =>
    withUpstreams(({ path }) => path.startsWith("/bocha") ? searchOK() : modelOK(),
      async ({ env, upstream, requests }) => {
        const { token, admin, revoked } = await withRelay(env, async (call) => {
          assert.deepEqual(await call("GET", "/health"), { status: 200, body: { ok: true } });
          const registered = await call("POST", "/v1/auth/register", { data: { ...credentials, invite_code: invite } });
          const adminLogin = await call("POST", "/v1/auth/login", { data: { username: "admin", password } });
          const secondLogin = await call("POST", "/v1/auth/login", { data: credentials });
          assert.deepEqual([registered.status, adminLogin.status, secondLogin.status], [201, 200, 200]);
          const token = registered.body.token;
          const admin = adminLogin.body.token;
          const revoked = secondLogin.body.token;
          assert.ok(token && admin && revoked);
          assert.equal((await call("POST", "/v1/auth/logout", { token: revoked })).status, 200);
          assert.equal((await modelCall(call, token)).status, 200);
          assert.equal((await searchCall(call, token)).status, 200);
          assert.deepEqual(await assertUsage(call, token, admin, [0.4, 1, 1, 5]), ["deepseek", "synthetic-first"]);
          return { token, admin, revoked };
        });
        assert.deepEqual(requests.map(({ path, model, input }) => [path, model, input]), [
          ["/first/v1/chat/completions", "synthetic-first", "Reply with OK"],
          ["/first/v1/chat/completions", "synthetic-first", "合成问题"],
          ["/bocha/v1/web-search", undefined, "合成检索"],
        ]);
        requests.length = 0;
        await withRelay({ ...env, LLM_PROVIDER: "openai", LLM_MODEL: "synthetic-next",
          LLM_BASE_URL: upstream + "/next/v1", BOCHA_STARTUP_CHECK: "1" }, async (call) => {
          assert.deepEqual(await assertUsage(call, token, admin, [0.4, 1, 1, 5]), ["openai", "synthetic-next"]);
          const denied = await call("GET", "/v1/me", { token: revoked });
          assert.deepEqual([denied.status, denied.body.error?.code], [401, "invalid_token"]);
          const quota = await searchCall(call, token);
          assert.deepEqual([quota.status, quota.body.error?.code], [403, "quota_exhausted"]);
          assert.equal((await modelCall(call, token)).status, 200);
          await assertUsage(call, token, admin, [0.5, 2, 1, 10]);
        });
        assert.deepEqual(requests.map(({ path, model, input }) => [path, model, input]), [
          ["/next/v1/chat/completions", "synthetic-next", "Reply with OK"],
          ["/bocha/v1/web-search", undefined, "AI Watcher"],
          ["/next/v1/chat/completions", "synthetic-next", "合成问题"],
        ]);
        return "新进程保留有效会话、撤销状态和个人／全站账本，新地址负责探测及业务调用";
      }), { sources }),
  manualCase("STB-04-06", "ENG-06 预发布 HTTPS 中转、系统托管与备份恢复", card),
  manualCase("STB-04-07", "ENG-05 最终安装包与真实 B 站完整链路", card),
];
