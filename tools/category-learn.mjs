// 类目词表学习器：从采集语料里挑「哪一类才用」的词，生成候选 lexicon.json。
//
// 只用标题（与产品采集同口径），统计每个词落在各类里的分布，挑
// 「在某一类里反复出现、在别类几乎不出现、而且跨多个 UP 都在用」的词。
// 这属于离线学习，产出的是一张静态表；运行时仍然只是查表，不调任何模型。
//
// 三步：
//   1. 候选：中文 2–4 字滑窗 + 拉丁词
//   2. 过滤：该类里出现够多、精确率够高、领先第二类够多、跨 UP 够广、别类占比够低
//   3. 去碎片：一个词如果绝大多数出现都包在更长的入选词里（"民制作"之于"全民制作人"），删掉
//
// 用法：
//   node tools/category-learn.mjs --corpus ignore/temp/category-corpus \
//     --out ignore/temp/category-candidate --holdout 0.3 --min-df 4 --precision 0.72 --top-k 300

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  const out = {
    corpus: "ignore/temp/category-corpus",
    configDir: "config/stream-analysis",
    out: "ignore/temp/category-candidate",
    holdout: 0.3,
    minDf: 4,
    precision: 0.72,
    topK: 300,
    minUps: 3,
    minChi2: 12,
    prune: true,
    maxShare: 0.10,
    learnOther: false,
    selector: "chi2",
    drop: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--corpus") out.corpus = argv[++i];
    else if (a === "--config-dir") out.configDir = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--holdout") out.holdout = Number(argv[++i]);
    else if (a === "--min-df") out.minDf = Number(argv[++i]);
    else if (a === "--precision") out.precision = Number(argv[++i]);
    else if (a === "--top-k") out.topK = Number(argv[++i]);
    else if (a === "--min-ups") out.minUps = Number(argv[++i]);
    else if (a === "--min-chi2") out.minChi2 = Number(argv[++i]);
    else if (a === "--no-prune") out.prune = false;
    else if (a === "--max-share") out.maxShare = Number(argv[++i]);
    else if (a === "--learn-other") out.learnOther = true;
    else if (a === "--selector") out.selector = argv[++i];
    else if (a === "--drop") out.drop = JSON.parse(readFileSync(resolve(ROOT, argv[++i]), "utf8"));
    else if (a === "--help") {
      console.log("node tools/category-learn.mjs --corpus <dir> --out <dir> [--holdout 0.3] [--min-df 4] [--precision 0.72] [--top-k 300] [--min-ups 3] [--max-share 0.1] [--learn-other] [--drop <json>]");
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

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffa-z]+/g, " ")
    .trim();
}

/** 候选词：中文 2–4 字滑窗 + 拉丁词（≥2 字母）。只看标题，UP 名不参与学习（那里人名太多）。 */
function candidates(title) {
  const set = new Set();
  const norm = normalize(title);
  for (const run of norm.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (let len = 2; len <= 4 && len <= run.length; len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) set.add(run.slice(i, i + len));
    }
  }
  for (const word of norm.split(" ")) {
    if (/^[a-z][a-z0-9]{1,15}$/.test(word) && word.length >= 3) set.add(word);
  }
  return set;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configDir = resolve(ROOT, args.configDir);
  const category = JSON.parse(readFileSync(join(configDir, "category.json"), "utf8"));
  const base = JSON.parse(readFileSync(join(configDir, "lexicon.json"), "utf8"));
  const byTname = new Map(Object.entries(category.by_tname ?? {}));
  const labelOf = (row) => {
    const slugHit = RANK_CLASS[row.source_label];
    if (slugHit) return slugHit;
    return REGION_CLASS[row.source_label] ?? byTname.get(row.source_label) ?? null;
  };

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

  const labeled = rows.filter((r) => labelOf(r) && (!args.learnOther ? labelOf(r) !== "其他" : true));
  // 只有带标签的行才能学；留出部分不参与统计，用来检验是不是只记住了样本
  const train = labeled.filter((r) => bucketOf(String(r.bvid)) >= args.holdout);
  const total = train.length;
  console.log("可学样本 " + labeled.length + " 条，其中训练 " + total + " 条（留出 " + (args.holdout * 100).toFixed(0) + "% 不给学习器看）");

  const stats = new Map();
  for (const row of train) {
    const cls = labelOf(row);
    const upsKey = row.up_name ? String(row.up_name) : "";
    for (const word of candidates(row.title)) {
      let s = stats.get(word);
      if (!s) { s = { per: new Map(), up: new Set(), df: 0 }; stats.set(word, s); }
      s.per.set(cls, (s.per.get(cls) ?? 0) + 1);
      s.df += 1;
      if (upsKey) s.up.add(upsKey);
    }
  }

  // 每类的文档数（chi² 要用）
  const classDocCount = new Map();
  for (const row of train) {
    const cls = labelOf(row);
    classDocCount.set(cls, (classDocCount.get(cls) ?? 0) + 1);
  }

  const maxDf = Math.max(30, Math.floor(total * args.maxShare));
  const perClassCandidates = new Map();
  let scanned = 0;
  for (const [word, s] of stats) {
    scanned += 1;
    if (s.df < args.minDf || s.df > maxDf) continue;
    if (s.up.size < args.minUps) continue;
    let bestClass = null;
    let best = 0;
    for (const [cls, n] of s.per) {
      if (n > best) { best = n; bestClass = cls; }
    }
    if (!bestClass) continue;
    const precision = best / s.df;
    if (precision < args.precision) continue;
    // chi²：这个词「出现在某一类」的倾向有多强，稀有但专一的词也能排上来
    const inClass = best;                        // 该类里含此词
    const classTotal = classDocCount.get(bestClass) ?? 0;
    const notInClass = s.df - inClass;           // 别的类里含此词
    const otherTotal = total - classTotal;
    const a = inClass, b = classTotal - inClass, c = notInClass, d = otherTotal - notInClass;
    const denom = (a + b) * (c + d) * (a + c) * (b + d);
    const chi2 = denom > 0 ? (total * (a * d - b * c) ** 2) / denom : 0;
    if (a - c < 2) continue; // 至少在两类之间要拉开差距
    if (chi2 < args.minChi2) continue; // 低于门槛的多半是巧合同现（"是在""了吗"这类）
    const list = perClassCandidates.get(bestClass) ?? [];
    list.push({ term: word, df: best, precision, upCount: s.up.size, chi2 });
    perClassCandidates.set(bestClass, list);
  }

  const learned = {};
  const report = {};
  for (const [cls, list] of perClassCandidates) {
    // 默认按 chi² 排：它衡量"这一类才用"，比单看出现次数更不容易被大类压住
    list.sort(args.selector === "df"
      ? (a, b) => b.df - a.df || b.precision - a.precision || b.term.length - a.term.length
      : (a, b) => b.chi2 - a.chi2 || b.precision - a.precision || b.term.length - a.term.length);
    const kept = [];
    for (const cand of list) {
      // 碎片清理：短词的出现几乎都包在某个更长的入选词里，就只留长的（--no-prune 可关）
      if (args.prune && kept.some((k) => k.term.includes(cand.term) && k.df - cand.df < Math.max(2, cand.df * 0.3))) continue;
      kept.push(cand);
      if (kept.length >= args.topK) break;
    }
    learned[cls] = kept.map((x) => x.term);
    report[cls] = kept.map((x) => ({ term: x.term, df: x.df, precision: Number(x.precision.toFixed(3)), chi2: Math.round(x.chi2), ups: x.upCount }));
    console.log(cls.padEnd(4, "　") + " 保留 " + String(kept.length).padStart(3) + " 个："
      + kept.slice(0, 22).map((x) => x.term + "(" + x.df + "/" + x.precision.toFixed(2) + ")").join(" "));
  }
  console.log("候选词扫描 " + scanned + " 个");

  // 合并：手写词表保留，新词补进去；--drop 指定的词强行剔除
  const drop = args.drop ?? {};
  const merged = {};
  const classes = category.classes ?? Object.keys(base.classes ?? {});
  for (const cls of classes) {
    const seen = new Set();
    const terms = [];
    for (const term of [...(base.classes?.[cls] ?? []), ...(learned[cls] ?? [])]) {
      const key = String(term).toLowerCase();
      if (!key || key.length < 2) continue;
      if (drop[key]) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      terms.push(key);
    }
    if (terms.length) merged[cls] = terms.sort();
  }

  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(configDir, "category.json"), join(outDir, "category.json"));
  const lexicon = {
    version: (base.version ?? 2) + 1,
    source: "tools/category-learn.mjs 从真实分区页语料学出的词表 + 原手写词表；只依据页面已显示的文字",
    note: "标题权重 1.0，UP 名权重 0.5；长词优先；两类打平不给结论。词表由离线统计挑选，运行时只查表",
    classes: merged,
    stopwords: base.stopwords ?? [],
  };
  writeFileSync(join(outDir, "lexicon.json"), JSON.stringify(lexicon, null, 1) + "\n");
  writeFileSync(join(outDir, "terms-report.json"), JSON.stringify(report, null, 1) + "\n");
  const totalTerms = Object.values(merged).reduce((a, v) => a + v.length, 0);
  console.log("\n写出 " + join(args.out, "lexicon.json") + "（" + totalTerms + " 个词）"
    + Object.entries(merged).map(([k, v]) => k + ":" + v.length).join(" "));
}

main();
