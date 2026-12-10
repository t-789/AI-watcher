import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { syncExtensionDir } from "../../desktop/src/extension-sync.mjs";
import { callHttp, cleanup, tempDir } from "../server/_helpers.mjs";

const entry = fileURLToPath(new URL("../../src/server/main.js", import.meta.url));
const token = "synthetic-desktop-admin-token";
const origin = "chrome-extension://" + "a".repeat(32);

function extensionMessages(url) {
  const source = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");
  let listener;
  vm.runInNewContext(source, { chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } },
    fetch(target, options) { return fetch(new URL(new URL(target).pathname, url), options); },
    setTimeout, clearTimeout, AbortController, URL, console,
  }, { filename: "background.js" });
  return (message) => new Promise((resolve) => listener(message, {}, resolve));
}

test("桌面扩展首次同步、升级和缺件时保留可用副本", (t) => {
  const dir = tempDir("desktop-extension");
  t.after(() => cleanup(dir));
  const sourceDir = join(dir, "内置扩展 有空格");
  const targetDir = join(dir, "安装扩展 有空格");
  mkdirSync(sourceDir);
  const install = (version) => {
    writeFileSync(join(sourceDir, "manifest.json"), JSON.stringify({ version }));
    writeFileSync(join(sourceDir, "extract.js"), "// " + version);
    return syncExtensionDir({ sourceDir, targetDir });
  };
  assert.equal(install("1.0.0").status, "updated");
  assert.equal(install("1.1.0").status, "updated");
  assert.equal(syncExtensionDir({ sourceDir, targetDir }).status, "synced");
  assert.equal(syncExtensionDir({ sourceDir: join(dir, "缺件"), targetDir }).status, "error");
  assert.equal(readFileSync(join(targetDir, "extract.js"), "utf8"), "// 1.1.0");
});

async function startService(stops, dir, managed) {
  const env = { ...process.env, APP_ADMIN_TOKEN: managed ? token : "", SEARCH_PROVIDER: "none" };
  delete env.DEEPSEEK_API_KEY;
  delete env.BOCHA_API_KEY;
  const child = spawn(process.execPath, [entry, "--port", "0", "--data-dir", dir], { env });
  const closed = once(child, "close");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  };
  stops.push(stop);
  let errors = "";
  const pairing = Promise.withResolvers();
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    errors += chunk;
    const code = /配对码：([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(errors)?.[1];
    if (code) pairing.resolve(code);
  });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      const match = /^port: (\d+)$/m.exec(output);
      if (match) resolve(Number(match[1]));
    });
    closed.then(() => reject(new Error("隔离服务未启动 " + errors)), reject);
  });
  return { url: "http://127.0.0.1:" + port, stop, pairingCode: pairing.promise };
}

async function post(url, path, body, headers) {
  const res = await fetch(url + path, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(4_000),
  });
  return { status: res.status, body: await res.json() };
}

test("桌面托管三模式、扩展只读、服务重启清库保留字号与旧 CLI 配对", { timeout: 20_000 }, async () => {
  const dir = tempDir("desktop-service");
  const stops = [];
  try {
    const first = await startService(stops, dir, true);
    const credentials = (url, action, extra = {}) => post(url, "/api/local-credentials", { action, ...extra }, { origin, "x-ai-watcher-settings": "1" });
    const runtime = (url, body, admin = token) => post(url, "/api/internal/runtime-config", body, { "x-ai-watcher-admin-token": admin });
    const initial = await credentials(first.url, "status");
    assert.deepEqual([initial.status, initial.body.runtime_mode], [200, "offline"]);
    assert.equal((await runtime(first.url, { mode: "byok" }, "invalid-token")).status, 401);
    const model = { key: "synthetic-test-key", model: "offline-test-model", baseUrl: "https://test.example.invalid" };
    for (const payload of [{ mode: "byok", model }, { mode: "relay", model, account: { username: "test-reader", role: "user" } }, { mode: "offline" }]) {
      assert.equal((await runtime(first.url, payload)).status, 200);
      const status = await credentials(first.url, "status");
      assert.equal(status.body.runtime_mode, payload.mode);
      assert.equal(status.body.managed_by_app, true);
      assert.doesNotMatch(JSON.stringify(status.body), /synthetic-test-key/);
    }
    const denied = await credentials(first.url, "save", { provider: "model", key: model.key });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, "managed_by_app");
    const display = "/api/display-settings";
    const extension = extensionMessages(first.url);
    assert.equal((await callHttp(first.url, "POST", display, { text_size: "large" })).json.text_size, "large");
    assert.equal((await extension({ type: "displaySettingsGet" })).data.text_size, "large");
    assert.equal((await extension({ type: "displaySettingsSet", text_size: "standard" })).ok, true);
    assert.equal((await callHttp(first.url, "GET", display)).json.text_size, "standard");
    assert.equal((await callHttp(first.url, "POST", display, { text_size: "largest" })).json.text_size, "largest");
    assert.equal((await callHttp(first.url, "POST", "/api/reset", { confirm: true })).status, 200);
    assert.equal((await callHttp(first.url, "GET", display)).json.text_size, "largest");
    await first.stop();

    const second = await startService(stops, dir, false);
    assert.equal((await callHttp(second.url, "GET", display)).json.text_size, "largest");
    const status = await credentials(second.url, "status");
    assert.equal(status.body.pairing.required, true);
    const code = await second.pairingCode;
    const invalid = (code.startsWith("A") ? "B" : "A") + code.slice(1);
    const rejected = await credentials(second.url, "pair", { code: invalid });
    assert.equal(rejected.status, 401);
    assert.equal(rejected.body.error.code, "invalid_pairing_code");
    const paired = await credentials(second.url, "pair", { code });
    assert.equal(paired.status, 200);
    assert.equal(paired.body.paired, true);
    assert.equal(typeof paired.body.token, "string");
  } finally {
    await Promise.allSettled(stops.map((stop) => stop()));
    cleanup(dir);
  }
});
