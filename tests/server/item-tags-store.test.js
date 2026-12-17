// 页面标签是新的兼容增补字段：新库可直接写，旧库启动时补列，已有行默认空数组。
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createStore } from "../../src/server/store.js";

test("items.tags 写入、读取并保留页面标签", (t) => {
  const store = createStore();
  t.after(() => store.close());
  store.upsertItem({
    content_id: "tag-1",
    platform: "bilibili",
    canonical_key: "tag-1",
    title: "有性生殖：基因的自私博弈",
    url: "https://www.bilibili.com/video/BV1Ke1tzXEVr/",
    tags: ["真核生物", "生命科学"],
    annotation: { status: "pending" },
  });
  assert.deepEqual(store.getItem("tag-1").tags, ["真核生物", "生命科学"]);
});

test("旧版 items 表没有 tags 列时，启动时自动增补且旧行默认空数组", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aiwatcher-tags-"));
  const file = join(dir, "old.db");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE items (content_id TEXT PRIMARY KEY, platform TEXT NOT NULL, canonical_key TEXT NOT NULL, title TEXT, url TEXT, source_id TEXT, source_name TEXT, duration_s REAL, view_count INTEGER, danmaku_count INTEGER, published_at INTEGER, fetched_at INTEGER, desc_text TEXT, comments TEXT, topics TEXT, facets TEXT, value_notes TEXT, origin TEXT, annotation TEXT)");
  old.exec("INSERT INTO items (content_id,platform,canonical_key,title,url) VALUES ('old', 'bilibili', 'old', '旧条目', '')");
  old.close();
  const store = createStore({ file });
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(store.getItem("old").tags, []);
  store.upsertItem({ content_id: "new", platform: "bilibili", canonical_key: "new", title: "新条目", tags: ["演化"] });
  assert.deepEqual(store.getItem("new").tags, ["演化"]);
});
