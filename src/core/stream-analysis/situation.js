// mine 情形层：把连续指标离散化成有限档位（counter/07 §4 的 16 个维度）。
// 属 src/core/stream-analysis：纯函数。
//
// 为什么要有这一层：句子是"逐维"生成的，一维一档一句话；
// 不做 4^16 的组合枚举，情形标签只用于【空态判断】【互斥裁决】【摘要选故事】。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 样本量档：S0 空 / S1 少量 / S2 够指标 / S3 够结论。 */
export function sampleLevel(n, cfg) {
  const s = cfg?.sample ?? {};
  const s1 = s.s1_max ?? 19;
  const s2 = s.s2_max ?? 99;
  const s3 = s.s3_min ?? 100;
  if (!isNum(n) || n <= 0) return "S0";
  if (n <= s1) return "S1";
  if (n <= s2) return "S2";
  return n >= s3 ? "S3" : "S2";
}

/** 类目已知率档：K0 低 / K1 中 / K2 高。 */
export function knownLevel(rate, cfg) {
  const g = cfg?.gates ?? {};
  const floor = g.known_rate_floor ?? 0.6;
  const high = g.known_rate_high ?? 0.8;
  if (!isNum(rate)) return "K0";
  if (rate < floor) return "K0";
  if (rate < high) return "K1";
  return "K2";
}

/** 类别结构：single / dominant / split / long_tail / unknown。 */
export function catShape(platform, cfg) {
  const st = cfg?.structure ?? {};
  const ranked = platform?.ranked ?? [];
  if (ranked.length === 0) return "unknown";
  const first = ranked[0][1];
  const second = ranked[1]?.[1] ?? 0;
  const two = first + second;
  if (ranked.length === 1) return "single";
  if (first >= (st.cat_dominant ?? 0.5)) return "dominant";
  if (two >= (st.cat_two_sum ?? 0.75)) return "split";
  return "long_tail";
}

/** 熵档：low / mid / high / unknown。 */
export function entropyLevel(entropy, cfg) {
  const st = cfg?.structure ?? {};
  if (!isNum(entropy)) return "unknown";
  if (entropy < (st.entropy_low ?? 0.45)) return "low";
  if (entropy > (st.entropy_high ?? 0.75)) return "high";
  return "mid";
}

/** 重复档：none / light / heavy / unknown。 */
export function repeatLevel(rate, cfg) {
  const st = cfg?.structure ?? {};
  if (!isNum(rate)) return "unknown";
  if (rate < (st.repeat_none ?? 0.05)) return "none";
  if (rate > (st.repeat_high ?? 0.35)) return "heavy";
  return "light";
}

/** 作者档：run（连击明显）/ concentrated（HHI 高）/ spread / unknown。 */
export function authorLevel(platform, cfg) {
  const st = cfg?.structure ?? {};
  if (!platform || !isNum(platform.impCount) || platform.impCount === 0) return "unknown";
  const runMax = platform.authorRunMax ?? 0;
  if (runMax >= (st.author_run_high ?? 5)) return "run";
  if (runMax >= (st.author_run_min ?? 3)) return "run";
  if (isNum(platform.authorHhi) && platform.authorHhi > (st.author_hhi_high ?? 0.4)) return "concentrated";
  return "spread";
}

/** 时效档：new / mix / old / unknown。 */
export function freshnessLevel(platform, cfg) {
  const st = cfg?.structure ?? {};
  if (!platform || !platform.freshKnown) return "unknown";
  const nw = platform.fresh24Share;
  const old = platform.freshOldShare;
  if (isNum(nw) && nw > (st.fresh_share_high ?? 0.7)) return "new";
  if (isNum(old) && old > (st.fresh_share_high ?? 0.7)) return "old";
  return "mix";
}

/** 头部度档：high / low / mid / unknown。 */
export function headLevel(platform, cfg) {
  const st = cfg?.structure ?? {};
  if (!isNum(platform?.headShare)) return "unknown";
  if (platform.headShare > (st.head_high ?? 0.5)) return "high";
  if (platform.headShare < (st.head_low ?? 0.2)) return "low";
  return "mid";
}

/** 停留档：short（大量掠过）/ long（看完多）/ mid / unknown。 */
export function dwellLevel(activity, cfg) {
  const st = cfg?.structure ?? {};
  const skip = activity?.skipRate;
  const complete = activity?.completeRatio;
  if (isNum(skip) && skip > (st.short_ratio_high ?? 0.6)) return "short";
  if (isNum(complete) && complete > (st.complete_ratio_high ?? 0.5)) return "long";
  if (isNum(skip) || isNum(complete)) return "mid";
  return "unknown";
}

/** 转化档：high / low / mid / unknown（打开数 / 曝光数）。 */
export function conversionLevel(activity, cfg) {
  const st = cfg?.structure ?? {};
  const conv = activity?.openRatio;
  if (!isNum(conv)) return "unknown";
  if (conv > (st.conv_high ?? 0.6)) return "high";
  if (conv < (st.conv_low ?? 0.2)) return "low";
  return "mid";
}

/** 会话档：single / multi / unknown。 */
export function sessionLevel(activity) {
  const n = activity?.sessionCount;
  if (!isNum(n) || n === 0) return "unknown";
  return n >= 2 ? "multi" : "single";
}

/**
 * 全量离散化。
 * @param {{activity:object, attention:object, platform:object, cfg:object}} input
 */
export function describeSituation(input) {
  const { activity, attention, platform, cfg } = input;
  const imp = activity?.impCount ?? 0;
  return {
    // 采样与质量
    S: sampleLevel(imp, cfg),
    K: knownLevel(platform?.knownRate, cfg),
    gazeK: knownLevel(attention?.knownRate, cfg),
    // 结构
    cat: catShape(platform, cfg),
    H: entropyLevel(platform?.entropy, cfg),
    rep: repeatLevel(platform?.repeatRate, cfg),
    auth: authorLevel(platform, cfg),
    fresh: freshnessLevel(platform, cfg),
    head: headLevel(platform, cfg),
    dwell: dwellLevel(activity, cfg),
    conv: conversionLevel(activity, cfg),
    sess: sessionLevel(activity),
    shift: activity?.rhythmShift == null ? "unknown" : activity.rhythmShift < 0 ? "faster" : activity.rhythmShift > 0 ? "slower" : "flat",
    ad: platform?.adCount > 0 ? "yes" : "no",
  };
}

/** 空态：一条曝光都没有。 */
export function isEmptySituation(situation) {
  return situation?.S === "S0";
}

/** 几乎全未知：类目已知率过低时，所有依赖类目的句子都要闭嘴。 */
export function isCategoryBlind(situation) {
  return situation?.K === "K0";
}
