import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { join } from "node:path";
import { createAI } from "../../src/server/ai.js";
import { createSearch } from "../../src/server/search.js";
import { createStore } from "../../src/server/store.js";
import { createApp } from "../../src/server/app.js";
import { createRequestQueue } from "../../src/features/perspectives/queue.js";
import { tempDir, cleanup } from "../server/_helpers.mjs";
import { setup, NOW } from "./helpers.mjs";

// 直接验证请求分派与响应，不监听端口；不替代真实 HTTP/浏览器验收。
function invoke(app, method, url, body) {
  return new Promise((resolve) => {
    const req = Readable.from(body == null ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = method; req.url = url; req.headers = { "content-type": "application/json" };
    const res = { headersSent: false, setHeader() {}, writeHead(status) { this.status = status; this.headersSent = true; }, end(text) { resolve({ status: this.status, data: text ? JSON.parse(text) : null }); } };
    app(req, res);
  });
}
test("接口关闭零推理；启用后 GET 只读，参数/反馈/取消按轮次归属", async (t) => {
  const x = setup(t);
  const disabled = createApp({ store: x.store });
  assert.equal((await invoke(disabled, "GET", "/api/perspectives")).data.enabled, false);
  const app = createApp({ store: x.store, perspectives: x.service });
  const read = await invoke(app, "GET", "/api/perspectives?content_id=c1"); assert.equal(read.data.status, "idle"); assert.equal(read.data.auto_enabled, false);
  const automatic = await invoke(app, "POST", "/api/perspectives/auto", { content_id: "c1", foreground: true, watched_s: 30 });
  assert.equal(automatic.data.auto_enabled, false); assert.equal(automatic.data.status, "idle"); assert.equal(x.calls.length, 0);
  assert.equal((await invoke(app, "POST", "/api/perspectives", { content_id: "c1", role_ids: ["invented"] })).status, 400);
  const started = await invoke(app, "POST", "/api/perspectives", { content_id: "c1" }); assert.equal(started.status, 200);
  await x.service.wait("c1"); const runId = x.service.peek("c1").run_id;
  const feedback = { content_id: "c1", run_id: runId, kind: "already_explained" };
  assert.equal((await invoke(app, "POST", "/api/perspectives/feedback", feedback)).status, 200);
  assert.equal((await invoke(app, "POST", "/api/perspectives/feedback", { ...feedback, run_id: "other" })).status, 400);
  assert.equal((await invoke(app, "POST", "/api/perspectives/cancel", feedback)).status, 200);
  assert.equal((await invoke(app, "GET", "/api/perspectives?content_id=unknown")).status, 404);
});
test("暂停拒绝新任务，reset 清除新表与在途状态", async (t) => {
  const x = setup(t); const app = createApp({ store: x.store, perspectives: x.service });
  await invoke(app, "POST", "/api/pause", { paused: true });
  await invoke(app, "POST", "/api/perspectives", { content_id: "c1" }); assert.equal(x.calls.length, 0);
  await invoke(app, "POST", "/api/pause", { paused: false });
  await invoke(app, "POST", "/api/perspectives", { content_id: "c1" }); await x.service.wait("c1");
  assert.ok(x.store.exportPerspectives().length);
  await invoke(app, "POST", "/api/reset", { confirm: true }); assert.deepEqual(x.store.exportPerspectives(), []);
});
test("自动分析设置独立于视频，保存后覆盖启动默认值", async (t) => {
  const x = setup(t);
  const makeApp = (automatic) => createApp({ store: x.store, perspectives: x.service, perspectivesAutomatic: automatic });
  const app = makeApp(false);
  const path = "/api/perspectives/settings";
  const target = "/api/perspectives?content_id=c1";
  assert.equal((await invoke(app, "POST", path, { auto_enabled: "true" })).status, 400);
  assert.equal((await invoke(app, "POST", path, { auto_enabled: true })).data.auto_enabled, true);
  assert.equal((await invoke(makeApp(false), "GET", target)).data.auto_enabled, true);
  assert.equal((await invoke(app, "POST", path, { auto_enabled: false })).data.auto_enabled, false);
  assert.equal((await invoke(makeApp(true), "GET", target)).data.auto_enabled, false);
  assert.equal(x.calls.length, 0);
});
test("自动入口独立POST，服务端校验观看、前台和暂停，一次只接受一位专家", async (t) => {
  const x = setup(t); const app = createApp({ store: x.store, perspectives: x.service, perspectivesAutomatic: true });
  x.store.setCoverage({ content_id: "c1", intervals: [[0, 30]] });
  x.store.upsertSegments("c1", [{ t: 5, text: "用于补充背景的字幕材料，尚不能当成已核实的事件事实。".repeat(4) }]);
  const body = { content_id: "c1", foreground: true, watched_s: 30, role_id: "economics" };
  assert.equal((await invoke(app, "POST", "/api/perspectives/auto", { ...body, role_id: "invented" })).status, 400);
  assert.equal((await invoke(app, "POST", "/api/perspectives", { content_id: "c1", role_ids: ["engineering", "economics"] })).status, 400);
  const background = await invoke(app, "POST", "/api/perspectives/auto", { ...body, foreground: false });
  assert.equal(background.data.automatic.state, "background"); assert.equal(x.calls.length, 0);
  const started = await invoke(app, "POST", "/api/perspectives/auto", body);
  assert.equal(started.data.automatic.scheduled, true); await x.service.wait("c1");
  assert.deepEqual(x.service.peek("c1").role_ids, ["economics"]);
  const before = x.calls.length;
  await invoke(app, "GET", "/api/perspectives?content_id=c1"); assert.equal(x.calls.length, before);
  await invoke(app, "POST", "/api/pause", { paused: true });
  assert.equal((await invoke(app, "POST", "/api/perspectives/auto", body)).data.paused, true);
  assert.equal(x.calls.length, before);
});
test("新表落盘/导出/重放保留，运行历史有界，重启 running 如实中断", async (t) => {
  const dir = tempDir("perspectives"); t.after(() => cleanup(dir)); const file = join(dir, "test.db");
  const store = createStore({ file });
  for (let i = 0; i < 15; i++) store.putPerspectiveRun({ run_id: "r" + i, content_id: "c1", updated_at: i, status: "done" });
  assert.equal(store.getPerspectiveRuns("c1").length, 12);
  store.addPerspectiveFeedback({ id: "f", content_id: "c1", run_id: "r14", at: NOW, kind: "irrelevant" });
  const lines = store.exportJSONL().trim().split("\n").map(JSON.parse); store.close();
  const reopened = createStore({ file }); assert.equal(reopened.getPerspectiveRuns("c1").length, 12); reopened.close();
  const target = createStore({ file: ":memory:" }); t.after(() => target.close());
  for (const r of lines) { if (r.type === "perspective_run") target.putPerspectiveRun(r); else if (r.type === "perspective_feedback") target.addPerspectiveFeedback(r); }
  assert.equal(target.exportPerspectives().length, 13); target.reset(); assert.deepEqual(target.exportPerspectives(), []);
});
test("旧进程 running 记录不伪装为仍在执行", (t) => {
  const x = setup(t); x.store.putPerspectiveRun({ run_id: "old", content_id: "c1", updated_at: NOW, status: "running", input_hash: "old" });
  assert.equal(x.service.peek("c1").status, "interrupted");
});
test("新模型方法仅走原出口、默认不重试、无 key 不请求", async () => {
  let requests = 0;
  const ai = createAI({ apiKey: "test", fetchImpl: async (_url, init) => {
    requests += 1;
    const body = JSON.parse(init.body);
    assert.equal(body.response_format.type, "json_object");
    assert.equal(body.max_tokens, 750);
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert.equal(Object.hasOwn(body, "reasoning_effort"), false);
    return { ok: false, status: 503 };
  } });
  assert.equal((await ai.perspective("extract", { passages: [] })).degraded, true); assert.equal(requests, 1);
  const off = createAI({ apiKey: "", fetchImpl: () => { throw new Error("不得请求"); } });
  assert.equal((await off.perspective("extract", {})).degraded, true);
  const ctrl = new AbortController(); ctrl.abort(new Error("stop"));
  await assert.rejects(ai.perspective("extract", {}, { signal: ctrl.signal }), /stop/); assert.equal(requests, 1);
});
test("多视角模型期限包括在途等待和排队，超时不会重试", async () => {
  let requests = 0;
  let requestSignal;
  const ai = createAI({ apiKey: "test", perspectiveDeadlineMs: 30, fetchImpl: async (_url, init) => {
    requests += 1;
    requestSignal = init.signal;
    return new Promise(() => {});
  } });
  const results = await Promise.all([ai.perspective("extract", {}), ai.perspective("assess", {})]);
  assert.deepEqual(results.map((result) => result.reason), ["model_timeout", "model_timeout"]);
  assert.equal(requestSignal.aborted, true);
  assert.equal(requests, 1);
});
test("队列保留核验槽、排队可取消、在途未结束不释放名额", async () => {
  const queue = createRequestQueue(2), order = []; let release;
  const a = queue(() => new Promise((r) => { release = r; }), { perspective: true });
  const ctrl = new AbortController();
  const b = queue(() => { order.push("不应执行"); }, { perspective: true, signal: ctrl.signal });
  const c = queue(() => { order.push("核验"); });
  ctrl.abort(new Error("cancel")); await assert.rejects(b, /cancel/); await c;
  assert.deepEqual(order, ["核验"]); release(); await a;
});
test("检索最大缓存年龄生效且真实时间不重盖章", async () => {
  let clock = NOW, requests = 0;
  const search = createSearch({ provider: "bocha", apiKey: "test", now: () => clock, minIntervalMs: 0,
    fetchImpl: async () => { requests++; return { ok: true, status: 200, json: async () => ({ data: { webPages: { value: [{ name: "星河电脑性能", url: "https://nature.com/pc", summary: "星河电脑性能测试与使用条件的说明" }] } } }) }; } });
  await search.search("星河电脑性能"); clock += 2 * 86400000;
  const old = await search.search("星河电脑性能"); assert.equal(old.notes.from_cache, true); assert.equal(old.notes.fetched_at, NOW);
  await search.search("星河电脑性能", { maxCacheAgeMs: 86400000 }); assert.equal(requests, 2);
});

test("独占消费者取消不影响核验同查询在途请求", async () => {
  let release, requests = 0;
  const search = createSearch({ provider: "bocha", apiKey: "test", minIntervalMs: 0,
    fetchImpl: async (_url, init) => { requests++; assert.equal(init.signal.aborted, false);
      await new Promise((r) => { release = r; });
      return { ok: true, status: 200, json: async () => ({ data: { webPages: { value: [] } } }) };
    } });
  const shared = search.search("星河电脑性能");
  await new Promise((r) => setImmediate(r));
  const ctrl = new AbortController();
  const isolated = search.search("星河电脑性能", { isolationKey: "own-run", signal: ctrl.signal });
  ctrl.abort(); release();
  assert.equal((await shared).ok, true); assert.equal((await isolated).notes.reason, "cancelled"); assert.equal(requests, 1);
});
test("多视角设置无需视频可读，清空保留开关但不保留自动进度", async t => {
  const x = setup(t);
  const app = createApp({ store: x.store, perspectives: x.service, perspectivesAutomatic: true });
  const path = "/api/perspectives/settings";
  assert.equal((await invoke(app, "GET", path)).data.auto_enabled, true);
  await invoke(app, "POST", path, { auto_enabled: false });
  x.store.putPerspectiveAuto({ content_id: "c1", attempts: [NOW] });
  await invoke(app, "POST", "/api/reset", { confirm: true });
  assert.equal((await invoke(app, "GET", path)).data.auto_enabled, false);
  assert.equal(x.store.getPerspectiveAuto("c1"), null);
});

test("命中旧轮次缓存时也有初步提示、转写统计及角色可用状态", async t => {
  const x = setup(t);
  const app = createApp({ store: x.store, perspectives: x.service });
  const start = () => invoke(app, "POST", "/api/perspectives", { content_id: "c1" });
  await start();
  await x.service.wait("c1");
  const calls = x.calls.length;
  const { data } = await start();
  assert.equal(data.cached, true);
  assert.equal(data.expert_available, true);
  assert.ok(data.transcript && data.fallback && data.expert_notes && data.note_source_id);
  assert.equal(x.calls.length, calls);
});
