// M10 文本框解析：把用户写的话变成 GoalProfile（含 influence）。
//
// 两条 2026-12-05 的修正（counter/建模/纯模型/M10_文本框解析.md §0）：
//   1. **不存在"没看懂"**：解析不确定时只是 `influence` 变小，不告诉用户"没听懂"；
//   2. **不存在任何直接回应文本的文字**：本文件不产出 echo、不产出 unparsed 文案、不产出句子。
//
// 输出只有结构：categories / keywords / exclude / horizon / constraints / mode / influence。
// 文本只影响两处：概览的推荐（搜索建议与候选排序）与球的命中判定（无文字）。
//
// 纯函数：不读时钟、不联网、不写 console。

import { GOAL_KEYWORDS } from "../../constants.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** 主模块 10 主题 → 浏览分析 12 类目（与 core/stream-analysis/index.js 的 GOAL_TOPIC_MAP 同表）。 */
const TOPIC_TO_CAT = Object.freeze({
  tech: "科技",
  science: "知识",
  study: "知识",
  game: "游戏",
  anime: "动画",
  film_tv: "影视",
  music: "音乐",
  life: "生活",
  sports: "体育",
  news: "资讯",
});

const NEGATION_RE = /(?:不想|不要|别看|不看|除了|讨厌|少看|别再|避免)\s*([^\s，。；、,.!?！？]{1,12})/g;
const BUDGET_RE = /(?:每天|每日|每周|一天|一周)\s*(\d{1,3})\s*(分钟|小时)/g;
const HORIZON_RES = [
  { re: /这周|本周|这个星期/, days: 7 },
  { re: /这月|本月|这个月/, days: 30 },
  { re: /期末前|考试前/, days: 30 },
  { re: /到\s*(\d{1,2})\s*月/, days: 30 },
];
const DIRECTED_RE = /找|搜|想要某个具体|查一下|查找/;
const EXPLORE_RE = /随便|逛逛|随便看看|随意/;
const STOPWORDS = new Set([
  "想看", "想看点什么", "看点什么", "一点", "一些", "东西", "内容", "视频", "最近", "自己",
  "就是", "然后", "可以", "什么", "怎么", "这个", "那个", "一下", "有点", "比较", "非常",
  "希望", "觉得", "感觉", "现在", "平时", "已经", "还是", "但是", "因为", "所以", "或者",
]);

const clean = (s) => String(s ?? "").replace(/[\s\u3000]+/g, "");

/** 步骤 1：否定结构 → exclude（"不想看鬼畜"里的"鬼畜"）。 */
function matchNegation(raw) {
  const out = [];
  for (const m of raw.matchAll(NEGATION_RE)) {
    const word = clean(m[1]).slice(0, 12);
    if (word && !out.includes(word)) out.push(word);
  }
  return out;
}

/** 步骤 2：类目命中（10 主题的近义词表 → 12 类目），按命中主题数加权。 */
function matchCategories(raw) {
  const lower = raw.toLowerCase();
  const acc = new Map();
  let matchedChars = 0;
  for (const [topic, words] of Object.entries(GOAL_KEYWORDS)) {
    const cat = TOPIC_TO_CAT[topic];
    if (!cat) continue;
    let hit = 0;
    for (const w of words) {
      if (w && lower.includes(String(w).toLowerCase())) {
        hit += 1;
        matchedChars += String(w).length;
      }
    }
    if (hit > 0) acc.set(cat, (acc.get(cat) ?? 0) + hit);
  }
  if (acc.size === 0) return { categories: null, matchedChars: 0, groups: 0 };
  // 归一后按权重降序取前 CATEGORY_MAX 个（M0：与主模块 GOAL_TOPIC_LIMIT=4 一致）。
  const total = [...acc.values()].reduce((a, b) => a + b, 0);
  const ranked = [...acc.entries()]
    .map(([cat, w]) => [cat, w / total])
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  return { categories: ranked, matchedChars, groups: acc.size };
}

/** 步骤 3：关键词（原文里真实出现的词，长度 ≥2、非停用词、不重复）。 */
function extractKeywords(raw, max, B) {
  const out = [];
  const seen = new Set();
  for (const chunk of raw.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/)) {
    const w = clean(chunk);
    if (w.length < (B.KEYWORD_LEN_MIN) || w.length > (B.KEYWORD_LEN_MAX)) continue;
    if (STOPWORDS.has(w)) continue;
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/** 步骤 4：时间预算（只认"每天/每周 + 数字 + 分钟/小时"）。 */
function matchBudget(raw, B) {
  for (const m of raw.matchAll(BUDGET_RE)) {
    const n = Number(m[1]);
    if (!isNum(n) || n <= 0 || n > B.MINUTES_PER_DAY_MAX) continue;
    const minutes = m[2] === "小时" ? n * 60 : n;
    const weekly = /每周|一周/.test(m[0]);
    return { daily_minutes: weekly ? round4(minutes / 7) : minutes };
  }
  return null;
}

/** 步骤 5：期限（只认写死的那几种说法，不做语义推断）。 */
function matchHorizon(raw) {
  for (const { re, days } of HORIZON_RES) if (re.test(raw)) return { days };
  return null;
}

/** 步骤 6：模式（"找/搜" → directed；"随便/逛逛" → exploratory；默认 exploratory）。 */
function matchMode(raw, option) {
  if (option === "C4") return "directed";
  if (option === "C6") {
    if (EXPLORE_RE.test(raw)) return "exploratory";
    if (DIRECTED_RE.test(raw)) return "directed";
    return "exploratory";
  }
  if (EXPLORE_RE.test(raw)) return "exploratory";
  if (DIRECTED_RE.test(raw)) return "directed";
  return "exploratory";
}

/**
 * 解析目标文本。
 * @param {string|null} text 用户原文
 * @param {string|null} option 当前选项（C1–C6，可空）
 * @param {object} B baseline
 */
export function parseText(text, option, B) {
  const empty = { module: "M10", categories: null, keywords: [], exclude: [], horizon: null, constraints: null, mode: "exploratory", influence: 0, conf: 0, partial: false, truncated: false, empty: true };
  if (typeof text !== "string" || !text.trim()) return empty;

  const MAX = B.TEXT_MAX_CHARS;
  const truncated = text.length > MAX;
  const raw = truncated ? text.slice(0, MAX) : text;

  const exclude = matchNegation(raw);
  const catRes = matchCategories(raw);
  const keywords = extractKeywords(raw, B.KEYWORD_MAX, B);
  const constraints = matchBudget(raw, B);
  const horizon = matchHorizon(raw);
  const mode = matchMode(raw, option);

  // 置信度（M10 §3）：类目覆盖率 0.5 + 关键词命中归一 0.3 + (1 − 未解析字符占比) 0.2。
  // 覆盖率 = 命中主题组数 / 2（命中两类算满）；关键词归一 = 命中数 / 3。
  const categoryCoverage = Math.min(1, catRes.groups / 2);
  const keywordNorm = Math.min(1, keywords.length / 3);
  const total = clean(raw.replace(/[，。；、,.!?！？:：;；"'“”（）()]/g, "")).length || 1;
  const leftoverRatio = Math.max(0, Math.min(1, 1 - catRes.matchedChars / total));
  const conf = round4(0.5 * categoryCoverage + 0.3 * keywordNorm + 0.2 * (1 - leftoverRatio));

  // 类目只在置信度达标时生效（M10 §3）；不达标只用原文里真实出现过的关键词。
  const categories = conf >= B.CONF_MIN && catRes.categories ? catRes.categories.slice(0, B.CATEGORY_MAX) : null;

  // influence（M10 §0）：把置信度折算成 0–1 的"影响力度"，低于地板等价于不起作用。
  const span = B.INFLUENCE_FULL - B.INFLUENCE_FLOOR;
  const influence = span > 0 ? round4(Math.max(0, Math.min(1, (conf - B.INFLUENCE_FLOOR) / span))) : 0;

  return {
    module: "M10",
    categories: categories ? Object.fromEntries(categories.map(([c, w]) => [c, round4(w)])) : null,
    keywords,
    exclude,
    horizon,
    constraints,
    mode,
    influence,
    // conf 只给 C6 的 override 闸门用，不进任何用户可见字段。
    conf,
    // "解析出了点什么"——不是"没听懂"的替代文案，只用来判 C6 是否退化到 C4。
    partial: !!categories || keywords.length > 0 || exclude.length > 0,
    truncated,
    empty: false,
  };
}
