// 类目识别评测：拿真实标题量「已知率」和「判对率」。
//
// 输入是 tools/category-harvest.mjs 采到的语料。语料里的 source_label 是平台分区
// （站在哪个分区页，列出来的就是那个分区的视频），所以它是标签，不是我们自己的判断。
//
// 判两件事：
//   已知率 known = 能归到某一类的条数 / 有标签的总条数
//   判对率 acc   = 判对的条数 / 能归类的条数（归不了的类型不算错，只算未覆盖）
//   覆盖率 cov   = 判对的条数 / 有标签的总条数（这才是"真正认出来"的比例）
//
// 用法：
//   node tools/category-eval.mjs --corpus ignore/temp/category-corpus
//   node tools/category-eval.mjs --corpus ... --config-dir ignore/temp/category-candidate
//   node tools/category-eval.mjs --corpus ... --holdout 0.35 --json ignore/temp/eval-before.json

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClassifier } from "../src/core/stream-analysis/category.js";
import { createTitleInferencer } from "../src/core/stream-analysis/title-infer.js";
import { createTextModel } from "../src/core/stream-analysis/text-model.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// 排行榜 slug → 12 类。这张表是「平台分区 → 我们的归并尺子」的映射，写在这里便于审阅。
const RANK_CLASS = {
  douga: "动画", guochuang: "动画", kekai: "动画",
  music: "音乐", dance: "舞蹈", game: "游戏",
  knowledge: "知识", tech: "科技", life: "生活", food: "美食",
  cinephile: "影视", fashion: "时尚", information: "资讯",
  ent: "其他", sports: "体育", auto: "生活", animal: "生活",
};

// 分区页顶层的分区名 → 12 类（子分区名走 category.json 的 by_tname）。
const REGION_CLASS = {
  "动画": "动画", "游戏": "游戏", "知识": "知识", "科技": "科技", "生活": "生活",
  "美食": "美食", "影视": "影视", "音乐": "音乐", "舞蹈": "舞蹈", "时尚": "时尚",
  "资讯": "资讯", "娱乐": "其他", "运动": "体育", "汽车": "生活", "动物": "生活",
};

function parseArgs(argv) {
  const out = {
    corpus: "ignore/temp/category-corpus",
    configDir: "config/stream-analysis",
    holdout: 0,
    json: null,
    perClass: false,
    examples: 0,
    textModel: null,
    margin: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--corpus") out.corpus = argv[++i];
    else if (arg === "--config-dir") out.configDir = argv[++i];
    else if (arg === "--holdout") out.holdout = Number(argv[++i]);
    else if (arg === "--json") out.json = argv[++i];
    else if (arg === "--per-class") out.perClass = true;
    else if (arg === "--examples") out.examples = Number(argv[++i]);
    else if (arg === "--text-model") out.textModel = argv[++i];
    else if (arg === "--margin") out.margin = Number(argv[++i]);
    else if (arg === "--help") {
      console.log("node tools/category-eval.mjs --corpus <dir> [--config-dir <dir>] [--holdout 0.3] [--json <file>] [--per-class] [--examples n]");
      process.exit(0);
    } else throw new Error("未知参数: " + arg);
  }
  return out;
}

/** 稳定散列：同一 bvid 每次都落在同一侧，训练/留出不随语料增长而漂移。 */
function bucketOf(bvid) {
  let h = 2166136261;
  for (let i = 0; i < bvid.length; i += 1) {
    h ^= bvid.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000 / 1000;
}

function labelClass(row, byTname) {
  // 排行榜和分区页都用同一套 slug 作标签；分区名（中文）走 REGION_CLASS 或 category.json 的 by_tname。
  const slugHit = RANK_CLASS[row.source_label];
  if (slugHit) return slugHit;
  const nameHit = REGION_CLASS[row.source_label] ?? byTname.get(row.source_label);
  if (nameHit) return nameHit;
  return null; // home 没有标签，只用来量已知率
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configDir = resolve(ROOT, args.configDir);
  const category = JSON.parse(readFileSync(join(configDir, "category.json"), "utf8"));
  const lexicon = JSON.parse(readFileSync(join(configDir, "lexicon.json"), "utf8"));
  const classifier = createClassifier(category);
  const inferencer = createTitleInferencer(lexicon);
  const byTname = new Map(Object.entries(category.by_tname ?? {}));
  // 可选：接上静态权重表，按产品里的顺序（关键词 → 权重表）走，量"真实产品口径"的已知率。
  // 门槛默认取配置目录里 baseline.json 的冻结值，--margin 只是评测时的覆盖手段。
  let textModel = null;
  if (args.textModel) {
    const raw = JSON.parse(readFileSync(resolve(ROOT, args.textModel), "utf8"));
    // 门槛优先取本配置目录的 baseline.json；临时目录里没有就退回仓库里那份冻结值。
    const localBaseline = join(configDir, "baseline.json");
    const repoBaseline = join(ROOT, "config/stream-analysis/baseline.json");
    const baselineFile = existsSync(localBaseline) ? localBaseline : (existsSync(repoBaseline) ? repoBaseline : null);
    const baseline = baselineFile ? JSON.parse(readFileSync(baselineFile, "utf8")).constants ?? {} : undefined;
    const override = args.margin != null
      ? { ...(baseline ?? {}), TEXT_MODEL_MARGIN_MIN: args.margin }
      : baseline;
    textModel = createTextModel(raw, override);
  }

  // --corpus 支持逗号分隔的多个目录（排行榜一批、分区深挖一批），同一 bvid 只取第一次出现的标签。
  const rows = [];
  const seenBvid = new Set();
  for (const spec of String(args.corpus).split(",").map((s) => s.trim()).filter(Boolean)) {
    const file = join(resolve(ROOT, spec), "items.jsonl");
    if (!existsSync(file)) throw new Error("找不到语料: " + file);
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (!row.bvid || seenBvid.has(row.bvid)) continue;
      seenBvid.add(row.bvid);
      rows.push(row);
    }
  }

  const tally = {
    total: 0, labeled: 0, home: 0,
    known: 0, knownHome: 0,
    correct: 0, wrong: 0, unknownLabeled: 0,
    bySource: {},
  };
  const perClass = new Map();
  const confusions = new Map();
  const wrongExamples = [];
  const knownExamples = [];

  for (const row of rows) {
    // --holdout 0.3 = 只看"没参与训练"的那 30%（训练用的是 bucket ≥ 0.3 的那部分），
    // 之前这里写反了，等于在训练集上报分数，已改正。
    if (args.holdout > 0 && bucketOf(String(row.bvid)) >= args.holdout) continue;
    const truth = labelClass(row, byTname);
    // 语料里没有分区号（真实扩展也不上报），所以只走标题/UP 名推断这条与真机一致的路径。
    // 接了权重表时按产品顺序：关键词给不出结论再用权重表。
    let pred = inferencer.infer({ title: row.title, upName: row.up_name }).cat_l1 ?? null;
    if (!pred && textModel) pred = textModel.classify({ title: row.title, upName: row.up_name }).cat_l1 ?? null;

    tally.total += 1;
    const src = row.source_kind;
    tally.bySource[src] ??= { total: 0, labeled: 0, known: 0, correct: 0 };
    tally.bySource[src].total += 1;

    if (!truth) {
      tally.home += 1;
      if (pred) tally.knownHome += 1;
      continue;
    }
    tally.labeled += 1;
    tally.bySource[src].labeled += 1;
    if (pred) {
      tally.known += 1;
      tally.bySource[src].known += 1;
    } else {
      tally.unknownLabeled += 1;
    }
    const pc = perClass.get(truth) ?? { n: 0, known: 0, correct: 0 };
    pc.n += 1;
    if (pred) {
      pc.known += 1;
      if (pred === truth) {
        tally.correct += 1;
        pc.correct += 1;
        tally.bySource[src].correct += 1;
        if (knownExamples.length < 400) knownExamples.push({ title: row.title, truth });
      } else {
        tally.wrong += 1;
        const key = truth + "→" + pred;
        confusions.set(key, (confusions.get(key) ?? 0) + 1);
        if (wrongExamples.length < 400) wrongExamples.push({ title: row.title, truth, pred });
      }
    }
    perClass.set(truth, pc);
  }

  const pct = (a, b) => (b === 0 ? "—" : (a / b * 100).toFixed(1) + "%");
  const knownRate = tally.labeled ? tally.known / tally.labeled : null;
  const acc = tally.known ? tally.correct / tally.known : null;
  const coverage = tally.labeled ? tally.correct / tally.labeled : null;

  console.log("配置        " + args.configDir + (args.holdout > 0 ? "（留出 " + (args.holdout * 100).toFixed(0) + "%）" : "（全量）"));
  console.log("样本        " + tally.total + " 条（有标签 " + tally.labeled + "，首页无标签 " + tally.home + "）");
  console.log("已知率      " + pct(tally.known, tally.labeled) + "  （" + tally.known + "/" + tally.labeled + " 能归到某一类）");
  console.log("判对/已归类 " + pct(tally.correct, tally.known) + "  （" + tally.correct + "/" + tally.known + "）");
  console.log("真正认出    " + pct(tally.correct, tally.labeled) + "  （判对 ÷ 全部有标签）");
  if (tally.home) console.log("首页已知率  " + pct(tally.knownHome, tally.home) + "  （" + tally.knownHome + "/" + tally.home + "，无标签，仅看覆盖）");
  console.log("判错        " + tally.wrong + " 条；未归类 " + tally.unknownLabeled + " 条");

  const srcLine = Object.entries(tally.bySource)
    .map(([k, v]) => k + " 已知 " + pct(v.known, v.labeled) + " / 判对 " + pct(v.correct, v.known))
    .join("；");
  console.log("分来源      " + srcLine);

  if (args.perClass) {
    console.log("\n类别         标签数  归类数  判对数  精确率(该类被判对/被判成该类)  召回率");
    const predCount = new Map();
    // 先统计"被判成该类"的数量
    for (const row of rows) {
      if (args.holdout > 0 && bucketOf(String(row.bvid)) >= args.holdout) continue;
      const truth = labelClass(row, byTname);
      if (!truth) continue;
      const guess = inferencer.infer({ title: row.title, upName: row.up_name }).cat_l1
        ?? textModel?.classify({ title: row.title, upName: row.up_name }).cat_l1 ?? null;
      if (guess) predCount.set(guess, (predCount.get(guess) ?? 0) + 1);
    }
    for (const [cls, v] of [...perClass.entries()].sort((a, b) => b[1].n - a[1].n)) {
      const precision = predCount.get(cls) ? v.correct / predCount.get(cls) : null;
      console.log("  " + cls.padEnd(6, "　") + String(v.n).padStart(5) + String(v.known).padStart(7) + String(v.correct).padStart(7)
        + "   " + (precision == null ? "—" : (precision * 100).toFixed(1) + "%").padStart(8) + "   " + pct(v.correct, v.n).padStart(7));
    }
  }

  const top = [...confusions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  if (top.length) {
    console.log("\n主要错法（真值→判成）:");
    for (const [k, n] of top) console.log("  " + k + "  " + n);
  }

  if (args.examples > 0) {
    console.log("\n判对示例:");
    for (const e of knownExamples.slice(0, args.examples)) console.log("  [" + e.truth + "] " + e.title.slice(0, 60));
    console.log("\n判错示例:");
    for (const e of wrongExamples.slice(0, args.examples)) console.log("  [" + e.truth + "→" + e.pred + "] " + e.title.slice(0, 60));
  }

  if (args.json) {
    const out = {
      config_dir: args.configDir, holdout: args.holdout,
      total: tally.total, labeled: tally.labeled, home: tally.home,
      known_rate: knownRate, accuracy_on_known: acc, coverage,
      home_known_rate: tally.home ? tally.knownHome / tally.home : null,
      wrong: tally.wrong, unknown: tally.unknownLabeled,
      by_source: tally.bySource,
      per_class: Object.fromEntries([...perClass.entries()]),
      confusions: Object.fromEntries(top),
    };
    writeFileSync(resolve(ROOT, args.json), JSON.stringify(out, null, 1));
    console.log("\n已写出 " + args.json);
  }
}

main();
