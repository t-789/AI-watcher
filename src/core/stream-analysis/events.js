// 事件层：把「用户能感知但难以自行察觉的处境」做成可判定、可反驳的一等实体。
//
// 设计依据：counter/10_事件层与结论机制.md（下称 `10`）
// 纯函数模块：无 I/O、不读时钟、不写 console。
//
// 三值判定（`10` §2.3）：
//   off  —— guards 未过，或 unless 命中，或证据条款不足
//   hint —— 证据条款满足 ≥ hint_ratio，但未全满
//   on   —— guards 全过 ∧ 证据条款全满 ∧ unless 未命中
//
// 一条硬纪律：`unless` 必须与 `clauses` 不同源。
// 同一指标反向阈值不算反例，只是把 when 写复杂了。


// ---------- 取值助手 ----------

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);
const A = (m) => m.activity ?? {};
const P = (m) => m.platform ?? {};
const T = (m) => m.attention ?? {};
// 展示用的注意力：必须与平台侧同一个上下文（默认首页）。
// 否则「你」那一栏含视频页相关推荐、「它」那一栏只算首页，两列分母不同，
// 用户会看到「你 60% / 它 100%」这种不可比的对照。
const TM = (m) => m.attentionMain ?? m.attention ?? {};
const W = (m) => m.window ?? {};
const S = (m) => m.situation ?? {};
const H = (m) => m.history ?? {};
const G = (m) => m.goal ?? null;
const WT = (m) => m.walkthrough ?? null;

/** 阈值取用：cfg.events[block][field]，缺省回落到 dflt。 */
function th(cfg, block, field, dflt) {
  return num(cfg?.events?.[block]?.[field], dflt);
}

const topCat = (m) => P(m).ranked?.[0]?.[0] ?? null;
const topShare = (m) => (isNum(P(m).ranked?.[0]?.[1]) ? P(m).ranked[0][1] : null);
const catCount = (m) => (Array.isArray(P(m).ranked) ? P(m).ranked.length : null);
const searchShare = (m) => {
  const total = num(P(m).impCount, 0);
  const search = num(P(m).ctx_counts?.search, 0);
  return total > 0 ? search / total : 0;
};
/** 窗口内两条曝光的最大间隔（秒）：判「仍在增长」的辅助量。 */
const windowGrowth = (m) => (isNum(W(m).growth) ? W(m).growth : null);

// ---------- 机制族 ----------

export const FAMILIES = Object.freeze({
  G1: { name: "间隔给糖", members: ["E1", "E2", "E5", "E14"] },
  G2: { name: "只给一类", members: ["E6", "E7", "E8", "E10", "E19"] },
  G3: { name: "换方向试", members: ["E9"] },
  G4: { name: "和你想的不一样", members: ["E11", "E12"] },
  G5: { name: "注意力断开", members: ["E3", "E4", "E13"] },
  G6: { name: "结构难退", members: ["E15", "E16"] },
  G7: { name: "跨天累积", members: ["E17", "E18"] },
});

// ---------- 蕴含与互斥（`10` §4.3 / §4.4）----------

/** [上位, 下位]：上位成立时，下位不进正文（改记数据区）。 */
export const IMPLIES = Object.freeze([["E1", "E4"]]);

/** [A, B]：语义对立，不能同时成立。 */
export const EXCLUSIVE = Object.freeze([
  ["E1", "E2"],
  ["E11", "E12"],
]);

// ---------- 事件表 ----------
//
// 字段：guards（前置，不计入证据）/ clauses（证据，决定 on/hint）/ unless（反例）
//       lift（可选，strength 的"超出阈值程度"）
//       mech（机制句，可空）/ state（状态句，必有）
//       evidence（供给数据区；slot 见 display.js）

export const EVENTS = [
  {
    id: "E1",
    core: [0, 1],
    name: "停不下来",
    family: "G1",
    tier: "B",
    prior: 10,
    guards: [(m) => num(A(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => num(A(m).skipRate, -1) > th(cfg, "stuck", "skip_min", 0.6),
      (m, cfg) => num(A(m).continuousMin, 0) >= th(cfg, "stuck", "continuous_min", 30),
      (m, cfg) => {
        const g = windowGrowth(m);
        return g != null && g >= th(cfg, "stuck", "growth_min", 1.0);
      },
    ],
    // 反例来自「深度」而非「速度」：看得进去就不是停不下来
    unless: (m, cfg) =>
      num(A(m).openRatio, 0) > th(cfg, "stuck", "open_max", 0.3) ||
      num(A(m).completeRatio, 0) > th(cfg, "stuck", "complete_max", 0.5),
    lift: (m, cfg) => {
      const over = num(A(m).continuousMin, 0) / th(cfg, "stuck", "continuous_min", 30);
      return Math.min(1, Math.max(0, (over - 1) / 2));
    },
    mech: () => "它把你想看的隔几条才给一次，你就一直往下翻。",
    state: () => "你已经很难在中途停下来",
    evidence: (m) => [
      { slot: "you.skip", value: num(A(m).impCount, 0) },
      { slot: "it.supply", value: num(P(m).impCount, 0) },
      { slot: "you.depth", medianSec: A(m).playMedianS ?? null, completeRatio: A(m).completeRatio ?? null },
    ],
  },

  {
    id: "E2",
    core: [0, 1],
    name: "放松",
    family: "G1",
    tier: "B",
    prior: 20,
    guards: [(m) => num(A(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => num(A(m).completeRatio, 0) > th(cfg, "relaxing", "complete_min", 0.5),
      (m, cfg) => num(A(m).openRatio, 0) > th(cfg, "relaxing", "open_min", 0.3),
      (m, cfg) => num(A(m).skipRate, 1) < th(cfg, "relaxing", "skip_max", 0.5),
    ],
    unless: (m, cfg) => num(A(m).continuousMin, 0) > th(cfg, "relaxing", "continuous_max", 60),
    mech: () => null,
    state: () => "这一次你是挑着看的",
    evidence: (m) => [
      { slot: "you.open", value: num(A(m).openCount, 0), ratio: A(m).openRatio ?? null },
      { slot: "it.supply", value: num(P(m).impCount, 0) },
    ],
  },

  {
    id: "E3",
    core: [0],
    name: "快速挑选",
    family: "G5",
    tier: "B",
    prior: 40,
    guards: [(m) => num(A(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => num(A(m).skipRate, 0) > th(cfg, "fast_picking", "skip_min", 0.5),
      (m, cfg) => num(A(m).openRatio, 0) > th(cfg, "fast_picking", "open_min", 0.3),
    ],
    unless: (m, cfg) => num(A(m).completeRatio, 0) < th(cfg, "fast_picking", "complete_min", 0.2),
    mech: () => "你一直在翻着找想看的东西。",
    state: () => "到现在还没找到",
    evidence: (m) => [
      { slot: "you.skip", value: num(A(m).impCount, 0) },
      { slot: "it.supply", value: num(P(m).impCount, 0) },
    ],
  },

  {
    id: "E4",
    core: [0],
    name: "划但没在看",
    family: "G5",
    tier: "B",
    prior: 45,
    guards: [(m) => num(A(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => num(A(m).skipRate, 0) > th(cfg, "scroll_no_watch", "skip_min", 0.6),
      (m, cfg) => num(A(m).openRatio, 1) < th(cfg, "scroll_no_watch", "open_max", 0.2),
    ],
    unless: (m, cfg) => num(A(m).runSpanMin, 999) < th(cfg, "scroll_no_watch", "span_min", 10),
    mech: () => "内容一直在往下滚。",
    state: () => "你在翻，但没在看",
    evidence: (m) => [
      { slot: "you.skip", value: num(A(m).impCount, 0) },
      { slot: "it.supply", value: num(P(m).impCount, 0) },
    ],
  },

  {
    id: "E5",
    core: [0],
    name: "供给快过观看",
    family: "G1",
    tier: "B",
    prior: 30,
    guards: [(m) => num(A(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => isNum(A(m).paceMedianSec) && A(m).paceMedianSec < th(cfg, "supply_outpaces", "pace_max", 15),
      (m, cfg) => num(A(m).openRatio, 1) < th(cfg, "supply_outpaces", "open_max", 0.2),
    ],
    unless: (m, cfg) => num(A(m).skipRate, 1) < th(cfg, "supply_outpaces", "skip_min", 0.4),
    mech: () => "你划走一条，它马上补一条。",
    state: () => "你越划越快，看进去的越来越少",
    evidence: (m) => [
      { slot: "you.skip", value: num(A(m).impCount, 0), paceSec: A(m).paceMedianSec ?? null },
      { slot: "it.supply", value: num(P(m).impCount, 0) },
    ],
  },

  {
    id: "E6",
    core: [0, 1],
    name: "只给一类",
    family: "G2",
    tier: "B",
    prior: 15,
    guards: [
      (m, cfg) => num(P(m).knownRate, 0) >= th(cfg, "narrows", "known_min", 0.6),
      (m) => num(P(m).impCount, 0) >= 20,
    ],
    clauses: [
      (m, cfg) => isNum(P(m).entropy) && P(m).entropy < th(cfg, "narrows", "entropy_max", 0.45),
      (m, cfg) => isNum(topShare(m)) && topShare(m) >= th(cfg, "narrows", "top_min", 0.5),
      (m, cfg) => isNum(catCount(m)) && catCount(m) <= th(cfg, "narrows", "cats_max", 4),
    ],
    // 反例来自「来源」而非「分布」：用户自己在搜，就不是平台在收窄
    unless: (m, cfg) => searchShare(m) > th(cfg, "narrows", "search_share_max", 0.3),
    lift: (m, cfg) => {
      const s = topShare(m);
      if (!isNum(s)) return 0;
      const base = th(cfg, "narrows", "top_min", 0.5);
      return Math.min(1, Math.max(0, (s - base) / (1 - base)));
    },
    mech: () => "它给你的东西越来越集中在同一类。",
    state: () => "你已经很少刷到这一类之外的内容",
    evidence: (m) => [
      { slot: "you.attention", cat: TM(m).top?.[0] ?? null, share: TM(m).top?.[1] ?? null },
      { slot: "it.narrow", from: null, to: catCount(m) },
      { slot: "it.bias", cat: topCat(m), share: topShare(m) },
    ],
  },

  {
    id: "E7",
    core: [0],
    name: "重复端上来",
    family: "G2",
    tier: "A",
    prior: 25,
    // uniqueCount 是 repeatRate 的补集，属"同源"，因此放在 guard 而不是 unless
    guards: [
      (m, cfg) => num(P(m).impCount, 0) >= th(cfg, "repeats", "imp_min", 20),
      (m) => num(P(m).uniqueCount, 0) >= 5,
    ],
    clauses: [
      (m, cfg) => num(P(m).repeatRate, 0) > th(cfg, "repeats", "repeat_min", 0.35),
      (m, cfg) => num(P(m).authorRunMax, 0) >= th(cfg, "repeats", "run_min", 3),
    ],
    // tier A 直接观测（同一条 bvid 被重复曝光），不存在"另一种解释"，故无反例。
    // 见 counter/10 §2.1 的例外条款：单条款/直接观测事件以 guard 代替反例。
    unless: () => false,
    mech: () => "之前给过的内容，它还在给。",
    state: () => "你看到的新东西变少了",
    // 拆成两条：一行只说一件事（counter/11 D3）
    evidence: (m) => {
      const out = [];
      const dup = Math.max(0, num(P(m).impCount, 0) - num(P(m).uniqueCount, 0));
      if (dup > 0) out.push({ slot: "it.repeat", value: dup, total: num(P(m).impCount, 0) });
      const run = num(P(m).authorRunMax, 0);
      if (run >= 3) out.push({ slot: "it.run", value: run, name: P(m).authorRunName ?? null });
      return out;
    },
  },

  {
    id: "E8",
    core: [0],
    name: "单一来源",
    family: "G2",
    tier: "B",
    prior: 35,
    guards: [(m) => num(P(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => isNum(P(m).authorHhi) && P(m).authorHhi > th(cfg, "single_source", "hhi_min", 0.4),
      (m, cfg) => isNum(P(m).topAuthorShare) && P(m).topAuthorShare > th(cfg, "single_source", "top_share_min", 0.3),
    ],
    unless: (m, cfg) => num(P(m).authorCount, 0) >= th(cfg, "single_source", "authors_max", 20),
    mech: () => "它给你的内容大多出自同一个人。",
    state: () => "你看到的视角变得单一",
    evidence: (m) => [
      {
        slot: "it.bias",
        cat: null,
        author: P(m).topAuthorName ?? null,
        authorShare: isNum(P(m).topAuthorShare) ? P(m).topAuthorShare : null,
        authors: num(P(m).authorCount, 0),
      },
    ],
  },

  {
    id: "E9",
    core: [0],
    name: "换方向试探",
    family: "G3",
    tier: "B",
    prior: 60,
    guards: [(m) => num(P(m).impCount, 0) >= 20],
    clauses: [
      (m, cfg) => num(P(m).noveltyCount, 0) >= th(cfg, "probing", "novel_min", 2),
      (m, cfg) => {
        const cats = num(catCount(m), 0);
        if (cats <= 0) return false;
        return num(P(m).noveltyCount, 0) / cats >= th(cfg, "probing", "novel_share_min", 0.2);
      },
    ],
    // 反例来自「来源」：用户自己搜来的新类目不算试探
    unless: (m) => num(P(m).ctx_counts?.search, 0) > 0,
    mech: () => "它一直在换方向给你，像在试哪一种能留住你。",
    state: () => "到现在还没有一种真正留住你",
    evidence: (m) => [{ slot: "it.switch", value: num(P(m).noveltyCount, 0) }],
  },

  {
    id: "E10",
    core: [0],
    name: "只给大爆款",
    family: "G2",
    tier: "B",
    prior: 65,
    guards: [(m, cfg) => num(P(m).impCount, 0) >= th(cfg, "only_hits", "imp_min", 30)],
    clauses: [
      (m, cfg) => isNum(P(m).headShare) && P(m).headShare > th(cfg, "only_hits", "head_min", 0.5),
      (m, cfg) => num(P(m).freshKnown, 0) >= num(P(m).impCount, 0) * th(cfg, "only_hits", "fresh_known_min", 0.5),
    ],
    // 反例来自「用户主动性」：大部分都点开，说明是他在挑热门，不是平台只给热门
    unless: (m, cfg) => num(A(m).openRatio, 0) > th(cfg, "only_hits", "open_max", 0.3),
    mech: () => "它只把最多人看的那一小部分给你。",
    state: () => "你很少看到没那么热门的东西",
    evidence: (m) => [{ slot: "it.bias", cat: null, share: P(m).headShare ?? null, head: true }],
  },

  {
    id: "E11",
    core: [0],
    name: "和想看的对不上",
    family: "G4",
    tier: "B",
    prior: 70,
    guards: [(m) => !!G(m)?.present],
    clauses: [
      (m, cfg) => isNum(G(m)?.drift) && G(m).drift > th(cfg, "goal", "drift_min", 0.3),
      (m) => num(P(m).knownRate, 0) >= 0.6,
    ],
    unless: () => false,
    mech: () => "它给的东西和你说想看的不是同一类。",
    state: () => "你想要的没有出现",
    evidence: (m) => [
      { slot: "you.attention", cat: TM(m).top?.[0] ?? null, share: TM(m).top?.[1] ?? null },
      { slot: "it.bias", cat: topCat(m), share: topShare(m) },
      { slot: "ev.goal", drift: G(m).drift ?? null },
    ],
  },

  {
    id: "E12",
    core: [0],
    name: "基本对得上",
    family: "G4",
    tier: "B",
    prior: 75,
    guards: [(m) => !!G(m)?.present],
    clauses: [
      (m, cfg) => isNum(G(m)?.drift) && G(m).drift <= th(cfg, "goal", "aligned_max", 0.2),
      (m) => num(P(m).knownRate, 0) >= 0.6,
    ],
    unless: () => false,
    mech: () => "它给的和你想看的接近。",
    state: () => "这次方向是对的",
    evidence: (m) => [{ slot: "ev.goal", drift: G(m).drift ?? null }],
  },

  {
    id: "E13",
    core: [0],
    name: "注意力换向",
    family: "G5",
    tier: "B",
    prior: 80,
    guards: [(m, cfg) => num(T(m).knownGaze, 0) >= th(cfg, "attention_switch", "gaze_min", 40)],
    clauses: [
      (m, cfg) => isNum(m.attentionShift) && m.attentionShift >= th(cfg, "attention_switch", "shift_min", 0.15),
      (m, cfg) => num(T(m).knownRate, 0) >= th(cfg, "attention_switch", "known_min", 0.6),
    ],
    unless: () => false,
    mech: () => "你看到的内容在中途换了方向。",
    state: () => "你的注意力也跟着换了一次",
    evidence: (m) => [
      { slot: "you.attention", cat: TM(m).top?.[0] ?? null, share: TM(m).top?.[1] ?? null },
      { slot: "ev.shift", value: m.attentionShift ?? null },
    ],
  },

  {
    id: "E14",
    core: [0],
    name: "越刷越急",
    family: "G1",
    tier: "B",
    prior: 85,
    guards: [(m, cfg) => num(A(m).impCount, 0) >= th(cfg, "accelerating", "imp_min", 30)],
    clauses: [(m) => isNum(A(m).rhythmShift) && A(m).rhythmShift < 0],
    // 单条款事件：条款的否定不是反例，见 counter/10 §2.1 例外条款
    unless: () => false,
    mech: () => "内容换得越来越快。",
    state: () => "你停留的时间越来越短",
    evidence: (m) => [
      { slot: "you.skip", value: num(A(m).impCount, 0), paceSec: A(m).paceMedianSec ?? null },
      { slot: "you.dwell", ms: A(m).cardDwellMedianMs ?? null },
    ],
  },

  {
    id: "E15",
    core: [0],
    name: "想关不容易",
    family: "G6",
    tier: "B",
    prior: 90,
    guards: [(m) => !!WT(m) && isNum(WT(m).closeSteps)],
    clauses: [(m, cfg) => WT(m).closeSteps >= th(cfg, "walkthrough", "steps_min", 3)],
    unless: () => false,
    mech: () => "想关掉个性化推荐要绕好几步。",
    state: () => "它不是一个顺手就能关掉的东西",
    evidence: (m) => [{ slot: "ev.walkthrough", label: "关闭个性化要走的步数", value: WT(m).closeSteps }],
  },

  {
    id: "E16",
    core: [0],
    name: "入口很少",
    family: "G6",
    tier: "B",
    prior: 91,
    guards: [(m) => !!WT(m) && isNum(WT(m).entryCount)],
    clauses: [(m, cfg) => WT(m).entryCount < th(cfg, "walkthrough", "entries_max", 3)],
    unless: () => false,
    mech: () => "除了默认这一条路，可用的入口很少。",
    state: () => "你能换的选择不多",
    evidence: (m) => [{ slot: "ev.walkthrough", label: "可用的内容入口", value: WT(m).entryCount }],
  },

  {
    id: "E17",
    core: [0],
    name: "跨天反复",
    family: "G7",
    tier: "B",
    prior: 95,
    guards: [(m, cfg) => num(H(m).daysActive, 0) >= th(cfg, "recurring", "days_min", 3)],
    clauses: [(m, cfg) => num(H(m).recurStreak, 0) >= th(cfg, "recurring", "streak_min", 3)],
    unless: () => false,
    mech: () => "这种安排不是今天才有的。",
    state: () => "你已经在好几个不同的日子遇到同样的情形",
    evidence: (m) => [
      { slot: "ev.history", label: "有记录的天数", value: num(H(m).daysActive, 0) },
      { slot: "ev.history", label: "同一处境连续出现的天数", value: num(H(m).recurStreak, 0) },
    ],
  },

  {
    id: "E18",
    core: [0],
    name: "一次比一次久",
    family: "G7",
    tier: "B",
    prior: 96,
    guards: [(m, cfg) => Array.isArray(H(m).prevDurations) && H(m).prevDurations.length >= th(cfg, "longer", "records_min", 3)],
    clauses: [
      (m, cfg) => {
        const prev = H(m).prevDurations ?? [];
        if (prev.length === 0) return false;
        const sorted = [...prev].sort((a, b) => a - b);
        const mid = sorted[Math.floor(sorted.length / 2)];
        if (!isNum(mid) || mid <= 0) return false;
        return num(A(m).runSpanMin, 0) > mid * th(cfg, "longer", "ratio_min", 1.5);
      },
    ],
    unless: () => false,
    mech: () => null,
    state: () => "你每次停留的时间在变长",
    evidence: (m) => [
      { slot: "ev.history", label: "这一次的时长", value: Math.round(num(A(m).runSpanMin, 0)), unit: "分钟" },
    ],
  },

  {
    id: "E19",
    core: [0],
    name: "可能被归类",
    family: "G2",
    tier: "C",
    prior: 99,
    guards: [
      (m, cfg) => num(P(m).impCount, 0) >= th(cfg, "maybe_labeled", "imp_min", 100),
      (m, cfg) => num(P(m).knownRate, 0) >= th(cfg, "maybe_labeled", "known_min", 0.5),
    ],
    clauses: [(m, cfg) => isNum(topShare(m)) && topShare(m) >= th(cfg, "maybe_labeled", "top_min", 0.3)],
    // 单条款事件：条款的否定不是反例（且本事件整体由 tier C + 「可能」限定）
    unless: () => false,
    mech: (m) => `它可能已经把你归进「${topCat(m) ?? "某一类"}」这一类。`,
    state: () => "你看到的东西会越来越像同一类人看的",
    evidence: (m) => [{ slot: "it.bias", cat: topCat(m), share: topShare(m) }],
  },

  {
    id: "E20",
    name: "看不出",
    family: null,
    tier: null,
    prior: 999,
    fallback: true,
    guards: [],
    clauses: [],
    unless: () => false,
    mech: () => null,
    state: () => "现在还看不出什么",
    evidence: () => [],
  },
];

export const EVENT_IDS = EVENTS.map((e) => e.id);
const BY_ID = new Map(EVENTS.map((e) => [e.id, e]));
export function eventById(id) {
  return BY_ID.get(id) ?? null;
}

// ---------- 三值判定 ----------

/**
 * @returns {"off"|"hint"|"on"}
 */
export function triState(def, m, cfg) {
  if (!def || def.fallback) return "off";
  const guards = def.guards ?? [];
  for (const g of guards) {
    let ok = false;
    try {
      ok = !!g(m, cfg);
    } catch {
      ok = false;
    }
    if (!ok) return "off";
  }
  const clauses = def.clauses ?? [];
  if (clauses.length === 0) return "off";
  let hit = 0;
  for (const c of clauses) {
    let ok = false;
    try {
      ok = !!c(m, cfg);
    } catch {
      ok = false;
    }
    if (ok) hit += 1;
  }
  let blocked = false;
  try {
    blocked = !!def.unless?.(m, cfg);
  } catch {
    blocked = false;
  }
  if (blocked) return "off";
  if (hit === clauses.length) return "on";
  // hint = 核心条款全中 ∧ 未全满（counter/10 §2.3）。
  // 为什么必须有 core：只看"命中比例"会让单个条款就触发（例如只凭"作者数多"就说停不下来），
  // 反而制造误报。core 标出"没有它就不能算有迹象"的那几条。
  const core = def.core ?? [0];
  for (const i of core) {
    let ok = false;
    try {
      ok = !!clauses[i]?.(m, cfg);
    } catch {
      ok = false;
    }
    if (!ok) return "off";
  }
  const ratio = num(cfg?.events?.hint_ratio, 0.6);
  const need = Math.max(core.length, Math.round(clauses.length * ratio));
  if (hit >= need && hit < clauses.length) return "hint";
  return "off";
}

/** 0..1，仅用于排序，不进措辞（`10` §2.5）。 */
export function strengthOf(def, m, cfg) {
  const clauses = def?.clauses ?? [];
  if (clauses.length === 0) return 0;
  let hit = 0;
  for (const c of clauses) {
    try {
      if (c(m, cfg)) hit += 1;
    } catch {
      /* 视为未满足 */
    }
  }
  const ratio = hit / clauses.length;
  let lift = ratio;
  try {
    const l = def.lift?.(m, cfg);
    if (isNum(l)) lift = Math.min(1, Math.max(0, l));
  } catch {
    /* 用 ratio 兜底 */
  }
  return Number((0.6 * ratio + 0.4 * lift).toFixed(4));
}

// ---------- 全量判定 + 解互斥 ----------

/**
 * 互斥裁决：同组只能留一个。取 on 优先、strength 高者、prior 小者。
 * 抽出成纯函数是为了可单测——两张互斥表当前在数值上已互斥，
 * 这段代码是**防御性**的，不能靠真实场景触发来验证。
 * @param {Map<string,{def:object,state:string,strength:number}>} meta
 * @param {Array<[string,string]>} [pairs]
 * @returns {Array<{kept:string, dropped:string, reason:string}>}
 */
export function resolveExclusive(meta, pairs = EXCLUSIVE) {
  const conflicts = [];
  for (const [a, b] of pairs) {
    if (!meta.has(a) || !meta.has(b)) continue;
    const x = meta.get(a);
    const y = meta.get(b);
    const rank = (z) => (z.state === "on" ? 1 : 0) * 1000 + z.strength * 100 - z.def.prior / 1000;
    const winner = rank(x) >= rank(y) ? x : y;
    const loser = winner === x ? y : x;
    meta.delete(loser.def.id);
    conflicts.push({ kept: winner.def.id, dropped: loser.def.id, reason: "exclusive" });
  }
  return conflicts;
}

/**
 * @returns {{ states: Record<string,"off"|"hint"|"on">, fired: Array, off: string[], conflicts: Array }}
 */
export function evaluateEvents(m, cfg) {
  const states = {};
  const meta = new Map();
  for (const def of EVENTS) {
    if (def.fallback) continue;
    const st = triState(def, m, cfg);
    states[def.id] = st;
    if (st !== "off") {
      meta.set(def.id, { def, state: st, strength: strengthOf(def, m, cfg) });
    }
  }


  // 解互斥（§4.4）：被裁决掉的事件置 off，并记录原因
  const conflicts = resolveExclusive(meta);
  for (const c of conflicts) states[c.dropped] = "off";

  // 排序（counter/10 §5.2）：证据等级 → 是否 on → 强度 → prior → id
  // 为什么 tier 排第一：C 级是推断（"可能被归类"），不该盖过 A 级的直接观测（"同一条被反复端上来"）。
  const TIER_RANK = { A: 0, B: 1, C: 2 };
  const keyOf = (f) => [
    TIER_RANK[f.def.tier] ?? 1,
    f.state === "on" ? 0 : 1,
    -f.strength,
    f.def.prior,
    f.def.id,
  ];
  const fired = [...meta.values()].sort((x, y) => {
    const a = keyOf(x);
    const b = keyOf(y);
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  });

  const off = EVENTS.filter((d) => !d.fallback && states[d.id] === "off").map((d) => d.id);
  return { states, fired, off, conflicts };
}

// ---------- 缺口（供 E20 的"还差什么"）----------

/**
 * 距成立还差多少。只对"guard 已过、clause 差一点"的事件给出可执行建议。
 * @returns {{code:string, need:number, unit:string, eventId:string, text:string}|null}
 */
export function gapOf(def, m, cfg) {
  if (!def || def.fallback) return null;

  // 样本量与时长是最常见的缺口，先判它们，给出的建议最具体
  const impNow = num(A(m).impCount, 0);
  if (impNow < 20) {
    return { code: "need_samples", need: 20 - impNow, unit: "条", eventId: def.id, text: def.name };
  }
  const spanNow = num(A(m).runSpanMin, 0);
  if (spanNow < 10) {
    return {
      code: "need_time",
      need: Math.max(1, Math.ceil(10 - spanNow)),
      unit: "分钟",
      eventId: def.id,
      text: def.name,
    };
  }

  const guards = def.guards ?? [];
  for (const g of guards) {
    let ok = false;
    try {
      ok = !!g(m, cfg);
    } catch {
      ok = false;
    }
    // 非样本类 guard 未过：不给建议（例如缺走查、缺目标），由 blockers 其它分支处理
    if (!ok) return null;
  }
  const clauses = def.clauses ?? [];
  let hit = 0;
  for (const c of clauses) {
    try {
      if (c(m, cfg)) hit += 1;
    } catch {
      /* 未满足 */
    }
  }
  if (hit === clauses.length) return null;
  return { code: "need_conditions", need: clauses.length - hit, unit: "项", eventId: def.id, text: def.name };
}

/** 供文案层使用：把事件的机制句与状态句取出来（保持纯函数）。 */
export function phrasesOf(def, m, cfg) {
  let mech = null;
  let state = "";
  try {
    const v = def.mech?.(m, cfg);
    mech = typeof v === "string" && v.trim() ? v.trim() : null;
  } catch {
    mech = null;
  }
  try {
    const v = def.state?.(m, cfg);
    state = typeof v === "string" ? v.trim() : "";
  } catch {
    state = "";
  }
  return { mech, state };
}
