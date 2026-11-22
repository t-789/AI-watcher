// 机制 B：主结论合成（counter/10 §5）。
//
// 输入是 evaluateEvents 的结果，输出 1–4 句抽象断言。
// 纯函数：不读时钟、不做 I/O、不写 console。
//
// 五条反吸收规则（counter/10 §4）都落在这里：
//   R1 机制句只由**已成立成员**的片段合成，未成立成员不参与
//   R2 状态句绝不共享，逐事件各出一段
//   R3 蕴含：上位成立时下位不进正文（它仍在 events 里，由数据区呈现）
//   R4 互斥已在 evaluateEvents 内解决
//   R5 容量只砍正文，不砍记录；超出部分计入 truncated
//
// 语言纪律（counter/10 §8）：机制句与状态句都**不含数字**，数字全部留给数据区。

import { IMPLIES, gapOf, phrasesOf } from "./events.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);

export const E20_TEXT = "现在还看不出什么";

/** 去掉句尾句号，便于拼接。 */
function trimPeriod(s) {
  return String(s ?? "").replace(/[。．.]+$/, "");
}

/**
 * 段内拼接：用「，」连接，并去掉后续片段重复的主语。
 * 为什么不让它变成"它…；它…"：两个机制句连着说时，重复主语读起来像清单。
 */
function joinClauses(parts) {
  const list = parts.map(trimPeriod).filter((x) => x.length > 0);
  if (list.length === 0) return "";
  const out = [list[0]];
  for (let i = 1; i < list.length; i += 1) {
    out.push(list[i].replace(/^(它|你)(?=[^，。])/, ""));
  }
  return out.join("，");
}

/** 取整到 step 的倍数，避免"19 条"这种假精确。 */
function roundTo(v, step) {
  const n = num(v, 0);
  if (n <= 0) return step;
  // 向上取整：不能把「还差 12 条」说成「再刷约 10 条」（会欠）
  return Math.max(step, Math.ceil(n / step) * step);
}

/**
 * 缺口文案（counter/10 §5.5）：必须可执行，且用约数。
 *
 * 两类缺口，优先级不同：
 *   · 样本/时长不足 —— 刚开始刷，先给"再刷多少"
 *   · 缺失输入（目标、走查）—— 再刷也补不上，必须说清楚
 *
 * @param {object} m
 * @param {object} cfg
 * @param {Array} fired 已成立的事件
 * @param {Array} allDefs 事件表
 */
export function renderGap(m, cfg, fired, allDefs) {
  const firedIds = new Set((fired ?? []).map((f) => f.def.id));
  const defs = (allDefs ?? []).filter((d) => d && !d.fallback);
  const tips = [];

  const impNow = num(m?.activity?.impCount, 0);
  const numeric = [];
  for (const def of defs) {
    if (firedIds.has(def.id)) continue;
    const g = gapOf(def, m, cfg);
    if (g) numeric.push(g);
  }
  numeric.sort((a, b) => num(a.need, 99) - num(b.need, 99));

  const numericText = (g) => {
    if (g.code === "need_samples") return "再刷约 " + roundTo(g.need, 5) + " 条就能判断「" + g.text + "」";
    if (g.code === "need_time") return "再刷约 " + roundTo(g.need, 5) + " 分钟就能判断「" + g.text + "」";
    return "「" + g.text + "」还差 " + roundTo(g.need, 1) + " 项条件";
  };

  const pushNumeric = () => {
    const used = new Set();
    for (const g of numeric) {
      if (tips.length >= 2) return;
      // 同一个「还差多少」只报一次，否则会连着说两条「再刷约 15 条…」
      const key = g.code + ":" + g.need;
      if (used.has(key)) continue;
      used.add(key);
      const text = numericText(g);
      if (!tips.includes(text)) tips.push(text);
    }
  };

  const pushMissing = () => {
    if (tips.length >= 2) return;
    const hasG4 = defs.some((d) => d.family === "G4");
    const hasG6 = defs.some((d) => d.family === "G6");
    if (hasG4 && !m?.goal?.present) tips.push("写下你想看什么，才能判断方向和你想的是否一致");
    if (tips.length >= 2) return;
    if (hasG6 && !m?.walkthrough) tips.push("需要做一次界面走查（关闭步数、入口数）");
    if (tips.length >= 2) return;
    if (num(m?.platform?.knownRate, 0) < 0.6) tips.push("类别识别得还不够，再刷一些可以改善");
  };

  // 刚开始刷：先给"再刷多少"；已经刷够了：先说"缺什么输入"
  if (impNow < 20) {
    pushNumeric();
    pushMissing();
  } else {
    pushMissing();
    pushNumeric();
  }
  if (tips.length === 0) tips.push("再刷几分钟，等样本多一些");

  return "记录到的还不够：" + tips.slice(0, 2).join("；") + "。";
}

/**
 * 主结论合成。
 * @param {{states:object, fired:Array, conflicts:Array}} evaluated
 * @param {object} m 指标对象
 * @param {object} cfg
 * @param {Array} [allDefs] 事件表（用于空态时的缺口文案）
 */
export function buildConclusion(evaluated, m, cfg, allDefs = null) {
  const F = cfg?.events?.conclusion ?? {};
  const maxStates = num(F.max_states_in_main, 2);
  const maxSentences = num(F.max_sentences, 4);
  const fired = Array.isArray(evaluated?.fired) ? evaluated.fired : [];

  // ---------- 空态 ----------
  if (fired.length === 0) {
    const lines = [E20_TEXT + "。"];
    if (allDefs) lines.push(renderGap(m, cfg, fired, allDefs));
    return {
      kind: "insufficient",
      source: "template",
      lines,
      main_group: null,
      secondary_group: null,
      truncated: 0,
      used: [],
      implied: [],
      left: 0,
    };
  }

  // ---------- R3 蕴含 ----------
  const firedIds = new Set(fired.map((f) => f.def.id));
  const implied = new Set();
  for (const [up, down] of IMPLIES) {
    if (firedIds.has(up) && firedIds.has(down)) implied.add(down);
  }
  const usable = fired.filter((f) => !implied.has(f.def.id) && f.def.family);

  // ---------- 分组（R1）----------
  const byFamily = new Map();
  for (const f of usable) {
    if (!byFamily.has(f.def.family)) byFamily.set(f.def.family, []);
    byFamily.get(f.def.family).push(f);
  }
  const mainGroup = usable.length > 0 ? usable[0].def.family : null;
  const mainMembers = (byFamily.get(mainGroup) ?? []).slice(0, maxStates);

  const rest = usable.filter((f) => f.def.family !== mainGroup);
  const secondaryMember = rest.length > 0 ? rest[0] : null;
  const secondaryGroup = secondaryMember ? secondaryMember.def.family : null;

  // ---------- 句 1：机制（R1）----------
  const mechParts = [];
  for (const f of mainMembers) {
    const { mech } = phrasesOf(f.def, m, cfg);
    if (mech) mechParts.push(mech);
  }
  const mechLine = mechParts.length > 0 ? joinClauses(mechParts) + "。" : null;

  // ---------- 句 2：状态（R2）----------
  const stateParts = mainMembers.map((f) => phrasesOf(f.def, m, cfg).state).filter(Boolean);
  const anyHint = mainMembers.some((f) => f.state === "hint");
  const stateLine = stateParts.length > 0 ? (anyHint ? "大致上，" : "") + joinClauses(stateParts) + "。" : null;

  // ---------- 句 3：次组只出状态 ----------
  let secondaryLine = null;
  if (secondaryMember) {
    const { state } = phrasesOf(secondaryMember.def, m, cfg);
    if (state) {
      secondaryLine = "同时，" + (secondaryMember.state === "hint" ? "大致上，" : "") + trimPeriod(state) + "。";
    }
  }

  // ---------- 句 4：收束（A3：组合态专属标记）----------
  const usedIds = mainMembers.map((f) => f.def.id);
  if (secondaryMember) usedIds.push(secondaryMember.def.id);
  const usedCount = usedIds.length;

  let closing = null;
  if (usedCount >= 3) closing = "这几件事叠在一起，比单独出现时更难自己察觉。";
  else if (secondaryMember) closing = "这两件事是连在一起的。";
  else if (mainMembers.length >= 2) closing = "这几种表现是同一个原因。";

  // ---------- 容量（R5）----------
  const body = [mechLine, stateLine, secondaryLine].filter(Boolean);
  const budget = closing ? Math.max(1, maxSentences - 1) : maxSentences;
  const lines = body.slice(0, budget);
  if (closing && lines.length < maxSentences) lines.push(closing);

  const inText = new Set(usedIds);
  const truncated = usable.filter((f) => !inText.has(f.def.id)).length;

  return {
    kind: secondaryMember ? "multi" : usedCount >= 2 ? "paired" : "single",
    source: "template",
    lines,
    main_group: mainGroup,
    secondary_group: secondaryGroup,
    truncated,
    used: usedIds,
    implied: [...implied],
    left: truncated,
  };
}

/** 供 UI：取出可直接渲染的句子数组。 */
export function conclusionLines(result) {
  const list = Array.isArray(result?.lines) ? result.lines : [];
  return list.filter((x) => typeof x === "string" && x.trim().length > 0);
}
