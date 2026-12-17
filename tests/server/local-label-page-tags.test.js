import test from "node:test";
import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { extractVideoPage } from "../../src/adapters/bilibili/extract.js";
import { createApp, canonicalizeUrl, contentIdFor, observationFor } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { createLabeler } from "../../src/server/labeler.js";
import { createLocalLabel, contentTypeOf, LOCAL_LABEL_VERSION } from "../../src/server/local-label.js";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";

const NOW = 1_760_000_000_000;

// 假视频页 doc：只为标签选择器返回节点，其余查询返回空，避免误触其它抽取逻辑。
function fakeVideoDoc(tags) {
  const nodes = tags.map((textContent) => ({ textContent }));
  const selectors = [];
  const doc = {
    title: "标签测试视频_哔哩哔哩_bilibili",
    location: { href: "https://www.bilibili.com/video/BV1wcxi6zEsG/" },
    querySelector: () => null,
    querySelectorAll(selector) {
      selectors.push(selector);
      return /tag-link|tag-txt|channel-link/.test(selector) ? nodes : [];
    },
  };
  return { doc, selectors };
}

test("extractVideoPage：读取已渲染标签，去重并过滤空串与超过 24 字的标签", () => {
  const tags = ["科学科普", "  生物  ", "科学科普", "", "   ", "字".repeat(25), "字".repeat(24)];
  const { doc, selectors } = fakeVideoDoc(tags);
  const page = extractVideoPage(doc);
  assert.deepEqual(page.tags, ["科学科普", "生物", "字".repeat(24)]);
  assert.equal(selectors[0], ".video-tag-container a.tag-link", "优先真机实测结构");
});

test("extractVideoPage：最多保留前 12 个标签；取不到或查询抛错时返回 [] 且不阻塞", () => {
  const many = Array.from({ length: 15 }, (_, i) => "标签" + i);
  const { doc } = fakeVideoDoc(many);
  assert.deepEqual(extractVideoPage(doc).tags, many.slice(0, 12));

  assert.deepEqual(extractVideoPage(undefined).tags, []);
  const { doc: emptyDoc } = fakeVideoDoc([]);
  assert.deepEqual(extractVideoPage(emptyDoc).tags, []);

  const brokenDoc = {
    title: "坏选择器_哔哩哔哩_bilibili",
    location: { href: "https://www.bilibili.com/video/BV1wcxi6zEsG/" },
    querySelector: () => null,
    querySelectorAll(selector) {
      if (/tag-link|tag-txt|channel-link/.test(selector)) throw new Error("选择器失效");
      return [];
    },
  };
  const page = extractVideoPage(brokenDoc);
  assert.equal(page.title, "坏选择器");
  assert.deepEqual(page.tags, []);
});

test("observationFor：规范化 tags 写入 value_notes，facets 保持为空", () => {
  const obs = observationFor(
    {
      title: "标题",
      url: "https://www.bilibili.com/video/BV1wcxi6zEsG/",
      tags: [" 科学科普 ", "", "科学科普", "字".repeat(25), 3],
    },
    { origin: "real", at: NOW },
  );
  assert.deepEqual(obs.tags, ["科学科普"]);
  assert.equal(obs.value_notes, null);
  assert.deepEqual(obs.facets, []);
  assert.deepEqual(obs.topics, []);
  const none = observationFor({ title: "标题", url: "https://www.bilibili.com/video/BV1wcxi6zEsG/" }, { origin: "real", at: NOW });
  assert.deepEqual(none.tags, []);
  assert.equal(none.value_notes, null);
});

test("localLabel（合并后分层）：标签→简介回退只在前几层判不出时启用，标题已判时不改判", () => {
  assert.equal(LOCAL_LABEL_VERSION, "local-13-v2");
  const localLabel = createLocalLabel(loadStreamAnalysisConfig());

  const byTag = localLabel({ title: "有性生殖：自私的博弈", tags: ["科学科普"] });
  assert.equal(byTag.cat_l1, "知识");
  assert.equal(byTag.cat_source, "inferred_tags");
  assert.deepEqual(byTag.topics.map((t) => t.t).sort(), ["science", "study"]);
  assert.equal(byTag.content_type, "资讯");

  const byDesc = localLabel({ title: "今天天气不错", desc: "科普" });
  assert.equal(byDesc.cat_l1, "知识");
  assert.equal(byDesc.cat_source, "inferred_desc");
  assert.ok(byDesc.topics.every((t) => t.w === 0.5));

  const known = localLabel({ title: "原神新版本开服", tags: ["科普"], desc: "科学 科普 生物" });
  assert.equal(known.cat_l1, "游戏", "标题已判时不用标签/简介改判");
  assert.equal(known.cat_source, "inferred");

  assert.equal(localLabel({ title: "一个没有类别线索的标题", source_name: "某UP主", desc: "绝不飞溅的小便池" }).cat_source, "unknown");
});

test("store.upsertItem：tags 为顶层字段并保留，value_notes 合并保留 content_type，manual 语义不变", (t) => {
  const store = createStore();
  t.after(() => store.close());
  const base = {
    content_id: "merge-notes-1",
    platform: "bilibili",
    canonical_key: "merge-notes-1",
    title: "测试",
    url: "https://www.bilibili.com/video/BV1wcxi6zEsG/",
    tags: ["科学科普"],
    value_notes: { content_type: "资讯" },
    annotation: { status: "local", model: "local-13", at: 1, label_version: LOCAL_LABEL_VERSION, category: "知识" },
  };
  store.upsertItem(base);

  store.upsertItem({ ...base, tags: ["科学科普", "生物"] });
  assert.deepEqual(store.getItem(base.content_id).tags, ["科学科普", "生物"]);

  store.upsertItem({ ...base, tags: [], value_notes: null });
  assert.deepEqual(store.getItem(base.content_id).tags, ["科学科普", "生物"], "空 tags 不覆盖已有");
  assert.deepEqual(store.getItem(base.content_id).value_notes, { content_type: "资讯" }, "value_notes 为 null 时保留已有");

  store.upsertItem({ ...base, value_notes: { content_type: "评测" } });
  assert.deepEqual(store.getItem(base.content_id).value_notes, { content_type: "评测" });

  store.upsertItem({
    ...base,
    value_notes: { content_type: "评测" },
    annotation: { status: "manual", model: null, at: 2 },
  });
  store.upsertItem({ ...base, value_notes: { content_type: "课程" }, annotation: { status: "local", model: null, at: 3 } });
  const manual = store.getItem(base.content_id);
  assert.equal(manual.annotation.status, "manual");
  assert.deepEqual(manual.value_notes, { content_type: "评测" });
});

// 进程内调用 createApp 处理器：不经真实端口，只喂 JSON 请求并收集响应状态。
function callApp(app, method, path, body) {
  return new Promise((resolve, reject) => {
    const req = new Readable({ read() {} });
    req.method = method;
    req.url = path;
    req.headers = { "content-type": "application/json" };
    const res = new Writable({ write(_chunk, _enc, cb) { cb(); } });
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = () => {};
    res.writeHead = (status) => {
      res.statusCode = status;
      res.headersSent = true;
    };
    res.on("finish", () => resolve({ status: res.statusCode }));
    res.on("error", reject);
    try {
      app(req, res);
    } catch (error) {
      reject(error);
      return;
    }
    req.push(JSON.stringify(body));
    req.push(null);
  });
}

async function waitFor(check, timeoutMs = 2000) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("等待条件超时");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("/api/ingest：首页 unknown → 视频页补 page(tags/desc) 触发强制重新入队并重标", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  const localLabel = createLocalLabel(loadStreamAnalysisConfig());
  let aiLabelCalls = 0;
  const ai = {
    mode: "off",
    model: null,
    labelPromptVersion: null,
    label: async () => {
      aiLabelCalls += 1;
      throw new Error("本地打标不得调用模型");
    },
    stats: () => ({ cache_hits: 0, requests: 0, failures: 0 }),
  };
  const labeler = createLabeler({ store, ai, localLabel, localVersion: LOCAL_LABEL_VERSION });
  const enqueues = [];
  const spyLabeler = {
    ...labeler,
    enqueue(items, options) {
      enqueues.push({ ids: items.map((item) => item.content_id), options });
      return labeler.enqueue(items, options);
    },
  };
  const app = createApp({ store, labeler: spyLabeler, analyze: null, clock: { now: () => NOW }, port: 0, windowDays: 7 });

  const title = "有性生殖：自私的博弈";
  const url = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
  const contentId = contentIdFor("bilibili", canonicalizeUrl(url));

  const home = await callApp(app, "POST", "/api/ingest", {
    session_id: "s-page-tags",
    page_context: "home",
    url: "https://www.bilibili.com/",
    observed_at: NOW,
    cards: [{ title, url }],
    actions: [],
    page: null,
  });
  assert.equal(home.status, 200);

  const unknown = await waitFor(() => {
    const item = store.getItem(contentId);
    return item?.annotation?.status === "unknown" ? item : null;
  });
  assert.equal(unknown.annotation.label_version, LOCAL_LABEL_VERSION);
  assert.deepEqual(unknown.topics, []);
  assert.equal(enqueues.length, 1);

  // 视频页没有带来新元信息：unknown 不重复入队。
  const barePage = await callApp(app, "POST", "/api/ingest", {
    session_id: "s-page-tags",
    page_context: "video_related",
    url,
    observed_at: NOW + 1000,
    cards: [],
    actions: [],
    page: { title, url, author: "某UP", desc: "", comments: [], tags: [] },
  });
  assert.equal(barePage.status, 200);
  assert.equal(enqueues.length, 1, "没有新增 desc/tags 时不强制重标");
  assert.equal(store.getItem(contentId).annotation.status, "unknown");

  // 视频页补入 tags/desc：强制重新入队并重标为「知识」。
  const page = await callApp(app, "POST", "/api/ingest", {
    session_id: "s-page-tags",
    page_context: "video_related",
    url,
    observed_at: NOW + 2000,
    cards: [],
    actions: [],
    page: {
      title,
      url,
      author: "某UP",
      desc: "这一期讲演化与物种背后的基因故事，从细胞到分子的科普。",
      comments: [],
      tags: ["科学科普"],
    },
  });
  assert.equal(page.status, 200);

  const relabeled = await waitFor(() => {
    const item = store.getItem(contentId);
    return item?.annotation?.status === "local" ? item : null;
  });
  assert.equal(relabeled.annotation.category, "知识");
  assert.equal(relabeled.annotation.label_version, LOCAL_LABEL_VERSION);
  assert.deepEqual(relabeled.topics.map((t) => t.t).sort(), ["science", "study"]);
  assert.deepEqual(relabeled.tags, ["科学科普"]);
  assert.equal(relabeled.value_notes.content_type, "资讯");
  assert.deepEqual(relabeled.facets, []);

  const forcedCall = enqueues[enqueues.length - 1];
  assert.equal(forcedCall.options?.force, true, "第二次入队应带 force: true");
  assert.ok(forcedCall.ids.includes(contentId));
  assert.equal(aiLabelCalls, 0);
});

test("contentTypeOf：教材/系统课程判「课程」，科普与生活/数码知识视频不误伤", () => {
  assert.equal(contentTypeOf({ title: "【高考系统课】化学反应原理" }, "知识"), "课程");
  assert.equal(contentTypeOf({ title: "光合作用知识详解【高中生物必修1】" }, "知识"), "课程");
  assert.equal(contentTypeOf({ title: "普通标题", desc: "人教版同步讲义" }, "知识"), "课程");
  assert.equal(contentTypeOf({ title: "普通标题", tags: ["系统课"] }, "科技"), "课程");
  assert.equal(contentTypeOf({ title: "【慕课】数据结构" }, "科技"), "课程");
  assert.equal(contentTypeOf({ title: "第3讲 细胞结构" }, "知识"), "课程");
  assert.notEqual(contentTypeOf({ title: "第3讲 晚餐吃什么" }, "美食"), "课程", "第 N 讲还需主题属知识/科技");

  const notCourse = [
    "有性生殖：基因的自私博弈",
    "困扰男性100年的问题？？小便池飞溅被终结了！",
    "为什么天空是蓝色的？一个视频讲透瑞利散射原理",
    "手机散热原理科普：为什么玩游戏会发烫",
    "揭秘：家里那点化学知识其实没那么可怕",
  ];
  for (const title of notCourse) {
    assert.notEqual(contentTypeOf({ title }, "知识"), "课程", title);
    assert.notEqual(contentTypeOf({ title }, "科技"), "课程", title);
  }

  // 评测优先级仍在课程之前。
  assert.equal(contentTypeOf({ title: "【高考系统课】化学反应原理 实测测评" }, "知识"), "评测");
});
