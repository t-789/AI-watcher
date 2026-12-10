import assert from "node:assert/strict";
import { createApp } from "../../../../../src/server/app.js";
import { createVerifier } from "../../../../../src/server/verifier.js";
import { createStreamAnalysis } from "../../../../../src/server/stream-analysis/index.js";
import { NOW, extraction, setup } from "../../../../perspectives/helpers.mjs";
import { cleanup, tempDir } from "../../../../server/_helpers.mjs";
import { callHandler } from "../../../offline-http.mjs";
import { caseOf } from "../../../reuse.mjs";

function pending() {
  const entered = Promise.withResolvers();
  const released = Promise.withResolvers();
  return {
    entered: entered.promise,
    release: released.resolve,
    async reply(value) { entered.resolve(); await released.promise; return value; },
  };
}

async function concurrent(check) {
  const handlers = [];
  const fact = pending();
  const perspective = pending();
  const x = setup({ after: (handler) => handlers.push(handler) }, { ai: { mode: "live", model: "fake",
    async perspective(stage) {
      assert.equal(stage, "extract");
      return perspective.reply({ value: extraction, degraded: false });
    },
  } });
  const id = "c1";
  x.store.patchItem(id, { value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
  const verifier = createVerifier({ store: x.store, now: () => NOW, ai: {
    extractClaims: () => fact.reply({ claims: [], degraded: false }),
  } });
  const app = createApp({ store: x.store, verifier, perspectives: x.service, clock: { now: () => NOW } });
  const request = (method, path, data) => callHandler(app, method, path, data);
  let verifyJob;
  let perspectiveJob;
  try {
    verifyJob = verifier.run(id, { trigger: "manual", overrideGate: true });
    const start = await request("POST", "/api/perspectives", { content_id: id, consumer_id: "test-consumer" });
    assert.equal(start.status, 200);
    perspectiveJob = x.service.wait(id);
    await Promise.race([Promise.all([fact.entered, perspective.entered]), verifyJob.then(() => assert.fail("核验未进入在途状态")),
      perspectiveJob.then(() => assert.fail("专业视角未进入在途状态"))]);
    await check({ request, id, fact, perspective, verifyJob, perspectiveJob, store: x.store, service: x.service });
  } finally {
    x.service.reset();
    perspective.release();
    fact.release();
    await Promise.allSettled([verifyJob, perspectiveJob]);
    for (const handler of handlers.reverse()) await handler();
  }
}

export const cases = [
  caseOf("DAT-02-07", "BND-08 专业视角在途取消，事实核验继续完成", () => concurrent(async (x) => {
    const cancelled = await x.request("POST", "/api/perspectives/cancel", { content_id: x.id, consumer_id: "test-consumer" });
    assert.equal(cancelled.body.cancelled, true);
    x.perspective.release();
    await x.perspectiveJob;
    assert.equal(x.service.peek(x.id).status, "cancelled");
    x.fact.release();
    await x.verifyJob;
    const fact = await x.request("GET", "/api/verify?content_id=" + x.id + "&peek=1");
    assert.equal(fact.body.status, "no_claims");
  }), { sources: ["tests/perspectives/helpers.mjs"] }),
  caseOf("DAT-02-08", "BND-08 双库清空后，释放两侧在途请求不能回填", async () => {
    const dir = tempDir("concurrent-mine");
    const mine = createStreamAnalysis({ dataDir: dir, now: () => NOW });
    try {
      const bvid = "BVdirect0001";
      const seeded = await callHandler(mine.handle, "POST", "/api/mine/ingest", { session_id: "stable-session", page_context: "home", observed_at: NOW,
        items: [{ bvid, title: "合成测试视频", url: "https://www.bilibili.com/video/" + bvid }],
        events: [{ kind: "impression", bvid, at: NOW - 8000, visible_ms: 3000, visible_ratio: 1, focused: true }] });
      assert.equal(seeded.status, 200);
      assert.ok((await callHandler(mine.handle, "GET", "/api/mine/export")).text.includes(bvid));
      await concurrent(async (x) => {
        const reset = await x.request("POST", "/api/reset", { confirm: true });
        assert.equal(reset.status, 200);
        // DAT-01-03 已经通过服务启动入口验证两库 reset 的联动。
        mine.resetAll();
        x.perspective.release();
        x.fact.release();
        await Promise.all([x.verifyJob, x.perspectiveJob]);
        assert.deepEqual(x.store.exportPerspectives(), []);
        assert.deepEqual(x.store.getDebug("verify_round", x.id), []);
        assert.ok(!(await callHandler(mine.handle, "GET", "/api/mine/export")).text.includes(bvid));
      });
    } finally {
      mine?.close();
      cleanup(dir);
    }
  }, { sources: ["tests/perspectives/helpers.mjs"] }),
  caseOf("DAT-02-09", "BND-08 事实核验在途取消时专业视角继续完成", () => {
    throw Object.assign(new Error("事实核验没有独立取消入口，待模块负责人明确接口和取消范围后执行反向场景"), { code: "DATASET_NOT_RUN" });
  }, { sources: ["docs/CONTRACT.md"] }),
];
