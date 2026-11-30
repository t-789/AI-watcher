import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildStreamAnalysisProfile } from "../../src/core/stream-analysis/index.js";
import { createClassifier, knownRate } from "../../src/core/stream-analysis/category.js";
import { normalizedEntropy, median, quantile, hhi, variationDistance, toDistribution } from "../../src/core/stream-analysis/metrics.js";
import { describeSituation, sampleLevel, knownLevel } from "../../src/core/stream-analysis/situation.js";
import { EVENTS, evaluateEvents, eventById, triState } from "../../src/core/stream-analysis/events.js";
import { buildConclusion, conclusionLines } from "../../src/core/stream-analysis/conclusion.js";
import { buildDisplay, metaLine, SLOT_SIDE } from "../../src/core/stream-analysis/display.js";
import { buildHistory } from "../../src/core/stream-analysis/history.js";
import { pct, secs, mins, entropy as fmtEntropy, clip } from "../../src/core/stream-analysis/format.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const readJSON = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

const category = readJSON("config/stream-analysis/category.json");
const thresholds = readJSON("config/stream-analysis/thresholds.json");
const windowCfg = readJSON("config/stream-analysis/window.json");
const eventsCfg = readJSON("config/stream-analysis/events.json");
const cfg = { ...thresholds, window: windowCfg.decision_window, categoryCount: category.count, classes: category.classes, events: eventsCfg };

// ---------- 造数据的小工具 ----------

const T0 = 1794900000000; // 固定时间，测试不依赖真实时钟
const MIN = 60000;

function makeItems(n, opts = {}) {
  const cats = opts.cats ?? ["游戏", "知识"];
  const items = [];
  for (let i = 0; i < n; i += 1) {
    const cat = cats[i % cats.length];
    items.push({
      bvid: "BVtest" + String(i).padStart(4, "0"),
      title: "测试内容 " + i,
      up_mid: opts.upOf ? opts.upOf(i) : String(i % 3),
      up_name: "UP" + (opts.upOf ? opts.upOf(i) : String(i % 3)),
      duration_s: 300,
      view_count: 1000 + i * 100,
      pubdate_ts: T0 - (opts.ageHours ?? 2) * 3600000,
      is_ad: false,
      cat_l1: cat,
    });
  }
  return items;
}

function makeImpressions(items, opts = {}) {
  const rows = [];
  const gapSec = opts.gapSec ?? 20;
  items.forEach((it, i) => {
    rows.push({
      bvid: it.bvid,
      at: T0 + i * gapSec * 1000,
      visible_ms: opts.visibleMs ?? 4000,
      visible_ratio: 1,
      gazed: (opts.gazeRatio ?? 0.5) > 0 ? i % Math.round(1 / (opts.gazeRatio ?? 0.5)) === 0 : false,
      focused: true,
      session_id: "s1",
      rank: i + 1,
    });
  });
  return rows;
}

function profileOf({ items, impressions, opens = [], plays = [], run, walkthrough = null, history = null, goal = null, searches = [] }) {
  return buildStreamAnalysisProfile({
    items,
    impressions,
    opens,
    plays,
    searches,
    run: run ?? { runId: "run-1", startedAt: T0, now: T0 + 60 * MIN },
    cfg,
    walkthrough,
    history,
    goal,
  });
}

/** 构造一份"长时低参与 + 单一类目 + 重复供给"的典型场景。 */
function heavyScenario(n = 200, gapSec = 9, opts = {}) {
  const cats = opts.cats ?? ["游戏"];
  const items = makeItems(n, { cats });
  const impressions = makeImpressions(items, { gapSec, visibleMs: 1200, gazeRatio: 0.2 });
  return { items, impressions };
}

// ---------- format ----------

test("format：比率/秒/分钟/熵/截断都确定且不给假 0", () => {
  assert.equal(pct(0.6234), "62");
  assert.equal(pct(0.005), "1");
  assert.equal(pct(null), null);
  assert.equal(secs(4.6), "5");
  assert.equal(mins(0.2), "1");
  assert.equal(fmtEntropy(0.4567), "0.46");
  assert.equal(clip("一二三四五六", 4), "一二三…");
  assert.equal(clip("短", 4), "短");
});

// ---------- category ----------

test("category：tid 优先于 tname，未知不塞默认类", () => {
  const c = createClassifier(category);
  assert.equal(c.classify({ tid: 21 }).cat_l1, "生活");
  assert.equal(c.classify({ tid: 21 }).cat_source, "query");
  assert.equal(c.classify({ tname: "科学科普" }).cat_l1, "知识");
  assert.equal(c.classify({ tname: "科学科普" }).cat_source, "tag");
  assert.equal(c.classify({ tid: 999999 }).cat_l1, null);
  assert.equal(c.classify({}).cat_source, "unknown");
  // tid 命中时即使 tname 冲突，也以数字为准
  assert.equal(c.classify({ tid: 21, tname: "科学科普" }).cat_l1, "生活");
});

test("category：已知率分母是曝光条数而不是唯一内容数", () => {
  const rows = [{ cat_l1: "游戏" }, { cat_l1: null }, { cat_l1: "知识" }, { cat_l1: null }];
  const r = knownRate(rows);
  assert.equal(r.known, 2);
  assert.equal(r.total, 4);
  assert.equal(r.rate, 0.5);
  assert.equal(knownRate([]).rate, null);
});

// ---------- metrics ----------

test("metrics：熵/中位/分位/HHI/差异度的边界", () => {
  // 熵按 log2(K) 归一化（K=12）：只用到 2 个类目时值很低，用满 12 类才是 1
  const two = toDistribution(new Map([["a", 1], ["b", 1]]));
  assert.ok(Math.abs(normalizedEntropy(two, 12) - Math.log2(2) / Math.log2(12)) < 1e-12);
  const all = toDistribution(new Map(Array.from({ length: 12 }, (_, i) => ["k" + i, 1])));
  assert.ok(Math.abs(normalizedEntropy(all, 12) - 1) < 1e-12);
  assert.equal(normalizedEntropy(new Map(), 12), null);
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(hhi([10]), 1);
  assert.ok(Math.abs(hhi([1, 1]) - 0.5) < 1e-12);
  const a = toDistribution(new Map([["x", 1]]));
  const b = toDistribution(new Map([["y", 1]]));
  assert.equal(variationDistance(a, b), 1);
  assert.equal(variationDistance(a, a), 0);
});

test("situation：样本与已知率分档边界", () => {
  assert.equal(sampleLevel(0, cfg), "S0");
  assert.equal(sampleLevel(1, cfg), "S1");
  assert.equal(sampleLevel(19, cfg), "S1");
  assert.equal(sampleLevel(20, cfg), "S2");
  assert.equal(sampleLevel(99, cfg), "S2");
  assert.equal(sampleLevel(100, cfg), "S3");
  assert.equal(knownLevel(0.59, cfg), "K0");
  assert.equal(knownLevel(0.6, cfg), "K1");
  assert.equal(knownLevel(0.85, cfg), "K2");
  assert.equal(knownLevel(null, cfg), "K0");
});

// ---------- 输出层：profile v5 ----------

test("空态：一条曝光都没有时，只说「看不出」+ 缺口，且不报错", () => {
  const p = profileOf({ items: [], impressions: [] });
  assert.equal(p.ok, true);
  assert.equal(p.samples.empty, true);
  assert.equal(p.situation.S, "S0");
  assert.equal(p.conclusion.kind, "insufficient");
  assert.equal(p.conclusion.lines[0], "现在还看不出什么。");
  assert.ok(p.conclusion.lines.length >= 1);
  assert.equal(p.display.you.length, 0);
  assert.equal(p.display.it.length, 0);
  assert.ok(p.blockers.length >= 1, "空态必须说明缺什么");
  assert.ok(p.notes.length >= 2);
  assert.deepEqual(p.events, []);
});

test("正常态：结论 1–4 句、数据区有行、事件明细非空", () => {
  const { items, impressions } = heavyScenario();
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 40 * MIN } });
  assert.equal(p.generator, "stream-analysis/v5");
  assert.ok(p.conclusion.lines.length >= 1 && p.conclusion.lines.length <= 4);
  assert.ok(p.events.length >= 1, "应有事件成立");
  assert.ok(p.display.you.length + p.display.it.length >= 1, "应有数据行");
  assert.ok(p.display.meta.impressions > 0);
  assert.match(metaLine(p.display), /本次曝光/);
});

test("契约：profile v5 字段齐全，行结构可渲染", () => {
  const { items, impressions } = heavyScenario(120);
  const p = profileOf({ items, impressions });
  for (const key of ["ok", "generator", "run", "samples", "situation", "conclusion", "display", "events", "notes", "blockers", "diagnostics"]) {
    assert.ok(Object.hasOwn(p, key), "缺字段 " + key);
  }
  assert.equal(Object.hasOwn(p, "blocks"), false, "旧字段 blocks 必须移除");
  assert.equal(Object.hasOwn(p, "sentences"), false, "旧字段 sentences 必须移除");
  assert.equal(Object.hasOwn(p, "summary"), false, "旧字段 summary 必须移除");

  for (const line of conclusionLines(p.conclusion)) {
    assert.equal(typeof line, "string");
    assert.ok(line.length > 0);
  }
  for (const row of [...p.display.you, ...p.display.it]) {
    assert.equal(typeof row.text, "string");
    assert.ok(row.text.length > 0);
    assert.ok(SLOT_SIDE[row.slot], "未登记槽位 " + row.slot);
    assert.ok(Number.isInteger(row.idx) && row.idx >= 1);
    assert.ok(p.events.some((e) => e.id === row.eventId), "行指向未成立的事件 " + row.eventId);
  }
});

test("语言纪律：非空态的结论正文不含阿拉伯数字", () => {
  const { items, impressions } = heavyScenario(200);
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 40 * MIN } });
  assert.notEqual(p.conclusion.kind, "insufficient");
  for (const line of p.conclusion.lines) {
    assert.ok(!/[0-9]/.test(line), "结论出现数字：" + line);
  }
});

test("语言纪律：禁词不出现在结论里", () => {
  const banned = ["成瘾", "上瘾", "茧房", "被控制", "被操纵", "试图", "故意", "自制力"];
  const { items, impressions } = heavyScenario(200);
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 40 * MIN } });
  const text = conclusionLines(p.conclusion).join("");
  for (const w of banned) assert.ok(!text.includes(w), "出现禁词「" + w + "」：" + text);
});

test("确定性：同一输入两次装配，结论与数据逐字节一致", () => {
  const { items, impressions } = heavyScenario(150);
  const run = { runId: "r", startedAt: T0, now: T0 + 30 * MIN };
  const a = profileOf({ items, impressions, run });
  const b = profileOf({ items, impressions, run });
  assert.deepEqual(a.conclusion, b.conclusion);
  assert.deepEqual(a.display, b.display);
  assert.deepEqual(a.events, b.events);
});

test("类别全未知：依赖类目的事件闭嘴，但结论仍然成立（不空白）", () => {
  const items = makeItems(60, { cats: ["游戏"] }).map((it) => ({ ...it, cat_l1: null }));
  const impressions = makeImpressions(items, { gapSec: 9, visibleMs: 1200 });
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 20 * MIN } });
  const ids = p.events.map((e) => e.id);
  assert.ok(!ids.includes("E6"), "类别未知时不应判「只给一类」");
  assert.ok(!ids.includes("E19"), "类别未知时不应判「可能被归类」");
  assert.ok(p.conclusion.lines.length >= 1, "结论不能是空的");
});

test("走查：填了关闭步数才会出「想关不容易」", () => {
  const { items, impressions } = heavyScenario(80);
  const before = profileOf({ items, impressions });
  assert.ok(!before.events.some((e) => e.id === "E15"));
  assert.ok(before.blockers.some((b) => b.code === "needs_walkthrough"));

  const after = profileOf({ items, impressions, walkthrough: { closeSteps: 4, entryCount: 2 } });
  assert.ok(after.events.some((e) => e.id === "E15"), "填了走查应成立");
  assert.ok(!after.blockers.some((b) => b.code === "needs_walkthrough"));
});

test("目标：没有目标时说明缺目标；有目标且方向差很大时判「对不上」", () => {
  const { items, impressions } = heavyScenario(150, 9, { cats: ["游戏"] });
  const noGoal = profileOf({ items, impressions });
  assert.ok(noGoal.blockers.some((b) => b.code === "needs_goal"));
  assert.equal(noGoal.diagnostics.goal.present, false);

  const withGoal = profileOf({
    items,
    impressions,
    goal: { goal_topics: [{ t: "music", w: 1 }] },
  });
  assert.equal(withGoal.diagnostics.goal.present, true);
  assert.ok(withGoal.diagnostics.goal.drift > 0.3, "目标为音乐、供给全游戏，距离应很大");
  assert.ok(withGoal.events.some((e) => e.id === "E11"), "应判「和想看的对不上」");
});

test("目标：主模块 10 主题能映射到本模块 12 类目", () => {
  const { items, impressions } = heavyScenario(120, 9, { cats: ["游戏"] });
  const p = profileOf({ items, impressions, goal: { goal_topics: [{ t: "game", w: 1 }] } });
  assert.equal(p.diagnostics.goal.present, true);
  assert.ok(p.diagnostics.goal.drift <= 0.3, "目标就是游戏、供给也全是游戏，距离应小");
  assert.ok(p.events.some((e) => e.id === "E12"), "应判「基本对得上」");
});

test("历史：跨天记录能让「跨天反复」成立", () => {
  const { items, impressions } = heavyScenario(200);
  const now = T0 + 40 * MIN;
  const rawRuns = [
    { run_id: "r-2", started_at: T0 - 2 * 86400000, ended_at: T0 - 2 * 86400000 + 30 * MIN, summary: JSON.stringify({ v: 4, events: ["E1"] }) },
    { run_id: "r-1", started_at: T0 - 1 * 86400000, ended_at: T0 - 1 * 86400000 + 30 * MIN, summary: JSON.stringify({ v: 4, events: ["E1"] }) },
    { run_id: "r0", started_at: T0, ended_at: T0 + 30 * MIN, summary: JSON.stringify({ v: 4, events: ["E1"] }) },
  ];
  const history = buildHistory(rawRuns, now, { excludeRunId: "r" });
  assert.ok(history.recurStreak >= 2, "历史连击应被识别，实际：" + history.recurStreak);

  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now }, history });
  assert.ok(p.diagnostics.history.days_active >= 2);
  assert.ok(p.events.some((e) => e.id === "E17"), "连续三天同一事件应判「跨天反复」");
});

test("上下文：平台侧分布只算主上下文（默认首页）", () => {
  const items = makeItems(60, { cats: ["游戏", "知识"] });
  const impressions = [
    ...makeImpressions(items.slice(0, 40), { gapSec: 9 }),
    ...makeImpressions(items.slice(40), { gapSec: 9 }).map((e) => ({ ...e, session_id: "s2", page_context: "video_related" })),
  ];
  const p = profileOf({ items, impressions });
  assert.equal(p.platform_ctx ?? p.diagnostics.platform.main_context, "home");
  assert.equal(p.diagnostics.platform.ctx_counts.video_related, 20);
  assert.equal(p.samples.impressions, 60, "总曝光含所有推荐上下文");
});

test("上下文：只刷了视频页时，主上下文退化为 video_related", () => {
  const items = makeItems(30, { cats: ["游戏", "知识"] });
  const impressions = makeImpressions(items, { gapSec: 9 }).map((e) => ({ ...e, page_context: "video_related" }));
  const p = profileOf({ items, impressions });
  assert.equal(p.diagnostics.platform.main_context, "video_related");
});

test("搜索曝光只计数，不进推荐分布", () => {
  const items = makeItems(40, { cats: ["游戏", "知识"] });
  const impressions = makeImpressions(items, { gapSec: 9 });
  const p = profileOf({ items, impressions, searches: [{ bvid: items[0].bvid, at: T0 + 1000 }] });
  assert.equal(p.samples.search_impressions, 0, "搜索曝光不计入推荐曝光");
  assert.equal(p.samples.searches, 1);
});

test("事件详解：state 与 strength 都合法，状态句存在，机制句可省略", () => {
  const { items, impressions } = heavyScenario(200);
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 40 * MIN } });
  for (const e of p.events) {
    assert.ok(["on", "hint"].includes(e.state), e.id + " state 非法：" + e.state);
    assert.ok(e.strength >= 0 && e.strength <= 1);
    assert.ok(typeof e.state_text === "string" && e.state_text.length > 0, e.id + " 缺状态句");
    assert.ok(e.mech == null || typeof e.mech === "string" && e.mech.trim().length > 0, e.id + " 机制句格式无效");
  }
});

test("一致性：结论里提到的事件都能在事件明细里找到", () => {
  const { items, impressions } = heavyScenario(200);
  const p = profileOf({ items, impressions, run: { runId: "r", startedAt: T0, now: T0 + 40 * MIN } });
  const ids = new Set(p.events.map((e) => e.id));
  for (const id of p.conclusion.used) {
    assert.ok(ids.has(id), "结论用了未成立的事件 " + id);
  }
  for (const id of p.conclusion.implied) {
    assert.ok(ids.has(id), "蕴含降级的事件应仍在明细里 " + id);
  }
});

test("口径：两栏同分母——「你」的注意力只算首页，不含视频页相关推荐", () => {
  const home = makeItems(60, { cats: ["游戏"] });
  const rel = Array.from({ length: 40 }, (_, i) => ({
    ...makeItems(1, { cats: ["知识"] })[0],
    bvid: "BVrel" + String(i).padStart(5, "0"),
    cat_l1: "知识",
  }));
  const items = [...home, ...rel];
  const homeImps = home.map((it, i) => ({
    bvid: it.bvid, at: T0 + i * 9000, visible_ms: 1200, visible_ratio: 1, gazed: true,
    focused: true, session_id: "s1", page_context: "home", rank: i + 1,
  }));
  const relImps = rel.map((it, i) => ({
    bvid: it.bvid, at: T0 + i * 9000, visible_ms: 1200, visible_ratio: 1, gazed: true,
    focused: true, session_id: "s2", page_context: "video_related", rank: i + 1,
  }));
  const p = profileOf({ items, impressions: [...homeImps, ...relImps] });

  // 平台侧只算首页（60 条），你那栏的注意力也必须只看首页，否则两列分母不同
  assert.equal(p.diagnostics.platform.main_context, "home");
  const you = (p.display.you ?? []).find((r) => r.slot === "you.attention");
  assert.ok(you, "应有一条注意力行");
  assert.match(you.text, /「游戏」占 100%/, "你侧应是首页的 100%，实际：" + you.text);
  assert.ok(!/「知识」/.test(you.text), "不得把相关推荐混进你侧：" + you.text);

  // 差多少要写进口径说明
  assert.ok((p.notes ?? []).some((n) => n.key === "other_context_note"), "应有相关推荐的口径说明");
});
test("数据区容量：行数超上限时被丢掉的事件计入 more，不能算成「重复覆盖」", () => {
  // 造一份"十链叠加"的数据：单一类目 + 重复供给 + 作者集中 + 头部集中 + 走查
  const n = 160;
  const items = [];
  const impressions = [];
  for (let i = 0; i < 40; i += 1) {
    items.push({
      bvid: "BV1" + String(i).padStart(9, "0"),
      title: "游戏 " + i,
      up_mid: i < 30 ? "0" : String(i % 5),
      up_name: "UP" + (i < 30 ? 0 : i % 5),
      duration_s: 300,
      view_count: i % 10 < 8 ? 2000000 : 500,
      pubdate_ts: T0 - 3600000,
      cat_l1: "游戏",
    });
  }
  for (let i = 0; i < n; i += 1) {
    impressions.push({
      bvid: "BV1" + String(i % 40).padStart(9, "0"),
      at: T0 + i * 11000,
      visible_ms: 1200,
      visible_ratio: 1,
      gazed: i % 4 === 0,
      focused: true,
      session_id: "s1",
      page_context: "home",
      rank: (i % 10) + 1,
    });
  }
  const p = profileOf({
    items,
    impressions,
    walkthrough: { closeSteps: 5, entryCount: 1 },
    run: { runId: "r", startedAt: T0, now: T0 + 60 * MIN },
  });
  assert.ok((p.display.it?.length ?? 0) >= 6, "它侧应已满 6 行");
  assert.ok(p.display.more > 0, "应有事件因容量被丢掉，" + "实际 more=" + p.display.more);

  // 不变量：成立的事件 = 展示的 + 重复覆盖的 + 缺证据的 + 因容量没展开的
  const shown = new Set([...(p.display.you ?? []), ...(p.display.it ?? [])].map((r) => r.eventId));
  const accounted = new Set([...shown, ...(p.display.covered ?? []), ...(p.display.missing ?? [])]);
  const rest = (p.events ?? []).map((e) => e.id).filter((id) => !accounted.has(id));
  assert.equal(p.display.more, rest.length, "more 应等于扣掉以上三类的剩余事件数");
});
