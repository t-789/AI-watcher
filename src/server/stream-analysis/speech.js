// 说话层（表达层）：把内部层产出的 SemUnit[] 交给模型成句。
//
// 立场（counter/17 §8、M8 §3.4、本轮硬规则）：
//   · **只改措辞，不改判定**：说哪件事、强度几档、依据是什么由代码定，模型只负责把
//     claim 说成一句自然中文；任何一句不合规就整句丢弃，不换一句话意思相近的。
//   · **不自己发请求**：复用 src/server/ai.js 的唯一出口（ai.rawChat），
//     用户已保存的 API 配置/凭据由那条链路读取，本模块不读环境变量、不碰 Key。
//   · **取消固定文案模式**：没有 Key / 调用失败 / 输出不合规时**不生成任何本地模板句**，
//     返回 { available:false, reason }，由面板显示"需要配置 API Key"之类提示并保留结构化依据。
//
// 逐句校验（checkSpeechLine）：
//   ① 单句、8–40 字；
//   ② 禁语（因果/定性/价值/医疗）命中即丢，含 ai.js 的 toneViolation 与 language.js 的语言纪律；
//   ③ 数字不许进口语：句子里出现的数字（含中文数量词）必须在 unit 的 claim/evidence/limits
//      里出现过；没出现过说明是模型自己编的量；
//   ④ 实体必须在场：句子里出现的 12 类目名，必须能在该 unit 的 claim/evidence/limits 里找到；
//   ⑤ 语义必须在场：claim 的 relation + object 的二字片段至少命中一个，防止模型另说一件事；
//   ⑥ 强度不许被改软：strength=on 的句子不许出现对冲词（可能/也许/似乎…）。
//
// 纯 I/O 边界：本文件只做「组请求 → 解析 → 校验 → 缓存」，不做任何判定。

import { createHash } from "node:crypto";
import { toneViolation } from "../ai.js";
import { checkLanguage, soften } from "../../core/stream-analysis/language.js";

/** 说话层的全局禁语表（M8 §5 + 本轮硬规则）。命中整句丢弃，不改写。 */
export const SPEECH_BANNED = Object.freeze([
  // 因果类（不许说平台导致的）
  "导致", "让你", "把你", "逼你", "操控", "上钩", "成瘾", "诱导", "被操纵",
  // 定性类（不许给用户定性）
  "浪费时间", "你没有意义", "没有意义", "你不自律", "被控制", "你被控制", "你在逃避", "逃避",
  // 价值类（值不值不在我们的话里）
  "值得", "不值得", "有价值", "没营养",
  // 医疗类
  "焦虑", "抑郁", "改善心情", "戒断反应",
  // 已经写进产品红线的越界词
  "茧房", "沉迷", "上瘾",
]);

/** 强度不许被改软：strength=on 的句子不许出现这些对冲词。 */
const HEDGE = /可能|也许|或许|似乎|好像|大概|多半|应该是|说不定/;

const MAX_LINE_CHARS = 40;
const MIN_LINE_CHARS = 8;
const MAX_REJECTED = 8;

/** 提示词或校验规则一变就加一：缓存键包含它，旧结果自动作废。 */
export const SPEECH_PROMPT_VERSION = "v1";

const SYSTEM_PROMPT = [
  "你是中文措辞助手，只输出一个 JSON 对象，不要解释、不要 markdown 代码块。",
  '输入：{"items":[{"id":"S2","claim":{"subject":"你","relation":"划得很快","object":"多数没有真的看进去"},"strength":"on|hint","evidence":["…"],"limits":["…"]}]}',
  '输出：{"lines":[{"id":"S2","text":"一句话"}]}',
  "任务：把每个 item 的 claim 说成一句自然中文。**意思、指向、程度都不能变**，只是把结构化字段说成人话。",
  "硬性要求：",
  "1. 每条一句，8–40 字，句末用句号；id 必须与输入一一对应，不得增删条目；",
  "2. 不得出现任何数字（含百分比、时长、条数、「一半」「两条」这类数量说法）；",
  "3. 不得新增输入里没有的类目、方向、来源或事件；不得把两件事合成一句；",
  "4. 不得推断平台意图，不得写因果（禁止：导致、让你、把你、操控、诱导、上钩）；",
  "5. 不得评价用户、不得给建议、不得说值不值得、不得出现医疗类词；",
  "6. 用第二人称「你」陈述，不用祈使句，不用「我帮你」这类自我描述；",
  "7. strength 是 on 的条目不许写成「可能」「也许」「似乎」这类语气；是 hint 时可以说得留余地；",
  "8. 只用给定的 claim 说话：claim.object 为空时不要补一个对象；",
  '没有一条能写就输出 {"lines":[]}。',
].join("\n");

const sha1 = (s) => createHash("sha1").update(s).digest("hex");
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 切句（按中文句号/问号/叹号），用于「一条只能一句」。 */
export function splitSentences(text) {
  const raw = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return [];
  const out = [];
  let buf = "";
  for (const ch of raw) {
    buf += ch;
    if (ch === "。" || ch === "？" || ch === "！") {
      out.push(buf.trim());
      buf = "";
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

/** unit 的可引用材料：claim + evidence + limits（模型只能说这里有的东西）。 */
export function haystackOf(unit) {
  const parts = [
    unit?.claim?.subject,
    unit?.claim?.relation,
    unit?.claim?.object,
    ...(Array.isArray(unit?.evidence) ? unit.evidence : []),
    ...(Array.isArray(unit?.limits) ? unit.limits : []),
  ];
  return parts.filter((x) => typeof x === "string" && x).join("\n");
}

/**
 * 数字片段：ASCII 数字、百分比、中文数量词（二次/三分钟/两类…）。
 * 这些片段只要出现在句子里，就必须能在 unit 材料里找到——否则是模型自己编的量。
 */
export function numberTokens(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/[0-9]+(?:\.[0-9]+)?%?/g)) out.push(m[0]);
  for (const m of String(text ?? "").matchAll(/百分之[零〇一二三四五六七八九十百]+/g)) out.push(m[0]);
  for (const m of String(text ?? "").matchAll(/[零〇一二三四五六七八九十百千万亿两]{1,4}(?:秒|分钟|小时|天|条|次|个|类|成|倍|份|点)/g)) out.push(m[0]);
  return [...new Set(out)];
}

/** claim 的二字片段（去掉纯虚词），用来证明「说的还是这件事」。 */
const BIGRAM_STOP = new Set([
  "你的", "我的", "他的", "了的", "的地", "得地", "一是", "不是", "没有", "可以", "这个", "那个",
]);

export function claimAnchors(unit) {
  const core = [unit?.claim?.relation, unit?.claim?.object].filter((x) => typeof x === "string").join("");
  const clean = core.replace(/[^\u4e00-\u9fa5]/g, "");
  const out = new Set();
  for (let i = 0; i + 2 <= clean.length; i += 1) {
    const gram = clean.slice(i, i + 2);
    if (BIGRAM_STOP.has(gram)) continue;
    out.add(gram);
  }
  return out;
}

/**
 * 单句校验。返回 null 表示可用，否则返回原因代码（写进 speech.rejected，只进诊断）。
 * @param {string} text 将要输出的句子（调用方必须先 soften）
 * @param {object} unit 对应的 SemUnit
 * @param {{categories?: string[], maxChars?: number}} [options]
 */
export function checkSpeechLine(text, unit, options = {}) {
  if (typeof text !== "string" || !text.trim()) return "empty";
  const t = text.trim();
  if (t.length < MIN_LINE_CHARS) return "too_short";
  const limit = isNum(options.maxChars) && options.maxChars > 0 ? options.maxChars : MAX_LINE_CHARS;
  if (t.length > limit) return "too_long";
  if (splitSentences(t).length !== 1) return "not_single_sentence";

  // ② 禁语：全局表 + 主模块语气表 + 语言纪律（数字/黑话/评价/建议/绝对断言）
  const hit = SPEECH_BANNED.find((w) => t.includes(w));
  if (hit) return "banned:" + hit;
  const tone = toneViolation(t);
  if (tone) return "tone:" + tone;
  const lang = checkLanguage(t);
  if (lang) return "language:" + lang.rule + ":" + lang.hit;

  const hay = haystackOf(unit);

  // ③ 数字不许进口语
  for (const token of numberTokens(t)) if (!hay.includes(token)) return "new_number:" + token;

  // ④ 实体必须在场（类目名）
  for (const cat of options.categories ?? []) {
    if (typeof cat === "string" && cat && t.includes(cat) && !hay.includes(cat)) return "new_entity:" + cat;
  }

  // ⑤ 语义必须在场
  const anchors = claimAnchors(unit);
  if (anchors.size > 0) {
    let ok = false;
    for (const gram of anchors) if (t.includes(gram)) { ok = true; break; }
    if (!ok) return "claim_lost";
  }

  // ⑥ 强度不许被改软
  if (unit?.strength === "on" && HEDGE.test(t)) return "strength_softened";
  return null;
}

/**
 * 组这次请求的载荷：只取正文上限内的单元（第 3 句起只进依据区，不需要成句）。
 * @param {Array<object>} units
 * @param {number} limit
 */
export function buildSpeechPayload(units, limit) {
  const list = (Array.isArray(units) ? units : []).filter((u) => u && typeof u.id === "string" && u.claim).slice(0, Math.max(1, limit));
  return {
    items: list.map((u) => ({
      id: u.id,
      claim: { subject: u.claim?.subject ?? null, relation: u.claim?.relation ?? null, object: u.claim?.object ?? null },
      strength: u.strength === "on" ? "on" : "hint",
      evidence: (Array.isArray(u.evidence) ? u.evidence : []).slice(0, 4),
      limits: (Array.isArray(u.limits) ? u.limits : []).slice(0, 2),
    })),
  };
}

function withTimeout(promise, ms) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("speech_timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * 创建说话层。
 * @param {object} opts
 *   ai          src/server/ai.js 实例（唯一 LLM 出口）；null 表示没有可用模型
 *   timeoutMs   本次等待上限（profile 组装不能卡住界面）
 *   categories  12 类目名（用于「实体必须在场」校验），缺省不校类目
 *   log         日志函数
 */
export function createSpeech({ ai = null, timeoutMs = 8000, categories = [], log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  // 有出口不代表有 Key：mode 由凭据链路决定，每次调用都重新读，不拍快照。
  const isLive = () => hasExit && ai.mode === "live";
  const cats = (Array.isArray(categories) ? categories : []).filter((c) => typeof c === "string" && c);
  let cache = new Map();
  const CACHE_MAX = 32;

  // 不可用时 model 一律 null：这两个字段一起读，避免把"配置里的模型名"说成"产出这份结果的模型"。
  function unavailable(reason) {
    return { available: false, reason, lines: [], model: null, cached: false, rejected: [] };
  }

  /**
   * 成句。
   * @param {{units?: Array<object>, limit?: number}} input
   * @returns {Promise<{available:boolean, reason:string, lines:Array<{id,text}>, model:string|null, cached:boolean, rejected:Array}>}
   */
  async function speak(input = {}) {
    const units = (Array.isArray(input.units) ? input.units : []).filter((u) => u && typeof u.id === "string" && u.claim);
    const limit = Number.isInteger(input.limit) && input.limit > 0 ? input.limit : 2;
    if (units.length === 0) return unavailable("no_units");
    if (!hasExit) return unavailable("no_exit");
    if (!isLive()) return unavailable("no_key");

    const payload = buildSpeechPayload(units, limit);
    if (payload.items.length === 0) return unavailable("no_units");

    const identity = ai.cacheIdentity ?? "";
    const key = sha1(JSON.stringify({ v: SPEECH_PROMPT_VERSION, payload, identity }));
    const hit = cache.get(key);
    if (hit) return { ...hit, cached: true };

    let parsed = null;
    const used = {};
    try {
      parsed = await withTimeout(ai.rawChat(SYSTEM_PROMPT, JSON.stringify(payload), { used }), timeoutMs);
    } catch (error) {
      log("[mine] 说话层调用失败：" + (error && error.message ? error.message : String(error)));
      return { ...unavailable("failed"), model: used.model ?? ai.model ?? null };
    }

    const rows = Array.isArray(parsed?.lines) ? parsed.lines : [];
    const byId = new Map(payload.items.map((item) => [item.id, item]));
    const unitsById = new Map(units.map((u) => [u.id, u]));
    const lines = [];
    const rejected = [];
    for (const row of rows) {
      const id = typeof row?.id === "string" ? row.id : "";
      const item = byId.get(id);
      if (!item) {
        // 模型多给的 id 一律忽略（不新增句子）
        if (rejected.length < MAX_REJECTED) rejected.push({ id: id || "?", why: "unknown_id" });
        continue;
      }
      // 校验的对象必须是**将要输出的那段文字**：先软化，再校验，再输出同一份
      const safe = soften(String(row?.text ?? "").replace(/\s+/g, " ").trim());
      const why = checkSpeechLine(safe, unitsById.get(id), { categories: cats });
      if (why) {
        if (rejected.length < MAX_REJECTED) rejected.push({ id, why });
        continue;
      }
      if (lines.some((l) => l.id === id)) continue;
      lines.push({ id, text: safe });
    }

    if (lines.length === 0) {
      log("[mine] 说话层没有一句通过校验（" + (rejected.map((r) => r.id + ":" + r.why).join(",") || "空输出") + "）");
      return { available: false, reason: rows.length === 0 ? "failed" : "noncompliant", lines: [], model: used.model ?? ai.model ?? null, cached: false, rejected };
    }

    const value = { available: true, reason: "ok", lines, model: used.model ?? ai.model ?? null, cached: false, rejected };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, value);
    return value;
  }

  return {
    /** 现在能不能成句（有出口 + 有 Key）。面板据此显示提示态。 */
    get available() { return isLive(); },
    get model() { return ai?.model ?? null; },
    /** 当前不可用的原因；可用时为 null。 */
    get reason() { return hasExit ? (isLive() ? null : "no_key") : "no_exit"; },
    speak,
    _clearCache() { cache = new Map(); },
  };
}

export { MAX_LINE_CHARS, MIN_LINE_CHARS };
