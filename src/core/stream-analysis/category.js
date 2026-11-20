// 12 类归并：平台分区号（tid / tid_v2）→ 我们自己的分类尺子。
// 属 src/core/stream-analysis：纯函数；配置通过参数传入，不读文件。
//
// 口径（counter/00 C-6、counter/01 §1.5）：
//   1. 主键是平台稳定的数字 tid；tname 只作回退（实测 view 接口 tname 常为空）。
//   2. 12 类是我们的归并尺子，不是平台的分类；报告必须写这一句。
//   3. 归不到就返回 null（未知），绝不塞 default 冒充"其他类"。

const UNKNOWN = Object.freeze({ cat_l1: null, cat_source: "unknown", cat_conf: 0 });

/**
 * @param {object} cfg  category.json 的内容（classes / default / by_tid / by_tname）
 */
export function createClassifier(cfg) {
  const byTid = new Map();
  for (const [k, v] of Object.entries(cfg.by_tid ?? {})) byTid.set(String(k), v);
  const byTname = new Map();
  for (const [k, v] of Object.entries(cfg.by_tname ?? {})) byTname.set(String(k), v);
  const classes = new Set(cfg.classes ?? []);
  const fallback = cfg.default ?? "其他";

  const valid = (cls) => (cls && (classes.size === 0 || classes.has(cls)) ? cls : null);

  /**
   * 分类一个内容。来源决定证据等级（counter/00 C-7）：
   *   query（平台字段）→ B；tag（页面标签）→ B；inferred（标题推断）→ C。
   * 返回的 cat_source 会存进 items，用于界面上报"类别已知率"。
   */
  function classify(input = {}) {
    const tids = [input.tid_v2, input.tid].filter((v) => v != null && v !== "");
    for (const raw of tids) {
      const hit = valid(byTid.get(String(raw)));
      if (hit) return { cat_l1: hit, cat_source: "query", cat_conf: 0.95 };
    }
    if (input.tname) {
      const hit = valid(byTname.get(String(input.tname)));
      if (hit) return { cat_l1: hit, cat_source: "tag", cat_conf: 0.8 };
    }
    return { ...UNKNOWN };
  }

  /** 标题推断的结果由调用方给出类别，这里只负责标注来源与置信度。 */
  function fromInference(cat, conf = 0.5) {
    const hit = valid(cat);
    if (!hit) return { ...UNKNOWN };
    return { cat_l1: hit, cat_source: "inferred", cat_conf: Math.max(0, Math.min(1, conf)) };
  }

  /** 归不到任何类时落 default 吗？—— 只有显式要求时才落（用于"已知但归并到其他"）。 */
  function explicitOther() {
    return { cat_l1: valid(fallback), cat_source: "tag", cat_conf: 0.5 };
  }

  return { classify, fromInference, explicitOther, classes: [...classes], count: classes.size };
}

/**
 * 类别已知率：分母是"计入统计的曝光条数"，分子是其中能归到 12 类的。
 * 未知类目不是随机的（冷门类更易缺），所以这个比例必须显示出来。
 */
export function knownRate(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) return { known: 0, total: 0, rate: null };
  let known = 0;
  for (const row of list) if (row && row.cat_l1) known += 1;
  return { known, total: list.length, rate: known / list.length };
}
