// 机制 A：数据展示合成（counter/11）。
//
// 输入是 evaluateEvents 的结果，输出两栏对照行。
// 纯函数：不读时钟、不做 I/O、不写 console。
//
// 四条铁律（counter/11 §1）：
//   D1 从属：每行必须挂在一个已成立的事件上；不成事件的数据不上屏
//   D2 配对：同一事件的"你"行与"它"行取同一行号
//   D3 可反算：每行的数字都来自事件的 evidence（事件的 evidence 只引用指标，不再计算）
//   D4 受限词表：只允许十槽位的动词

import { pct, secs, count } from "./format.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);

/** 十槽位 → 所属侧。事件专属行（ev.*）按语义落到最近的一侧。 */
export const SLOT_SIDE = Object.freeze({
  "you.skip": "you",
  "you.open": "you",
  "you.depth": "you",
  "you.dwell": "you",
  "you.attention": "you",
  "it.supply": "it",
  "it.switch": "it",
  "it.narrow": "it",
  "it.repeat": "it",
  "it.run": "it",
  "it.bias": "it",
  "ev.walkthrough": "it",
  "ev.history": "you",
  "ev.goal": "you",
  "ev.shift": "you",
});

/** 每个槽位允许的动词（D4）。 */
export const SLOT_VERBS = Object.freeze({
  "you.skip": ["划过", "翻过"],
  "you.open": ["点开", "打开"],
  "you.depth": ["看完", "中位看"],
  "you.dwell": ["停得最久"],
  "you.attention": ["占"],
  "it.supply": ["给了", "补了"],
  "it.switch": ["换了"],
  "it.narrow": ["类目"],
  "it.repeat": ["重复给"],
  "it.run": ["连出"],
  "it.bias": ["占", "播放量前"],
  "ev.walkthrough": [],
  "ev.history": [],
  "ev.goal": [],
  "ev.shift": [],
});

const MAX_ROWS_PER_SIDE = 6;

/** 窗口前后半段的类目数：给「收窄」提供 from/to。 */
function halfCatCounts(m) {
  const rows = Array.isArray(m?.window?.rows) ? m.window.rows : [];
  if (rows.length < 6) return { from: null, to: null };
  const mid = Math.floor(rows.length / 2);
  const distinct = (seg) => new Set(seg.map((r) => r.cat_l1).filter(Boolean)).size;
  const from = distinct(rows.slice(0, mid));
  const to = distinct(rows.slice(mid));
  return { from: from > 0 ? from : null, to: to > 0 ? to : null };
}

/**
 * 把一条 evidence 渲染成一行文本。
 * 返回 null 表示这条证据当前不可用（缺数据），调用方据此丢行（D5：不写"暂无"）。
 */
export function renderRow(item, m, cfg) {
  if (!item || !SLOT_SIDE[item.slot]) return null;
  const slot = item.slot;

  if (slot === "you.skip") {
    if (!isNum(item.value)) return null;
    return { side: "you", slot, text: "划过 " + count(item.value) + " 条", vars: { n: item.value } };
  }
  if (slot === "you.open") {
    if (!isNum(item.value)) return null;
    return { side: "you", slot, text: "点开 " + count(item.value) + " 条", vars: { n: item.value } };
  }
  if (slot === "you.depth") {
    // 有播放但一条都没看完时，"看完 0%" 等于没说；这时说中位看了多久更有信息量
    if (isNum(item.completeRatio) && item.completeRatio > 0) {
      return { side: "you", slot, text: "看完 " + pct(item.completeRatio) + "%", vars: { ratio: item.completeRatio } };
    }
    if (isNum(item.medianSec)) {
      return { side: "you", slot, text: "中位看 " + secs(item.medianSec) + " 秒", vars: { seconds: item.medianSec } };
    }
    if (isNum(item.completeRatio)) {
      return { side: "you", slot, text: "看完 " + pct(item.completeRatio) + "%", vars: { ratio: item.completeRatio } };
    }
    return null;
  }
  if (slot === "you.dwell") {
    if (!isNum(item.ms)) return null;
    return { side: "you", slot, text: "停得最久 " + secs(item.ms / 1000) + " 秒", vars: { seconds: item.ms / 1000 } };
  }
  if (slot === "you.attention") {
    if (!item.cat || !isNum(item.share)) return null;
    return { side: "you", slot, text: "「" + item.cat + "」占 " + pct(item.share) + "%", vars: { cat: item.cat, share: item.share } };
  }
  if (slot === "it.supply") {
    if (!isNum(item.value)) return null;
    return { side: "it", slot, text: "给了 " + count(item.value) + " 条", vars: { n: item.value } };
  }
  if (slot === "it.switch") {
    if (!isNum(item.value)) return null;
    return { side: "it", slot, text: "换了 " + count(item.value) + " 个新类目", vars: { n: item.value } };
  }
  if (slot === "it.narrow") {
    // 前后半段优先：把"半段类目数"和"整段类目数"混在一个箭头里会自相矛盾
    const halves = halfCatCounts(m);
    const from = isNum(halves.from) ? halves.from : isNum(item.from) ? item.from : null;
    const to = isNum(halves.to) ? halves.to : isNum(item.to) ? item.to : null;
    if (!isNum(to)) return null;
    if (isNum(from) && from !== to) {
      return { side: "it", slot, text: "类目 " + count(from) + " 个 → " + count(to) + " 个", vars: { from, to } };
    }
    return { side: "it", slot, text: "类目 " + count(to) + " 个", vars: { to } };
  }
  if (slot === "it.repeat") {
    if (!isNum(item.value) || item.value <= 0) return null;
    return { side: "it", slot, text: "重复给 " + count(item.value) + " 条", vars: { n: item.value } };
  }
  if (slot === "it.run") {
    if (!isNum(item.value) || item.value < 3) return null;
    return { side: "it", slot, text: "同一 UP 连出 " + count(item.value) + " 条", vars: { n: item.value } };
  }
  if (slot === "it.bias") {
    if (item.head) {
      if (!isNum(item.share)) return null;
      const topPct = pct(cfg?.structure?.head_top_pct ?? 0.1);
      return {
        side: "it",
        slot,
        text: "播放量前 " + topPct + "% 占 " + pct(item.share) + "%",
        vars: { share: item.share, topPct: cfg?.structure?.head_top_pct ?? 0.1 },
      };
    }
    if (item.author || isNum(item.authorShare)) {
      const share = isNum(item.authorShare) ? item.authorShare : item.share;
      if (!isNum(share)) return null;
      // 名字拿不到时用中性说法，绝不显示 id
      const who = item.author ? "「" + item.author + "」" : "同一个 UP 主";
      return { side: "it", slot, text: who + "占 " + pct(share) + "%", vars: { author: item.author ?? null, share } };
    }
    if (item.cat && isNum(item.share)) {
      return { side: "it", slot, text: "「" + item.cat + "」占 " + pct(item.share) + "%", vars: { cat: item.cat, share: item.share } };
    }
    return null;
  }
  if (slot === "ev.walkthrough") {
    if (!isNum(item.value)) return null;
    return { side: "it", slot, text: String(item.label ?? "界面情况") + " " + count(item.value), vars: { value: item.value } };
  }
  if (slot === "ev.history") {
    if (!isNum(item.value)) return null;
    const unit = item.unit ?? "";
    return { side: "you", slot, text: String(item.label ?? "历史记录") + " " + count(item.value) + (unit ? " " + unit : ""), vars: { value: item.value } };
  }
  if (slot === "ev.goal") {
    if (!isNum(item.drift)) return null;
    return { side: "you", slot, text: "方向差 " + item.drift.toFixed(2), vars: { drift: item.drift } };
  }
  if (slot === "ev.shift") {
    if (!isNum(item.value)) return null;
    return { side: "you", slot, text: "前后段差异 " + item.value.toFixed(2), vars: { diff: item.value } };
  }
  return null;
}

/**
 * 合成两栏。
 *
 * 规则：
 *   · 每个事件每侧最多贡献 2 行（信息密度与可读性的折中）
 *   · 跨事件按 (side, slot, 文本) 去重：同一件事不在两栏里重复出现
 *   · 同一事件的所有行共用一个 idx，用于两栏行号对齐（D2）
 *
 * @param {{fired:Array}} evaluated
 * @param {object} m
 * @param {object} cfg
 */
export function buildDisplay(evaluated, m, cfg) {
  const fired = Array.isArray(evaluated?.fired) ? evaluated.fired : [];

  const you = [];
  const it = [];
  const seen = new Set();
  // 能渲染、但内容与已有行重复的事件：不算「没展开」
  const covered = new Set();
  const missing = [];
  let idx = 0;

  for (const f of fired) {
    let items = [];
    try {
      items = f.def.evidence?.(m, cfg) ?? [];
    } catch {
      items = [];
    }

    const youRows = [];
    const itRows = [];
    let renderable = 0; // 本事件能渲染出的行数（去重前）
    let blockedByCapacity = false; // 有行，但因为每侧上限被丢掉
    for (const item of items) {
      const row = renderRow(item, m, cfg);
      if (!row) continue;
      renderable += 1;
      const key = row.side + "|" + row.slot + "|" + row.text;
      if (seen.has(key)) continue;
      // 同一事件内同侧最多两条
      if (row.side === "you" && youRows.length >= 2) continue;
      if (row.side === "it" && itRows.length >= 2) continue;
      if (row.side === "you" && you.length >= MAX_ROWS_PER_SIDE) {
        blockedByCapacity = true;
        continue;
      }
      if (row.side === "it" && it.length >= MAX_ROWS_PER_SIDE) {
        blockedByCapacity = true;
        continue;
      }
      seen.add(key);
      (row.side === "you" ? youRows : itRows).push(row);
    }

    if (renderable === 0) {
      // D1：事件成立但一条证据都渲染不出来 → 记缺陷，供诊断
      missing.push(f.def.id);
      continue;
    }
    if (youRows.length === 0 && itRows.length === 0) {
      // 因每侧上限被丢掉的事件，要如实计入 more（「还有 N 项这次也出现了」），
      // 不能记成"重复覆盖"——否则用户不知道还有东西没展开。
      if (!blockedByCapacity) covered.add(f.def.id);
      idx += 1;
      continue;
    }

    idx += 1;
    for (const row of youRows) you.push({ ...row, idx, eventId: f.def.id });
    for (const row of itRows) it.push({ ...row, idx, eventId: f.def.id });
  }

  const impressions = num(m?.activity?.impCount, num(m?.platform?.impCount, 0));
  const meta = {
    impressions,
    span_min: num(m?.activity?.runSpanMin, 0),
    known_rate: impressions > 0 && isNum(m?.platform?.knownRate) ? m.platform.knownRate : null,
    tier: String(m?.calibrationTier ?? "T0"),
  };

  // more：本次成立但因为容量/去重没有进数据区的事件数
  const shown = new Set([...you, ...it].map((r) => r.eventId));
  const more = fired.filter((f) => !shown.has(f.def.id) && !covered.has(f.def.id) && !missing.includes(f.def.id)).length;

  return { meta, you, it, more, missing, covered: [...covered], orphan: 0 };
}

/** 供 UI：两栏是否都没有内容（此时只显示观察条件与"记录得还不够"）。 */
export function isEmptyDisplay(display) {
  return !display || ((display.you?.length ?? 0) === 0 && (display.it?.length ?? 0) === 0);
}

/** 观察条件那一行的文本（counter/11 §6）。 */
export function metaLine(display) {
  const meta = display?.meta;
  if (!meta) return "";
  const span = isNum(meta.span_min) && meta.span_min > 0 ? (meta.span_min < 1 ? "不足 1 分钟" : Math.round(meta.span_min) + " 分钟") : "不足 1 分钟";
  const known = isNum(meta.known_rate) ? pct(meta.known_rate) + "%" : "—";
  return "本次曝光 " + count(meta.impressions) + " 条 · 时长 " + span + " · 归类率 " + known + " · 校准 " + meta.tier;
}
