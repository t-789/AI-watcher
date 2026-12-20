// 收口焦点：决定第④段最后一句应该落在“这次真正发生了什么”上。
//
// 2026-12-18（同质化修复的第二层）：旧④的最后一句只跟着情况类型和机制三环节走，
// 四份 exemplar 又都落在“低完成 + 只从推荐里点”，于是不同场景也收成“一直顺着往下走”。
// 本模块不改四段结构，也不写成品句：它只从**实际成立的事件**里挑出这一次的收口点，
// 让模型自己组织最后一句。
//
// 纪律：
//   · 只读 claims/forms 投影出来的 event_report.events；记录条件只能作为事件旁边的上下文，
//     不能单独冒充“事件”；没有事件就返回 no_event。
//   · 不新增阈值、不改判定；只决定“先看哪一件”和“带上哪条记录上下文”。
//   · 选择由事件集合和已有记录值确定；同一输入同一结果，不随机。
//   · 这里不生成可照抄的整句；points 是这次应当落到的事实点，不是模板。
//
// 纯函数，不读 I/O。

import { FINDING_ANCHORS } from "./conclusions.js";

const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const has = (set, id) => set.has(id);

/** 事件 id → 内部收口角度。角度只用于稳定选择，不直接给用户看。 */
const ANGLE_BY_EVENT = Object.freeze({
  C06: "goal_changed",
  C09: "repeat",
  C10: "concentration",
  C11: "tempo",
  C15: "narrowing",
  C16: "source_concentration",
  C17: "heat",
  C18: "new_categories",
  C19: "persistence",
  C20: "fit",
  C21: "reinforcement",
  C22: "flow",
  C28: "narrowing",
  C29: "goal_mismatch",
  F1: "fast_switch",
  F2: "deep_view",
  F4: "spread",
  F5: "accelerating",
  F6: "follow_feed",
  F7: "revisit",
});

// 收口不是“把最高优先级的主事件再念一遍”。这里先看那些最容易被旧收口抹掉的
// 反向事实（搜过、看完了、出现新类目、内容分散），再看具体供给形态，最后才是
// 顺流/跟随这种高基础率场景。`search_return` 由事件 + 记录共同成立，单列在首位。
const FOCUS_ORDER = Object.freeze([
  "C29",
  "C18",
  "F2",
  "F4",
  "C21",
  // 用户侧“点开的类目变少”比供给侧“能看到的类变少”更贴近可核对的收口；
  // 两者同时成立时先取 C28，避免第④段最后一句原样回到情况类型。
  "C28",
  "C15",
  "C16",
  "C17",
  "C19",
  "C20",
  "C09",
  "C10",
  "C11",
  // “越看越快”比笼统的“划得快”更具体，同时出现时先收在变化上。
  "F5",
  "F1",
  "F6",
  "F7",
  "C22",
  "C06",
]);

const INTENT_TEXT = Object.freeze({
  relax: "你想放松",
  learn_event: "你想知道最近发生了什么",
  skill: "你想学会",
  exam: "你想准备考试",
  cure: "你想少刷一点",
});

/** 收口用的短事实点（不是成品句；完整命题仍放在 event_statement）。 */
const EVENT_LABEL = Object.freeze({
  C06: "目标中途改过",
  C09: "同类反复出现",
  C10: "内容集中在少数几类",
  C11: "内容偏短、点开挨得近",
  C15: "能看到的类比上一段少",
  C16: "来源集中在少数作者",
  C17: "推的热度比你点的更高",
  C18: "出了新类目",
  C19: "同一种安排连着几天",
  C20: "推荐和你在看的重合",
  C21: "范围收窄、同类反复、又贴合",
  C22: "点的基本来自推荐，也没自己搜",
  C28: "你点开的类目变少了",
  C29: "和你想的对不上",
  F1: "划得快、点开的少",
  F2: "点开的多数看到了底",
  F4: "看到的类型比较分散",
  F5: "越到后面翻得越快",
  F6: "点的基本来自推荐",
  F7: "同一条换了位置",
});

const GOAL_REASON_LABEL = Object.freeze({
  repeat_without_fatigue: "同类反复，你也没有越翻越快",
  stale_content: "点开的内容偏旧",
  low_completion: "看完的比平时少",
  no_decrease: "投入比上一段多",
});

// 收口只在“主事件 + 一条反差事件”之间选。`points` 用短标签，最后一句才写得短；
// 完整命题仍留在 event_statement 里，避免把收口写成小节摘要。
const BEHAVIOR_ORDER = Object.freeze(["F2", "F4", "F1", "F5", "F6", "F7"]);
const SUPPLY_ORDER = Object.freeze(["C18", "C15", "C28", "C21", "C16", "C17", "C19", "C20", "C09", "C10", "C11", "C22", "C06"]);
const BEHAVIOR_FAMILY = new Set(["F1", "F2", "F4", "F5", "F6", "F7"]);

const GOAL_REASON_ANCHOR = Object.freeze({
  repeat_without_fatigue: /同类|同一类|反复|重复|翻得快|越翻|没有更快/,
  stale_content: /旧|早发布|早发|老|最近|新鲜/,
  low_completion: /看完|看到底|没看到底|没看完|看进去|没看进去|完成/,
  no_decrease: /比上一段多|投入.{0,6}多|花.{0,8}多|反而.{0,4}多/,
});

/* ---------------- 收口点 ---------------- */

function searchObserved(base) {
  const s = base?.sources ?? {};
  return (isNum(s.searches) && s.searches > 0)
    || (isNum(s.directed_opens) && s.directed_opens > 0);
}

function searchText(base) {
  const s = base?.sources ?? {};
  if (isNum(s.searches) && s.searches > 0) return "你自己搜过";
  return "你从搜索结果里点开过";
}

function feedEventOf(events) {
  return events.find((e) => e.id === "F6") ?? events.find((e) => e.id === "C22") ?? null;
}

const labelOf = (event) => EVENT_LABEL[event.id] ?? (isText(event.name) ? event.name.trim() : null);

function secondaryEventOf(primary, events, { mechanismOk = false } = {}) {
  // C29 已经有“用户选的那一项 + 这次原因”两个点；再加一个反差会挤掉收口重点。
  if (primary.id === "C29" || primary.id === "C06") return null;
  const order = BEHAVIOR_FAMILY.has(primary.id) ? SUPPLY_ORDER : BEHAVIOR_ORDER;
  for (const id of order) {
    if (id === primary.id) continue;
    // 机制块已经说过“点的都来自推荐/没有自己搜”时，再把 F6/C22 放进收口，
    // 最后一句就会把机制复述一遍。留出反差位给真正没说过的事件；没有就只用主事件。
    if (mechanismOk && (id === "F6" || id === "C22")) continue;
    const event = events.find((e) => e.id === id);
    if (event) return event;
  }
  return null;
}

function pointsOf({ event, secondary, base, intent, searchReturn }) {
  const points = [];
  const label = labelOf(event);
  if (searchReturn) {
    points.push(searchText(base));
    if (label) points.push(label);
    const secondaryLabel = secondary ? labelOf(secondary) : null;
    if (isText(secondaryLabel)) points.push(secondaryLabel);
    return [...new Set(points)];
  }
  if (event.id === "C29") {
    if (isText(INTENT_TEXT[intent?.mode])) points.push(INTENT_TEXT[intent.mode]);
    const reasonLabel = GOAL_REASON_LABEL[intent?.reason];
    if (isText(reasonLabel)) points.push(reasonLabel);
    if (points.length === 0) {
      if (label) points.push(label);
      if (isText(event.statement)) points.push(event.statement.trim());
    }
    return [...new Set(points)];
  }
  if (label) points.push(label);
  const secondaryLabel = secondary ? labelOf(secondary) : null;
  if (isText(secondaryLabel)) points.push(secondaryLabel);
  // 只有事件没有登记短标签时才退回完整命题；不让未知事件从此消失。
  if (points.length === 0 && isText(event.statement)) points.push(event.statement.trim());
  return [...new Set(points)];
}

function focusOf(event, { base = null, intent = null, searchReturn = false, secondary = null } = {}) {
  return {
    kind: "event",
    angle: searchReturn ? "search_return" : ANGLE_BY_EVENT[event.id] ?? "event",
    event_id: event.id,
    event_name: event.name ?? null,
    event_statement: event.statement ?? null,
    secondary_event_id: secondary?.id ?? null,
    secondary_event_name: secondary?.name ?? null,
    points: pointsOf({ event, secondary, base, intent, searchReturn }),
    // 只给校验器使用：确认 C29 的最后一句确实落在这次的原因上，而不是只重复“对不上”。
    reason: event.id === "C29" && isText(intent?.reason) ? intent.reason : null,
  };
}

/**
 * 从事件报告、基础事实和意图形态里挑出这一次的收口点。
 *
 * @param {object} input
 * @param {Array} [input.events] 实际成立的模型事件（event_report.events）
 * @param {object|null} [input.base] 四步基础事实（stages.base）
 * @param {object|null} [input.intent] 意图形态（intent_form：mode / reason）
 * @param {boolean} [input.mechanismOk] 机制块是否会写出“来源/搜索”那一环
 * @returns {{kind:"event"|"no_event", angle:string|null, event_id:string|null,
 *   event_name:string|null, event_statement:string|null, secondary_event_id:string|null,
 *   secondary_event_name:string|null, points:string[], reason:string|null}}
 */
export function buildClosingFocus({ events = [], base = null, intent = null, mechanismOk = false } = {}) {
  const list = (Array.isArray(events) ? events : [])
    .filter((e) => e && isText(e.id) && isText(e.statement));
  if (list.length === 0) {
    return {
      kind: "no_event", angle: null, event_id: null,
      event_name: null, event_statement: null,
      secondary_event_id: null, secondary_event_name: null,
      points: [], reason: null,
    };
  }

  const byId = new Map();
  for (const e of list) if (!byId.has(e.id)) byId.set(e.id, e);
  const idSet = new Set(byId.keys());

  // “自己搜过”不是模型事件，但它和“点开仍来自推荐”一起，正是旧收口最容易漏掉的反差。
  // 只有真正同时拿到这两个事实时才走 search_return，不拿搜索次数单独当结论。
  const feedEvent = feedEventOf(list);
  if (feedEvent && searchObserved(base)) {
    // 搜索反差本身已经有两个点；再带一个这次最靠前的非状态事件，避免两个不同场景
    // 都收成同一句“搜过但点的还是推荐”。C29 已由状态句说出，不在这里重复。
    const secondary = FOCUS_ORDER
      .filter((id) => id !== "C29")
      .map((id) => list.find((e) => e.id === id && e.id !== feedEvent.id))
      .find(Boolean) ?? null;
    return focusOf(feedEvent, { base, intent, searchReturn: true, secondary });
  }

  for (const id of FOCUS_ORDER) {
    if (!has(idSet, id)) continue;
    const primary = byId.get(id);
    const secondary = secondaryEventOf(primary, list, { mechanismOk });
    return focusOf(primary, { base, intent, secondary });
  }

  // 事件表里未来新增了本模块还没登记的事件：仍然把它作为事件收口点，不拿条件补位。
  const primary = list[0];
  return focusOf(primary, { base, intent, secondary: secondaryEventOf(primary, list, { mechanismOk }) });
}

/* ---------------- 校验：最后一句要落到这个点上 ---------------- */

// 与 conclusions.js 的 findings 锚点同源；这里只补充“收口”语境下需要更宽的边界。
// 例如 C29 的收口通常直接写“你想……”，而 findings 锚点只要求“目标/对不上”。
const CLOSING_EVENT_ANCHOR = Object.freeze({
  ...FINDING_ANCHORS,
  C06: /目标.{0,6}(?:改|变|换)|换过目标|改过目标|目标版本/,
  C09: /同类|同一类|连着|反复|重复|翻来覆去|一条接一条/,
  C10: /集中|大半|几乎只有|只剩|主要.{0,4}(?:是|给|推)|几类/,
  C11: /很短|偏短|时长.{0,4}短|挨得.{0,4}近|几乎没有停|翻得快|节奏/,
  C15: /少了|变少|收窄|窄了|比上一段.{0,6}(?:少|窄)|不再出现|看不到了|能看到的类.{0,6}(?:少|变)|范围.{0,6}(?:窄|小)|少了几类/,
  C16: /同一(?:位|个)?(?:作者|UP|来源)|同一来源|来源.{0,4}(?:单一|集中)|总是.{0,3}(?:同一位|同一个)/,
  C17: /热度|最热|火|播放量.{0,4}高|高播放/,
  C18: /新.{0,3}(?:类目|类)|新出现|出现.{0,3}新/,
  C19: /一直|持续|连着.{0,4}(?:天|一阵)|反复/,
  C20: /贴(?:着|合)|重合|你(?:在看|点开)的.{0,20}(?:推荐|推|给)|推荐.{0,12}(?:你(?:在看|点开)|都有)|和你(?:在看|点开)的.{0,8}(?:一致|对得上)/,
  C21: /收窄|变少|少了|同类|同一类|反复|重复|贴(?:着|合)|重合/,
  C22: /顺着|跟着推荐|推荐.{0,4}(?:递|给|推)|来自.{0,6}推荐|没有自己(?:找|搜|挑)/,
  C28: /类.{0,8}(?:少|变窄)|构成.{0,8}窄|范围.{0,8}变窄|能看到的类.{0,8}少|少了几类/,
  C29: /你想|目标|按你|对不上|没对上|不一致/,
  F1: /划走|翻得快|很快|几乎没停|看一眼|点开就退|退得很快/,
  F2: /看完|看到底|看到了底|看完整|看进去|没看进去|从头.{0,4}看/,
  F3: /集中|一类/,
  F4: /分散|几类|多类|不止一类/,
  F5: /越看越(?:快|急)|后面.{0,6}(?:快|急)|越来越快/,
  F6: /来自.{0,6}推荐|推荐.{0,4}(?:递|给|推)|跟着推荐|推荐里给/,
  F7: /同一个视频|同一条.{0,6}(?:又|再次)|换过?位置|换了?位置|摆到过.{0,8}位置|不止一个位置|重复出现/,
});

const SEARCH_ANCHOR = /搜过|搜了|搜索|自己找|找过|找过东西/;
const FEED_ANCHOR = /推荐|它给|它递|递过来|接着给|平台给|推来|推的/;

/**
 * 最后一句有没有落到 closing_focus 指出的那个事件/反差上。
 * 未知事件不拦（宁可放过，也不因词表没跟上把正常文本判死）。
 */
export function closingTextOk(focus, text) {
  if (!focus || focus.kind !== "event") return true;
  const s = String(text ?? "");
  if (!s.trim()) return false;
  if (focus.angle === "search_return") return SEARCH_ANCHOR.test(s) && FEED_ANCHOR.test(s);

  const id = focus.event_id;
  if (id === "C29") {
    if (!CLOSING_EVENT_ANCHOR.C29.test(s)) return false;
    const reason = focus.reason;
    const anchor = reason ? GOAL_REASON_ANCHOR[reason] : null;
    return anchor ? anchor.test(s) : true;
  }
  const anchor = CLOSING_EVENT_ANCHOR[id];
  if (anchor && anchor.test(s)) return true;
  // 收口点可以是“主事件 + 一条反差”。最后一句落到反差事件上也说明它抓住了一个
  // 实际成立的点，不应因为没重复主事件而判成通用收口；P4 的事件结论仍覆盖主事件。
  const secondary = focus.secondary_event_id;
  if (secondary) {
    const secondaryAnchor = CLOSING_EVENT_ANCHOR[secondary];
    if (secondaryAnchor && secondaryAnchor.test(s)) return true;
  }
  return anchor ? false : true;
}
