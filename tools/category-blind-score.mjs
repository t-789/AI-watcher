// 盲标结果打分：量两件事——「只看标题」的天花板，和分区标签本身的噪声。
//
// 输入：
//   <dir>/truth.json    分区真值（Σ 由语料的分区页决定）
//   <dir>/label-A.jsonl / label-B.jsonl   两个独立标注者的结果
//
// 输出：
//   每个标注者的判对率（只算它敢判的）、不确定率；
//   两人一致率与 Cohen's kappa；
//   两人都敢判且一致的子集里，与分区真值的吻合率 = 分区标签可信度；
//   分类别看哪几类最容易互相混。
//
// 用法：
//   node tools/category-blind-score.mjs --dir ignore/temp/labeling

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = { dir: "ignore/temp/labeling", json: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dir") out.dir = argv[++i];
    else if (a === "--json") out.json = argv[++i];
    else if (a === "--help") { console.log("node tools/category-blind-score.mjs --dir <labeling 目录> [--json <file>]"); process.exit(0); }
    else throw new Error("未知参数: " + a);
  }
  return out;
}

function readJsonl(file) {
  const map = new Map();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    map.set(String(row.id), String(row.class ?? "").trim());
  }
  return map;
}

const pct = (a, b) => (b === 0 ? "—" : (a / b * 100).toFixed(1) + "%");

function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = resolve(ROOT, args.dir);
  const truth = JSON.parse(readFileSync(join(dir, "truth.json"), "utf8"));
  const ids = Object.keys(truth);
  const labelA = readJsonl(join(dir, "label-A.jsonl"));
  const labelB = readJsonl(join(dir, "label-B.jsonl"));

  const score = (label, name) => {
    let known = 0, correct = 0, unsure = 0;
    const perClass = new Map();
    for (const id of ids) {
      const got = label.get(id) ?? "";
      const want = truth[id];
      const pc = perClass.get(want) ?? { n: 0, known: 0, correct: 0 };
      pc.n += 1;
      if (!got || got === "不确定") { unsure += 1; perClass.set(want, pc); continue; }
      known += 1;
      pc.known += 1;
      if (got === want) { correct += 1; pc.correct += 1; }
      perClass.set(want, pc);
    }
    console.log(name + "：敢判 " + known + "/" + ids.length + "（不确定 " + unsure + "），"
      + "敢判里判对 " + pct(correct, known) + "，相对全部样本判对 " + pct(correct, ids.length));
    return { name, known, correct, unsure, perClass };
  };

  const a = score(labelA, "标注A");
  const b = score(labelB, "标注B");

  // 一致性
  let agree = 0, bothKnown = 0, bothKnownAgree = 0, agreeCorrect = 0;
  for (const id of ids) {
    const x = labelA.get(id) ?? "";
    const y = labelB.get(id) ?? "";
    if (x && y && x !== "不确定" && y !== "不确定") {
      bothKnown += 1;
      if (x === y) {
        bothKnownAgree += 1;
        if (x === truth[id]) agreeCorrect += 1;
      }
    }
    if (x === y) agree += 1;
  }
  const po = agree / ids.length;
  const classes = [...new Set(ids.map((id) => truth[id]))];
  const pa = classes.reduce((acc, c) => acc + (ids.filter((id) => (labelA.get(id) ?? "") === c).length / ids.length) ** 2, 0);
  const pb = classes.reduce((acc, c) => acc + (ids.filter((id) => (labelB.get(id) ?? "") === c).length / ids.length) ** 2, 0);
  const pe = (pa + pb) / 2;
  const kappa = pe === 1 ? 1 : (po - pe) / (1 - pe);

  console.log("\n两人都敢判 " + bothKnown + " 条，其中判断一致 " + bothKnownAgree + " 条（" + pct(bothKnownAgree, bothKnown) + "）；"
    + "一致且与分区真值相同 " + agreeCorrect + " 条（" + pct(agreeCorrect, bothKnownAgree) + "）");
  console.log("整体一致率 " + pct(agree, ids.length) + "，Cohen's kappa " + kappa.toFixed(3));
  if (bothKnownAgree) {
    console.log("→ 分区标签噪声约 " + pct(bothKnownAgree - agreeCorrect, bothKnownAgree) + "（两人一致却与分区不符，多半是分区页混进了别区内容）");
  }

  console.log("\n分类别（标注A）：真值 条数 / 敢判 / 判对");
  for (const [cls, v] of [...a.perClass.entries()].sort((x, y) => y[1].n - x[1].n)) {
    console.log("  " + cls.padEnd(4, "　") + String(v.n).padStart(4) + String(v.known).padStart(6) + String(v.correct).padStart(6));
  }

  if (args.json) {
    writeFileSync(resolve(ROOT, args.json), JSON.stringify({
      ids: ids.length,
      a: { known: a.known, correct: a.correct, unsure: a.unsure },
      b: { known: b.known, correct: b.correct, unsure: b.unsure },
      both_known: bothKnown, both_agree: bothKnownAgree, agree_correct: agreeCorrect,
      agreement: po, kappa,
    }, null, 1));
    console.log("\n已写出 " + args.json);
  }
}

main();
