import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CredentialError, createCredentialStore } from "../../src/server/credentials-store.js";
import { DEFAULT_MODEL_BASE_URL, DEFAULT_MODEL_NAME } from "../../src/server/model-endpoint.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const USER = "local";

// 内存假钥匙串：单测绝不触碰真实 Keychain / DPAPI / 注册表 / 命令行密钥工具。
function fakeKeyring() {
  const state = { vault: new Map(), reads: 0, writes: 0, failRead: false };
  return {
    state,
    available: () => true,
    async read() {
      state.reads += 1;
      if (state.failRead) throw new Error("钥匙串不可用");
      return state.vault.get("data-key") ?? null;
    },
    async write(value) {
      state.writes += 1;
      state.vault.set("data-key", value);
    },
  };
}

function setup(t, options = {}) {
  const dir = tempDir("credentials");
  const keyring = "keyring" in options ? options.keyring : fakeKeyring();
  const platform = options.platform ?? "linux";
  const clock = { value: 1_700_000_000_000 };
  const opened = [];
  const open = () => {
    const store = createCredentialStore({ dataDir: dir, platform, keyring, now: () => clock.value });
    opened.push(store);
    return store;
  };
  const store = open();
  t.after(() => {
    for (const instance of opened) {
      try { instance.close(); } catch { /* 已关闭 */ }
    }
    cleanup(dir);
  });
  return { dir, file: join(dir, "credentials.sqlite"), keyring, clock, store, open };
}

const isCredentialError = (code) => (error) => {
  assert.ok(error instanceof CredentialError, "应抛 CredentialError，实际 " + error);
  assert.equal(error.code, code);
  return true;
};

test("首次保存后关闭重开仍能读回同一份配置", async (t) => {
  const ctx = setup(t);
  assert.equal(ctx.store.available(), true);
  assert.equal(await ctx.store.read({ service: "model" }), null);
  assert.deepEqual(await ctx.store.write({ userId: USER, service: "model", key: "sk-first", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash" }), { version: 1 });

  const stored = await ctx.store.read({ service: "model" });
  assert.deepEqual(stored, { key: "sk-first", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", version: 1 });
  const status = ctx.store.status({ service: "model" });
  assert.deepEqual(status, { configured: true, version: 1, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", updated_at: ctx.clock.value });
  assert.equal("key" in status, false);

  ctx.store.close();
  const reopened = ctx.open();
  assert.deepEqual(await reopened.read({ service: "model" }), stored);
});

test("连续两次保存之间换 Key，第二次读到新值且版本递增", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-one", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  assert.deepEqual(await ctx.store.write({ service: "model", key: "sk-two", baseUrl: DEFAULT_MODEL_BASE_URL, model: "other-model" }), { version: 2 });
  const read = await ctx.store.read({ service: "model" });
  assert.deepEqual(read, { key: "sk-two", baseUrl: DEFAULT_MODEL_BASE_URL, model: "other-model", version: 2 });
});

test("并发保存同一服务不互相踩，版本单调且数据密钥只生成一次", async (t) => {
  const ctx = setup(t);
  const [first, second] = await Promise.all([
    ctx.store.write({ service: "model", key: "sk-a", baseUrl: DEFAULT_MODEL_BASE_URL, model: "model-a" }),
    ctx.store.write({ service: "model", key: "sk-b", baseUrl: DEFAULT_MODEL_BASE_URL, model: "model-b" }),
  ]);
  assert.deepEqual([first.version, second.version].sort(), [1, 2]);
  assert.equal(ctx.keyring.state.writes, 1);
  const read = await ctx.store.read({ service: "model" });
  assert.equal(read.version, 2);
  // Key 与模型名必须成对来自同一次写入，不能出现"新地址配旧 Key"的错配
  assert.deepEqual(second.version === 2 ? { key: read.key, model: read.model } : { key: read.key, model: read.model },
    second.version === 2 ? { key: "sk-b", model: "model-b" } : { key: "sk-a", model: "model-a" });
});

test("写入失败保留旧版本与旧 Key", async (t) => {
  const ctx = setup(t);
  assert.deepEqual(await ctx.store.write({ service: "model", key: "sk-keep", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME }), { version: 1 });

  ctx.keyring.state.failRead = true;
  await assert.rejects(ctx.store.write({ service: "model", key: "sk-lost", baseUrl: DEFAULT_MODEL_BASE_URL, model: "x" }), isCredentialError("credentials_unavailable"));
  ctx.keyring.state.failRead = false;
  assert.deepEqual(await ctx.store.read({ service: "model" }), { key: "sk-keep", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME, version: 1 });
  assert.equal(ctx.store.status({ service: "model" }).version, 1);

  await assert.rejects(ctx.store.write({ service: "search", key: "sk-x", baseUrl: "https://api.bochaai.com" }), isCredentialError("invalid_config"));
  assert.deepEqual(ctx.store.status({ service: "search" }), { configured: false, version: 0, baseUrl: null, model: null, updated_at: null });
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-keep");
});

test("数据密钥缺失时抛 CredentialError，不返回 null 假装未配置", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-secret", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.store.close();

  ctx.keyring.state.vault.delete("data-key");
  const lost = ctx.open();
  await assert.rejects(lost.read({ service: "model" }), isCredentialError("credentials_locked"));
  // 未配置的服务仍可直接读：不因为钥匙串异常就去打扰系统钥匙串
  assert.equal(await lost.read({ service: "search" }), null);
  assert.equal(lost.status({ service: "model" }).configured, true);
});

test("密文被改动后解密失败抛 CredentialError，且不回显任何明文", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-tamper", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.store.close();

  const raw = new DatabaseSync(ctx.file);
  raw.prepare("UPDATE credentials SET key_cipher = ? WHERE user_id = ? AND service = ?").run(Buffer.from("tampered-cipher"), USER, "model");
  raw.close();

  const reopened = ctx.open();
  await assert.rejects(reopened.read({ service: "model" }),
    (error) => isCredentialError("credentials_locked")(error) && !/sk-tamper/.test(error.message));
});

test("空 Key 沿用已保存的 Key；换服务地址必须同一次录入新 Key", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-old", baseUrl: DEFAULT_MODEL_BASE_URL, model: "deepseek-flash" });
  assert.deepEqual(await ctx.store.write({ service: "model", key: "", baseUrl: DEFAULT_MODEL_BASE_URL, model: "deepseek-reasoner" }), { version: 2 });
  assert.deepEqual(await ctx.store.read({ service: "model" }), { key: "sk-old", baseUrl: DEFAULT_MODEL_BASE_URL, model: "deepseek-reasoner", version: 2 });

  await assert.rejects(ctx.store.write({ service: "model", key: "", baseUrl: "https://api.example.com/v1", model: "m" }), isCredentialError("invalid_config"));
  const untouched = await ctx.store.read({ service: "model" });
  assert.equal(untouched.baseUrl, DEFAULT_MODEL_BASE_URL);
  assert.equal(untouched.version, 2);
  await assert.rejects(ctx.store.write({ service: "search", key: "" }), isCredentialError("invalid_config"));
});

test("明文 Key 不落盘：数据库与 WAL 字节里都搜不到", async (t) => {
  const ctx = setup(t);
  const secrets = ["sk-plaintext-probe-alpha", "sk-plaintext-probe-bocha"];
  await ctx.store.write({ service: "model", key: secrets[0], baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  await ctx.store.write({ service: "search", key: secrets[1] });
  // 不关闭连接：最新的页可能还在 WAL 里，一起扫
  const files = ["credentials.sqlite", "credentials.sqlite-wal", "credentials.sqlite-shm"]
    .map((name) => join(ctx.dir, name)).filter((file) => existsSync(file));
  const scan = files.map((file) => {
    const bytes = readFileSync(file);
    return { file: basename(file), bytes: bytes.length, hits: secrets.filter((secret) => bytes.includes(Buffer.from(secret))).length };
  });
  console.log("明文扫描：" + scan.map((entry) => entry.file + "(" + entry.bytes + "B)=" + entry.hits).join(" ") + " → 命中 0");
  assert.deepEqual(scan.flatMap((entry) => entry.hits), scan.map(() => 0));
  for (const value of ctx.keyring.state.vault.values()) {
    assert.equal(Buffer.from(value, "base64").length, 32);
    assert.doesNotMatch(value, /plaintext-probe/);
  }
});

test("旧凭据迁移一次：首次写入并解密核对，重跑不再读旧通道", async (t) => {
  const ctx = setup(t);
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return { deepseek: "sk-legacy-deepseek", bocha: "sk-legacy-bocha" };
  };
  assert.deepEqual(await ctx.store.migrateLegacy(loader), { migrated: ["model", "search"], version: 1 });
  assert.equal(calls, 1);
  assert.deepEqual(await ctx.store.read({ service: "model" }), { key: "sk-legacy-deepseek", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME, version: 1 });
  assert.deepEqual(await ctx.store.read({ service: "search" }), { key: "sk-legacy-bocha", baseUrl: null, model: null, version: 1 });

  assert.deepEqual(await ctx.store.migrateLegacy(loader), { migrated: [], version: 1 });
  assert.equal(calls, 1);
  const raw = new DatabaseSync(ctx.file);
  assert.deepEqual({ ...raw.prepare("SELECT name, version FROM migration").get() }, { name: "legacy-credentials", version: 1 });
  raw.close();
  ctx.store.close();
  assert.equal((await ctx.open().read({ service: "model" })).key, "sk-legacy-deepseek");
});

test("迁移时已有新值优先，不覆盖用户后来保存的配置", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "search", key: "sk-new-bocha" });
  assert.deepEqual(await ctx.store.migrateLegacy(async () => ({ deepseek: "sk-legacy", bocha: "sk-old-bocha" })),
    { migrated: ["model"], version: 1 });
  assert.equal((await ctx.store.read({ service: "search" })).key, "sk-new-bocha");
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-legacy");
});

test("旧凭据读取失败时可重试，且不留下迁移记录", async (t) => {
  const ctx = setup(t);
  await assert.rejects(ctx.store.migrateLegacy(async () => { throw new Error("旧凭据不可用"); }), isCredentialError("credentials_unavailable"));
  const raw = new DatabaseSync(ctx.file);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM migration").get().n, 0);
  raw.close();
  assert.equal(ctx.store.status({ service: "model" }).configured, false);

  assert.deepEqual(await ctx.store.migrateLegacy(async () => ({ deepseek: "sk-legacy" })), { migrated: ["model"], version: 1 });
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-legacy");
});

test("会话可过期、可撤销，并绑定扩展身份；库里只存摘要", async (t) => {
  const ctx = setup(t);
  const extensionId = "a".repeat(32);
  const session = ctx.store.createSession({ userId: USER, extensionId, ttlMs: 60_000 });
  assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(session.expires_at, ctx.clock.value + 60_000);
  assert.deepEqual(ctx.store.verifySession({ token: session.token, extensionId }),
    { userId: USER, extensionId, expires_at: session.expires_at });

  assert.equal(ctx.store.verifySession({ token: session.token, extensionId: "b".repeat(32) }), null);
  assert.equal(ctx.store.verifySession({ token: "not-a-token", extensionId }), null);
  assert.equal(ctx.store.verifySession({ token: session.token }), null);

  const raw = new DatabaseSync(ctx.file);
  const row = raw.prepare("SELECT token_hash FROM sessions").get();
  raw.close();
  assert.equal(row.token_hash, createHash("sha256").update(session.token).digest("hex"));
  assert.notEqual(row.token_hash, session.token);

  const revoked = ctx.store.createSession({ userId: USER, extensionId });
  assert.equal(ctx.store.revokeSession({ token: revoked.token }), true);
  assert.equal(ctx.store.revokeSession({ token: revoked.token }), false);
  assert.equal(ctx.store.verifySession({ token: revoked.token, extensionId }), null);

  const expiring = ctx.store.createSession({ userId: USER, extensionId, ttlMs: 1_000 });
  assert.ok(ctx.store.verifySession({ token: expiring.token, extensionId }));
  ctx.clock.value += 1_000;
  assert.equal(ctx.store.verifySession({ token: expiring.token, extensionId }), null);

  const byDefault = ctx.store.createSession({ userId: USER, extensionId });
  assert.equal(byDefault.expires_at - ctx.clock.value, 30 * 24 * 60 * 60 * 1000);
});

test("检索服务只存 Key，拒绝基址与模型字段", async (t) => {
  const ctx = setup(t);
  assert.deepEqual(await ctx.store.write({ service: "search", key: "sk-bocha" }), { version: 1 });
  assert.deepEqual(await ctx.store.read({ service: "search" }), { key: "sk-bocha", baseUrl: null, model: null, version: 1 });
  for (const extra of [{ baseUrl: "https://api.bochaai.com" }, { model: "some-model" }]) {
    await assert.rejects(ctx.store.write({ service: "search", key: "sk-second", ...extra }), isCredentialError("invalid_config"));
  }
  assert.equal(ctx.store.status({ service: "search" }).version, 1);
});

test("没有系统钥匙串的平台上凭据不可用：错误可恢复且不含明文", async (t) => {
  const ctx = setup(t, { platform: "aix", keyring: null });
  assert.equal(ctx.store.available(), false);
  assert.equal(await ctx.store.read({ service: "model" }), null);
  await assert.rejects(ctx.store.write({ service: "model", key: "sk-nope", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m" }),
    (error) => isCredentialError("credentials_unavailable")(error) && !/sk-nope/.test(error.message));
  assert.equal(ctx.store.status({ service: "model" }).configured, false);

  await assert.rejects(ctx.store.write({ service: "unknown", key: "sk-nope" }), isCredentialError("invalid_config"));
  await assert.rejects(ctx.store.write({ service: "model", key: "sk-nope", baseUrl: "http://api.example.com", model: "m" }), isCredentialError("invalid_config"));
  // 会话接口是同步方法：校验失败直接抛，调用方 await 与 try/catch 都能接住
  assert.throws(() => ctx.store.createSession({ userId: USER, extensionId: "", ttlMs: 1000 }), isCredentialError("invalid_config"));
  assert.equal(ctx.store.verifySession({ token: "x", extensionId: "y" }), null);
});

test("probe 回报 ok / missing，且只回状态不回明文", async (t) => {
  const ctx = setup(t);
  assert.equal(await ctx.store.probe({ service: "model" }), "missing");
  await ctx.store.write({ service: "model", key: "sk-probe-ok", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  const state = await ctx.store.probe({ service: "model" });
  assert.equal(state, "ok");
  assert.equal(await ctx.store.probe({ service: "search" }), "missing");
  assert.doesNotMatch(String(state), /sk-probe/);
});

test("probe 在数据密钥丢失时收敛为 locked 不抛错，read 仍抛 CredentialError", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-probe-locked", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.store.close();
  ctx.keyring.state.vault.delete("data-key");
  const reopened = ctx.open();
  assert.equal(await reopened.probe({ service: "model" }), "locked");
  await assert.rejects(reopened.read({ service: "model" }), isCredentialError("credentials_locked"));
  // status 仍保持同步与原有字段：界面按 probe 补"当前解不开"的提示
  assert.equal(reopened.status({ service: "model" }).configured, true);
});

test("probe 在系统钥匙串不可用（provider 不可用）时也归为 locked", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-probe-unavailable", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.keyring.state.failRead = true;
  assert.equal(await ctx.store.probe({ service: "model" }), "locked");
  assert.equal(await ctx.store.probe({ service: "search" }), "missing");
});

test("probe 在换掉 base_url 后旧密文（AAD 不符）解不开时回报 locked", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-probe-aad", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.store.close();
  const raw = new DatabaseSync(ctx.file);
  raw.prepare("UPDATE credentials SET base_url = ? WHERE user_id = ? AND service = ?").run("https://api.example.com/v1", USER, "model");
  raw.close();
  const reopened = ctx.open();
  assert.equal(await reopened.probe({ service: "model" }), "locked");
  await assert.rejects(reopened.read({ service: "model" }), isCredentialError("credentials_locked"));
});


test("数据密钥丢失后重新录入 Key 能修回来，其它服务仍如实 locked", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-old-model", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  await ctx.store.write({ service: "search", key: "sk-old-search" });
  ctx.store.close();
  ctx.keyring.state.vault.delete("data-key");
  const store = ctx.open();
  assert.equal(await store.probe({ service: "model" }), "locked");
  await assert.rejects(store.read({ service: "model" }), isCredentialError("credentials_locked"));
  assert.equal(await store.probe({ service: "search" }), "locked");

  // 重新录入：数据密钥确实不存在，允许新建；只重写本次这一行
  assert.deepEqual(await store.write({ service: "model", key: "sk-new-model", baseUrl: DEFAULT_MODEL_BASE_URL, model: "deepseek-reasoner" }), { version: 2 });
  assert.equal(await store.probe({ service: "model" }), "ok");
  const recovered = await store.read({ service: "model" });
  assert.equal(recovered.key, "sk-new-model");
  assert.equal(recovered.model, "deepseek-reasoner");
  assert.equal(recovered.version, 2);

  // 另一个服务仍加密在丢失的旧密钥下：不迁移、不猜，等它自己重新录入
  assert.equal(await store.probe({ service: "search" }), "locked");
  await assert.rejects(store.read({ service: "search" }), isCredentialError("credentials_locked"));
  assert.deepEqual(await store.write({ service: "search", key: "sk-new-search" }), { version: 2 });
  assert.equal(await store.probe({ service: "search" }), "ok");
  assert.equal((await store.read({ service: "search" })).key, "sk-new-search");
});

test("钥匙串读取报错时不生成新数据密钥，写入仍失败且故障恢复后可重试", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-before", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  const vaultBefore = [...ctx.keyring.state.vault.values()];
  assert.equal(ctx.keyring.state.writes, 1);

  ctx.keyring.state.failRead = true;
  await assert.rejects(ctx.store.write({ service: "model", key: "sk-after", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m2" }),
    isCredentialError("credentials_unavailable"));
  assert.equal(ctx.keyring.state.writes, 1, "读取报错不得当作密钥丢失去生成新密钥");
  assert.deepEqual([...ctx.keyring.state.vault.values()], vaultBefore);

  ctx.keyring.state.failRead = false;
  assert.deepEqual(await ctx.store.read({ service: "model" }), { key: "sk-before", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME, version: 1 });
  assert.deepEqual(await ctx.store.write({ service: "model", key: "sk-after", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m2" }), { version: 2 });
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-after");
});


test("钥匙串适配器把「条目确实不存在」与「读取失败」分开", async () => {
  const { darwinKeyring, linuxKeyring, KEYCHAIN_ITEM_NOT_FOUND, SECRET_TOOL_ITEM_NOT_FOUND } = await import("../../src/server/credentials-store.js");
  const calls = [];
  const runner = (code, stdout = "", stderr = "") => async (command, args, options = {}) => {
    calls.push({ command, args, options });
    return { code, stdout, stderr };
  };
  // macOS：44 = 条目不存在（可安全视为空），其它非零 = 读取失败（不能当空处理，否则会轮换数据密钥）
  assert.equal(await darwinKeyring("/tmp/demo", runner(KEYCHAIN_ITEM_NOT_FOUND)).read(), null);
  await assert.rejects(darwinKeyring("/tmp/demo", runner(161)).read(), /钥匙串读取失败/);
  assert.equal(await darwinKeyring("/tmp/demo", runner(0, "c2VjcmV0\n")).read(), "c2VjcmV0");
  // Linux：libsecret 的 lookup 两种情形都退出 1——查无条目静默，查询失败往 stderr 写字。
  // 只有「退出码 1 且没有诊断」才能当条目不存在（审核 P1）。
  assert.equal(await linuxKeyring("/tmp/demo", runner(SECRET_TOOL_ITEM_NOT_FOUND)).read(), null);
  assert.equal(await linuxKeyring("/tmp/demo", runner(SECRET_TOOL_ITEM_NOT_FOUND, "", "   \n")).read(), null);
  await assert.rejects(linuxKeyring("/tmp/demo", runner(SECRET_TOOL_ITEM_NOT_FOUND, "", "Error: cannot connect to the secret service\n")).read(), /钥匙串读取失败/);
  await assert.rejects(linuxKeyring("/tmp/demo", runner(3)).read(), /钥匙串读取失败/);
  assert.equal(await linuxKeyring("/tmp/demo", runner(0, "c2VjcmV0\n")).read(), "c2VjcmV0");
});

test("钥匙串读取失败不会被当成「条目没了」：写入失败且不轮换数据密钥", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-keep-me", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  const around = Buffer.from(ctx.keyring.state.vault.get("data-key"), "base64");
  ctx.keyring.state.failRead = true;
  await assert.rejects(
    ctx.store.write({ service: "search", key: "sk-search", }),
    isCredentialError("credentials_unavailable"),
  );
  ctx.keyring.state.failRead = false;
  assert.deepEqual(Buffer.from(ctx.keyring.state.vault.get("data-key"), "base64"), around, "数据密钥不得被轮换");
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-keep-me");
});


test("沿用旧 Key 的保存遇到钥匙串读取故障时保留 credentials_unavailable（不是 locked）", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-keep", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  ctx.keyring.state.failRead = true;
  await assert.rejects(
    ctx.store.write({ service: "model", baseUrl: DEFAULT_MODEL_BASE_URL, model: "another-model" }),
    isCredentialError("credentials_unavailable"),
  );
  ctx.keyring.state.failRead = false;
  assert.equal((await ctx.store.read({ service: "model" })).key, "sk-keep");
});


test("删除服务配置：只删这一行、不动另一项、不轮换数据密钥，删完 probe 回 missing", async (t) => {
  const ctx = setup(t);
  await ctx.store.write({ service: "model", key: "sk-keep-model", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
  await ctx.store.write({ service: "search", key: "sk-keep-search" });
  const dataKeyBefore = ctx.keyring.state.vault.get("data-key");
  const writesBefore = ctx.keyring.state.writes;

  assert.deepEqual(await ctx.store.clear({ service: "model" }), { cleared: true });
  assert.equal(ctx.store.status({ service: "model" }).configured, false);
  assert.equal(await ctx.store.probe({ service: "model" }), "missing");
  assert.equal(await ctx.store.read({ service: "model" }), null);
  // 另一项服务与数据密钥都不受影响
  assert.equal((await ctx.store.read({ service: "search" })).key, "sk-keep-search");
  assert.equal(ctx.keyring.state.vault.get("data-key"), dataKeyBefore);
  assert.equal(ctx.keyring.state.writes, writesBefore);
  // 再删一次是空操作
  assert.deepEqual(await ctx.store.clear({ service: "model" }), { cleared: false });
});

