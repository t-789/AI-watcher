// 10_attribution —— 落差的两侧（M14）
//
// 只做一件事：`D9=on` 时，把"平台这边成立的形态结论"与"你这边成立的形态"各取 1–2 条，**并排**交出去。
//
// 纪律（M14 §1/§6）：
//   1. **只并列，不因果**。本文件不产出任何连接词，也不产出"所以/导致/使得"；
//   2. 不推断平台意图、不给比例、不评价用户；
//   3. 平台侧只认已经判出 `on` 的结论 id（C15–C21 / C09 / C11），不许现编；
//   4. 用户侧只认形态（F1/F2/F5/F6/F7）与两个事实（搜索、投入），**F3/F4 不许进**——
//      它们其实是供给侧的量，放进来会把同一件事说两遍；
//   5. 两侧都空 → unknown(no_side_evidence)，不许拿"没有异常"当结论。
//
// 卡：纯模型/M14_归因卡.md；DR：无（本卡沿用 M14 的裁定，未新增决定）。

import { th } from "./00_baseline.mjs";

/** 平台侧优先级：复合与收窄在前，热度在后（M14 §4.3）。 */
const PLATFORM_PRIORITY = ["C21", "C15", "C09", "C20", "C16", "C11", "C18", "C19", "C17"];

/** 平台侧的名字（与 vocab 的 NAME_BY_CLAIM 保持一致，这里只用于内部结构，不上屏）。 */
const PLATFORM_NAME = {
  C21: "自我强化", C15: "供给收窄", C09: "重复供给", C20: "偏好贴合",
  C16: "来源单一", C11: "节奏偏快", C18: "出现新类目", C19: "模式持续", C17: "热度为主",
};

/** 用户侧优先级与形态 id（M14 §4.3）。 */
const USER_FORM_PRIORITY = [
  ["F5_accelerating", "F5"],
  ["F1_fast_switch", "F1"],
  ["F6_follow_supply", "F6"],
  ["F2_deep_view", "F2"],
  ["F7_revisit", "F7"],
];

/**
 * @param {{d9:object|null, claims:Array, forms:Array, facts:object}} input
 * @returns {{state:"on"|"off"|"unknown", platform:Array<{id,name}>, user:Array<{id,kind}>, reason:string|null}}
 */
export function attributeOf({ d9 = null, claims = [], forms = [], facts = null } = {}) {
  const empty = { state: "off", platform: [], user: [], reason: "no_gap" };
  if (!d9 || d9.state !== "on") return empty;

  const cap = th("INTENT_ATTR_PER_SIDE");

  // 平台侧：只认判定层已判出 on 的结论
  const onIds = new Set((claims ?? []).filter((c) => c?.id).map((c) => c.id));
  const platform = PLATFORM_PRIORITY
    .filter((id) => onIds.has(id))
    .slice(0, cap)
    .map((id) => ({ id, name: PLATFORM_NAME[id] ?? null }));

  // 用户侧：形态优先，其次两个事实
  const formSet = new Set((forms ?? []).map((f) => f?.form));
  const user = [];
  for (const [form, short] of USER_FORM_PRIORITY) {
    if (formSet.has(form)) user.push({ id: short, kind: "form" });
    if (user.length >= cap) break;
  }
  if (user.length < cap) {
    const b = facts?.behavior ?? {};
    const searches = (b.searches ?? 0) + (b.directed_opens ?? 0);
    if (searches > 0) user.push({ id: "search", kind: "fact" });
    else if (user.length < cap && (b.used_min != null || b.accepted != null)) user.push({ id: "volume", kind: "fact" });
  }

  if (platform.length === 0 && user.length === 0) {
    return { state: "unknown", platform: [], user: [], reason: "no_side_evidence" };
  }
  return {
    state: "on",
    platform,
    user: user.slice(0, cap),
    reason: platform.length > 0 && user.length > 0 ? null : "one_side_only",
  };
}
