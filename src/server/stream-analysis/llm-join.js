// mine 的 LLM 串句（可选件，默认关）。
//
// 设计要点（counter/06 §2、counter/08 §1）：
//   · 默认 enabled=false，用户显式开启才发请求
//   · **不自己发请求**：复用 src/server/ai.js 的唯一 LLM 出口（ai.rawChat），
//     这样"LLM 只有一个出口"这条约束在新模块上也成立（tests/server/llm-single-exit.test.js）
//   · 输入是"已经拼好的句子 + 数字"，不是原始数据 → token 少、幻觉空间小
//   · 输出必须过"数字闭包"校验：文中的每个数字都必须来自输入，否则整段丢弃
//   · 超时/失败一律回落模板段，绝不阻塞界面

import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
// 复用主模块的禁用短语表：AI 改写不得绕过"成瘾/被控制"这类词的检查（组员审查 P2）
import { observationCopyViolation } from "../ai.js";

const MAX_CHARS = 120;
const SYSTEM_PROMPT = [
  "你是中文写作助手。用户会给你一组已经算好的句子（每条带 key）和一段模板摘要。",
  "你的任务：把这些句子串成一段不超过 120 字的中文摘要，读起来自然、不重复。",
  "硬性要求：",
  "1. 用自然语言说明推荐内容或浏览节奏有什么特点，不写指标术语、具体数值、比率及分数。数字和口径由界面单独展示；",
  "2. 不得新增事实、不得下结论、不得评价用户；",
  "3. 不得使用这些词：成瘾、上瘾、被控制、被操纵、茧房、焦虑、抑郁、心理问题；",
  "4. 使用客观的产品语言，不用祈使句，不推断平台画像或用户心理。资料不足就明说；",
  '5. 只输出 JSON：{"summary":"..."}',
].join("\n");

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

function numbersIn(text) {
  return (String(text).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
}

/** 输出里的每个数字都必须能在输入里找到（允许 ±1 的取整差）。 */
export function digitsClosed(output, allowed) {
  const pool = allowed.filter((v) => typeof v === "number" && Number.isFinite(v));
  for (const n of numbersIn(output)) {
    const ok = pool.some((v) => Math.abs(v - n) <= 1 || Math.abs(v * 100 - n) <= 1 || Math.abs(v / 100 - n) <= 1);
    if (!ok) return false;
  }
  return true;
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

/**
 * @param {object} opts
 *   enabled  用户开关（默认 false）
 *   ai       src/server/ai.js 的 createAI 实例（唯一 LLM 出口）
 *   timeoutMs 本模块的等待上限
 *   cachePath 改写结果缓存（JSONL）
 */
export function createLlmJoin({ enabled = false, ai = null, timeoutMs = 8000, cachePath = null, log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  const isOn = () => !!enabled && hasExit && ai.mode === "live";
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

  function allowedNumbers(profile) {
    const out = [];
    for (const s of profile.sentences ?? []) {
      for (const v of Object.values(s.vars ?? {})) if (typeof v === "number" && Number.isFinite(v)) out.push(v);
    }
    for (const v of Object.values(profile.summary?.vars ?? {})) if (typeof v === "number" && Number.isFinite(v)) out.push(v);
    return out;
  }

  async function join(profile) {
    if (!isOn()) return null;
    const sentences = (profile.sentences ?? []).map((s) => ({ key: s.key, text: s.text }));
    if (sentences.length === 0) return null;
    const userPayload = { sentences, template: profile.summary?.text ?? "" };
    const cacheKey = sha1(JSON.stringify(userPayload));
    const cached = cache.get(cacheKey);
    if (typeof cached === "string" && cached && !observationCopyViolation(cached)) {
      return { text: cached, source: "llm", cached: true, degraded: false };
    }

    let parsed;
    try {
      parsed = await withTimeout(ai.rawChat(SYSTEM_PROMPT, JSON.stringify(userPayload)), timeoutMs);
    } catch (e) {
      log("[mine] llm 改写失败/超时，回落模板段：" + (e && e.message));
      return null;
    }
    const text = String(parsed?.summary ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_CHARS) return null;
    if (!digitsClosed(text, allowedNumbers(profile))) {
      log("[mine] llm 输出含输入里没有的数字，已丢弃");
      return null;
    }
    if (observationCopyViolation(text)) {
      log("[mine] 摘要未通过用户文案检查，已丢弃");
      return null;
    }
    remember(cacheKey, text);
    return { text, source: "llm", cached: false, degraded: false };
  }

  return {
    get enabled() { return isOn(); },
    get mode() { return isOn() ? "live" : "local"; },
    setEnabled(value) { enabled = value === true; },
    model: ai?.model ?? null,
    join,
    _clearCache() {
      cache = new Map();
    },
  };
}
