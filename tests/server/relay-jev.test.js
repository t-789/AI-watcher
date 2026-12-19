import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRelayApp } from "../../relay/src/server.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { callHandler } from "../datasets/offline-http.mjs";

const JEV_BASE = "https://jev.example.invalid/v1/systemone";
const BOCHA_BASE = "https://bocha.example.invalid/v1/web-search";

async function relayFor(t, fetchImpl, opts = {}) {
  const config = loadConfig({
    RELAY_INVITE_CODE: "test-only",
    RELAY_ADMIN_PASSWORD: "local-password",
    LLM_API_KEY: "model-only",
    BOCHA_API_KEY: "bocha-only",
    BOCHA_BASE_URL: BOCHA_BASE,
    BOCHA_JEV_BASE_URL: JEV_BASE,
    ...opts,
  });
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  db.ensureAdminUser({ username: config.adminUsername, password: "local-password", dailyLimitUnits: config.defaultDailyUnits });
  const rateLimiter = createRateLimiter({
    userRpmLlm: config.userRpmLlm,
    userRpmBocha: config.userRpmBocha,
    userRpmJev: config.rateLimitJevRpm,
  });
  const app = createRelayApp({ config, db, rateLimiter, fetchImpl, failDelayMs: 0 });
  const register = await callHandler(app, "POST", "/v1/auth/register", {
    username: "reader", password: "local-password", invite_code: "test-only",
  });
  const token = register.body.token;
  const call = (method, path, body, auth = token) => callHandler(app, method, path, body,
    auth ? { authorization: "Bearer " + auth } : {});
  const login = async (username, password = "local-password") => {
    const res = await callHandler(app, "POST", "/v1/auth/login", { username, password });
    assert.equal(res.status, 200, "管理员应可登录");
    return res.body.token;
  };
  return { app, db, config, token, call, login };
}

const BASE_REQUEST = { state: "状态", questions: { q1: { type: "noul" } } };

test("/v1/me 返回 jev_enabled 与 jev_count_today，未登录拒绝", async (t) => {
  const h = await relayFor(t, () => assert.fail("不应调用上游"));
  const me = (await h.call("GET", "/v1/me")).body;
  assert.equal(me.jev_enabled, true);
  assert.equal(me.jev_count_today, 0);
  const unauth = await h.call("POST", "/v1/jev/systemone", BASE_REQUEST, null);
  assert.equal(unauth.status, 401);
  assert.equal(unauth.body.error.code, "unauthorized");
});

test("正常转发：URL、Bearer key、白名单请求体与精简响应", async (t) => {
  const requests = [];
  const answers = { same_subject: { score: 0.93, reason: "同主体" } };
  const h = await relayFor(t, async (url, init) => {
    requests.push({ url, key: init.headers.authorization, body: JSON.parse(init.body) });
    return Response.json({
      model: "bocha-jev-v1",
      answers,
      usage: { input_tokens: 131, output_tokens: 0 },
      metadata: { secret: "should-not-leak", request_id: "private-request-id" },
      id: "private-request-id",
    });
  });
  const state = { claim: "梁杰才", source: "梁杰财" };
  const questions = {
    same_subject: { type: "noul", instructions: "判断是否同一主体", criteria: { true: "是", false: "否" } },
  };
  const res = await h.call("POST", "/v1/jev/systemone", { model: "bocha-jev-v1", state, questions });
  assert.equal(res.status, 200);
  assert.deepEqual(requests, [{
    url: JEV_BASE,
    key: "Bearer bocha-only",
    body: { model: "bocha-jev-v1", state, questions },
  }]);
  assert.deepEqual(res.body, {
    ok: true,
    model: "bocha-jev-v1",
    answers,
    usage: { input_tokens: 131, output_tokens: 0 },
  });
  assert.ok(!res.text.includes("should-not-leak"), "不得透传 metadata");
  assert.ok(!res.text.includes("private-request-id"), "不得透传上游请求 id");
  const me = (await h.call("GET", "/v1/me")).body;
  assert.equal(me.jev_count_today, 1);
  assert.equal(me.bocha_count_today, 0, "Jev 不得计入博查检索次数");
  assert.equal(me.used_today, 0, "默认 COST_JEV_CREDITS=0 不扣积分");
});

test("入参白名单拦截非法请求，且不触发上游或记账", async (t) => {
  const forwarded = [];
  const h = await relayFor(t, async (url, init) => {
    forwarded.push(JSON.parse(init.body));
    return Response.json({ model: "bocha-jev-v1", answers: { q1: {} }, usage: { input_tokens: 1, output_tokens: 0 } });
  });
  const invalid = [
    ["多余顶层字段", { state: "状态", questions: { q1: { type: "noul" } }, extra: 1 }],
    ["非法 model", { model: "gpt-4o", state: "状态", questions: { q1: { type: "noul" } } }],
    ["state 为 null", { state: null, questions: { q1: { type: "noul" } } }],
    ["state 为数字", { state: 1, questions: { q1: { type: "noul" } } }],
    ["state 为布尔", { state: true, questions: { q1: { type: "noul" } } }],
    ["state 为空白字符串", { state: "   ", questions: { q1: { type: "noul" } } }],
    ["state 为空对象", { state: {}, questions: { q1: { type: "noul" } } }],
    ["state 为空数组", { state: [], questions: { q1: { type: "noul" } } }],
    ["缺少 questions", { state: "状态" }],
    ["questions 为 0 题", { state: "状态", questions: {} }],
    ["questions 为 9 题", { state: "状态", questions: Object.fromEntries(Array.from({ length: 9 }, (_, i) => ["q" + i, { type: "noul" }])) }],
    ["questions 键为空白", { state: "状态", questions: { " ": { type: "noul" } } }],
    ["问题包含多余字段", { state: "状态", questions: { q1: { type: "noul", extra: true } } }],
    ["非法 type", { state: "状态", questions: { q1: { type: "essay" } } }],
    ["instructions 超过 8192 字", { state: "状态", questions: { q1: { type: "noul", instructions: "字".repeat(8193) } } }],
    ["instructions 类型非法", { state: "状态", questions: { q1: { type: "noul", instructions: 42 } } }],
    ["choice 缺少 criteria", { state: "状态", questions: { q1: { type: "choice" } } }],
    ["choice criteria 仅 1 项", { state: "状态", questions: { q1: { type: "choice", criteria: { a: "甲" } } } }],
    ["score criteria 为空数组", { state: "状态", questions: { q1: { type: "score", criteria: [] } } }],
    ["score criteria 非数组", { state: "状态", questions: { q1: { type: "score", criteria: { a: 1 } } } }],
    ["noul criteria 非法键", { state: "状态", questions: { q1: { type: "noul", criteria: { maybe: "x" } } } }],
  ];
  for (const [label, body] of invalid) {
    const res = await h.call("POST", "/v1/jev/systemone", body);
    assert.equal(res.status, 400, label);
    assert.equal(res.body.ok, false, label);
    assert.equal(res.body.error.code, "invalid_request", label);
    assert.match(res.body.error.message, /[\u4e00-\u9fff]/, label + " 应带中文提示");
  }
  assert.equal(forwarded.length, 0, "非法请求不得触发上游");
  const meBefore = (await h.call("GET", "/v1/me")).body;
  assert.equal(meBefore.jev_count_today, 0);
  assert.equal(meBefore.used_today, 0);
  const tooLarge = await h.call("POST", "/v1/jev/systemone", {
    state: "x".repeat(70000), questions: { q1: { type: "noul" } },
  });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.error.code, "payload_too_large");
  assert.equal(forwarded.length, 0, "超大请求不得触发上游");

  // 省略 model 合法，字符串 state 去空白后转发；score / choice / noul 三类题型均可用。
  const ok1 = await h.call("POST", "/v1/jev/systemone", {
    state: " 状态 ",
    questions: { q1: { type: "score", criteria: [{ label: "高", value: 1 }] } },
  });
  assert.equal(ok1.status, 200);
  const ok2 = await h.call("POST", "/v1/jev/systemone", {
    model: "bocha-jev-v1",
    state: { claim: "同一事件" },
    questions: {
      pick: { type: "choice", instructions: null, criteria: { 甲: "甲", 乙: "乙" } },
      same: { type: "noul", instructions: ["按原文判断"], criteria: { false: "否", true: "是" } },
    },
  });
  assert.equal(ok2.status, 200);
  assert.deepEqual(forwarded, [
    { model: "bocha-jev-v1", state: "状态", questions: { q1: { type: "score", criteria: [{ label: "高", value: 1 }] } } },
    {
      model: "bocha-jev-v1",
      state: { claim: "同一事件" },
      questions: {
        pick: { type: "choice", instructions: null, criteria: { 甲: "甲", 乙: "乙" } },
        same: { type: "noul", instructions: ["按原文判断"], criteria: { false: "否", true: "是" } },
      },
    },
  ]);
});

test("独立 RPM 限流：Jev 配额用尽后不影响 /v1/web-search 检索桶", async (t) => {
  const urls = [];
  const h = await relayFor(t, async (url) => {
    urls.push(url);
    if (url === JEV_BASE) {
      return Response.json({ model: "bocha-jev-v1", answers: { q1: {} }, usage: { input_tokens: 5, output_tokens: 0 } });
    }
    return Response.json({ code: 200, data: { webPages: { value: [] } } });
  }, { RATE_LIMIT_JEV_RPM: "1", RELAY_USER_RPM_BOCHA: "1" });
  assert.equal((await h.call("POST", "/v1/jev/systemone", BASE_REQUEST)).status, 200);
  const limited = await h.call("POST", "/v1/jev/systemone", BASE_REQUEST);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, "rate_limited");
  assert.ok(Number.isInteger(limited.body.error.retry_after_s) && limited.body.error.retry_after_s >= 1);
  assert.ok(!urls.includes(BOCHA_BASE), "被限流的 Jev 请求不得触发任何上游");
  const search = await h.call("POST", "/v1/web-search", { query: "统计公报" });
  assert.equal(search.status, 200, "Jev 限流不得挤占检索桶");
  const searchLimited = await h.call("POST", "/v1/web-search", { query: "统计公报" });
  assert.equal(searchLimited.status, 429, "检索桶仍按自身频率上限生效");
  assert.equal(urls.filter((u) => u === JEV_BASE).length, 1);
  assert.equal(urls.filter((u) => u === BOCHA_BASE).length, 1);
});

test("COST_JEV_CREDITS=0 照常记账，日额度为 0 的用户仍可调用", async (t) => {
  const h = await relayFor(t, async () => Response.json({
    model: "bocha-jev-v1",
    answers: { q1: { ok: true } },
    usage: { input_tokens: 135, output_tokens: 5 },
  }));
  const admin = await h.login("admin");
  const patched = await h.call("PATCH", "/v1/admin/users/reader", { daily_credits_limit: 0 }, admin);
  assert.equal(patched.status, 200);
  const before = (await h.call("GET", "/v1/me")).body;
  assert.equal(before.daily_limit, 0);
  assert.equal(before.used_today, 0);
  assert.equal(before.jev_count_today, 0);
  assert.equal((await h.call("POST", "/v1/jev/systemone", BASE_REQUEST)).status, 200);
  const afterFirst = (await h.call("GET", "/v1/me")).body;
  assert.equal(afterFirst.used_today, 0, "cost 0 不扣积分");
  assert.equal(afterFirst.jev_count_today, 1);
  assert.equal(afterFirst.bocha_count_today, 0);
  assert.equal((await h.call("POST", "/v1/jev/systemone", BASE_REQUEST)).status, 200);
  const afterSecond = (await h.call("GET", "/v1/me")).body;
  assert.equal(afterSecond.used_today, 0);
  assert.equal(afterSecond.jev_count_today, 2);
  const overview = (await h.call("GET", "/v1/admin/overview", undefined, admin)).body;
  assert.equal(overview.used_credits, 0);
  assert.equal(overview.jev_count, 2);
  assert.equal(overview.bocha_count, 0);
  assert.equal(overview.prompt_tokens, 270, "input_tokens 应累计");
  assert.equal(overview.completion_tokens, 10, "output_tokens 应累计");
  assert.equal(overview.total_tokens, 280);
  const users = (await h.call("GET", "/v1/admin/users", undefined, admin)).body.users;
  const row = users.find((u) => u.username === "reader");
  assert.equal(row.jev_count_today, 2);
  assert.equal(row.used_today, 0);
  assert.equal(row.total_prompt_tokens, 270);
  assert.equal(row.total_completion_tokens, 10);
});

test("上游 5xx/400/429/断网/超时/非法响应均退款、不计 token 且不泄漏上游文本", async (t) => {
  let mode = "ok";
  const h = await relayFor(t, async () => {
    if (mode === "ok") {
      return Response.json({
        model: "bocha-jev-v1",
        answers: { q1: { score: 0.9 } },
        usage: { input_tokens: 120, output_tokens: 0 },
      });
    }
    if (mode === "500") return new Response("private-upstream-500-secret", { status: 500 });
    if (mode === "400") return Response.json({ error: { message: "private-upstream-400-secret" } }, { status: 400 });
    if (mode === "429") return new Response("private-upstream-429-secret", { status: 429 });
    if (mode === "answers_array") return Response.json({ answers: ["private-upstream-invalid-secret"] });
    if (mode === "answers_missing") return Response.json({ model: "bocha-jev-v1", metadata: { leak: "private-upstream-meta-secret" } });
    if (mode === "network") throw new TypeError("private-upstream-network-secret");
    if (mode === "timeout") {
      const error = new Error("private-upstream-timeout-secret");
      error.name = "TimeoutError";
      throw error;
    }
    throw new Error("unexpected mode " + mode);
  }, { COST_JEV_CREDITS: "0.1" });
  const admin = await h.login("admin");
  const ok = await h.call("POST", "/v1/jev/systemone", BASE_REQUEST);
  assert.equal(ok.status, 200);
  const meAfterOk = (await h.call("GET", "/v1/me")).body;
  assert.equal(meAfterOk.jev_count_today, 1);
  assert.equal(meAfterOk.used_today, 0.1);
  const ovAfterOk = (await h.call("GET", "/v1/admin/overview", undefined, admin)).body;
  assert.equal(ovAfterOk.prompt_tokens, 120);
  assert.equal(ovAfterOk.total_tokens, 120);
  const cases = [
    ["500", 502, "upstream_error"],
    ["400", 400, "invalid_request"],
    ["429", 429, "upstream_rate_limited"],
    ["answers_array", 502, "upstream_error"],
    ["answers_missing", 502, "upstream_error"],
    ["network", 502, "upstream_error"],
    ["timeout", 504, "upstream_error"],
  ];
  for (const [name, status, code] of cases) {
    mode = name;
    const res = await h.call("POST", "/v1/jev/systemone", BASE_REQUEST);
    assert.equal(res.status, status, name);
    assert.equal(res.body.error.code, code, name);
    assert.ok(!res.text.includes("private-upstream"), name + " 不得泄漏上游文本");
    const me = (await h.call("GET", "/v1/me")).body;
    assert.equal(me.jev_count_today, 1, name + " 应退回 jev_count");
    assert.equal(me.used_today, 0.1, name + " 应退回积分");
    const ov = (await h.call("GET", "/v1/admin/overview", undefined, admin)).body;
    assert.equal(ov.jev_count, 1, name);
    assert.equal(ov.used_credits, 0.1, name);
    assert.equal(ov.prompt_tokens, 120, name + " 失败不得累加 token");
    assert.equal(ov.total_tokens, 120, name);
  }
});

test("BOCHA_JEV_ENABLED 关闭后 /v1/me 声明 false 且接口返回 503", async (t) => {
  const h = await relayFor(t, () => assert.fail("停用后不应调用上游"), { BOCHA_JEV_ENABLED: " OFF " });
  const me = (await h.call("GET", "/v1/me")).body;
  assert.equal(me.jev_enabled, false);
  assert.equal(me.jev_count_today, 0);
  const res = await h.call("POST", "/v1/jev/systemone", BASE_REQUEST);
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, "jev_disabled");
});

test("Jev 配置解析：默认值、关闭开关与 0.1 积分倍率校验", () => {
  const baseEnv = {
    RELAY_INVITE_CODE: "test-only",
    RELAY_ADMIN_PASSWORD: "local-password",
    LLM_API_KEY: "model-only",
    BOCHA_API_KEY: "bocha-only",
  };
  const defaults = loadConfig(baseEnv);
  assert.equal(defaults.bochaJevEnabled, true);
  assert.equal(defaults.bochaJevBaseUrl, "https://jev.bocha.cn/v1/systemone");
  assert.equal(defaults.bochaJevTimeoutMs, 4000);
  assert.equal(defaults.costJevUnits, 0);
  assert.equal(defaults.rateLimitJevRpm, 60);
  for (const off of ["0", "false", "FALSE", " no ", "Off"]) {
    assert.equal(loadConfig({ ...baseEnv, BOCHA_JEV_ENABLED: off }).bochaJevEnabled, false, off);
  }
  for (const on of ["1", "true", "yes", "", "enabled"]) {
    assert.equal(loadConfig({ ...baseEnv, BOCHA_JEV_ENABLED: on }).bochaJevEnabled, true, on);
  }
  assert.equal(loadConfig({ ...baseEnv, COST_JEV_CREDITS: "0.1" }).costJevUnits, 1);
  assert.equal(loadConfig({ ...baseEnv, COST_JEV_CREDITS: "0.3" }).costJevUnits, 3);
  assert.throws(() => loadConfig({ ...baseEnv, COST_JEV_CREDITS: "0.05" }));
  assert.throws(() => loadConfig({ ...baseEnv, COST_JEV_CREDITS: "-0.1" }));
  assert.throws(() => loadConfig({ ...baseEnv, BOCHA_JEV_BASE_URL: "ftp://jev.example.invalid" }));
  assert.throws(() => loadConfig({ ...baseEnv, BOCHA_JEV_TIMEOUT_MS: "999" }));
  assert.throws(() => loadConfig({ ...baseEnv, RATE_LIMIT_JEV_RPM: "601" }));
});

test("管理页包含今日 Jev 兜底统计卡片与每用户 Jev 次数展示", async (t) => {
  const h = await relayFor(t, () => assert.fail("不应调用上游"));
  const page = await h.call("GET", "/admin", undefined, null);
  assert.equal(page.status, 200);
  assert.ok(page.text.includes("今日 Jev 兜底"));
  assert.ok(page.text.includes(" · Jev "));
  assert.ok(page.text.includes("o.jev_count"));
  assert.ok(page.text.includes("u.jev_count_today"));
});
