// 目标文本框的模型解析（M10 的模型路径）。
//
// 分工（M10 §0、§9、本轮硬规则）：
//   · 纯规则解析器（core/models/text.js）保留为**降级**，它不给用户任何文字解释；
//   · 本文件只把「用户原文 + 选项」交给 ai.js 唯一出口，产出**受控 JSON**，
//     逐字段校验，非法字段丢弃（不猜、不补默认值）；
//   · 失败 / 输出全不合法时**不报错、不输出「没听懂」**：调用方退回纯规则结果，
//     或把 influence 压低到"不产生作用"，界面上没有任何关于这段文字的解释。
//
// 输出与纯规则解析器同形（GoalProfile），多一个 source 字段标明是谁解析的。

import { createHash } from "node:crypto";

/** 提示词或校验规则一变就加一。 */
export const TEXT_PROMPT_VERSION = "v1";

const SYSTEM_PROMPT = [
  "你是目标解析器，只输出一个 JSON 对象，不要解释、不要 markdown 代码块。",
  '输入：{"goal_text":"用户原话","option":"C1–C6 或 null","categories":["可选类目"],"max_keywords":8,"max_categories":4}',
  '输出：{"categories":{"类目":权重},"keywords":["原文里出现过的词"],"exclude":["原文里明确不要的词"],"constraints":{"daily_minutes":数字或null},"horizon":{"days":数字或null},"mode":"directed|exploratory","influence":0到1}',
  "categories 的键必须取 categories 里给出的类目，不得新造；权重 0–1，服务端会归一；最多 max_categories 个。",
  "keywords 只能逐字摘自 goal_text（长度 2–12 字），不得编造、不得同义改写；最多 max_keywords 个。",
  "exclude 只放用户明确表示不要的东西（不想看/别看/除了…），同样必须逐字摘自 goal_text。",
  "constraints.daily_minutes 只在用户写了「每天/每周 + 数字 + 分钟/小时」时给出，其余填 null。",
  "horizon.days 只在用户写了期限（这周/这月/到几月/期末前）时给出，其余填 null。",
  "mode：用户在找具体东西 → directed；随便看看 → exploratory；判断不了就填 exploratory。",
  "influence 是你对这次解析的置信度 0–1：原文抽象（如「想成长」）、与类目都不沾边、或有歧义时给低分，不要给中间值凑数。",
  "不要回显用户写了什么，不要解释，不要道歉，不要输出任何面向用户的句子。",
].join("\n");

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);
const clean = (s) => String(s ?? "").replace(/[\s\u3000]+/g, "");

function withTimeout(promise, ms) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("text_llm_timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * 逐字段校验模型输出。
 * 返回 { parsed, dropped }：parsed 为 null 表示一个字段都没能用（调用方退回纯规则）。
 * @param {object} raw          模型原始 JSON
 * @param {object} ctx          { text, optionId, categories, B }
 */
export function validateTextParse(raw, ctx = {}) {
  const text = typeof ctx.text === "string" ? ctx.text : "";
  const B = ctx.B ?? {};
  const allowed = new Set((Array.isArray(ctx.categories) ? ctx.categories : []).filter((c) => typeof c === "string" && c));
  const maxCategories = Number.isInteger(B.CATEGORY_MAX) ? B.CATEGORY_MAX : 4;
  const maxKeywords = Number.isInteger(B.KEYWORD_MAX) ? B.KEYWORD_MAX : 8;
  const kwMin = Number.isInteger(B.KEYWORD_LEN_MIN) ? B.KEYWORD_LEN_MIN : 2;
  const kwMax = Number.isInteger(B.KEYWORD_LEN_MAX) ? B.KEYWORD_LEN_MAX : 12;
  const minPerDay = isNum(B.MINUTES_PER_DAY_MAX) ? B.MINUTES_PER_DAY_MAX : 1440;
  const dropped = [];

  // ---- categories：只认 12 类目内的键，权重 (0,1]，归一后取前 CATEGORY_MAX ----
  let categories = null;
  const rawCats = raw && typeof raw.categories === "object" && !Array.isArray(raw.categories) ? raw.categories : null;
  if (rawCats) {
    const kept = [];
    for (const [key, w] of Object.entries(rawCats)) {
      if (!allowed.has(key)) { dropped.push("category:" + key); continue; }
      if (!isNum(w) || w <= 0 || w > 1) { dropped.push("category_weight:" + key); continue; }
      kept.push([key, w]);
    }
    if (kept.length > 0) {
      const total = kept.reduce((sum, [, w]) => sum + w, 0);
      const ranked = kept
        .map(([k, w]) => [k, w / total])
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
        .slice(0, maxCategories);
      categories = Object.fromEntries(ranked.map(([k, w]) => [k, round4(w)]));
    }
  }

  // ---- keywords / exclude：必须逐字摘自原文（不许编词）----
  const pickWords = (list, label) => {
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (typeof item !== "string") { dropped.push(label + ":type"); continue; }
      const w = clean(item);
      if (w.length < kwMin || w.length > kwMax) { dropped.push(label + ":len"); continue; }
      if (!text.includes(w)) { dropped.push(label + ":not_in_text:" + w); continue; }
      if (out.includes(w)) continue;
      out.push(w);
      if (out.length >= maxKeywords) break;
    }
    return out;
  };
  const keywords = pickWords(raw?.keywords, "keyword");
  const exclude = pickWords(raw?.exclude, "exclude");

  // ---- constraints / horizon / mode / influence ----
  let constraints = null;
  const minutes = raw?.constraints?.daily_minutes;
  if (isNum(minutes) && minutes > 0 && minutes <= minPerDay) constraints = { daily_minutes: round4(minutes) };
  else if (minutes != null) dropped.push("daily_minutes");

  let horizon = null;
  const days = raw?.horizon?.days;
  if (isNum(days) && days > 0 && days <= 365) horizon = { days: Math.round(days) };
  else if (days != null) dropped.push("horizon_days");

  const mode = raw?.mode === "directed" || raw?.mode === "exploratory" ? raw.mode : (dropped.push("mode"), null);
  const influenceRaw = raw?.influence;
  const influence = isNum(influenceRaw) && influenceRaw >= 0 && influenceRaw <= 1 ? round4(influenceRaw) : (dropped.push("influence"), null);

  const gotSomething = !!(categories || keywords.length || exclude.length || constraints || horizon || mode);
  if (!gotSomething) return { parsed: null, dropped };

  // 只通过了一部分字段时按通过比例压低影响力度（M10 §0：降低 influence，不解释）。
  // 7 个字段里通过 4 个 → ×4/7；模型没给 influence 时不猜中间值，直接给 0（等价不产生作用）。
  const fieldCount = 7;
  const accepted = [categories, keywords.length ? keywords : null, exclude.length ? exclude : null, constraints, horizon, mode, influence].filter(Boolean).length;
  const ratio = accepted / fieldCount;
  const finalInfluence = influence == null ? null : round4(influence * ratio);

  const parsed = {
    module: "M10",
    source: "llm",
    categories,
    keywords,
    exclude,
    horizon,
    constraints,
    mode: mode ?? "exploratory",
    // influence 缺失时给 0：宁可"不产生作用"，也不替模型猜一个中间值。
    influence: finalInfluence ?? 0,
    // conf 只给 C6 的 override 闸门用（与纯规则解析器同一字段）。
    conf: finalInfluence ?? 0,
    partial: !!(categories || keywords.length || exclude.length),
    truncated: text.length > (isNum(B.TEXT_MAX_CHARS) ? B.TEXT_MAX_CHARS : 200),
    empty: false,
    fields_accepted: accepted,
    fields_total: fieldCount,
    influence_raw: influence,
  };
  return { parsed, dropped };
}

/**
 * 创建模型解析器。
 * @param {object} opts { ai, timeoutMs, log }
 */
export function createTextLlm({ ai = null, timeoutMs = 8000, log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  const isLive = () => hasExit && ai.mode === "live";
  const cache = new Map();
  const CACHE_MAX = 32;

  /**
   * @param {object} input { text, optionId, B, categories }
   * @returns {Promise<{available:boolean, reason:string, parsed:object|null, dropped:string[], model:string|null}>}
   */
  async function parse(input = {}) {
    const text = typeof input.text === "string" ? input.text.trim() : "";
    const B = input.B ?? {};
    if (!text) return { available: false, reason: "empty_text", parsed: null, dropped: [], model: ai?.model ?? null };
    if (!hasExit) return { available: false, reason: "no_exit", parsed: null, dropped: [], model: null };
    if (!isLive()) return { available: false, reason: "no_key", parsed: null, dropped: [], model: ai?.model ?? null };

    const maxChars = isNum(B.TEXT_MAX_CHARS) ? B.TEXT_MAX_CHARS : 200;
    const clipped = text.length > maxChars ? text.slice(0, maxChars) : text;
    const payload = {
      goal_text: clipped,
      option: typeof input.optionId === "string" ? input.optionId : null,
      categories: Array.isArray(input.categories) ? input.categories : [],
      max_keywords: isNum(B.KEYWORD_MAX) ? B.KEYWORD_MAX : 8,
      max_categories: isNum(B.CATEGORY_MAX) ? B.CATEGORY_MAX : 4,
    };
    const identity = ai.cacheIdentity ?? "";
    const key = createHash("sha1").update(JSON.stringify({ v: TEXT_PROMPT_VERSION, payload, identity })).digest("hex");
    if (cache.has(key)) return { ...cache.get(key), cached: true };

    let raw = null;
    const used = {};
    try {
      raw = await withTimeout(ai.rawChat(SYSTEM_PROMPT, JSON.stringify(payload), { used, feature: "stream_analysis" }), timeoutMs);
    } catch (error) {
      log("[mine] 目标文本模型解析失败，退回纯规则：" + (error && error.message ? error.message : String(error)));
      return { available: true, reason: "failed", parsed: null, dropped: [], model: used.model ?? ai.model ?? null };
    }

    const { parsed, dropped } = validateTextParse(raw, { text: clipped, optionId: input.optionId, categories: payload.categories, B });
    const result = {
      available: true,
      reason: parsed ? (dropped.length ? "partial" : "ok") : "noncompliant",
      parsed,
      dropped,
      model: used.model ?? ai.model ?? null,
    };
    if (parsed) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, result);
    }
    return result;
  }

  return {
    get available() { return isLive(); },
    get reason() { return hasExit ? (isLive() ? null : "no_key") : "no_exit"; },
    get model() { return ai?.model ?? null; },
    parse,
    _clearCache() { cache.clear(); },
  };
}
