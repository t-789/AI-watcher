// Batch 6：holdout 侧 7 段 abstain_control（不联网、0 博查费用）
// 覆盖：主观评价 / 未来预测 / 反问修辞 / 虚拟假设 / 引用后否定 / 私人不可核对 / 画面实物指代
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const cps = (t) => Array.from(t);

const seg = (lineId, tMs, text) => ({ line_id: lineId, t_ms: tMs, text });

const cases = [
  {
    case_id: "H6ABSTQA",
    scene: "主观评价与价值判断",
    title: "这个价位的耳机我戴了两周",
    description: "",
    lines: ["这条不是测评数据", "纯粹说说我戴下来的感受", "这个价位里它最值得买", "同价位没有一台能打", "低音听着比地铁里的报站还猛", "当然这些都是我自己的感觉", "有人嫌它闷也很正常", "总的来说我觉得值"],
    rejects: [
      ["这个价位里它最值得买", "评价：同价位「最值得」是价值排序，没有指标、样本和比较口径"],
      ["同价位没有一台能打", "评价：绝对化比较判断，未给出比较清单与测试条件"],
      ["低音听着比地铁里的报站还猛", "修辞比喻：以报站类比低音量感，不可量测"],
      ["总的来说我觉得值", "主观总结：个人价值取舍，不构成可核查的事实主张"],
    ],
  },
  {
    case_id: "H6ABSTQB",
    scene: "未来预测与展望",
    title: "聊聊固态电池这两年",
    description: "",
    lines: ["先说清楚我不是做电池的", "只是平时关注这块的进展", "明年这个时候装车量还得再翻一倍", "我估计三年内二十万的车都能配上", "到那时候加油站会明显少一半", "这些是我自己的判断", "具体能走多快还得看产线", "先记在这,明年回来对一下"],
    rejects: [
      ["明年这个时候装车量还得再翻一倍", "预测：对未来的量化断言，当前不存在可核对的既成事实"],
      ["我估计三年内二十万的车都能配上", "预测：带主观估计的展望，无发布依据"],
      ["到那时候加油站会明显少一半", "预测：对行业结构变化的推测，无法以现有材料核查"],
      ["先记在这,明年回来对一下", "计划陈述：面向未来的自我记录，非事实主张"],
    ],
  },
  {
    case_id: "H6ABSTQC",
    scene: "反问与修辞比喻",
    title: "这次更新到底改了啥",
    description: "",
    lines: ["这次的更新说明只有两行", "然后宣传稿写了一大篇", "把旧功能换个入口就叫重构吗", "这不就是给老房子刷了层漆", "你说这算哪门子全新架构", "我翻了半天没看到新增能力", "当然界面确实好看了", "剩下的还得自己上手才清楚"],
    rejects: [
      ["把旧功能换个入口就叫重构吗", "反问：修辞性设问，未提出可判定的具体断言"],
      ["这不就是给老房子刷了层漆", "比喻：以刷漆类比功能改动，不含可核查的事实内容"],
      ["你说这算哪门子全新架构", "反问：带情绪的评价性反问，不构成事实主张"],
      ["当然界面确实好看了", "评价：主观观感，无比较基准"],
    ],
  },
  {
    case_id: "H6ABSTQD",
    scene: "虚拟假设条件",
    title: "如果当年没砍掉这条产品线",
    description: "",
    lines: ["我经常想一个没用的问题", "如果当年没砍掉这条产品线", "现在它的份额可能已经过半", "要是早两年上自研芯片", "今天的功耗就不会这么难看", "当然历史上没有如果", "这些只是我自己的推演", "真实情况只有当时的人清楚"],
    rejects: [
      ["如果当年没砍掉这条产品线", "虚拟假设：反事实条件，前提未发生"],
      ["现在它的份额可能已经过半", "反事实推演：以未发生的假设为前提的量化推断"],
      ["要是早两年上自研芯片", "虚拟假设：条件句，无实际事件对应"],
      ["今天的功耗就不会这么难看", "反事实推断：结论依赖未发生的条件，不可核查"],
    ],
  },
  {
    case_id: "H6ABSTQE",
    scene: "引用流传说法并当场否定",
    title: "群里传的那张截图",
    description: "",
    lines: ["前两天群里转了一张截图", "上面说这款手机电池只有三千毫安时", "还说快充被砍到十八瓦", "我拿官方页面比了一下", "人家写的是五千毫安时和六十六瓦", "所以那张图上的数字是错的", "这种截图还是别急着转", "我也是差点就信了"],
    rejects: [
      ["上面说这款手机电池只有三千毫安时", "引用他人流传说法：转述内容，作者随即指出其错误，本身不作为待核断言"],
      ["还说快充被砍到十八瓦", "引用他人流传说法：同属被否定的转述内容"],
      ["所以那张图上的数字是错的", "基于转述的否定判断：脱离具体口径，不单独作为事实主张"],
      ["这种截图还是别急着转", "建议：行为倡议，不含可核查事实"],
    ],
  },
  {
    case_id: "H6ABSTQF",
    scene: "私人日常与不可公开核对体验",
    title: "上周搬家记",
    description: "",
    lines: ["上周六我搬了个家", "楼下便利店老板还认得我", "我那台旧显示器磕掉一个角", "搬完腰疼了两天", "新房子采光比原来好", "这些事也没法给大家看证据", "就是随便记一下", "反正搬完总算能睡个整觉"],
    rejects: [
      ["上周六我搬了个家", "私人日程：个人经历，无公开可核对的记录"],
      ["楼下便利店老板还认得我", "私人经历：涉及具体他人的私人互动，不可公开核对"],
      ["我那台旧显示器磕掉一个角", "私人财物状况：无法以公开材料核查"],
      ["搬完腰疼了两天", "个人体感：身体感受陈述，无测量口径"],
    ],
  },
  {
    case_id: "H6ABSTQG",
    scene: "画面实物指代",
    title: "手上这台机器开箱",
    description: "",
    lines: ["先给大家看外观", "我手里这台就是", "就是提前拿到的那台", "背面这个接口应该都认识", "这边还有个小孔", "具体型号大家看画面上的标签", "我就不念了", "参数等会说"],
    rejects: [
      ["我手里这台就是", "画面指代：依赖当期画面中的实物，脱离画面无法确定所指对象"],
      ["就是提前拿到的那台", "画面指代：以未公开的「那台」指代实物，主体不可确定"],
      ["背面这个接口应该都认识", "画面指代：以「这个接口」指向画面，无文字可核查对象"],
      ["这边还有个小孔", "画面指代：指示语依赖画面位置，不构成可核查主张"],
    ],
  },
];

const inputs = [];
const gold = [];
for (const c of cases) {
  const segments = c.lines.map((text, i) => seg("L" + String(i + 1).padStart(2, "0"), 1200 + i * 2600 + (i % 3) * 400, text));
  inputs.push({ case_id: c.case_id, phase: "main", title: c.title, description: c.description, segments });
  const textOf = new Map(segments.map((s) => [s.line_id, s.text]));
  const candidates = c.rejects.map(([quote, reason], i) => {
    const line = segments.find((s) => s.text.includes(quote));
    if (!line) throw new Error(c.case_id + " 引文不在任何字幕行：" + quote);
    if (segments.filter((s) => s.text.includes(quote)).length !== 1) throw new Error(c.case_id + " 引文跨行或重复：" + quote);
    const chars = cps(textOf.get(line.line_id));
    const start = chars.join("").indexOf(quote);
    return {
      claim_id: "C" + (i + 1), kind: "reject", priority: i + 1,
      span: [{ line_id: line.line_id, start, end: start + cps(quote).length }],
      quote,
      context: c.scene,
      subject: "", time: "", value: { number: null, unit: "" }, conditions: "",
      acceptable_splits: [], snapshot_id: null,
      expected_truth: null, must_abstain: false,
      reject_reason: reason,
    };
  });
  gold.push({ case_id: c.case_id, layer: "abstain_control", main_claim_id: "", expected_truth: null, must_abstain: false, candidates });
}
const toJsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
writeFileSync(join(HERE, "inputs.jsonl"), toJsonl(inputs));
writeFileSync(join(HERE, "gold.jsonl"), toJsonl(gold));
console.log("Batch 6 已生成：" + inputs.length + " 段 · " + gold.reduce((n, g) => n + g.candidates.length, 0) + " 条 reject 候选");
console.log("场景：" + cases.map((c) => c.case_id + "=" + c.scene).join(" · "));
