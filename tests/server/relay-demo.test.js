// 在线体验站（/demo）回归测试：输入解析、精选预置、Mock ASR、异步分析、缓存与限流熔断。
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { extractBvid, resolveBilibiliInput } from "../../relay/src/demo-input.js";
import { createDemoAsrManager } from "../../relay/src/demo-asr.js";
import { createDemoService } from "../../relay/src/demo-engine.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { cleanup, tempDir } from "./_helpers.mjs";

function baseRelayEnv(dataDir, extra = {}) {
  return {
    RELAY_PORT: "0",
    RELAY_DATA_DIR: dataDir,
    RELAY_INVITE_CODE: "test-invite",
    RELAY_ADMIN_USERNAME: "admin",
    RELAY_ADMIN_PASSWORD: "admin-password-123",
    LLM_PROVIDER: "deepseek",
    LLM_API_KEY: "sk-test-key",
    BOCHA_API_KEY: "sk-bocha-key",
    ...extra,
  };
}

function makeTonePcmBase64(seconds = 1, amplitude = 0.25, sampleRate = 16000) {
  const n = Math.max(1, Math.round(seconds * sampleRate));
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) {
    const val = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude;
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, val)) * 32767), i * 2);
  }
  return buf.toString("base64");
}

function makeSilencePcmBase64(seconds = 0.3, sampleRate = 16000) {
  return Buffer.alloc(Math.round(seconds * sampleRate) * 2).toString("base64");
}

function createFakeEngine() {
  const items = new Map();
  const segs = new Map();
  const calls = { verify: 0, perspectives: 0, roles: [] };
  return {
    available: true,
    calls,
    store: {
      upsertItem(item) { items.set(item.content_id, item); return item; },
      upsertSegments(id, list) { segs.set(id, list); return list.length; },
      setCoverage() {},
    },
    verifier: {
      async run(contentId) {
        calls.verify += 1;
        return { contentId };
      },
      peek(contentId) {
        return {
          status: "done",
          gate: { status: "eligible", reason: null },
          verifications: [
            {
              claim_text: `核验断言(${items.get(contentId)?.title ?? ""})`,
              claim_kind: "statistic",
              claim_t: 12,
              assessment: "strong_contradict",
              assessment_label: "错误",
              verdict: "contradicted",
              reason: "与官方公报数据不一致。",
              sources: [
                { title: "国家统计局公报", url: "https://www.stats.gov.cn/demo", site: "stats.gov.cn", tier: 1, stance: "contradict", quote: "示例引文" },
              ],
            },
          ],
        };
      },
    },
    perspectives: {
      start(contentId, opts = {}) {
        calls.perspectives += 1;
        if (opts.role_ids?.length) calls.roles.push(opts.role_ids[0]);
        return { contentId, status: "running" };
      },
      async wait() {},
      peek(contentId) {
        const lastRole = calls.roles.at(-1) || "research_methods";
        return {
          status: "done",
          event: { id: "e1", title: items.get(contentId)?.title || "事件标题" },
          overview: ["要点一", "要点二"],
          context: [{ summary: "补充背景一" }],
          references: [{ title: "参考报道", url: "https://example.org/ref", site: "example.org", tier: 2, snippet: "摘要" }],
          roles: [
            { id: "research_methods", title: "研究方法视角" },
            { id: "economics", title: "经济与成本视角" },
          ],
          recommended_role: "research_methods",
          last_role_id: lastRole,
          expert_cards: [{ role_id: lastRole, summary: `来自 ${lastRole} 的解读` }],
          expert_cache: { [lastRole]: { card: { role_id: lastRole, summary: `来自 ${lastRole} 的解读` } } },
        };
      },
    },
    close() {},
  };
}

test("demo-input: 解析纯 BV 号、完整链接、iframe 嵌入代码、短链与拦截 SSRF", async () => {
  assert.deepEqual(extractBvid("BV1SUhe6xEM2"), { kind: "bvid", bvid: "BV1SUhe6xEM2" });
  assert.deepEqual(
    extractBvid("https://www.bilibili.com/video/BV1Ke1tzXEVr/?spm_id_from=333.1007"),
    { kind: "bvid", bvid: "BV1Ke1tzXEVr" },
  );
  assert.deepEqual(
    extractBvid('<iframe src="//player.bilibili.com/player.html?isOutside=true&amp;aid=123&amp;bvid=BV1Ez4y1J7xu&amp;p=1"></iframe>'),
    { kind: "bvid", bvid: "BV1Ez4y1J7xu" },
  );
  assert.deepEqual(extractBvid("https://b23.tv/AbCd123"), { kind: "short_url", url: "https://b23.tv/AbCd123" });
  assert.equal(extractBvid("").kind, "invalid");
  assert.equal(extractBvid("https://evil.example.com/BV1SUhe6xEM2").kind, "invalid");

  // 短链正常跳转至 bilibili.com
  const okShort = await resolveBilibiliInput("https://b23.tv/Good123", async () => ({
    status: 302,
    headers: new Map([["location", "https://www.bilibili.com/video/BV1SUhe6xEM2?p=1"]]),
  }));
  assert.deepEqual(okShort, { ok: true, bvid: "BV1SUhe6xEM2" });

  // 短链跳转到非 B 站域名必须拦截
  const blockedShort = await resolveBilibiliInput("https://b23.tv/Evil123", async () => ({
    status: 302,
    headers: new Map([["location", "http://127.0.0.1:8080/internal?bvid=BV1SUhe6xEM2"]]),
  }));
  assert.equal(blockedShort.ok, false);
  assert.equal(blockedShort.code, "short_url_blocked");
});

test("/demo 页面路由与首页入口可用，且关闭时返回 404", async (t) => {
  const dir = tempDir("relay-demo-page");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const demo = createDemoService({ config, engineOverride: createFakeEngine(), fetchImpl: async () => { throw new Error("offline"); } });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const home = await callHandler(handler, "GET", "/");
  assert.equal(home.status, 200);
  assert.match(home.text, /href="\/demo"/);
  assert.match(home.text, /在线体验/);

  const page = await callHandler(handler, "GET", "/demo");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.text, /BV1SUhe6xEM2/);
  assert.match(page.text, /BV1Ke1tzXEVr/);
  assert.match(page.text, /BV1Ez4y1J7xu/);
  assert.match(page.text, /开启听声核验/);
  assert.match(page.text, /事实核验/);
  assert.match(page.text, /事件与视角/);

  // 校验页面内联脚本无任何 JS 语法错误（防止模板字符串转义破坏正则/语法）
  const scriptMatch = page.text.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "/demo 应包含内联交互脚本");
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1], { filename: "demo-inline.js" }));

  const head = await callHandler(handler, "HEAD", "/demo");
  assert.equal(head.status, 200);
  assert.equal(head.text, "");

  const disabledConfig = loadConfig(baseRelayEnv(dir, { RELAY_DEMO_ENABLED: "false" }));
  const disabledHandler = createRelayApp({ config: disabledConfig, db, rateLimiter: createRateLimiter(disabledConfig), failDelayMs: 0 });
  const offRes = await callHandler(disabledHandler, "GET", "/api/demo/presets");
  assert.equal(offRes.status, 404);
  assert.equal(offRes.body.error.code, "demo_disabled");
});

test("精选预置直通、元数据失败降级与异步分析/缓存/角色切换/IP与全局限流", async (t) => {
  const dir = tempDir("relay-demo-engine");
  t.after(() => cleanup(dir));

  const presetsPath = join(dir, "presets.json");
  writeFileSync(presetsPath, JSON.stringify({
    schema_version: 1,
    presets: [
      {
        bvid: "BV1SUhe6xEM2",
        label: "科普辟谣示例",
        tag: "含语音转写",
        title: "测试科普视频",
        author: "示例UP",
        desc: "简介内容",
        duration_s: 120,
        ready: true,
        transcript: [{ t: 1, t_end: 5, text: "这是一句示例转写。", source: "asr" }],
        verification: { status: "done", verifications: [{ claim_text: "示例断言", assessment: "strong_contradict", assessment_label: "错误", reason: "示例理由", sources: [] }] },
        perspectives: { status: "done", event: { id: "ev1", title: "示例事件" }, overview: ["概览一"], context: [], references: [], roles: [], expert_cards: [], expert_cache: {} },
      },
    ],
  }));

  const config = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_PRESETS_FILE: presetsPath,
    RELAY_DEMO_DAILY_IP_LIMIT: "2",
    RELAY_DEMO_DAILY_GLOBAL_LIMIT: "3",
  }));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const fakeEngine = createFakeEngine();
  const demo = createDemoService({
    config,
    engineOverride: fakeEngine,
    fetchImpl: async () => { throw new Error("network_blocked"); },
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  // 1. 命中预置示例，秒返回且不消耗配额
  const presetSession = await callHandler(handler, "POST", "/api/demo/session",
    { input: "BV1SUhe6xEM2" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(presetSession.status, 200);
  assert.equal(presetSession.body.preset.ready, true);
  assert.equal(presetSession.body.preset.verification.verifications[0].assessment_label, "错误");

  const presetAnalyze = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: presetSession.body.session_id },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(presetAnalyze.status, 200);
  assert.equal(presetAnalyze.body.job.preset, true);
  assert.equal(fakeEngine.calls.verify, 0);

  // 2. 任意 BV 号元数据获取失败时静默降级
  const s1 = await callHandler(handler, "POST", "/api/demo/session",
    { input: "https://www.bilibili.com/video/BV1Ke1tzXEVr" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(s1.status, 200);
  assert.equal(s1.body.bvid, "BV1Ke1tzXEVr");
  assert.equal(s1.body.meta.ok, false);

  // 3. 发起分析 -> 异步轮询完成
  const a1 = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: s1.body.session_id, title: "手填标题", manual_text: "据报道 2026 年某指标达到 99%。" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(a1.status, 200);
  const jobId = a1.body.job.job_id;
  await new Promise((r) => setTimeout(r, 30));
  const j1 = await callHandler(handler, "GET", `/api/demo/jobs/${jobId}`);
  assert.equal(j1.status, 200);
  assert.equal(j1.body.job.status, "done");
  assert.equal(j1.body.job.verification.verifications[0].assessment_label, "错误");
  assert.equal(fakeEngine.calls.verify, 1);

  // 4. 相同内容再次分析命中缓存，不重复消耗配额或调用引擎
  const a1Cached = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: s1.body.session_id, title: "手填标题", manual_text: "据报道 2026 年某指标达到 99%。" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(a1Cached.status, 200);
  assert.equal(a1Cached.body.job.cached, true);
  assert.equal(fakeEngine.calls.verify, 1);

  // 5. 切换视角消耗一次配额（同一 IP 第 2 次）
  const roleRes = await callHandler(handler, "POST", `/api/demo/jobs/${jobId}/role`,
    { role_id: "economics" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(roleRes.status, 200);
  await new Promise((r) => setTimeout(r, 30));
  const j1After = await callHandler(handler, "GET", `/api/demo/jobs/${jobId}`);
  assert.equal(j1After.body.job.perspectives.last_role_id, "economics");

  // 6. 同一 IP 第 3 次分析被单 IP 日上限拦截（limit=2）
  const aIpBlocked = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: s1.body.session_id, title: "另一个标题", manual_text: "完全不同的文本用于测试日限流。" },
    { "x-real-ip": "10.0.0.1" },
  );
  assert.equal(aIpBlocked.status, 429);
  assert.equal(aIpBlocked.body.error.code, "demo_ip_limit");

  // 7. 另一 IP 可用第 3 次全局额度，第 4 次触发全局熔断（global=3）
  const aIp2Ok = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: s1.body.session_id, title: "IP2测试1", manual_text: "测试全局预算一。" },
    { "x-real-ip": "10.0.0.2" },
  );
  assert.equal(aIp2Ok.status, 200);
  const aGlobalBlocked = await callHandler(handler, "POST", "/api/demo/analyze",
    { session_id: s1.body.session_id, title: "IP2测试2", manual_text: "测试全局预算二。" },
    { "x-real-ip": "10.0.0.2" },
  );
  assert.equal(aGlobalBlocked.status, 429);
  assert.equal(aGlobalBlocked.body.error.code, "demo_global_limit");
});

test("Mock ASR: 支持音频切片转写、并发上限拦截与单会话时长上限截断", async (t) => {
  const prevMock = process.env.AI_WATCHER_DEMO_ASR_MOCK;
  process.env.AI_WATCHER_DEMO_ASR_MOCK = "1";
  t.after(() => {
    if (prevMock === undefined) delete process.env.AI_WATCHER_DEMO_ASR_MOCK;
    else process.env.AI_WATCHER_DEMO_ASR_MOCK = prevMock;
  });

  const dir = tempDir("relay-demo-asr");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_ASR_MAX_CONCURRENT: "1",
    RELAY_DEMO_ASR_MAX_SECONDS: "30",
  }));
  const asr = createDemoAsrManager({ config });
  t.after(() => asr.close());

  assert.equal(asr.status().available, true);
  assert.equal(asr.status().mock, true);

  // 1. 音频切片（有声 + 静音触发句末）产出模拟转写句
  const chunk1 = await asr.processChunk({ sessionId: "s1", pcmBase64: makeTonePcmBase64(0.6) });
  assert.equal(chunk1.ok, true);
  const chunk2 = await asr.processChunk({ sessionId: "s1", pcmBase64: makeSilencePcmBase64(0.4) });
  assert.equal(chunk2.ok, true);
  assert.equal(chunk2.segments.length, 1);
  assert.match(chunk2.segments[0].text, /示例语句/);

  // 2. 并发上限=1 时第 2 个会话被拒绝
  const busy = await asr.processChunk({ sessionId: "s2", pcmBase64: makeTonePcmBase64(0.3) });
  assert.equal(busy.ok, false);
  assert.equal(busy.code, "asr_busy");

  // 3. stop 清理 s1 后，s2 可以进入并验证单会话时长上限截断
  const stopped = await asr.stopSession("s1");
  assert.equal(stopped.ok, true);

  const big1 = await asr.processChunk({ sessionId: "s2", pcmBase64: makeTonePcmBase64(11) });
  assert.equal(big1.ok, true);
  assert.equal(big1.limit_reached, false);
  const big2 = await asr.processChunk({ sessionId: "s2", pcmBase64: makeTonePcmBase64(11) });
  assert.equal(big2.ok, true);
  assert.equal(big2.limit_reached, false);
  const big3 = await asr.processChunk({ sessionId: "s2", pcmBase64: makeTonePcmBase64(10) });
  assert.equal(big3.ok, true);
  assert.equal(big3.limit_reached, true);
});

test("内置精选预置：三个演示视频均为 ready=true、含完整数据且绝不调用真实模型", async (t) => {
  const dir = tempDir("relay-demo-builtin-presets");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const fakeEngine = createFakeEngine();
  const demo = createDemoService({
    config,
    engineOverride: fakeEngine,
    fetchImpl: async () => { throw new Error("should_not_fetch_for_ready_preset"); },
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  for (const bvid of ["BV1SUhe6xEM2", "BV1Ke1tzXEVr", "BV1Ez4y1J7xu"]) {
    const s = await callHandler(handler, "POST", "/api/demo/session", { input: bvid }, { "x-real-ip": "10.0.0.9" });
    assert.equal(s.status, 200);
    assert.equal(s.body.preset.ready, true, `${bvid} 应为预置就绪状态`);
    assert.ok(s.body.preset.verification.verifications.length > 0, `${bvid} 应含预置核验结论`);
    // 即使携带 manual_text 触发 analyze，预置视频也不得调用真实模型引擎
    const a = await callHandler(
      handler,
      "POST",
      "/api/demo/analyze",
      { session_id: s.body.session_id, manual_text: "测试附加文本" },
      { "x-real-ip": "10.0.0.9" },
    );
    assert.equal(a.status, 200);
    assert.equal(a.body.job.preset, true);
  }
  assert.equal(fakeEngine.calls.verify, 0, "预置示例绝不调用核验模型");
  assert.equal(fakeEngine.calls.perspectives, 0, "预置示例绝不调用视角模型");

  // 确认 BV1SUhe6xEM2 的排序严格符合本体口径：可疑 -> 正确 -> 倾向正确 -> 待补证
  const sLin = await callHandler(handler, "POST", "/api/demo/session", { input: "BV1SUhe6xEM2" }, { "x-real-ip": "10.0.0.9" });
  const order = sLin.body.preset.verification.verifications.map((v) => v.assessment);
  const rank = { strong_contradict: 0, conflicting: 1, weak_contradict: 2, strong_support: 3, weak_support: 4, undetermined: 5 };
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(rank[order[i - 1]] <= rank[order[i]], `排序错位: ${order[i - 1]} 不应排在 ${order[i]} 之后`);
  }
  assert.equal(order[0], "strong_contradict");
  assert.equal(order[1], "strong_support");

  // 确认 BV1Ke1tzXEVr 的来源矛盾同时包含有效反驳与支持来源（且优先保留 fact_source.tier）
  const sBio = await callHandler(handler, "POST", "/api/demo/session", { input: "BV1Ke1tzXEVr" }, { "x-real-ip": "10.0.0.9" });
  const conflict = sBio.body.preset.verification.verifications.find((v) => v.assessment === "conflicting");
  assert.ok(conflict, "BV1Ke1tzXEVr 应包含来源矛盾断言");
  assert.ok(conflict.sources.some((s) => s.stance === "contradict" && s.fact_vote !== false), "来源矛盾应保留反驳来源");
  assert.ok(conflict.sources.some((s) => s.stance === "support" && s.fact_vote !== false), "来源矛盾应保留支持来源");
});
