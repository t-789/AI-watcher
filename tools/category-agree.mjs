// 首页样本一致性打分：量「分类器 vs 独立标注者」。
//
// 首页 feed 没有分区标签（平台不在卡片上写分区），所以参照是两位标注者的多数意见。
// 这样量出来的东西更接近真实使用：用户看到的就是这批标题。
//
// 输出：
//   已知率       分类器给出类目的比例（这是产品真正在意的覆盖）
//   一致率       分类器敢判的里面，与多数意见相同的比例
//   漏判但可判   标注者敢判、分类器给 null 的比例（这是下一步要补的缺口）
//   误判         分类器敢判但标注意见不同
//
// 用法：
//   node tools/category-agree.mjs --dir ignore/temp/home-sample --corpus ignore/temp/category-corpus \
//     --config-dir config/stream-analysis

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTitleInferencer } from "../src/core/stream-analysis/title-infer.js";
import { createTextModel } from "../src/core/stream-analysis/text-model.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = {
    dir: "ignore/temp/home-sample",
    corpus: "ignore/temp/category-corpus",
    configDir: "config/stream-analysis",
    textModel: null,
    margin: null,
    show: 0,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dir") out.dir = argv[++i];
    else if (a === "--corpus") out.corpus = argv[++i];
    else if (a === "--config-dir") out.configDir = argv[++i];
    else if (a === "--text-model") out.textModel = argv[++i];
    else if (a === "--margin") out.margin = Number(argv[++i]);
    else if (a === "--show") out.show = Number(argv[++i]);
    else if (a === "--help") {
      console.log("node tools/category-agree.mjs --dir <样本目录> --corpus <语料目录> --config-dir <配置目录> [--text-model <text-classifier.json>] [--margin <n>] [--show n]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

function readJsonlMap(file) {
  const map = new Map();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    map.set(String(row.id), row);
  }
  return map;
}

const pct = (a, b) => (b === 0 ? "—" : (a / b * 100).toFixed(1) + "%");

function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = resolve(ROOT, args.dir);
  const manifestFile = join(dir, "manifest.jsonl");
  const manifest = readJsonlMap(manifestFile);
  const labelsA = readJsonlMap(join(dir, "label-A-home.jsonl"));
  const labelsB = readJsonlMap(join(dir, "label-B-home.jsonl"));
  if (!manifest.size) throw new Error("找不到 " + manifestFile);

  const lexicon = JSON.parse(readFileSync(join(resolve(ROOT, args.configDir), "lexicon.json"), "utf8"));
  const infer = createTitleInferencer(lexicon);
  // 第二段：静态权重表（可选）。给了就按产品里的顺序走：先关键词，再权重表。
  let textModel = null;
  if (args.textModel) {
    const raw = JSON.parse(readFileSync(resolve(ROOT, args.textModel), "utf8"));
    // 门槛默认取冻结基准（本配置目录或仓库里那份），--margin 只用于评测时扫点
    const local = join(resolve(ROOT, args.configDir), "baseline.json");
    const repo = join(ROOT, "config/stream-analysis/baseline.json");
    const baselineFile = existsSync(local) ? local : (existsSync(repo) ? repo : null);
    const baseline = baselineFile ? JSON.parse(readFileSync(baselineFile, "utf8")).constants ?? {} : undefined;
    const override = args.margin != null ? { ...(baseline ?? {}), TEXT_MODEL_MARGIN_MIN: args.margin } : baseline;
    textModel = createTextModel(raw, override);
  }

  let known = 0, judged = 0, correct = 0, wrong = 0, missed = 0, bothUnsure = 0;
  let byKeyword = 0, byModel = 0;
  const wrongList = [];
  const missList = [];

  for (const [id, row] of manifest) {
    const la = labelsA.get(id)?.class ?? "";
    const lb = labelsB.get(id)?.class ?? "";
    const a = la && la !== "不确定" ? la : null;
    const b = lb && lb !== "不确定" ? lb : null;
    // 多数意见：两人一致才当参照；两人不一致时只记一致率，不当对错
    const agree = a && b && a === b ? a : null;
    const anyJudged = a || b;
    let guess = infer.infer({ title: row.title, upName: row.up_name }).cat_l1;
    if (guess) byKeyword += 1;
    else if (textModel) {
      guess = textModel.classify({ title: row.title, upName: row.up_name }).cat_l1;
      if (guess) byModel += 1;
    }

    if (guess) {
      known += 1;
      if (agree) {
        judged += 1;
        if (guess === agree) correct += 1;
        else { wrong += 1; if (wrongList.length < 60) wrongList.push({ id, title: row.title, guess, agree, a: la, b: lb }); }
      }
    } else if (anyJudged) {
      missed += 1;
      if (missList.length < 60) missList.push({ id, title: row.title, a: la, b: lb });
    } else {
      bothUnsure += 1;
    }
  }

  const n = manifest.size;
  console.log("配置        " + args.configDir + (args.textModel ? " + " + args.textModel : "（只用关键词）"));
  console.log("样本        " + n + " 条真实首页标题");
  console.log("已知率      " + pct(known, n) + "  （" + known + "/" + n + (textModel ? "；关键词 " + byKeyword + "，权重表补 " + byModel : "") + "）");
  console.log("一致率      " + pct(correct, judged) + "  （两人一致 " + judged + " 条里判对 " + correct + "）");
  console.log("误判        " + wrong + " 条；漏判但标注者能判 " + missed + " 条；两边都没把握 " + bothUnsure + " 条");
  if (args.show > 0) {
    console.log("\n误判示例:");
    for (const x of wrongList.slice(0, args.show)) console.log("  [" + x.guess + " ≠ " + x.agree + "] " + x.title.slice(0, 52));
    console.log("\n漏判示例（标注者能判）:");
    for (const x of missList.slice(0, args.show)) console.log("  [" + (x.a || x.b) + "] " + x.title.slice(0, 52));
  }
}

main();
