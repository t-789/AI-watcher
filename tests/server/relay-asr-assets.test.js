import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRelayApp } from "../../relay/src/server.js";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { startServer, tempDir, cleanup } from "./_helpers.mjs";

function baseRelayEnv(dataDir, extra = {}) {
  return {
    RELAY_PORT: "0",
    RELAY_DATA_DIR: dataDir,
    RELAY_INVITE_CODE: "test-invite",
    RELAY_ADMIN_USERNAME: "admin",
    RELAY_ADMIN_PASSWORD: "admin-password-123",
    LLM_PROVIDER: "deepseek",
    LLM_API_KEY: "sk-test-key",
    BOCHA_API_KEY: "sk-bocha-key",
    ...extra,
  };
}

test("Relay ASR 资产：未配置 RELAY_ASR_DIR 时返回 404", async (t) => {
  const dir = tempDir("relay-asr-off");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir));
  const db = createRelayDb({ file: join(dir, "relay.db") });
  t.after(() => db.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), failDelayMs: 0 });
  const srv = await startServer(handler);
  t.after(() => srv.close());

  const res = await fetch(`${srv.url}/v1/assets/asr/manifest.json`);
  assert.equal(res.status, 404);
  const json = await res.json();
  assert.equal(json.error.code, "asr_assets_disabled");
});

test("Relay ASR 资产：支持 manifest.json、HEAD、Range 206 断点续传与路径穿越拦截", async (t) => {
  const dir = tempDir("relay-asr-on");
  t.after(() => cleanup(dir));
  const asrDir = join(dir, "asr-bundles");
  mkdirSync(asrDir, { recursive: true });

  const archiveBytes = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  const sha256 = createHash("sha256").update(archiveBytes).digest("hex");
  writeFileSync(join(asrDir, "bundle.tar.gz"), archiveBytes);
  writeFileSync(
    join(asrDir, "manifest.json"),
    JSON.stringify({
      schema_version: 1,
      bundles: {
        "darwin-arm64": {
          version: "1.0.0",
          filename: "bundle.tar.gz",
          format: "tar.gz",
          size_bytes: archiveBytes.length,
          sha256,
        },
      },
    }),
  );
  writeFileSync(join(dir, "secret.txt"), "do-not-leak");

  const config = loadConfig(baseRelayEnv(dir, { RELAY_ASR_DIR: asrDir }));
  const db = createRelayDb({ file: join(dir, "relay.db") });
  t.after(() => db.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), failDelayMs: 0 });
  const srv = await startServer(handler);
  t.after(() => srv.close());

  const mRes = await fetch(`${srv.url}/v1/assets/asr/manifest.json`);
  assert.equal(mRes.status, 200);
  const manifest = await mRes.json();
  assert.equal(manifest.bundles["darwin-arm64"].sha256, sha256);

  const headRes = await fetch(`${srv.url}/v1/assets/asr/bundle.tar.gz`, { method: "HEAD" });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("accept-ranges"), "bytes");
  assert.equal(headRes.headers.get("content-length"), String(archiveBytes.length));

  const rangeRes = await fetch(`${srv.url}/v1/assets/asr/bundle.tar.gz`, {
    headers: { Range: "bytes=10-19" },
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), `bytes 10-19/${archiveBytes.length}`);
  assert.equal(await rangeRes.text(), "ABCDEFGHIJ");

  const badRange = await fetch(`${srv.url}/v1/assets/asr/bundle.tar.gz`, {
    headers: { Range: "bytes=999-1000" },
  });
  assert.equal(badRange.status, 416);

  const traversal = await fetch(`${srv.url}/v1/assets/asr/..%2Fsecret.txt`);
  assert.ok([400, 403, 404].includes(traversal.status));
});
