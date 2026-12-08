// 03_plan —— D3 计划模型 + D12 条目—计划匹配
//
// 计划只能来自用户声明；缺失的成分为 null，不得补默认值。
// 匹配只做"关系描述"，不做价值判断。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** 计划里的"完成判据"：只在用户确实写了数量/时长/完成时才有值。 */
function parseDone(text) {
  const raw = typeof text === "string" ? text : "";
  if (!raw.trim()) return { text: null, kind: "unspecified" };
  const minutes = raw.match(/([0-9]+)\s*(分钟|分|min)/);
  if (minutes) return { text: raw.trim(), kind: "minutes", n: Number(minutes[1]) };
  const hours = raw.match(/([0-9]+)\s*(小时|h)/i);
  if (hours) return { text: raw.trim(), kind: "minutes", n: Number(hours[1]) * 60 };
  const count = raw.match(/([0-9]+)\s*(个|条|部|集)/);
  if (count) return { text: raw.trim(), kind: "count", n: Number(count[1]) };
  if (/看完|学完|看完这|结束/.test(raw)) return { text: raw.trim(), kind: "finish" };
  return { text: raw.trim(), kind: "unspecified" };
}

/**
 * 规范化计划。
 * @param {{goal?:object, text?:object}} input text 为 M10/D3 解析结果（categories/keywords/exclude/horizon/constraints）
 */
export function normalizePlan({ goal = null, text = null } = {}) {
  const topics = text?.categories && typeof text.categories === "object" ? { ...text.categories } : null;
  const normalized = topics
    ? Object.fromEntries(Object.entries(topics).map(([k, v]) => [k, round4(v)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    : null;
  return {
    present: !!(goal && (goal.goal_text || goal.text || topicCount(normalized) > 0)),
    topics: normalized,
    keywords: Array.isArray(text?.keywords) ? [...text.keywords] : [],
    exclude: Array.isArray(text?.exclude) ? [...text.exclude] : [],
    horizon_days: isNum(text?.horizon?.days) ? text.horizon.days : null,
    constraints: { daily_minutes: isNum(text?.constraints?.daily_minutes) ? text.constraints.daily_minutes : null },
    budget: { minutes_per_day: isNum(text?.constraints?.daily_minutes) ? text.constraints.daily_minutes : null },
    done: parseDone(goal?.done_text ?? ""),
    version: isNum(goal?.version) ? goal.version : null,
    effective_from: isNum(goal?.updated_at) ? goal.updated_at : null,
    source: text?.source === "llm" ? "llm" : "rule",
  };
}

const topicCount = (t) => (t ? Object.keys(t).length : 0);

/** 多目标冲突：两个方向都在计划里、且共享同一预算。 */
export function conflictOf(plan, B = {}) {
  if (!plan?.topics) return { conflicting: false, cats: [] };
  const strong = Object.entries(plan.topics).filter(([, w]) => w >= th("CONF_MIN")).map(([c]) => c).sort();
  const shared = plan.budget?.minutes_per_day != null;
  return { conflicting: strong.length >= 2 && shared, cats: strong };
}

/**
 * 预算消耗。used_min = 播放秒 + 卡片停留毫秒（换算到分钟）。
 * 只算本日（按 now 的本地日界）。
 */
export function progressOf({ plan, ledgers, sessions, now }) {
  const budget = plan?.budget?.minutes_per_day ?? null;
  if (budget == null) return { used_min_today: null, budget: null, remain: null };
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  let used = 0;
  for (const lg of ledgers.values()) {
    const playS = lg.plays.reduce((s, p) => s + (isNum(p.play_seconds) ? p.play_seconds : 0), 0);
    const visS = lg.exposures.filter((e) => e.at >= dayStart).reduce((s, e) => s + (e.visible_ms || 0) / 1000, 0);
    used += playS + visS;
  }
  const usedMin = round4(used / 60);
  return { used_min_today: usedMin, budget, remain: round4(budget - usedMin) };
}

/**
 * 条目—计划匹配（D12）。
 * @param {object} ledger 条目账本
 * @param {object} plan 计划
 * @param {object|null} session 会话账本
 * @param {Map<string,number>} upCounts 窗口内 UP 出现次数
 */
export function matchItem(ledger, plan, session, upCounts = new Map(), now = null) {
  const cat = ledger?.cat_l1 ?? null;
  const w = cat && plan?.topics ? plan.topics[cat] ?? null : null;
  const onDir = !!(plan?.present && cat && ((w != null && w >= th("W_PLAN")) || (session?.direction && session.direction === cat)));
  const excluded = !!(plan?.present && cat && (plan.exclude.includes(cat) || plan.keywords.some((k) => false) ||
    plan.exclude.some((x) => typeof x === "string" && x === cat)));
  const dur = ledger?.duration_s ?? null;
  const durationFit = dur == null ? null : dur < th("SHORT_FORM_S") ? "short" : dur > th("LONG_FORM_S") ? "long" : "mid";
  const upRepeat = ledger?.up_mid ? upCounts.get(ledger.up_mid) ?? 1 : null;
  const ageDays = isNum(ledger?.pubdate_ts) && isNum(now) ? round4((now - ledger.pubdate_ts) / 86400000) : null;
  return {
    on_dir: onDir,
    dir_weight: w,
    excluded,
    duration_fit: durationFit,
    up_repeat: upRepeat,
    is_ad: ledger?.is_ad ? "marked" : "unmarked",
    age_days: ageDays,
  };
}

/** 统计窗口内 UP 出现次数（供 matchItem 用）。 */
export function upCountsOf(ledgers) {
  const m = new Map();
  for (const lg of ledgers.values()) {
    if (!lg.up_mid) continue;
    m.set(lg.up_mid, (m.get(lg.up_mid) ?? 0) + 1);
  }
  return m;
}
