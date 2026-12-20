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
