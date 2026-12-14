// 07_learn —— D10 结论治理
//
// 本文件**不做建议的采纳与有效性统计**。
// 2026-12-11 定：建议是开环的——给出后即结束，不记录用户是否照做、不算采纳率、不做前后差异。
// 因此 D13（采纳与有效性）、`logAdvice`、`adoptionOf`、`adoptionRate`、`observationalEffect`
// 与 `00_baseline` 的 ADOPT_* / SESSION_END_S 全部移除；将来也不以"建议被采纳"作为任何输入。
// 阅读口径见 docs/STREAM-ANALYSIS-NEW-LOGIC.md §开环。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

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
