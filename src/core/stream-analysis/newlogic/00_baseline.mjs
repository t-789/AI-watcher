// 00_baseline —— 代码级建模的阈值总表（对应 D1–D14 各卡 §3；D13 已于 2026-12-11 撤销）
//
// 纪律：
//   1. 这里**只有**常量与元信息，没有任何判断逻辑。
//   2. 每条阈值必须带 `kind`（文献 / 沿用冻结值 / 设计决定 / 结构推导）与 `calibrate`（怎么校准）。
//   3. 沿用冻结值的项与 config/stream-analysis/baseline.json VERSION 3 对齐，**不得在代码里改数**；
//      新层阈值标 `tier: "T0"`，未校准前由调用方决定是否 DISABLED。
//   4. 任何"看起来合理"的数字不许进这里；写不出来的就写 null 并标 TODO。
//
// 2026-12-12（输入减法）：删掉 26 条不再有调用方的阈值（D3 计划 / D12 条目匹配 / D4 差距 /
// D8 前瞻 四节整节清空，外加 UNOBSERVED_MAX、S_MIN、TEMPO_GAP_S、FLOW_DIRECTED_MIN、
// APPROACH_DELTA、LOOSEN_DELTA 与 5 条冻结值镜像）。留着一张"没人用的阈值表"会让下一个人
// 以为这些判据还在跑。台账：counter/建模/19_输入减法台账.md。

export const BASELINE_MODELS = Object.freeze({
  VERSION: 4, // 提案版：VERSION 3 + 新层阈值分段；未合并进 config
  SOURCE_NOTE: "VERSION 3 冻结值原样沿用；新增项全部为设计决定，待真实分布校准",

  // ---- 沿用冻结值（VERSION 3） ----
  E1_MS: { v: 300, kind: "沿用冻结值", calibrate: "—" },
  VISIBLE_RATIO_MIN: { v: 0.5, kind: "沿用冻结值", calibrate: "—" },
  PLAY_STRONG_MS: { v: 3000, kind: "沿用冻结值", calibrate: "—" },
  N_MIN: { v: 20, kind: "沿用冻结值", calibrate: "—" },

  // ---- D1 事件语义 ----
  E2_MS: { v: 1000, kind: "设计决定", calibrate: "800/1000/1500 下 A4 占比变化 ≤10% 才保留", tier: "T0" },
  IDLE_MS: { v: 5000, kind: "设计决定", calibrate: "沿用采集器 LEAVE_GAP_MS", tier: "T0" },
  SESSION_GAP_MIN: { v: 30, kind: "设计决定（L-79：行业标准被质疑）", calibrate: "15/30/60 下会话数变化 ≤15%", tier: "T0" },

  // ---- D2 账本 ----
  DIRECTION_MIN_ACCEPTS: { v: 2, kind: "设计决定", calibrate: "1/2/3 下 direction 稳定性", tier: "T0" },
  DIRECTION_MIN_SHARE: { v: 0.5, kind: "设计决定", calibrate: "同上", tier: "T0" },

  // ---- D5 供给 ----
  REP_RUN_MIN: { v: 3, kind: "设计决定", calibrate: "连续段长度分布 P75", tier: "T0" },
  REP_UP_SHARE: { v: 0.2, kind: "设计决定", calibrate: "窗口内 max_up_count 分布", tier: "T0" },
  TEMPO_FAST_S: { v: 180, kind: "设计决定", calibrate: "时长中位数分布", tier: "T0" },
  TEMPO_SLOW_S: { v: 600, kind: "设计决定", calibrate: "同上", tier: "T0" },
  TIER_MAX: { v: 0.8, kind: "设计决定", calibrate: "上下文占比分布", tier: "T0" },

  // ---- D11 形态 ----
  FAST_VIS_MS: { v: 3000, kind: "设计决定", calibrate: "会话内中位停留 P25", tier: "T0" },
  FAST_ACC: { v: 0.15, kind: "设计决定", calibrate: "接受率分布", tier: "T0" },
  DEEP_PLAY_S: { v: 60, kind: "设计决定", calibrate: "播放时长分布", tier: "T0" },
  DONE_MIN: { v: 0.6, kind: "设计决定", calibrate: "完成比例分布 + 人工抽检", tier: "T0" },
  CONC_RICH: { v: 0.25, kind: "设计决定", calibrate: "真实窗口 richness", tier: "T0" },
  CONC_ENT: { v: 0.5, kind: "设计决定", calibrate: "归一化熵分布", tier: "T0" },
  SPREAD_RICH: { v: 0.5, kind: "设计决定", calibrate: "同上", tier: "T0" },
  ACCEL_RATIO: { v: 0.6, kind: "设计决定", calibrate: "前后段比值分布", tier: "T0" },
  FOLLOW_RATIO: { v: 0.9, kind: "设计决定", calibrate: "推荐位占比分布", tier: "T0" },

  // ---- D13 采纳：已移除（2026-12-11，建议改为开环，不统计是否被采纳） ----

  // ---- S 系列（2026-12-12，平台线与合成线；对应 D15 / S1–S7 / J 卡）----
  // 纪律同前：这里只有数与依据，没有逻辑；全部 T0，校准方法写在 calibrate。
  CMP_WINDOW_DAYS: { v: 7, kind: "沿用（WINDOW_DAYS）", calibrate: "—", tier: "T0" },
  CMP_N_MIN: { v: 20, kind: "沿用（N_MIN）", calibrate: "—", tier: "T0" },
  CMP_KNOWN_MIN: { v: 0.6, kind: "设计决定", calibrate: "真实窗口的类目/作者/播放量已知率", tier: "T0" },
  CMP_SIZE_TOL: { v: 0.4, kind: "设计决定", calibrate: "两窗条数差异分布 P75", tier: "T0" },
  CMP_WINDOW_OVERLAP_MAX: { v: 0.5, kind: "设计决定", calibrate: "两窗 Jaccard 分布（同一批条目被重复计入）", tier: "T0" },
  NEFF_ABS_DROP: { v: 0.5, kind: "设计决定（S1）", calibrate: "N_eff 日间波动 P75 作噪声上限", tier: "T0" },
  NEFF_REL_DROP: { v: 0.15, kind: "设计决定（S1）", calibrate: "同上，门槛取噪声两倍", tier: "T0" },
  UP_HHI_MIN: { v: 0.4, kind: "沿用 E8 规格", calibrate: "真实 HHI_up 分布 P75", tier: "T0" },
  UP_TOP1_MIN: { v: 0.3, kind: "沿用 E8 规格", calibrate: "同上", tier: "T0" },
  UP_KNOWN_MIN: { v: 0.6, kind: "设计决定", calibrate: "作者字段缺失率实测", tier: "T0" },
  HEAT_RATIO_MIN: { v: 1.5, kind: "设计决定（S3）", calibrate: "theta 分布 P75；做 1.25/1.5/2.0 灵敏度", tier: "T0" },
  HEAT_AGE_DIFF_DAYS: { v: 30, kind: "设计决定（S3）", calibrate: "发布时长与播放量的相关曲线", tier: "T0" },
  ACC_MIN: { v: 5, kind: "设计决定（S3/S6）", calibrate: "接受样本量对中位数稳定性的影响", tier: "T0" },
  EXPLORE_NEW_CATS: { v: 2, kind: "设计决定（S4）", calibrate: "新类目数分布", tier: "T0" },
  EXPLORE_SHARE_MIN: { v: 0.15, kind: "设计决定（S4）", calibrate: "同上；做 0.10/0.15/0.25 灵敏度", tier: "T0" },
  EXPLORE_REF_DAYS: { v: 7, kind: "设计决定（S4）", calibrate: "7/14/30 下新的稳定性", tier: "T0" },
  PERSIST_RUN_DAYS: { v: 3, kind: "沿用 E17（连续 ≥3 天）", calibrate: "真实 runLen 分布 P75", tier: "T0" },
  PERSIST_DAY_N_MIN: { v: 10, kind: "设计决定（S5）", calibrate: "日供给条数分布 P25", tier: "T0" },
  PERSIST_TOP_SHARE_MIN: { v: 0.5, kind: "设计决定（S5）", calibrate: "日首位占比分布", tier: "T0" },
  MATCH_OVERLAP_MIN: { v: 0.5, kind: "设计决定（S6）", calibrate: "overlap 分布 P75；做 0.4/0.5/0.6 灵敏度", tier: "T0" },
  MATCH_JACCARD_MIN: { v: 0.6, kind: "设计决定（S6）", calibrate: "同上；L-93 只给可算，不给值", tier: "T0" },
  MATCH_NEFF_MIN: { v: 2, kind: "设计决定（S6 退化 guard）", calibrate: "退化窗占比", tier: "T0" },
  FLOW_FEED_SHARE: { v: 0.9, kind: "设计决定（J1，沿用 F6 口径）", calibrate: "feed_share 分布 P75", tier: "T0" },
  NARROW_CATS_MIN: { v: 1, kind: "设计决定（C28 构成变窄）", calibrate: "被接受条目的类目数窗间波动", tier: "T0" },

  // ---- D14 场景 ----
  MULTI_RATE: { v: 6, kind: "设计决定", calibrate: "窗口切换频率分布", tier: "T0" },
  DAYPART_BOUNDS: { v: [6, 12, 18], kind: "设计决定", calibrate: "—" },

  // ---- M12/M13 意图形态（2026-12-12 新增；全部 T0）----
  // 判据见 counter/建模/纯模型/M12_意图形态.md，判定形状见 M13。
  INTENT_EVENT_RECENCY_DAYS: { v: 2, kind: "设计决定（沿用 M4 options.event_recency_h=48h）", calibrate: "事件类内容的「发生→观看」时差分布取 P75；若 P75>2 天则改为 P75", tier: "T0" },
  INTENT_SKILL_DROP: { v: 1.0, kind: "设计决定", calibrate: "真实 complete_ratio 分布，确认「程序性内容完成率 < 全部内容完成率×本倍数」不会把大半用户判成落差", tier: "T0" },
  INTENT_TREND_TOL: { v: 0.15, kind: "设计决定", calibrate: "同一用户相邻两窗 used_min 波动分布取 P75 作噪声上限；P75>0.15 则改用 P75", tier: "T0" },
  INTENT_CONTROL_CV: { v: 0.3, kind: "设计决定（control 弱代理，未启用）", calibrate: "真实会话长度分布 CV 的 P25；未校准前只作依据区事实，不作判据", tier: "T0" },
  INTENT_ATTR_PER_SIDE: { v: 2, kind: "设计决定（M14 §4.3）", calibrate: "超过 2 条会让表述层变成清单（清单式堆叠会被校验判废）", tier: "T0" },

  // ---- D6 一致性（2026-12-12 关闭，等校准；见 DR-N14）----
  // 按 M6 §4.3 原文：swing := 30 天内 version 增量 ≥ k，k 由真实变更分布 P90 校准；未校准前必须 disabled。
  INTENT_SWING_K: { v: 2, kind: "设计决定（未校准 → D6 当前恒 unknown）", calibrate: "真实目标变更分布的 P90", tier: "T0" },
  INTENT_SWING_DAYS: { v: 30, kind: "设计决定（未校准）", calibrate: "同上", tier: "T0" },
});

/** 取数值（元信息留在表里，调用方只拿数字）。 */
export function th(name) {
  const row = BASELINE_MODELS[name];
  if (!row) throw new Error("未知阈值: " + name);
  return row.v;
}

/** 未校准项清单（用于界面 DISABLED 判定与审计）。 */
export function uncalibrated() {
  return Object.entries(BASELINE_MODELS)
    .filter(([, v]) => v && v.tier === "T0")
    .map(([k]) => k);
}
