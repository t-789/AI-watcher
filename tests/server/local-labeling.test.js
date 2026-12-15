import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createLabeler } from "../../src/server/labeler.js";
import { createLocalLabel } from "../../src/server/local-label.js";

const ITEM = {
  content_id: "c-local",
  platform: "bilibili",
  canonical_key: "c-local",
  title: "测试视频",
  url: "https://www.bilibili.com/video/BV1local",
  desc: "",
  comments: [],
  origin: "real",
  annotation: { status: "pending", model: null, at: null },
};

test("本地标注注入后不再调用 ai.label，并写入 local 状态与 13 类投影", async () => {
  const store = createStore();
  let aiLabelCalls = 0;
  const ai = {
    mode: "live",
    model: "fake",
    labelPromptVersion: "v2",
    label: async () => {
      aiLabelCalls += 1;
      throw new Error("classification must not call model");
    },
    stats: () => ({ cache_hits: 0, requests: 0, failures: 0 }),
  };
  const localLabel = () => ({
    source: "local",
    topics: [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }],
    content_type: "资讯",
    cat_l1: "知识",
    cat_source: "query",
    cat_conf: 0.95,
  });
  const labeler = createLabeler({ store, ai, localLabel, localVersion: "test-local" });
  store.upsertItem(ITEM);

  await labeler.labelNow([store.getItem(ITEM.content_id)]);

  const item = store.getItem(ITEM.content_id);
  assert.equal(aiLabelCalls, 0);
  assert.equal(item.annotation.status, "local");
  assert.equal(item.annotation.engine, "local");
  assert.equal(item.annotation.label_version, "test-local");
  assert.equal(item.annotation.category, "知识");
  assert.deepEqual(item.topics.map((entry) => entry.t).sort(), ["science", "study"]);
  assert.equal(item.value_notes.content_type, "资讯");
  assert.equal(store.labelCounts().labeled, 1);
});

test("本地 13 类分类器把知识投影为 science / study 两个主题", () => {
  const loaded = {
    classifier: { classify: () => ({ cat_l1: "知识", cat_source: "query", cat_conf: 0.95 }) },
    inferencer: null,
    textModel: null,
  };
  const label = createLocalLabel(loaded)({ title: "测试视频", tid: 1 });
  assert.equal(label.source, "local");
  assert.equal(label.cat_l1, "知识");
  assert.deepEqual(label.topics, [{ t: "science", w: 0.5 }, { t: "study", w: 0.5 }]);
});

test("标题无法归类时本地引擎保留 unknown 状态，绝不把 API 结果补回来", async () => {
  const store = createStore();
  let aiLabelCalls = 0;
  const ai = {
    mode: "live",
    model: "fake",
    label: async () => {
      aiLabelCalls += 1;
      return [{ content_id: ITEM.content_id, source: "ai", topics: [{ t: "news", w: 1 }] }];
    },
    stats: () => ({}),
  };
  const localLabel = () => ({
    source: "local",
    topics: [],
    content_type: null,
    cat_l1: null,
    cat_source: "unknown",
    cat_conf: 0,
  });
  const labeler = createLabeler({ store, ai, localLabel, localVersion: "test-unknown" });
  store.upsertItem(ITEM);
  await labeler.labelNow([store.getItem(ITEM.content_id)]);
  assert.equal(aiLabelCalls, 0);
  const item = store.getItem(ITEM.content_id);
  assert.equal(item.annotation.status, "unknown");
  assert.deepEqual(item.topics, []);
  assert.equal(item.annotation.label_version, "test-unknown");
});
