import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ROOT, waitForChildOutput } from "../../tools/e2e/harness.mjs";
import { installExtension } from "../../tools/prepare-extension.mjs";
import { cleanup, tempDir } from "../server/_helpers.mjs";

test("兼容性：带空格和中文的路径可以安装和替换扩展", (t) => {
  const dir = tempDir("扩展 安装");
  t.after(() => cleanup(dir));
  const destination = join(dir, "扩展 副本");
  const obsolete = join(destination, "obsolete.js");

  installExtension(ROOT, destination);
  writeFileSync(obsolete, "export {};");
  installExtension(ROOT, destination);

  const manifest = JSON.parse(readFileSync(join(destination, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1:3789/*"]);
  assert.equal(existsSync(obsolete), false, "替换后不应残留旧扩展文件");
  const extractor = join(destination, "extract.js");
  assert.ok(lstatSync(extractor).isFile(), "打包应生成普通文件");
  assert.deepEqual(readFileSync(extractor), readFileSync(join(ROOT, "src/adapters/bilibili/extract.js")));
});

test("兼容性：服务在带空格和中文的目录读写 SQLite，重启后仍可导出", { timeout: 45000 }, async (t) => {
  const dir = tempDir("服务 兼容性");
  t.after(() => cleanup(dir));
  const title = "合成样本：树与图入门";
  const url = "https://www.bilibili.com/video/BV1GJ411x7h7/";

  async function withService(check) {
    const child = spawn(process.execPath, [join(ROOT, "src/server/main.js"), "--port", "0", "--data-dir", dir], {
      cwd: ROOT,
      env: { ...process.env, SEARCH_PROVIDER: "none", VERIFY_FETCH_BODY: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise((resolve) => child.once("close", resolve));
    try {
      const { match } = await waitForChildOutput(child, /^port: (\d+)\r?$[\s\S]*^now: [^\r\n]+ \(real\)\r?$/m);
      child.stdout.resume();
      child.stderr.resume();
      const base = "http://127.0.0.1:" + match[1];
      await check(async (path, body) => {
        const response = await fetch(base + path, {
          signal: AbortSignal.timeout(5000),
          ...(body === undefined ? {} : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        });
        const text = await response.text();
        assert.equal(response.status, 200, path + " 返回 " + text);
        return text;
      });
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  }

  await withService(async (request) => {
    const status = JSON.parse(await request("/api/status"));
    assert.equal(status.ok, true);
    assert.equal(status.data_mode, "empty");
    assert.equal(status.ai.mode, "degraded");

    const result = JSON.parse(await request("/api/ingest", {
      session_id: "system-compatibility",
      page_context: "home",
      url: "https://www.bilibili.com/",
      observed_at: Date.now() - 1000,
      origin: "synthetic",
      cards: [{ title, url }],
    }));
    assert.equal(result.ok, true);
    assert.equal(result.accepted.exposures, 1);
  });

  await withService(async (request) => {
    const status = JSON.parse(await request("/api/status"));
    assert.equal(status.data_mode, "synthetic");
    assert.deepEqual(status.counts, { items: 1, exposures: 1, actions: 0 });
    const profile = JSON.parse(await request("/api/profile?days=7"));
    assert.equal(profile.window.exposure_count, 1);
    const records = (await request("/api/export")).trim().split("\n").map((line) => JSON.parse(line));
    const item = records.find((record) => record.type === "item");
    const exposure = records.find((record) => record.type === "exposure");
    assert.equal(item?.title, title);
    assert.equal(item.url, url);
    assert.equal(exposure?.origin, "synthetic");
    assert.equal(exposure.content_id, item.content_id);
  });
});
