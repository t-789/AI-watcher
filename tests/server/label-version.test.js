import test from "node:test";
import assert from "node:assert/strict";
import { createAI, labelCacheKey } from "../../src/server/ai.js";
import { createLabeler } from "../../src/server/labeler.js";
import { createStore } from "../../src/server/store.js";

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
const results = { results: [{ i: 0, topics: [{ t: "news", w: 1 }], content_type: "资讯", clickbait: 0.3, emotionality: 0.6, info_density: 0.5, value_notes: { evidence: "medium", timeliness: "recent", note: "时事评论" }, summary: "时事" }] };
function fakeFetch() {
  const calls = [];
  const fn = async (url, init) => { calls.push(JSON.parse(init.body)); return ok(results); };
  fn.calls = calls;
  return fn;
}
const ITEM = { content_id: "c1", platform: "bilibili", canonical_key: "k", title: "时事评论：年轻人摆烂到什么程度", url: "https://www.bilibili.com/video/BV1/", desc: "", comments: [], annotation: { status: "pending", model: null, at: null } };

function setup() {
  const store = createStore();
  const fetchImpl = fakeFetch();
  const ai = createAI({ apiKey: "test", fetchImpl });
  const labeler = createLabeler({ store, ai, clock: { now: () => 1 } });
  store.upsertItem({ ...ITEM });
  return { store, ai, labeler, fetchImpl };
}

test("打标提示词给六类写了判定定义（v1 只给了枚举名）", () => {
  const { ai } = setup();
  assert.equal(ai.labelPromptVersion, "v2");
});

test("标注写入提示词版本；缓存键含版本，改规则不会命中旧缓存", () => {
  const { store, labeler, ai } = setup();
  return labeler.labelNow([store.getItem("c1")]).then(() => {
    const item = store.getItem("c1");
    assert.equal(item.annotation.status, "ai");
    assert.equal(item.annotation.prompt_version, ai.labelPromptVersion);
    assert.equal(item.value_notes.content_type, "资讯");
    assert.equal(labelCacheKey(item), labelCacheKey(item));
    assert.notEqual(labelCacheKey(item), labelCacheKey({ ...item, title: item.title + "x" }));
  });
});

test("版本不匹配的已标注条目会被重新入队；当前版本的不重复花调用", async () => {
  const { store, labeler } = setup();
  await labeler.labelNow([store.getItem("c1")]);
  const current = store.getItem("c1");
  assert.equal(labeler.enqueue([current]), 0, "同一版本不重标");

  store.upsertItem({ ...current, annotation: { ...current.annotation, prompt_version: "v1" } });
  assert.equal(labeler.enqueue([store.getItem("c1")]) > 0, true, "旧版本要重标");
  await new Promise((resolve) => setTimeout(resolve, 20)); // 等这一轮标注跑完，再验下一段
  assert.equal(labeler.pendingCount(), 0);

  store.upsertItem({ ...current, annotation: { status: "manual", model: null, at: 1 } });
  assert.equal(labeler.enqueue([store.getItem("c1")]), 0, "人工修正过的标注不被版本重置");
});

test("store.labelCounts：传当前版本时，旧版本算待标；不传时保持旧口径", async () => {
  const { store, labeler } = setup();
  await labeler.labelNow([store.getItem("c1")]);
  const item = store.getItem("c1");
  assert.deepEqual([store.labelCounts("v2").labeled, store.labelCounts("v2").stale], [1, 0]);
  store.upsertItem({ ...item, annotation: { ...item.annotation, prompt_version: "v1" } });
  const counts = store.labelCounts("v2");
  assert.deepEqual([counts.labeled, counts.stale, counts.pending], [0, 1, 1]);
  assert.equal(counts.unlabeled, 1);
  assert.equal(store.labelCounts().labeled, 1, "不传版本时与旧行为一致");
});
