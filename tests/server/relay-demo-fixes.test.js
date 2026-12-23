// /demo 在线体验页审查修复回归测试（不修改既有 tests/server/relay-demo.test.js）。
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { createDemoService, pruneDemoEngineDb } from "../../relay/src/demo-engine.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
import { LIMITS } from "../../src/features/perspectives/config.js";
import { createStore } from "../../src/server/store.js";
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

function makeContractFakeEngine(hooks = {}) {
  const items = new Map();
  const calls = {
    upsertItems: [],
    perspStarts: [],
    verifyRuns: 0,
  };
  return {
    available: true,
    calls,
    store: {
      upsertItem(item) {
        calls.upsertItems.push(item);
        items.set(item.content_id, item);
        return item;
      },
      upsertSegments() { return 0; },
      setCoverage() {},
    },
    verifier: {
      async run(contentId) {
        calls.verifyRuns += 1;
        if (hooks.onVerifyRun) await hooks.onVerifyRun(contentId);
        return { contentId };
      },
      peek(contentId) {
        return {
          status: "done",
          deferred: [{ reason: "common_knowledge", text: "常识句" }],
          verifications: [
            {
              claim_text: `断言(${items.get(contentId)?.title ?? ""})`,
              claim_kind: "statistic",
              claim_t: 5,
              assessment: "strong_contradict",
              assessment_label: "错误",
              verdict: "contradicted",
              reason: "与官方公报数据不一致。",
              parts: [{ year: 2025, assessment: "strong_contradict", assessment_label: "错误", sources: [] }],
              homophone_correction: { original: "原音错词", corrected: "正确词汇" },
              query_corrections: [{ kind: "homophone", original: "甲", corrected: "乙", verified: true }],
              sources: [
                { title: "官方公报", url: "https://www.stats.gov.cn/demo", site: "stats.gov.cn", tier: 1, stance: "contradict", quote: "引文" },
              ],
            },
          ],
        };
      },
    },
    perspectives: {
      start(contentId, opts = {}) {
        calls.perspStarts.push({ contentId, opts });
        if (hooks.onPerspStart) return hooks.onPerspStart(contentId, opts);
        return { contentId, status: "running" };
      },
      async wait(contentId) {
        if (hooks.onPerspWait) await hooks.onPerspWait(contentId);
      },
      peek(contentId) {
        const lastOpts = calls.perspStarts.at(-1)?.opts ?? {};
        const roleId = lastOpts.role_ids?.[0] || "research_methods";
        return {
          run_id: `run-${contentId}`,
          status: "done",
          core_status: "done",
          expert_status: "done",
          expert_failure_kind: null,
          event: { id: "e1", title: items.get(contentId)?.title || "事件标题" },
          overview: [{ text: "综述段落", evidence: [{ source_id: "s1", quote: "引文" }] }],
          context: [{ summary: "背景" }],
          evidence: [{ source_id: "s1", title: "来源一", url: "https://example.org/s1", site: "example.org", tier: 2, snippet: "摘要" }],
          references: [{ source_id: "s1", title: "来源一", url: "https://example.org/s1", site: "example.org", tier: 2, snippet: "摘要" }],
          viewpoints: [{ speaker: "研究机构", relation: "conditional_support", quote: "条件观点", source_id: "s1" }],
          viewpoint_status: "complete",
          related_picks: [{ title: "相关", url: "https://www.bilibili.com/video/BV1xx411c7mD" }],
          checked_at: 1700000000000,
          roles: [
            { id: "research_methods", title: "研究方法视角" },
            { id: "economics", title: "经济与成本视角" },
          ],
          role_ids: [roleId],
          recommended_role: "research_methods",
          expert_cards: [{ role_id: roleId, focus: "核心关注", evaluation: { text: `${roleId} 解读` } }],
          expert_cache: { [roleId]: { card: { role_id: roleId, focus: "核心关注", evaluation: { text: `${roleId} 解读` } } } },
        };
      },
    },
    close() {},
  };
}

test("配置校验：默认 RPM=20、并发默认=5 且上限锁死为 5", (t) => {
  const dir = tempDir("relay-demo-config");
  t.after(() => cleanup(dir));

  const defaults = loadConfig(baseRelayEnv(dir));
  assert.equal(defaults.demoIpRpm, 20);
  assert.equal(defaults.demoMaxConcurrentJobs, 5);

  const custom = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_IP_RPM: "35",
    RELAY_DEMO_MAX_CONCURRENT_JOBS: "3",
  }));
  assert.equal(custom.demoIpRpm, 35);
  assert.equal(custom.demoMaxConcurrentJobs, 3);

  assert.throws(
    () => loadConfig(baseRelayEnv(dir, { RELAY_DEMO_MAX_CONCURRENT_JOBS: "6" })),
    /RELAY_DEMO_MAX_CONCURRENT_JOBS/,
  );
});

test("参数契约：with_expert:true、scope:experts+run_id、upsertItem desc 及非法角色不扣配额", async (t) => {
  const dir = tempDir("relay-demo-contract");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_DAILY_IP_LIMIT: "5",
    RELAY_DEMO_DAILY_GLOBAL_LIMIT: "50",
  }));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const eng = makeContractFakeEngine();
  const demo = createDemoService({
    config,
    engineOverride: eng,
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const s = await callHandler(handler, "POST", "/api/demo/session", {
    input: "BV1Abcdefg12",
    title: "契约测试",
    desc: "视频公开简介正文",
  }, { "x-real-ip": "10.0.1.1" });
  assert.equal(s.status, 200);

  const a = await callHandler(handler, "POST", "/api/demo/analyze", {
    session_id: s.body.session_id,
    manual_text: "据报道 2025 年某数据增长了 50%。",
  }, { "x-real-ip": "10.0.1.1" });
  assert.equal(a.status, 200);
  const jobId = a.body.job.job_id;
  await new Promise((r) => setTimeout(r, 40));

  // upsertItem 必须写入 desc 与 canonical_key，不再使用无效的 desc_text。
  assert.equal(eng.calls.upsertItems[0].desc, "视频公开简介正文");
  assert.equal(eng.calls.upsertItems[0].canonical_key, "BV1Abcdefg12");
  assert.equal("desc_text" in eng.calls.upsertItems[0], false);

  // 首次分析必须携带 with_expert: true。
  assert.equal(eng.calls.perspStarts[0].opts.scope, "core");
  assert.equal(eng.calls.perspStarts[0].opts.with_expert, true);

  const j1 = await callHandler(handler, "GET", `/api/demo/jobs/${jobId}`);
  assert.equal(j1.body.job.verification.deferred.length, 1);
  assert.equal(j1.body.job.verification.verifications[0].parts.length, 1);
  assert.deepEqual(j1.body.job.verification.verifications[0].homophone_correction, { original: "原音错词", corrected: "正确词汇" });
  assert.equal(j1.body.job.verification.verifications[0].query_corrections.length, 1);
  assert.equal(j1.body.job.perspectives.run_id, `run-demo:BV1Abcdefg12:${eng.calls.upsertItems[0].content_id.split(":").pop()}`);
  assert.equal(j1.body.job.perspectives.viewpoints.length, 1);
  assert.equal(j1.body.job.perspectives.related_picks.length, 1);
  assert.equal(j1.body.job.perspectives.expert_cards.length, 1);

  // 非法角色返回 400 且不扣减配额。
  const badRole = await callHandler(handler, "POST", `/api/demo/jobs/${jobId}/role`, {
    role_id: "invalid_nonexistent_role",
  }, { "x-real-ip": "10.0.1.1" });
  assert.equal(badRole.status, 400);
  assert.equal(badRole.body.error.code, "invalid_role");

  // 合法切换角色必须传入复数 scope: "experts" + run_id + role_ids。
  const okRole = await callHandler(handler, "POST", `/api/demo/jobs/${jobId}/role`, {
    role_id: "economics",
  }, { "x-real-ip": "10.0.1.1" });
  assert.equal(okRole.status, 200);
  // 此前仅消耗了 1 次（首次分析）+ 本次 1 次（切换视角）= 2 次，剩余 3 次（证明非法角色未扣配额）。
  assert.equal(okRole.body.quota.ip_remaining, 3);
  await new Promise((r) => setTimeout(r, 40));

  const switchCall = eng.calls.perspStarts[1];
  assert.equal(switchCall.opts.scope, "experts");
  assert.equal(switchCall.opts.role_ids[0], "economics");
  assert.equal(switchCall.opts.run_id, j1.body.job.perspectives.run_id);

  // 再切回首次缓存的 research_methods 零消耗命中缓存。
  const j2 = await callHandler(handler, "GET", `/api/demo/jobs/${jobId}`);
  assert.ok(j2.body.job.perspectives.expert_cache.research_methods);
  assert.ok(j2.body.job.perspectives.expert_cache.economics);
  const backRes = await callHandler(handler, "POST", `/api/demo/jobs/${jobId}/role`, {
    role_id: "research_methods",
  }, { "x-real-ip": "10.0.1.1" });
  assert.equal(backRes.status, 200);
  assert.equal(backRes.body.cached, true);
  assert.equal(eng.calls.perspStarts.length, 2);
});

test("并发队列：同时发起 7 个任务时最大并行 <= 5，超出进入 queued 后全部完成", async (t) => {
  const dir = tempDir("relay-demo-queue");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_IP_RPM: "20",
    RELAY_DEMO_MAX_CONCURRENT_JOBS: "5",
    RELAY_DEMO_DAILY_IP_LIMIT: "20",
    RELAY_DEMO_DAILY_GLOBAL_LIMIT: "100",
  }));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());

  let inFlight = 0;
  let maxInFlight = 0;
  const resolvers = [];
  const eng = makeContractFakeEngine({
    async onVerifyRun() {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => { resolvers.push(resolve); });
      inFlight -= 1;
    },
  });

  const demo = createDemoService({
    config,
    engineOverride: eng,
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const s = await callHandler(handler, "POST", "/api/demo/session", { input: "BV1QueueTst1" }, { "x-real-ip": "10.0.2.1" });
  assert.equal(s.status, 200);
  const jobIds = [];
  for (let i = 0; i < 7; i += 1) {
    const res = await callHandler(handler, "POST", "/api/demo/analyze", {
      session_id: s.body.session_id,
      manual_text: `第 ${i} 条独立测试文稿，用于验证排队并发。`,
    }, { "x-real-ip": "10.0.2.1" });
    assert.equal(res.status, 200);
    jobIds.push(res.body.job.job_id);
  }

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(maxInFlight, 5, "同时运行的任务数必须严格不超过 5");

  const j6 = await callHandler(handler, "GET", `/api/demo/jobs/${jobIds[5]}`);
  const j7 = await callHandler(handler, "GET", `/api/demo/jobs/${jobIds[6]}`);
  assert.equal(j6.body.job.stage, "queued");
  assert.equal(j6.body.job.queue_position, 1);
  assert.equal(j7.body.job.stage, "queued");
  assert.equal(j7.body.job.queue_position, 2);

  // 逐批放行直到全部结束
  for (let round = 0; round < 3; round += 1) {
    while (resolvers.length) resolvers.shift()();
    await new Promise((r) => setTimeout(r, 40));
  }

  assert.equal(maxInFlight, 5);
  for (const id of jobIds) {
    const j = await callHandler(handler, "GET", `/api/demo/jobs/${id}`);
    assert.equal(j.body.job.status, "done");
  }
});

test("perspectives 引擎并发默认值保持 2，显式传 maxConcurrent:5 允许 5 并发", async () => {
  assert.equal(LIMITS.maxConcurrent, 2);

  function setupPersp(limits = {}) {
    const store = createStore({ file: ":memory:" });
    for (let i = 0; i < 6; i += 1) {
      store.upsertItem({ content_id: `c${i}`, title: `标题 ${i}`, desc: "简介", url: `https://www.bilibili.com/video/BV100000000${i}` });
      store.upsertSegments(`c${i}`, [{ t: 1, t_end: 5, text: "这是一段用来测试并发上限的字幕内容。", source: "cc" }]);
    }
    const ai = {
      mode: "live",
      model: "test",
      async perspective() {
        await new Promise((r) => setTimeout(r, 60));
        return { degraded: false, value: { events: [], claims: [], reason: "no_event" } };
      },
    };
    const search = { mode: "disabled", async search() { return { ok: false, results: [] }; } };
    return { store, svc: createPerspectives({ store, ai, search, limits }) };
  }

  const def = setupPersp();
  try {
    def.svc.start("c0");
    def.svc.start("c1");
    assert.throws(() => def.svc.start("c2"), /busy/);
  } finally {
    def.svc.reset();
    def.store.close();
  }

  const five = setupPersp({ maxConcurrent: 5 });
  try {
    for (let i = 0; i < 5; i += 1) {
      const rec = five.svc.start(`c${i}`);
      assert.equal(rec.status, "running");
    }
    assert.throws(() => five.svc.start("c5"), /busy/);
  } finally {
    five.svc.reset();
    five.store.close();
  }
});

test("单 IP 频率限流：默认 RPM=20，第 21 次返回 429 demo_rate_limited", async (t) => {
  const dir = tempDir("relay-demo-rpm");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir, {
    RELAY_DEMO_DAILY_IP_LIMIT: "50",
    RELAY_DEMO_DAILY_GLOBAL_LIMIT: "200",
  }));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const demo = createDemoService({
    config,
    engineOverride: makeContractFakeEngine(),
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const s = await callHandler(handler, "POST", "/api/demo/session", { input: "BV1RpmLimt01" }, { "x-real-ip": "10.0.3.1" });
  assert.equal(s.status, 200);
  for (let i = 0; i < 20; i += 1) {
    const res = await callHandler(handler, "POST", "/api/demo/analyze", {
      session_id: s.body.session_id,
      manual_text: `RPM 测试文本编号 ${i}。`,
    }, { "x-real-ip": "10.0.3.1" });
    assert.equal(res.status, 200, `第 ${i + 1} 次应放行`);
  }
  const blocked = await callHandler(handler, "POST", "/api/demo/analyze", {
    session_id: s.body.session_id,
    manual_text: "RPM 第 21 次测试文本。",
  }, { "x-real-ip": "10.0.3.1" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "demo_rate_limited");
});

test("两阶段异常隔离：perspectives 失败保留 verification 且不写缓存；全失败返回 error", async (t) => {
  const dir = tempDir("relay-demo-isolation");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir, { RELAY_DEMO_DAILY_IP_LIMIT: "10" }));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());

  let failVerify = false;
  let failPersp = true;
  const eng = makeContractFakeEngine({
    async onVerifyRun() {
      if (failVerify) throw new Error("verify_boom");
    },
    onPerspStart() {
      if (failPersp) throw new Error("persp_boom");
      return { status: "running" };
    },
  });
  const demo = createDemoService({
    config,
    engineOverride: eng,
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const s = await callHandler(handler, "POST", "/api/demo/session", { input: "BV1Isolate01" }, { "x-real-ip": "10.0.4.1" });
  const a1 = await callHandler(handler, "POST", "/api/demo/analyze", {
    session_id: s.body.session_id,
    manual_text: "部分失败隔离测试文稿。",
  }, { "x-real-ip": "10.0.4.1" });
  await new Promise((r) => setTimeout(r, 40));

  const j1 = await callHandler(handler, "GET", `/api/demo/jobs/${a1.body.job.job_id}`);
  assert.equal(j1.body.job.status, "done");
  assert.ok(j1.body.job.verification, "perspectives 失败时必须保留 verification");
  assert.ok(j1.body.job.partial_error, "应给出 partial_error 提示");

  // 再次提交相同文本不应命中失败缓存
  failPersp = false;
  const a2 = await callHandler(handler, "POST", "/api/demo/analyze", {
    session_id: s.body.session_id,
    manual_text: "部分失败隔离测试文稿。",
  }, { "x-real-ip": "10.0.4.1" });
  assert.equal(a2.body.job.cached, false);

  // 两阶段全失败时必须置为 error
  failVerify = true;
  failPersp = true;
  const a3 = await callHandler(handler, "POST", "/api/demo/analyze", {
    session_id: s.body.session_id,
    manual_text: "双阶段全失败测试文稿。",
  }, { "x-real-ip": "10.0.4.1" });
  await new Promise((r) => setTimeout(r, 40));
  const j3 = await callHandler(handler, "GET", `/api/demo/jobs/${a3.body.job.job_id}`);
  assert.equal(j3.body.job.status, "error");
  assert.equal(j3.body.job.verification, null);
  assert.ok(j3.body.job.error);
});

test("引擎初始化失败冷却 30 秒后允许重试恢复", async (t) => {
  const dir = tempDir("relay-demo-retry");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir));
  let clock = 1_700_000_000_000;
  let attempts = 0;
  const demo = createDemoService({
    config,
    now: () => clock,
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
    engineFactory: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("transient_init_failure");
      return makeContractFakeEngine();
    },
  });
  t.after(() => demo.close());

  const s = await demo.createSession({ input: "BV1RetryInt1", ip: "10.0.5.1" });
  assert.equal(s.ok, true);
  const r1 = await demo.startAnalyze({ sessionId: s.session_id, ip: "10.0.5.1", manualText: "测试一。" });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, "engine_unavailable");
  assert.equal(attempts, 1);

  // 冷却期内不重复触发初始化
  clock += 10_000;
  const r2 = await demo.startAnalyze({ sessionId: s.session_id, ip: "10.0.5.1", manualText: "测试二。" });
  assert.equal(r2.ok, false);
  assert.equal(attempts, 1);

  // 超过 30 秒冷却期后自动重试并成功
  clock += 25_000;
  const r3 = await demo.startAnalyze({ sessionId: s.session_id, ip: "10.0.5.1", manualText: "测试三。" });
  assert.equal(r3.ok, true);
  assert.equal(attempts, 2);
});

test("pruneDemoEngineDb 清理超 7 天且非活跃的 demo:* 记录", (t) => {
  const dir = tempDir("relay-demo-prune");
  t.after(() => cleanup(dir));
  const dbPath = join(dir, "demo-engine.db");
  const store = createStore({ file: dbPath, profileId: "demo" });
  const base = 1_700_000_000_000;
  const oldTs = base - 8 * 86400_000;
  const freshTs = base - 2 * 86400_000;

  store.upsertItem({ content_id: "demo:old:1", title: "过期", fetched_at: oldTs });
  store.upsertSegments("demo:old:1", [{ t: 1, t_end: 3, text: "旧字幕", source: "cc" }]);
  store.upsertItem({ content_id: "demo:active:1", title: "活跃", fetched_at: oldTs });
  store.upsertItem({ content_id: "demo:fresh:1", title: "新记录", fetched_at: freshTs });
  store.close();

  const deleted = pruneDemoEngineDb(dbPath, base - 7 * 86400_000, new Set(["demo:active:1"]));
  assert.equal(deleted, 1);

  const check = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const ids = check.prepare("SELECT content_id FROM items ORDER BY content_id").all().map((r) => r.content_id);
    assert.deepEqual(ids, ["demo:active:1", "demo:fresh:1"]);
    const segCount = check.prepare("SELECT COUNT(*) AS n FROM transcript_segments WHERE content_id = 'demo:old:1'").get().n;
    assert.equal(segCount, 0);
  } finally {
    check.close();
  }
});

test("/demo HTML 视觉与文案对齐校验（无磨砂/无白底加载卡/徽标配色正确/脚本语法合法）", async (t) => {
  const dir = tempDir("relay-demo-html");
  t.after(() => cleanup(dir));
  const config = loadConfig(baseRelayEnv(dir));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  const demo = createDemoService({
    config,
    engineOverride: makeContractFakeEngine(),
    fetchImpl: async () => { throw new Error("offline"); },
    memoryStore: true,
  });
  t.after(() => demo.close());
  const handler = createRelayApp({ config, db, rateLimiter: createRateLimiter(config), demo, failDelayMs: 0 });

  const page = await callHandler(handler, "GET", "/demo");
  assert.equal(page.status, 200);
  // 验证 /demo 专属卡片（.demo-hero-bar / .demo-cta-bar）已去掉磨砂玻璃，而非全局共享官网样式。
  const heroBarBlock = page.text.match(/\.demo-hero-bar\s*\{[^}]*\}/)?.[0] || "";
  const ctaBarBlock = page.text.match(/\.demo-cta-bar\s*\{[^}]*\}/)?.[0] || "";
  assert.ok(heroBarBlock && ctaBarBlock);
  assert.doesNotMatch(heroBarBlock, /backdrop-filter/);
  assert.doesNotMatch(ctaBarBlock, /backdrop-filter/);
  assert.doesNotMatch(page.text, /\.aw-progress\b/);
  assert.match(page.text, /\.aw-hero-progress/);
  assert.match(page.text, /#ECFDF5; color: #15803D/);
  assert.match(page.text, /#FEF2F2; color: #B91C1C/);
  assert.match(page.text, /只核对标题、简介和/);
  assert.doesNotMatch(page.text, /只核对标题、简介、热评和/);
  assert.match(page.text, /浏览分析/);
  assert.doesNotMatch(page.text, /隐私浏览分析/);
  assert.match(page.text, /AI 生成 · 非真实专家发言/);
  assert.match(page.text, /精选预置示例（直接展示完整结果，粘贴其他链接可实时体验）/);

  const scriptMatch = page.text.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1], { filename: "demo-inline-fixes.js" }));
});
