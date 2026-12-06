// 分类成功率诊断：先看清「未知」是怎么来的，再决定要不要加类目。
// 用法：node tools/category-diagnose.mjs --db <path/to/mine.db> [--top 20]
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

const args = process.argv.slice(2);
const get = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const dbPath = get("--db", "");
const topN = Number(get("--top", "20"));
if (!dbPath || !existsSync(dbPath)) {
  console.error("缺少 --db 或文件不存在：" + dbPath);
  process.exit(2);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const cols = db.prepare("PRAGMA table_info(mine_items)").all().map((c) => c.name);
const has = (c) => cols.includes(c);

const total = db.prepare("SELECT COUNT(*) AS n FROM mine_items").get().n;
const bySource = has("cat_source")
  ? db.prepare("SELECT cat_source AS k, COUNT(*) AS n FROM mine_items GROUP BY cat_source ORDER BY n DESC").all()
  : [];
const byCat = has("cat_l1")
  ? db.prepare("SELECT COALESCE(cat_l1,'(null)') AS k, COUNT(*) AS n FROM mine_items GROUP BY cat_l1 ORDER BY n DESC").all()
  : [];
const unknown = db.prepare("SELECT COUNT(*) AS n FROM mine_items WHERE cat_l1 IS NULL").get().n;

console.log("库：" + dbPath);
console.log("items：" + total + "，未知：" + unknown + "（" + (total ? (unknown / total * 100).toFixed(1) : "0") + "%）");
console.log("已知率：" + (total ? ((1 - unknown / total) * 100).toFixed(1) : "0") + "%");
console.log("\n按 cat_source：");
for (const r of bySource) console.log("  " + r.k + " = " + r.n);
console.log("\n按 cat_l1（前 " + topN + "）：");
for (const r of byCat.slice(0, topN)) console.log("  " + r.k + " = " + r.n);

// 关键判断：未知里有多少是「根本没带分区信息」，多少是「带了但没映射」
if (has("tid")) {
  const tids = db.prepare("SELECT tid AS t, COUNT(*) AS n FROM mine_items WHERE cat_l1 IS NULL GROUP BY tid ORDER BY n DESC LIMIT ?").all(topN);
  console.log("\n未知项里的 tid（前 " + topN + "）：");
  if (tids.length === 0) console.log("  （无）");
  for (const r of tids) console.log("  tid=" + (r.t ?? "(null)") + " = " + r.n);
} else {
  console.log("\n（mine_items 没有 tid 列：说明采集端没上报分区号，未知主要来自\"无分区信息\"）");
}
db.close();
