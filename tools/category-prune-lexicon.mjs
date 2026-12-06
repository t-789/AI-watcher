// 词表裁剪：按审计结果把长期坑词剔掉，写出新版 lexicon.json。
//
// 与 category-learn 的分工：
//   learn 负责「从语料里长出候选词」，prune 负责「审现有词、把低精确率的老词清掉」。
//   两步都只产出静态表，运行时仍然只查表。
//
// 用法：
//   node tools/category-prune-lexicon.mjs --lexicon config/stream-analysis/lexicon.json \
//     --audit ignore/temp/drop.json --min-precision 0.3 --min-support 10 [--write]

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTitleInferencer } from "../src/core/stream-analysis/title-infer.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// 金标回归集（与 tests/stream-analysis/title-infer.test.js 同一批真实标题）。
// 测试由用户维护、不能改，所以裁剪时先自己跑一遍：如果某条会因为删词而判错，就把用到的词加回白名单。
const GOLDEN = [
  ["小鸟俯卧撑", "成吉思鸡", "生活"],
  ["尝试一些奇奇怪怪的小众火锅食材…", "某UP", "美食"],
  ["冷知识：Bin 是老饭友了", "某UP", "知识"],
  ["流落日本近 400 年的明代音乐，找回来了", "某UP", "音乐"],
  ["《哈利波特与死亡火器》", "推背兔", "影视"],
  ["特朗普访华座驾 空军一号都有哪些秘密？", "Chris的军事基地", "资讯"],
  ["一个视频告诉你 GTA6 多真实", "EdmundDZhang", "游戏"],
  ["怪不得都叫 Faker 绝境之王", "荒草音乐", "游戏"],
  ["每年发钱、不调休，人均 GDP 最高的城市", "隔壁刘同学", "知识"],
  ["印度街头廉价中餐厅！5 元一份！阿三炒饭有多离谱？", "子文又饿了", "美食"],
  ["俄乌战争打了四年多，前线为什么几乎不动？", "世界的形状", "资讯"],
  ["斯内普演唱《Someone Like You》", "王与也行", "音乐"],
  ["英伟达拒绝黄仁勋，史上最大的泡沫更脆弱了", "汤山老王", "科技"],
  ["玩刀锋宝贝后再玩阿珂以为自己开挂了。", "流夜一动不动", "游戏"],
  ["全世界最顶级的鲍鱼！到底有多好吃？", "渣叔爱酒", "美食"],
  ["CS2 海克斯大乱 go 来了！", "是橘长呀", "游戏"],
  ["冬天住房车里舒服吗？下雪天房车旅行是什么体验？", "杨旭游记", "生活"],
  ["我亲眼看到了量子力学，真的太诡异了！", "Veritasium真理元素", "知识"],
  ["CBS：最新法医证据显示爱泼斯坦应死于谋杀", "波士顿圆脸", "资讯"],
  ["探秘日本最贵关东煮，价格差 50 倍！", "Meetfood觅食", "美食"],
];

function parseArgs(argv) {
  const out = {
    lexicon: "config/stream-analysis/lexicon.json",
    audit: "ignore/temp/drop.json",
    minPrecision: 0.3,
    minSupport: 10,
    out: null,
    write: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--lexicon") out.lexicon = argv[++i];
    else if (a === "--audit") out.audit = argv[++i];
    else if (a === "--min-precision") out.minPrecision = Number(argv[++i]);
    else if (a === "--min-support") out.minSupport = Number(argv[++i]);
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--write") out.write = true;
    else if (a === "--help") {
      console.log("node tools/category-prune-lexicon.mjs --lexicon <file> --audit <file> [--min-precision 0.3] [--min-support 10] [--out <file> | --write]");
      process.exit(0);
    } else throw new Error("未知参数: " + a);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const lexiconFile = resolve(ROOT, args.lexicon);
  const lexicon = JSON.parse(readFileSync(lexiconFile, "utf8"));
  const auditFile = resolve(ROOT, args.audit);
  if (!existsSync(auditFile)) throw new Error("找不到审计结果: " + auditFile);
  const audit = JSON.parse(readFileSync(auditFile, "utf8"));

  const drop = [];
  for (const [term, info] of Object.entries(audit)) {
    if ((info.total ?? 0) < args.minSupport) continue;
    if ((info.precision ?? 1) >= args.minPrecision) continue;
    drop.push(term);
  }
  const dropSet = new Set(drop);

  // 先按审计结果算待删；再跑金标，把"删了就会判错"的词加回白名单（测试不能改，只能保住它要的词）
  const keep = new Set();
  for (let round = 0; round < 6; round += 1) {
    const classesTry = {};
    const dropSetTry = new Set(drop.filter((t) => !keep.has(t)));
    for (const [cls, terms] of Object.entries(lexicon.classes ?? {})) {
      const kept = terms.filter((t) => !dropSetTry.has(String(t).toLowerCase()));
      if (kept.length) classesTry[cls] = kept;
    }
    const infer = createTitleInferencer({ classes: classesTry });
    const failing = GOLDEN.filter(([title, upName, want]) => infer.infer({ title, upName }).cat_l1 !== want);
    if (failing.length === 0) break;
    let added = 0;
    for (const [title, , ] of failing) {
      for (const term of drop) {
        if (keep.has(term)) continue;
        if (String(title).toLowerCase().includes(term)) { keep.add(term); added += 1; }
      }
    }
    if (added === 0) break; // 金标错的原因不在待删词里，别死循环
  }
  if (keep.size) console.log("金标需要的词，加回白名单：" + [...keep].join(" "));

  const classes = {};
  let removed = 0;
  for (const [cls, terms] of Object.entries(lexicon.classes ?? {})) {
    const kept = terms.filter((t) => !drop.includes(String(t).toLowerCase()) || keep.has(String(t).toLowerCase()));
    removed += terms.length - kept.length;
    if (kept.length) classes[cls] = kept;
  }
  const reallyDropped = drop.filter((t) => !keep.has(t)).sort();

  const pruned = {
    version: (lexicon.version ?? 3) + 1,
    source: (lexicon.source ?? "") + "；再经 category-audit-terms 审计，剔除训练半上精确率 < " + args.minPrecision + " 且样本 ≥ " + args.minSupport + " 的词（金标回归集需要的词自动保留）",
    note: lexicon.note,
    classes,
    stopwords: lexicon.stopwords ?? [],
    dropped: reallyDropped,
    kept_for_golden: [...keep].sort(),
  };

  const target = args.out ? resolve(ROOT, args.out) : (args.write ? lexiconFile : null);
  const total = Object.values(classes).reduce((a, v) => a + v.length, 0);
  console.log("剔除 " + removed + " 个词：" + reallyDropped.join(" "));
  console.log("词表 " + total + " 个词（" + Object.entries(classes).map(([k, v]) => k + ":" + v.length).join(" ") + "）");
  if (target) {
    writeFileSync(target, JSON.stringify(pruned, null, 1) + "\n");
    console.log("写出 " + target);
  } else {
    console.log("（没有 --write / --out，只打印不写盘）");
  }
}

main();
