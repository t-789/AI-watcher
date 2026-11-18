import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createStore } from "../../src/server/store.js";
import { tempDir, cleanup } from "./_helpers.mjs";

// S1：存储层核验进度（PLAN-VERIFY-IMPROVEMENTS §5.2 / §8）——只有存储语义，没有业务判断。
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const MAIN = join(ROOT, "src", "server", "main.js");

function openStore(t) {
  const dir = tempDir("verify-progress");
  t.after(() => cleanup(dir));
  const store = createStore({ file: join(dir, "aiwatcher.db") });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    store.close();
  };
  t.after(close);
  return { store, dir, close };
}

function pendingEntry(index, overrides = {}) {
  return { key: "claim-" + index, quote: "原话 " + index, reason: "候选 " + index, at: 1000 + index, ...overrides };
}

test("往返读写：写入后按 content_id 读回同一份进度，未写入的内容返回 null", (t) => {
  const { store } = openStore(t);
  assert.equal(store.getVerifyProgress("cid-1"), null);

  const written = store.putVerifyProgress("cid-1", {
    processed_keys: ["k1", "k2"],
    pending: [pendingEntry(1)],
    policy_version: "v1",
    at: 1700000000000,
  });

  assert.deepEqual(written, {
    content_id: "cid-1",
    processed_keys: ["k1", "k2"],
    pending: [pendingEntry(1)],
    policy_version: "v1",
    updated_at: 1700000000000,
  });
  assert.deepEqual(store.getVerifyProgress("cid-1"), written);
  assert.equal(store.getVerifyProgress("cid-2"), null);
});

test("processed_keys 取并集：已有在前、新键追加、去重", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a", "b", "a"], at: 1 });
  store.putVerifyProgress("cid-1", { processed_keys: ["b", "c", "d", "c"], at: 2 });
  assert.deepEqual(store.getVerifyProgress("cid-1").processed_keys, ["a", "b", "c", "d"]);
});

test("processed_keys 上限 4000（大于每条内容 2000 段字幕）：超出丢弃最早的，保留末尾", (t) => {
  const { store } = openStore(t);
  const first = Array.from({ length: 3800 }, (_, index) => "k" + index);
  store.putVerifyProgress("cid-1", { processed_keys: first, at: 1 });

  const extra = Array.from({ length: 400 }, (_, index) => "n" + index);
  const written = store.putVerifyProgress("cid-1", { processed_keys: extra, at: 2 });
  assert.equal(written.processed_keys.length, 4000);

  const keys = store.getVerifyProgress("cid-1").processed_keys;
  assert.equal(keys.length, 4000);
  // 丢掉了最早的 200 条（k0..k199），末尾 400 条是新追加的
  assert.equal(keys[0], "k200");
  assert.equal(keys[3599], "k3799");
  assert.equal(keys[3600], "n0");
  assert.equal(keys[3999], "n399");

  // 跨多次写入累积也不会超过上限
  for (let round = 0; round < 5; round += 1) {
    store.putVerifyProgress("cid-1", { processed_keys: ["r" + round], at: 3 + round });
    assert.equal(store.getVerifyProgress("cid-1").processed_keys.length, 4000);
  }
  assert.equal(store.getVerifyProgress("cid-1").processed_keys.at(-1), "r4");
});

test("确认集合容量必须覆盖每条内容的字幕上限（审核 F09）：2000 段全部确认后一条都不丢", (t) => {
  const { store } = openStore(t);
  const keys = Array.from({ length: 2000 }, (_, index) => "seg-" + index);
  store.putVerifyProgress("cid-1", { processed_keys: keys, at: 1 });
  assert.equal(store.getVerifyProgress("cid-1").processed_keys.length, 2000);
});

test("输入策略版本切换：旧版本的确认集合不并进新版本（审核 F10）", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["old-invalid-key"], policy_version: "2026-11-01a", at: 1 });
  store.putVerifyProgress("cid-1", { processed_keys: ["new-valid-key"], policy_version: "2026-11-18a", at: 2 });
  assert.deepEqual(store.getVerifyProgress("cid-1").processed_keys, ["new-valid-key"]);
  // 同版本内仍然取并集
  store.putVerifyProgress("cid-1", { processed_keys: ["new-valid-key", "next"], policy_version: "2026-11-18a", at: 3 });
  assert.deepEqual(store.getVerifyProgress("cid-1").processed_keys, ["new-valid-key", "next"]);
});

test("pending 按 key 去重覆盖并保位，上限 20 丢最早的", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { pending: [pendingEntry(0), pendingEntry(1), pendingEntry(2)], at: 1 });

  // 同 key 只覆盖内容，位置不变
  store.putVerifyProgress("cid-1", { pending: [pendingEntry(1, { quote: "改过的原话", reason: "改过", at: 9999 })], at: 2 });
  let pending = store.getVerifyProgress("cid-1").pending;
  assert.deepEqual(pending.map((entry) => entry.key), ["claim-0", "claim-1", "claim-2"]);
  assert.equal(pending[1].quote, "改过的原话");
  assert.equal(pending[1].at, 9999);

  // 20 条上限：写满后继续追加，最早的最先丢
  store.putVerifyProgress("cid-1", { pending: Array.from({ length: 25 }, (_, index) => pendingEntry(10 + index)), at: 3 });
  pending = store.getVerifyProgress("cid-1").pending;
  assert.equal(pending.length, 20);
  assert.equal(pending[0].key, "claim-15");
  assert.equal(pending.at(-1).key, "claim-34");

  // 只有 key 的条目也算合法待办，缺省字段补 null
  store.putVerifyProgress("cid-2", { pending: [{ key: "only-key" }], at: 4 });
  assert.deepEqual(store.getVerifyProgress("cid-2").pending, [{ key: "only-key", quote: null, reason: null, at: null }]);
  // 没有 key 的条目直接丢，不影响同批合法条目
  store.putVerifyProgress("cid-3", { pending: [{ quote: "无 key" }, pendingEntry(7)], at: 5 });
  assert.deepEqual(store.getVerifyProgress("cid-3").pending.map((entry) => entry.key), ["claim-7"]);
});

test("at 用调用方传入值，缺省填 0（不读系统时钟）", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a"] });
  assert.equal(store.getVerifyProgress("cid-1").updated_at, 0);
  store.putVerifyProgress("cid-1", { processed_keys: ["b"], at: 42 });
  assert.equal(store.getVerifyProgress("cid-1").updated_at, 42);
  // 再次不带 at 写入：按约定回落到 0，而不是保留旧值或读时钟
  store.putVerifyProgress("cid-1", { processed_keys: ["c"] });
  assert.equal(store.getVerifyProgress("cid-1").updated_at, 0);
  assert.deepEqual(store.getVerifyProgress("cid-1").processed_keys, ["a", "b", "c"]);
});

test("reset() 清空进度表，clearVerifyProgress() 可单独清空", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a"], at: 1 });
  store.putVerifyProgress("cid-2", { processed_keys: ["b"], at: 2 });

  assert.equal(store.clearVerifyProgress(), 2);
  assert.equal(store.getVerifyProgress("cid-1"), null);
  assert.equal(store.clearVerifyProgress(), 0);

  store.putVerifyProgress("cid-1", { processed_keys: ["a"], at: 3 });
  store.reset();
  assert.equal(store.getVerifyProgress("cid-1"), null);
});

test("payload 坏掉时 getVerifyProgress 返回 null，不抛异常（本测试固定这一选择）", (t) => {
  const { store, dir, close } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a"], at: 1 });
  close();

  const raw = new DatabaseSync(join(dir, "aiwatcher.db"));
  raw.prepare("UPDATE verify_progress SET payload = ? WHERE content_id = ?").run("不是 JSON", "cid-1");
  raw.close();

  const reopened = createStore({ file: join(dir, "aiwatcher.db") });
  t.after(() => reopened.close());
  assert.equal(reopened.getVerifyProgress("cid-1"), null);
  // 坏行不参与导出，也不抛异常
  assert.doesNotMatch(reopened.exportJSONL(), /verify_progress/);
  // 坏行还能被正常写入覆盖
  reopened.putVerifyProgress("cid-1", { processed_keys: ["b"], at: 5 });
  assert.deepEqual(reopened.getVerifyProgress("cid-1").processed_keys, ["b"]);
});

test("exportJSONL 每内容一行 verify_progress，字段与 getVerifyProgress 一致且可再读回", (t) => {
  const { store } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a", "b"], pending: [pendingEntry(1)], policy_version: "v1", at: 7 });
  store.putVerifyProgress("cid-2", { processed_keys: ["c"], at: 8 });

  const lines = store.exportJSONL().trim().split("\n").map((line) => JSON.parse(line));
  const exported = lines.filter((line) => line.type === "verify_progress");
  assert.equal(exported.length, 2);
  assert.deepEqual(Object.keys(exported[0]).sort(), ["content_id", "pending", "policy_version", "processed_keys", "type", "updated_at"]);
  assert.deepEqual({ ...exported[0], type: undefined }, { ...store.getVerifyProgress("cid-1"), type: undefined });

  // 把导出行按同样的形状写回另一个库，内容一致
  const { store: other } = openStore(t);
  for (const line of exported) other.putVerifyProgress(line.content_id, line);
  assert.deepEqual(other.getVerifyProgress("cid-1"), store.getVerifyProgress("cid-1"));
  assert.deepEqual(other.getVerifyProgress("cid-2"), store.getVerifyProgress("cid-2"));
});

// loadReplay 没有 export，这里用真实 CLI 走一遍 main.js 的 JSONL 分桶冒烟。
test("main.js 的 --replay --seed 能把导出的 verify_progress 行读回数据库", async (t) => {
  const { store, dir, close } = openStore(t);
  store.putVerifyProgress("cid-1", { processed_keys: ["a", "b"], pending: [pendingEntry(1)], policy_version: "v2", at: 1234 });
  store.putVerifyProgress("cid-2", { processed_keys: ["c"], at: 5678 });
  const jsonl = store.exportJSONL();
  close();

  const fixtures = join(dir, "progress.jsonl");
  writeFileSync(fixtures, jsonl, "utf8");

  const child = spawn(process.execPath, [MAIN, "--replay", "--seed", "--fixtures", fixtures, "--data-dir", dir], {
    cwd: ROOT,
    env: { ...process.env, SEARCH_PROVIDER: "none", DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const code = await new Promise((done) => child.on("close", done));
  assert.equal(code, 0, stderr);

  const reopened = createStore({ file: join(dir, "aiwatcher.db") });
  t.after(() => reopened.close());
  const first = reopened.getVerifyProgress("cid-1");
  assert.deepEqual(first.processed_keys, ["a", "b"]);
  assert.deepEqual(first.pending, [pendingEntry(1)]);
  assert.equal(first.policy_version, "v2");
  assert.equal(first.updated_at, 1234, "重放应保留导出行里的 updated_at");
  assert.deepEqual(reopened.getVerifyProgress("cid-2").processed_keys, ["c"]);
  // 没有多出坏行
  assert.doesNotMatch(stdout, /bad_lines=[1-9]/);
});