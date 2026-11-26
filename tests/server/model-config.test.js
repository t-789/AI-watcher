// 模型端点/模型名由用户配置决定：每次外部请求前重新读配置，缓存按「端点 × 模型 × 规则版本」隔离。
// 这里只用注入的 fetch 桩与 resolveConfig 桩，不联网、不读写 data/。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAI, labelCacheKey } from "../../src/server/ai.js";
import { createSearch } from "../../src/server/search.js";
import { DEFAULT_MODEL_BASE_URL, DEFAULT_MODEL_NAME, modelConfigIdentity } from "../../src/server/model-endpoint.js";
import { cleanup, tempDir } from "./_helpers.mjs";

const ITEM = { content_id: "c1", title: "4090 显卡 AI 推理评测", desc: "跑大模型的参数实测", source_name: "数码UP", comments: ["up 主专业"], duration_s: 600 };

const sha1 = (text) => createHash("sha1").update(String(text)).digest("hex");
const scopedKey = (baseKey, identity) => sha1(baseKey + "|" + identity);
const identityOf = (baseUrl, model) => modelConfigIdentity({ base_url: baseUrl, model });

function labelPayload() {
  return { results: [{ i: 0, topics: [{ t: "tech", w: 1 }], summary: "显卡实测" }] };
}

function okResponse(payload) {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) };
}

function recordingFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function cacheLines(cachePath) {
  return readFileSync(cachePath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

// ① 请求发到用户配置的地址（含 /v1 前缀）② 用该次读到的 Key 做 Bearer ⑦ redirect: "error"
test("模型请求发到用户配置的地址（保留 /v1 前缀）并用这次读到的 Key 做 Bearer", async (t) => {
  const dir = tempDir("model-endpoint-ai");
  t.after(() => cleanup(dir));
  const fetchImpl = recordingFetch(() => okResponse(labelPayload()));
  const ai = createAI({
    resolveConfig: async () => ({ baseUrl: "https://llm.example.com/v1/", model: "qwen-max", key: "sk-live-config-1", version: 3 }),
    cachePath: join(dir, "ai-cache.jsonl"),
    fetchImpl,
  });

  const labels = await ai.label([ITEM]);
  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.equal(call.url, "https://llm.example.com/v1/chat/completions");
  assert.equal(call.init.headers.authorization, "Bearer sk-live-config-1");
  assert.equal(call.init.redirect, "error", "携带 Key 的请求禁止跟随重定向");
  assert.equal(JSON.parse(call.init.body).model, "qwen-max");
  assert.equal(labels[0].source, "ai");

  // 显示状态来自最近一次读取，且不含 Key
  assert.equal(ai.mode, "live");
  assert.equal(ai.model, "qwen-max");
  assert.equal(ai.endpoint, "https://llm.example.com/v1");
  const shown = await ai.refresh();
  assert.deepEqual(Object.keys(shown).sort(), ["endpoint", "mode", "model"]);
  assert.equal(JSON.stringify(shown).includes("sk-live-config-1"), false);
  assert.equal(JSON.stringify(labels).includes("sk-live-config-1"), false, "Key 不进返回值");
});

// ③ 两次调用之间换地址/模型：第二次用新配置，缓存键也不同
test("两次调用之间换了地址与模型：第二次按新配置请求，缓存键随身份变化", async (t) => {
  const dir = tempDir("model-switch-ai");
  t.after(() => cleanup(dir));
  const cachePath = join(dir, "ai-cache.jsonl");
  let config = { baseUrl: "https://a.example.com", model: "model-a", key: "sk-key-a", version: 1 };
  const fetchImpl = recordingFetch(() => okResponse(labelPayload()));
  const ai = createAI({ resolveConfig: async () => config, cachePath, fetchImpl });

  await ai.label([ITEM]);
  config = { baseUrl: "https://b.example.com/v1", model: "model-b", key: "sk-key-b", version: 2 };
  const second = await ai.label([ITEM]);

  assert.equal(fetchImpl.calls.length, 2, "换了端点与模型，旧缓存不许复用");
  assert.equal(fetchImpl.calls[1].url, "https://b.example.com/v1/chat/completions");
  assert.equal(fetchImpl.calls[1].init.headers.authorization, "Bearer sk-key-b");
  assert.equal(JSON.parse(fetchImpl.calls[1].init.body).model, "model-b");
  assert.equal(second[0].source, "ai");

  const lines = cacheLines(cachePath);
  assert.equal(lines.length, 2);
  const baseKey = labelCacheKey(ITEM);
  assert.equal(lines[0].k, scopedKey(baseKey, identityOf("https://a.example.com", "model-a")));
  assert.equal(lines[1].k, scopedKey(baseKey, identityOf("https://b.example.com/v1", "model-b")));
  assert.notEqual(lines[0].k, lines[1].k, "缓存键按端点×模型隔离");
  assert.equal(lines[0].model, "model-a", "缓存行记录实际使用的模型名");
  assert.equal(lines[1].model, "model-b");
  const raw = readFileSync(cachePath, "utf8");
  assert.equal(raw.includes("sk-key-a") || raw.includes("sk-key-b"), false, "缓存文件不得含明文 Key");
});

// ④ 配置为空 → 不发请求、降级、不写缓存
test("配置为空：不发请求，按既有方式降级关键词，且不写缓存", async (t) => {
  const dir = tempDir("model-empty-ai");
  t.after(() => cleanup(dir));
  const cachePath = join(dir, "ai-cache.jsonl");
  let calls = 0;
  const ai = createAI({ resolveConfig: async () => null, cachePath, fetchImpl: async () => { calls += 1; throw new Error("不该发请求"); } });

  const labels = await ai.label([ITEM]);
  assert.equal(calls, 0);
  assert.equal(ai.mode, "degraded");
  assert.equal(labels[0].source, "keywords");
  assert.equal(ai.stats().requests, 0);
  assert.throws(() => readFileSync(cachePath, "utf8"), "降级结果不写缓存");

  // 地址非法同样不发请求
  const bad = createAI({ resolveConfig: async () => ({ baseUrl: "http://remote.example.com", model: "m", key: "sk-bad", version: 1 }), cachePath: join(dir, "bad.jsonl"), fetchImpl: async () => { calls += 1; } });
  const out = await bad.label([ITEM]);
  assert.equal(calls, 0, "远程明文 http 视为非法地址：不发请求");
  assert.equal(out[0].source, "keywords");
  assert.equal(bad.mode, "degraded");
});

// ⑤ resolveConfig 抛错 → 降级不崩
test("读取配置抛错：按未配置处理，降级且不崩", async (t) => {
  const dir = tempDir("model-throw-ai");
  t.after(() => cleanup(dir));
  let calls = 0;
  const ai = createAI({
    resolveConfig: async () => { throw new Error("keyring unavailable"); },
    cachePath: join(dir, "ai-cache.jsonl"),
    fetchImpl: async () => { calls += 1; throw new Error("不该发请求"); },
  });
  const labels = await ai.label([ITEM]);
  assert.equal(calls, 0);
  assert.equal(ai.mode, "degraded");
  assert.equal(labels[0].source, "keywords");
  assert.equal((await ai.narrative({})).degraded, true);
});

// ⑥ refresh() 只刷新显示，不把 Key 留给后续请求
test("refresh() 只读一次用于显示：之后没有配置就不会拿旧 Key 发请求", async (t) => {
  const dir = tempDir("model-refresh-ai");
  t.after(() => cleanup(dir));
  let config = { baseUrl: "https://llm.example.com/v1", model: "m-display", key: "sk-refresh-only", version: 1 };
  let calls = 0;
  const ai = createAI({
    resolveConfig: async () => config,
    cachePath: join(dir, "ai-cache.jsonl"),
    fetchImpl: async () => { calls += 1; return okResponse(labelPayload()); },
  });

  const shown = await ai.refresh();
  assert.deepEqual(shown, { mode: "live", model: "m-display", endpoint: "https://llm.example.com/v1" });
  assert.equal(calls, 0, "refresh 只读配置，不发请求");

  config = null;
  const labels = await ai.label([ITEM]);
  assert.equal(calls, 0, "refresh 读到的 Key 不许留给后续请求");
  assert.equal(ai.mode, "degraded");
  assert.equal(labels[0].source, "keywords");
});

// ⑦ 重试的每一轮都重读配置：version 变了就按新配置重建这次请求
test("重试每一轮都重读配置：version 变了就换地址与 Key 重发", async (t) => {
  const dir = tempDir("model-retry-ai");
  t.after(() => cleanup(dir));
  let config = { baseUrl: "https://a.example.com", model: "model-old", key: "sk-old", version: 1 };
  const fetchImpl = recordingFetch((url, init, nth) => {
    if (nth === 1) {
      config = { baseUrl: "https://b.example.com/v1", model: "model-new", key: "sk-new", version: 2 };
      return { ok: false, status: 503, json: async () => ({}) };
    }
    return okResponse(labelPayload());
  });
  const ai = createAI({ resolveConfig: async () => config, cachePath: join(dir, "ai-cache.jsonl"), fetchImpl });

  const labels = await ai.label([ITEM]);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(fetchImpl.calls[0].url, "https://a.example.com/chat/completions");
  assert.equal(fetchImpl.calls[1].url, "https://b.example.com/v1/chat/completions", "旧尝试作废，按新配置重建");
  assert.equal(fetchImpl.calls[1].init.headers.authorization, "Bearer sk-new");
  assert.equal(JSON.parse(fetchImpl.calls[1].init.body).model, "model-new");
  assert.equal(labels[0].source, "ai");
  // 结果按实际用过的身份落缓存
  const lines = cacheLines(join(dir, "ai-cache.jsonl"));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].k, scopedKey(labelCacheKey(ITEM), identityOf("https://b.example.com/v1", "model-new")));
  assert.equal(lines[0].model, "model-new");
});

// 旧缓存行没有端点身份：只有「默认端点 + 默认模型」才可复用
test("旧缓存行（无端点身份）只在默认端点+默认模型时可复用，换端点即视为未命中", async (t) => {
  const dir = tempDir("model-legacy-cache");
  t.after(() => cleanup(dir));
  const cachePath = join(dir, "ai-cache.jsonl");
  const baseKey = labelCacheKey(ITEM);
  writeFileSync(cachePath, JSON.stringify({ k: baseKey, v: { topics: [{ t: "tech", w: 1 }], summary: "旧行" }, model: DEFAULT_MODEL_NAME, at: 1 }) + "\n");

  let calls = 0;
  const fetchImpl = async () => { calls += 1; return okResponse(labelPayload()); };

  const dflt = createAI({
    resolveConfig: async () => ({ baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME, key: "sk-default", version: 1 }),
    cachePath,
    fetchImpl,
  });
  const reused = await dflt.label([ITEM]);
  assert.equal(calls, 0, "默认端点+默认模型可复用旧行");
  assert.equal(reused[0].source, "cache");
  assert.equal(reused[0].summary, "旧行");

  const custom = createAI({
    resolveConfig: async () => ({ baseUrl: "https://llm.example.com/v1", model: DEFAULT_MODEL_NAME, key: "sk-custom", version: 1 }),
    cachePath,
    fetchImpl,
  });
  const recomputed = await custom.label([ITEM]);
  assert.equal(calls, 1, "换了端点，旧行不算命中");
  assert.equal(recomputed[0].source, "ai");
});

// ⑧ 检索侧同口径：每次请求前读配置、Key 进 Bearer、读不到就 disabled
test("检索：每次请求前读配置，Key 来自该次读取；读不到就是 disabled", async (t) => {
  const dir = tempDir("model-config-search");
  t.after(() => cleanup(dir));
  let clock = 1_700_000_000_000;
  const clockOpts = { now: () => clock, sleep: async () => { clock += 1; } };
  let config = { key: "sk-search-1" };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ code: 200, data: { webPages: { value: [{ name: "小米电视 180Hz 评测", url: "https://www.ithome.com/1", summary: "原生 180Hz 刷新率" }] } } }),
    };
  };
  const search = createSearch({
    provider: "bocha",
    resolveConfig: async () => config,
    fetchImpl,
    cachePath: join(dir, "search-cache.jsonl"),
    dailyBudget: 5,
    ...clockOpts,
  });

  const out = await search.search("小米电视 180Hz");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.bocha.cn/v1/web-search");
  assert.equal(calls[0].init.headers.authorization, "Bearer sk-search-1");
  assert.equal(out.ok, true);
  assert.equal(search.mode, "live");
  assert.equal(search.status().mode, "live");
  assert.equal(JSON.stringify(out).includes("sk-search-1"), false, "Key 不进返回值");
  assert.equal(JSON.stringify(search.status()).includes("sk-search-1"), false, "status 不含 Key");

  config = { key: "sk-search-2" };
  await search.search("小米电视 180Hz 刷新率");
  assert.equal(calls[1].init.headers.authorization, "Bearer sk-search-2", "第二次用新读到的 Key");

  config = null;
  const denied = await search.search("小米电视 180Hz 面板");
  assert.equal(calls.length, 2, "没有 Key 不发请求");
  assert.equal(denied.ok, false);
  assert.equal(denied.notes.reason, "no_api_key");
  assert.equal(search.status().mode, "disabled", "status 的 mode 依据最近一次读取");

  const throwing = createSearch({ provider: "bocha", resolveConfig: async () => { throw new Error("keyring unavailable"); }, fetchImpl, ...clockOpts });
  const degraded = await throwing.search("小米电视 180Hz");
  assert.equal(degraded.ok, false);
  assert.equal(degraded.notes.reason, "no_api_key");
  assert.equal(throwing.mode, "disabled");
});

// 审核 P1：排队期请求不得沿用入队前那份配置（曾经整批都用 v1）。
test("排队中的请求在取得执行槽后重新读取配置：第三个请求用保存后的新 Key", async (t) => {
  const dir = tempDir("model-queue");
  t.after(() => cleanup(dir));
  let current = { version: 1, key: "sk-v1", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME };
  const release = [];
  const gate = new Promise((resolve) => release.push(resolve));
  let started = 0;
  const seen = [];
  const fetchImpl = async (url, init) => {
    started += 1;
    if (started <= 2) await gate; // 前两个请求占住两个并发槽
    seen.push(init.headers.authorization);
    return okResponse(labelPayload());
  };
  const ai = createAI({
    resolveConfig: async () => ({ ...current }),
    fetchImpl, perspectiveQueue: true, cachePath: join(dir, "ai-cache.jsonl"),
  });
  const item = (id) => ({ content_id: id, title: id + " 4090 显卡 AI 推理评测", desc: "参数实测", comments: [], duration_s: 600 });
  const first = ai.label([item("a")]);
  const second = ai.label([item("b")]);
  await new Promise((resolve) => setTimeout(resolve, 60));
  // 用户此时保存了新配置
  current = { version: 2, key: "sk-v2", baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME };
  const third = ai.label([item("c")]);
  await new Promise((resolve) => setTimeout(resolve, 60));
  for (const resolve of release) resolve();
  await Promise.all([first, second, third]);
  assert.deepEqual(seen, ["Bearer sk-v1", "Bearer sk-v1", "Bearer sk-v2"]);
});


// 审核 P2：在途请求的结果不能被后来的显示态改写模型名。
test("在途请求返回时仍标注这次实际使用的模型，而不是刷新后的显示态", async (t) => {
  const dir = tempDir("model-inflight");
  t.after(() => cleanup(dir));
  let current = { version: 1, key: "sk-v1", baseUrl: DEFAULT_MODEL_BASE_URL, model: "stub-model-1" };
  const release = [];
  const gate = new Promise((resolve) => release.push(resolve));
  let entered = 0;
  const fetchImpl = async () => {
    entered += 1;
    await gate;
    return okResponse({ topics: [{ t: "tech", w: 1 }] });
  };
  const ai = createAI({
    resolveConfig: async () => ({ ...current }),
    fetchImpl, cachePath: join(dir, "ai-cache.jsonl"),
  });
  const pending = ai.structureGoal({ text: "我想看显卡评测" });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(entered, 1);
  // 响应还没回来，用户切换了模型并刷新显示
  current = { version: 2, key: "sk-v2", baseUrl: DEFAULT_MODEL_BASE_URL, model: "stub-model-2" };
  await ai.refresh();
  for (const resolve of release) resolve();
  const result = await pending;
  assert.equal(result.degraded, false);
  assert.equal(result.model, "stub-model-1", "结果要标注这次请求实际用的模型");
});


// 审核 P2：自选模型的打标结果不能固定标成默认模型（新结果与缓存命中都要如实）。
test("打标结果标注实际使用的模型名，缓存命中沿用该行记录的模型", async (t) => {
  const dir = tempDir("model-label-attr");
  t.after(() => cleanup(dir));
  const cachePath = join(dir, "ai-cache.jsonl");
  const fetchImpl = async () => okResponse(labelPayload());
  const ai = createAI({
    resolveConfig: async () => ({ version: 1, key: "sk-custom", baseUrl: "https://llm.example.com/v1", model: "custom-a" }),
    fetchImpl, cachePath,
  });
  const first = await ai.label([ITEM]);
  assert.equal(first[0].source, "ai");
  assert.equal(first[0].model, "custom-a");
  const second = await ai.label([ITEM]);
  assert.equal(second[0].source, "cache");
  assert.equal(second[0].model, "custom-a", "缓存命中要报当初产出它的模型");
});


// 设置页「测试连接」：一次极短请求，模型严格回 {"ok":"OK"} 才算通。
test("测试连接：请求发到已保存的地址并带该 Key，失败按上游状态分类", async (t) => {
  const dir = tempDir("model-ping");
  t.after(() => cleanup(dir));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.authorization, body: init.body });
    return okResponse({ ok: "OK" });
  };
  const ai = createAI({
    resolveConfig: async () => ({ version: 1, key: "sk-ping", baseUrl: "https://llm.example.com/v1", model: "custom-a" }),
    fetchImpl,
  });
  const result = await ai.testConnection();
  assert.equal(result.ok, true);
  assert.equal(result.model, "custom-a");
  assert.equal(result.endpoint, "https://llm.example.com/v1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://llm.example.com/v1/chat/completions");
  assert.equal(calls[0].auth, "Bearer sk-ping");
  assert.match(calls[0].body, /custom-a/);
  assert.equal(typeof result.latency_ms, "number");

  const withFetch = (fetchImpl) => createAI({
    resolveConfig: async () => ({ version: 1, key: "sk", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m" }),
    fetchImpl,
  });
  const unauthorized = await withFetch(async () => ({ ok: false, status: 401, json: async () => ({}) })).testConnection();
  assert.deepEqual([unauthorized.ok, unauthorized.reason, unauthorized.status], [false, "auth_failed", 401]);
  const missing = await withFetch(async () => ({ ok: false, status: 404, json: async () => ({}) })).testConnection();
  assert.equal(missing.reason, "endpoint_not_found");
  const broken = await withFetch(async () => ({ ok: false, status: 503, json: async () => ({}) })).testConnection();
  assert.equal(broken.reason, "upstream_error");
  const offline = await withFetch(async () => { throw new TypeError("fetch failed"); }).testConnection();
  assert.equal(offline.reason, "network");
  const odd = await withFetch(async () => okResponse({ ok: "SURE" })).testConnection();
  assert.equal(odd.reason, "unexpected_output");

  const none = createAI({ resolveConfig: async () => null, fetchImpl: async () => { throw new Error("不该发请求"); } });
  assert.deepEqual([(await none.testConnection()).ok, (await none.testConnection()).reason], [false, "not_configured"]);
});


// 审核 P2：读取与真正发送之间换了配置时，回执必须报真正发出去的那一份。
test("测试连接：中途换了配置，回执报实际发送的端点与模型", async (t) => {
  const dir = tempDir("model-ping-switch");
  t.after(() => cleanup(dir));
  let reads = 0;
  const configA = { version: 1, key: "sk-a", baseUrl: "https://a.example.com/v1", model: "model-a" };
  const configB = { version: 2, key: "sk-b", baseUrl: "https://b.example.com/v1", model: "model-b" };
  const seen = [];
  const ai = createAI({
    // 第一次是构造时的预热，第二次是自检读取（A），第三次是真正发送（B）
    resolveConfig: async () => { reads += 1; return reads <= 2 ? { ...configA } : { ...configB }; },
    fetchImpl: async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return okResponse({ ok: "OK" }); },
    cachePath: join(dir, "ai-cache.jsonl"),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const result = await ai.testConnection();
  assert.equal(result.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://b.example.com/v1/chat/completions");
  assert.equal(seen[0].auth, "Bearer sk-b");
  assert.equal(result.model, "model-b", "不能报告 A 已通过");
  assert.equal(result.endpoint, "https://b.example.com/v1");
});


// 审核 P2：自检必须有覆盖"排队 + 发送"的总期限，且取消信号要真的打断在途请求。
test("测试连接：总期限覆盖排队与发送，超时收敛成 timeout 而不是让页面等到离线", async (t) => {
  const dir = tempDir("model-ping-deadline");
  t.after(() => cleanup(dir));
  let aborted = false;
  const ai = createAI({
    resolveConfig: async () => ({ version: 1, key: "sk", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m" }),
    // 永不应答，只在被 abort 时结束：模拟"模型迟迟不回"。
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => { aborted = true; const error = new Error("aborted"); error.name = "AbortError"; reject(error); }, { once: true });
    }),
    selfTestDeadlineMs: 40,
    cachePath: join(dir, "ai-cache.jsonl"),
  });
  const started = Date.now();
  const result = await ai.testConnection();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "timeout");
  assert.equal(aborted, true, "期限一到必须真的打断在途请求");
  assert.equal(Date.now() - started < 4000, true, "自检自己收敛，不能拖到扩展侧超时");
});

// 审核 P2：已保存但解不开时必须说"解不开"，不能报成"还没配置"。
test("测试连接：凭据锁定/不可用时如实回报原因", async (t) => {
  const dir = tempDir("model-ping-locked");
  t.after(() => cleanup(dir));
  const failing = (code) => createAI({
    resolveConfig: async () => { const error = new Error("x"); error.code = code; throw error; },
    fetchImpl: async () => { throw new Error("不该发请求"); },
    cachePath: join(dir, "ai-cache.jsonl"),
  });
  const locked = await failing("credentials_locked").testConnection();
  assert.deepEqual([locked.ok, locked.reason], [false, "credentials_locked"]);
  const unavailable = await failing("credentials_unavailable").testConnection();
  assert.equal(unavailable.reason, "credentials_unavailable");
  const none = await createAI({ resolveConfig: async () => null, fetchImpl: async () => { throw new Error("不该发请求"); } }).testConnection();
  assert.equal(none.reason, "not_configured");
});


// 审核 P2：期限从进入自检就算起，读钥匙串慢也会被同一条截止时间收住。
test("测试连接：凭据读取很慢时也按总期限收敛，不等它读完", async (t) => {
  const dir = tempDir("model-ping-slowread");
  t.after(() => cleanup(dir));
  let fetched = 0;
  const ai = createAI({
    resolveConfig: () => new Promise((resolve) => setTimeout(() => resolve({ version: 1, key: "sk", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m" }), 300)),
    fetchImpl: async () => { fetched += 1; return okResponse({ ok: "OK" }); },
    selfTestDeadlineMs: 40,
    cachePath: join(dir, "ai-cache.jsonl"),
  });
  const started = Date.now();
  const result = await ai.testConnection();
  assert.equal(result.reason, "timeout");
  assert.equal(fetched, 0, "期限已过就不该再发请求");
  assert.equal(Date.now() - started < 250, true, "不能等慢读取跑完才返回");
});

// 审核 P2：第二次读取失败（真正发送前）也必须报出原因，而不是 network。
test("测试连接：发送前读取配置失败时保留原因，不报成 network", async (t) => {
  const dir = tempDir("model-ping-secondread");
  t.after(() => cleanup(dir));
  let reads = 0;
  const ai = createAI({
    resolveConfig: async () => {
      reads += 1;
      if (reads >= 3) { const error = new Error("x"); error.code = "credentials_locked"; throw error; }
      return { version: 1, key: "sk", baseUrl: DEFAULT_MODEL_BASE_URL, model: "m" };
    },
    fetchImpl: async () => { throw new Error("不该发请求"); },
    cachePath: join(dir, "ai-cache.jsonl"),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const result = await ai.testConnection();
  assert.equal(result.reason, "credentials_locked");
});

