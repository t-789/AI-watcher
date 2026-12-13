// 05_judge —— D6 目标一致性（唯一还站得住的"用户线"判定）
//
// 2026-12-12（输入减法）之后的处境：
//   用户侧的可分析输入只剩「意图」一个名字（5 个值），没有任何可观测的判据。
//   因此八条差距里只剩 D6 还有据可依——它数的是"用户改过几次目标"，来源是目标版本史，
//   既不需要文本框，也不需要预算/期限/判据。
//
// 删掉的六条（D2 量 / D3 期限 / D4 深度 / D5 主动性 / D8 可行性，以及此前的 D1 方向、D7 排除项）
// 全部登记在 counter/建模/19_输入减法台账.md，补回方案见同一份文档的 G-1。
//
// 硬约束：没有目标就没有差距；判不了要说"判不了"，不得把"没做到"与"做不到"混同。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const gap = (key, state, value, evidence, reason) => ({
  key, state, value: value ?? null, evidence: evidence ?? [], reason: reason ?? null,
});

/**
 * D6 一致性：**已关闭**（2026-12-12，DR-N14）。
 *
 * M6 §4.3 原文：`swing := 30 天内 version 增量 ≥ k`，`k` 必须由真实变更分布 **P90** 校准，
 * **未校准前必须 disabled**。此前代码用 `versions >= 2` 直接判成立，违背了这条禁令。
 * 现在恒返回 `unknown(threshold_uncalibrated)`；`INTENT_SWING_K` / `INTENT_SWING_DAYS` 已进阈值表待校准。
 *
 * @param {{hasGoal?:boolean, versions?:number}} input
 */
export function gapsOf({ hasGoal = false, versions = 0 } = {}) {
  const n = isNum(versions) && versions > 0 ? versions : 0;
  const ev = ["versions=" + n, "needs_calibrated_k=" + (hasGoal ? "true" : "false")];
  return [gap("D6_consistency", "unknown", null, ev, "threshold_uncalibrated")];
}
