// 表述层：把事实单写成"解读 / 依据 / 概览"三块。
//
// 立场：
//   · 只说事实单里的事，不改判定、不加事实、不改数字；
//   · 没有 Key 就不工作：返回 available:false，绝不生成模板句；
//   · 复用 ai.js 唯一出口（rawChat），不自己发请求、不读 Key；
//   · 输出逐块校验（validate.js），不过就重试一次；仍不过就如实报"没生成出来"。
//
// 纯 I/O 边界：组请求 → 解析 → 校验 → 缓存，不做判定。

import { createHash } from "node:crypto";
import { validateBundle } from "../../core/stream-analysis/expression/validate.js";

export const EXPRESS_PROMPT_VERSION = "v1";

const SYSTEM_PROMPT = [
  "你是中文写作助手，任务是把给定的结构化事实写成用户能读的叙述。",
  "你只能说事实单里出现过的事；不得新增事实、不得改动数字、不得解释这些数字是怎么算出来的。",
  "",
  "你会收到一张 JSON 事实单：",
  '- claims：已经成立的结论或已经判出的观察。每条有 id、proposition（一句话陈述）、strength（on=确定，hint=有迹象）、stats（可引用的条目，每条含 text 与其中的数字）。',
  "  其中 kind 为 form 的条目是「这段浏览长什么样」的观察（划得快、看得完整、类型分散、越看越急、跟着推荐点、回头看），必须和别的结论一起写进解读。",
  '- gaps_unknown：现在还判不了的原因（每条一句话）。',
  '- coverage：用户想看的每个方向出现了多少条。',
  '- normative：用户自己写的判据是否达成。',
  '- advice：现在可以往哪走（action 只能是 continue / switch / search / close 之一，或 null）。',
  '- plan、window：用户写下的计划和这次观察的规模。',
  "",
  "请输出一个 JSON 对象，只含三个键：readout、evidence、overview。",
  "",
  "readout：1–3 段自然语言，只讲结论。",
  "1. 必须覆盖 claims 里的每一条（可以合并、可以一句带过两条），并在 readout_claims 里列出你实际写到的 claim id。",
  "2. 不许出现任何数字；不许出现字段名、指标名、阈值、枚举值；不许给建议。",
  "3. 多条结论之间要写出关系：同一方向用递进，相反用转折，不同方面用并列。一段里超过一句话时，必须至少有一个连接词（而且、同时、另外、不过、但是、只是、相比之下）。",
  "4. 不许写因果（因为、所以、导致、说明、证明、意味着）；我们的材料只能说明发生了什么，不能说明为什么。",
  "5. 不许推断平台的意图，不许评价用户，不许命名情绪（包括满足、焦虑、上瘾、信息茧房这类词）。",
  "6. strength 是 on 的结论说成陈述；hint 的说成有迹象。",
  "7. 整段话要像一个人对另一个人说话，不要列清单，不要每句都用同一个开头。",
  "8. 如果 gaps_unknown 里有内容，在最后用一句话带过（哪些还判不了），不要逐条展开。",
  "",
  "evidence：每条结论 1–2 句依据，直接复述事实。",
  "1. 每条必须带 claim_id，且该 id 必须出现在 readout_claims 里。",
  "2. 必须至少完整使用该结论的一条 stat（把它 text 里的数字都写出来），不得用别的数字。",
  "3. 只描述发生了什么，不解释为什么，不下结论。",
  "4. 数字用事实单里给的写法，不要换算、不要约等于、不要加百分比格式里没有的小数。",
  "",
  "overview：",
  "- headline：一句方向建议，只能落在四个动作上（接着看 / 换方向 / 搜一下 / 先停下）。不能点名具体视频，不能说“你应该/必须”，不能建议改目标或改判据。",
  "- basis：一句为什么。",
  "- direction：用户想看的方向这段时间出现了多少（用 coverage 里的数字）。",
  "- criteria：用户写的判据是否达成（用 normative 里的数字）。",
  "如果 advice.action 是 null，不要写 headline。",
  "",
  "只输出 JSON，不要解释、不要 markdown 代码块。",
].join("\n");

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

/** 事实单 → 给模型的紧凑载荷（去掉过长字段，保持数字原样）。 */
export function payloadOf(sheet) {
  return {
    window: sheet?.window ?? null,
    plan: sheet?.plan ?? null,
    claims: (sheet?.claims ?? []).map((c) => ({
      id: c.id,
      proposition: c.proposition,
      strength: c.strength,
      limits: c.limits ?? [],
      counter: c.counter ?? null,
      stats: (c.stats ?? []).map((s) => ({ id: s.id, text: s.text })),
    })),
    gaps_unknown: (sheet?.gaps_unknown ?? []).map((g) => g.text),
    coverage: (sheet?.coverage ?? []).map((c) => ({ cat: c.cat, text: c.text, gap: c.gap })),
    normative: sheet?.normative ?? null,
    advice: sheet?.advice ?? null,
  };
}

function withTimeout(promise, ms) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("express_timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * @param {{ai:object, timeoutMs?:number, log?:(...args:any[])=>void}} opts
 */
export function createExpress({ ai = null, timeoutMs = 12000, log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  const isLive = () => hasExit && ai.mode === "live";
  const cache = new Map();
  const CACHE_MAX = 32;

  function unavailable(reason) {
    return { available: false, reason, readout: [], evidence: [], overview: null, dropped: [], model: null, cached: false };
  }

  function keyOf(sheet) {
    return sha1(JSON.stringify({
      v: EXPRESS_PROMPT_VERSION,
      payload: payloadOf(sheet),
      identity: ai?.cacheIdentity ?? "",
    }));
  }

  async function callModel(sheet, feedback) {
    const payload = payloadOf(sheet);
    const user = JSON.stringify(payload) + (feedback ? "\n\n上一次输出有这些问题，请改正后重新输出完整 JSON：\n- " + feedback.join("\n- ") : "");
    const used = {};
    const parsed = await withTimeout(ai.rawChat(SYSTEM_PROMPT, user, { used, feature: "stream_analysis" }), timeoutMs);
    return { parsed, model: used.model ?? ai.model ?? null };
  }

  /**
   * 生成三块。
   * @param {object} sheet 事实单
   */
  async function express(sheet) {
    if (!sheet) return unavailable("no_facts");
    const claims = Array.isArray(sheet.claims) ? sheet.claims : [];
    if (claims.length === 0) return unavailable("no_claims");
    if (!hasExit) return unavailable("no_exit");
    if (!isLive()) return unavailable("no_key");

    const key = keyOf(sheet);
    const hit = cache.get(key);
    if (hit) return { ...hit, cached: true };

    let last = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let parsed = null;
      let model = null;
      try {
        const r = await callModel(sheet, attempt === 0 ? null : feedbackOf(last));
        parsed = r.parsed;
        model = r.model;
      } catch (error) {
        log("[mine] 表述层调用失败：" + (error && error.message ? error.message : String(error)));
        return { ...unavailable("failed"), model };
      }
      const checked = validateBundle(parsed, sheet);
      const value = {
        available: checked.available,
        reason: checked.available ? "ok" : "noncompliant",
        readout: checked.readout,
        evidence: checked.evidence,
        overview: checked.overview,
        dropped: checked.dropped,
        coverageMissing: checked.coverageMissing,
        model,
        cached: false,
        attempts: attempt + 1,
      };
      last = value;
      if (value.available) {
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
        cache.set(key, value);
        return value;
      }
    }
    log("[mine] 表述层两次都没过校验：" + JSON.stringify(last?.dropped ?? []));
    return last;
  }

  function feedbackOf(prev) {
    if (!prev) return [];
    const list = [];
    for (const d of (prev.dropped ?? []).slice(0, 6)) list.push(d.where + "：" + d.why);
    for (const id of (prev.coverageMissing ?? []).slice(0, 6)) list.push("漏了结论 " + id + "，readout 必须提到它，并在 readout_claims 里列出");
    return list;
  }

  return {
    get available() { return isLive(); },
    get reason() { return hasExit ? (isLive() ? null : "no_key") : "no_exit"; },
    get model() { return ai?.model ?? null; },
    express,
    _clearCache() { cache.clear(); },
  };
}
