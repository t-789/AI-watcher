// 二段分类器的离线训练：标题字 n-gram 的多项逻辑回归。
//
// 训练完把权重写成一张静态表（config/stream-analysis/text-classifier.json），
// 运行时只做"查表 + 加法"，不训练、不联网、不调模型。
//
// 训练与评测严格分开：按 bvid 稳定散列留出一部分，学习器完全看不到；
// 阈值（margin / 最少命中特征数）在留出集上扫描，取满足目标精确率的最大覆盖。
//
// 用法：
//   node tools/category-text-train.mjs --corpus ignore/temp/category-corpus \
//     --out ignore/temp/text-model --holdout 0.3 --target-precision 0.7

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { titleFeatures, upNameFeatures } from "../src/core/stream-analysis/text-model.js";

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
  const out = {
    corpus: "ignore/temp/category-corpus",
    out: "ignore/temp/text-model",
    holdout: 0.3,
    epochs: 30,
    lr: 0.6,
    l2: 1e-5,
    targetPrecision: 0.7,
    minFeatures: 3,
    minWeight: 0.01,
    minDf: 3,
    balance: false,
    seed: 20261205,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--corpus") out.corpus = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--holdout") out.holdout = Number(argv[++i]);
    else if (a === "--epochs") out.epochs = Number(argv[++i]);
    else if (a === "--lr") out.lr = Number(argv[++i]);
    else if (a === "--l2") out.l2 = Number(argv[++i]);
    else if (a === "--target-precision") out.targetPrecision = Number(argv[++i]);
    else if (a === "--min-features") out.minFeatures = Number(argv[++i]);
    else if (a === "--min-weight") out.minWeight = Number(argv[++i]);
    else if (a === "--min-df") out.minDf = Number(argv[++i]);
    else if (a === "--balance") out.balance = true;
    else if (a === "--seed") out.seed = Number(argv[++i]);
    else if (a === "--help") {
      console.log("node tools/category-text-train.mjs --corpus <dir> --out <dir> [--holdout 0.3] [--epochs 30] [--lr 0.6] [--l2 1e-5] [--target-precision 0.7] [--min-features 3]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

function bucketOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000 / 1000;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function readCorpus(spec) {
  const rows = [];
  const seen = new Set();
  for (const dir of String(spec).split(",").map((s) => s.trim()).filter(Boolean)) {
    const file = join(resolve(ROOT, dir), "items.jsonl");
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
  return rows;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rows = readCorpus(args.corpus);
  const labelOf = (row) => RANK_CLASS[row.source_label] ?? REGION_CLASS[row.source_label] ?? null;
  const labeled = rows.filter((r) => labelOf(r) && r.title);
  const train = labeled.filter((r) => bucketOf(String(r.bvid)) >= args.holdout);
  const test = labeled.filter((r) => bucketOf(String(r.bvid)) < args.holdout);
  const classes = [...new Set(labeled.map(labelOf))].sort();
  const K = classes.length;
  const idx = new Map(classes.map((c, i) => [c, i]));
  console.log("样本 " + labeled.length + " 条（训练 " + train.length + " / 留出 " + test.length + "），类别 " + K + " 个");

  const weights = new Map();
  const bias = new Float64Array(K);
  const rng = makeRng(args.seed);

  const featurize = (row) => {
    const set = new Set(titleFeatures(row.title));
    for (const f of upNameFeatures(row.up_name)) set.add(f);
    return [...set];
  };
  // 只保留在训练集里出现足够多次的特征：出现一两次的特征只会把权重贴到个别标题上
  const df = new Map();
  for (const row of train) for (const f of featurize(row)) df.set(f, (df.get(f) ?? 0) + 1);
  const usable = (f) => (df.get(f) ?? 0) >= args.minDf;
  console.log("特征去重 " + df.size + " 个，出现 ≥" + args.minDf + " 次的 " + [...df.values()].filter((n) => n >= args.minDf).length + " 个");
  // 每条的可用特征先算好，训练时不再重复过滤
  const docFeats = new Map(train.map((row) => [row, featurize(row).filter(usable)]));
  // 类别不均衡时按类别给样本加权（可选）：否则大类会把所有模糊标题吸过去
  const classCount = new Map();
  for (const row of train) classCount.set(labelOf(row), (classCount.get(labelOf(row)) ?? 0) + 1);
  const sampleWeight = (cls) => (args.balance
    ? Math.min(3, Math.max(0.3, train.length / (K * (classCount.get(cls) ?? 1))))
    : 1);
  for (let epoch = 0; epoch < args.epochs; epoch += 1) {
    const order = [...train];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const lr = args.lr / (1 + epoch * 0.25);
    for (const row of order) {
      const y = idx.get(labelOf(row));
      const feats = docFeats.get(row);
      const scores = new Float64Array(K);
      for (let c = 0; c < K; c += 1) scores[c] = bias[c];
      for (const f of feats) {
        const w = weights.get(f);
        if (!w) continue;
        for (let c = 0; c < K; c += 1) scores[c] += w[c];
      }
      let max = -Infinity;
      for (let c = 0; c < K; c += 1) if (scores[c] > max) max = scores[c];
      let sum = 0;
      const p = new Float64Array(K);
      for (let c = 0; c < K; c += 1) { p[c] = Math.exp(scores[c] - max); sum += p[c]; }
      for (let c = 0; c < K; c += 1) {
        const g = (p[c] / sum - (c === y ? 1 : 0)) * sampleWeight(labelOf(row));
        if (Math.abs(g) < 1e-6) continue;
        bias[c] -= lr * g;
        for (const f of feats) {
          let w = weights.get(f);
          if (!w) { w = new Float64Array(K); weights.set(f, w); }
          w[c] -= lr * (g + args.l2 * w[c]);
        }
      }
    }
  }

  // 只保留有分量的权重，控制表大小
  const kept = new Map();
  for (const [f, w] of weights) {
    if (!usable(f)) continue;
    const rowsOut = [];
    for (let c = 0; c < K; c += 1) {
      if (Math.abs(w[c]) >= args.minWeight) rowsOut.push([classes[c], Math.round(w[c] * 1000) / 1000]);
    }
    if (rowsOut.length) kept.set(f, rowsOut);
  }

  const scoreOne = (title, upName) => {
    const feats = [...new Set(titleFeatures(title))];
    for (const f of upNameFeatures(upName)) feats.push(f);
    const scores = new Map(classes.map((c, i) => [c, bias[i]]));
    let hit = 0;
    for (const f of feats) {
      const per = kept.get(f);
      if (!per) continue;
      hit += 1;
      for (const [cls, w] of per) scores.set(cls, scores.get(cls) + w);
    }
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { top: ranked[0][0], margin: ranked[0][1] - ranked[1][1], hit };
  };

  const scored = test.map((row) => ({ truth: labelOf(row), ...scoreOne(row.title, row.up_name) }));
  const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + "%" : "—");
  console.log("\nmargin 最少特征  已知率   判对率   真正认出  已判数");
  const grid = [];
  for (const minF of [args.minFeatures]) {
    for (const m of [0, 0.5, 1, 1.5, 2, 2.5, 3, 4]) {
      const known = scored.filter((x) => x.margin >= m && x.hit >= minF);
      const correct = known.filter((x) => x.top === x.truth).length;
      const precision = known.length ? correct / known.length : 0;
      grid.push({ margin: m, minF, known: known.length, correct, precision, coverage: correct / scored.length });
      console.log(String(m).padStart(5) + String(minF).padStart(9) + " " + pct(known.length, scored.length).padStart(8)
        + " " + pct(correct, known.length).padStart(8) + " " + pct(correct, scored.length).padStart(9) + String(known.length).padStart(8));
    }
  }

  // 选操作点：在满足目标精确率的前提下，取覆盖最大的那个
  const okGrid = grid.filter((g) => g.precision >= args.targetPrecision && g.known > 0);
  const pick = okGrid.sort((a, b) => b.coverage - a.coverage || a.margin - b.margin)[0]
    ?? grid.slice().sort((a, b) => b.precision - a.precision)[0];
  console.log("\n选定操作点：margin ≥ " + pick.margin + "，最少命中 " + pick.minF + " 个特征 → "
    + "已知 " + pct(pick.known, scored.length) + "，判对 " + pct(pick.precision * 100, 100));

  const model = {
    version: 1,
    source: "tools/category-text-train.mjs 用真实分区页标题训练的线性权重表；运行时只查表",
    trained_on: { rows: train.length, classes: K, holdout: args.holdout },
    op: { margin_min: pick.margin, min_features: pick.minF, conf: 0.45 },
    classes,
    bias: Object.fromEntries(classes.map((c, i) => [c, Math.round(bias[i] * 1000) / 1000])),
    weights: Object.fromEntries(kept),
  };
  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });
  const text = JSON.stringify(model);
  writeFileSync(join(outDir, "text-classifier.json"), text);
  console.log("特征 " + kept.size + " 个，写出 " + join(args.out, "text-classifier.json") + "（" + (text.length / 1024).toFixed(0) + " KB）");
}

main();
