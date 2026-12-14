// 中转服务 /admin 管理页登录视图切换与刷新保活回归测试（离线确定性，VM 驱动真实页面脚本 + 真实 relay handler）。
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { callHandler } from "../datasets/offline-http.mjs";

const INVITE = "local-test-invite";
const PASSWORD = "admin-password-123";

function setupRelay(t) {
  let nowMs = Date.parse("2026-12-14T15:00:00+08:00");
  const now = () => nowMs;
  const config = loadConfig({
    RELAY_INVITE_CODE: INVITE,
    RELAY_ADMIN_PASSWORD: PASSWORD,
    LLM_API_KEY: "test-only-model",
    BOCHA_API_KEY: "test-only-search",
    LLM_BASE_URL: "https://llm.example.invalid",
    BOCHA_BASE_URL: "https://search.example.invalid/v1/web-search",
  });
  const db = createRelayDb({ file: ":memory:", now });
  t.after(() => db.close());
  db.ensureAdminUser({ username: config.adminUsername, password: PASSWORD, dailyLimitUnits: config.defaultDailyUnits });
  const relay = createRelayApp({ config, db, rateLimiter: createRateLimiter({ now }), now, failDelayMs: 0 });
  return { relay, db, config, advanceMs: (ms) => { nowMs += ms; } };
}

function createStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    dump() { return Object.fromEntries(map); },
  };
}

function makeEl(id, { hidden = false, value = "" } = {}) {
  const listeners = {};
  return {
    id,
    hidden,
    value,
    disabled: false,
    className: "",
    textContent: "",
    children: [],
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); return node; },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    async dispatch(type, ev = { preventDefault() {} }) {
      for (const fn of listeners[type] || []) {
        await fn(ev);
      }
    },
  };
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
}

async function openAdminPage(relay, localStorage) {
  const page = await callHandler(relay, "GET", "/admin");
  assert.equal(page.status, 200);
  const scriptMatch = page.text.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "管理页应包含内联脚本");

  const elements = {
    "login-view": makeEl("login-view", { hidden: false }),
    "dash-view": makeEl("dash-view", { hidden: true }),
    "header-actions": makeEl("header-actions", { hidden: true }),
    "admin-name": makeEl("admin-name"),
    "login-form": makeEl("login-form"),
    "login-btn": makeEl("login-btn"),
    "login-msg": makeEl("login-msg"),
    "dash-msg": makeEl("dash-msg"),
    "day-picker": makeEl("day-picker"),
    "overview-grid": makeEl("overview-grid"),
    "provider-line": makeEl("provider-line"),
    "users-body": makeEl("users-body"),
    "username": makeEl("username"),
    "password": makeEl("password"),
    "refresh-btn": makeEl("refresh-btn"),
    "logout-btn": makeEl("logout-btn"),
  };

  const fetchCalls = [];
  const fetchImpl = async (path, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const headers = init.headers || {};
    const body = init.body ? JSON.parse(init.body) : undefined;
    fetchCalls.push({ method, path, headers });
    const res = await callHandler(relay, method, path, body, headers);
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      async json() { return res.body; },
    };
  };

  const document = {
    getElementById(id) { return elements[id] || null; },
    createElement(tag) { return makeEl(tag); },
  };

  const ctx = vm.createContext({
    document,
    localStorage,
    fetch: fetchImpl,
    encodeURIComponent,
    Number,
    Boolean,
    Date,
    String,
    JSON,
    Promise,
  });
  vm.runInContext(scriptMatch[1], ctx);
  await flushMicrotasks();
  return { elements, fetchCalls };
}

test("管理员登录后隐藏登录页、持久化令牌并在刷新后自动恢复登录态，登出后彻底退登", async (t) => {
  const { relay } = setupRelay(t);
  const storage = createStorage();

  // 1. 首次打开：显示登录页，隐藏总览与退出栏
  const first = await openAdminPage(relay, storage);
  assert.equal(first.elements["login-view"].hidden, false);
  assert.equal(first.elements["dash-view"].hidden, true);
  assert.equal(first.elements["header-actions"].hidden, true);

  // 2. 提交管理员登录
  first.elements["username"].value = "admin";
  first.elements["password"].value = PASSWORD;
  await first.elements["login-form"].dispatch("submit");
  await flushMicrotasks();

  assert.equal(first.elements["login-view"].hidden, true, "登录成功后应隐藏登录页，不得残留");
  assert.equal(first.elements["dash-view"].hidden, false, "登录成功后应显示消耗总览页");
  assert.equal(first.elements["header-actions"].hidden, false, "登录成功后应显示右上角用户信息与退出按钮");
  assert.equal(first.elements["login-msg"].textContent, "", "登录成功后应清空“正在登录…”提示");
  assert.equal(first.elements["password"].value, "", "登录成功后应清空密码输入框");
  assert.equal(first.elements["admin-name"].textContent, "已登录：admin");
  assert.ok(storage.getItem("aiwatcher_relay_admin_token"), "登录后应持久化保存管理员令牌");
  assert.ok(first.elements["users-body"].children.length >= 1, "应加载用户消耗列表");

  // 3. 模拟刷新页面（全新页面上下文，保留浏览器 localStorage）
  const refreshed = await openAdminPage(relay, storage);
  assert.equal(refreshed.elements["login-view"].hidden, true, "刷新后应自动保持登录，不得退回登录页");
  assert.equal(refreshed.elements["dash-view"].hidden, false, "刷新后应直接展示消耗总览");
  assert.equal(refreshed.elements["header-actions"].hidden, false);
  assert.equal(refreshed.elements["admin-name"].textContent, "已登录：admin");
  assert.ok(refreshed.elements["users-body"].children.length >= 1, "刷新后应自动加载消耗列表");
  assert.ok(refreshed.fetchCalls.some((c) => c.path === "/v1/me"), "刷新后应调用 /v1/me 校验会话");

  // 4. 点击退出登录：撤销服务端会话、清存储、恢复显示登录页并隐藏总览
  const savedToken = storage.getItem("aiwatcher_relay_admin_token");
  await refreshed.elements["logout-btn"].dispatch("click");
  await flushMicrotasks();

  assert.equal(refreshed.elements["login-view"].hidden, false, "退出登录后应重新显示登录页");
  assert.equal(refreshed.elements["dash-view"].hidden, true, "退出登录后应隐藏总览页");
  assert.equal(refreshed.elements["header-actions"].hidden, true, "退出登录后应隐藏右上角操作栏");
  assert.equal(storage.getItem("aiwatcher_relay_admin_token"), null, "退出登录后应清除本地令牌");

  // 确认旧令牌在服务端已吊销
  const meAfterLogout = await callHandler(relay, "GET", "/v1/me", undefined, {
    authorization: "Bearer " + savedToken,
  });
  assert.equal(meAfterLogout.status, 401);

  // 5. 模拟存储中残留失效令牌后刷新：自动清除并回到登录页
  storage.setItem("aiwatcher_relay_admin_token", savedToken);
  const expired = await openAdminPage(relay, storage);
  assert.equal(expired.elements["login-view"].hidden, false, "令牌失效时应显示登录页");
  assert.equal(expired.elements["dash-view"].hidden, true, "令牌失效时应隐藏总览页");
  assert.equal(storage.getItem("aiwatcher_relay_admin_token"), null, "令牌失效时应清理本地存储");
  assert.match(expired.elements["login-msg"].textContent, /失效/);
});

test("普通用户尝试登录管理页时拒绝进入且不持久化令牌", async (t) => {
  const { relay } = setupRelay(t);
  const storage = createStorage();

  const reg = await callHandler(relay, "POST", "/v1/auth/register", {
    username: "normal_user",
    password: PASSWORD,
    invite_code: INVITE,
  });
  assert.equal(reg.status, 201);

  const page = await openAdminPage(relay, storage);
  page.elements["username"].value = "normal_user";
  page.elements["password"].value = PASSWORD;
  await page.elements["login-form"].dispatch("submit");
  await flushMicrotasks();

  assert.equal(page.elements["login-view"].hidden, false);
  assert.equal(page.elements["dash-view"].hidden, true);
  assert.equal(storage.getItem("aiwatcher_relay_admin_token"), null);
  assert.match(page.elements["login-msg"].textContent, /不是管理员/);
});
