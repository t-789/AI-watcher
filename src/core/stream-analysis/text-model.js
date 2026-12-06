// 标题的二段分类器：字 n-gram 线性打分（静态权重表，运行时零模型）。
//
// 为什么要有这一段：关键词表靠"标题里正好出现某个词"，对梗、口语、系列名、
// 只写作品名的标题完全无能为力。实测真实首页标题里，关键词表能认出的只有三成多，
// 而独立标注者看着同样的两个字能认出八成——差的就是"没见过这个词"。
//
// 这一段的输入和关键词表完全一样（只有标题文字），没有新增采集。
// 权重表由 tools/category-text-train.mjs 离线训练：char 2–3 gram + 拉丁词，
// 多项逻辑回归，训练完把权重写成静态 JSON。运行时不训练、不联网、不调模型，
// 只是把命中的特征权重加起来比大小，结果完全确定。
//
// 判定规则：只在这两段都给出结论时才落类目；低于门槛就返回 null（未知），
// 不硬猜。门槛（margin / 最少命中特征数）随权重表一起冻结在表里。

/** 标题 → 特征。训练与运行必须用同一份实现，所以只写在这里。 */
export function titleFeatures(text) {
  const norm = String(text ?? "").toLowerCase().replace(/[^\u4e00-\u9fffa-z]+/g, " ");
  const feats = [];
  for (const run of norm.match(/[\u4e00-\u9fff]+/g) ?? []) {
    // 1–3 字都取：单字提供兜底信号（"剧""球""车"），2–3 字提供组合信号
    for (let len = 1; len <= 3; len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) feats.push(run.slice(i, i + len));
    }
  }
  for (const word of norm.split(" ")) {
    if (/^[a-z][a-z0-9]{1,15}$/.test(word) && word.length >= 3) feats.push(word);
  }
  return feats;
}

/**
 * UP 名 → 特征，前缀 u: 与标题特征分开。
 * UP 名是弱证据（频道名常带品类：数码、美食、考研），但人名化的频道名会误导，
 * 所以权重表里它的分量完全由数据决定，出现次数少的直接被特征过滤挡掉。
 */
export function upNameFeatures(upName) {
  return titleFeatures(upName).map((f) => "u:" + f);
}

/**
 * @param {object} model {classes, bias, weights, op:{margin_min,min_features,conf}}
 * @param {object} [baseline] 静态基准（可选；给了就用基准里的门槛覆盖表里的 op）
 */
export function createTextModel(model, baseline) {
  const classes = Array.isArray(model?.classes) ? model.classes : [];
  const weights = model?.weights ?? {};
  const bias = model?.bias ?? {};
  const op = {
    marginMin: Number(baseline?.TEXT_MODEL_MARGIN_MIN ?? model?.op?.margin_min ?? 0),
    minFeatures: Number(baseline?.TEXT_MODEL_MIN_FEATURES ?? model?.op?.min_features ?? 1),
    conf: Number(baseline?.TEXT_MODEL_CONF ?? model?.op?.conf ?? 0.4),
  };

  /**
   * @param {{title?:string, upName?:string}} input
   * @returns {{cat_l1:string|null, margin:number, n_feat:number, conf:number}}
   */
  function classify(input = {}) {
    const none = { cat_l1: null, margin: 0, n_feat: 0, conf: 0 };
    if (classes.length === 0) return none;
    const seen = new Set(titleFeatures(input.title));
    if (input.upName) for (const f of upNameFeatures(input.upName)) seen.add(f);
    if (seen.size === 0) return none;
    const score = new Map(classes.map((c) => [c, Number(bias[c] ?? 0)]));
    let hit = 0;
    for (const feat of seen) {
      const per = weights[feat];
      if (!per) continue;
      hit += 1;
      // 表里存成 [类目, 权重] 数对数组（比对象省地方），这里两种写法都认
      if (Array.isArray(per)) {
        for (const pair of per) {
          const [cls, w] = pair;
          if (score.has(cls)) score.set(cls, score.get(cls) + w);
        }
      } else {
        for (const [cls, w] of Object.entries(per)) {
          if (score.has(cls)) score.set(cls, score.get(cls) + w);
        }
      }
    }
    if (hit < op.minFeatures) return { ...none, n_feat: hit };
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const margin = ranked[0][1] - (ranked[1]?.[1] ?? 0);
    if (margin < op.marginMin) return { cat_l1: null, margin, n_feat: hit, conf: 0 };
    return { cat_l1: ranked[0][0], margin, n_feat: hit, conf: op.conf };
  }

  return { classify, classes, op };
}
