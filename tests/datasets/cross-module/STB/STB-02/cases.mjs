import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createAI } from "../../../../../src/server/ai.js";
import { createApp } from "../../../../../src/server/app.js";
import { createLabeler } from "../../../../../src/server/labeler.js";
import { createSearch } from "../../../../../src/server/search.js";
import { buildSnapshot } from "../../../../../src/core/analyze.js";
import { cleanup, createFakeStore, tempDir } from "../../../../server/_helpers.mjs";
import { callHandler } from "../../../offline-http.mjs";
import { caseOf } from "../../../reuse.mjs";
import { barrier, within } from "../barrier.mjs";

const NOW = Date.parse("2026-12-08T09:00:00+08:00");
const QUERY = "星河电脑 性能测试";
const TTL = 60000;
const common = "tests/datasets/cross-module/STB/barrier.mjs";
const searchSources = ["tests/server/search.test.js", "tests/server/_helpers.mjs", common];
const narrativeSources = ["tests/server/narrative-cache.test.js", "tests/server/model-config.test.js",
  "tests/server/_helpers.mjs", "tests/datasets/offline-http.mjs", common];

const modelResponse = (content) => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
const bochaResponse = (revision) => Response.json({ code: 200, data: { webPages: { value: [{
  name: QUERY, url: "https://www.ithome.com/stability/" + revision, summary: QUERY + "的合成测量结果",
}] } } });

function bocha(options) {
  return createSearch({ provider: "bocha", apiKey: "synthetic-search-key",
    minIntervalMs: 0, cacheTtlMs: TTL, ...options });
}

function profiles(fetchModel) {
  let config = { baseUrl: "https://models.example.invalid/v1", model: "synthetic-old", key: "synthetic-key", version: 1 };
  const calls = [];
  const clock = { now: () => NOW };
  const ai = createAI({ resolveConfig: async () => ({ ...config }), fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    const call = { model: body.model, url, input: JSON.parse(body.messages.at(-1).content) };
    calls.push(call);
    return fetchModel(call, calls.length);
  } });
  const store = createFakeStore();
  const labeler = createLabeler({ store, ai, clock });
  const app = createApp({ store, labeler, clock, analyze: buildSnapshot });
  return {
    calls,
    profile: () => callHandler(app, "GET", "/api/profile?days=7"),
    async saveGoal(goal_text, topic) {
      const { status, body } = await callHandler(app, "POST", "/api/goal",
        { goal_text, goal_topics: [{ t: topic, w: 1 }] });
      assert.equal(status, 200);
      return body;
    },
    changeModel() {
      config = { baseUrl: "https://secondary.example.invalid/v1", model: "synthetic-new", key: "new-synthetic-key", version: 2 };
    },
  };
}

const oldGoal = "查看显卡评测";
const newGoal = "查看钢琴演奏";
const previousText = "这段观察对应显卡评测目标。";
const currentText = "这段观察对应当前保存的目标。";

function assertProfile(result, { goal, model, narrative, cached }) {
  assert.equal(result.status, 200);
  const { body } = result;
  assert.deepEqual([body.goal.text, body.ai.model, body.ai.narrative, body.ai.degraded],
    [goal, model, narrative, false]);
  assert.equal(body.ai.narrative_cached, cached);
}

async function profileRace(change) {
  const oldGate = barrier("旧画像请求到达模型");
  const newGate = barrier("新画像请求到达模型");
  const h = profiles(async (_call, nth) => {
    if (nth === 1) await oldGate.hold();
    if (nth === 2) await newGate.hold();
    const narrative = [previousText, currentText, "模拟上游又生成了一次叙述。"][Math.min(nth, 3) - 1];
    return modelResponse({ narrative });
  });
  const firstGoal = await h.saveGoal(oldGoal, "tech");
  let newRequest;
  const oldRequest = h.profile();
  try {
    await oldGate.wait();
    let goal = oldGoal;
    let model = "synthetic-old";
    if (change === "goal") {
      const saved = await h.saveGoal(newGoal, "music");
      assert.equal(saved.version, firstGoal.version + 1);
      goal = newGoal;
    } else {
      h.changeModel();
      model = "synthetic-new";
    }
    newRequest = h.profile();
    await newGate.wait();
    const endpoint = (name) => "https://" + name + ".example.invalid/v1/chat/completions";
    assert.deepEqual(h.calls.map(({ url, input, model }) => [url, input.summary?.goal?.text, model]), [
      [endpoint("models"), oldGoal, "synthetic-old"],
      [endpoint(change === "model" ? "secondary" : "models"), goal, model],
    ]);
    newGate.release();
    assertProfile(await within(newRequest, "新画像先返回"), { goal, model, narrative: currentText, cached: false });
    assertProfile(await h.profile(), { goal, model, narrative: currentText, cached: true });
    assert.equal(h.calls.length, 2, "旧请求在途时，新画像已可热命中");
    oldGate.release();
    assertProfile(await within(oldRequest, "旧画像随后返回"), {
      goal: oldGoal, model: "synthetic-old", narrative: previousText, cached: false,
    });
    const after = await h.profile();
    assert.deepEqual({
      goal: after.body.goal.text, model: after.body.ai.model, narrative: after.body.ai.narrative,
      cached: after.body.ai.narrative_cached, calls: h.calls.length,
    }, { goal, model, narrative: currentText, cached: true, calls: 2 }, "迟到回执不得替换刚生成的新画像缓存");
    return "旧、新请求各发 1 次，新请求先完成；旧请求返回后仍热命中新画像";
  } finally {
    oldGate.release();
    newGate.release();
    await within(Promise.allSettled([oldRequest, newRequest]), "收尾等待画像请求");
  }
}

export const cases = [
  caseOf("STB-02-01", "BND-11 检索冷并发、热命中、持久重开及到期", async () => {
    const dir = tempDir("stability-search");
    const cold = barrier("首个检索到达上游并等待同键请求");
    const cachePath = join(dir, "search.jsonl");
    let time = NOW;
    let calls = 0;
    const options = { cachePath, now: () => time, async fetchImpl() {
      const revision = ++calls;
      if (revision === 1) await cold.hold();
      return bochaResponse(revision);
    } };
    const search = bocha(options);
    const pending = [search.search(QUERY), search.search(QUERY), search.search(QUERY)];
    try {
      await cold.wait();
      cold.release();
      const found = await within(Promise.all(pending), "同键冷并发返回");
      assert.equal(calls, 1);
      assert.ok(found.every((reply) => reply.ok && reply.results.length === 1 && reply.notes.fetched_at === NOW));
      assert.deepEqual(found.map((reply) => reply.results), Array(3).fill(found[0].results));

      const current = await search.search(QUERY);
      time = NOW + TTL - 1;
      // 重新构造服务，缓存只能来自文件，并且沿用原始获取时间。
      const reopened = bocha(options);
      const persisted = await reopened.search(QUERY);
      for (const reply of [current, persisted]) {
        assert.deepEqual(reply.results, found[0].results);
        assert.deepEqual([reply.notes.from_cache, reply.notes.requests, reply.notes.fetched_at], [true, 0, NOW]);
      }
      assert.equal(calls, 1);
      time += 1;
      const expired = await reopened.search(QUERY);
      assert.deepEqual([expired.ok, expired.notes.from_cache, expired.notes.requests, expired.notes.fetched_at, calls],
        [true, false, 1, NOW + TTL, 2]);
      assert.notEqual(expired.results[0].url, current.results[0].url);
      return "冷并发 3→1 次，进程内热读与重开后热读各新增 0 次，到期重查新增 1 次";
    } finally {
      cold.release();
      await Promise.allSettled(pending);
      cleanup(dir);
    }
  }, { sources: searchSources }),
  caseOf("STB-02-02", "BND-11 检索失败不进入成功缓存，恢复后才可命中", async () => {
    const dir = tempDir("stability-search-failure");
    const cachePath = join(dir, "search.jsonl");
    let calls = 0;
    const search = bocha({ cachePath, now: () => NOW, fetchImpl: async () =>
      ++calls === 1 ? Response.json({}, { status: 503 }) : bochaResponse(calls) });
    const storedResults = () => (existsSync(cachePath) ? readFileSync(cachePath, "utf8").split("\n") : [])
      .filter(Boolean).map((line) => JSON.parse(line)).filter((row) => Array.isArray(row.results))
      .map((row) => row.results);
    try {
      const failed = await search.search(QUERY);
      assert.deepEqual([failed.ok, failed.notes.reason, failed.notes.requests, calls], [false, "upstream_error", 1, 1]);
      // 检索额度的用量行也存于该文件，判据只检查成功结果。
      assert.deepEqual(storedResults(), [], "失败回执不能写入成功结果缓存");
      const recovered = await search.search(QUERY);
      assert.deepEqual([recovered.ok, recovered.notes.from_cache, recovered.notes.requests, calls], [true, false, 1, 2]);
      const hot = await search.search(QUERY);
      assert.deepEqual([hot.ok, hot.notes.from_cache, hot.notes.requests, calls], [true, true, 0, 2]);
      assert.equal(recovered.results.length, 1);
      assert.deepEqual(hot.results, recovered.results);
      assert.deepEqual(storedResults(), [recovered.results]);
      return "5xx 外发 1 次且未写入结果缓存，恢复重查 1 次，随后热读新增 0 次";
    } finally {
      cleanup(dir);
    }
  }, { sources: searchSources }),
  caseOf("STB-02-03", "BND-11 目标切换，新画像先返回，旧响应不得覆盖热缓存",
    () => profileRace("goal"), { sources: narrativeSources }),
  caseOf("STB-02-04", "BND-11 模型配置切换，新画像先返回，旧响应不得覆盖热缓存",
    () => profileRace("model"), { sources: narrativeSources }),
  caseOf("STB-02-05", "BND-11 画像降级回执不进入成功缓存，恢复后才可命中", async () => {
    const h = profiles(async (_call, nth) => modelResponse(nth === 1 ? {} : { narrative: currentText }));
    await h.saveGoal(newGoal, "music");
    const first = await h.profile();
    assert.equal(first.status, 200);
    assert.deepEqual([first.body.ai.degraded, first.body.ai.narrative_cached], [true, false]);
    assert.ok(first.body.ai.narrative.length, "降级仍应显示本地说明");
    const expected = { goal: newGoal, model: "synthetic-old", narrative: currentText };
    assertProfile(await h.profile(), { ...expected, cached: false });
    assertProfile(await h.profile(), { ...expected, cached: true });
    assert.equal(h.calls.length, 2);
    return "无有效模型内容时降级，恢复重算 1 次，再次读取新增 0 次";
  }, { sources: narrativeSources }),
];
