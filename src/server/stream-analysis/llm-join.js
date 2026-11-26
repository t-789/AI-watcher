// 主结论的 LLM 改写（可选件，默认关）。
//
// 立场（counter/10 §7、§8）：
//   · 判定由代码完成，AI **只改措辞**，不能改事件集合、不能改档位、不能加事实
//   · 主结论不允许出现数字，所以改写结果里出现任何数字一律丢弃
//   · **不自己发请求**：复用 src/server/ai.js 的唯一出口（ai.rawChat），
//     这样"LLM 只有一个出口"这条约束在新模块上也成立
//   · 失败/超时/不合规一律回落本地模板，绝不阻塞界面

import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
// 复用主模块的禁用短语表：改写不得绕过"成瘾/被控制"这类词的检查
import { toneViolation } from "../ai.js";
import { checkLanguage, soften } from "../../core/stream-analysis/language.js";

const MAX_CHARS = 120;
const MAX_LINES = 4;

const SYSTEM_PROMPT = [
  "你是中文写作助手。用户会给你 1–4 句已经写好的中文句子，描述一个用户当前在推荐流里的处境。",
  "你的任务：在不改变意思的前提下把它写得更顺口，不超过 120 字。",
  "硬性要求：",
  "1. 不得出现任何数字；",
  "2. 不得新增事实、不得下结论、不得评价用户、不得猜测平台的意图；",
  "3. 不得使用这些词：成瘾、上瘾、被控制、被操纵、茧房、焦虑、抑郁、心理问题、算法推荐系统；",
  "4. 不得使用「不是……而是……」「你其实……」「你以为……」这类替用户下判断的句式；",
  "5. 保持第二人称「你」，不用祈使句；",
  "6. 只输出 JSON：{\"text\":\"...\"}",
].join("\n");

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

const hasDigit = (text) => /[0-9０-９]/.test(String(text));

/** 替用户下判断的句式（counter/10 §8.1）。 */
const PRESUMPTIVE = [/不是[^。]{0,12}而是/, /你其实/, /你以为/];

/**
 * 改写结果的合规检查：返回 null 表示可用，否则返回原因代码。
 * 导出是为了单测——这是"AI 不能改判定"的最后一道闸。
 */
export function checkRewrite(text) {
  if (!text) return "empty";
  if (text.length > MAX_CHARS) return "too_long";
  if (hasDigit(text)) return "digits";
  const banned = toneViolation(text);
  if (banned) return "tone:" + banned;
  for (const re of PRESUMPTIVE) if (re.test(text)) return "presumptive";
  const lines = splitSentences(text);
  if (lines.length === 0 || lines.length > MAX_LINES) return "line_count";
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

  async function join(profile) {
    if (!isOn()) return null;
    const lines = Array.isArray(profile?.conclusion?.lines) ? profile.conclusion.lines : [];
    if (lines.length === 0) return null;
    // 空态（"现在还看不出什么"）没有改写价值，直接跳过
    // 空态（还看不出什么）与全绿态（没出现需要提醒的处境）都没有改写价值；
    // 全绿态更不能被改写成评价或建议（counter/13 §3.3 禁忌）。
    const kind = profile?.conclusion?.kind;
    if (kind === "insufficient" || kind === "clear") return null;

    const userPayload = { lines };
    // 缓存归属同一个模型身份：换基址/模型后不复用旧模型的改写结果。
    const keyFor = (identity) => sha1(JSON.stringify(userPayload) + "|" + (identity ?? ""));
    // 命中判断按**当前**配置的身份：先刷新，别用上一次读到的显示态。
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

    const text = String(parsed?.text ?? "").replace(/\s+/g, " ").trim();
    const why = checkRewrite(soften(text));
    if (why) {
      log("[mine] llm 输出不合规（" + why + "），已丢弃");
      return null;
    }
    // 按**真正产出这份结果**的身份写缓存：重试途中换过端点/模型时不能记到调用前那份上，
    // 否则切回原端点会命中另一个端点写下的改写。
    remember(used?.identity ? keyFor(used.identity) : lookupKey, text);
    return { lines: splitSentences(text), source: "llm", cached: false, degraded: false };
  }

  return {
    // 用 getter 而不是创建时算好的常量：凭据加载、保存新 Key 之后立刻反映真实状态。
    get enabled() { return isOn(); },
    get mode() { return isOn() ? "live" : "local"; },
    get model() { return ai?.model ?? null; },
    join,
    _clearCache() {
      cache = new Map();
    },
  };
}

export { MAX_CHARS, MAX_LINES };
