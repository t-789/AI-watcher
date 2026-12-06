// 静态基准（M0）：判定层唯一的阈值来源。
//
// 纪律（counter/18 §3、M0 §7）：
//   1. 文件由 server 层读取（core 不读文件），本文件只做「校验 + 冻结」；
//   2. 缺任何一个必需键 → 抛错（启动即失败，mine 模块不启用），不静默补默认值；
//   3. 值不是有限数字 / 不在合法区间 → 抛错；
//   4. 通过后 Object.freeze，运行时没有任何代码路径改它。
//
// 纯函数：不读时钟、不读文件、不联网、不写 console。

/** 键 → [最小值, 最大值, 是否必须整数]。缺键即报错，不存在「可选阈值」。 */
const SPEC = Object.freeze({
  N_MIN: [1, 100000, true],
  CAT_KNOWN_MIN: [0, 1, false],
  W_MIN_DAYS: [1, 90, false],
  VISIBLE_RATIO_MIN: [0, 1, false],

  PLAY_NEG_STRONG_MS: [1, 600000, true],
  PLAY_CONFLICT_MS: [1, 600000, true],
  CARD_SHORT_MS: [1, 600000, true],
  FLOOR_MS: [1, 600000, true],
  ATTENTION_MIN: [0, 1, false],
  REL_SHORT: [0, 1, false],
  REL_UNKNOWN_MAX: [0, 1, false],
  K: [2, 50, true],

  ENGAGE_Q: [0.5, 1, false],
  IDLE_Q: [0.5, 1, false],
  COMPLETE_TOLERANCE: [0, 1, false],
  CHAIN_K: [2, 50, true],
  AUTOPLAY_GAP_MS: [0, 600000, true],

  THETA_ALIGN_HI: [0, 1, false],
  THETA_ALIGN_LO: [0, 1, false],

  invest_mult: [1, 100, false],
  short_div: [1, 100, false],
  hit_hi: [0, 1, false],
  hit_lo: [0, 1, false],
  directed_max: [0, 1, false],
  override_min_conf: [0, 1, false],

  THETA_P: [0, 1, false],
  THETA_U: [0, 1, false],
  THETA_T: [0, 1, false],

  TEXT_MAX_CHARS: [1, 100000, true],
  CONF_MIN: [0, 1, false],
  KEYWORD_MAX: [1, 100, true],
  CATEGORY_MAX: [1, 64, true],
  INFLUENCE_FLOOR: [0, 1, false],
  INFLUENCE_FULL: [0, 1, false],

  NARRATIVE_MAX: [1, 20, true],
  BALL_MIN_VISIBLE_MS: [0, 600000, true],
  ADVICE_COOLDOWN_H: [0, 24 * 30, false],
  ADVICE_PER_SESSION_MAX: [1, 100, true],
  ADVICE_MIN_GAP_S: [0, 86400, false],
  ADVICE_REASON_MAX_CHARS: [1, 1000, true],

  OVERVIEW_SEARCH_MAX: [1, 20, true],
  OVERVIEW_CANDIDATE_MAX: [1, 20, true],
  PROGRESS_MIN_SAMPLES: [1, 100000, true],
  PROGRESS_MIN_KNOWN: [0, 1, false],

  // 工程口径常数（M6-G1 窗口、M6-G5 会话切分），与上面一样冻结在这里，
  // 不让代码里出现"30 分钟""7 天"这种散落的魔数。
  WINDOW_DAYS: [1, 365, false],
  SESSION_GAP_MIN: [1, 1440, false],

  // M4-C3 的程序性时长门与 M10 的关键词长度 / 每日分钟上限（A23 从代码字面量搬来）。
  // 这几个门以前只写进 baseline.json 的 constants、却没进这张表，loadBaseline 会把它们丢掉，
  // 运行时 `B.PROC_MIN_SEC` 等是 undefined → C3 恒 content_not_procedural、1 字关键词也能进。
  PROC_MIN_SEC: [1, 86400, true],
  PROC_MAX_SEC: [1, 86400, true],
  KEYWORD_LEN_MIN: [1, 64, true],
  KEYWORD_LEN_MAX: [1, 64, true],
  MINUTES_PER_DAY_MAX: [1, 100000, true],

  // 标题二段分类器（静态权重表，见 src/core/stream-analysis/text-model.js）的判出门槛：
  // 第一名与第二名的分数差不足 MARGIN_MIN、或命中的特征少于 MIN_FEATURES，就当未知，不硬猜。
  TEXT_MODEL_MARGIN_MIN: [0, 1000, false],
  TEXT_MODEL_MIN_FEATURES: [1, 64, true],
  TEXT_MODEL_CONF: [0, 1, false],
});

export const BASELINE_KEYS = Object.freeze(Object.keys(SPEC));

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * 校验并冻结基准。
 * @param {object} raw 已解析的 baseline.json
 * @param {object} [opts] { allowMissing:true 用于自验打印缺键，不用于运行 }
 * @returns {Readonly<object>} 扁平对象：所有常量 + VERSION
 */
export function loadBaseline(raw, opts = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("baseline.json 不是对象");
  }
  const src = raw.constants && typeof raw.constants === "object" ? raw.constants : raw;
  const version = isNum(raw.VERSION) ? raw.VERSION : isNum(src.VERSION) ? src.VERSION : null;
  if (!isNum(version) || version < 1) throw new Error("baseline.json 缺 VERSION（必须是 ≥1 的数字）");

  const missing = [];
  const bad = [];
  const out = {};
  for (const [key, [lo, hi, int]] of Object.entries(SPEC)) {
    const v = src[key];
    if (v === undefined) {
      missing.push(key);
      continue;
    }
    if (!isNum(v)) {
      bad.push(key + " 不是有限数字（" + JSON.stringify(v) + "）");
      continue;
    }
    if (int && !Number.isInteger(v)) {
      bad.push(key + " 必须是整数（" + v + "）");
      continue;
    }
    if (v < lo || v > hi) {
      bad.push(key + " 超出区间 [" + lo + ", " + hi + "]（" + v + "）");
      continue;
    }
    out[key] = v;
  }

  if (missing.length && !opts.allowMissing) {
    throw new Error("baseline.json 缺必需键：" + missing.join(", "));
  }
  if (bad.length) throw new Error("baseline.json 取值非法：" + bad.join("；"));

  // 语义约束：单独看每个值都合法，但组合起来矛盾时必须报错，不许带着矛盾跑。
  const cross = [];
  if (out.THETA_ALIGN_LO > out.THETA_ALIGN_HI) cross.push("THETA_ALIGN_LO > THETA_ALIGN_HI");
  if (out.hit_lo > out.hit_hi) cross.push("hit_lo > hit_hi");
  if (out.INFLUENCE_FLOOR > out.INFLUENCE_FULL) cross.push("INFLUENCE_FLOOR > INFLUENCE_FULL");
  if (out.PLAY_NEG_STRONG_MS > out.PLAY_CONFLICT_MS) cross.push("PLAY_NEG_STRONG_MS > PLAY_CONFLICT_MS");
  if (out.PROC_MIN_SEC > out.PROC_MAX_SEC) cross.push("PROC_MIN_SEC > PROC_MAX_SEC");
  if (out.KEYWORD_LEN_MIN > out.KEYWORD_LEN_MAX) cross.push("KEYWORD_LEN_MIN > KEYWORD_LEN_MAX");
  if (cross.length) throw new Error("baseline.json 自相矛盾：" + cross.join("；"));

  return Object.freeze({ ...out, VERSION: version });
}

/** 自验/诊断用：只回报问题，不抛错。 */
export function checkBaseline(raw) {
  try {
    loadBaseline(raw);
    return [];
  } catch (e) {
    return [String(e && e.message ? e.message : e)];
  }
}
