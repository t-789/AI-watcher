// 标题推断：类目补全的第三层（counter/00 M-11 的 L3）。
// 属 src/core/mine：纯函数；词典由参数传入，不读文件。
//
// 为什么需要它：卡片 DOM 没有分区号，而分区补全要走外部查询（1/s，有额度）。
// 在补全跟上之前，标题是唯一"立刻可得"的类目线索。
// 代价：准确率有限，所以来源标 inferred、置信度低、证据等级 C（只能说数字，不能下判断）。

const isCjk = (s) => /[\u4e00-\u9fff]/.test(s);

/**
 * @param {object} lexicon { classes: { 类别: [词...] }, stopwords: [词...] }
 */
export function createTitleInferencer(lexicon) {
  const classes = lexicon?.classes ?? {};
  // 建 词 → 类别 的索引；同一个词命中多个类别时记为歧义（不给结论）
  const index = new Map();
  for (const [cat, terms] of Object.entries(classes)) {
    for (const raw of terms ?? []) {
      const term = String(raw).trim().toLowerCase();
      if (term.length < 2) continue; // 单字太容易误命中
      if (!index.has(term)) index.set(term, new Set());
      index.get(term).add(cat);
    }
  }
  const terms = [...index.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const maxTerm = terms.length ? terms[0].length : 0;

  /**
   * 从标题猜类别。
   * @param {string} title
   * @returns {{cat_l1: string|null, cat_conf: number, hits: string[]}}
   */
  function infer(title) {
    const text = String(title ?? "").toLowerCase();
    if (!text) return { cat_l1: null, cat_conf: 0, hits: [] };
    const score = new Map();
    const hits = [];
    // 最长优先匹配，避免"游戏解说"既命中"游戏"又命中"解说"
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
            // 中文词权重 1，短英文/拼音词权重 0.5（后者误命中率高）
            const w = isCjk(term) ? 1 : 0.5;
            score.set(cat, (score.get(cat) ?? 0) + w);
            hits.push(term);
          }
        }
        from = at + term.length;
      }
    }
    if (score.size === 0) return { cat_l1: null, cat_conf: 0, hits };
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const [topCat, topScore] = ranked[0];
    const second = ranked[1]?.[1] ?? 0;
    // 平分或领先不明显 → 不猜（宁可未知，也不给错类）
    if (topScore - second < 0.5) return { cat_l1: null, cat_conf: 0, hits };
    if (topScore < 1) return { cat_l1: null, cat_conf: 0, hits };
    const conf = Math.min(0.75, 0.45 + 0.1 * Math.min(3, topScore));
    return { cat_l1: topCat, cat_conf: Number(conf.toFixed(2)), hits };
  }

  return { infer, size: index.size };
}
