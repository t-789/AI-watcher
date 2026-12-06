// 盲标样本生成：从语料里抽一批标题，剥掉真值，给独立的标注者判。
//
// 用途有两个：
//   1. 量「只看标题」这件事的天花板——如果标注者只能判到某个水平，
//      那词表再学也超不过它，目标就该按这个水平定。
//   2. 量分区标签本身的噪声——分区页偶尔会混进别区的内容。
//
// 用法：
//   node tools/category-sample.mjs --corpus ignore/temp/category-corpus --out ignore/temp/labeling --per-class 18

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const RANK_CLASS = {
  douga: "动画", guochuang: "动画", kekai: "动画",
  music: "音乐", dance: "舞蹈", game: "游戏",
  knowledge: "知识", tech: "科技", life: "生活", food: "美食",
  cinephile: "影视", fashion: "时尚", information: "资讯",
  ent: "其他", sports: "体育", auto: "生活", animal: "生活",
};
const REGION_CLASS = {
  "动画": "动画", "游戏": "游戏", "知识": "知识", "科技": "科技", "生活": "生活",
  "美食": "美食", "影视": "影视", "音乐": "音乐", "舞蹈": "舞蹈", "时尚": "时尚",
  "资讯": "资讯", "娱乐": "其他", "运动": "体育", "汽车": "生活", "动物": "生活",
};

function parseArgs(argv) {
  const out = { corpus: "ignore/temp/category-corpus", out: "ignore/temp/labeling", perClass: 18, seed: 20261205, home: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--corpus") out.corpus = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--per-class") out.perClass = Number(argv[++i]);
    else if (a === "--seed") out.seed = Number(argv[++i]);
    else if (a === "--home") out.home = Number(argv[++i]);
    else if (a === "--help") { console.log("node tools/category-sample.mjs --corpus <dir> --out <dir> --per-class <n>"); process.exit(0); }
    else throw new Error("未知参数: " + a);
  }
  return out;
}

// 可复现的伪随机（线性同余），不引依赖
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const category = JSON.parse(readFileSync(join(ROOT, "config/stream-analysis/category.json"), "utf8"));
  const byTname = new Map(Object.entries(category.by_tname ?? {}));
  const labelOf = (row) => {
    const slugHit = RANK_CLASS[row.source_label];
    if (slugHit) return slugHit;
    return REGION_CLASS[row.source_label] ?? byTname.get(row.source_label) ?? null;
  };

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

  const rng = makeRng(args.seed);
  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });

  // --home N：抽首页 feed（没有分区标签，用来量"真实首页分布下的已知率"），
  // 真值靠两位独立标注者的多数意见，不由分区页给。
  if (args.home > 0) {
    const pool = rows.filter((r) => r.source_kind === "home" && r.title);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, args.home);
    const blind = [];
    const manifest = [];
    picked.forEach((row, index) => {
      const id = "H" + String(index + 1).padStart(3, "0");
      const up = String(row.up_name ?? "").split(" · ")[0].split("·")[0].trim();
      blind.push({ id, title: row.title, up_name: up });
      manifest.push({ id, bvid: row.bvid, title: row.title, up_name: up });
    });
    writeFileSync(join(outDir, "blind.jsonl"), blind.map((x) => JSON.stringify(x)).join("\n") + "\n");
    writeFileSync(join(outDir, "manifest.jsonl"), manifest.map((x) => JSON.stringify(x)).join("\n") + "\n");
    writeFileSync(join(outDir, "truth.json"), "{}\n");
    writeFileSync(join(outDir, "README.txt"),
      "首页 feed 样本：没有分区真值，参照是两位独立标注者的多数意见。\n"
      + "样本 " + blind.length + " 条，seed=" + args.seed + "。\n");
    console.log("写出 " + blind.length + " 条首页样本到 " + args.out + "（来源 " + args.corpus + "）");
    return;
  }

  const byClass = new Map();
  for (const row of rows) {
    const cls = labelOf(row);
    if (!cls) continue;
    if (!byClass.has(cls)) byClass.set(cls, []);
    byClass.get(cls).push(row);
  }

  const picked = [];
  for (const [cls, list] of [...byClass.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    for (const row of shuffled.slice(0, args.perClass)) picked.push({ row, cls });
  }

  const blind = [];
  const truth = {};
  const manifest = [];
  picked.forEach((entry, index) => {
    const id = "S" + String(index + 1).padStart(3, "0");
    blind.push({ id, title: entry.row.title, up_name: entry.row.up_name ?? "" });
    manifest.push({ id, bvid: entry.row.bvid, title: entry.row.title, up_name: entry.row.up_name ?? "" });
    truth[id] = entry.cls;
  });
  writeFileSync(join(outDir, "blind.jsonl"), blind.map((x) => JSON.stringify(x)).join("\n") + "\n");
  writeFileSync(join(outDir, "manifest.jsonl"), manifest.map((x) => JSON.stringify(x)).join("\n") + "\n");
  writeFileSync(join(outDir, "truth.json"), JSON.stringify(truth, null, 1));
  writeFileSync(join(outDir, "README.txt"),
    "blind.jsonl 是给标注者看的（只有 title 和 up_name）；truth.json 是分区真值，标注时不要打开。\n"
    + "样本 " + blind.length + " 条，seed=" + args.seed + "。\n");
  console.log("写出 " + blind.length + " 条盲标样本到 " + args.out + "（来源 " + args.corpus + "）");
  console.log("各类抽样量: " + [...byClass.entries()].map(([k, v]) => k + ":" + Math.min(v.length, args.perClass)).join(" "));
}

main();
