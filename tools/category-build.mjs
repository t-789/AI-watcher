// 类目识别的一键流水线：合语料 → 学词表 → 训练权重表 → 装进配置 → 出对比数字。
//
// 这一步是"离线离线"的：只在开发机跑，产物是两份静态文件
// （config/stream-analysis/lexicon.json 与 text-classifier.json）。
// 运行时的产品只读这两份表，不训练、不联网、不调模型。
//
// 用法：
//   node tools/category-build.mjs --corpus ignore/temp/category-corpus,ignore/temp/corpus3 \
//     --home ignore/temp/home-sample [--install] [--margin 2]
//
// 不给 --install 时只写到 ignore/temp/category-build-out/，不动仓库配置。

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = {
    corpus: "ignore/temp/category-corpus",
    home: "ignore/temp/home-sample",
    out: "ignore/temp/category-build-out",
    install: false,
    holdout: 0.3,
    minDf: 3,
    precision: 0.72,
    topK: 400,
    minUps: 3,
    minChi2: 12,
    modelMinDf: 3,
    modelMinWeight: 0.02,
    l2: 5e-5,
    margin: null,
    before: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--corpus") out.corpus = next();
    else if (a === "--home") out.home = next();
    else if (a === "--out") out.out = next();
    else if (a === "--install") out.install = true;
    else if (a === "--holdout") out.holdout = Number(next());
    else if (a === "--min-df") out.minDf = Number(next());
    else if (a === "--precision") out.precision = Number(next());
    else if (a === "--top-k") out.topK = Number(next());
    else if (a === "--min-ups") out.minUps = Number(next());
    else if (a === "--min-chi2") out.minChi2 = Number(next());
    else if (a === "--model-min-df") out.modelMinDf = Number(next());
    else if (a === "--model-min-weight") out.modelMinWeight = Number(next());
    else if (a === "--l2") out.l2 = Number(next());
    else if (a === "--margin") out.margin = Number(next());
    else if (a === "--before") out.before = next();
    else if (a === "--help") {
      console.log("node tools/category-build.mjs --corpus <目录,目录> [--home <样本目录>] [--install] [--margin 2]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

function run(script, args) {
  const res = spawnSync(process.execPath, [join(ROOT, "tools", script), ...args], { cwd: ROOT, encoding: "utf8" });
  const text = (res.stdout ?? "") + (res.stderr ?? "");
  if (res.status !== 0) {
    console.error(text.slice(-2000));
    throw new Error(script + " 退出码 " + res.status);
  }
  return text;
}

function grep(text, pattern) {
  return text.split("\n").filter((line) => pattern.test(line)).map((line) => line.trim());
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });
  const dirs = String(args.corpus).split(",").map((s) => s.trim()).filter(Boolean);

  // 1) 合语料（同一 bvid 只留第一条）
  const seen = new Set();
  const rows = [];
  for (const dir of dirs) {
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
  const mergedDir = join(outDir, "corpus");
  mkdirSync(mergedDir, { recursive: true });
  writeFileSync(join(mergedDir, "items.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const byKind = {};
  for (const r of rows) byKind[r.source_kind] = (byKind[r.source_kind] ?? 0) + 1;
  console.log("[build] 语料 " + rows.length + " 条 " + JSON.stringify(byKind));

  // 2) 学词表
  console.log("\n[build] 1/3 学关键词表");
  const lexLog = run("category-learn.mjs", [
    "--corpus", join(outDir, "corpus"), "--out", join(outDir, "lexicon"),
    "--holdout", String(args.holdout), "--min-df", String(args.minDf),
    "--precision", String(args.precision), "--top-k", String(args.topK),
    "--min-ups", String(args.minUps), "--min-chi2", String(args.minChi2),
  ]);
  for (const line of grep(lexLog, /保留|写出|可学样本/)) console.log("  " + line);

  // 3) 训练权重表
  console.log("\n[build] 2/3 训练标题权重表");
  const modelLog = run("category-text-train.mjs", [
    "--corpus", join(outDir, "corpus"), "--out", join(outDir, "text"),
    "--holdout", String(args.holdout), "--min-df", String(args.modelMinDf),
    "--min-weight", String(args.modelMinWeight), "--l2", String(args.l2),
  ]);
  for (const line of grep(modelLog, /特征去重|选定操作点|写出/)) console.log("  " + line);

  // 4) 装进配置（或只放临时目录）
  const targetDir = args.install ? join(ROOT, "config/stream-analysis") : outDir;
  copyFileSync(join(outDir, "lexicon/lexicon.json"), join(targetDir, "lexicon.json"));
  copyFileSync(join(outDir, "text/text-classifier.json"), join(targetDir, "text-classifier.json"));
  if (!args.install) {
    // 评测脚本要一个完整的配置目录，类目表直接沿用仓库里的
    copyFileSync(join(ROOT, "config/stream-analysis/category.json"), join(outDir, "category.json"));
  }
  console.log("\n[build] 3/3 配置已写入 " + (args.install ? "config/stream-analysis（仓库配置）" : args.out));

  // 5) 对比：留出集上的分类指标（真留出：只算没参与训练的那部分）
  console.log("\n[build] 对比（真留出：只算没参与训练的 " + (args.holdout * 100).toFixed(0) + "%，按分区标签算）");
  const rowsToShow = [];
  if (args.before) rowsToShow.push(["改动前（--before 指定的配置）", args.before, null]);
  rowsToShow.push(["新关键词表（不加权重表）", outDir, null]);
  rowsToShow.push(["新关键词表 + 权重表（产品口径）", outDir, join(outDir, "text-classifier.json")]);
  for (const [name, cfg, model] of rowsToShow) {
    const argv = ["--corpus", join(outDir, "corpus"), "--config-dir", cfg, "--holdout", String(args.holdout)];
    if (model) argv.push("--text-model", model);
    const log = run("category-eval.mjs", argv);
    const lines = grep(log, /已知率|判对\/已归类|真正认出/);
    console.log("  " + name + "：" + lines.join("；"));
  }

  // 6) 对比：真实首页样本上的一致性（有标注才跑）
  if (args.home && existsSync(join(resolve(ROOT, args.home), "label-A-home.jsonl"))) {
    console.log("\n[build] 对比（真实首页样本，按两位标注者的多数意见）");
    const margin = args.margin;
    const rowsToShow = [];
    if (args.before) rowsToShow.push(["改动前（--before 指定）", args.before, null]);
    rowsToShow.push(["新表（关键词 + 权重表，产品口径）", outDir, join(outDir, "text-classifier.json")]);
    for (const [name, cfg, model] of rowsToShow) {
      const argv = ["--dir", args.home, "--config-dir", cfg];
      if (model) argv.push("--text-model", model);
      if (model && margin != null) argv.push("--margin", String(margin));
      const log = run("category-agree.mjs", argv);
      const lines = grep(log, /已知率|一致率|误判/);
      console.log("  " + name + "：" + lines.join("；"));
    }
  }
}

main();
