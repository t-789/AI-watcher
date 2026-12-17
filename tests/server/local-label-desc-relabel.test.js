// 回归：简介只作为标题/UP 失败后的高精度关键词回退；视频页新增简介要触发 unknown 重标。
import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createLocalLabel, LOCAL_LABEL_VERSION } from "../../src/server/local-label.js";
import { createLabeler } from "../../src/server/labeler.js";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";
import { startServer, callHttp } from "./_helpers.mjs";

const NOW = 1_800_000_000_000;

test("标题无法判时用简介关键词回退，标题已知时不拿简介改判", () => {
  const label = createLocalLabel(loadStreamAnalysisConfig());
  const byDesc = label({
    title: "有性生殖：基因的自私博弈",
    source_name: "芳斯塔芙",
    desc: "基因不是“自私”的吗？那为什么所有真核生物都不约而同的放弃一半的基因继承权去搞有性生殖呢？",
  });
  assert.equal(byDesc.cat_l1, "知识");
  assert.equal(byDesc.cat_source, "inferred_desc");
  assert.deepEqual(byDesc.topics, [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }]);

  const byTags = label({
    title: "有性生殖：基因的自私博弈",
    source_name: "芳斯塔芙",
    desc: "",
    tags: ["真核生物", "生命科学", "演化"],
  });
  assert.equal(byTags.cat_l1, "知识");
  assert.equal(byTags.cat_source, "inferred_tags");

  const byTitle = label({
    title: "【毕导】困扰男性100年的问题？？小便池飞溅被终结了！",
    source_name: "毕导",
    desc: "绝不飞溅的小便池帮大家厕了！",
  });
  assert.equal(byTitle.cat_l1, "知识");
  assert.equal(byTitle.cat_source, "inferred");

  const stillUnknown = label({ title: "一个没有类别线索的标题", source_name: "某UP主", desc: "绝不飞溅的小便池" });
  assert.deepEqual(stillUnknown.topics, []);
  assert.equal(stillUnknown.cat_source, "unknown");
});

test("视频页补来简介时，已标为 unknown 的条目会触发强制重标", async (t) => {
  const store = createStore();
  const calls = [];
  const labeler = {
    enqueue(items, options = {}) {
      calls.push({ items, force: options.force === true });
      return 0;
    },
    status: () => ({ pending: 0, queued: 0, inflight: 0, labeled: 0, unlabeled: 0, unknown: 0, manual: 0 }),
  };
  const app = createApp({ store, labeler, clock: { now: () => NOW } });
  const server = await startServer(app);
  t.after(async () => {
    await server.close();
    store.close();
  });

  const url = "https://www.bilibili.com/video/BV1Ke1tzXEVr/";
  const key = canonicalizeUrl(url);
  const contentId = contentIdFor("bilibili", key);
  store.upsertItem({
    content_id: contentId,
    platform: "bilibili",
    canonical_key: key,
    title: "有性生殖：基因的自私博弈",
    url,
    desc: "",
    comments: [],
    topics: [],
    facets: [],
    value_notes: null,
    origin: "real",
    annotation: { status: "unknown", model: "local-13", engine: "local", label_version: "local-13-v1", category: null },
  });

  const res = await callHttp(server.url, "POST", "/api/ingest", {
    session_id: "label-refresh",
    page_context: "video_related",
    observed_at: NOW,
    url,
    cards: [],
    actions: [],
    page: {
      title: "有性生殖：基因的自私博弈",
      url,
      author: "芳斯塔芙",
      desc: "基因不是“自私”的吗？那为什么所有真核生物都不约而同的放弃一半的基因继承权去搞有性生殖呢？",
      comments: [],
    },
  });
  assert.equal(res.status, 200);
  assert.ok(calls.some((call) => call.force && call.items.some((item) => item.content_id === contentId)),
    "页面带简介时必须把 unknown 条目交给 labeler 强制重标");
  assert.match(store.getItem(contentId).desc, /真核生物/);
  assert.equal(LOCAL_LABEL_VERSION, "local-13-v3");
});

test("端到端：视频页标签到达后，unknown 条目自动变为知识并投影到 science/study", async (t) => {
  const store = createStore();
  const labeler = createLabeler({
    store,
    ai: { mode: "live", model: "fake", label: async () => [] },
    localLabel: createLocalLabel(loadStreamAnalysisConfig()),
    localVersion: LOCAL_LABEL_VERSION,
  });
  const server = await startServer(createApp({ store, labeler, clock: { now: () => NOW } }));
  t.after(async () => {
    await server.close();
    store.close();
  });

  const url = "https://www.bilibili.com/video/BV1Ke1tzXEVr/";
  const key = canonicalizeUrl(url);
  const contentId = contentIdFor("bilibili", key);
  store.upsertItem({
    content_id: contentId,
    platform: "bilibili",
    canonical_key: key,
    title: "有性生殖：基因的自私博弈",
    url,
    desc: "",
    tags: [],
    comments: [],
    topics: [],
    origin: "real",
    annotation: { status: "unknown", engine: "local", label_version: "local-13-v1" },
  });
  const res = await callHttp(server.url, "POST", "/api/ingest", {
    session_id: "label-e2e",
    page_context: "video_related",
    observed_at: NOW,
    url,
    cards: [],
    actions: [],
    page: {
      title: "有性生殖：基因的自私博弈",
      url,
      author: "芳斯塔芙",
      desc: "",
      tags: ["真核生物", "生命科学", "演化"],
      comments: [],
    },
  });
  assert.equal(res.status, 200);
  for (let i = 0; i < 100; i += 1) {
    if (store.getItem(contentId).annotation.status === "local") break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const item = store.getItem(contentId);
  assert.equal(item.annotation.status, "local");
  assert.equal(item.annotation.category, "知识");
  assert.equal(item.annotation.category_source, "inferred_tags");
  assert.deepEqual(item.topics, [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }]);
});

test("视频页补来标签时，没有简介也会触发 unknown 重标", async (t) => {
  const store = createStore();
  const calls = [];
  const labeler = {
    enqueue(items, options = {}) {
      calls.push({ items, force: options.force === true });
      return 0;
    },
    status: () => ({ pending: 0, queued: 0, inflight: 0, labeled: 0, unlabeled: 0, unknown: 0, manual: 0 }),
  };
  const server = await startServer(createApp({ store, labeler, clock: { now: () => NOW } }));
  t.after(async () => {
    await server.close();
    store.close();
  });

  const url = "https://www.bilibili.com/video/BV1Ke1tzXEVr/";
  const key = canonicalizeUrl(url);
  const contentId = contentIdFor("bilibili", key);
  store.upsertItem({
    content_id: contentId,
    platform: "bilibili",
    canonical_key: key,
    title: "有性生殖：基因的自私博弈",
    url,
    desc: "",
    comments: [],
    tags: [],
    topics: [],
    origin: "real",
    annotation: { status: "unknown", engine: "local", label_version: "local-13-v1" },
  });
  const res = await callHttp(server.url, "POST", "/api/ingest", {
    session_id: "tag-refresh",
    page_context: "video_related",
    observed_at: NOW,
    url,
    cards: [],
    actions: [],
    page: {
      title: "有性生殖：基因的自私博弈",
      url,
      author: "芳斯塔芙",
      desc: "",
      tags: ["真核生物", "生命科学", "演化"],
      comments: [],
    },
  });
  assert.equal(res.status, 200);
  assert.ok(calls.some((call) => call.force && call.items.some((item) => item.content_id === contentId)));
  assert.deepEqual(store.getItem(contentId).tags, ["真核生物", "生命科学", "演化"]);
});

test("本地标注版本升级后，旧 unknown 在普通 enqueue 中也会重标", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  const labeler = createLabeler({
    store,
    ai: { mode: "live", model: "fake", label: async () => [] },
    localLabel: () => ({ source: "local", topics: [{ t: "science", w: 0.5 }], cat_l1: "知识", cat_source: "inferred" }),
    localVersion: "local-13-v2",
  });
  store.upsertItem({
    content_id: "c-old",
    platform: "bilibili",
    canonical_key: "c-old",
    title: "旧版本标签",
    url: "https://www.bilibili.com/video/BV1old000001",
    desc: "",
    comments: [],
    origin: "real",
    annotation: { status: "unknown", label_version: "local-13-v1" },
  });
  labeler.enqueue([store.getItem("c-old")]);
  for (let i = 0; i < 100; i += 1) {
    if (store.getItem("c-old").annotation.status === "local") break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(store.getItem("c-old").annotation.status, "local");
  assert.equal(store.getItem("c-old").annotation.label_version, "local-13-v2");
});

test("force 重标 unknown，但不覆盖 manual", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  let labelCalls = 0;
  const labeler = createLabeler({
    store,
    ai: { mode: "live", model: "fake", label: async () => [] },
    localLabel: () => {
      labelCalls += 1;
      return { source: "local", topics: [{ t: "science", w: 0.5 }], content_type: "资讯", cat_l1: "知识", cat_source: "inferred_desc", cat_conf: 0.5 };
    },
    localVersion: "test-force",
  });
  const base = {
    platform: "bilibili",
    canonical_key: "c-unknown",
    title: "新证据",
    url: "https://www.bilibili.com/video/BV1test00001",
    desc: "简介证据",
    comments: [],
    topics: [],
    facets: [],
    value_notes: null,
    origin: "real",
  };
  store.upsertItem({ ...base, content_id: "c-unknown", annotation: { status: "unknown", label_version: "old" } });
  store.upsertItem({ ...base, content_id: "c-manual", canonical_key: "c-manual", annotation: { status: "manual", label_version: "old" } });

  labeler.enqueue([store.getItem("c-unknown"), store.getItem("c-manual")], { force: true });
  for (let i = 0; i < 100; i += 1) {
    if (store.getItem("c-unknown").annotation.status === "local") break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(store.getItem("c-unknown").annotation.status, "local");
  assert.equal(store.getItem("c-manual").annotation.status, "manual");
  assert.equal(labelCalls, 1, "manual 不应进入本地标签函数");
});
