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
