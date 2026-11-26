import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { createAI } from "../../src/server/ai.js";
import { createCredentialStore } from "../../src/server/credentials-store.js";
import { createCredentialHandler, normalisePairingCode } from "../../src/server/local-credentials.js";

// 端到端：设置页保存的配置 → 凭据库 → ai.js 每次调用前读取 → 真实 HTTP 请求。
// 用本机回环地址当"兼容服务商"，断言请求确实落在用户填的地址上、带的是当次保存的 Key。
const EXTENSION = "chrome-extension://" + "a".repeat(32);

function stubServer(label) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      seen.push({ label, url: req.url, authorization: req.headers.authorization ?? null, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ items: [{ i: 0, topics: [{ t: "tech", w: 0.6 }], content_type: "科普", clickbait: 0, emotionality: 0, info_density: 0.5, value_notes: { evidence: "medium", timeliness: "recent", note: "" } }] }) } }],
        usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 10, completion_tokens: 5 },
      }));
    });
  });
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    ready({ url: "http://127.0.0.1:" + port, seen, close: () => new Promise((done) => server.close(done)) });
  }));
}

function invoke(handler, body, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = "POST";
  req.headers = { "content-type": "application/json", "x-ai-watcher-settings": "1", origin: EXTENSION, ...headers };
  let status, text;
  const res = { writeHead(code) { status = code; }, end(value) { text = value; } };
  return handler(req, res).then(() => ({ status, body: JSON.parse(text), text }));
}

test("保存的基址与 Key 真的走到请求上；换地址后在第二次调用生效，且旧端点不再收到请求", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aw-cred-e2e-"));
  const ring = { secret: null };
  const keyring = { available: () => true, read: async () => ring.secret, write: async (value) => { ring.secret = value; } };
  const store = createCredentialStore({ dataDir: dir, keyring });
  const logs = [];
  const handler = createCredentialHandler({ store, log: (line) => logs.push(line) });
  const first = await stubServer("first");
  const second = await stubServer("second");
  try {
    // 1. 配对：配对码只出现在服务端日志里
    assert.equal((await invoke(handler, { action: "status" })).status, 200);
    const code = normalisePairingCode(String(logs.at(-1)).match(/配对码：([A-Za-z0-9-]+)/)?.[1] ?? "");
    const paired = await invoke(handler, { action: "pair", code });
    assert.equal(paired.status, 200);
    const session = { "x-ai-watcher-session": paired.body.token };

    // 2. 保存第一个兼容端点（回环地址允许 http，路径前缀 /v1 必须保留）
    const saved = await invoke(handler, {
      action: "save", provider: "model", key: "sk-first-key", base_url: first.url + "/v1", model: "stub-model-1",
    }, session);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.providers.model.base_url, first.url + "/v1");
    assert.doesNotMatch(saved.text, /sk-first-key/);

    // 3. ai.js 按次读库：请求落到保存的地址，带保存的 Key
    const ai = createAI({ resolveConfig: () => store.read({ service: "model" }) });
    const tokens = ["标题一", "标题二"].map((title, index) => ({ content_id: "c" + index, title, desc: "", comments: [], duration_s: 100 }));
    const labels = await ai.label(tokens);
    assert.equal(labels.length, 2);
    assert.equal(first.seen.length >= 1, true);
    assert.equal(first.seen[0].url, "/v1/chat/completions");
    assert.equal(first.seen[0].authorization, "Bearer sk-first-key");
    assert.match(first.seen[0].body, /stub-model-1/);

    // 4. 换地址 + 换 Key（同一次保存），下一次调用走新端点
    const moved = await invoke(handler, {
      action: "save", provider: "model", key: "sk-second-key", base_url: second.url + "/v1", model: "stub-model-2",
    }, session);
    assert.equal(moved.status, 200);
    const before = first.seen.length;
    await ai.label([{ content_id: "c9", title: "换地址之后", desc: "", comments: [], duration_s: 100 }]);
    assert.equal(first.seen.length, before, "旧端点不得再收到请求");
    assert.equal(second.seen.at(-1).authorization, "Bearer sk-second-key");
    assert.match(second.seen.at(-1).body, /stub-model-2/);

    // 5. 显示态跟着按次读取走（/api/status 与启动日志用它），且身份串不含 Key
    assert.equal(ai.endpoint, second.url + "/v1");
    assert.equal(ai.model, "stub-model-2");
    assert.equal(ai.mode, "live");
    assert.equal(/sk-second-key/.test(ai.cacheIdentity), false);
    assert.match(ai.cacheIdentity, new RegExp(second.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/v1"));

    // 6. 明文不落盘：凭据库里搜不到 Key
    for (const suffix of ["", "-wal"]) {
      const file = join(dir, "credentials.sqlite" + suffix);
      const bytes = readFileSync(file);
      assert.equal(bytes.includes(Buffer.from("sk-first-key")), false);
      assert.equal(bytes.includes(Buffer.from("sk-second-key")), false);
    }
    assert.equal(logs.some((line) => /sk-first-key|sk-second-key/.test(line)), false, "日志不得出现明文");

    // 7. 数据密钥丢失（换机器/删钥匙串条目）：状态接口如实回报 locked，界面据此提示重新录入
    const savedSecret = ring.secret;
    ring.secret = null;
    const afterLoss = await invoke(handler, { action: "status" });
    assert.equal(afterLoss.body.providers.model.configured, true);
    assert.equal(afterLoss.body.providers.model.locked, true);
    // 显示态只在读取时更新：刷新一次后如实降级（不会假装 live）
    await ai.refresh();
    assert.equal(ai.mode, "degraded", "解不开时调用如实降级");

    // 8. 重新录入 Key 能修回来；同一份存储里其它服务仍需各自重新录入
    const restored = await invoke(handler, {
      action: "save", provider: "model", key: "sk-restored-key", base_url: first.url + "/v1", model: "stub-model-1",
    }, session);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.providers.model.locked, false);
    assert.equal((await store.read({ service: "model" })).key, "sk-restored-key");
    assert.equal(ring.secret !== savedSecret, true, "恢复时生成了新的数据密钥");

    // 9. 数据密钥丢失时"沿用旧 Key"的保存不再空转成功
    ring.secret = null;
    const noop = await invoke(handler, { action: "save", provider: "model", base_url: first.url + "/v1", model: "stub-model-1" }, session);
    assert.equal(noop.status, 409);
    assert.equal(noop.body.error.code, "credentials_locked");
    store.close();
  } finally {
    await first.close();
    await second.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
