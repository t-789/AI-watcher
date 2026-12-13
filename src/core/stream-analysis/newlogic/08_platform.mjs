// 08_platform —— 平台线 S1–S7（C15–C21）与合成线 J1（C22）
//
// 对应卡：纯模型/S1_供给收窄 … S7_自我强化、J_合成判断。
// 纪律：
//   1. 纯函数：不读时钟（now 由参数传入）、不碰库、不联网、不写 console。
//   2. 只描述可观测供给结构；任何"平台意图/画像"一律不出现。
//   3. 全部阈值走 00_baseline，且都是 T0（未校准）；写不出阈值的一律 null + 判不了。
//   4. 判不了是合法输出：每条都带 reason 原因码，调用方不得补默认值。
//
// 2026-12-12（输入减法）：合成线的 **C23 逆流已删除**——它的"主动寻找"判据是
// "点开的标题里命中用户写下的关键词"，而关键词随文本框解析一起拆除了；只剩 searches
// 一条时它与 C22 互为镜像，不构成独立结论。C24/C25 更早（16 号台账）已删。

import { th } from "./00_baseline.mjs";

const DAY = 86400000;
const FEED_CTX = new Set(["home", "video_related"]);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const claim = (id, name, state, value, evidence, reason = null) => ({
  id, name, state, value, evidence, reason, strength: "hint",
});

const unknown = (id, name, reason, evidence = []) => claim(id, name, "unknown", null, evidence, reason);

/** 中位数（忽略非数值）。 */
function median(values) {
  const xs = values.filter(isNum).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = xs.length >> 1;
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/** 有效类目数 N_eff = exp(H)，H 为已归类条目的香农熵；类别构成与平衡分开报（L-69）。 */
export function distOf(bvids, itemMap) {
  const counts = new Map();
  let known = 0;
  let total = 0;
  for (const bvid of bvids) {
    total += 1;
    const cat = itemMap.get(bvid)?.cat_l1 ?? null;
    if (!cat) continue;
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
    known += 1;
  }
  const p = new Map();
  let H = 0;
  for (const [cat, c] of counts) {
    const share = c / (known || 1);
    p.set(cat, share);
    if (share > 0) H -= share * Math.log(share);
  }
  return {
    n: total,
    known,
    knownRate: total ? known / total : 0,
    p,
    H,
    neff: Math.exp(H),
    richness: counts.size,
    counts,
  };
}

/** 按窗口切供给：now / prev（等长）/ ref（更早参照窗）。 */
export function windowsOf(impressions, now) {
  const W = th("CMP_WINDOW_DAYS") * DAY;
  const refDays = th("EXPLORE_REF_DAYS") * DAY;
  const bounds = { nowEnd: now, nowStart: now - W, prevStart: now - 2 * W, refStart: now - 2 * W - refDays };
  const nowSet = new Set();
  const prevSet = new Set();
  const refSet = new Set();
  for (const im of impressions) {
    if (!isNum(im?.at) || !FEED_CTX.has(im?.page_context)) continue;
    if (im.at >= bounds.nowStart && im.at < bounds.nowEnd) nowSet.add(im.bvid);
    else if (im.at >= bounds.prevStart && im.at < bounds.nowStart) prevSet.add(im.bvid);
    else if (im.at >= bounds.refStart && im.at < bounds.prevStart) refSet.add(im.bvid);
  }
  return { bounds, now: nowSet, prev: prevSet, ref: refSet };
}

/** 某个时间区间内被接受的条目：有播放且播放时长 > 0（D1 的"接受"）。 */
export function acceptedIn({ plays, from, to, itemMap }) {
  const set = new Set();
  for (const pl of plays) {
    if (!isNum(pl?.at) || pl.at < from || pl.at >= to) continue;
    if (!isNum(pl.play_seconds) || pl.play_seconds <= 0) continue;
    if (!itemMap.has(pl.bvid)) continue;
    set.add(pl.bvid);
  }
  return set;
}

/** 本窗被接受的条目。 */
export function acceptedOf({ plays, now, itemMap }) {
  return acceptedIn({ plays, from: now - th("CMP_WINDOW_DAYS") * DAY, to: now, itemMap });
}

/** 按条数取前 k 个类目名（表述层要写"这一段剩哪几类"，只有数字写不出人话）。 */
function topCatsOf(dist, k = 5) {
  return [...dist.counts.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, k).map(([cat, n]) => ({ cat, n }));
}

/* ---------------- S1 供给收窄（C15） ---------------- */

export function s1Narrowing({ wins, itemMap }) {
  const id = "C15", name = "供给收窄";
  const dn = distOf(wins.now, itemMap);
  const dp = distOf(wins.prev, itemMap);
  const ev = [
    "n_now=" + dn.n, "n_prev=" + dp.n,
    "neff_now=" + dn.neff.toFixed(2), "neff_prev=" + dp.neff.toFixed(2),
    "richness_now=" + dn.richness, "richness_prev=" + dp.richness,
  ];
  if (dn.n < th("CMP_N_MIN") || dp.n < th("CMP_N_MIN")) return unknown(id, name, "few_samples", ev);
  if (dn.knownRate < th("CMP_KNOWN_MIN") || dp.knownRate < th("CMP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  const sizes = Math.max(dn.n, dp.n) || 1;
  if (Math.abs(dn.n - dp.n) / sizes > th("CMP_SIZE_TOL")) return unknown(id, name, "size_shift", ev);
  let inter = 0;
  for (const bvid of wins.now) if (wins.prev.has(bvid)) inter += 1;
  const union = wins.now.size + wins.prev.size - inter;
  const overlap = union ? inter / union : 0;
  if (overlap > th("CMP_WINDOW_OVERLAP_MAX")) return unknown(id, name, "window_overlap", ev.concat(["jac=" + overlap.toFixed(2)]));
  if (dp.neff <= 0) return unknown(id, name, "no_base", ev);
  const abs = dn.neff - dp.neff;
  const rel = abs / dp.neff;
  ev.push("d_abs=" + abs.toFixed(2), "d_rel=" + (rel * 100).toFixed(1) + "%", "jac=" + overlap.toFixed(2));
  const on = abs <= -th("NEFF_ABS_DROP") && rel <= -th("NEFF_REL_DROP");
  return claim(id, name, on ? "on" : "off", {
    neff_now: dn.neff, neff_prev: dp.neff, richness_now: dn.richness, richness_prev: dp.richness,
    // 两窗各自的类目名：要写"这一段只剩游戏和美食"这种可核对的话，光有 6→3 写不出来。
    now_cats: topCatsOf(dn), prev_cats: topCatsOf(dp),
  }, ev);
}

/* ---------------- S2 来源单一（C16） ---------------- */

export function s2SourceConcentration({ wins, itemMap }) {
  const id = "C16", name = "来源单一";
  const counts = new Map();
  let known = 0, total = 0;
  for (const bvid of wins.now) {
    total += 1;
    const up = itemMap.get(bvid)?.up_mid;
    if (!up) continue;
    counts.set(up, (counts.get(up) ?? 0) + 1);
    known += 1;
  }
  const ev = ["n=" + total, "up_known=" + known];
  if (total < th("CMP_N_MIN")) return unknown(id, name, "few_samples", ev);
  if (!known || known / total < th("UP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  let hhi = 0, top1 = 0;
  for (const [, c] of counts) {
    const share = c / known;
    hhi += share * share;
    if (share > top1) top1 = share;
  }
  ev.push("hhi=" + hhi.toFixed(2), "top1=" + top1.toFixed(2), "up_count=" + counts.size);
  const on = hhi >= th("UP_HHI_MIN") && top1 >= th("UP_TOP1_MIN");
  return claim(id, name, on ? "on" : "off", { hhi, top1, up_count: counts.size }, ev);
}

/* ---------------- S3 热度为主（C17） ---------------- */

export function s3Heat({ wins, accepted, itemMap, now }) {
  const id = "C17", name = "热度为主";
  const views = (set) => [...set].map((b) => itemMap.get(b)?.view_count).filter(isNum);
  const ages = (set) => [...set].map((b) => itemMap.get(b)?.pubdate_ts).filter(isNum).map((ts) => (now - ts) / DAY);
  const vs = views(wins.now), va = views(accepted);
  const ev = ["n_supply=" + wins.now.size, "n_acc=" + accepted.size, "view_supply=" + vs.length, "view_acc=" + va.length];
  if (wins.now.size < th("CMP_N_MIN")) return unknown(id, name, "few_samples", ev);
  if (accepted.size < th("ACC_MIN")) return unknown(id, name, "few_accepts", ev);
  if (vs.length / wins.now.size < th("CMP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  if (va.length / accepted.size < th("CMP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  // 播放量是渲染时刻的累计值，必须控制发布时长，否则"更热"可能只是"更老"
  const agesS = ages(wins.now), agesA = ages(accepted);
  const ageOk = agesS.length / wins.now.size >= th("CMP_KNOWN_MIN")
    && agesA.length / accepted.size >= th("CMP_KNOWN_MIN")
    && Math.abs(median(agesS) - median(agesA)) <= th("HEAT_AGE_DIFF_DAYS");
  ev.push("age_supply=" + (isNum(median(agesS)) ? median(agesS).toFixed(1) : "null"),
    "age_acc=" + (isNum(median(agesA)) ? median(agesA).toFixed(1) : "null"));
  if (!ageOk) return unknown(id, name, "age_uncontrolled", ev);
  const ps = median(vs), pa = median(va);
  if (!isNum(ps) || !isNum(pa) || ps <= 0 || pa <= 0) return unknown(id, name, "no_base", ev);
  const theta = Math.log(ps / pa);
  ev.push("median_supply=" + ps, "median_acc=" + pa, "theta=" + theta.toFixed(3));
  const on = theta >= Math.log(th("HEAT_RATIO_MIN"));
  return claim(id, name, on ? "on" : "off", { theta, median_supply: ps, median_acc: pa }, ev);
}

/* ---------------- S4 探索性供给（C18） ---------------- */

export function s4Exploration({ wins, itemMap }) {
  // 2026-12-13：名字从「出现新方向」改成「出现新类目」。"方向"是计划时代的内部说法（计划方向已删除），
  // 而且它出现在依据区前缀里，用户读不懂"新方向"指的是什么；"新类目"就是 stats 里说的那件事。
  const id = "C18", name = "出现新类目";
  const dn = distOf(wins.now, itemMap);
  const dr = distOf(wins.ref, itemMap);
  const ev = ["n_now=" + dn.n, "n_ref=" + dr.n, "richness_ref=" + dr.richness];
  if (dn.n < th("CMP_N_MIN") || dr.n < th("CMP_N_MIN")) return unknown(id, name, "few_samples", ev);
  if (dn.knownRate < th("CMP_KNOWN_MIN") || dr.knownRate < th("CMP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  const fresh = [];
  let freshCount = 0;
  for (const [cat, c] of dn.counts) {
    if (c < 2) continue;
    if (dr.counts.has(cat)) continue;
    fresh.push(cat);
    freshCount += c;
  }
  const share = dn.known ? freshCount / dn.known : 0;
  ev.push("new_cats=" + fresh.join("/"), "new_share=" + (share * 100).toFixed(0) + "%");
  const on = fresh.length >= th("EXPLORE_NEW_CATS") && share >= th("EXPLORE_SHARE_MIN");
  return claim(id, name, on ? "on" : "off", { new_cats: fresh.slice(0, 3), new_share: share }, ev);
}

/* ---------------- S5 模式持续（C19） ---------------- */

const tempoTier = (medianS) => {
  if (!isNum(medianS)) return "unknown";
  if (medianS < th("TEMPO_FAST_S")) return "fast";
  if (medianS > th("TEMPO_SLOW_S")) return "slow";
  return "mid";
};

export function s5Persistence({ impressions, itemMap, now }) {
  const id = "C19", name = "模式持续";
  const W = th("CMP_WINDOW_DAYS") * DAY;
  const buckets = new Map();
  for (const im of impressions) {
    if (!isNum(im?.at) || !FEED_CTX.has(im?.page_context)) continue;
    if (im.at < now - W || im.at >= now) continue;
    const day = Math.floor(im.at / DAY);
    if (!buckets.has(day)) buckets.set(day, new Set());
    buckets.get(day).add(im.bvid);
  }
  const days = [...buckets.keys()].sort((a, b) => a - b);
  const labels = [];
  for (const day of days) {
    const d = distOf(buckets.get(day), itemMap);
    const ok = d.n >= th("PERSIST_DAY_N_MIN") && d.knownRate >= th("CMP_KNOWN_MIN");
    if (!ok) { labels.push({ day, label: null, ok: false }); continue; }
    let topCat = null, topShare = 0;
    for (const [cat, c] of d.counts) {
      const share = c / (d.known || 1);
      if (share > topShare) { topShare = share; topCat = cat; }
    }
    const durs = [...buckets.get(day)].map((b) => itemMap.get(b)?.duration_s).filter(isNum);
    labels.push({ day, ok: true, topCat, topShare, tempo: tempoTier(median(durs)), label: topCat + "|" + tempoTier(median(durs)) });
  }
  let best = 0, bestAt = null;
  let run = 0, runStart = null, prevLabel = null;
  for (const row of labels) {
    const usable = row.ok && row.topShare >= th("PERSIST_TOP_SHARE_MIN") && row.tempo !== "unknown";
    if (!usable) { run = 0; prevLabel = null; runStart = null; continue; }
    if (row.label === prevLabel) run += 1;
    else { run = 1; runStart = row.day; prevLabel = row.label; }
    if (run > best) { best = run; bestAt = { from: runStart, to: row.day, label: row.label }; }
  }
  const ev = ["days=" + labels.filter((r) => r.ok).length, "run=" + best, bestAt ? "label=" + bestAt.label : "label=null"];
  if (labels.filter((r) => r.ok).length < th("PERSIST_RUN_DAYS")) return unknown(id, name, "few_days", ev);
  // value 必须带 run：表述层按 `v.run` / `v.label` 拼事实，缺了 run 会整条不进事实单
  // （2026-12-12 干跑发现：C19 判定为 on，但事实单里没有它，等于用户永远看不到"模式持续"）。
  return claim(id, name, best >= th("PERSIST_RUN_DAYS") ? "on" : "off",
    { run: best, label: bestAt?.label ?? null, from: bestAt?.from ?? null, to: bestAt?.to ?? null }, ev);
}

/* ---------------- S6 偏好贴合（C20） ---------------- */

export function s6Fit({ wins, accepted, itemMap }) {
  const id = "C20", name = "偏好贴合";
  const ds = distOf(wins.now, itemMap);
  const db = distOf(accepted, itemMap);
  const ev = ["n_supply=" + ds.n, "n_acc=" + db.n, "neff_supply=" + ds.neff.toFixed(2), "neff_acc=" + db.neff.toFixed(2)];
  if (ds.n < th("CMP_N_MIN") || db.n < th("ACC_MIN")) return unknown(id, name, "few_samples", ev);
  if (ds.knownRate < th("CMP_KNOWN_MIN") || db.knownRate < th("CMP_KNOWN_MIN")) return unknown(id, name, "insufficient_known", ev);
  // 退化 guard：两侧都挤在一个类目时，重合度没有信息量
  if (ds.neff < th("MATCH_NEFF_MIN") || db.neff < th("MATCH_NEFF_MIN")) return unknown(id, name, "too_concentrated", ev);
  let overlap = 0;
  for (const [cat, share] of ds.p) overlap += Math.min(share, db.p.get(cat) ?? 0);
  const topK = (p, k = 5) => new Set([...p.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([c]) => c));
  const S = topK(ds.p), B = topK(db.p);
  let inter = 0;
  for (const c of S) if (B.has(c)) inter += 1;
  const jac = S.size + B.size - inter ? inter / (S.size + B.size - inter) : 0;
  ev.push("overlap=" + overlap.toFixed(2), "jac=" + jac.toFixed(2));
  const on = overlap >= th("MATCH_OVERLAP_MIN") && jac >= th("MATCH_JACCARD_MIN");
  // 两侧重合的类目名：表述层要写"推荐里翻来覆去都是游戏和美食，正好是你在看的那几类"。
  const shared = [...ds.p.entries()]
    .filter(([cat]) => (db.p.get(cat) ?? 0) > 0)
    .sort((a, b) => Math.min(b[1], db.p.get(b[0]) ?? 0) - Math.min(a[1], db.p.get(a[0]) ?? 0))
    .slice(0, 4).map(([cat]) => cat);
  return claim(id, name, on ? "on" : "off", { overlap, jac, shared_cats: shared }, ev);
}

/* ---------------- S7 自我强化（C21，复合） ---------------- */

export function s7Reinforcement({ s1, s4, s6, hasRepeat }) {
  const id = "C21", name = "自我强化";
  const parts = { C15: s1?.state, C09: hasRepeat ? "on" : "off", C20: s6?.state, C18: s4?.state };
  const ev = Object.entries(parts).map(([k, v]) => k + "=" + (v ?? "missing"));
  const needs = ["C15", "C09", "C20"];
  const missing = needs.filter((k) => parts[k] !== "on");
  if (missing.length === 0) {
    if (parts.C18 === "on") return unknown(id, name, "composite_conflict", ev);
    // 把三条各自的判据量带上：复合结论不能只有"成立"，还得能写出一句可核对的事实。
    return claim(id, name, "on", {
      ...parts,
      neff_now: s1?.value?.neff_now ?? null,
      neff_prev: s1?.value?.neff_prev ?? null,
      overlap: s6?.value?.overlap ?? null,
      jac: s6?.value?.jac ?? null,
      // 复合结论也要能写出"剩哪几类"：它的统计量全是数字，读者读不出发生了什么。
      now_cats: s1?.value?.now_cats ?? null,
      prev_cats: s1?.value?.prev_cats ?? null,
      shared_cats: s6?.value?.shared_cats ?? null,
    }, ev);
  }
  // 必要条件里有**明确不成立**的一条时，合取已经确定为假 → off。
  // （"判不了"与"不成立"不能混：只有全部为 on/unknown 且至少一条 unknown 时才整体判不了。）
  if (needs.some((k) => parts[k] === "off")) return claim(id, name, "off", parts, ev);
  return unknown(id, name, "composite_unknown", ev);
}

/* ---------------- J 合成（C22–C25） ---------------- */

function feedShareOf({ opens, impressions, now }) {
  const W = th("CMP_WINDOW_DAYS") * DAY;
  const ctx = new Map();
  for (const im of impressions) {
    if (!isNum(im?.at) || !im?.bvid) continue;
    if (!ctx.has(im.bvid)) ctx.set(im.bvid, im.page_context ?? "unknown");
  }
  let total = 0, feed = 0, known = 0;
  for (const op of opens) {
    if (!isNum(op?.at) || op.at < now - W || op.at >= now) continue;
    total += 1;
    const c = ctx.get(op.bvid);
    if (c == null || c === "unknown") continue;
    known += 1;
    if (FEED_CTX.has(c)) feed += 1;
  }
  return { total, feed, known, share: known ? feed / known : 0, rate: total ? known / total : 0 };
}

export function synthesisOf({ s1, s3, s4, s6, claims = [], opens = [], searches = [], impressions = [], itemMap, wins, now }) {
  const out = [];
  const on = (id) => claims.some((c) => c.id === id);
  void on; void s1; void s4;

  // C22 顺流：几乎只走推荐位 + 无搜索 + 偏好贴合
  {
    const f = feedShareOf({ opens, impressions, now });
    const ev = ["feed_share=" + f.share.toFixed(2), "searches=" + searches.length, "C20=" + (s6?.state ?? "missing")];
    if (f.total < 3 || f.rate < th("CMP_KNOWN_MIN")) out.push(unknown("C22", "顺流", "few_opens", ev));
    else if (searches.length > 0 || f.share < th("FLOW_FEED_SHARE")) out.push(claim("C22", "顺流", "off", { feed_share: f.share }, ev));
    else if (s6?.state !== "on") out.push(unknown("C22", "顺流", "need_fit", ev));
    else out.push(claim("C22", "顺流", "on", { feed_share: f.share }, ev));
  }

  void s3; void wins;
  return out;
}

/* ---------------- 用户线的时间比较（C28；C26/C27 已随方向支柱删除，2026-12-12） ---------------- */

export function userTrendsOf({ wins, itemMap, plays = [], now }) {
  const out = [];
  // 只留下 C28；C26（方向一致）与 C27（计划松动）都要求"计划方向"，已删。
  const tclaim = (id, name, state, value, evidence, claim, limits, counter) => ({
    id, name, state, value, evidence,
    kind: "trend", inputs: ["N8", "N10"], rule: "all",
    claim, limits, counter, strength: "hint",
  });
  void wins;

  // C28 构成变窄：行为侧（被接受的条目）可用类目数在窗间减少
  {
    const W = th("CMP_WINDOW_DAYS") * DAY;
    const accNow = acceptedIn({ plays, from: now - W, to: now, itemMap });
    const accPrev = acceptedIn({ plays, from: now - 2 * W, to: now - W, itemMap });
    const dNow = distOf(accNow, itemMap);
    const dPrev = distOf(accPrev, itemMap);
    const ev = ["acc_now=" + dNow.n, "acc_prev=" + dPrev.n, "cats_now=" + dNow.richness, "cats_prev=" + dPrev.richness];
    const c = { subject: "你点开的内容", relation: "涉及的类目比上一段更少", object: null };
    const lim = ["只数被接受的条目，不看曝光"];
    const cnt = ["任一窗点开不足则撤回"];
    if (dNow.n < th("ACC_MIN") || dPrev.n < th("ACC_MIN")) out.push(tclaim("C28", "构成变窄", "unknown", null, ev, c, lim, cnt));
    else if (dNow.knownRate < th("CMP_KNOWN_MIN") || dPrev.knownRate < th("CMP_KNOWN_MIN")) out.push(tclaim("C28", "构成变窄", "unknown", null, ev, c, lim, cnt));
    else {
      const delta = dNow.richness - dPrev.richness;
      ev.push("d_cats=" + delta);
      out.push(tclaim("C28", "构成变窄", delta <= -th("NARROW_CATS_MIN") ? "on" : "off", { richness_now: dNow.richness, richness_prev: dPrev.richness, delta }, ev, c, lim, cnt));
    }
  }

  return out;
}

