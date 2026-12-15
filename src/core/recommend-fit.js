// 按需推荐的**需求匹配准入层**（2026-12-15）。
//
// 目标：在排序之前先回答"这条内容是否符合用户的具体需求 / 是否命中排除条件"，
// 只有判为"符合（match / partial）"的候选才有资格进入排序；无关与资料不足的
// 不拿来凑数。排序权重与 `rankRecommendations` 的公式完全不动——本文件只产出
// "哪些候选有资格"和一份给界面用的状态摘要。
//
// 纯函数：不读时钟、不联网、不写日志；`now` / `windowDays` 由调用方给。
// 口径见 docs/RECOMMENDATION-SPEC.md「需求匹配（准入）」。
import { DAY_MS, WINDOW_DAYS, RELAX_GROUP, RELAX_INTENT_RE } from "./constants.js";
import { itemTopics } from "./metrics.js";

const ENGAGED_ACTIONS = new Set(["open", "watch"]);
// 目标框里只写了"无 / 都行 / 随便"这类：等于没写目标（与 ai.js 的 NO_GOAL_TEXT 同口径）。
const NO_GOAL_TEXT = /^(?:无|没有|没|暂无|暂时没有|还没有|还没想好|都行|随便|无所谓|不知道|未填写|none|null|无目标)$/i;

// 排除从句的标记：出现这些词的分句不参与"需求词"，整句尾部作为排除词。
const EXCLUSION_MARK = /(?:不想看|不想|不要看|不要|不看|排除|讨厌|少推|别推|别推荐|不要推|别给|别看)(.*)$/;
const EXCLUSION_SPLIT = /(?:或者|[和与及或、,，;；\s])+/;

// 只用来去掉"意图动词/虚词/放松语气词"，不当作关键词；按长词优先替换。
const INTENT_WORDS = [
  "打发时间", "放松一下", "想了解", "想看看", "想看", "想学", "想练", "想找", "想刷", "只想看", "只看", "只想",
  "想要", "希望", "打算", "准备", "顺便", "并且", "以及", "而且", "但是", "不过", "只是",
  "放松", "轻松", "休息", "解压", "消遣", "休闲", "娱乐", "摸鱼", "看点", "一点", "一些",
  "了解", "看看", "一下", "推荐", "内容", "视频", "方向", "相关", "之类", "方面",
];

/** 需求词命中比例达到一半（四舍五入向上）才算符合。 */
const MATCH_RATIO = 0.5;

function clampRatio(value) {
  const n = Number(value);
  return Number.isFinite(n) ? (n < 0 ? 0 : n > 1 ? 1 : n) : 0;
}

function textOf(item) {
  const title = typeof item?.title === "string" ? item.title : "";
  const desc = typeof item?.desc === "string" ? item.desc : "";
  const source = typeof item?.source_name === "string" ? item.source_name : "";
  return (title + "\n" + desc + "\n" + source).toLowerCase();
}

function cleanExclusion(value) {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return text.length > 0 && text.length <= 40 ? text : "";
}

/** goal.exclusions 里的显式排除词（原样，不拆句）。 */
function explicitExclusions(goal) {
  const raw = Array.isArray(goal?.exclusions) ? goal.exclusions : [];
  return raw.map(cleanExclusion).filter(Boolean);
}

/** 从目标原文里取出自然语言排除："但别推卖课和营销号" → ["卖课","营销号"]。 */
export function naturalExclusions(goalText) {
  const text = typeof goalText === "string" ? goalText : "";
  const out = [];
  for (const clause of text.split(/[，。；;,.!?！？\n]+/)) {
    const hit = clause.match(EXCLUSION_MARK);
    if (!hit) continue;
    for (const part of hit[1].split(EXCLUSION_SPLIT)) {
      const value = cleanExclusion(part);
      if (value && !out.includes(value)) out.push(value);
    }
  }
  return out;
}

/**
 * 目标原文 → 需求词：拉丁/数字 token（≥2 字）+ 中文 bigram，去掉意图动词与排除从句。
 * 例：想看 Linux 内核入门 → linux / 内核 / 核入 / 入门。
 */
export function demandTerms(goalText) {
  const text0 = typeof goalText === "string" ? goalText : "";
  let text = "";
  for (const clause of text0.split(/[，。；;,.!?！？\n]+/)) {
    // 同一分句里既有正向需求又有排除从句（如"想看 Linux 内核但不要卖课"）时，
    // 只截断排除标记及其后的部分，保留前半句的正向需求并去掉尾随转折词。
    const hit = clause.match(EXCLUSION_MARK);
    const positive = hit ? clause.slice(0, hit.index).replace(/(?:但是|但|不过|却|而)+$/g, "") : clause;
    if (!positive.trim()) continue;
    text += " " + positive.toLowerCase();
  }
  for (const word of INTENT_WORDS) text = text.split(word).join(" ");
  const terms = new Set();
  for (const m of text.matchAll(/[a-z0-9]+/g)) if (m[0].length >= 2) terms.add(m[0]);
  for (const m of text.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = m[0];
    for (let i = 0; i + 1 < run.length; i += 1) terms.add(run.slice(i, i + 2));
  }
  return [...terms];
}

function goalTopicSet(goal) {
  const set = new Set();
  for (const entry of Array.isArray(goal?.goal_topics) ? goal.goal_topics : []) {
    const t = entry && typeof entry === "object" ? entry.t : entry;
    if (typeof t === "string" && t) set.add(t);
  }
  return set;
}

function isRelaxBypassAllowed(goal, rawTerms) {
  if (!goal) return false;
  const text = typeof goal.goal_text === "string" ? goal.goal_text : "";
  // 用户明确在目标文本中表达放松诉求（如"放松一下""摸鱼"）时，放宽娱乐组准入；
  // 若仅因默认下拉项为 relax、但文本写了具体内容需求（如"只看 Linux 内核入门"），
  // 不得用 relax 放行无关的游戏/动画/影视候选。
  if (RELAX_INTENT_RE.test(text)) return true;
  return goal.intent_mode === "relax" && (!Array.isArray(rawTerms) || rawTerms.length === 0);
}

/**
 * 纯函数：给候选判定"符合 / 无关 / 资料不足"。
 * 返回 { state, eligible: string[], counts: {eligible, irrelevant, insufficient, seen} }。
 *
 * state：
 *   no_goal           没设目标（保持原行为，所有未看过候选都可推荐）
 *   unique            恰好 1 条符合
 *   ok                2 条及以上符合
 *   empty_all_seen    窗口内刷到过的都点开/播放过
 *   empty_insufficient 没有可确认符合的，但有记录资料不足以判断
 *   empty_unrelated   没有可确认符合的，其余可确认不符合
 *   empty_no_samples  窗口内没有曝光
 */
export function classifyRecommendations(input = {}) {
  const items = Array.isArray(input.items) ? input.items.filter(Boolean) : [];
  const exposures = Array.isArray(input.exposures) ? input.exposures.filter(Boolean) : [];
  const actions = Array.isArray(input.actions) ? input.actions.filter(Boolean) : [];
  const goal = input.goal && typeof input.goal === "object" ? input.goal : null;

  const now = Number(input.now);
  const end = Number.isFinite(now) ? now : 0;
  const rawDays = Number(input.windowDays);
  const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : WINDOW_DAYS;
  const start = end - days * DAY_MS;

  const byId = new Map();
  for (const item of items) if (item.content_id != null) byId.set(String(item.content_id), item);

  // 窗口内的曝光（含搜索；与 rankRecommendations 的候选池口径一致）。
  const exposed = new Map(); // content_id -> stats.total（这里只需要"出现过"）
  for (const exposure of exposures) {
    const at = Number(exposure.exposed_at);
    if (!Number.isFinite(at) || at < start || at >= end) continue;
    const contentId = exposure.content_id != null ? String(exposure.content_id) : "";
    if (!contentId) continue;
    exposed.set(contentId, (exposed.get(contentId) ?? 0) + 1);
  }

  // 窗口内 open/watch → 已看过，不进候选。
  const engaged = new Set();
  for (const action of actions) {
    const type = typeof action?.action_type === "string" ? action.action_type : "";
    if (!ENGAGED_ACTIONS.has(type)) continue;
    const at = Number(action.occurred_at);
    if (Number.isFinite(at) && (at < start || at >= end)) continue;
    const contentId = action.content_id != null ? String(action.content_id) : "";
    if (contentId) engaged.add(contentId);
  }

  // 未看过的候选（和 rankRecommendations 一样：要有 item 与 url）。
  const candidates = [];
  for (const contentId of exposed.keys()) {
    if (engaged.has(contentId)) continue;
    const item = byId.get(contentId);
    if (!item) continue;
    const url = typeof item.url === "string" ? item.url : "";
    if (!url) continue;
    candidates.push({ contentId, item });
  }
  const seenCount = [...exposed.keys()].filter((id) => engaged.has(id) && byId.has(id)).length;
  const baseCounts = { eligible: 0, irrelevant: 0, insufficient: 0, seen: seenCount };

  if (!goal || NO_GOAL_TEXT.test(String(goal.goal_text ?? "").trim())) {
    return {
      state: "no_goal",
      eligible: candidates.map((entry) => entry.contentId),
      counts: { ...baseCounts, eligible: candidates.length },
    };
  }

  const goalText = typeof goal.goal_text === "string" ? goal.goal_text : "";
  const topics = goalTopicSet(goal);
  const exclusions = [...new Set([...explicitExclusions(goal), ...naturalExclusions(goalText)])];

  // 需求词准入：
  //   · 只保留条目库里出现过的需求词作为可见词表（全库零命中时退回主题匹配，
  //     例如"想学做饭"而视频都写"家常菜/炒制"）；
  //   · 当用户表达的是具体复合需求（rawTerms >= 2）时，至少需命中 2 个需求词，
  //     避免库内缺少具体任务词时把分母裁成单个宽泛词（如"Linux 内核调度"退化成只匹配"linux"）。
  const rawTerms = demandTerms(goalText);
  const relax = isRelaxBypassAllowed(goal, rawTerms);
  const libraryTexts = items.map(textOf);
  const candidateTexts = candidates.map((entry) => ({ entry, text: textOf(entry.item) }));
  const terms = rawTerms.filter((term) => libraryTexts.some((text) => text.includes(term)));

  const eligible = [];
  let irrelevant = 0;
  let insufficient = 0;
  for (const { entry, text } of candidateTexts) {
    const { item, contentId } = entry;
    const topicMap = itemTopics(item);
    const topicList = topicMap ? [...topicMap.keys()] : [];
    const hasTopics = topicList.length > 0;
    const hasDesc = typeof item.desc === "string" && item.desc.trim().length > 0;
    const missingMeta = !hasTopics && !hasDesc;

    // 排除词：标题 / 简介 / 作者名任一命中即出局。
    if (exclusions.length > 0 && exclusions.some((needle) => text.includes(needle))) {
      irrelevant += 1;
      continue;
    }

    let matched = false;
    if (terms.length > 0) {
      let hits = 0;
      for (const term of terms) if (text.includes(term)) hits += 1;
      const minForSpecific = rawTerms.length >= 2 ? 2 : 1;
      const need = Math.max(minForSpecific, Math.ceil(terms.length * MATCH_RATIO));
      matched = hits >= need;
    } else {
      // 没有可用的需求词 → 退回"主题是否在目标主题里"。
      for (const t of topicList) if (topics.has(t)) { matched = true; break; }
    }
    // 放松类目标：游戏 / 动画 / 影视由"放松"带出来，不要求词面命中。
    if (!matched && relax) {
      for (const t of topicList) if (RELAX_GROUP.includes(t)) { matched = true; break; }
    }

    if (matched) {
      eligible.push(contentId);
    } else if (missingMeta) {
      insufficient += 1;
    } else {
      irrelevant += 1;
    }
  }

  let state;
  if (eligible.length >= 2) state = "ok";
  else if (eligible.length === 1) state = "unique";
  else if (candidates.length === 0 && seenCount > 0) state = "empty_all_seen";
  else if (candidates.length === 0) state = "empty_no_samples";
  else if (irrelevant === 0 && insufficient > 0) state = "empty_insufficient";
  else state = "empty_unrelated";

  return {
    state,
    eligible,
    counts: {
      eligible: eligible.length,
      irrelevant,
      insufficient,
      seen: seenCount,
    },
  };
}

export const FIT_MATCH_RATIO = MATCH_RATIO;
export { clampRatio };
