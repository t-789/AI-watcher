import test from "node:test";
import assert from "node:assert/strict";
import { automaticDecision, buildFallback } from "../../src/features/perspectives/automatic.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
import { AUTO } from "../../src/features/perspectives/config.js";
import { setup, NOW, QUOTE } from "./helpers.mjs";
const observation = { chars: 160, keys: [{ key: "a", chars: 160 }], hasTitle: true, titleHash: "title" };
const decide = (patch = {}) => automaticDecision({ observation, inputHash: "input", watchedS: 20, foreground: true, now: NOW, ...patch });
function ready(x, seconds = 30) {
  x.store.upsertSegments("c1", [{ t: 5, text: "视频正在介绍相关使用情况、背景和不同场景的需求。".repeat(4) }]);
  x.store.setCoverage({ content_id: "c1", intervals: [[0, seconds]], updated_at: NOW });
}
function experts(x) {
  const original = x.ai.perspective;
  x.ai.perspective = async (stage, input, opts) => {
    if (stage === "experts") return { value: { cards: [{ role_id: opts.roles[0], focus: "适用性", facts: [{ text: "来源提到适用条件", evidence: [{ source_id: input.sources[0].source_id, quote: input.sources[0].snippet }] }],
      evaluation: { text: "应结合具体任务评价", basis_fact_indices: [0], value_premises: ["以实际使用为标准"] } }] } };
    if (stage === "review") return { value: { reviews: [{ role_id: input.cards[0].role_id, valid: true, facts: [{ index: 0, result: "supported" }] }] } };
    return original(stage, input, opts);
  };
}
test("自动门槛区分前台、观看时长、材料、冷却和相同输入", () => {
  assert.equal(decide().state, "ready");
  assert.equal(decide({ foreground: false }).state, "background");
  assert.equal(decide({ watchedS: 11 }).state, "waiting_playback");
  assert.equal(decide({ observation: { ...observation, chars: 0, hasTitle: false } }).state, "waiting_material");
  assert.equal(decide({ watchedS: 19, observation: { ...observation, chars: 0 } }).state, "waiting_material");
  assert.equal(decide({ observation: { ...observation, chars: 0 } }).state, "ready", "无字幕但标题明确，20秒后可尝试");
  const previous = { attempts: [NOW - 1000], keys: [], title_hash: "title", input_hash: "old" };
  assert.equal(decide({ previous }).state, "cooldown");
  assert.equal(decide({ previous: { ...previous, input_hash: "input" } }).state, "waiting_new_material");
  assert.equal(decide({ previous: { ...previous, keys: ["a"] } }).state, "waiting_new_material", "重看或滑动窗口不应把旧字幕再算新线索");
  assert.equal(decide({ previous, now: NOW + 20000, latest: { eligibility: "needs_context" } }).state, "ready");
  assert.equal(decide({ previous, now: NOW + 60000, latest: { core_status: "degraded" } }).state, "cooldown");
  assert.equal(decide({ previous: { ...previous, input_hash: "input" }, now: NOW + 120000, latest: { core_status: "degraded" } }).state, "ready", "无新字幕的暂时故障也能有界自动恢复");
  const interrupted = { previous: { ...previous, input_hash: "input" }, latest: { status: "cancelled", core_status: "degraded" } };
  assert.equal(decide(interrupted).state, "cooldown");
  assert.equal(decide({ ...interrupted, now: NOW + AUTO.contextRetryMs }).state, "ready");
});
test("自动次数是滚动24小时限额，过期输入也可重新准备资料", () => {
  assert.equal(decide({ previous: { attempts: Array(6).fill(NOW - 1000) } }).state, "daily_limit");
  assert.equal(decide({ previous: { attempts: [NOW - AUTO.windowMs], input_hash: "input", keys: ["a"] } }).state, "ready");
});
test("退化内容只取已有视频线索和固定阅读问题，不编事件结论", () => {
  const f = buildFallback({ title: "测试视频", passages: [{ text: "收到的视频片段", t_ms: 1000 }] }, "economics", 12);
  assert.equal(f.excerpt, "收到的视频片段"); assert.equal(f.basis, "video_material"); assert.equal(f.questions.length, 2);
  assert.match(f.note, /尚不是/); assert.match(f.questions[0], /成本/);
});
test("无按钮自动完成核心与一位专家，GET 仍零副作用，重复字幕不追加模型", async (t) => {
  const x = setup(t); ready(x); experts(x);
  const empty = x.service.peek("c1"); assert.equal(empty.fallback.chars > 60, true); assert.equal(x.calls.length, 0);
  assert.equal(x.service.auto("c1", { foreground: false, watched_s: 30 }).automatic.scheduled, false);
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 11 }).automatic.scheduled, false);
  const first = x.service.auto("c1", { foreground: true, watched_s: 30 }); assert.equal(first.automatic.scheduled, true);
  await x.service.wait("c1"); const done = x.service.peek("c1");
  assert.equal(done.core_status, "done"); assert.equal(done.expert_cards.length, 1); assert.equal(done.trigger, "auto");
  const calls = x.calls.length;
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 30 }).automatic.state, "waiting_new_material");
  x.service.peek("c1"); assert.equal(x.calls.length, calls); assert.equal(x.queries.length, 2);
});
test("观看时长以已入库的区间去重，不接受仅前端声称已经观看", (t) => {
  const x = setup(t); ready(x, 0);
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 9999 }).automatic.state, "waiting_playback");
  x.store.setCoverage({ content_id: "c1", intervals: [[0, 10], [0, 10]] });
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 9999 }).automatic.state, "waiting_playback");
});
test("新材料仍受服务端冷却约束，重启后预算和已处理线索保留，reset 清除", async (t) => {
  let clock = NOW; const x = setup(t, { now: () => clock }); ready(x);
  x.service.auto("c1", { foreground: true, watched_s: 30 }); await x.service.wait("c1");
  x.store.upsertSegments("c1", [{ t: 30, text: "新的背景资料与另一种使用情境需要一起考虑。".repeat(6) }]);
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 30 }).automatic.state, "cooldown");
  const restarted = createPerspectives({ store: x.store, ai: x.ai, search: x.search, now: () => clock }); t.after(() => restarted.reset());
  assert.equal(restarted.auto("c1", { foreground: true, watched_s: 30 }).automatic.state, "cooldown");
  clock += AUTO.cooldownMs;
  assert.equal(restarted.auto("c1", { foreground: true, watched_s: 30 }).automatic.scheduled, true); await restarted.wait("c1");
  assert.equal(x.store.getPerspectiveAuto("c1").attempts.length, 2);
  restarted.reset(); x.store.reset(); assert.equal(x.store.getPerspectiveAuto("c1"), null);
});
test("自动数据有界且6次限额不依赖轮次历史，缺配置零外部推理", (t) => {
  const x = setup(t); ready(x);
  x.store.putPerspectiveAuto({ content_id: "c1", attempts: Array(6).fill(NOW - 60000) });
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 30 }).automatic.state, "daily_limit"); assert.equal(x.calls.length, 0);
  x.ai.mode = "degraded";
  assert.equal(x.service.auto("c1", { foreground: true, watched_s: 30 }).automatic.state, "model_disabled");
  for (let i = 0; i <= AUTO.maxContents; i++) x.store.putPerspectiveAuto({ content_id: "extra" + i, attempts: [] });
  assert.equal(JSON.parse(x.store.getConfig("perspectives_auto")).length, AUTO.maxContents);
});
test("切换专家只生成一位，切回使用缓存，无须重新搜索；新字幕不清空当前评价", async (t) => {
  const x = setup(t); experts(x);
  x.service.start("c1", { with_expert: true }); await x.service.wait("c1"); const first = x.service.peek("c1");
  assert.deepEqual(first.expert_cards.map((c) => c.role_id), ["engineering"]);
  x.store.upsertSegments("c1", [{ t: 40, text: "这时又增加了新的字幕片段。" }]);
  x.service.start("c1", { scope: "experts", run_id: first.run_id, role_ids: ["economics"] }); await x.service.wait("c1");
  assert.deepEqual(x.service.peek("c1").expert_cards.map((c) => c.role_id), ["economics"]);
  assert.equal(x.service.start("c1", { scope: "experts", run_id: first.run_id, role_ids: ["engineering"] }).cached, true);
  assert.equal(x.queries.length, 2); assert.equal(x.service.peek("c1").stale, true);
});
test("刷新核心期间保留上一份资料，专业阶段失败不抹掉核心", async (t) => {
  const x = setup(t, { limits: { expertsMs: 10 } }); experts(x);
  x.service.start("c1", { with_expert: true }); await x.service.wait("c1");
  const original = x.ai.perspective; let release;
  x.ai.perspective = async (...args) => { if (args[0] === "extract") await new Promise((r) => { release = r; }); return original(...args); };
  x.service.start("c1", { force: true }); assert.equal(x.service.peek("c1").previous_result.context.length, 2);
  release(); await x.service.wait("c1");
  x.ai.perspective = async (...args) => args[0] === "experts" ? new Promise(() => {}) : original(...args);
  x.service.start("c1", { force: true, with_expert: true }); await x.service.wait("c1");
  assert.equal(x.service.peek("c1").core_status, "done"); assert.equal(x.service.peek("c1").expert_status, "degraded");
});
