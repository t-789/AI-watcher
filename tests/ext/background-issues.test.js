import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");

test("离线反馈有界暂存；恢复连接后串行补交，同一反馈不重复入队", async () => {
  const saved = {}; const submitted = []; let listener; let online = false;
  const chrome = { storage: { local: { get: async (key) => ({ [key]: structuredClone(saved[key]) }), set: async (value) => Object.assign(saved, structuredClone(value)) } },
    runtime: { onMessage: { addListener: (fn) => { listener = fn; } } } };
  const fetch = async (url, init) => {
    if (!online) throw new Error("offline");
    if (url.endsWith("/api/issues")) submitted.push(JSON.parse(init.body));
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ ok: true }) };
  };
  new Function("chrome", "fetch", "console", source)(chrome, fetch, { warn() {} });
  const send = (msg) => new Promise((resolve) => listener(msg, {}, resolve));
  const body = { id: "feedback-0001", url: "https://www.bilibili.com/", category: "layout" };
  assert.equal((await send({ type: "issue", body })).data.queued, true);
  await send({ type: "issue", body });
  assert.equal(saved.aiwatcher_pending_issues.length, 1);
  online = true;
  await send({ type: "status" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(saved.aiwatcher_pending_issues.length, 0);
  assert.deepEqual(submitted, [body]);
  online = false;
  saved.aiwatcher_pending_issues = Array.from({ length: 100 }, (_, i) => ({ ...body, id: `pending-${i}` }));
  assert.equal((await send({ type: "issue", body })).ok, false);
  assert.equal(saved.aiwatcher_pending_issues.length, 100);
});

test("抽屉内凭据请求只允许已授权标签页与扩展子框，跨后台重启仍有效", async () => {
  const session = {};
  const jsonRequests = [];
  const extensionPage = "chrome-extension://" + "a".repeat(32) + "/service-settings.html";
  function startWorker() {
    let listener;
    const chrome = {
      storage: {
        local: { get: async () => ({}) },
        session: {
          get: async (key) => ({ [key]: structuredClone(session[key]) }),
          set: async (data) => Object.assign(session, structuredClone(data)),
        },
      },
      runtime: { getURL: () => extensionPage, onMessage: { addListener: (fn) => { listener = fn; } } },
    };
    const fetch = async (url, init) => {
      jsonRequests.push({ url, type: JSON.parse(init.body).action });
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ available: true }) };
    };
    new Function("chrome", "fetch", source)(chrome, fetch);
    return (message, sender) => new Promise((resolve) => listener(message, sender, resolve));
  }
  const host = { tab: { id: 13 }, frameId: 0, url: "https://www.bilibili.com/video/BVtest/" };
  const child = { ...host, frameId: 4, url: extensionPage };
  let send = startWorker();
  const open = { type: "openServiceSettings" };
  assert.equal((await send(open, { ...host, url: "https://example.org/" })).status, 403);
  const grant = await send(open, host);
  assert.equal(grant.url, extensionPage);
  const request = { type: "serviceCredentials", token: grant.token, body: { action: "status" } };
  assert.equal((await send(request, host)).status, 403);
  assert.equal((await send({ ...request, token: "wrong" }, child)).status, 403);
  assert.equal((await send(request, child)).ok, true);

  send = startWorker();
  assert.equal((await send(request, { ...child, frameId: 5 })).status, 403);
  assert.equal((await send(request, { ...child, tab: { id: 99 } })).status, 403);
  assert.equal((await send(request, child)).ok, true);
  assert.equal(jsonRequests.length, 2);
  assert.ok(jsonRequests.every((req) => req.url.endsWith("/api/local-credentials") && req.type === "status"));
});

test("配对会话：转发注入会话头、无会话不带该头、持久化只写会话与用户标识", async () => {
  const local = {};
  const session = {};
  const calls = [];
  const extensionPage = "chrome-extension://" + "b".repeat(32) + "/service-settings.html";
  let listener;
  const chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: structuredClone(local[key]) }),
        set: async (data) => Object.assign(local, structuredClone(data)),
      },
      session: {
        get: async (key) => ({ [key]: structuredClone(session[key]) }),
        set: async (data) => Object.assign(session, structuredClone(data)),
      },
    },
    runtime: { getURL: () => extensionPage, onMessage: { addListener: (fn) => { listener = fn; } } },
  };
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ available: true, paired: true }) };
  };
  new Function("chrome", "fetch", source)(chrome, fetch);
  const send = (message, sender) => new Promise((resolve) => listener(message, sender, resolve));
  const host = { tab: { id: 21 }, frameId: 0, url: "https://www.bilibili.com/" };
  const child = { ...host, frameId: 7, url: extensionPage };
  const grant = await send({ type: "openServiceSettings" }, host);

  // 未配对：请求照常转发，但不带会话头。
  assert.equal((await send({ type: "serviceCredentials", token: grant.token, body: { action: "status" } }, child)).ok, true);
  const headers = () => calls[calls.length - 1].headers;
  assert.equal(headers()["x-ai-watcher-settings"], "1");
  assert.equal(headers()["x-ai-watcher-session"], undefined);

  // 配对成功后页面交来会话：只白名单写 token/expires_at/userId，附带的 Key 一律丢弃。
  const expires = Date.now() + 24 * 60 * 60 * 1000;
  const stored = await send({
    type: "serviceSession", token: grant.token,
    session: { token: "sess-1", expires_at: expires, userId: "local", key: "sk-should-not-land", apiKey: "sk-should-not-land" },
  }, child);
  assert.equal(stored.ok, true);
  assert.deepEqual(local.aiwatcher_service_session, { token: "sess-1", expires_at: expires, userId: "local" });
  assert.equal(JSON.stringify(local).includes("sk-should-not-land"), false);

  // 有会话时由 background 注入，页面不接触这个头。
  await send({ type: "serviceCredentials", token: grant.token, body: { action: "save", provider: "search", key: "sk-live" } }, child);
  assert.equal(headers()["x-ai-watcher-session"], "sess-1");
  assert.equal(calls[calls.length - 1].body.key, "sk-live");
  assert.equal(JSON.stringify(local).includes("sk-live"), false);

  // 会话过期后不再注入，页面据此回到配对区。
  local.aiwatcher_service_session = { token: "sess-old", expires_at: Date.now() - 1000, userId: "local" };
  await send({ type: "serviceCredentials", token: grant.token, body: { action: "status" } }, child);
  assert.equal(headers()["x-ai-watcher-session"], undefined);

  // 未授权的发送方既不能转发也不能写会话。
  assert.equal((await send({ type: "serviceCredentials", token: grant.token, body: {} }, { ...child, url: "https://example.org/" })).status, 403);
  assert.equal((await send({ type: "serviceSession", token: grant.token, session: { token: "sess-2" } }, { ...child, url: "https://example.org/" })).status, 403);
  assert.equal((await send({ type: "serviceSession", token: "wrong", session: { token: "sess-2" } }, child)).status, 403);
  assert.equal((await send({ type: "serviceSession", token: grant.token, session: { token: "sess-2" } }, host)).status, 403);
  assert.equal(JSON.stringify(local).includes("sess-2"), false);
});

test("退出配对：{clear:true} 只删本地会话凭证，仍走同一授权校验，其它字段一概不写", async () => {
  const local = {};
  const session = {};
  const calls = [];
  const extensionPage = "chrome-extension://" + "c".repeat(32) + "/service-settings.html";
  let listener;
  const chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: structuredClone(local[key]) }),
        set: async (data) => Object.assign(local, structuredClone(data)),
        remove: async (key) => { delete local[key]; },
      },
      session: {
        get: async (key) => ({ [key]: structuredClone(session[key]) }),
        set: async (data) => Object.assign(session, structuredClone(data)),
      },
    },
    runtime: { getURL: () => extensionPage, onMessage: { addListener: (fn) => { listener = fn; } } },
  };
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ available: true, paired: true }) };
  };
  new Function("chrome", "fetch", source)(chrome, fetch);
  const send = (message, sender) => new Promise((resolve) => listener(message, sender, resolve));
  const host = { tab: { id: 31 }, frameId: 0, url: "https://www.bilibili.com/" };
  const child = { ...host, frameId: 2, url: extensionPage };
  const grant = await send({ type: "openServiceSettings" }, host);
  await send({ type: "serviceSession", token: grant.token, session: { token: "sess-1", expires_at: Date.now() + 60000 } }, child);
  assert.equal(local.aiwatcher_service_session.token, "sess-1");

  // 未授权来源与错误令牌都清不掉凭证。
  assert.equal((await send({ type: "serviceSession", token: grant.token, clear: true }, { ...child, url: "https://example.org/" })).status, 403);
  assert.equal((await send({ type: "serviceSession", token: grant.token, clear: true }, host)).status, 403);
  assert.equal((await send({ type: "serviceSession", token: "wrong", clear: true }, child)).status, 403);
  assert.equal(local.aiwatcher_service_session.token, "sess-1");

  // 清之前会话头照常注入。
  await send({ type: "serviceCredentials", token: grant.token, body: { action: "status" } }, child);
  assert.equal(calls[calls.length - 1].headers["x-ai-watcher-session"], "sess-1");

  const before = calls.length;
  const cleared = await send({
    type: "serviceSession", token: grant.token, clear: true,
    session: { token: "sess-2" }, userId: "someone", key: "sk-should-not-land", expires_at: Date.now() + 1000,
  }, child);
  assert.deepEqual(cleared, { ok: true, status: 200, data: { paired: false } });
  assert.equal("aiwatcher_service_session" in local, false, "应删除本地会话凭证");
  assert.equal(calls.length, before, "清凭证不应触碰本地服务");
  assert.equal(JSON.stringify(local).includes("sk-should-not-land"), false);
  assert.equal(JSON.stringify(local).includes("sess-2"), false);

  // 清掉之后不再注入会话头，页面据此回配对区。
  await send({ type: "serviceCredentials", token: grant.token, body: { action: "status" } }, child);
  assert.equal(calls[calls.length - 1].headers["x-ai-watcher-session"], undefined);
});


test("本地会话读取失败时不发请求、不清凭证：返回可重试错误", async () => {
  const extensionPage = "chrome-extension://" + "a".repeat(32) + "/service-settings.html";
  const saved = { aiwatcher_service_session: { token: "sess-1", expires_at: Date.now() + 60000, userId: "local" } };
  const grants = {};
  const requests = [];
  let failSessionReads = 1;
  let listener;
  const chrome = {
    storage: {
      local: {
        // 只让「读会话凭证」这一次失败：模拟 storage 临时故障，而不是整个 storage 不可用。
        get: async (key) => {
          if (key === "aiwatcher_service_session" && failSessionReads > 0) {
            failSessionReads -= 1;
            throw new Error("storage busy");
          }
          return { [key]: structuredClone(saved[key]) };
        },
        set: async (data) => Object.assign(saved, structuredClone(data)),
        remove: async (key) => { delete saved[key]; },
      },
      session: {
        get: async (key) => ({ [key]: structuredClone(grants[key]) }),
        set: async (data) => Object.assign(grants, structuredClone(data)),
        remove: async (key) => { delete grants[key]; },
      },
    },
    runtime: { getURL: () => extensionPage, onMessage: { addListener: (fn) => { listener = fn; } } },
  };
  const fetch = async (url, init) => {
    requests.push({ url, headers: init?.headers ?? {} });
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ paired: true }) };
  };
  new Function("chrome", "fetch", "console", source)(chrome, fetch, { warn() {} });
  const send = (message, sender) => new Promise((resolve) => listener(message, sender, resolve));
  const host = { tab: { id: 21 }, frameId: 0, url: "https://www.bilibili.com/" };
  const child = { ...host, frameId: 3, url: extensionPage };
  const grant = await send({ type: "openServiceSettings" }, host);

  const failed = await send({ type: "serviceCredentials", token: grant.token, body: { action: "unpair" } }, child);
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "session_unreadable");
  assert.equal(requests.length, 0, "读不到凭证时不得发出不带会话头的请求");
  assert.equal(saved.aiwatcher_service_session.token, "sess-1", "本地凭证必须保留");

  const retried = await send({ type: "serviceCredentials", token: grant.token, body: { action: "unpair" } }, child);
  assert.equal(retried.ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers["x-ai-watcher-session"], "sess-1");
});

