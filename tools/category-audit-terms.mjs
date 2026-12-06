// 词表审计：给词表里每个词算「它在训练半上的精确率」，把长期的坑词挑出来。
//
// 为什么需要：词表里既有学出来的词，也有最早手写的词；学习器只审自己挑的词，
// 手写的老词没人审。像「挑战」「生存」这种泛用词，会在"我的世界生存挑战"这类标题上
// 以多打少，把游戏判成生活。
//
// 口径：只看那些「关键词表给出了类目」的标题；对某个词，统计命中它、且最终判成它那一类的标题里，
// 判对的占比。样本太少（< min-support）不下结论，不动它。
//
// 用法：
//   node tools/category-audit-terms.mjs --corpus ignore/temp/corpus-aug --config-dir config/stream-analysis \
//     --out ignore/temp/drop.json [--min-support 10] [--min-precision 0.6]

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTitleInferencer } from "../src/core/stream-analysis/title-infer.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const RANK = { douga: "动画", guochuang: "动画", kekai: "动画", music: "音乐", dance: "舞蹈", game: "游戏", knowledge: "知识", tech: "科技", life: "生活", food: "美食", cinephile: "影视", fashion: "时尚", information: "资讯", ent: "其他", sports: "体育", auto: "生活", animal: "生活" };
const REGION = { "动画": "动画", "游戏": "游戏", "知识": "知识", "科技": "科技", "生活": "生活", "美食": "美食", "影视": "影视", "音乐": "音乐", "舞蹈": "舞蹈", "时尚": "时尚", "资讯": "资讯", "娱乐": "其他", "运动": "体育", "汽车": "生活", "动物": "生活" };

function parseArgs(argv) {
  const out = {
    corpus: "ignore/temp/corpus-aug",
    configDir: "config/stream-analysis",
    out: "ignore/temp/drop.json",
    minSupport: 10,
    minPrecision: 0.6,
    holdout: 0.3,
    show: 25,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--corpus") out.corpus = argv[++i];
    else if (a === "--config-dir") out.configDir = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--min-support") out.minSupport = Number(argv[++i]);
    else if (a === "--min-precision") out.minPrecision = Number(argv[++i]);
    else if (a === "--holdout") out.holdout = Number(argv[++i]);
    else if (a === "--show") out.show = Number(argv[++i]);
    else if (a === "--help") {
      console.log("node tools/category-audit-terms.mjs [--corpus <dir>] [--config-dir <dir>] [--out <file>] [--min-support 10] [--min-precision 0.6]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

const bucketOf = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i += 1) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 1000 / 1000; };

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configDir = resolve(ROOT, args.configDir);
  const lexicon = JSON.parse(readFileSync(join(configDir, "lexicon.json"), "utf8"));
  const infer = createTitleInferencer(lexicon);
  const termClass = new Map();
  for (const [cls, terms] of Object.entries(lexicon.classes ?? {})) {
    for (const term of terms) termClass.set(String(term).toLowerCase(), cls);
  }

  const rows = [];
  const seen = new Set();
  for (const spec of String(args.corpus).split(",").map((s) => s.trim()).filter(Boolean)) {
    const file = join(resolve(ROOT, spec), "items.jsonl");
    if (!existsSync(file)) throw new Error("找不到语料: " + file);
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (!row.bvid || seen.has(row.bvid)) continue;
      seen.add(row.bvid);
      rows.push(row);
    }
  }
  const labelOf = (r) => RANK[r.source_label] ?? REGION[r.source_label] ?? null;
  // 只在训练半上审计（与学习器同口径），留出半不参与
  const train = rows.filter((r) => labelOf(r) && bucketOf(String(r.bvid)) >= args.holdout);

  const stats = new Map();
  for (const row of train) {
    const truth = labelOf(row);
    const res = infer.infer({ title: row.title, upName: row.up_name });
    if (!res.cat_l1) continue;
    for (const term of res.hits) {
      const key = String(term).toLowerCase();
      const cls = termClass.get(key);
      if (!cls || cls !== res.cat_l1) continue; // 只看"这个词所在类就是最终结论"的情况
      let s = stats.get(key);
      if (!s) { s = { cls, right: 0, wrong: 0, wrongTo: new Map() }; stats.set(key, s); }
      if (res.cat_l1 === truth) s.right += 1;
      else { s.wrong += 1; s.wrongTo.set(truth, (s.wrongTo.get(truth) ?? 0) + 1); }
    }
  }

  const drop = {};
  const suspects = [];
  for (const [term, s] of stats) {
    const total = s.right + s.wrong;
    if (total < args.minSupport) continue;
    const precision = s.right / total;
    if (precision >= args.minPrecision) continue;
    drop[term] = { precision: Number(precision.toFixed(2)), total, right: s.right, wrong: s.wrong, class: s.cls, wrong_to: Object.fromEntries(s.wrongTo) };
    suspects.push({ term, ...drop[term] });
  }
  suspects.sort((a, b) => a.precision - b.precision || b.total - a.total);
  console.log("审计了 " + stats.size + " 个词（训练半 " + train.length + " 条），低于 " + args.minPrecision + " 且样本 ≥ " + args.minSupport + " 的有 " + suspects.length + " 个：");
  for (const s of suspects.slice(0, args.show)) {
    console.log("  " + s.term.padEnd(6, "　") + " 在 " + s.class + "  " + s.right + "/" + s.total + " 对  精确率 " + (s.precision * 100).toFixed(0) + "%");
  }
  writeFileSync(resolve(ROOT, args.out), JSON.stringify(drop, null, 1) + "\n");
  console.log("写出 " + args.out + "（" + Object.keys(drop).length + " 个词）");
}

main();
