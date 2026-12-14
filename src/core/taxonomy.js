// taxonomy —— 全项目唯一的分类口径表（2026-12-12 统一）
//
// 背景：之前有两套分类——主画像的 10 个主题（tech/science/…）和浏览分析的 13 个类目
// （动画/游戏/知识/…/其他）。两套各自演进，导致同一个视频在不同功能里"叫法不同"。
//
// 现在的口径：
//   · **规范类目（CATEGORIES）**：13 个中文类目，唯一真源，等于 `config/stream-analysis/category.json`
//     的 `classes`（taxonomy_version 3，经过标题权重与 margin 调参、识别成功率最高的那一版）。
//   · **主题（THEMES）**：主画像 / 悬浮球用的 10 个英文 id，是类目的**投影**，只为兼容既有接口与界面。
//     投影规则写死在 CATEGORY_TO_THEME 里；`其他` 类目不投影（它等于"认不出"）。
//
// 纪律：
//   1. 新增/改名类目只改这里 + `config/stream-analysis/category.json`，并由 `probe-taxonomy` 对账；
//   2. 任何模块不得再写第二份类目表（`models/text.js` 里的 TOPIC_TO_CAT 已删；该文件本身也在
//      2026-12-12「输入减法」中整块删除，见 `counter/建模/19_输入减法台账.md`）；
//   3. 主题只是投影，不许反向把主题当分类结论。

/** 主画像的 10 个主题（英文 id，接口与前端固定用这 10 个）。中文名在 `constants.TOPIC_LABELS`。 */
export const THEMES = Object.freeze(["tech", "science", "game", "anime", "film_tv", "music", "study", "life", "sports", "news"]);

/** 规范类目（13 个，含"其他"）。顺序与 `config/stream-analysis/category.json` 的 classes 一致。 */
export const CATEGORIES = Object.freeze([
  "动画", "游戏", "知识", "科技", "生活", "美食", "影视", "音乐", "舞蹈", "时尚", "资讯", "体育", "其他",
]);

/** 认不出类目时的默认值（与 config 的 default 一致）。 */
export const CATEGORY_DEFAULT = "其他";

/**
 * 类目 → 主题（投影）。`其他` 不投影（null）。
 * 依据是**语义归属**，不是加权平均：知识类同时属于"科普"和"学习"两个主题，
 * 投影时两边各算一半（见 THEME_SPLIT），避免把知识全部算成 science 或全部算成 study。
 */
export const CATEGORY_TO_THEME = Object.freeze({
  动画: "anime",
  游戏: "game",
  知识: "science", // 与"学习"共享，见 THEME_SPLIT
  科技: "tech",
  生活: "life",
  美食: "life",
  影视: "film_tv",
  音乐: "music",
  舞蹈: "music",
  时尚: "life",
  资讯: "news",
  体育: "sports",
  其他: null,
});

/** 需要按比例分摊到多个主题的类目：{ 类目: { 主题: 权重 } }。没列出的按 1.0 给 CATEGORY_TO_THEME。 */
export const THEME_SPLIT = Object.freeze({
  知识: { science: 0.5, study: 0.5 },
});

/** 主题 → 类目（反向，来自投影表）。 */
export function categoriesOfTheme(theme) {
  return CATEGORIES.filter((cat) => {
    const split = THEME_SPLIT[cat];
    if (split) return split[theme] != null;
    return CATEGORY_TO_THEME[cat] === theme;
  });
}

/** 类目 → 主题权重（未列出的一律 1.0；`其他` 返回空对象）。 */
export function themeWeightsOf(category) {
  const split = THEME_SPLIT[category];
  if (split) return { ...split };
  const theme = CATEGORY_TO_THEME[category];
  return theme ? { [theme]: 1 } : {};
}

/** 把一组类目计数投影成主题计数（主画像分布用）。 */
export function projectToThemes(counts) {
  const out = new Map();
  for (const [category, n] of counts ?? []) {
    for (const [theme, w] of Object.entries(themeWeightsOf(category))) {
      out.set(theme, (out.get(theme) ?? 0) + Number(n) * Number(w));
    }
  }
  return out;
}

export const isCategory = (x) => typeof x === "string" && CATEGORIES.includes(x);
export const isTheme = (x) => typeof x === "string" && THEMES.includes(x);
