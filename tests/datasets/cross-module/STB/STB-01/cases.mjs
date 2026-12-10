import assert from "node:assert/strict";
import { createApp } from "../../../../../src/server/app.js";
import { createVerifier } from "../../../../../src/server/verifier.js";
import { createRequestQueue } from "../../../../../src/features/perspectives/queue.js";
import { NOW, QUOTE, extraction, relations, results, setup } from "../../../../perspectives/helpers.mjs";
import { callHandler } from "../../../offline-http.mjs";
import { caseOf } from "../../../reuse.mjs";
import { barrier, within } from "../barrier.mjs";

const videos = [
  { id: "c1", title: "电脑评测", claim: "星河电脑配备了32GB内存" },
  { id: "c2", title: "第二款电脑评测", claim: "远山电脑配备了64GB内存" },
  { id: "c3", title: "第三款电脑评测", claim: "云端电脑配备了16GB内存" },
];

async function withService(check) {
  const cleanups = [];
  const pending = new Set();
  const traces = { model: [], search: [] };
  const queue = createRequestQueue(2);
  const factGates = new Map();
  const perGates = new Map();
  const perspectiveAI = { mode: "live", model: "stub", perspective(stage, input, { signal } = {}) {
    return queue(async () => {
      traces.model.push(["perspective", stage, input.title]);
      if (stage === "extract") await perGates.get(input.title)?.hold();
      return { value: stage === "extract" ? extraction : relations(input.sources), degraded: false };
    }, { perspective: true, signal });
  } };
  const search = { async search(query) {
    traces.search.push(query);
    const video = videos.find((entry) => entry.claim === query);
    if (!video) return { ok: true, results, notes: { requests: 1, fetched_at: NOW } };
    await factGates.get(video.title)?.hold();
    return { ok: true, results: [{
      title: video.claim, snippet: video.claim + "，这是合成实测中的内存规格。",
      url: "https://www.ithome.com/stability/" + video.id, site: "ithome.com",
    }], notes: { requests: 1, fetched_at: NOW } };
  } };
  const x = setup({ after: (fn) => cleanups.push(fn) }, { ai: perspectiveAI, search });
  const { store, service } = x;
  for (const { id, title, claim } of videos) {
    const url = "https://www.bilibili.com/video/BVstable00" + id;
    store.upsertItem({ content_id: id, platform: "bilibili", canonical_key: url, url, title,
      value_notes: { content_type: "资讯" }, annotation: { status: "ai" }, origin: "synthetic" });
    store.upsertSegments(id, [{ t: 10, t_end: 12, text: claim }, { t: 14, t_end: 18, text: QUOTE }]);
  }
  const verifier = createVerifier({ store, now: () => NOW, search, strategy: "legacy", bodyFetchEnabled: false, ai: {
    extractClaims: ({ title }) => queue(() => {
      traces.model.push(["fact", "extract", title]);
      const { claim } = videos.find((video) => video.title === title);
      return { claims: [{ text: claim, kind: "number", source: "transcript", t: 10, query: claim }], degraded: false };
    }),
    judgeStances: ({ claim, sources }) => queue(() => {
      traces.model.push(["fact", "judge", claim.text]);
      return { stances: sources.map((source) => ({ source_id: source.source_id, stance: "support", quote: claim.text })), degraded: false };
    }),
  } });
  const app = createApp({ store, verifier, perspectives: service, clock: { now: () => NOW } });
  const request = (method, path, body) => callHandler(app, method, path, body);
  const track = (job) => {
    pending.add(job);
    return job;
  };
  const fact = async (video) => {
    const response = await request("POST", "/api/verify", { content_id: video.id, override_gate: true });
    if (verifier.isRunning(video.id)) track(verifier.run(video.id));
    return response;
  };
  const perspective = async (video, consumer) => {
    const response = await request("POST", "/api/perspectives", { content_id: video.id, consumer_id: consumer });
    if (response.status === 200) track(service.wait(video.id));
    return response;
  };
  const getFact = (video) => request("GET", "/api/verify?peek=1&content_id=" + video.id);
  const getPerspective = (video) => request("GET", "/api/perspectives?content_id=" + video.id);
  const joinFact = (video) => {
    assert.equal(verifier.isRunning(video.id), true, "只能加入已由 POST 启动的轮次");
    return track(verifier.run(video.id));
  };
  try {
    return await check({ request, fact, perspective, getFact, getPerspective, joinFact,
      waitPerspective: (video) => track(service.wait(video.id)), factGates, perGates, traces });
  } finally {
    for (const gate of [...factGates.values(), ...perGates.values()]) gate.release();
    try {
      await within(Promise.allSettled(pending), "收尾等待已启动的任务");
    } finally {
      for (const fn of cleanups.reverse()) await fn();
    }
  }
}

function assertFact(result, video) {
  assert.deepEqual([result.status, result.body.content_id, result.body.status, result.body.rounds],
    [200, video.id, "done", 1]);
  assert.ok(Array.isArray(result.body.verifications));
  assert.deepEqual(result.body.verifications.map((entry) => entry.claim?.text), [video.claim]);
  assert.deepEqual(result.body.verifications.map((entry) => entry.sources?.[0]?.url),
    ["https://www.ithome.com/stability/" + video.id]);
}

const sources = ["tests/server/verify-flow.test.js", "tests/perspectives/integration.test.js",
  "tests/perspectives/helpers.mjs", "tests/datasets/cross-module/DAT/DAT-02/concurrency.mjs",
  "tests/datasets/offline-http.mjs", "tests/datasets/cross-module/STB/barrier.mjs"];
export const cases = [
  caseOf("STB-01-01", "ENG-07 同视频重复启动、不同视频归属与在途只读轮询", () => withService(async (h) => {
    const [a, b, idle] = videos;
    const gates = videos.slice(0, 2).map((video) => {
      const gate = barrier("事实核验已进入检索 · " + video.id);
      h.factGates.set(video.title, gate);
      return gate;
    });
    const starts = await Promise.all([h.fact(a), h.fact(a), h.fact(b)]);
    assert.deepEqual(starts.map(({ status, body }) => [status, body.content_id, body.status]),
      [[200, a.id, "running"], [200, a.id, "running"], [200, b.id, "running"]]);
    const factJobs = [h.joinFact(a), h.joinFact(b)];
    await Promise.all(gates.map((gate) => gate.wait()));
    const before = [h.traces.model.length, h.traces.search.length];
    assert.deepEqual(before, [2, 2]);
    const peeks = await Promise.all([h.getFact(a), h.getFact(b), h.getFact(idle), h.getFact(a)]);
    assert.deepEqual(peeks.map(({ status, body }) => [status, body.content_id, body.status, body.peek]),
      [[200, a.id, "running", true], [200, b.id, "running", true],
        [200, idle.id, "idle", true], [200, a.id, "running", true]]);
    assert.deepEqual([h.traces.model.length - before[0], h.traces.search.length - before[1]], [0, 0]);
    gates[1].release();
    await within(factJobs[1], "第二条视频先完成");
    assertFact(await h.getFact(b), b);
    assert.equal((await h.getFact(a)).body.status, "running");
    gates[0].release();
    await within(factJobs[0], "第一条视频随后完成");
    assertFact(await h.getFact(a), a);
    assert.deepEqual([h.traces.model.length, h.traces.search.length], [4, 2]);
    return "3 次启动，2 个视频各 1 轮，轮询新增模型 0／检索 0，合计模型 4／检索 2";
  }), { sources }),
  caseOf("STB-01-02", "ENG-07 混合任务复用、按消费者取消及队列恢复", () => withService(async (h) => {
    const [a, b, c] = videos;
    const perGate = barrier("第一条专业视角占用模型槽");
    const factGate = barrier("同视频的事实核验通过保留槽进入检索");
    h.perGates.set(a.title, perGate);
    h.factGates.set(a.title, factGate);
    const [first, duplicate, fact] = await Promise.all([h.perspective(a, "tab-a"), h.perspective(a, "tab-b"), h.fact(a)]);
    assert.deepEqual([first.status, duplicate.status, fact.status, fact.body.status], [200, 200, 200, "running"]);
    assert.ok(first.body.run_id);
    assert.equal(first.body.run_id, duplicate.body.run_id);
    const firstJob = h.waitPerspective(a);
    const factJob = h.joinFact(a);
    await Promise.all([perGate.wait(), factGate.wait()]);
    const second = await h.perspective(b, "tab-c");
    assert.equal(second.status, 200);
    const secondJob = h.waitPerspective(b);
    const rejected = await h.perspective(c, "tab-d");
    assert.deepEqual([rejected.status, rejected.body.error?.code], [429, "BUSY"]);
    const cancel = (consumer_id) => h.request("POST", "/api/perspectives/cancel",
      { content_id: a.id, run_id: first.body.run_id, consumer_id });
    assert.equal((await cancel("tab-a")).body.cancelled, true);
    assert.equal((await h.getPerspective(a)).body.status, "running");
    assert.equal((await cancel("tab-b")).body.cancelled, true);
    await within(firstJob, "最后一个消费者离开后该轮结束");
    assert.equal((await h.getPerspective(a)).body.status, "cancelled");
    assert.equal((await h.getFact(a)).body.status, "running");
    const readmitted = await h.perspective(c, "tab-d");
    assert.equal(readmitted.status, 200);
    const thirdJob = h.waitPerspective(c);
    assert.deepEqual(h.traces.model.filter(([feature, stage]) => feature === "perspective" && stage === "extract"),
      [["perspective", "extract", a.title]], "在途模拟上游未完成前，排队任务不能占用其模型槽");

    factGate.release();
    await within(factJob, "专业视角取消后核验独立完成");
    assertFact(await h.getFact(a), a);
    perGate.release();
    await within(Promise.all([secondJob, thirdJob]), "模型槽释放后排队任务都完成");
    for (const [video, start] of [[b, second], [c, readmitted]]) {
      const { body } = await h.getPerspective(video);
      assert.deepEqual([body.content_id, body.run_id, body.status, body.observed.title],
        [video.id, start.body.run_id, "done", video.title]);
    }
    assert.deepEqual(h.traces.model.filter(([feature, stage]) => feature === "perspective" && stage === "extract")
      .map(([, , title]) => title), videos.map(({ title }) => title));
    return "专业视角容量 2，第三项先 429 后 200；取消 1 轮，另 2 轮与同视频事实核验均完成";
  }), { sources }),
];
