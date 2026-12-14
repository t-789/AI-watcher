// 09_intent —— 意图形态判据（M12）+ 落差判定（M13）
//
// 这是"目标侧"唯一的判据来源。减法之后用户侧输入只剩 intent_mode 一个枚举值（5 个），
// 本文件把它翻译成"这段时间该长什么样"，再与实测形态比较，输出 D9_intent_form 三态。
//
// 纪律（照 M12/M13 原文，改判据前先读卡）：
//   1. 只用 facts 里真实存在的量；缺就 unknown(missing_field:*)，**不许用别的量顶替**；
//   2. 判据全部是"相对量"（相对本人窗口 / 本人上一窗），不拍绝对阈值；
//   3. `off` 只表示"这条判据没触发"，**不表示"按目标做到了"**（达成要判据，我们没有）；
//   4. 落差的强度恒为 hint——五条判据没有一条是直接测量，全是代理；
//   5. 判不了就说判不了，不许用"倾向/可能"包装。
//
// 台账：counter/建模/19_输入减法台账.md；卡：纯模型/M12、M13；DR：DR-N13~N20。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 界面下拉的 5 个值（与 extension/content/overlay.js 的 INTENT_MODES 一致）。 */
export const INTENTS = Object.freeze(["relax", "learn_event", "skill", "exam", "cure"]);

/**
 * 程序性内容（教程类）的标题词表——M12 §5.4 的门槛。
 * 这是**未校准的人工词表**（T0）：精确率/召回率要人工标注 200 条才算数。
 * 只用它做"要不要判"的闸门，不用它下结论：命中不到 3 条就说判不了，不许硬判。
 */
export const PROCEDURAL_WORDS = Object.freeze([
  "教程", "教学", "入门", "零基础", "从零", "手把手", "实操", "实战", "保姆级",
  "怎么", "如何", "教程向", "步骤", "拆解", "复盘", "讲解", "速成", "技巧",
  "配置", "安装", "调参", "部署", "语法", "刷题", "笔记", "总结", "公式", "推导",
]);

/** 标题是否像"程序性内容"。 */
export function isProceduralTitle(title) {
  const t = String(title ?? "");
  if (!t) return false;
  return PROCEDURAL_WORDS.some((w) => t.includes(w));
}

/** 原因码 → 一句人话（M13 §4.5 的唯一清单；表述层只认这张表）。 */
export const INTENT_REASON_TEXT = Object.freeze({
  // 判不了
  no_goal: "还没设置过目标",
  few_samples: "这段的记录还太少",
  low_known: "多数视频认不出类别",
  goal_changed: "这段时间里目标改过，前后不是同一个目标",
  no_session: "这次没有完整的一次浏览可以看",
  no_accept: "这段时间只看了封面，没有点开",
  few_accepts: "点开的太少，看不出内容新旧",
  intent_disabled: "你选的目标，这段还没有能对照的东西",
  no_pubdate: "认不出这些视频是什么时候发的",
  no_procedural_content: "这段时间点开的没有教程类的",
  no_base: "上一段没有可比的记录",
  windows_not_comparable: "两段的时长对不上，不好比",
  intent_stale: "这个目标是很久以前设的",
  // 判据未触发（off）
  no_repeat: "这段时间推荐里没有同一类连着出现",
  attention_dropping: "看到后面，每条看的时间比开头短",
  completion_ok: "点开的多数看完了",
  recency_ok: "点开的内容不算旧",
  decreasing: "这段时间的投入比上一段少",
  directed_present: "这段时间有主动搜过东西",
});

const gap = (state, reason, evidence, extra = {}) => ({
  key: "D9_intent_form",
  state,
  reason: reason ?? null,
  reason_text: reason ? INTENT_REASON_TEXT[reason] ?? null : null,
  value: null, // 恒为 null：这是形态判定，不是分数
  evidence: evidence ?? [],
  basis: extra.basis ?? [],
  intent: extra.intent ?? null,
});

const on = (reason, ev, extra) => gap("on", reason, ev, extra);
const off = (reason, ev, extra) => gap("off", reason, ev, extra);
const unknown = (reason, ev, extra) => gap("unknown", reason, ev, extra);

/**
 * 意图落差判定（M13 §4.3 的状态机，顺序不可换）。
 *
 * @param {object} input
 * @param {object|null} input.goal       目标行（只用 present / intent_mode）
 * @param {boolean} input.goalChangedInWindow  窗内改过目标（历史里 ≥2 个版本落在窗内）
 * @param {object} input.facts           runModels 的事实块（含 M12 要的派生量）
 * @param {Array}  input.claims          派生结论（relax 的判据要用 C09）
 * @param {Array}  input.forms           行为形态（F1…F7）
 * @returns {{key,state,reason,reason_text,value,evidence,basis,intent}}
 */
export function intentFormOf({
  goal = null,
  goalChangedInWindow = false,
  facts = null,
  claims = [],
  forms = [],
} = {}) {
  const intent = typeof goal?.intent_mode === "string" ? goal.intent_mode : null;
  const meta = { intent };

  // step 1 没有目标（`present` 是计划时代的字段：给了就认，没给就按"有目标行"算）
  if (!goal || goal.present === false) return unknown("no_goal", [], meta);

  const win = facts?.window ?? {};
  const exposures = isNum(win.exposures) ? win.exposures : 0;
  const unknownRate = isNum(win.unknown_rate) ? win.unknown_rate : null;

  // step 2 样本
  if (exposures < th("N_MIN")) return unknown("few_samples", ["exposures=" + exposures], meta);

  // step 3 已知率
  if (unknownRate != null && 1 - unknownRate < th("CMP_KNOWN_MIN")) {
    return unknown("low_known", ["unknown_rate=" + unknownRate], meta);
  }

  // step 4 窗内改过目标（必须在意图分派之前，否则会拿半窗数据套一个意图的判据）
  if (goalChangedInWindow) return unknown("goal_changed", ["goal_changed_in_window=true"], meta);

  // step 5 意图是否认识
  if (!intent || !INTENTS.includes(intent)) return unknown("intent_unknown", ["intent=" + String(intent)], meta);

  // step 6/7 分派
  const b = facts?.behavior ?? {};
  const hasClaim = (id) => (claims ?? []).some((c) => c?.id === id);
  const hasForm = (name) => (forms ?? []).some((f) => f?.form === name);

  if (intent === "relax") {
    // M12 §3.4：没有重复供给 → off；注意力在降 → off；重复且注意力不降 → on
    if (!hasClaim("C09")) return off("no_repeat", ["C09=absent"], meta);
    const first = facts?.last_session?.med_dwell_first_half_s;
    const second = facts?.last_session?.med_dwell_second_half_s;
    if (!isNum(first) || !isNum(second)) return unknown("no_session", ["last_session=absent"], meta);
    const ev = ["med_dwell_first_half_s=" + first, "med_dwell_second_half_s=" + second];
    if (second < first * th("ACCEL_RATIO")) return off("attention_dropping", ev, meta);
    // 慢代理：注意力没降（F5 不成立）就是"没腻却还在刷"
    return on("repeat_without_fatigue", ev.concat([hasForm("F5_accelerating") ? "F5=on" : "F5=off"]), meta);
  }

  if (intent === "learn_event") {
    const n = isNum(b.accepted) ? b.accepted : 0;
    if (n < 3) return unknown("few_accepts", ["accepted=" + n], meta);
    const missing = isNum(b.accepted_age_missing_rate) ? b.accepted_age_missing_rate : 1;
    if (missing > 0.5) return unknown("no_pubdate", ["missing_rate=" + missing], meta);
    const age = b.accepted_age_days_median;
    if (!isNum(age)) return unknown("no_pubdate", ["accepted_age_days=null"], meta);
    const ev = ["accepted_age_days_median=" + age, "line=" + th("INTENT_EVENT_RECENCY_DAYS")];
    return age > th("INTENT_EVENT_RECENCY_DAYS") ? on("stale_content", ev, meta) : off("recency_ok", ev, meta);
  }

  if (intent === "skill" || intent === "exam") {
    const proc = isNum(b.procedural_accepted) ? b.procedural_accepted : 0;
    if (proc < 3) return unknown("no_procedural_content", ["procedural_accepted=" + proc], meta);
    const p = b.procedural_complete_ratio;
    const q = b.complete_ratio;
    if (!isNum(p) || !isNum(q)) return unknown("missing_field:complete_ratio", ["p=" + p, "q=" + q], meta);
    const ev = ["procedural_complete_ratio=" + p, "complete_ratio=" + q, "drop=" + th("INTENT_SKILL_DROP")];
    const skillOn = p < q * th("INTENT_SKILL_DROP");
    if (intent === "skill") {
      return skillOn ? on("low_completion", ev, meta) : off("completion_ok", ev, meta);
    }
    // exam：借 skill 的判据 + 一条"有没有定向打开"（M12 §5.8）
    const directed = (isNum(b.searches) ? b.searches : 0) + (isNum(b.directed_opens) ? b.directed_opens : 0);
    if (!skillOn) return off("completion_ok", ev, meta);
    if (directed > 0) return off("directed_present", ev.concat(["directed=" + directed]), meta);
    return on("low_completion", ev.concat(["directed=0"]), meta);
  }

  // cure
  const t = facts?.trend ?? null;
  if (!t) return unknown("missing_field:trend", ["trend=null"], meta);
  if (!t.comparable) return unknown("windows_not_comparable", ["comparable=false"], meta);
  if (!isNum(t.used_min_prev) || !isNum(t.accepted_prev) || t.accepted_prev === 0) {
    return unknown("no_base", ["accepted_prev=" + String(t.accepted_prev)], meta);
  }
  if (!isNum(t.used_min_now)) return unknown("missing_field:used_min_now", ["used_min_now=null"], meta);
  const line = t.used_min_prev * (1 + th("INTENT_TREND_TOL"));
  const ev = ["used_min_now=" + t.used_min_now, "used_min_prev=" + t.used_min_prev, "line=" + Number(line.toFixed(4))];
  return t.used_min_now >= line ? on("no_decrease", ev, meta) : off("decreasing", ev, meta);
}
