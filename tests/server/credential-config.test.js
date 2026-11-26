import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAI } from "../../src/server/ai.js";
import { createCredentialStore } from "../../src/server/credentials-store.js";
import { DEFAULT_MODEL_BASE_URL, DEFAULT_MODEL_NAME } from "../../src/server/model-endpoint.js";

// 与生产组装同构：main.js 把 store.read 直接当 resolveConfig 注入出口，不做 catch(()=>null)。
// 这条回归证明"已保存但解不开"能一路传到自检，而不是被当成"还没配置"。
const readerFor = (store) => () => store.read({ service: "model" });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "aw-cred-config-"));
  const vault = new Map();
  const ring = {
    failRead: false,
    available: () => true,
    async read() {
      if (ring.failRead) throw new Error("钥匙串不可用");
      return vault.get("data-key") ?? null;
    },
    async write(value) { vault.set("data-key", value); },
  };
  const store = createCredentialStore({ dataDir: dir, keyring: ring });
  return { dir, ring, vault, store, cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("生产组装：读配置失败会抛给出口，自检据此报 locked 而不是 not_configured", async () => {
  const env = setup();
  try {
    await env.store.write({ service: "model", key: "sk-saved", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
    const readModelConfig = readerFor(env.store);
    // 正常时拿到配置；出错时抛错而不是返回 null（下面两条分别覆盖两种失败）
    assert.equal((await readModelConfig()).key, "sk-saved");

    // 数据密钥丢失：配置行还在 → locked
    env.vault.delete("data-key");
    await assert.rejects(readModelConfig(), (error) => error.code === "credentials_locked");
    const ai = createAI({ resolveConfig: readModelConfig, fetchImpl: async () => { throw new Error("不该发请求"); } });
    assert.equal((await ai.testConnection()).reason, "credentials_locked");

    // 钥匙串读取报错 → credentials_unavailable
    env.ring.failRead = true;
    const unavailable = createAI({ resolveConfig: readModelConfig, fetchImpl: async () => { throw new Error("不该发请求"); } });
    assert.equal((await unavailable.testConnection()).reason, "credentials_unavailable");
  } finally {
    env.cleanup();
  }
});

test("生产组装：真没配置时才报 not_configured", async () => {
  const env = setup();
  try {
    const ai = createAI({ resolveConfig: readerFor(env.store), fetchImpl: async () => { throw new Error("不该发请求"); } });
    assert.equal((await ai.testConnection()).reason, "not_configured");
  } finally {
    env.cleanup();
  }
});

