// 表述层词表：什么是"人话"、什么是"代码词"、什么不许说。
//
// 这个文件是表述层的判定表：校验器用它拦句子，事实单用它给词。
// 纯数据 + 纯函数，不读 I/O。

/** 内部词：出现在给用户读的句子里就说明"把代码词漏出去了"。 */
export const INTERNAL_WORDS = Object.freeze([
  "成立", "有迹象", "判不了", "阈值", "权重", "熵", "归一化", "样本量", "样本",
  "指标", "维度", "系数", "概率", "分布", "事件", "差距", "形态", "判据组",
  "TVD", "HHI", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8",
  "C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C12", "C13", "C14",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7",
]);

/** 产品红线：平台意图、用户诊断、情绪命名、价值判断、医疗词。 */
export const BANNED = Object.freeze([
  "沉迷", "上瘾", "成瘾", "失控", "自控", "被控制", "被操控", "操纵", "操控",
  "浪费时间", "信息茧房", "茧房", "焦虑", "抑郁", "戒断", "算法推荐系统", "推荐算法",
  "平台想", "平台想让你", "它想留住你", "它想让你",
  "你是一个", "你就是", "你这种", "你不自律", "逃避",
  "值得", "不值得", "有价值", "没营养",
]);

/** 因果：我们的证据里没有因果，出现即视为编造（含"说明/证明/意味着"这类推断）。 */
export const CAUSAL = /因为|所以|导致|使得|说明|证明|意味着|正是|才会|才让|原因在于/;

/** 替用户下判断的句式。 */
export const PRESUMPTIVE = /你其实|你以为|不是[^。]{0,12}而是|你应该|你必须|建议你(改|调整|修改|降低|提高)/;

/** 对冲词：只允许出现在 hint 强度的句子里。 */
export const HEDGE = /可能|也许|或许|似乎|好像|大概|多半|说不定/;

/** 句间连接词：≥2 句的段落必须出现一个（否则就是清单式堆叠）。 */
export const CONNECTIVES = Object.freeze([
  "而且", "同时", "另外", "与此同时", "不过", "但是", "但", "只是", "还有",
  "再加上", "相比之下", "反过来", "至于", "更明显的是", "更明显",
]);

/** 概览里允许的动作词（四动作 + 沉默）。 */
export const ACTION_WORDS = Object.freeze(["继续", "接着", "换", "换方向", "搜", "搜一下", "停", "先停", "放一放"]);

/** 判据达成状态的人话（不是"达成/不一致"这种内部词）。 */
export const NORMATIVE_TEXT = Object.freeze({
  achieved: "算达成",
  deviated: "没达成",
  unknown: "还判不了",
});

/** 八种判不了的原因 → 一句人话（只解释缺什么，不解释模型）。 */
export const GAP_REASON_TEXT = Object.freeze({
  no_plan: "你还没写下想看的方向",
  no_plan_topics: "你写了目标，但里面没有能对照的方向",
  insufficient_known: "多数视频认不出类别",
  no_budget: "你没写每天想看多久",
  no_horizon_or_criteria: "你没写期限或完成判据",
  no_pace_series: "跨天的节奏数据还不够",
  plan_not_directed: "你的计划里没有具体想找的东西",
  no_exclude: "你没写不想看什么",
  missing_budget_horizon_criteria: "期限、预算、判据还没齐",
  no_criteria: "你没写完成判据",
  low_known: "多数视频认不出类别",
  few_samples: "记录还太少",
  no_gap_signal: "没有明显对不上的地方",
});

/** 策略依据的原因码 → 一句人话（D8/D9 的原因，不新增原因）。 */
export const BASIS_TEXT = Object.freeze({
  on_dir_and_invested: "跟你写的方向一致，而且已经在投入",
  excluded: "它属于你写明不想看的内容",
  budget_over: "今天的时间预算已经用完",
  reopen_after_reject: "刚表示过不想看，又点开了，而且没看多久",
  evidence_thin: "证据还不够",
  D1_direction: "你写下的方向和实际投入不一致",
  D2_volume: "今天的预算和实际用时对不上",
  coverage: "你想看的方向这段时间几乎没出现",
  keywords: "你的计划里有具体想找的东西",
  normative: "按你写的判据",
  no_plan: "你还没写下方向",
  no_ledger: "这一条还没有账本",
  insufficient: "这一条的数据还不够",
});

/** 动作 → 方向建议的动词（headline 必须落在这些词上）。 */
export const ACTION_PHRASE = Object.freeze({
  continue: "可以先接着看",
  switch: "可以先换个方向",
  search: "可以先搜一下",
  close: "这次可以先停下",
});

const DIGIT = /[0-9０-９]/;

export function hasDigit(text) {
  return DIGIT.test(String(text ?? ""));
}

export function hitInternal(text) {
  const t = String(text ?? "");
  return INTERNAL_WORDS.find((w) => t.includes(w)) ?? null;
}

export function hitBanned(text) {
  const t = String(text ?? "");
  return BANNED.find((w) => t.includes(w)) ?? null;
}

export function hasCausal(text) {
  return CAUSAL.test(String(text ?? ""));
}

export function hasPresumptive(text) {
  return PRESUMPTIVE.test(String(text ?? ""));
}

export function hasHedge(text) {
  return HEDGE.test(String(text ?? ""));
}

export function hasConnective(text) {
  const t = String(text ?? "");
  return CONNECTIVES.some((w) => t.includes(w));
}

/** 粗切句：按中文句末标点。只用于"是否 ≥2 句"和连接词检查。 */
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
