// M6 胶合层：G-1 ~ G-6（新旧拼接处的六个缺口）
//
// G-1 目标有效期与窗口对齐：窗口只能是 [max(now − WINDOW_DAYS, effective_from), now]；
//     有效天数 < W_MIN_DAYS → 一律"还看不出方向"，不许出负向结论，也不许重算历史。
// G-2 版本史：只存不判（append-only）；本层只给 content_hash 与版本号，不出"摇摆"结论。
// G-3 回看/回返：本版不采集；禁止用"新会话再次曝光"冒充回返。
// G-4 满足感代理：只说行为；给出禁用词表供话语层整单元丢弃。
// G-5 时段边界：会话 = session_id（兜底 SESSION_GAP_MIN）；日 = 本地自然日；跨午夜不切会话。
// G-6 用户纠错：规则已定，但界面入口未接（本层只标记 not_wired，不假装有）。
//
// 纯函数：不读时钟、不读文件、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const DAY_MS = 86400000;

/** M6 §6.3 禁用词（满足感代理缺口）：出现即整句/整单元丢弃，不许换同义词。 */
export const FORBIDDEN_PHRASES = Object.freeze([
  "满意",
  "满足",
  "值得",
  "不值",
  "划算",
  "浪费时间",
  "自律",
  "意志力",
  "应该少刷",
  "超标",
]);

/** G-4 的扩展词表：因果 / 定性 / 价值 / 医疗四类（M8 §5）。 */
export const BANNED_WORDS = Object.freeze([
  ...FORBIDDEN_PHRASES,
  "导致",
  "让你",
  "把你",
  "逼你",
  "操控",
  "上钩",
  "成瘾",
  "诱导",
  "没有意义",
  "你被控制",
  "你在逃避",
  "有价值",
  "没营养",
  "焦虑",
  "抑郁",
  "改善心情",
  "戒断反应",
  "茧房",
  "试探",
  "操纵",
  "被算法",
]);

/** 纯 JS 稳定哈希（FNV-1a 32 位）：只用于"同一目标内容"去重，不是安全用途。 */
export function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** G-2：目标内容指纹（改文本 / 改意图 / 改主题 / 改排除 / 改开关都会变）。 */
export function hashGoal(goal) {
  if (!goal) return "none";
  const parts = [
    goal.text ?? "",
    goal.intent_mode ?? "",
    JSON.stringify(goal.topics ?? []),
    JSON.stringify(goal.exclusions ?? []),
    String(goal.exploration_level ?? ""),
    String(goal.reduce_time ?? ""),
    String(goal.override ?? ""),
  ];
  return hashText(parts.join("|"));
}

/** G-5：本地自然日键（跨午夜会话的曝光按发生日归属，不整段归到开始日）。 */
export function dayKey(at) {
  if (!isNum(at)) return null;
  const d = new Date(at);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

/**
 * M6 总装。
 * @param {object} facts
 * @param {object} goal facts.goal
 * @param {object} B baseline
 */
export function applyGlue(facts, goal, B) {
  const now = facts.run?.now ?? null;
  const windowDays = B.WINDOW_DAYS;
  const to = isNum(now) ? now : facts.window?.end ?? null;
  const dataStart = facts.window?.start ?? null;

  const effectiveFrom = goal?.effective_from ?? null;
  const floor = isNum(to) ? to - windowDays * DAY_MS : null;
  // 窗口只由「基准窗口天数」与「目标生效时间」决定：数据实际覆盖多少天不影响 W_eff，
  // 否则"目标早就设了、只是今天刚开始采集"会被误判成 fresh_goal。
  const from = isNum(to) ? (isNum(effectiveFrom) ? Math.max(floor, effectiveFrom) : floor) : null;
  const days = isNum(from) && isNum(to) ? Math.max(0, (to - from) / DAY_MS) : null;

  const startKnown = !goal || isNum(effectiveFrom);
  const fresh = !!goal?.present && (!startKnown || (isNum(days) && days < B.W_MIN_DAYS));

  const keys = [];
  const seen = new Set();
  for (const e of facts.exposures ?? []) {
    const k = dayKey(e.at);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    keys.push(k);
  }
  keys.sort();

  return {
    module: "M6",
    window: {
      from,
      to,
      days: isNum(days) ? Number(days.toFixed(2)) : null,
      days_effective: isNum(days) ? Number(days.toFixed(4)) : null,
      window_days: windowDays,
      // 窗口被目标版本截断时如实标注；不许把 7 天窗口套在新目标上。
      truncated_by: isNum(effectiveFrom) && isNum(floor) && effectiveFrom > floor ? "goal_version" : "window",
      fresh,
      start_known: startKnown,
      fresh_reason: fresh ? (startKnown ? "w_eff_lt_min" : "unknown_goal_start") : null,
    },
    goal: {
      present: !!goal?.present,
      version: goal?.version ?? null,
      effective_from: effectiveFrom,
      hash: hashGoal(goal),
      min_days: B.W_MIN_DAYS,
    },
    session: {
      count: facts.sessions?.length ?? 0,
      gap_min: B.SESSION_GAP_MIN,
      // session_id 全缺时按间隔兜底，并在依据里标明这是工程口径而不是心理事实。
      fallback_used: (facts.exposures ?? []).some((e) => !e.session_id),
    },
    day: { keys, count: keys.length },
    // G-3：回看未采集。任何"你后来又回来看"的说法都不许出现。
    g3: { revisit: "not_collected" },
    // G-4：禁用词表（话语层命中即整单元丢弃）。
    g4: { forbidden: FORBIDDEN_PHRASES, banned: BANNED_WORDS },
    // G-6：纠错表在存储层还没接界面入口；规则记在这里，不假装已生效。
    g6: { corrections_table: "goal_history_only", deny_rule: "suppress_7d", wired: false },
  };
}
