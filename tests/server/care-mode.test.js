import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { createConfigStore } from "../../desktop/src/config-store.mjs";
import { callHttp, cleanup, startServer, tempDir } from "./_helpers.mjs";

test("GET/POST /api/care-mode 支持布尔校验、持久化且不影响 /api/display-settings", async (t) => {
  const dir = tempDir("care-mode-api");
  const dbPath = join(dir, "watcher.db");
  let store = createStore({ file: dbPath });
  let app = createApp({ store, clock: { now: () => 1_760_000_000_000 } });
  let server = await startServer(app);
  t.after(async () => {
    await server.close();
    store.close();
    cleanup(dir);
  });

  const init = await callHttp(server.url, "GET", "/api/care-mode");
  assert.equal(init.status, 200);
  assert.deepEqual(init.json, { ok: true, care_mode: false });

  const enable = await callHttp(server.url, "POST", "/api/care-mode", { care_mode: true });
  assert.equal(enable.status, 200);
  assert.deepEqual(enable.json, { ok: true, care_mode: true });

  const bad = await callHttp(server.url, "POST", "/api/care-mode", { care_mode: "yes" });
  assert.equal(bad.status, 400);

  // /api/display-settings 保持原有字段结构不受影响
  const disp = await callHttp(server.url, "GET", "/api/display-settings");
  assert.equal(disp.status, 200);
  assert.equal(Object.hasOwn(disp.json, "care_mode"), false);

  // 重启服务后仍保留 care_mode=true
  await server.close();
  store.close();
  store = createStore({ file: dbPath });
  app = createApp({ store, clock: { now: () => 1_760_000_000_000 } });
  server = await startServer(app);
  const reopened = await callHttp(server.url, "GET", "/api/care-mode");
  assert.equal(reopened.status, 200);
  assert.deepEqual(reopened.json, { ok: true, care_mode: true });

  const disable = await callHttp(server.url, "POST", "/api/care-mode", { care_mode: false });
  assert.equal(disable.status, 200);
  assert.deepEqual(disable.json, { ok: true, care_mode: false });
});

test("desktop config-store 支持老幼关怀版密码哈希锁与偏好快照还原", (t) => {
  const dir = tempDir("care-mode-config");
  const file = join(dir, "config.json");
  t.after(() => cleanup(dir));

  const fakeSafeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: () => { throw new Error("unused"); },
    decryptString: () => { throw new Error("unused"); },
  };
  const cfg = createConfigStore({ file, safeStorage: fakeSafeStorage });

  assert.deepEqual(cfg.getLightConfig().careMode, { enabled: false, hasPin: false });

  // 非法密码格式应被拒绝
  assert.throws(() => cfg.enterCareMode({ pin: "12" }), /4 到 6 位数字/);
  assert.throws(() => cfg.enterCareMode({ pin: "abcd" }), /4 到 6 位数字/);

  // 合法 4 位密码进入关怀版并保存标准版偏好快照
  cfg.enterCareMode({
    pin: "2580",
    previousPrefs: { fontScale: 105, orbSize: 52, browseReminderMinutes: 0, verifyMode: "standard" },
  });
  assert.deepEqual(cfg.getLightConfig().careMode, { enabled: true, hasPin: true });

  // 磁盘配置文件不得出现明文密码
  const diskRaw = readFileSync(file, "utf8");
  assert.equal(diskRaw.includes("2580"), false);

  // 错密码无法验证或退出
  assert.equal(cfg.verifyCarePin("0000"), false);
  assert.equal(cfg.exitCareMode({ pin: "0000" }).ok, false);
  assert.equal(cfg.getLightConfig().careMode.enabled, true);

  // 正确密码通过验证并退出，返回进入前快照
  assert.equal(cfg.verifyCarePin("2580"), true);
  const exited = cfg.exitCareMode({ pin: "2580" });
  assert.equal(exited.ok, true);
  assert.deepEqual(exited.previousPrefs, {
    fontScale: 105,
    orbSize: 52,
    browseReminderMinutes: 0,
    verifyMode: "standard",
  });
  assert.deepEqual(cfg.getLightConfig().careMode, { enabled: false, hasPin: false });

  // 留空密码支持免密进入与退出
  cfg.enterCareMode({ pin: "" });
  assert.deepEqual(cfg.getLightConfig().careMode, { enabled: true, hasPin: false });
  assert.equal(cfg.exitCareMode({ pin: "" }).ok, true);
  assert.equal(cfg.getLightConfig().careMode.enabled, false);
});
