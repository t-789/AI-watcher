// 标题 / UP 名推断：类目补全的唯一来源（不调任何平台接口）。
//
// 为什么需要它：卡片 DOM 没有分区号，而查询分区属于项目禁止的平台内部接口。
// 所以类目只能来自"页面上已经显示的文字"：标题 + UP 名（+ 视频页标签）。
//
// 打分规则：
//   · 标题命中一个中文词 +1.0，UP 名命中 +0.5（UP 名是弱证据，只用来越过"打平"）
//   · 长词优先匹配，已匹配的字符不再参与别的词（避免"吃鸡"被拆成"吃"）
//   · UP 名单独命中（0.5）也可以成立，但标题证据（1.0）永远更重：两者冲突时标题赢
//   · 领先第二名不足 0.5 → 不给结论（宁可未知，也不给错类）
//   · 只支持 2 字以上的词（单字误伤太大）

const isCjk = (s) => /[\u4e00-\u9fff]/.test(s);
const WEIGHT_TITLE = 1.0;
const WEIGHT_UP = 0.5;
const MIN_MARGIN = 0.5;
const MIN_SCORE = 0.5;

/**
 * @param {object} lexicon { classes: { 类别: [词...] } }
 */
export function createTitleInferencer(lexicon) {
  const classes = lexicon?.classes ?? {};
  const index = new Map();
  for (const [cat, terms] of Object.entries(classes)) {
    for (const raw of terms ?? []) {
      const term = String(raw).trim().toLowerCase();
      if (term.length < 2) continue;
      if (!index.has(term)) index.set(term, new Set());
      index.get(term).add(cat);
    }
  }
  const terms = [...index.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const maxTerm = terms.length ? terms[0].length : 0;

  /** 在一个字段里做最长优先匹配，把分数累加进 score。 */
  function scoreField(text, weight, score, hits) {
    if (!text) return;
    const consumed = new Array(text.length).fill(false);
    for (const term of terms) {
      if (term.length > maxTerm) continue;
      let from = 0;
      for (;;) {
        const at = text.indexOf(term, from);
        if (at < 0) break;
        let overlap = false;
        for (let i = at; i < at + term.length; i += 1) {
          if (consumed[i]) {
            overlap = true;
            break;
          }
        }
        if (!overlap) {
          for (let i = at; i < at + term.length; i += 1) consumed[i] = true;
          const cats = index.get(term);
          if (cats && cats.size === 1) {
            const [cat] = [...cats];
            // 中文词权重 1，短英文/拼音词权重减半（误命中率高）
            const w = (isCjk(term) ? 1 : 0.5) * weight;
            score.set(cat, (score.get(cat) ?? 0) + w);
            hits.push(term);
          }
        }
        from = at + term.length;
      }
    }
  }

  /**
   * @param {string|{title?:string, upName?:string, tags?:string[]}} input
   * @returns {{cat_l1: string|null, cat_conf: number, hits: string[]}}
   */
  function infer(input) {
    const obj = typeof input === "string" ? { title: input } : input ?? {};
    const title = String(obj.title ?? "").toLowerCase();
    const upName = String(obj.upName ?? "").toLowerCase();
    const tags = Array.isArray(obj.tags) ? obj.tags.join(" ").toLowerCase() : "";
    if (!title && !upName && !tags) return { cat_l1: null, cat_conf: 0, hits: [] };

    const score = new Map();
    const hits = [];
    scoreField(title, WEIGHT_TITLE, score, hits);
    scoreField(upName, WEIGHT_UP, score, hits);
    scoreField(tags, WEIGHT_TITLE, score, hits);

    if (score.size === 0) return { cat_l1: null, cat_conf: 0, hits };
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const [topCat, topScore] = ranked[0];
    const second = ranked[1]?.[1] ?? 0;
    if (topScore - second < MIN_MARGIN) return { cat_l1: null, cat_conf: 0, hits };
    if (topScore < MIN_SCORE) return { cat_l1: null, cat_conf: 0, hits };
    // 置信度：命中越多越可信，但封顶 0.8（推断永远不等于分区号）
    const conf = Math.min(0.8, 0.45 + 0.08 * Math.min(4, topScore));
    return { cat_l1: topCat, cat_conf: Number(conf.toFixed(2)), hits };
  }

  return { infer, size: index.size };
}
