// 主结论的 LLM 改写（可选件，默认关）。
//
// 立场（counter/10 §7、§8）：
//   · 判定由代码完成，AI **只改措辞**，不能改事件集合、不能改档位、不能加事实
//   · 主结论不允许出现数字，所以改写结果里出现任何数字一律丢弃
//   · **不自己发请求**：复用 src/server/ai.js 的唯一出口（ai.rawChat）
//   · 失败/超时/不合规一律回落本地模板，绝不阻塞界面
//
// 逐句改写（counter/14）：
//   以前整段一次改写，任一句不合规就整段丢弃，用户看到的是"开了也没变"。
//   现在按句提交、按句校验、按句回落：坏哪句换哪句，其余照用。

import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
// 复用主模块的禁用短语表：改写不得绕过"成瘾/被控制"这类词的检查
import { toneViolation } from "../ai.js";
import { checkLanguage, soften } from "../../core/stream-analysis/language.js";

const MAX_CHARS = 120; // 整段上限（兼容旧调用）
const MAX_LINE_CHARS = 60; // 单句上限
const MIN_LINE_CHARS = 6;
const MAX_LINES = 4;

// 档位校验只查两个方向，不要求重档必须出现某个词：
//   · 轻档/中档不该出现"几乎、全都、一次接一次"这类把程度说满的说法
//   · 重档不该被说轻（"稍微、有一点、没那么"）
const HEAVENED = /几乎|基本都|全都|全是|清一色|一次接一次|根本|彻底/;
const LIGHTENED = /稍微|有一点|些许|略|没那么|还不太/;

const SYSTEM_PROMPT = [
  "你是中文写作助手。用户会给你几段已经写好的中文句子，每段描述一个用户在推荐流里的处境，并标明强度档位。",
  "你的任务：逐段改写，让它更自然，但**意思、程度、指向都不能变**。",
  "硬性要求：",
  "1. 不得出现任何数字；",
  "2. 不得新增事实、不得下结论、不得评价用户、不得猜测平台的意图；",
  "3. 不得使用这些词：成瘾、上瘾、被控制、被操纵、茧房、焦虑、抑郁、心理问题、算法推荐系统；",
  "4. 不得使用「不是……而是……」「你其实……」「你以为……」这类替用户下判断的句式；",
  "5. 保持第二人称「你」，不用祈使句；",
  "6. 档位是 light 的句子不能出现「几乎、全都、一直、根本」这类把程度说重的词；档位是 heavy 的句子要保留这种强度；",
  "7. 每段一句，长度 8–40 字；",
  '8. 只输出 JSON：{"lines":[{"id":"...","text":"..."}]}，id 必须与输入一一对应，不得增删。',
].join("\n");

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

const hasDigit = (text) => /[0-9０-９]/.test(String(text));

/** 替用户下判断的句式（counter/10 §8.1）。 */
const PRESUMPTIVE = [/不是[^。]{0,12}而是/, /你其实/, /你以为/];

/**
 * 改写结果的合规检查：返回 null 表示可用，否则返回原因代码。
 * 导出是为了单测——这是"AI 不能改判定"的最后一道闸。
 * @param {string} text 将要输出的文本（调用方必须传软化后的文本）
 * @param {{maxChars?:number}} [options]
 */
export function checkRewrite(text, options = {}) {
  if (!text) return "empty";
  const limit = Number.isFinite(options.maxChars) && options.maxChars > 0 ? options.maxChars : MAX_CHARS;
  if (text.length > limit) return "too_long";
  if (hasDigit(text)) return "digits";
  const banned = toneViolation(text);
  if (banned) return "tone:" + banned;
  for (const re of PRESUMPTIVE) if (re.test(text)) return "presumptive";
  const lang = checkLanguage(text);
  if (lang) return "language:" + lang.rule;
  const lines = splitSentences(text);
  if (lines.length === 0 || lines.length > MAX_LINES) return "line_count";
  return null;
}

/**
 * 单句校验（逐句改写用）：语言、长度、档位强度、数字。
 * @returns {null|string} null 表示可用
 */
export function checkLine(text, { grade = null } = {}) {
  if (!text) return "empty";
  const t = String(text).trim();
  if (t.length < MIN_LINE_CHARS) return "too_short";
  if (t.length > MAX_LINE_CHARS) return "too_long";
  if (hasDigit(t)) return "digits";
  const banned = toneViolation(t);
  if (banned) return "tone:" + banned;
  for (const re of PRESUMPTIVE) if (re.test(t)) return "presumptive";
  const lang = checkLanguage(t);
  if (lang) return "language:" + lang.rule;
  if (splitSentences(t).length !== 1) return "line_count";
  // 档位：轻档不许把程度说重；重档不许说轻；中档两头都不许
  if (grade === 1 && HEAVENED.test(t)) return "grade_inflated";
  if (grade === 2 && HEAVENED.test(t)) return "grade_inflated";
  if (grade === 3 && LIGHTENED.test(t)) return "grade_flattened";
  return null;
}

/** 带超时的等待：超时就放弃这段改写（底层请求交给 ai.js 自己的超时管）。 */
function withTimeout(promise, ms) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("mine-llm-timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** 把一段文本切成句子（按中文句号/问号/叹号），保留句末标点。 */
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
  return out.filter((s) => s.length > 0);
}

/**
 * @param {object} opts
 *   enabled  用户开关（默认 false）
 *   ai       src/server/ai.js 的 createAI 实例（唯一 LLM 出口）
 *   timeoutMs 本模块的等待上限
 *   cachePath 改写结果缓存（JSONL）
 */
export function createLlmJoin({ enabled = false, ai = null, timeoutMs = 8000, cachePath = null, log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  // 用户开关（settings 里持久化的选择）与「当前模型是否可用」是两件事，不能拍成创建时的快照：
  // 服务启动时凭据可能还没读完，凭据就绪后改写应自行恢复，不需要用户再拨一次开关。
  const userEnabled = () => (typeof enabled === "function" ? enabled() === true : enabled === true);
  const isOn = () => userEnabled() && hasExit && ai.mode === "live";
  let cache = new Map();

  if (cachePath && existsSync(cachePath)) {
    try {
      for (const line of readFileSync(cachePath, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row && row.k) cache.set(row.k, row.v);
      }
    } catch {
      cache = new Map();
    }
  }

  function remember(k, v) {
    cache.set(k, v);
    if (!cachePath) return;
    try {
      mkdirSync(dirname(cachePath), { recursive: true });
      appendFileSync(cachePath, JSON.stringify({ k, v }) + "\n");
    } catch {
      /* 缓存失败不影响主链路 */
    }
  }

  /** 把缓存的 id→文本映射贴回当前句子结构。 */
  function applyCached(mapping) {
    return mapping;
  }

  async function join(profile) {
    if (!isOn()) return null;
    const kind = profile?.conclusion?.kind;
    // 空态（还看不出什么）与全绿态（没出现需要提醒的处境）都没有改写价值；
    // 全绿态更不能被改写成评价或建议（counter/13 §3.3 禁忌）。
    if (kind === "insufficient" || kind === "clear") return null;

    const parts = Array.isArray(profile?.conclusion?.parts) ? profile.conclusion.parts : [];
    const closer = typeof profile?.conclusion?.closer === "string" ? profile.conclusion.closer : null;
    const grades = profile?.conclusion?.grades ?? {};

    // 兼容旧结构：没有逐句结构时退回整段改写
    if (parts.length === 0) return wholeBlockRewrite(profile, grades);

    const items = parts.map((p) => ({ id: p.id, grade: grades[p.id] ?? null, text: String(p.text ?? "") }));
    if (closer) items.push({ id: "closer", grade: null, text: closer });
    if (items.length === 0) return null;

    const keyFor = (identity) => sha1(JSON.stringify({ items, identity: identity ?? "" }));
    if (typeof ai.refresh === "function") await ai.refresh();
    const lookupKey = keyFor(ai.cacheIdentity);
    const cached = cache.get(lookupKey);
    if (cached) {
      const rebuilt = rebuild(parts, closer, cached);
      if (rebuilt) return { lines: rebuilt, source: "llm", cached: true, degraded: false };
    }

    let parsed;
    const used = {};
    try {
      const payload = { items: items.map(({ id, grade, text }) => ({ id, grade, text })) };
      parsed = await withTimeout(ai.rawChat(SYSTEM_PROMPT, JSON.stringify(payload), { used }), timeoutMs);
    } catch (e) {
      log("[mine] llm 改写失败/超时，回落模板：" + (e && e.message));
      return null;
    }

    const list = Array.isArray(parsed?.lines) ? parsed.lines : [];
    if (list.length === 0) return null;

    const byId = new Map(items.map((it) => [it.id, it]));
    const out = {};
    let changed = 0;
    for (const row of list) {
      const id = String(row?.id ?? "");
      const src = byId.get(id);
      if (!src) continue; // 模型多给的 id 一律忽略
      const safe = soften(String(row?.text ?? "").replace(/\s+/g, " ").trim());
      const why = checkLine(safe, { grade: src.grade });
      if (why) {
        log("[mine] llm 第 " + id + " 句不合规（" + why + "），使用原句");
        continue;
      }
      out[id] = safe;
      changed += 1;
    }
    if (changed === 0) {
      log("[mine] llm 没有一句通过校验，整体回落模板");
      return null;
    }

    remember(used?.identity ? keyFor(used.identity) : lookupKey, out);
    const rebuilt = rebuild(parts, closer, out);
    if (!rebuilt) return null;
    return { lines: rebuilt, source: "llm", cached: false, degraded: false, rewritten: changed, total: items.length };
  }

  /** 按 id 贴回：没被改写的句子保持原样。 */
  function rebuild(parts, closer, mapping) {
    if (!mapping || typeof mapping !== "object") return null;
    const lines = [];
    for (const p of parts) {
      const text = mapping[p.id] ?? p.text;
      if (!text) return null;
      lines.push(String(p.conn ?? "") + text + "。");
    }
    lines.push(mapping.closer ?? closer);
    return lines.filter((x) => typeof x === "string" && x.length > 0).slice(0, MAX_LINES);
  }

  /** 旧结构兜底：整段改写（保留原行为，避免老调用方直接坏掉）。 */
  async function wholeBlockRewrite(profile, grades) {
    const lines = Array.isArray(profile?.conclusion?.lines) ? profile.conclusion.lines : [];
    if (lines.length === 0) return null;
    const userPayload = { lines };
    const keyFor = (identity) => sha1(JSON.stringify(userPayload) + "|" + (identity ?? ""));
    if (typeof ai.refresh === "function") await ai.refresh();
    const lookupKey = keyFor(ai.cacheIdentity);
    if (cache.has(lookupKey)) {
      return { lines: splitSentences(cache.get(lookupKey)), source: "llm", cached: true, degraded: false };
    }
    let parsed;
    const used = {};
    try {
      parsed = await withTimeout(ai.rawChat(SYSTEM_PROMPT, JSON.stringify(userPayload), { used }), timeoutMs);
    } catch (e) {
      log("[mine] llm 改写失败/超时，回落模板：" + (e && e.message));
      return null;
    }
    // 校验的对象必须是**将要输出的那段文字**：先软化，再校验，再输出同一份
    const safe = soften(String(parsed?.text ?? "").replace(/\s+/g, " ").trim());
    const why = checkRewrite(safe);
    if (why) {
      log("[mine] llm 输出不合规（" + why + "），已丢弃");
      return null;
    }
    remember(used?.identity ? keyFor(used.identity) : lookupKey, safe);
    return { lines: splitSentences(safe), source: "llm", cached: false, degraded: false };
  }

  return {
    // 用 getter 而不是创建时算好的常量：凭据加载、保存新 Key 之后立刻反映真实状态。
    get enabled() { return isOn(); },
    get mode() { return isOn() ? "live" : "local"; },
    get model() { return ai?.model ?? null; },
    /** 是否具备改写条件（开关开 + 有 Key）。面板据此显示三态。 */
    get available() { return hasExit && ai?.mode === "live"; },
    join,
    _clearCache() {
      cache = new Map();
    },
  };
}

export { MAX_CHARS, MAX_LINES, MAX_LINE_CHARS };
