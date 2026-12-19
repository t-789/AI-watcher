import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createConfigStore } from "../../desktop/src/config-store.mjs";
import { cleanup, tempDir } from "./_helpers.mjs";

test("桌面端 jevEnabled：默认关闭、登录保存、重启恢复、元信息切换、运行时透传与清除重置", (t) => {
  const dir = tempDir("desktop-jev");
  t.after(() => cleanup(dir));
  const file = join(dir, "config.json");
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const open = () => createConfigStore({ file, safeStorage, defaultRelayUrl: "https://relay.example.org" });

  const first = open();
  // 默认关闭
  assert.equal(first.getPublicConfig().relay.jevEnabled, false);

  // 登录时未显式传 jevEnabled → 保存为 false
  first.setRelaySession({ token: "token-a", username: "u1", role: "user", expiresAt: Date.now() + 3600000, model: "m1" });
  assert.equal(first.getPublicConfig().relay.jevEnabled, false);
  assert.equal(first.getRuntimePayload().jevEnabled, false);

  // 登录时传 true → 保存、运行时透传、重启恢复
  first.setRelaySession({ token: "token-a", username: "u1", role: "user", expiresAt: Date.now() + 3600000, model: "m1", jevEnabled: true });
  assert.equal(first.getPublicConfig().relay.jevEnabled, true);
  assert.equal(first.getRuntimePayload().jevEnabled, true);
  assert.equal(first.getRuntimePayload().mode, "relay");
  const restored = open();
  assert.equal(restored.getPublicConfig().relay.jevEnabled, true);
  assert.equal(restored.getRuntimePayload().jevEnabled, true);

  // updateRelayMeta 接受布尔值，变更时返回 dirty 并持久化
  const store = open();
  assert.equal(store.updateRelayMeta({ jevEnabled: false }), true);
  assert.equal(open().getPublicConfig().relay.jevEnabled, false);
  assert.equal(open().getRuntimePayload().jevEnabled, false);
  assert.equal(store.updateRelayMeta({ jevEnabled: false }), false, "值未变化不算 dirty");
  assert.equal(store.updateRelayMeta({ jevEnabled: true }), true);
  assert.equal(open().getRuntimePayload().jevEnabled, true);

  // 非布尔值不改变现有状态
  assert.equal(store.updateRelayMeta({ jevEnabled: "true" }), false);
  assert.equal(open().getPublicConfig().relay.jevEnabled, true);

  // clearRelaySession 重置为 false
  store.clearRelaySession({ switchToOffline: false });
  assert.equal(store.getPublicConfig().relay.jevEnabled, false);
  assert.equal(open().getPublicConfig().relay.jevEnabled, false);

  // setRelayUrlOverride 重置为 false
  store.setRelaySession({ token: "token-b", username: "u2", jevEnabled: true });
  assert.equal(open().getRuntimePayload().jevEnabled, true);
  store.setRelayUrlOverride("https://other.example.org");
  assert.equal(store.getPublicConfig().relay.jevEnabled, false);
  assert.equal(open().getPublicConfig().relay.jevEnabled, false);

  // 脏数据（非布尔 true）按 false 读取
  store.setRelaySession({ token: "token-c", username: "u3", jevEnabled: true });
  assert.equal(open().getRuntimePayload().jevEnabled, true);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  raw.relay.jevEnabled = "true";
  writeFileSync(file, JSON.stringify(raw));
  assert.equal(open().getPublicConfig().relay.jevEnabled, false);
  assert.equal(open().getRuntimePayload().jevEnabled, false);
});
