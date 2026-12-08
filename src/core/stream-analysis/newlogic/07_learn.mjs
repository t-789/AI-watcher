// 07_learn —— D13 采纳与有效性 + D10 结论治理
//
// 采纳只做观察级；unobserved 不进分母；治理四栏填不满就拒绝输出。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 建议记录（字段与 D13 §1 一致）。 */
export function logAdvice({ at, session_id = null, scope, action, target = null, basis = [], shown = true }) {
  if (!["item", "session", "direction"].includes(scope)) throw new Error("bad scope: " + scope);
  if (!["continue", "switch", "search", "close"].includes(action)) throw new Error("bad action: " + action);
  if (!Array.isArray(basis) || basis.length === 0) throw new Error("advice needs basis");
  return { at, session_id, scope, action, target, basis, shown: !!shown };
}

/** 单条建议是否被采纳。events: 建议之后的所有事件（open/play/search/pause）。 */
export function adoptionOf({ advice, events = [], now }) {
  if (!advice) return { state: "unobserved", evidence: [] };
  const end = advice.at + th("ADOPT_WINDOW_S") * 1000;
  const win = events.filter((e) => isNum(e.at) && e.at >= advice.at && e.at <= end);
  if (win.length === 0) return { state: "unobserved", evidence: ["no_events_in_window"] };
  const near = (bvid) => win.some((e) => e.bvid === bvid);
  switch (advice.action) {
    case "continue": {
      const played = win.filter((e) => e.kind === "play" && e.bvid === advice.target);
      const enough = played.some((e) => (e.play_seconds ?? 0) >= th("ADOPT_CONTINUE_S"));
      return enough ? { state: "adopted", evidence: ["play>=30s"] } : { state: "not_adopted", evidence: ["no_enough_play"] };
    }
    case "switch": {
      const opened = win.filter((e) => e.kind === "open" && e.bvid !== advice.target);
      return opened.length > 0 ? { state: "adopted", evidence: ["opened_other"] } : { state: "not_adopted", evidence: ["no_other_open"] };
    }
    case "search": {
      const searched = win.filter((e) => e.kind === "search");
      return searched.length > 0 ? { state: "adopted", evidence: ["search_event"] } : { state: "not_adopted", evidence: ["no_search"] };
    }
    case "close": {
      const ended = !win.some((e) => e.kind === "open" || e.kind === "play");
      return ended ? { state: "adopted", evidence: ["session_idle"] } : { state: "not_adopted", evidence: ["still_active"] };
    }
    default:
      return { state: "unobserved", evidence: ["unknown_action"] };
  }
  void near;
}

/** 采纳率：unobserved 不进分母；样本不足返回 null。 */
export function adoptionRate(records = []) {
  const adopted = records.filter((r) => r.state === "adopted").length;
  const notAdopted = records.filter((r) => r.state === "not_adopted").length;
  const denom = adopted + notAdopted;
  if (denom < th("ADOPT_MIN_SAMPLE")) return { rate: null, denom, note: "few_samples" };
  return { rate: Number((adopted / denom).toFixed(4)), denom, note: null };
}

/** 观察级差异：只报差值，不报因果。 */
export function observationalEffect({ before = null, after = null } = {}) {
  if (!isNum(before) || !isNum(after)) return { diff: null, note: "missing" };
  return { diff: Number((after - before).toFixed(4)), note: "observational_not_causal" };
}

/* ---------------- D10 治理 ---------------- */

const TEMPORALITY = ["已发生", "当下", "将发生"];
const SCOPE = ["条目", "会话", "时段", "计划"];
const GRADE = ["A", "B", "C", "待补证"];

/** 四栏校验。缺任何一栏都不许输出。 */
export function validateClaim(claim) {
  const missing = [];
  if (!claim) return { ok: false, missing: ["claim"] };
  if (!TEMPORALITY.includes(claim.temporality)) missing.push("temporality");
  if (!SCOPE.includes(claim.scope)) missing.push("scope");
  if (!GRADE.includes(claim.grade)) missing.push("grade");
  if (!Array.isArray(claim.counter) || claim.counter.length === 0) missing.push("counter");
  if (claim.temporality === "当下" && claim.scope !== "条目") missing.push("temporality_scope_mismatch");
  if (claim.grade === "C" && isNum(claim.value)) missing.push("grade_c_with_number");
  if (claim.grade === "待补证" && claim.visible !== false) missing.push("pending_must_not_be_visible");
  return { ok: missing.length === 0, missing };
}

/** 十条审查项（代码评审用；只给 id 与判据，不做自然语言解释）。 */
export const REVIEW_CHECKS = Object.freeze([
  { id: "RC1", forbid: /平台想|算法在|平台希望|平台想留住/ },
  { id: "RC2", forbid: /你其实|你真正想|你心里|你嘴上/ },
  { id: "RC3", forbid: /满足|后悔|焦虑|抑郁|成就感|爽/ },
  { id: "RC4", forbid: /你的爱好|你不自律|你这个人/ },
  { id: "RC5", forbid: /暴刷|失控|停不下来|戒不掉|上瘾|沉迷/ },
  { id: "RC6", forbid: /茧房|信息茧房|回音壁/ },
  { id: "RC7", forbid: /综合来看|整体上你|总的来说你/ },
  { id: "RC8", forbid: /研究证明|科学证明|数据表明我们/ },
  { id: "RC9", forbid: /[0-9]+/ },
  { id: "RC10", forbid: /值得|不值得|没营养|浪费时间/ },
]);

/** 对一句将要输出的话做审查（只查禁语与数字，不判断真假）。 */
export function reviewText(text) {
  const hits = [];
  for (const c of REVIEW_CHECKS) if (c.forbid.test(String(text ?? ""))) hits.push(c.id);
  return { ok: hits.length === 0, hits };
}
