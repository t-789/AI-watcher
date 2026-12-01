// 机制 B：主结论合成（counter/10 §5 + counter/13 §2）。
//
// 输入是 evaluateEvents 的结果，输出 1–4 句抽象断言。
// 纯函数：不读时钟、不做 I/O、不写 console。
//
// 五条反吸收规则（counter/10 §4）都落在这里：
//   R1 机制句只由**已成立成员**的片段合成，未成立成员不参与
//   R2 状态句绝不共享，逐事件各出一段（现在还会按量级分档，见 phrasing.js）
//   R3 蕴含：上位**进入正文**时下位不进正文；上位没进正文时下位保留（counter/13 §P2）
//   R4 互斥已在 evaluateEvents 内解决
//   R5 容量只砍正文，不砍记录；超出部分计入 truncated
//
// counter/13 新增的三件事：
//   · 正文最多三个事件（原来两个），各带一个档位词
//   · 连接词按关系选，且同一个连接词全篇不重复
//   · 收束句按（事件数 × 是否同族 × 跨天 × 目标方向）生成，最多一句、修饰最多一个
//   · 一条负向都没成立且数据充足时，改为正向表述（机制 D）
//
// 语言纪律（counter/10 §8）：机制句与状态句都**不含数字**，数字全部留给数据区。

import { IMPLIES, gapOf, phrasesOf } from "./events.js";
import { soften } from "./language.js";
import { createPicker, closerKey, sharesPhrase } from "./variety.js";
import {
  POSITIVE_FLAT,
  POSITIVE_HEAD,
  POSITIVE_TAIL,
  closerFor,
  connectorFor,
  evaluatePositive,
} from "./phrasing.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);

export const E20_TEXT = "现在还看不出什么";

/** 证据等级排序：A 直接观测 < B 组合推断 < C 单纯推断。 */
const TIER_RANK = { A: 0, B: 1, C: 2 };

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
  const head = list[0];
  const headSubject = /^(它|你)/.exec(head)?.[1] ?? null;
  const out = [head];
  for (let i = 1; i < list.length; i += 1) {
    const part = list[i];
    const subj = /^(它|你)/.exec(part)?.[1] ?? null;
    // 只有主语相同、且后面不是"的"（领属结构）才省主语；
    // 否则会拼出「内容在滚，在翻」「…换了方向，的注意力…」这种病句。
    const canDrop = headSubject !== null && subj === headSubject && !/^(它|你)的/.test(part);
    out.push(canDrop ? part.replace(/^(它|你)/, "") : part);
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
 * 选出要进正文的事件（counter/13 §P1 / §5-5）。
 *
 * 排序：证据等级 → on/hint → 量级档（重档优先）→ 具体度 → 强度。
 * 为什么量级要压过具体度：否则一个"100% 单一类目"的强事实会被一个更"少见"但很轻的事件挤掉（§5-5）。
 *
 * @returns {Array<{def:object,state:string,strength:number,grade:number}>}
 */
function selectForMain(fired, m, cfg, maxStates) {
  const scored = [];
  for (const f of fired) {
    if (!f?.def) continue;
    const { grade } = phrasesOf(f.def, m, cfg);
    scored.push({ ...f, grade });
  }
  scored.sort((a, b) => {
    const k = (x) => [
      TIER_RANK[x.def.tier] ?? 1,
      // 门面事件（停不下来）：成立时就让它说第一句，否则它会被同族更"重"的事件长期挤掉
      x.def.headline ? 0 : 1,
      // 已成立(on)优先于只是够到门槛(hint)：别用一句话去说一件"大概成立"的事
      x.state === "on" ? 0 : 1,
      -(x.grade ?? 2),
      num(x.def.prior, 99),
      -num(x.strength, 0),
      x.def.id,
    ];
    const ka = k(a);
    const kb = k(b);
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] < kb[i]) return -1;
      if (ka[i] > kb[i]) return 1;
    }
    return 0;
  });

  const chosen = [];
  const implied = new Set();

  const take = (onlyOn) => {
    for (const f of scored) {
      if (chosen.length >= maxStates) return;
      if (onlyOn && f.state !== "on") continue;
      if (chosen.includes(f)) continue;
      const id = f.def.id;
      // C 级推断不盖过已选的直接观测（E19 尤其不能和 E6 并列，否则"集中"说了两遍，§5-4）
      if (f.def.tier === "C" && chosen.some((c) => c.def.tier !== "C")) {
        implied.add(id);
        continue;
      }
      // R3（修正版）：只有上位**已经进入正文**时，下位才让位
      if (chosen.some((c) => IMPLIES.some(([up, down]) => up === c.def.id && down === id))) {
        implied.add(id);
        continue;
      }
      chosen.push(f);
    }
  };

  // 先只收"已成立"的事件；hint（只是够到门槛）只在不足两句时补位，
  // 免得正文被三件"大概成立"的事占满。
  take(true);
  if (chosen.length < 2) take(false);

  return { chosen, implied };
}

/** 全绿分支：一条负向都没成立，且样本足够（机制 D）。 */
function buildClear(m, cfg, maxSentences, picker = null) {
  const pos = evaluatePositive(m);
  const pick = (key, fallback) => picker?.clear(key) ?? fallback;
  const lines = [pick("head", POSITIVE_HEAD) + "。"];
  if (pos.length > 0) {
    const texts = pos.map((p) => picker?.clear(p.id) ?? p.text);
    lines.push(soften(texts.join("；")) + "。");
  } else {
    lines.push(pick("flat", POSITIVE_FLAT) + "。");
  }
  lines.push(pick("tail", POSITIVE_TAIL) + "。");
  return {
    kind: "clear",
    source: "template",
    lines: lines.slice(0, Math.max(2, maxSentences)),
    truncated: 0,
    used: [],
    implied: [],
    positive: pos.map((p) => p.id),
    grades: {},
  };
}

/** 样本是否足以说"没事"（不够就只能说"看不出"）。 */
function dataSufficient(m) {
  const imp = num(m?.activity?.impCount, 0);
  const known = num(m?.platform?.knownRate, 0);
  return imp >= 20 && known >= 0.6;
}

/**
 * 主结论合成。
 * @param {{states:object, fired:Array, conflicts:Array}} evaluated
 * @param {object} m 指标对象
 * @param {object} cfg
 * @param {Array} [allDefs] 事件表（用于空态时的缺口文案）
 */
export function buildConclusion(evaluated, m, cfg, allDefs = null, opts = {}) {
  // opts.seed（运行标识）存在时启用变体池：同一 run 结果确定，换 run 换说法。
  // 不传 seed 时输出与旧版本逐字节一致（既有测试与回放不受影响）。
  const picker = opts && typeof opts.seed === "string" && opts.seed ? createPicker(opts.seed) : null;
  const F = cfg?.events?.conclusion ?? {};
  const maxStates = num(F.max_states_in_main, 3);
  const maxSentences = num(F.max_sentences, 4);
  const fired = Array.isArray(evaluated?.fired) ? evaluated.fired : [];

  // ---------- 空态 / 全绿（两条完全不同的路，counter/13 §3.1 ③）----------
  if (fired.length === 0) {
    if (dataSufficient(m)) return buildClear(m, cfg, maxSentences, picker);
    const lines = [E20_TEXT + "。"];
    if (allDefs) lines.push(renderGap(m, cfg, fired, allDefs));
    return {
      kind: "insufficient",
      source: "template",
      lines,
      truncated: 0,
      used: [],
      implied: [],
      positive: [],
      grades: {},
    };
  }

  // ---------- 选事件（R3 修正版 + C 级让位）----------
  const { chosen, implied } = selectForMain(fired, m, cfg, maxStates);

  // ---------- 逐事件成句（R2：状态句不共享，按量级分档）----------
  const lines = [];
  const parts = [];
  const usedIds = [];
  const grades = {};
  let prevFamily = null;
  let crossDay = false;
  let goalDir = null;
  let usedSame = 0;
  let usedCross = 0;
  const sides = new Set();

  // 事件落在"你"这一侧还是"它"这一侧：直接读事件自带的 evidence 槽位前缀，
  // 不另建手写表（手写表迟早和事件定义走偏）。
  const sidesOf = (def) => {
    try {
      const ev = def.evidence?.(m) ?? [];
      return ev.map((e) => String(e?.slot ?? "").split(".")[0]).filter((x) => x === "you" || x === "it");
    } catch {
      return [];
    }
  };

  for (let i = 0; i < chosen.length; i += 1) {
    const f = chosen[i];
    const { mech, state, grade } = phrasesOf(f.def, m, cfg);
    if (mech) picker?.remember(mech);
    if (state) picker?.remember(state);
    // 一句只换一处：优先换状态句（它承载档位），机制句保持标准说法；
    // 只有状态句没有可用变体时，才换机制句。这样能避免两句变体撞词。
    let mechText = picker?.mech(f.def.id) ?? mech;
    let stateText = picker?.state(f.def.id, grade, m, mechText) ?? state;
    // 机制句与状态句各自独立挑；撞词时先退状态句，再退机制句（宁可平淡也不重复）
    if (mechText && stateText && sharesPhrase(mechText, stateText)) stateText = state;
    if (mechText && stateText && sharesPhrase(mechText, stateText)) mechText = mech;
    if (mechText) picker?.remember(mechText);
    if (stateText) picker?.remember(stateText);
    const body = mechText ? joinClauses([mechText, stateText]) : trimPeriod(stateText);
    if (!body) continue;

    const sameAsPrev = prevFamily !== null && prevFamily === f.def.family;
    const conn = i === 0
      ? ""
      : (picker?.connector(i, (sameAsPrev ? "same|" : "cross|") + i) ??
         connectorFor(i, sameAsPrev, usedSame, usedCross));
    if (i > 0) {
      if (sameAsPrev) usedSame += 1;
      else usedCross += 1;
    }
    for (const side of sidesOf(f.def)) sides.add(side);

    const hint = f.state === "hint" ? "大致上，" : "";
    // 软化而不是拦截：即使词表里出现了绝对说法，这句话也照发，只是语气留余地（counter/13 §11.14）
    if (conn) picker?.remember(conn);
    const safe = hint + soften(body);
    parts.push({ id: f.def.id, conn, text: safe });
    lines.push(conn + safe + "。");

    usedIds.push(f.def.id);
    grades[f.def.id] = grade;
    prevFamily = f.def.family;
    if (f.def.family === "G7") crossDay = true;
    if (f.def.family === "G4") goalDir = f.def.id === "E11" ? "drift" : "aligned";
  }

  // ---------- 收束（C3）：最多一句，修饰最多一个 ----------
  const families = new Set(chosen.map((f) => f.def.family));
  const closerArgs = { count: usedIds.length, families: families.size, sides, crossDay, goal: goalDir };
  const closer = picker?.closer(closerKey(closerArgs)) ?? closerFor(closerArgs);
  const closerText = closer ? soften(closer) : null;
  const closerLine = closerText ? (closerText.endsWith("。") ? closerText : closerText + "。") : null;
  if (closerLine && lines.length < maxSentences) lines.push(closerLine);

  // ---------- R5 容量 ----------
  const inText = new Set(usedIds);
  const truncated = fired.filter((f) => !inText.has(f.def.id) && !implied.has(f.def.id)).length;

  // P4：kind 按正文里的事件数标，不再用"有没有第二组"当两件事
  const n = usedIds.length;
  const kind = n >= 4 ? "multi" : n === 3 ? "triple" : n === 2 ? "paired" : "single";

  return {
    // 逐句结构：LLM 层按 id 逐句改写，再原样拼回去（句数不会变）
    parts,
    closer: closerLine,
    kind,
    source: "template",
    lines,
    truncated,
    used: usedIds,
    implied: [...implied],
    positive: [],
    grades,
    // 收束句依赖的三个关系量，暴露出来便于诊断与单射检查
    relation: { crossDay, goal: goalDir, sides: [...sides].sort() },
  };
}

/** 供 UI：取出可直接渲染的句子数组。 */
export function conclusionLines(result) {
  const list = Array.isArray(result?.lines) ? result.lines : [];
  return list.filter((x) => typeof x === "string" && x.trim().length > 0);
}
