import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { createCredentialHandler, normalisePairingCode } from "../../src/server/local-credentials.js";

const EXTENSION = "chrome-extension://" + "a".repeat(32);
// 配对码只出现在服务端日志里（接口不回传），测试从那一行取回。
const codeOf = (line) => normalisePairingCode(String(line ?? "").match(/配对码：([A-Za-z0-9-]+)/)?.[1] ?? "");

function invoke(handler, body, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = "POST";
  req.headers = {
    "content-type": "application/json",
    "x-ai-watcher-settings": "1",
    origin: EXTENSION,
    ...headers,
  };
  let status, responseHeaders, text;
  const res = { writeHead(code, fields) { status = code; responseHeaders = fields; }, end(value) { text = value; } };
  return handler(req, res).then(() => ({ status, responseHeaders, text, body: JSON.parse(text) }));
}

// 只用替身：真实凭据库与系统钥匙串在 credentials-store.test.js 里测，这里只测 HTTP 层。
function fakeStore({ available = true, rows = new Map() } = {}) {
  const sessions = new Map();
  let version = 0;
  const row = (service) => rows.get(service) ?? { configured: false, version: null, baseUrl: null, model: null };
  return {
    rows,
    sessions,
    writes: [],
    async available() { return available; },
    async status({ service }) { const value = row(service); return { ...value, updated_at: null }; },
    async write({ service, key, baseUrl, model }) {
      version += 1;
      rows.set(service, { configured: true, version, baseUrl: baseUrl ?? null, model: model ?? null });
      this.writes.push({ service, key, baseUrl, model });
      return { version };
    },
    async createSession({ extensionId, ttlMs }) {
      const token = "session-" + (sessions.size + 1);
      sessions.set(token, { extensionId, expires_at: 1_000 + ttlMs });
      return { token, expires_at: 1_000 + ttlMs };
    },
    async verifySession({ token, extensionId }) {
      const found = sessions.get(token);
      return found && found.extensionId === extensionId ? { userId: "local", expires_at: found.expires_at } : null;
    },
  };
}

async function paired({ store = fakeStore(), logs = [] } = {}) {
  let clock = 1_000;
  const handler = createCredentialHandler({ store, log: (line) => logs.push(line), now: () => clock, sessionTtlMs: 5_000 });
  const status = await invoke(handler, { action: "status" });
  const code = codeOf(logs.at(-1));
  const pair = await invoke(handler, { action: "pair", code });
  return { store, handler, status, pair, code, advance: (ms) => { clock += ms; } };
}

test("状态不需要会话也不回显密钥；保存需要配对会话", async () => {
  const { store, handler, status, pair } = await paired();
  assert.equal(status.status, 200);
  assert.equal(status.body.paired, false);
  assert.equal(status.body.pairing.required, true);
  assert.equal(pair.status, 200);
  assert.match(pair.body.token, /^session-/);
  assert.doesNotMatch(pair.text, /secret/);

  const save = { action: "save", provider: "model", key: "sk-synthetic-secret", base_url: "https://api.deepseek.com", model: "deepseek-chat" };
  const anonymous = await invoke(handler, save);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, "session_invalid");
  assert.equal(store.writes.length, 0);

  const saved = await invoke(handler, save, { "x-ai-watcher-session": pair.body.token });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.providers.model.configured, true);
  assert.equal(saved.body.providers.model.base_url, "https://api.deepseek.com");
  assert.equal(saved.body.providers.model.editable, true);
  assert.doesNotMatch(saved.text, /synthetic-secret/);
  assert.equal(store.writes[0].key, "sk-synthetic-secret");
});

test("配对码一次性：用过之后不能再用，过期之后也不能用", async () => {
  const { handler, pair, code } = await paired();
  assert.equal(pair.status, 200);
  const again = await invoke(handler, { action: "pair", code });
  assert.equal(again.status, 401);
  assert.equal(again.body.error.code, "invalid_pairing_code");

  const logs = [];
  const store = fakeStore();
  const second = createCredentialHandler({ store, log: (line) => logs.push(line), now: () => 1_000 });
  assert.equal((await invoke(second, { action: "status" })).status, 200);
  const expired = codeOf(logs.at(-1));
  const later = createCredentialHandler({ store, log: (line) => logs.push(line), now: () => 20 * 60 * 1000 });
  assert.equal((await invoke(later, { action: "pair", code: expired })).status, 401);
});

test("换服务地址必须同一次录入新 Key，旧凭据不得发往新服务", async () => {
  const { store, handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  const first = { action: "save", provider: "model", key: "sk-old", base_url: "https://api.deepseek.com", model: "deepseek-chat" };
  assert.equal((await invoke(handler, first, token)).status, 200);

  const moveWithoutKey = { action: "save", provider: "model", base_url: "https://api.example.com/v1", model: "other-model" };
  const rejected = await invoke(handler, moveWithoutKey, token);
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error.code, "key_required_for_new_endpoint");
  assert.equal(store.writes.length, 1);
  assert.equal(store.rows.get("model").baseUrl, "https://api.deepseek.com");

  const moveWithKey = { ...moveWithoutKey, key: "sk-new" };
  assert.equal((await invoke(handler, moveWithKey, token)).status, 200);
  assert.equal(store.rows.get("model").baseUrl, "https://api.example.com/v1");
  assert.equal(store.rows.get("model").model, "other-model");
});

test("保存失败保留旧配置，接口不 500", async () => {
  const store = fakeStore();
  const handler = createCredentialHandler({ store, log: () => {} });
  const pair = await invoke(handler, { action: "pair", code: normalisePairingCode("") });
  assert.equal(pair.status, 401);
  store.write = async () => { const error = new Error("磁盘只读"); error.code = "credentials_unavailable"; throw error; };
  const logs = [];
  const next = createCredentialHandler({ store, log: (line) => logs.push(line) });
  await invoke(next, { action: "status" });
  const code = codeOf(logs.at(-1));
  const session = (await invoke(next, { action: "pair", code })).body.token;
  const failed = await invoke(next, { action: "save", provider: "search", key: "bocha-key" }, { "x-ai-watcher-session": session });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, "credentials_unavailable");
  assert.equal(store.rows.get("search"), undefined);
});

test("参数与来源校验：非法 provider、非法 Key、非法地址、非扩展来源一律拒绝", async () => {
  const { handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  assert.equal((await invoke(handler, { action: "save", provider: "model", key: "" }, token)).status, 400);
  assert.equal((await invoke(handler, { action: "save", provider: "search", key: "" }, token)).status, 400);
  assert.equal((await invoke(handler, { action: "save", provider: "deepseek", key: "k" }, token)).status, 400);
  assert.equal((await invoke(handler, { action: "save", provider: "model", key: "k", base_url: "http://api.example.com", model: "m" }, token)).status, 400);
  assert.equal((await invoke(handler, { action: "save", provider: "search", key: "a b" }, token)).status, 400);
  assert.equal((await invoke(handler, { action: "status" }, { origin: "https://www.bilibili.com" })).status, 403);
  assert.equal((await invoke(handler, { action: "status" }, { "x-ai-watcher-settings": "" })).status, 403);
  assert.equal((await invoke(handler, { action: "status" })).responseHeaders["cache-control"], "no-store");
});

test("会话只认签发它的扩展身份；过期或撤销后重新配对", async () => {
  const store = fakeStore();
  let clock = 1_000;
  const logs = [];
  const handler = createCredentialHandler({ store, log: (line) => logs.push(line), now: () => clock, sessionTtlMs: 1_000 });
  await invoke(handler, { action: "status" });
  const code = codeOf(logs.at(-1));
  const token = (await invoke(handler, { action: "pair", code })).body.token;
  const save = { action: "save", provider: "search", key: "bocha-key" };
  const otherExtension = { "x-ai-watcher-session": token, origin: "chrome-extension://" + "b".repeat(32) };
  assert.equal((await invoke(handler, save, otherExtension)).status, 401);
  store.sessions.clear();
  assert.equal((await invoke(handler, save, { "x-ai-watcher-session": token })).status, 401);
});

test("保存时旧密文解不开回 409 credentials_locked，与「凭据库不可用」区分开", async () => {
  const { store, handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  store.write = async () => { const error = new Error("密钥不可用"); error.code = "credentials_locked"; throw error; };
  const locked = await invoke(handler, { action: "save", provider: "model", key: "sk-new", base_url: "https://api.deepseek.com", model: "deepseek-chat" }, token);
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, "credentials_locked");
  store.write = async () => { const error = new Error("磁盘只读"); error.code = "credentials_unavailable"; throw error; };
  const unavailable = await invoke(handler, { action: "save", provider: "search", key: "bocha-key" }, token);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, "credentials_unavailable");
});

