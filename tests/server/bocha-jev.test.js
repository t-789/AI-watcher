import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createBochaJev, DEFAULT_JEV_URL } from "../../src/server/search.js";
import { cleanup, tempDir } from "./_helpers.mjs";

const JEV_URL = "https://jev.example.test/v1/jev/systemone";

// 临时改环境变量，返回恢复函数（调用方用 t.after 恢复）。
function setEnv(key, value) {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  return () => {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  };
}

function okResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function recordingFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init, body: init?.body ? JSON.parse(init.body) : null });
    return handler(String(url), calls.length, init);
  };
  fn.calls = calls;
  return fn;
}

test("未配置或无 key：enabled=false，decide 返回 disabled 且不发请求", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({ answers: {} }));
  const configs = [undefined, async () => null, async () => ({ key: "" }), async () => ({ key: "   " })];
  for (const resolveConfig of configs) {
    const jev = createBochaJev({ resolveConfig, fetchImpl });
    await jev.refresh();
    assert.equal(jev.enabled, false);
    assert.deepEqual(
      await jev.decide({ state: { claim_entity: "甲" }, questions: { q: { type: "noul", instructions: "判断" } } }),
      { ok: false, reason: "disabled" },
    );
    assert.deepEqual(await jev.checkSameSubject({ claimEntity: "甲", proposition: "乙", sourceSubject: "丙", sourceTitle: "丁", quote: "戊" }), { ok: false, reason: "disabled" });
    assert.deepEqual(await jev.checkSemanticMatch({ claimText: "甲", proposition: "甲", sourceTitle: "丁", quote: "戊" }), { ok: false, reason: "disabled" });
  }
  assert.equal(fetchImpl.calls.length, 0, "未启用时绝不发请求");
});

test("resolveConfig 抛错按未配置处理，不向外抛", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({ answers: {} }));
  const jev = createBochaJev({
    resolveConfig: async () => { throw new Error("keychain locked"); },
    fetchImpl,
  });
  await jev.refresh();
  assert.equal(jev.enabled, false);
  assert.deepEqual(await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } }), { ok: false, reason: "disabled" });
  assert.equal(fetchImpl.calls.length, 0);
});

test("地址校验：仅 https 或回环 http，拒绝内嵌凭据、查询串与 hash，非法按未配置", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({ answers: {} }));
  const bad = [
    "http://jev.bocha.cn/v1/systemone",
    "https://user:pass@jev.bocha.cn/v1/systemone",
    "https://jev.bocha.cn/v1/systemone?x=1",
    "https://jev.bocha.cn/v1/systemone#frag",
    "ftp://jev.bocha.cn/v1/systemone",
    "not a url",
  ];
  for (const baseUrl of bad) {
    const jev = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl }), fetchImpl });
    await jev.refresh();
    assert.equal(jev.enabled, false, "应判为未配置：" + baseUrl);
  }
  const loopback = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: "http://127.0.0.1:8790/v1/jev/systemone" }), fetchImpl });
  await loopback.refresh();
  assert.equal(loopback.enabled, true, "回环地址上的 http 允许");
  assert.equal(fetchImpl.calls.length, 0);
});

test("BOCHA_JEV_ENABLED=0/false/no/off 强制停用（忽略大小写空白）", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  for (const value of ["0", "false", " FALSE ", "No", " off "]) {
    process.env.BOCHA_JEV_ENABLED = value;
    const fetchImpl = recordingFetch(() => okResponse({ answers: { same_subject: { noul: 1 } } }));
    const jev = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }), fetchImpl });
    await jev.refresh();
    assert.equal(jev.enabled, false, "值 " + JSON.stringify(value) + " 应强制停用");
    assert.deepEqual(await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } }), { ok: false, reason: "disabled" });
    assert.equal(fetchImpl.calls.length, 0);
  }
  // 其余值（如 1/true/空）按配置启用
  process.env.BOCHA_JEV_ENABLED = "1";
  const enabled = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }), fetchImpl: recordingFetch(() => okResponse({ answers: {} })) });
  await enabled.refresh();
  assert.equal(enabled.enabled, true);
});

test("baseUrl 省略时用默认 Jev 地址，BOCHA_JEV_BASE_URL 可覆盖", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  t.after(setEnv("BOCHA_JEV_BASE_URL", undefined));
  const fetchImpl = recordingFetch(() => okResponse({ answers: { q: { noul: 0.5 } } }));
  const jev = createBochaJev({ resolveConfig: async () => ({ key: "k" }), fetchImpl });
  await jev.refresh();
  assert.equal(jev.enabled, true);
  await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul", instructions: "x" } } });
  assert.equal(DEFAULT_JEV_URL, "https://jev.bocha.cn/v1/systemone");
  assert.equal(fetchImpl.calls[0].url, DEFAULT_JEV_URL);

  process.env.BOCHA_JEV_BASE_URL = "https://env.example.test/v1/jev/systemone";
  const jev2 = createBochaJev({ resolveConfig: async () => ({ key: "k" }), fetchImpl });
  await jev2.refresh();
  await jev2.decide({ state: { a: "2" }, questions: { q: { type: "noul", instructions: "x" } } });
  assert.equal(fetchImpl.calls[1].url, "https://env.example.test/v1/jev/systemone");
});

test("refresh 重新解析配置：配置移除后立即停用", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  let cfg = { key: "k", baseUrl: JEV_URL };
  const fetchImpl = recordingFetch(() => okResponse({ answers: { q: { noul: 0.5 } } }));
  const jev = createBochaJev({ resolveConfig: async () => cfg, fetchImpl });
  await jev.refresh();
  assert.equal(jev.enabled, true);
  cfg = null;
  await jev.refresh();
  assert.equal(jev.enabled, false);
  assert.deepEqual(await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } }), { ok: false, reason: "disabled" });
  assert.equal(fetchImpl.calls.length, 0);
});

test("创建后立即 decide：会等待首次配置解析，无需手动 refresh", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({ answers: { q: { noul: 0.5 } } }));
  const jev = createBochaJev({
    resolveConfig: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { key: "k", baseUrl: JEV_URL };
    },
    fetchImpl,
  });
  assert.equal(jev.enabled, false, "首次解析尚未完成时 enabled 为 false");
  const out = await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } });
  assert.equal(out.ok, true);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(jev.enabled, true);
});

test("decide：请求体与响应解析（answers/usage/model）", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({
    model: "bocha-jev-v1-custom",
    answers: { q1: { noul: 0.9 } },
    usage: { input_tokens: 135, output_tokens: 0 },
  }));
  const jev = createBochaJev({ resolveConfig: async () => ({ key: "jev-key", baseUrl: JEV_URL }), fetchImpl });
  await jev.refresh();
  const state = { claim_entity: "甲" };
  const questions = { q1: { type: "noul", instructions: "判断" } };
  const out = await jev.decide({ state, questions });
  assert.deepEqual(out, {
    ok: true,
    answers: { q1: { noul: 0.9 } },
    usage: { input_tokens: 135, output_tokens: 0 },
    model: "bocha-jev-v1-custom",
  });
  const call = fetchImpl.calls[0];
  assert.equal(call.url, JEV_URL);
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.redirect, "error");
  assert.equal(call.init.headers["content-type"], "application/json");
  assert.equal(call.init.headers.authorization, "Bearer jev-key");
  assert.deepEqual(call.body, { model: "bocha-jev-v1", state, questions });
  assert.ok(call.init.signal instanceof AbortSignal);
  // 响应缺少 model / usage 时使用默认值
  const jev2 = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: recordingFetch(() => okResponse({ answers: { q: { noul: 0.2 } } })),
  });
  await jev2.refresh();
  assert.deepEqual(await jev2.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } }), {
    ok: true,
    answers: { q: { noul: 0.2 } },
    usage: { input_tokens: 0, output_tokens: 0 },
    model: "bocha-jev-v1",
  });
});

test("失败降级：http_<status> / bad_response / network 均返回 ok:false 且不抛异常", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const cases = [
    { handler: () => okResponse({ error: "x" }, 500), reason: "http_500" },
    { handler: () => okResponse({ error: "x" }, 429), reason: "http_429" },
    { handler: () => okResponse({ answers: null }), reason: "bad_response" },
    { handler: () => okResponse({ answers: [] }), reason: "bad_response" },
    { handler: () => ({ ok: true, status: 200, json: async () => { throw new Error("bad json"); } }), reason: "bad_response" },
    { handler: () => { throw new Error("connect ECONNREFUSED"); }, reason: "network" },
  ];
  for (const item of cases) {
    const jev = createBochaJev({
      resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
      fetchImpl: recordingFetch(item.handler),
    });
    await jev.refresh();
    const out = await jev.decide({ state: { a: "1" }, questions: { q: { type: "noul" } } });
    assert.deepEqual(out, { ok: false, reason: item.reason });
  }
});

test("checkSameSubject：单 noul 问题、state 无 video_title、instructions 覆盖同音/代词/同族判否，解析 noul", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({
    model: "bocha-jev-v1",
    answers: { same_subject: { noul: 0.93 } },
    usage: { input_tokens: 180, output_tokens: 0 },
  }));
  const jev = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }), fetchImpl });
  await jev.refresh();
  const out = await jev.checkSameSubject({
    claimEntity: "梁杰才",
    proposition: "15岁女嫌犯已被释放",
    sourceSubject: "梁杰财",
    sourceTitle: "15岁女嫌犯获释",
    quote: "她已被释放",
    videoTitle: "视频标题不应进入请求",
  });
  assert.deepEqual(out, { ok: true, noul: 0.93 });
  assert.equal(fetchImpl.calls.length, 1);
  const body = fetchImpl.calls[0].body;
  assert.deepEqual(Object.keys(body).sort(), ["model", "questions", "state"]);
  assert.equal(body.model, "bocha-jev-v1");
  assert.deepEqual(Object.keys(body.state).sort(), ["claim_entity", "claim_proposition", "quote", "source_subject", "source_title"]);
  assert.equal(body.state.claim_entity, "梁杰才");
  assert.equal(body.state.claim_proposition, "15岁女嫌犯已被释放");
  assert.equal(body.state.source_subject, "梁杰财");
  assert.equal(body.state.source_title, "15岁女嫌犯获释");
  assert.equal(body.state.quote, "她已被释放");
  const text = JSON.stringify(body);
  assert.equal(text.includes("video_title"), false);
  assert.equal(text.includes("视频标题"), false);
  assert.deepEqual(Object.keys(body.questions), ["same_subject"]);
  const question = body.questions.same_subject;
  assert.equal(question.type, "noul");
  assert.equal(typeof question.instructions, "string");
  for (const keyword of ["同音", "代词", "同族", "iPhone 16", "iPhone 16 Pro", "不同人物", "不同机构", "不同事件", "不同日期", "false"]) {
    assert.ok(question.instructions.includes(keyword), "instructions 应包含：" + keyword);
  }
});

test("checkSemanticMatch：state 仅 claim_text/claim_proposition/source_title/quote，instructions 覆盖同义改写与否定判否", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const fetchImpl = recordingFetch(() => okResponse({
    answers: { semantic_match: { noul: 0.88 } },
    usage: { input_tokens: 150, output_tokens: 0 },
  }));
  const jev = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }), fetchImpl });
  await jev.refresh();
  const out = await jev.checkSemanticMatch({
    claimText: "嫌疑人已被释放",
    proposition: "嫌疑人已被释放",
    sourceTitle: "15岁女嫌犯获释",
    quote: "警方称嫌疑人获释",
    videoTitle: "视频标题不应进入请求",
  });
  assert.deepEqual(out, { ok: true, noul: 0.88 });
  assert.equal(fetchImpl.calls.length, 1);
  const body = fetchImpl.calls[0].body;
  assert.deepEqual(Object.keys(body.state).sort(), ["claim_proposition", "claim_text", "quote", "source_title"]);
  assert.equal(body.state.claim_text, "嫌疑人已被释放");
  assert.equal(body.state.claim_proposition, "嫌疑人已被释放");
  assert.equal(body.state.source_title, "15岁女嫌犯获释");
  assert.equal(body.state.quote, "警方称嫌疑人获释");
  const text = JSON.stringify(body);
  assert.equal(text.includes("video_title"), false);
  assert.equal(text.includes("视频标题"), false);
  assert.deepEqual(Object.keys(body.questions), ["semantic_match"]);
  const question = body.questions.semantic_match;
  assert.equal(question.type, "noul");
  assert.equal(typeof question.instructions, "string");
  for (const keyword of ["释放", "获释", "同义", "语序", "相反", "否定", "部分", "数值", "版本", "条件", "false"]) {
    assert.ok(question.instructions.includes(keyword), "instructions 应包含：" + keyword);
  }
});

test("noul 解析：仅接受 0..1 的有限数字，其余返回 bad_response", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const args = { claimEntity: "甲", proposition: "乙", sourceSubject: "丙", sourceTitle: "丁", quote: "戊" };
  const badValues = [1.01, -0.01, Number.NaN, "0.9", null, undefined, { value: 0.9 }];
  for (const value of badValues) {
    const answers = { same_subject: value === undefined ? {} : { noul: value } };
    const jev = createBochaJev({
      resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
      fetchImpl: recordingFetch(() => okResponse({ answers })),
    });
    await jev.refresh();
    assert.deepEqual(await jev.checkSameSubject(args), { ok: false, reason: "bad_response" }, "非法 noul：" + String(value));
  }
  for (const value of [0, 1]) {
    const jev = createBochaJev({
      resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
      fetchImpl: recordingFetch(() => okResponse({ answers: { same_subject: { noul: value } } })),
    });
    await jev.refresh();
    assert.deepEqual(await jev.checkSameSubject(args), { ok: true, noul: value });
  }
});

test("缓存：同请求第二次命中不发请求，跨实例复用持久化缓存，坏行跳过，失败不写缓存", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const dir = tempDir("jev-cache");
  t.after(() => cleanup(dir));
  const cachePath = join(dir, "jev-cache.jsonl");
  const state = { claim_entity: "甲" };
  const questions = { q: { type: "noul", instructions: "判断" } };
  const fetchImpl = recordingFetch(() => okResponse({
    answers: { q: { noul: 0.7 } },
    usage: { input_tokens: 120, output_tokens: 0 },
  }));
  const first = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl,
    cachePath,
    now: () => 1000,
  });
  await first.refresh();
  const a = await first.decide({ state, questions });
  assert.equal(a.ok, true);
  assert.equal(a.cached, undefined);
  assert.equal(a.usage.input_tokens, 120);
  const b = await first.decide({ state, questions });
  assert.deepEqual(b, {
    ok: true,
    answers: { q: { noul: 0.7 } },
    usage: { input_tokens: 0, output_tokens: 0 },
    model: "bocha-jev-v1",
    cached: true,
  });
  assert.equal(fetchImpl.calls.length, 1, "同一请求第二次必须命中缓存");

  // 缓存文件是 JSONL：一行 { k, at, answers }
  const lines = readFileSync(cachePath, "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const rec = JSON.parse(lines[0]);
  assert.match(rec.k, /^[0-9a-f]{40}$/);
  assert.equal(rec.at, 1000);
  assert.deepEqual(rec.answers, { q: { noul: 0.7 } });

  // 追加坏行后跨实例仍能复用有效行
  appendFileSync(cachePath, "not-json\n{\"k\":123}\n");
  const otherFetch = recordingFetch(() => { throw new Error("不应发请求"); });
  const second = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: otherFetch,
    cachePath,
  });
  await second.refresh();
  const c = await second.decide({ state, questions });
  assert.equal(c.ok, true);
  assert.equal(c.cached, true);
  assert.deepEqual(c.answers, { q: { noul: 0.7 } });
  assert.equal(otherFetch.calls.length, 0, "跨实例命中持久化缓存，不应发请求");

  // 失败结果绝不写缓存
  const failCache = join(dir, "fail-cache.jsonl");
  const failFetch = recordingFetch(() => okResponse({ error: "upstream" }, 500));
  const failing = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: failFetch,
    cachePath: failCache,
  });
  await failing.refresh();
  assert.deepEqual(await failing.decide({ state, questions }), { ok: false, reason: "http_500" });
  assert.equal(existsSync(failCache), false, "失败结果不写缓存文件");

  // 200 但缺少 answers 对象同样不入缓存
  const badFetch = recordingFetch(() => okResponse({ answers: null }));
  const bad = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: badFetch,
    cachePath: failCache,
  });
  await bad.refresh();
  assert.deepEqual(await bad.decide({ state, questions }), { ok: false, reason: "bad_response" });
  assert.equal(existsSync(failCache), false, "非法响应不写缓存文件");
  assert.equal(badFetch.calls.length, 1);
});

test("超时降级：fetch 挂起时按 timeoutMs 结束并返回 timeout", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const args = { state: { a: "1" }, questions: { q: { type: "noul" } } };

  // 响应 abort 的 fetch
  const cooperative = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason ?? new Error("aborted")), { once: true });
  });
  const jev = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: cooperative,
    timeoutMs: 30,
  });
  await jev.refresh();
  const started = Date.now();
  assert.deepEqual(await jev.decide(args), { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 1000, "应按短超时结束");

  // 完全不理会 signal 的 fetch 也必须按超时结束
  const hang = () => new Promise(() => {});
  const jev2 = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl: hang,
    timeoutMs: 30,
  });
  await jev2.refresh();
  assert.deepEqual(await jev2.decide(args), { ok: false, reason: "timeout" });
});

test("外部 signal 取消返回 cancelled，且不计入熔断失败", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  let mode = "hang";
  const fetchImpl = async (url, init) => {
    if (mode === "hang") {
      return new Promise((resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason ?? new Error("aborted")), { once: true });
      });
    }
    if (mode === "fail") throw new Error("connect ECONNREFUSED");
    return okResponse({ answers: { q: { noul: 0.4 } } });
  };
  const jev = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl,
    timeoutMs: 1000,
  });
  await jev.refresh();
  for (const seq of ["1", "2"]) {
    const controller = new AbortController();
    const pending = jev.decide({ state: { seq }, questions: { q: { type: "noul" } }, signal: controller.signal });
    controller.abort();
    assert.deepEqual(await pending, { ok: false, reason: "cancelled" });
  }
  // 两次取消后即使再失败一次，也不会因取消累计成熔断
  mode = "fail";
  assert.deepEqual(await jev.decide({ state: { seq: "3" }, questions: { q: { type: "noul" } } }), { ok: false, reason: "network" });
  assert.deepEqual(await jev.decide({ state: { seq: "4" }, questions: { q: { type: "noul" } } }), { ok: false, reason: "network" });
});

test("熔断：连续失败 2 次后第三次不发请求，冷却结束恢复，成功一次清零失败计数", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const clock = { now: 1000000 };
  const calls = [];
  let mode = "fail";
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (mode === "fail") throw new Error("connect ECONNREFUSED");
    return okResponse({ answers: { q: { noul: 0.6 } }, usage: { input_tokens: 10, output_tokens: 0 } });
  };
  const jev = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl,
    now: () => clock.now,
    circuitCooldownMs: 5000,
  });
  await jev.refresh();
  const ask = (seq) => jev.decide({ state: { seq: String(seq) }, questions: { q: { type: "noul" } } });

  assert.deepEqual(await ask(1), { ok: false, reason: "network" });
  assert.deepEqual(await ask(2), { ok: false, reason: "network" });
  assert.equal(calls.length, 2);
  assert.deepEqual(await ask(3), { ok: false, reason: "circuit_open" });
  assert.equal(calls.length, 2, "熔断期间不得发请求");
  clock.now += 4999;
  assert.deepEqual(await ask(4), { ok: false, reason: "circuit_open" });
  assert.equal(calls.length, 2);
  clock.now += 1; // 冷却结束
  mode = "ok";
  assert.equal((await ask(5)).ok, true);
  assert.equal(calls.length, 3, "冷却结束后恢复请求");

  // 成功一次清零失败计数：失败 → 成功 → 失败后仍可继续请求（不会被累计成 2 次）
  mode = "fail";
  assert.deepEqual(await ask(6), { ok: false, reason: "network" });
  mode = "ok";
  assert.equal((await ask(7)).ok, true);
  mode = "fail";
  assert.deepEqual(await ask(8), { ok: false, reason: "network" });
  assert.equal(calls.length, 6);
  assert.deepEqual(await ask(9), { ok: false, reason: "network" }, "若未清零，这里应为 circuit_open");
  assert.equal(calls.length, 7);
  // 新的连续两次失败再次熔断
  assert.deepEqual(await ask(10), { ok: false, reason: "circuit_open" });
  assert.equal(calls.length, 7);
});

test("熔断默认冷却 60000ms", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  const clock = { now: 5000000 };
  const calls = [];
  const fetchImpl = async () => {
    calls.push(1);
    throw new Error("connect ECONNREFUSED");
  };
  const jev = createBochaJev({
    resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }),
    fetchImpl,
    now: () => clock.now,
  });
  await jev.refresh();
  const ask = (seq) => jev.decide({ state: { seq: String(seq) }, questions: { q: { type: "noul" } } });
  assert.equal((await ask(1)).reason, "network");
  assert.equal((await ask(2)).reason, "network");
  assert.equal((await ask(3)).reason, "circuit_open");
  clock.now += 59999;
  assert.equal((await ask(4)).reason, "circuit_open");
  clock.now += 1;
  assert.equal((await ask(5)).reason, "network", "冷却结束应恢复请求");
  assert.equal(calls.length, 3);
});

test("非法 noul（null/越界/缺失）不写入缓存，修复后可重新请求", async (t) => {
  t.after(setEnv("BOCHA_JEV_ENABLED", undefined));
  let n = 0;
  const fetchImpl = recordingFetch(() => {
    n += 1;
    if (n === 1) return okResponse({ answers: { same_subject: { type: "noul", noul: null } } });
    if (n === 2) return okResponse({ answers: { same_subject: { type: "noul", noul: 1.5 } } });
    return okResponse({ answers: { same_subject: { type: "noul", noul: 0.91 } } });
  });
  let clock = 1_000_000;
  const jev = createBochaJev({ resolveConfig: async () => ({ key: "k", baseUrl: JEV_URL }), fetchImpl, now: () => clock });
  await jev.refresh();
  const ask = () => jev.checkSameSubject({ claimEntity: "甲", proposition: "乙", sourceSubject: "丙", sourceTitle: "丁", quote: "戊" });
  assert.deepEqual(await ask(), { ok: false, reason: "bad_response" });
  assert.deepEqual(await ask(), { ok: false, reason: "bad_response" });
  assert.equal(fetchImpl.calls.length, 2, "坏响应不得命中缓存");
  clock += 60001; // 两次失败进入短冷却；推进时钟后恢复
  assert.deepEqual(await ask(), { ok: true, noul: 0.91 });
  assert.equal(fetchImpl.calls.length, 3);
  assert.deepEqual(await ask(), { ok: true, noul: 0.91 });
  assert.equal(fetchImpl.calls.length, 3, "合法响应命中缓存后不再请求");
});
