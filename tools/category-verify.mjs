// 验证集打分：把两批首页样本合并、按卡片去重，分别报「调参用的那批」和「没参与调参的那批」。
//
// 为什么要分开报：阈值是在第一批（home-sample）上选的，只在第二批（home-sample2）
// 上的数字才是没被调参污染的数字。两批之间有重复卡片（同一 feed 的重复曝光），
// 所以验证前先按 (title, up_name) 去重。
//
// 用法：
//   node tools/category-verify.mjs --tuning ignore/temp/home-sample --verify ignore/temp/home-sample2 \
//     --config-dir ignore/temp/lex-big --text-model ignore/temp/text-bal/text-classifier.json --margin 5

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTitleInferencer } from "../src/core/stream-analysis/title-infer.js";
import { createTextModel } from "../src/core/stream-analysis/text-model.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = {
    tuning: "ignore/temp/home-sample",
    verify: "ignore/temp/home-sample2",
    configDir: "config/stream-analysis",
    textModel: null,
    margin: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--tuning") out.tuning = argv[++i];
    else if (a === "--verify") out.verify = argv[++i];
    else if (a === "--config-dir") out.configDir = argv[++i];
    else if (a === "--text-model") out.textModel = argv[++i];
    else if (a === "--margin") out.margin = Number(argv[++i]);
    else if (a === "--help") {
      console.log("node tools/category-verify.mjs --tuning <dir> --verify <dir> [--config-dir <dir>] [--text-model <file>] [--margin <n>]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

const readJsonl = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

function loadSample(dir, suffixA, suffixB) {
  const manifest = readJsonl(join(dir, "manifest.jsonl"));
  const a = new Map(readJsonl(join(dir, suffixA)).map((r) => [r.id, r.class]));
  const b = new Map(readJsonl(join(dir, suffixB)).map((r) => [r.id, r.class]));
  return manifest.map((row) => {
    const la = a.get(row.id);
    const lb = b.get(row.id);
    return {
      key: String(row.title).trim() + "|" + String(row.up_name ?? "").trim(),
      title: row.title,
      up_name: row.up_name ?? "",
      a: la && la !== "不确定" ? la : null,
      b: lb && lb !== "不确定" ? lb : null,
    };
  });
}

const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + "%" : "—");

function main() {
  const args = parseArgs(process.argv.slice(2));
  const tuningDir = resolve(ROOT, args.tuning);
  const verifyDir = resolve(ROOT, args.verify);
  const samples = [
    { name: "调参批次", dir: tuningDir },
    { name: "验证批次", dir: verifyDir },
  ].filter((s) => existsSync(join(s.dir, "label-A-home.jsonl")));
  if (!samples.length) throw new Error("找不到标注好的样本目录");

  const lexicon = JSON.parse(readFileSync(join(resolve(ROOT, args.configDir), "lexicon.json"), "utf8"));
  const infer = createTitleInferencer(lexicon);
  let model = null;
  if (args.textModel) {
    const raw = JSON.parse(readFileSync(resolve(ROOT, args.textModel), "utf8"));
    const local = join(resolve(ROOT, args.configDir), "baseline.json");
    const repo = join(ROOT, "config/stream-analysis/baseline.json");
    const baselineFile = existsSync(local) ? local : (existsSync(repo) ? repo : null);
    const baseline = baselineFile ? JSON.parse(readFileSync(baselineFile, "utf8")).constants ?? {} : undefined;
    const override = args.margin != null ? { ...(baseline ?? {}), TEXT_MODEL_MARGIN_MIN: args.margin } : baseline;
    model = createTextModel(raw, override);
  }

  // 合并去重：同一张卡片在两批里都出现时只算一次
  const merged = new Map();
  for (const sample of samples) {
    for (const item of loadSample(sample.dir, "label-A-home.jsonl", "label-B-home.jsonl")) {
      if (!merged.has(item.key)) merged.set(item.key, { ...item, batches: new Set([sample.name]) });
      else merged.get(item.key).batches.add(sample.name);
    }
  }

  const rows = [...merged.values()].map((item) => {
    let guess = infer.infer({ title: item.title, upName: item.up_name }).cat_l1;
    let via = guess ? "关键词" : null;
    if (!guess && model) {
      guess = model.classify({ title: item.title, upName: item.up_name }).cat_l1;
      if (guess) via = "权重表";
    }
    const gold = item.a && item.b && item.a === item.b ? item.a : null;
    return { ...item, guess, via, gold };
  });

  const report = (name, list) => {
    const known = list.filter((r) => r.guess);
    const judged = known.filter((r) => r.gold);
    const correct = judged.filter((r) => r.guess === r.gold);
    console.log("\n" + name + "（" + list.length + " 张卡片）");
    console.log("  已知率      " + pct(known.length, list.length) + "（" + known.length + "/" + list.length + "）");
    console.log("  判对率      " + pct(correct.length, judged.length) + "（两人一致 " + judged.length + " 条里判对 " + correct.length + "）");
    console.log("  绝对判对数  " + correct.length + " / " + list.length + "（" + pct(correct.length, list.length) + "）");
    if (model) {
      const byKeyword = known.filter((r) => r.via === "关键词").length;
      console.log("  来源        关键词 " + byKeyword + "，权重表 " + (known.length - byKeyword));
    }
    return { total: list.length, known: known.length, judged: judged.length, correct: correct.length };
  };

  console.log("配置 " + args.configDir + (args.textModel ? " + " + args.textModel : "（只用关键词）")
    + (args.margin != null && model ? "，margin ≥ " + args.margin : "")
    + "；词表 " + Object.values(lexicon.classes ?? {}).reduce((x, v) => x + v.length, 0) + " 个词");

  const all = report("全部（去重后）", rows);
  for (const sample of samples) {
    const only = rows.filter((r) => r.batches.has(sample.name) && (r.batches.size === 1 || sample.name === "验证批次"));
    report(sample.name + (sample.name === "验证批次" ? "（没参与调参）" : ""), only);
  }
  // 只在验证批次出现、且没被调参批次覆盖的卡片——最干净的数字
  const clean = rows.filter((r) => r.batches.has("验证批次") && !r.batches.has("调参批次"));
  if (clean.length && samples.length > 1) {
    const s = report("验证批次独有卡片（最干净）", clean);
    console.log("\n结论：" + pct(s.correct, s.total) + " 的卡片被正确归类，已知率 " + pct(s.known, s.total));
  }

  // 稳健性：两位标注者的口径系统性不同（体育、鬼畜、其他 vs 影视），
  // "两人一致"只覆盖一部分卡片。分开当参照各算一遍，看结论是否只在某一人的口径下成立。
  console.log("\n稳健性检查（分开当参照，各人自己敢判的部分）");
  for (const [name, key] of [["只用标注A", "a"], ["只用标注B", "b"]]) {
    const known = rows.filter((r) => r.guess);
    const ref = known.filter((r) => r[key]);
    const correct = ref.filter((r) => r.guess === r[key]);
    console.log("  " + name + "：已知 " + pct(known.length, rows.length) + "，判对 " + pct(correct.length, ref.length)
      + "（" + correct.length + "/" + ref.length + "）");
  }
  const both = rows.filter((r) => r.a && r.b);
  const same = both.filter((r) => r.a === r.b);
  console.log("  两人都敢判 " + both.length + " 张，其中口径一致 " + same.length + " 张（" + pct(same.length, both.length) + "）");
}

main();
