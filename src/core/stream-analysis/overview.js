// M11 概览三块：建议搜索 / 可以点开看看 / 目标完成度。
//
// 三块各自回答一个问题：该搜什么 / 现成能点开什么 / 离你想要的还差多少。
// 每块都能单独为空，空就不显示，不用"暂无"占位。
//
// 硬约束（counter/建模/纯模型/M11_概览.md §0、§2、§3.0）：
//   · 概览可以使用文本框解析结果生成推荐，但**不解释、不回显、不评价**用户写了什么；
//   · 候选只来自"已经出现过、且没点开"的内容，不引入外部视频；
//   · 完成度**只按选项口径**，不用文本框解析出的类目；
//   · 两个分母同时出现（按时长 / 按条数）。
//
// 纯函数：不读时钟、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function shareOf(dist, cats) {
  if (!dist || !cats?.length) return null;
  let sum = 0;
  for (const c of cats) sum += dist.get(c) ?? 0;
  return sum;
}

function pct(v) {
  if (!isNum(v)) return null;
  return String(Math.round(v * 100));
}

/** 建议搜索：只由 GoalProfile 的 categories / keywords 拼，不生成人名、品牌、标题。 */
function suggestSearch(goal, text, B) {
  if (!goal?.present || !text) return [];
  if (!(isNum(text.influence) && text.influence > 0)) return [];
  const exclude = new Set(text.exclude ?? []);
  const out = [];
  const cats = text.categories ? Object.entries(text.categories).sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0])) : [];
  // influence 低 → 条数减少、退到关键词（M11 §0：不做说明）。
  const weak = text.influence < B.CONF_MIN;
  const limit = weak ? 1 : B.OVERVIEW_SEARCH_MAX;
  for (const [cat] of cats) {
    if (exclude.has(cat)) continue;
    out.push({ kind: "category", label: "多看「" + cat + "」", query: cat });
    if (out.length >= limit) return out;
  }
  for (const kw of text.keywords ?? []) {
    if (exclude.has(kw)) continue;
    if (cats.some(([cat]) => kw.includes(cat) || cat.includes(kw))) continue;
    out.push({ kind: "keyword", label: "搜「" + kw + "」", query: kw });
    if (out.length >= limit) return out;
  }
  return out;
}

/** 可以点开看看：只从"出现过但没点开"的内容里挑；有目标按命中，无目标按来源多样性。 */
function pickCandidates(feats, goal, text, B) {
  const pool = (feats.candidates ?? []).filter((c) => c.bvid && c.title);
  if (pool.length === 0) return [];
  const goalCats = new Set(Object.keys(text?.categories ?? {}));
  const keywords = text?.keywords ?? [];
  const hit = (c) => (c.cat_l1 && goalCats.has(c.cat_l1)) || keywords.some((k) => typeof c.title === "string" && c.title.includes(k));

  const sorted = [...pool].sort((a, b) => {
    if (goal?.present) {
      const ha = hit(a) ? 1 : 0;
      const hb = hit(b) ? 1 : 0;
      if (ha !== hb) return hb - ha;
    } else {
      // 无目标：不同作者优先（避免变成推荐流），不按热度排序。
      const ua = a.up_mid ?? a.up_name ?? "";
      const ub = b.up_mid ?? b.up_name ?? "";
      if (ua !== ub) return String(ua).localeCompare(String(ub));
    }
    if (a.exposures !== b.exposures) return b.exposures - a.exposures;
    return a.bvid < b.bvid ? -1 : a.bvid > b.bvid ? 1 : 0;
  });

  return sorted.slice(0, B.OVERVIEW_CANDIDATE_MAX).map((c) => ({
    bvid: c.bvid,
    title: c.title,
    url: c.url ?? null,
    cat_l1: c.cat_l1 ?? null,
  }));
}

/**
 * 目标完成度（§3.0：只按选项口径）。
 * 返回 null = 不显示（不是"暂无"）。
 */
function progressLine(facts, feats, goal, option, B) {
  if (!goal?.present) return null;
  if (!(feats.quality?.samples >= B.PROGRESS_MIN_SAMPLES)) return null;
  if (!(feats.quality?.known_rate >= B.PROGRESS_MIN_KNOWN)) return null;
  if (isNum(goal.effective_from) && isNum(facts.run?.now)) {
    const days = (facts.run.now - goal.effective_from) / 86400000;
    if (days < B.W_MIN_DAYS) return null;
  }

  const motive = option?.decision?.motive ?? null;
  const uDist = feats.dims?.U?.dist ?? null;
  const pDist = feats.dims?.P?.dist ?? null;

  let cats = null;
  let label = null;
  if (motive === "learn_event") {
    cats = ["资讯"];
    label = "资讯";
  } else if (motive === "skill") {
    cats = ["知识", "科技"];
    label = "知识 + 科技";
  }

  if (cats) {
    const u = shareOf(uDist, cats);
    const p = shareOf(pDist, cats);
    if (!isNum(u) || !isNum(p)) return null;
    return "「" + label + "」占你停留的 " + pct(u) + "%（按时长），占推送的 " + pct(p) + "%（按条数）";
  }

  // C5 少看：只在用户自己设了预算时显示（不引入"健康时长"）。
  const budget = option?.text?.constraints?.daily_minutes ?? null;
  if (option?.decision?.cards?.C5?.state === "applicable" && isNum(budget)) {
    const last = (facts.sessions ?? []).slice(-1)[0];
    if (!last || !isNum(last.start) || !isNum(last.end)) return null;
    const minutes = Math.max(0, Math.round((last.end - last.start) / 60000));
    return "这次打开了 " + String(minutes) + " 分钟，你设的预算是 " + String(Math.round(budget)) + " 分钟";
  }

  // C1 放松 / C4 找特定内容 / C6 只按文本：没有"该达到什么"，不显示。
  return null;
}

/**
 * M11 总装。
 * @param {object} facts
 * @param {object} feats
 * @param {object} goal facts.goal
 * @param {object} option { decision: decideOptions 的结果, text: parseText 的结果 }
 * @param {object} B baseline
 */
export function buildOverview(facts, feats, goal, option, B) {
  const text = option?.text ?? null;
  return {
    module: "M11",
    search: suggestSearch(goal, text, B),
    candidates: pickCandidates(feats, goal, text, B),
    progress: progressLine(facts, feats, goal, option, B),
  };
}
