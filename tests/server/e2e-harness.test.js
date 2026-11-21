import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { readFileSync, realpathSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { ROOT, testPort, assertPortAvailable, createTestWorkspace, startTestServer } from "../../tools/e2e/harness.mjs";
import { installExtension } from "../../tools/prepare-extension.mjs";
import { tempDir, cleanup } from "./_helpers.mjs";

test("测试端口拒绝真实端口、越界和非整数", () => {
  for (const value of [3789, 0, 65536, 3790.5, "abc", ""]) assert.throws(() => testPort(value));
  assert.equal(testPort("3790"), 3790);
});

test("扩展副本地址与权限一致，解开软链接且不改原扩展；每次新建数据库和 profile", () => {
  const source = readFileSync(join(ROOT, "extension/background.js"), "utf8");
  const extractor = readFileSync(join(ROOT, "src/adapters/bilibili/extract.js"));
  const first = createTestWorkspace({ name: "one", port: 3798 });
  const second = createTestWorkspace({ name: "one", port: 3799 });
  try {
    assert.notEqual(first.runDir, second.runDir);
    for (const env of [first, second]) {
      const bg = readFileSync(join(env.extensionDir, "background.js"), "utf8");
      assert.ok(bg.includes("127.0.0.1:" + env.port));
      assert.ok(!bg.includes("127.0.0.1:3789"));
      const manifest = JSON.parse(readFileSync(join(env.extensionDir, "manifest.json"), "utf8"));
      assert.deepEqual(manifest.host_permissions, [env.base + "/*"]);
      assert.equal(realpathSync(join(env.extensionDir, "extract.js")), join(env.extensionDir, "extract.js"));
      assert.deepEqual(readFileSync(join(env.extensionDir, "extract.js")), extractor);
      assert.equal(existsSync(join(env.dataDir, "aiwatcher.db")), false);
    }
    assert.equal(readFileSync(join(ROOT, "extension/background.js"), "utf8"), source);
  } finally {
    cleanup(first.runDir); cleanup(second.runDir);
  }
});

test("已有监听器时拒绝启动；即使预检后端口被抢占，也不误认已有服务", async () => {
  const occupied = createServer();
  await new Promise((resolve) => occupied.listen(0, "127.0.0.1", resolve));
  const port = occupied.address().port;
  const dir = tempDir("harness-occupied");
  try {
    await assert.rejects(assertPortAvailable(port), /不连接已有服务/);
    const env = { ...process.env, DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "", SEARCH_PROVIDER: "none" };
    await assert.rejects(startTestServer({ port, dataDir: dir, env }), /EADDRINUSE|退出/);
    assert.equal(occupied.listening, true);
  } finally {
    await new Promise((resolve) => occupied.close(resolve)); cleanup(dir);
  }
});

test("就绪判断能报告子进程启动失败", async () => {
  const { waitForChildOutput } = await import("../../tools/e2e/harness.mjs");
  const child = spawn(process.execPath, ["-e", "process.exit(7)"], { stdio: ["ignore", "pipe", "pipe"] });
  await assert.rejects(waitForChildOutput(child, /ready/), /退出：7/);
});


test("升级人工扩展保留数据库、profile 和端口，拒绝真实项目路径", async () => {
  const { updateTestExtension } = await import("../../tools/update-test.mjs");
  const env = createTestWorkspace({ name: "manual", port: 3799 });
  try {
    writeFileSync(join(env.dataDir, "keep.txt"), "keep-data");
    writeFileSync(join(env.profile, "keep.txt"), "keep-profile");
    writeFileSync(join(env.extensionDir, "content/verify-panel.js"), "old");
    writeFileSync(join(env.extensionDir, "content/obsolete.js"), "old");
    writeFileSync(join(env.extensionDir, "extract.js"), "../src/adapters/bilibili/extract.js");
    const out = updateTestExtension(env.runDir);
    assert.equal(out.port, 3799);
    assert.equal(readFileSync(join(env.dataDir, "keep.txt"), "utf8"), "keep-data");
    assert.equal(readFileSync(join(env.profile, "keep.txt"), "utf8"), "keep-profile");
    assert.match(readFileSync(join(env.extensionDir, "content/verify-panel.js"), "utf8"), /核验新内容/);
    assert.equal(existsSync(join(env.extensionDir, "content/obsolete.js")), false);
    assert.match(readFileSync(join(env.extensionDir, "background.js"), "utf8"), /127\.0\.0\.1:3799/);
    assert.deepEqual(readFileSync(join(env.extensionDir, "extract.js")),
      readFileSync(join(ROOT, "src/adapters/bilibili/extract.js")));
    const nested = join(env.runDir, "nested");
    mkdirSync(nested);
    assert.throws(() => updateTestExtension(nested), /只升级/);
    assert.throws(() => updateTestExtension(ROOT), /只升级/);
  } finally { cleanup(env.runDir); }
});

test("待安装扩展校验失败，保留测试扩展的权限和后台地址", () => {
  const source = tempDir("extension-invalid");
  const env = createTestWorkspace({ name: "failed-upgrade", port: 3799 });
  try {
    mkdirSync(join(source, "src/adapters/bilibili"), { recursive: true });
    writeFileSync(join(source, "src/adapters/bilibili/extract.js"), "export {}");
    mkdirSync(join(source, "extension"));
    writeFileSync(join(source, "extension/background.js"), 'const BASE = "http://127.0.0.1:3789";');
    writeFileSync(join(source, "extension/manifest.json"), JSON.stringify({
      manifest_version: 3,
      name: "AI Watcher",
      background: { service_worker: "background.js" },
      host_permissions: ["http://127.0.0.1:3789/*"],
      content_scripts: [{ js: ["missing.js"] }],
    }));
    const manifest = readFileSync(join(env.extensionDir, "manifest.json"));
    const background = readFileSync(join(env.extensionDir, "background.js"));
    assert.throws(() => installExtension(source, env.extensionDir, { port: env.port }), /扩展脚本缺失/);
    assert.deepEqual(readFileSync(join(env.extensionDir, "manifest.json")), manifest);
    assert.deepEqual(readFileSync(join(env.extensionDir, "background.js")), background);
  } finally {
    cleanup(source); cleanup(env.runDir);
  }
});
