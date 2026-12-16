import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createConfigStore } from "../../desktop/src/config-store.mjs";
import { cleanup, tempDir } from "./_helpers.mjs";

test("桌面个人补查密钥独立保存、重启、锁定与删除，登录或更换地址不会混用", (t) => {
  const dir = tempDir("desktop-search");
  t.after(() => cleanup(dir));
  const file = join(dir, "config.json");
  let available = true;
  const safeStorage = {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const open = () => createConfigStore({ file, safeStorage, defaultRelayUrl: "https://relay.example.org" });
  const first = open();
  first.saveByok({ modelKey: "demo-model", searchKey: "demo-search" });
  assert.equal(first.getRuntimePayload().supplement, null);
  first.saveByok({ supplementKey: "demo-supplement" });
  const store = open();
  store.saveByok({ supplementKey: "  " });
  assert.equal(store.resolveByokDraft().supplement.key, "demo-supplement");
  assert.equal(store.resolveByokDraft({ clearSupplementKey: true }).supplement.key, "");
  assert.ok(store.getPublicConfig().byok.hasSupplementKey);
  assert.ok(!JSON.stringify(store.getPublicConfig()).includes("demo-"));
  assert.ok(!readFileSync(file, "utf8").includes("demo-"));
  store.saveByok({ supplementKey: "demo-next" });
  available = false;
  assert.ok(store.getPublicConfig().byok.supplementKeyLocked);
  assert.equal(store.getRuntimePayload().supplement, null);
  available = true;
  store.setRelaySession({ token: "only-for-login", username: "test" });
  assert.equal(store.getRuntimePayload().deepseekSearchEnabled, false);
  assert.ok(!JSON.stringify(store.getRuntimePayload()).includes("demo-"));
  store.updateRelayMeta({ deepseekSearchEnabled: true });
  assert.equal(open().getRuntimePayload().deepseekSearchEnabled, true);
  store.setRelayUrlOverride("https://other.example.org");
  assert.equal(store.getRuntimePayload().mode, "offline");
  assert.equal(store.getPublicConfig().relay.deepseekSearchEnabled, false);
  store.setMode("byok");
  assert.equal(store.getRuntimePayload().supplement.key, "demo-next");
  store.saveByok({ clearSupplementKey: true });
  const restored = open().getRuntimePayload();
  assert.equal(restored.supplement, null);
  assert.equal(restored.search.key, "demo-search");
  assert.equal(restored.model.key, "demo-model");
});
