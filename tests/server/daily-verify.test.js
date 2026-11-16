import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createAI, prepareClaimSources, validateClaims, stanceCacheKey } from "../../src/server/ai.js";
import { createApp } from "../../src/server/app.js";
import { captureSummary, diagnosticReport } from "../../src/server/diagnostics.js";
import { startServer, callHttp } from "./_helpers.mjs";

function harness(t, extraction) {
  const store = createStore(); t.after(() => store.close());
  store.upsertItem({ content_id: "c", title: "产品技术回顾", topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  store.setCoverage({ content_id: "c", intervals: [[0, 200]], duration_s: 600, subtitle_seen: true });
  const clock = { t: 1_800_000_000_000 };
  const inputs = [];
  const ai = { extractClaims: async (input) => { inputs.push(input); return extraction?.(input) ?? { claims: [], degraded: false }; } };
  const verifier = createVerifier({ store, ai, now: () => clock.t });
  return { store, verifier, clock, inputs };
}

test("增量字幕突破首 4000 字；每轮只抽取一次，peek 不触发模型，重启保留进度", async (t) => {
  const h = harness(t);
  h.store.upsertSegments("c", Array.from({ length: 200 }, (_, i) => ({ t: i * 3, text: `第${i}句内容` + "观察字幕".repeat(8) })));
  await h.verifier.run("c");
  const first = h.store.getDebug("verify_round", "c")[0];
  assert.equal(first.status, "no_claims");
  assert.ok(first.input_segments.reduce((n, s) => n + s.text.length, 0) <= 4000);
  h.verifier.peek("c"); h.verifier.peek("c");
  assert.equal(h.inputs.length, 1);
  h.clock.t += 61000;
  const resumed = createVerifier({ store: h.store, ai: { extractClaims: async (input) => { h.inputs.push(input); return { claims: [], degraded: false }; } }, now: () => h.clock.t });
  await resumed.run("c");
  const second = h.store.getDebug("verify_round", "c")[1];
  assert.ok(second.input_keys.every((key) => !first.input_keys.includes(key)));
  // 送的是整条视频的字幕（模型需要完整上下文），但"本轮新字幕"的范围必须往后推进
  assert.ok(second.input_range[1] > first.input_range[1]);
  assert.ok(h.inputs[1].segments.length >= h.inputs[0].segments.length);
  assert.ok(h.inputs[1].segments.some((seg) => seg.is_new === true));
  assert.equal(h.inputs.length, 2);
});

test("失败与没有断言分开；失败保留同一输入以便重试；新增字幕仍能启动", async (t) => {
  let fail = true;
  const h = harness(t, () => ({ claims: [], degraded: fail }));
  h.store.upsertSegments("c", [{ t: 1, text: "技术信息".repeat(40) }]);
  await h.verifier.run("c");
  assert.equal(h.verifier.peek("c").status, "failed");
  const keys = h.verifier.peek("c").last_round.input_keys;
  fail = false; h.clock.t += 61000;
  await h.verifier.run("c");
  assert.equal(h.verifier.peek("c").status, "no_claims");
  assert.deepEqual(h.verifier.peek("c").last_round.input_keys, keys);
  h.store.upsertSegments("c", [{ t: 50, text: "新增信息".repeat(40) }]);
  h.clock.t += 61000;
  assert.equal((await h.verifier.start("c", { trigger: "auto" })).status, "running");
  await h.verifier.run("c");
  assert.equal(h.inputs.length, 3);
});

test("自动预算、冷却和真正播放量约束；手动核验可提前", async (t) => {
  const h = harness(t);
  h.store.setCoverage({ content_id: "c", intervals: [[500, 505]], duration_s: 600 });
  assert.equal((await h.verifier.start("c", { trigger: "auto" })).reason, "need_watch");
  await h.verifier.run("c");
  h.store.setCoverage({ content_id: "c", intervals: [[0, 200]], duration_s: 600 });
  assert.equal((await h.verifier.start("c", { trigger: "auto" })).reason, "cooldown");
  for (let i = 0; i < 6; i++) {
    h.clock.t += 61000;
    h.store.upsertSegments("c", [{ t: 200 + i * 10, text: String(i) + "新内容".repeat(50) }]);
    await h.verifier.run("c", { trigger: "auto" });
  }
  h.clock.t += 61000;
  assert.equal((await h.verifier.start("c", { trigger: "auto" })).reason, "auto_daily_limit");
});

test("进程中断的轮次明确显示 interrupted；诊断有界、导出和清空兼容", (t) => {
  const h = harness(t);
  h.store.putDebug({ id: "running-test", kind: "verify_round", content_id: "c", at: h.clock.t, status: "running" });
  assert.equal(h.verifier.peek("c").status, "interrupted");
  for (let i = 0; i < 510; i++) h.store.putDebug({ id: `issue-${i}`, kind: "issue", at: i });
  assert.equal(h.store.getDebug("issue").length, 500);
  assert.ok(h.store.exportJSONL().includes('"type":"debug"'));
  h.store.reset(); assert.deepEqual(h.store.getDebug(), []);
});

test("上下文仅接受原文对象和限定；无依据指代及画面身份不进入核验", () => {
  const sources = prepareClaimSources({ title: "电脑发展回顾", segments: [
    { t: 1, text: "2018款星河电脑" },
    { t: 3, text: "这代机器为了轻薄引入了蝶式键盘" },
    { t: 5, text: "这是一台2015款的星河电脑" },
  ] });
  const good = validateClaims([{ text: sources.lines[1].text, kind: "causal", entity: "星河电脑", qualifiers: ["2018款", "虚构型号"], query: "蝶式键盘" }], sources);
  assert.equal(good.length, 1);
  assert.deepEqual(good[0].context.qualifiers, ["2018款"]);
  assert.match(good[0].query, /星河电脑 2018款/);
  assert.equal(validateClaims([{ text: sources.lines[1].text, kind: "causal", entity: "其它品牌" }], sources).length, 0);
  assert.equal(validateClaims([{ text: sources.lines[2].text, kind: "event" }], sources).length, 0);
  assert.notEqual(stanceCacheKey(good[0], []), stanceCacheKey({ ...good[0], context: { entity: "另一个型号" } }, []));
});

test("不能把跳过区间两端字幕拼成一句话；立场模型收到已验证上下文", async () => {
  const sources = prepareClaimSources({ segments: [{ t: 1, text: "这个系列的销量" }, { t: 200, text: "达到了一千万辆" }] });
  assert.equal(validateClaims([{ text: "这个系列的销量 达到了一千万辆", kind: "number" }], sources).length, 0);
  let payload;
  const ai = createAI({ apiKey: "test", fetchImpl: async (_url, init) => {
    payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"stances":[]}' } }] }) };
  } });
  const context = { entity: "星河电脑", qualifiers: ["2018款"], lines: [{ t: 1, text: "2018款星河电脑" }] };
  await ai.judgeStances({ claim: { text: "使用蝶式键盘", kind: "event", context }, sources: [{ source_id: "s1", title: "技术介绍" }] });
  assert.deepEqual(payload.context, context);
});

test("问题 API 可记录无核验结果的页面，去追踪参数并白名单化诊断；报告可读", async (t) => {
  const store = createStore();
  const app = createApp({ store });
  const server = await startServer(app);
  t.after(async () => { await server.close(); store.close(); });
  const body = { id: "issue-test-0001", url: "https://www.bilibili.com/?token=private", title: "首页", category: "layout", note: "遮挡", capture: { chars: 5, api_key: "secret", cookie: "private" } };
  const res = await callHttp(server.url, "POST", "/api/issues", body);
  assert.equal(res.status, 200);
  await callHttp(server.url, "POST", "/api/issues", body);
  const records = store.getDebug("issue"); assert.equal(records.length, 1);
  assert.equal(records[0].url, "https://www.bilibili.com/");
  assert.doesNotMatch(JSON.stringify(records), /secret|private/);
  const report = await callHttp(server.url, "GET", "/api/diagnostics");
  assert.match(report.text, /问题标记 1 条/);
  assert.match(report.text, /遮挡/);
  assert.equal((await callHttp(server.url, "POST", "/api/issues", { url: "https://example.org" })).status, 400);
  assert.deepEqual(captureSummary({ cookie: "private" }).last_error, null);
  assert.match(diagnosticReport(), /日常测试报告/);
});

test("新增轮次不能只挑选旧上下文；跨边界原句包含新行时仍可核验", () => {
  const sources = prepareClaimSources({ segments: [
    { t: 1, text: "旧款设备于2018年推出", is_new: false },
    { t: 3, text: "并在2020年停止生产", is_new: true },
  ] });
  assert.equal(validateClaims([{ text: sources.lines[0].text, kind: "event" }], sources).length, 0);
  assert.equal(validateClaims([{ text: sources.lines.map((l) => l.text).join(" "), kind: "event" }], sources).length, 1);
});
