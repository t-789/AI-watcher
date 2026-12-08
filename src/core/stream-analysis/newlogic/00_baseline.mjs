// 00_baseline —— 代码级建模的阈值总表（对应 D1–D14 各卡 §3）
//
// 纪律：
//   1. 这里**只有**常量与元信息，没有任何判断逻辑。
//   2. 每条阈值必须带 `kind`（文献 / 沿用冻结值 / 设计决定 / 结构推导）与 `calibrate`（怎么校准）。
//   3. 沿用冻结值的项与 config/stream-analysis/baseline.json VERSION 3 对齐，**不得在代码里改数**；
//      新层阈值标 `tier: "T0"`，未校准前由调用方决定是否 DISABLED。
//   4. 任何"看起来合理"的数字不许进这里；写不出来的就写 null 并标 TODO。

export const BASELINE_MODELS = Object.freeze({
  VERSION: 4, // 提案版：VERSION 3 + 新层阈值分段；未合并进 config
  SOURCE_NOTE: "VERSION 3 冻结值原样沿用；新增项全部为设计决定，待真实分布校准",

  // ---- 沿用冻结值（VERSION 3） ----
  E1_MS: { v: 300, kind: "沿用冻结值", calibrate: "—" },
  VISIBLE_RATIO_MIN: { v: 0.5, kind: "沿用冻结值", calibrate: "—" },
  PLAY_STRONG_MS: { v: 3000, kind: "沿用冻结值", calibrate: "—" },
  N_MIN: { v: 20, kind: "沿用冻结值", calibrate: "—" },
  CAT_KNOWN_MIN: { v: 0.3, kind: "沿用冻结值", calibrate: "—" },
  W_MIN_DAYS: { v: 1, kind: "沿用冻结值", calibrate: "—" },
  BALL_MIN_VISIBLE_MS: { v: 3000, kind: "沿用冻结值", calibrate: "—" },
  ADVICE_COOLDOWN_H: { v: 24, kind: "沿用冻结值", calibrate: "—" },
  ADVICE_PER_SESSION_MAX: { v: 5, kind: "沿用冻结值", calibrate: "—" },
  ADVICE_MIN_GAP_S: { v: 60, kind: "沿用冻结值", calibrate: "—" },

  // ---- D1 事件语义 ----
  E2_MS: { v: 1000, kind: "设计决定", calibrate: "800/1000/1500 下 A4 占比变化 ≤10% 才保留", tier: "T0" },
  IDLE_MS: { v: 5000, kind: "设计决定", calibrate: "沿用采集器 LEAVE_GAP_MS", tier: "T0" },
  SESSION_GAP_MIN: { v: 30, kind: "设计决定（L-79：行业标准被质疑）", calibrate: "15/30/60 下会话数变化 ≤15%", tier: "T0" },

  // ---- D2 账本 ----
  DIRECTION_MIN_ACCEPTS: { v: 2, kind: "设计决定", calibrate: "1/2/3 下 direction 稳定性", tier: "T0" },
  DIRECTION_MIN_SHARE: { v: 0.5, kind: "设计决定", calibrate: "同上", tier: "T0" },
  UNOBSERVED_MAX: { v: 0.4, kind: "设计决定", calibrate: "真实窗口 unobserved 比例", tier: "T0" },

  // ---- D3 计划 ----
  CONF_MIN: { v: 0.25, kind: "设计决定", calibrate: "20 条真实目标文本的冲突判定稳定性", tier: "T0" },

  // ---- D12 条目匹配 ----
  W_PLAN: { v: 0.25, kind: "设计决定", calibrate: "真实目标权重分布", tier: "T0" },
  SHORT_FORM_S: { v: 60, kind: "文献口径（L-86, Google 2024）", calibrate: "—" },
  LONG_FORM_S: { v: 600, kind: "文献口径（L-86, Google 2024）", calibrate: "—" },
  UP_REPEAT_LINE: { v: 3, kind: "设计决定", calibrate: "窗口内 UP 重复分布", tier: "T0" },

  // ---- D5 供给 ----
  S_MIN: { v: 0.05, kind: "设计决定", calibrate: "—", tier: "T0" },
  REP_RUN_MIN: { v: 3, kind: "设计决定", calibrate: "连续段长度分布 P75", tier: "T0" },
  REP_UP_SHARE: { v: 0.2, kind: "设计决定", calibrate: "窗口内 max_up_count 分布", tier: "T0" },
  TEMPO_FAST_S: { v: 180, kind: "设计决定", calibrate: "时长中位数分布", tier: "T0" },
  TEMPO_GAP_S: { v: 20, kind: "设计决定", calibrate: "接受间隔分布", tier: "T0" },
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

  // ---- D4 差距 ----
  DEV_DIR_MIN: { v: 0.3, kind: "设计决定", calibrate: "20 会话的偏差分布，取人眼明显不同的中位数", tier: "T0" },
  VOL_ABS_MIN: { v: 5, kind: "设计决定", calibrate: "同上", tier: "T0" },
  VOL_REL_MIN: { v: 0.2, kind: "设计决定", calibrate: "同上", tier: "T0" },
  DWELL_MIN_RATIO: { v: 0.5, kind: "设计决定", calibrate: "同会话相对比较", tier: "T0" },
  DIR_MIN: { v: 1, kind: "设计决定", calibrate: "定向打开判定", tier: "T0" },
  SAMPLE_MIN: { v: 20, kind: "设计决定（沿用 N_MIN）", calibrate: "—", tier: "T0" },

  // ---- D8 前瞻 ----
  CONTINUE_S: { v: 60, kind: "设计决定", calibrate: "30/60/90 下 continue 比例", tier: "T0" },
  CONTINUE_P: { v: 0.2, kind: "设计决定", calibrate: "同上", tier: "T0" },
  REOPEN_S: { v: 30, kind: "设计决定", calibrate: "重复打开样本", tier: "T0" },

  // ---- D13 采纳 ----
  ADOPT_WINDOW_S: { v: 120, kind: "设计决定", calibrate: "建议→动作延迟分布", tier: "T0" },
  ADOPT_CONTINUE_S: { v: 30, kind: "设计决定", calibrate: "同上", tier: "T0" },
  SESSION_END_S: { v: 300, kind: "设计决定", calibrate: "会话结束判定", tier: "T0" },
  ADOPT_MIN_SAMPLE: { v: 20, kind: "设计决定（沿用 N_MIN）", calibrate: "—", tier: "T0" },

  // ---- D14 场景 ----
  MULTI_RATE: { v: 6, kind: "设计决定", calibrate: "窗口切换频率分布", tier: "T0" },
  DAYPART_BOUNDS: { v: [6, 12, 18], kind: "设计决定", calibrate: "—" },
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
