// stages —— 表述层四步结构（2026-12-12 定稿 12/13 号文件）
//
// 为什么单独一个模块：四步（①你实际做的 ②平台那边 ③对照 ④结论）不是"再拼几句话"，
// 它要**先从事实里选出主类型**，再给每一段定死"这段只能说什么"。把这些判断塞回 facts.js
// 会让那个文件继续膨胀（已经 500+ 行，管着 20 条结论的命题与数字）。
//
// 三条纪律：
//   · 纯函数：不读 I/O、不读时钟、不碰模型；
//   · 每一段的事实都带 `from`（字段路径），校验器据此判"机制三环节有没有依据"；
//   · 主类型互斥：对不上 > 可选项 > 空点 > 消失（用户自己越看不出来，优先级越高）。

/** 主类型优先级（数组顺序即优先级）。`aligned` 不是主类型，是"没有问题"的收口。 */
export const MAIN_TYPES = Object.freeze(["mismatch", "optional", "skim", "vanish"]);
export const TYPE_LABEL = Object.freeze({
  mismatch: "对不上", optional: "可选项", skim: "空点", vanish: "消失", aligned: "对上了", none: "无可说",
});

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
/** 阈值全部是 T0（未校准），集中在这里，便于以后一次校准。 */
const T = Object.freeze({
  UNOPENED_MIN: 3,      // 某类出现过至少几条才算"你真的可以点"
  UNOPENED_TOP: 4,      // 最多列几类
  SKIM_COMPLETE: 0.34,  // 看到底的比例低于它 → 空点
  SKIM_DWELL_S: 5,      // 中位播放时长低于它 → 点开就划走（不是卡片曝光时长；卡片可见用 med_dwell_s）
  REP_RUN_MIN: 3,       // 连续同类至少几条才当成"连着好几条"
  OLD_DAYS: 90,         // 中位发布时长超过它 → 偏旧
  SHORT_S: 180,         // 中位时长低于它 → 每条都很短
  FEED_SHARE: 0.8,      // 点开里来自推荐位的比例
});

/** 从模型层输出里取某条结论的 value（facts.js 已经把 value 变成 stats 文本，结构信息只留在这里）。 */
function valueOf(models, id) {
  const lists = [models?.claims, models?.platform, models?.combined, models?.trends, models?.trend, models?.forms];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    const hit = list.find((c) => c && c.id === id);
    if (hit && hit.value && typeof hit.value === "object") return hit.value;
  }
  return null;
}

/* ---------------- ① 基础事实（每份都在） ---------------- */

/** 这一层不加判断、不算结论，只放原值。四步的"依据"都从这里取。 */
export function baseOf(facts) {
  const b = facts?.behavior ?? {};
  const w = facts?.window ?? {};
  const sp = facts?.supply ?? {};
  const t = facts?.trend ?? {};
  return {
    window: { exposures: w.exposures ?? null, sessions: w.sessions ?? null, span_days: w.span_days ?? null, unknown_rate: w.unknown_rate ?? null },
    opens: { accepted: b.accepted ?? null, completed: b.completed ?? null, complete_ratio: b.complete_ratio ?? null },
    sources: { searches: b.searches ?? null, directed_opens: b.directed_opens ?? null, feed_share: b.feed_share ?? null },
    time: { used_min: b.used_min ?? null, med_dwell_s: b.med_dwell_s ?? null, med_play_s: b.med_play_s ?? null },
    supply: {
      rep_run: sp.rep_run ?? null, cat_count: sp.cat_count ?? null,
      accepted_age_days_median: b.accepted_age_days_median ?? null,
      // 一场里看多少条：判断"下一条一直就在下面"的依据（曝光连续、不用重新进入）。
      // 2026-12-13：原来这一环只能靠"同类重复"顶，写不出"它一直能给下一条"——而那是用户
      // 定的基准句里的一环（voice-gold.json）。这一格补的就是它。
      per_session: isNum(w.exposures) && isNum(w.sessions) && w.sessions > 0
        ? Math.round((w.exposures / w.sessions) * 10) / 10 : null,
    },
    trend: {
      used_min_now: t.used_min_now ?? null, used_min_prev: t.used_min_prev ?? null,
      accepted_now: t.accepted_now ?? null, accepted_prev: t.accepted_prev ?? null,
      sessions_now: t.sessions_now ?? null, sessions_prev: t.sessions_prev ?? null,
    },
  };
}

/** 出现过、但一条都没点开的类目。"你还有别的选项"这句话的全部依据。
 *  2026-12-13（消失型为什么一直是 0 份的根因）：
 *  `supply.cats` 是整个观察窗口的合计，所以"上一段有、这一段没了"的类目**也**会落进候选，
 *  于是每一份消失型都被判成可选项（"它推过、你没点"），vanish 永远轮不到。
 *  语义上这两件事必须分开：**没碰过的选项，前提是它现在还在桌上**。
 *  所以这里把"已经消失了的那几类"排除掉——它们的说法归 vanish。 */
export function unopenedOf(facts, lost = []) {
  const gone = new Set(Array.isArray(lost) ? lost : []);
  const cats = Array.isArray(facts?.supply?.cats) ? facts.supply.cats : [];
  const opened = new Set((facts?.behavior?.accepted_cats ?? []).map((x) => x.cat));
  return cats
    .filter((c) => c && typeof c.cat === "string" && !opened.has(c.cat) && !gone.has(c.cat) && isNum(c.n) && c.n >= T.UNOPENED_MIN)
    .sort((a, b) => b.n - a.n)
    .slice(0, T.UNOPENED_TOP)
    .map((c) => ({ cat: c.cat, n: c.n }));
}

/* ---------------- ② 主类型互斥 ---------------- */

/**
 * 同一份数据会同时命中多个类型（M01 同时是空点 + 对不上 + 可选项）。
 * 规则：只选一个主类型，其余降为证据——用户记不住两个结论。
 */
export function mainTypeOf({ facts, d9, claims = [], unopened = [], lost = [] }) {
  const has = (id) => claims.some((c) => c.id === id);
  const b = facts?.behavior ?? {};
  const cats = Array.isArray(facts?.supply?.cats) ? facts.supply.cats.length : 0;
  if (d9?.state === "on" && has("C29")) return "mismatch";
  if (unopened.length > 0) return "optional";
  // 空点：点开少但一条没看到底，或点开多而停留极短。门槛放到 2 条——
  // 只有一个窗口、只点开两次也可能是"点开就划走"，不该因为样本小就退回"对上了"。
  const skim = (isNum(b.accepted) && b.accepted >= 2 && isNum(b.complete_ratio) && b.complete_ratio <= T.SKIM_COMPLETE)
    || (isNum(b.accepted) && b.accepted >= 3 && isNum(b.med_play_s) && b.med_play_s <= T.SKIM_DWELL_S);
  if (skim) return "skim";
  if (lost.length > 0 && (has("C15") || has("C28"))) return "vanish";
  if (d9?.state === "off") return "aligned";
  // C09/C10 是供给侧的结论，只说明"它连着给同一类"，不能证明"用户点开少、
  // 看到底少、划得快"。原来把 C09/C10 当成空点的兜底，会让看完所有点开内容的人
  // 也被判成空点，进而出现"点开的都看完了 / 没有看完"这类自相矛盾的解读。
  // 没有命中任何主类型时如实返回 none（无可说），不硬借供给侧结论来代替。
  return "none";
}

/** C15 的两窗类目差：上一段有、这一段没有的那几类。
 *  2026-12-13（消失型一直是 0 份的**真正根因**）：C15 的 `now_cats` / `prev_cats` 是
 *  `[{cat, n}]` 这样的对象数组，不是字符串数组。原来的实现只认字符串，
 *  于是 `lost` 永远是空的 —— vanish 从来没被选中过。两种形状都兼容。 */
export function lostOf(models) {
  const v = valueOf(models, "C15");
  if (!v) return [];
  const nameOf = (x) => (typeof x === "string" ? x : x && typeof x.cat === "string" ? x.cat : null);
  const now = new Set((Array.isArray(v.now_cats) ? v.now_cats : []).map(nameOf).filter(Boolean));
  return (Array.isArray(v.prev_cats) ? v.prev_cats : [])
    .map(nameOf)
    .filter((c) => c && !now.has(c));
}

/* ---------------- ③ 四步的事实组 ---------------- */

function factItem(text, from) {
  return text && from ? { text, from } : null;
}

/** ① 你实际做的：只写动作，不写度量。
 *  2026-12-13（语域自检）：两处改——`from` 改成 payload 里真实存在的路径（原来写 `behavior.accepted`，
 *  而 payload 里叫 `base.opens.accepted`，模型与校验器都指不到）；一条都没看完时不再补"点开就划走"，
 *  那是同一件事的第二种说法（定稿 §3.4「同一件事不许说两遍」）。 */
export function didFacts({ facts, base }) {
  const b = facts?.behavior ?? {};
  const out = [];
  if (isNum(b.accepted)) {
    // 一条都没点开要单独说：说成"点开的很少"会让人以为看过（P01 就是 0 条点开）。
    out.push(factItem(b.accepted === 0 ? "你一条都没有点开"
      : b.accepted <= 2 ? "你点开的很少" : b.accepted <= 8 ? "你点开的不多" : "你点开的不少", "base.opens.accepted"));
  }
  if (isNum(b.completed) && isNum(b.accepted) && b.accepted > 0) {
    out.push(factItem(b.completed === 0 ? "没有一条看到底" : b.completed >= b.accepted * 0.6 ? "多数看到了底" : "看到底的只是少数", "base.opens.completed"));
  }
  if (isNum(b.med_play_s) && b.med_play_s <= T.SKIM_DWELL_S && !(isNum(b.completed) && b.completed === 0)) {
    out.push(factItem("多数是点开就划走", "base.time.med_play_s"));
  }
  if (isNum(b.searches)) {
    if (b.searches > 0) out.push(factItem(b.searches === 1 ? "自己搜过一次" : "自己也搜过几次", "base.sources.searches"));
    // 从搜索结果页点开过、但这次窗口里没有搜索记录（J01 就是这种）：不能说"一次都没有自己找过"。
    else if (!(isNum(b.directed_opens) && b.directed_opens > 0)) out.push(factItem("一次都没有自己搜过", "base.sources.searches"));
  }
  if (isNum(b.directed_opens) && b.directed_opens > 0) out.push(factItem("从搜索结果里点开过几条", "base.sources.directed_opens"));
  void base;
  return out.filter(Boolean);
}

/** ② 平台那边：只写供给事实，主语是平台。 */
export function platformFacts({ facts, claims, unopened, lost = [] }) {
  const sp = facts?.supply ?? {};
  const b = facts?.behavior ?? {};
  const out = [];
  const cats = Array.isArray(sp.cats) ? sp.cats.filter((c) => c && typeof c.cat === "string") : [];
  if (cats.length === 1) out.push(factItem("推给你的几乎只有" + cats[0].cat + "这一类", "base.supply.cat_count"));
  else if (cats.length > 1) {
    const top = cats.slice(0, 3).map((c) => c.cat);
    out.push(factItem("推给你的大半是" + top.join("、") + "这几类", "base.supply.cat_count"));
  }
  // 消失：上一段常见、这一段一次没出现的类目。这是"消失型"的全部内容——
  // 原来 `lost` 只进了建议，② 里一个字都不提，于是这一类**根本写不出来**（矩阵自检发现）。
  if (lost.length) {
    out.push(factItem(lost.slice(0, 3).join("、") + "这些，上一段还常见，这一段一次都没有出现", "base.supply.cat_count"));
  }
  if (isNum(sp.rep_run) && sp.rep_run >= T.REP_RUN_MIN) out.push(factItem("连着好几条都是同一类", "base.supply.rep_run"));
  if (isNum(b.accepted_age_days_median) && b.accepted_age_days_median >= T.OLD_DAYS) out.push(factItem("推给你的多半是早发布的", "base.supply.accepted_age_days_median"));
  if (unopened.length) {
    // 「它也推过…」如果和上一句点的是同一批类目，读起来是自相矛盾的（先说"大半是X"，再说"也推过X"）。
    // 落在上一句里的用"其中"，落在里面的另起一句；两种都没有就不说。
    const mentioned = new Set(cats.slice(0, 3).map((c) => c.cat));
    const inTop = unopened.filter((u) => mentioned.has(u.cat));
    const outside = unopened.filter((u) => !mentioned.has(u.cat));
    if (inTop.length) out.push(factItem("其中" + inTop.slice(0, 3).map((u) => u.cat).join("、") + "，你一条都没点开", "base.supply.cat_count"));
    else if (outside.length) out.push(factItem("它也推过" + outside.slice(0, 3).map((u) => u.cat).join("、") + "，你一条都没点开", "base.supply.cat_count"));
  }
  void claims;
  return out.filter(Boolean).slice(0, 4);
}

/**
 * ④ 的机制：三个环节，每个都必须落到一个字段上。
 * 缺任何一个环节时返回 null —— 校验器与提示词据此**不许生成机制块**。
 *
 * 2026-12-13（语域自检，对照 voice-gold.json）：
 *   · 供给端补第四个分支「下一条一直就在下面」（`base.supply.per_session`）——
 *     用户基准句的中间环是"它一直能给下一条"，原来只能靠"同类重复"顶，写不出这一环；
 *   · 供给端去掉句内同义反复（原来「一直在给同类的东西，连着好几条都是同一类」说了两遍）；
 *   · 动机端的动词按"有没有自己找过"选：搜过就是"找"，没搜过就是"等"。
 *     13 号文件 §3.2 曾把"等"一律改成"找"，理由是"可观测"；但搜索次数为 0 的人**并没有在找**，
 *     写"找"反而不实。用户基准句用的就是"等"。
 */
export function mechanismOf({ facts, d9, mainType }) {
  // 对上型没有"为什么没停下来"可解释：这段没有可挑的毛病，再给机制就是没事找事
  // （矩阵自检发现：aligned 原来也会写满三环节，读起来像在解释一个不存在的问题）。
  // 无可说型没有成立的主类型，同样不能拿供给侧的 C09/C10 去拼一段"机制"。
  if (mainType === "aligned" || mainType === "none") return null;
  const b = facts?.behavior ?? {};
  const sp = facts?.supply ?? {};
  const t = facts?.trend ?? {};
  const intent = typeof d9?.intent === "string" ? d9.intent : null;
  const accepted = isNum(b.accepted) ? b.accepted : 0;
  const ageOld = isNum(b.accepted_age_days_median) && b.accepted_age_days_median >= T.OLD_DAYS;
  const perSession = isNum(facts?.window?.exposures) && isNum(facts?.window?.sessions) && facts.window.sessions > 0
    ? facts.window.exposures / facts.window.sessions : null;

  // 供给端：2026-12-14 改成"**先收集候选、再挑最有辨识度的那条**"。
  // 原来是一条顺序三目链，"连着好几条同类"排在最前 —— 而实测 `rep_run ≥ 3` 在场景库里 **97% 成立**，
  // 于是 138/151 份的供给端都是同一句话，四段读起来份份雷同（用户原话："每一条都用了完全一致的表述"）。
  // 现在把"同类重复"放到**最后顺位**：只有前面几条都不成立时才用它。判据阈值一个没动，只改谁有发言权。
  const supplyCandidates = [];
  if (Array.isArray(sp.cats) && sp.cats.length === 1) {
    supplyCandidates.push(factItem("它推给你的几乎只有一类，没得挑", "base.supply.cat_count"));
  }
  if (ageOld) supplyCandidates.push(factItem("它给的多半是早发布的内容", "base.supply.accepted_age_days_median"));
  if (isNum(b.med_play_s) && b.med_play_s <= T.SHORT_S) {
    supplyCandidates.push(factItem("它给的那些都很短，点开就是下一条", "base.time.med_play_s"));
  }
  if (isNum(perSession) && perSession >= T.REP_RUN_MIN * 4) {
    supplyCandidates.push(factItem("一场下来下一条一直就在下面，不用你退出去再挑", "base.supply.per_session"));
  }
  if (isNum(sp.rep_run) && sp.rep_run >= T.REP_RUN_MIN) {
    supplyCandidates.push(factItem("它连着给你好几条同类的东西", "base.supply.rep_run"));
  }
  // 了解事件卡的是"内容太旧"，这一类优先说旧，别的照上面的顺序。
  const supply = intent === "learn_event" && ageOld
    ? factItem("它给的多半是早发布的内容", "base.supply.accepted_age_days_median")
    : supplyCandidates[0] ?? null;

  // 决策端："你还有没有做过选择"。
  // 2026-12-13：`searches` 为 0、但确实从搜索结果页点开过（J01：directed_opens=4）时，
  // 原来会写"一次都没有自己找过"——与事实相反，于是机制块建立在一个假前提上。
  const found = (isNum(b.searches) && b.searches > 0) || (isNum(b.directed_opens) && b.directed_opens > 0);
  const decision = isNum(b.feed_share) && b.feed_share >= T.FEED_SHARE
    ? factItem(found
      ? "你点开的每一条都来自平台推荐"
      : "你点开的每一条都来自平台推荐，这一个月你一次都没有自己找过", "base.sources.feed_share")
    : found
      // 自己找过、而且点开的不全是它推的 → "一路没有决策点"这件事不成立，机制块整段不写。
      ? null
      : isNum(b.searches) && b.searches === 0
        ? factItem("这一个月你一次都没有自己找过", "base.sources.searches")
        : null;

  // 动机端：五个选项各有一个"你在找什么"，不能互相借（定稿 §5 的表）。
  // 顺序：先说"这一类的机制缺一环就没得说"的两类（消失 / 戒断），再按选的那一项定，最后用行为兜底。
  // 2026-12-13：原来只有一套说法（"在找一条愿意看下去的"），学技能 / 了解事件 / 考试三类的
  // 机制因此写成了同一句话；而且一条都没点开时也会写"点开就划走"——与事实相反（P01）。
  const searches = isNum(b.searches) ? b.searches : null;
  const upAccepted = isNum(t.accepted_now) && isNum(t.accepted_prev) && t.accepted_now > t.accepted_prev;
  const upMinutes = isNum(t.used_min_now) && isNum(t.used_min_prev) && t.used_min_now > t.used_min_prev;
  const singleCat = Array.isArray(b.accepted_cats) && b.accepted_cats.length === 1;
  let motive = null;
  if (mainType === "vanish") {
    // 消失：问题不是"在找什么"，是"进来的越来越窄，你还守着同一类"。
    motive = singleCat
      ? factItem("你点开的都落在同一类里", "base.supply.cat_count")
      : upAccepted ? factItem("这一段你点开的比上一段多", "base.trend.accepted_now") : null;
  } else if (intent === "cure" || d9?.reason === "no_decrease") {
    // 戒断：它的问题不是"在找什么"，是"量变大了"。
    motive = upAccepted
      ? factItem("这一段你点开的比上一段多", "base.trend.accepted_now")
      : upMinutes ? factItem("这一段你花的时间比上一段多", "base.trend.used_min_now") : null;
  } else if (accepted >= 1 && intent === "learn_event") {
    motive = factItem("你想知道最近发生了什么", "intent");
  } else if (accepted >= 1 && intent === "skill") {
    motive = factItem("你想学会做点什么", "intent");
  } else if (accepted >= 1 && intent === "exam") {
    motive = factItem("你想为考试找点能用的", "intent");
  } else if (accepted >= 1 && intent === "relax") {
    // 动机端只取"选的目标"这一事实，不拿完成度当动机：放松型也有把点开的都看完的人，
    // 无条件写"看到底的少"会与 ① 的"多数看到了底"直接打架（真机合成场景已复现）。
    motive = factItem("你想放松一下", "intent");
  } else if (accepted >= 3 && isNum(b.complete_ratio) && b.complete_ratio <= T.SKIM_COMPLETE) {
    motive = factItem("你点开的多，看到底的少", "base.opens.complete_ratio");
  } else if (accepted >= 1 && isNum(b.med_play_s) && b.med_play_s <= T.SKIM_DWELL_S) {
    motive = factItem("点开就划走的时候居多", "base.time.med_play_s");
  }

  if (!supply || !decision || !motive) return null;
  return { supply, decision, motive };
}

/* ---------------- ④ 建议（放概览，零数字） ---------------- */

/**
 * 建议规则：只给"操作"，不给"内容"；两步以上（止血 + 替代）。
 * 搜索词只能来自"用户面前出现过、但自己没点开/已经消失"的类目——不来自平台当前主推的方向。
 *
 * 2026-12-13（语域自检）：原来 mismatch 那条写的是「发现自己在刷、而不是在看」——
 * 这正是定稿 §5.1 明令禁止的对偶装饰（"是A，而不是B"），也是 55 份解读里唯一被机器抓到的语域问题；
 * 另外 vanish 那条把内部词"窗口"漏给了用户，"它一直在推荐里出现"里的"它"会被读成平台（实际指类目）。
 */
export function adviceOf({ mainType, unopened = [], lost = [], hasClaims = false, behavior = {} }) {
  const b = behavior ?? {};
  const accepted = isNum(b.accepted) ? b.accepted : null;
  const completed = isNum(b.completed) ? b.completed : null;
  if (mainType === "mismatch") {
    // 动机/对照的结论是"程序性内容没看完"，不等于"一条都没看完"。
    // 依据句不能用"没有一条让你看到底"这样的一刀切说法（S2 合成场景 8 条点开、3 条看完时已复现）。
    let reason = "这段时间没有一条让你看到底。";
    if (accepted != null && completed != null && accepted > 0) {
      if (completed === 0) reason = "这段时间没有一条让你看到底。";
      else if (completed / accepted <= 0.5) reason = "点开的内容里，看完的还不到一半。";
      else reason = "点开的内容里，还有一些没有看到底。";
    }
    return { action: null, query: null, text: "下次连着划了几条都没看进去，就先退出去。", reason };
  }
  if (mainType === "skim") {
    let reason = "这段时间你点开的很少，也没有看完。";
    if (accepted != null && completed != null && accepted > 0) {
      if (completed === 0) reason = accepted <= 3 ? "这段时间你点开的很少，也没有看完。" : "这段时间点开的内容，没有一条看到底。";
      else if (completed / accepted <= 0.5) reason = "这段时间点开的内容，多数没有看到底。";
      else reason = "这段时间点开的内容里，看完的还不少。";
    }
    return { action: null, query: null, text: "下次划到还是不想看，就直接关掉。", reason };
  }
  if (mainType === "optional" && unopened.length) {
    const cat = unopened[0].cat;
    return { action: "search", query: cat, text: "下次刷到" + cat + "这一类，停一下看看是什么，再决定点不点。", reason: "这一类一直在推荐里出现，你一次都没有点开过。" };
  }
  if (mainType === "vanish" && lost.length) {
    const cat = lost[0];
    return { action: "search", query: cat, text: "想找回来的话，搜一下「" + cat + "」。", reason: "这一类上一段还有，这一段一次都没有出现。" };
  }
  if (mainType === "aligned") {
    // 2026-12-13（用户裁定）：对上型直接说"没有要注意的地方"，不指望面板兜底。
    return { action: null, query: null, text: "没有要注意的地方", reason: "你要的和它给的对上了。" };
  }
  if (hasClaims) {
    // 已经有成立的结论，只是不够归入任何主类型：不能再说"记录太少"。
    return { action: null, query: null, text: "这段时间看不出需要调整的地方。", reason: "还没有发现明确对不上的地方。" };
  }
  return { action: null, query: null, text: "这段时间的记录还太少，还说明不了什么。", reason: "能指认的事不够多。" };
}

/* ---------------- 组装 ---------------- */

/**
 * @param {object} p { models, facts, claims, d9 }
 * @returns {{base, unopened, lost, main_type, type_label, stages, advice}}
 */
export function buildStages({ models, facts, claims = [], d9 = null }) {
  const base = baseOf(facts);
  const lost = lostOf(models);
  const unopened = unopenedOf(facts, lost);
  const mainType = mainTypeOf({ facts, d9, claims, unopened, lost });
  const mechanism = mechanismOf({ facts, d9, mainType });
  const advice = adviceOf({ mainType, unopened, lost, hasClaims: claims.length > 0, behavior: facts?.behavior ?? {} });

  const did = didFacts({ facts, base });
  const platform = platformFacts({ facts, claims, unopened, lost });

  // ③ 对照的关系：五值（2026-12-13 用户裁定"可以直接扩展到五值"）。
  // 原来只有 same / mixed / opposite，③ 永远是一句「它给什么你就点什么」——最弱的一段就是这个原因。
  const b = facts?.behavior ?? {};
  const sp = facts?.supply ?? {};
  const offFeed = (isNum(b.feed_share) && b.feed_share < T.FEED_SHARE)
    || (isNum(b.directed_opens) && b.directed_opens > 0);
  const narrowing = lost.length > 0 && (claims.some((c) => c.id === "C15") || claims.some((c) => c.id === "C28"));
  const relation = narrowing ? "narrowing"
    : unopened.length ? "mixed"
      : offFeed ? "opposite"
        : isNum(sp.cat_count) && sp.cat_count === 1 ? "flat"
          : "same";

  return {
    base,
    unopened,
    lost,
    main_type: mainType,
    type_label: TYPE_LABEL[mainType] ?? mainType,
    stages: {
      did,
      platform,
      contrast: { relation, unopened },
      verdict: {
        main_type: mainType,
        mechanism: mechanism ?? null,
        // 机制不全时明确告诉表述层：这一份**不许**写机制块。
        mechanism_ok: !!mechanism,
        advice_text: advice.text,
      },
    },
    advice,
  };
}
