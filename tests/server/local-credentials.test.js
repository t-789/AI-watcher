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
    async revokeSession({ token }) {
      return sessions.delete(token);
    },
    async clear({ service }) {
      const had = rows.delete(service);
      return { cleared: had };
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

  const save = { action: "save", provider: "model", key: "sk-synthetic-secret", base_url: "https://api.deepseek.com", model: "deepseek-flash" };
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
  const first = { action: "save", provider: "model", key: "sk-old", base_url: "https://api.deepseek.com", model: "deepseek-flash" };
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
  const locked = await invoke(handler, { action: "save", provider: "model", key: "sk-new", base_url: "https://api.deepseek.com", model: "deepseek-flash" }, token);
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, "credentials_locked");
  store.write = async () => { const error = new Error("磁盘只读"); error.code = "credentials_unavailable"; throw error; };
  const unavailable = await invoke(handler, { action: "save", provider: "search", key: "bocha-key" }, token);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, "credentials_unavailable");
});


test("退出配对：作废会话后旧凭证失效，但已保存的配置保留", async () => {
  const { store, handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  const save = { action: "save", provider: "search", key: "bocha-key" };
  assert.equal((await invoke(handler, save, token)).status, 200);
  assert.equal(store.rows.get("search").configured, true);

  const out = await invoke(handler, { action: "unpair" }, token);
  assert.equal(out.status, 200);
  assert.equal(out.body.paired, false);
  assert.equal(out.body.pairing.required, true);
  assert.doesNotMatch(out.text, /bocha-key/);

  // 旧会话作废：后续写操作一律 401，未带会话的退出请求也拒绝
  assert.equal((await invoke(handler, save, token)).status, 401);
  assert.equal((await invoke(handler, { action: "unpair" })).status, 401);
  // 已保存的配置不随会话消失
  const state = await invoke(handler, { action: "status" });
  assert.equal(state.body.providers.search.configured, true);
});

test("测试连接：回诊断结果，冷却期内 429，未配置照实回报", async () => {
  let clock = 1_000;
  const store = fakeStore();
  const logs = [];
  let calls = 0;
  const handler = createCredentialHandler({
    store, log: (line) => logs.push(line), now: () => clock,
    testConnection: async () => { calls += 1; return { ok: calls > 1, model: "stub-model", endpoint: "https://api.deepseek.com", latency_ms: 12, ...(calls > 1 ? {} : { reason: "unexpected_output" }) }; },
  });
  await invoke(handler, { action: "status" });
  const code = codeOf(logs.at(-1));
  const token = { "x-ai-watcher-session": (await invoke(handler, { action: "pair", code })).body.token };

  assert.equal((await invoke(handler, { action: "test" })).status, 401, "测试需要会话");
  const first = await invoke(handler, { action: "test" }, token);
  assert.equal(first.status, 200);
  assert.deepEqual([first.body.ok, first.body.reason, first.body.model], [false, "unexpected_output", "stub-model"]);
  assert.equal((await invoke(handler, { action: "test" }, token)).status, 429);
  assert.equal((await invoke(handler, { action: "test" }, token)).body.error.code, "too_many_tests");

  clock += 6_000;
  const later = await invoke(handler, { action: "test" }, token);
  assert.equal(later.status, 200);
  assert.equal(later.body.ok, true);
  assert.equal(calls, 2);
});

test("测试连接：模型出口抛错时收敛成 network，不把异常抛给页面", async () => {
  const store = fakeStore();
  const logs = [];
  const handler = createCredentialHandler({
    store, log: (line) => logs.push(line), now: () => 1_000,
    testConnection: async () => { throw new Error("boom"); },
  });
  await invoke(handler, { action: "status" });
  const token = { "x-ai-watcher-session": (await invoke(handler, { action: "pair", code: codeOf(logs.at(-1)) })).body.token };
  const out = await invoke(handler, { action: "test" }, token);
  assert.equal(out.status, 200);
  assert.deepEqual([out.body.ok, out.body.reason], [false, "network"]);
});


test("删除 Key：需要会话、只删指定服务，删完状态回到未配置", async () => {
  const { store, handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  assert.equal((await invoke(handler, { action: "save", provider: "model", key: "sk-del", base_url: "https://api.deepseek.com", model: "deepseek-flash" }, token)).status, 200);
  assert.equal((await invoke(handler, { action: "save", provider: "search", key: "bocha-del" }, token)).status, 200);

  assert.equal((await invoke(handler, { action: "clear", provider: "model" })).status, 401, "删除需要会话");
  assert.equal((await invoke(handler, { action: "clear", provider: "deepseek" }, token)).status, 400, "非法 provider");

  const out = await invoke(handler, { action: "clear", provider: "model" }, token);
  assert.equal(out.status, 200);
  assert.equal(out.body.providers.model.configured, false);
  assert.equal(out.body.providers.model.base_url, null);
  // 另一项服务不受影响
  assert.equal(out.body.providers.search.configured, true);
  assert.equal(store.rows.has("model"), false);
  assert.doesNotMatch(out.text, /sk-del|bocha-del/);

  // 库不可用时如实报 503，且状态不变
  store.clear = async () => { const error = new Error("库不可用"); error.code = "credentials_unavailable"; throw error; };
  const failed = await invoke(handler, { action: "clear", provider: "search" }, token);
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, "credentials_unavailable");
});


test("会话查询暂时失败回 503，不把「查不了」当成「会话失效」", async () => {
  const { store, handler, pair } = await paired();
  const token = { "x-ai-watcher-session": pair.body.token };
  const realVerify = store.verifySession;
  store.verifySession = async () => { throw new Error("库忙"); };
  for (const [action, body] of [["unpair", { action: "unpair" }], ["test", { action: "test" }], ["clear", { action: "clear", provider: "model" }]]) {
    const out = await invoke(handler, body, token);
    assert.equal(out.status, 503, action + " 查不了会话时应回 503 供重试");
    assert.equal(out.body.error.code, "credentials_unavailable");
  }
  assert.equal((await invoke(handler, { action: "save", provider: "search", key: "k" }, token)).status, 503);
  // 恢复后同一会话仍然有效：刚才没有误撤销、也没有误清任何东西
  store.verifySession = realVerify;
  assert.equal((await invoke(handler, { action: "unpair" }, token)).status, 200);
});

test("钥匙串不可用时仍可删：状态里 deletable 为真、editable 为假", async () => {
  const store = fakeStore({ available: false });
  const logs = [];
  const handler = createCredentialHandler({ store, log: (line) => logs.push(line) });
  await invoke(handler, { action: "status" });
  const token = { "x-ai-watcher-session": (await invoke(handler, { action: "pair", code: codeOf(logs.at(-1)) })).body.token };
  await invoke(handler, { action: "save", provider: "model", key: "sk-x", base_url: "https://api.deepseek.com", model: "deepseek-flash" }, token);
  const state = await invoke(handler, { action: "status" }, token);
  assert.equal(state.body.providers.model.configured, true);
  assert.equal(state.body.providers.model.editable, false, "写入需要钥匙串，不可用时为 false");
  assert.equal(state.body.providers.model.deletable, true, "删除只需要会话与可写的库");
});


test("打开设置页时查库故障回 503，而不是把有效会话显示成未配对", async () => {
  const { store, handler } = await paired();
  const realVerify = store.verifySession;
  store.verifySession = async () => { throw new Error("库忙"); };
  const failed = await invoke(handler, { action: "status" }, { "x-ai-watcher-session": "any" });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, "credentials_unavailable");
  store.verifySession = realVerify;
  assert.equal((await invoke(handler, { action: "status" })).status, 200);
});

