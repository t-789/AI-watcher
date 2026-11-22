import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { createCredentialHandler } from "../../src/server/local-credentials.js";

function invoke(handler, body, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = "POST";
  req.headers = {
    "content-type": "application/json",
    "x-ai-watcher-settings": "1",
    origin: "chrome-extension://" + "a".repeat(32),
    ...headers,
  };
  let status, responseHeaders, text;
  const res = { writeHead(code, fields) { status = code; responseHeaders = fields; }, end(value) { text = value; } };
  return handler(req, res).then(() => ({ status, responseHeaders, text, body: JSON.parse(text) }));
}

test("凭据端点拒绝网页和无标记请求，持久化成功后生效且不回显", async () => {
  const vault = new Map();
  const active = new Map();
  const handler = createCredentialHandler({
    storage: { async save(name, key) { vault.set(name, key); } },
    initial: {}, enabled: (name) => active.has(name), canApply: () => true,
    apply(name, key) { assert.equal(vault.get(name), key); active.set(name, key); },
  });
  const save = { action: "save", provider: "deepseek", key: "synthetic-secret" };
  assert.equal((await invoke(handler, save, { origin: "https://www.bilibili.com" })).status, 403);
  assert.equal((await invoke(handler, save, { "x-ai-watcher-settings": "" })).status, 403);
  assert.equal(vault.size, 0);
  const response = await invoke(handler, save);
  assert.equal(response.status, 200);
  assert.equal(response.responseHeaders["access-control-allow-origin"], undefined);
  assert.equal(response.responseHeaders["cache-control"], "no-store");
  assert.equal(active.get("deepseek"), save.key);
  assert.deepEqual(response.body.providers.deepseek, { configured: true, saved: true, editable: true });
  assert.doesNotMatch(response.text, /synthetic-secret/);
});

test("凭据保存失败时不更新运行中的供应商", async () => {
  const handler = createCredentialHandler({
    storage: { async save() { throw new Error("凭据存储失败"); } },
    initial: {}, enabled: () => false, canApply: () => true,
    apply() { assert.fail("保存失败时不得应用"); },
  });
  const response = await invoke(handler, { action: "save", provider: "bocha", key: "synthetic-key" });
  assert.equal(response.status, 503);
  assert.equal((await invoke(handler, { action: "status" })).body.providers.bocha.saved, false);
});
