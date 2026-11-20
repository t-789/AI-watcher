// 分类覆盖率测量 + 词表迭代工具（手动运行）
//   node tests/stream-analysis/measure-classify.mjs <mine.db 路径> [lexicon.json 路径]
// 作用：拿真实采集到的标题，看当前分类器能认出多少、认不出的是哪些、错在哪。

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { createTitleInferencer } from "../../src/core/stream-analysis/title-infer.js";
import { createClassifier } from "../../src/core/stream-analysis/category.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");

const dbPath = process.argv[2];
const lexPath = process.argv[3] ?? join(ROOT, "config/stream-analysis/lexicon.json");
if (!dbPath) {
  console.error("用法: node tests/stream-analysis/measure-classify.mjs <mine.db> [lexicon.json]");
  process.exit(1);
}

const lexicon = JSON.parse(readFileSync(lexPath, "utf8"));
const category = JSON.parse(readFileSync(join(ROOT, "config/stream-analysis/category.json"), "utf8"));
const infer = createTitleInferencer(lexicon);
const clf = createClassifier(category);

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare("SELECT bvid, title, up_name, cat_l1, cat_source FROM mine_items").all();
db.close();

let known = 0;
const unknown = [];
const bySource = {};
const byCat = {};

for (const r of rows) {
  const base = clf.classify({ tid: null, tid_v2: null, tname: null });
  let cls = base;
  if (!cls.cat_l1 && r.title) {
    const g = infer.infer({ title: r.title, upName: r.up_name });
    if (g.cat_l1) cls = { cat_l1: g.cat_l1, cat_source: "inferred", cat_conf: g.cat_conf };
  }
  if (cls.cat_l1) {
    known += 1;
    bySource[cls.cat_source] = (bySource[cls.cat_source] ?? 0) + 1;
    byCat[cls.cat_l1] = (byCat[cls.cat_l1] ?? 0) + 1;
  } else {
    unknown.push(r);
  }
}

const rate = rows.length ? known / rows.length : 0;
console.log("样本数:", rows.length);
console.log("可归类:", known, "→", (rate * 100).toFixed(1) + "%");
console.log("来源分布:", JSON.stringify(bySource));
console.log("类别分布:", JSON.stringify(byCat, null, 0));
console.log("");
console.log("已分类明细（抽查错分）：");
for (const r of rows) {
  const base = clf.classify({ tid: null, tid_v2: null, tname: null });
  let cls = base;
  if (!cls.cat_l1 && (r.title || r.up_name)) {
    const g = infer.infer({ title: r.title, upName: r.up_name });
    if (g.cat_l1) cls = g;
  }
  if (cls.cat_l1) console.log("  [" + cls.cat_l1 + "] " + String(r.title ?? "").slice(0, 46));
}
console.log("");
console.log("认不出的标题（" + unknown.length + " 条）：");
for (const r of unknown) {
  console.log("  · " + String(r.title ?? "").slice(0, 60) + "    [UP] " + String(r.up_name ?? ""));
}
