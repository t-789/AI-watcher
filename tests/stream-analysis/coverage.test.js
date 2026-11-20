import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildStreamAnalysisProfile } from "../../src/core/stream-analysis/index.js";
import { sentenceKeys } from "../../src/core/stream-analysis/wording.js";
import { storyIds } from "../../src/core/stream-analysis/story.js";

// 覆盖率测试：每个句子模板、每个摘要故事都必须至少能被一种"情形"触发。
// 对应"直接一部分永远不触发不太好"——它保证没有死模板。

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const readJSON = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const category = readJSON("config/stream-analysis/category.json");
const thresholds = readJSON("config/stream-analysis/thresholds.json");
const windowCfg = readJSON("config/stream-analysis/window.json");
const cfg = { ...thresholds, window: windowCfg.decision_window, categoryCount: category.count };

const T0 = 1794900000000;
const FIVE_CATS = ["游戏", "知识", "生活", "美食", "影视"];

function cards(n, opts = {}) {
  const cats = opts.cats ?? ["游戏", "知识"];
  return Array.from({ length: n }, (_, i) => ({
    bvid: "BV" + String(opts.seed ?? 0).padStart(3, "0") + String(i).padStart(6, "0"),
    title: "内容 " + i,
    up_mid: String(opts.upOf ? opts.upOf(i) : i % 3),
    up_name: "UP" + (opts.upOf ? opts.upOf(i) : i % 3),
    duration_s: 300,
    view_count: opts.viewOf ? opts.viewOf(i) : 1000 + i,
    pubdate_ts: T0 - (opts.ageHours ?? 3) * 3600000,
    is_ad: opts.adOf ? opts.adOf(i) : false,
    cat_l1: opts.catOf ? opts.catOf(i) : cats[i % cats.length],
  }));
}

function impressions(count, opts = {}) {
  const out = [];
  let t = T0;
  for (let i = 0; i < count; i += 1) {
    t += (opts.gapSec ?? 20) * 1000;
    out.push({
      bvid: opts.bvidOf ? opts.bvidOf(i) : "BV000" + String(i).padStart(6, "0"),
      at: opts.atOf ? opts.atOf(i, t) : t,
      visible_ms: opts.visibleMs ?? 5000,
      visible_ratio: 1,
      gazed: opts.gazeOf ? opts.gazeOf(i) : i % 2 === 0,
      focused: true,
      session_id: opts.sessionOf ? opts.sessionOf(i) : "s1",
      page_context: opts.pageContext ?? "home",
      rank: i + 1,
    });
  }
  return out;
}

function run(scenario) {
  return buildStreamAnalysisProfile({
    items: scenario.items ?? [],
    impressions: scenario.impressions ?? [],
    opens: scenario.opens ?? [],
    plays: scenario.plays ?? [],
    searches: [],
    run: scenario.run ?? { runId: "r", startedAt: T0, now: T0 + 90 * 60000 },
    cfg,
    walkthrough: scenario.walkthrough ?? null,
  });
}

const SCENARIOS = [];
const add = (name, fn) => SCENARIOS.push([name, fn]);

// 1) 空
add("empty", () => run({ items: [], impressions: [] }));

// 2) 正常浏览：会话多、有播放、有打开、5 个类别（不主导）
{
  const items = cards(80, { seed: 1, cats: FIVE_CATS });
  const imps = impressions(80, { bvidOf: (i) => items[i].bvid, sessionOf: (i) => "s" + Math.floor(i / 25) });
  const opens = imps.slice(0, 8).map((e) => ({ bvid: e.bvid, at: e.at + 200 }));
  const plays = imps.slice(0, 10).map((e, i) => ({ bvid: e.bvid, at: e.at + 300, play_seconds: 60 + i * 10, progress_ratio: i < 4 ? 0.95 : 0.4 }));
  add("normal", () => run({ items, impressions: imps, opens, plays }));
}

// 3) 长时连续 + 全部掠过（continuous_minutes / low_engage_continue / attention_drag / stuck 故事）
{
  const items = cards(160, { seed: 2, cats: FIVE_CATS, ageHours: 24 * 20, viewOf: (i) => 1000 + (i % 7) * 100 });
  const imps = impressions(160, { bvidOf: (i) => items[i].bvid, visibleMs: 900, gapSec: 25, gazeOf: () => false });
  add("stuck", () => run({ items, impressions: imps }));
}

// 4) 短时掠过（quick_skip 故事）
{
  const items = cards(40, { seed: 3, cats: FIVE_CATS, ageHours: 24 * 20 });
  const imps = impressions(40, { bvidOf: (i) => items[i].bvid, visibleMs: 900, gapSec: 12, gazeOf: () => false });
  add("quick_skip", () => run({ items, impressions: imps }));
}

// 5) 掠过 + 打开率极低 + 界面走查（pushed 故事）
{
  const items = cards(60, { seed: 4, cats: FIVE_CATS, ageHours: 24 * 20 });
  const imps = impressions(60, { bvidOf: (i) => items[i].bvid, visibleMs: 900, gapSec: 12, gazeOf: () => false });
  add("pushed", () => run({ items, impressions: imps, walkthrough: { closeSteps: 3, entryCount: 2 } }));
}

// 6) 窄 + 重重复（repeat_heavy / cat_top / narrow_repeat 故事）
{
  const items = cards(120, { seed: 5, catOf: (i) => (i % 12 === 0 ? "知识" : "游戏"), upOf: (i) => 1 + (i % 9) });
  const imps = impressions(120, { bvidOf: (i) => items[i % 24].bvid, gapSec: 6 });
  add("narrow_repeat", () => run({ items, impressions: imps }));
}

// 7) 轻度重复（repeat_rate 句）
{
  const items = cards(60, { seed: 6, cats: FIVE_CATS });
  const imps = impressions(60, { bvidOf: (i) => items[i < 50 ? i : i - 50].bvid });
  add("light_repeat", () => run({ items, impressions: imps }));
}

// 8) 单一作者连击（author_run）
{
  const items = cards(40, { seed: 7, cats: FIVE_CATS, upOf: () => 7 });
  add("author_run", () => run({ items, impressions: impressions(40, { bvidOf: (i) => items[i].bvid }) }));
}

// 9) 两个作者交替（author_one：HHI 高但连击不长）
{
  const items = cards(40, { seed: 8, cats: FIVE_CATS, upOf: (i) => i % 2 });
  add("author_one", () => run({ items, impressions: impressions(40, { bvidOf: (i) => items[i].bvid }) }));
}

// 10) 全新 + 不主导（fresh_24h + hot 故事）
{
  const items = cards(120, { seed: 9, cats: FIVE_CATS, ageHours: 2 });
  add("fresh", () => run({ items, impressions: impressions(120, { bvidOf: (i) => items[i].bvid }) }));
}

// 11) 陈旧（fresh_old）
{
  const items = cards(40, { seed: 10, cats: FIVE_CATS, ageHours: 24 * 30 });
  add("old", () => run({ items, impressions: impressions(40, { bvidOf: (i) => items[i].bvid }) }));
}

// 12) 头部化（headiness + head_only 故事）：不主导、不新鲜，避免被前面的故事抢走
{
  const items = cards(60, { seed: 11, cats: FIVE_CATS, ageHours: 24 * 20, viewOf: (i) => (i < 48 ? 9_000_000 : 100) });
  add("heady", () => run({ items, impressions: impressions(60, { bvidOf: (i) => items[i].bvid }) }));
}

// 13) 广告（gap_ad）
{
  const items = cards(60, { seed: 12, cats: FIVE_CATS, adOf: (i) => i % 20 === 5 });
  add("ads", () => run({ items, impressions: impressions(60, { bvidOf: (i) => items[i].bvid }) }));
}

// 14) 界面走查（structure_steps / options_count）
{
  const items = cards(60, { seed: 13, cats: FIVE_CATS });
  add("walkthrough", () => run({ items, impressions: impressions(60, { bvidOf: (i) => items[i].bvid }), walkthrough: { closeSteps: 3, entryCount: 2 } }));
}

// 15) 类别全未知（blind 故事）
{
  const items = cards(40, { seed: 14, catOf: () => null });
  add("blind", () => run({ items, impressions: impressions(40, { bvidOf: (i) => items[i].bvid }) }));
}

// 16) 深夜（night_span）
{
  const items = cards(40, { seed: 15, cats: FIVE_CATS });
  const nightBase = new Date(T0);
  nightBase.setHours(2, 10, 0, 0);
  const imps = impressions(40, { bvidOf: (i) => items[i].bvid, atOf: (i) => nightBase.getTime() + i * 60000 });
  add("night", () => run({ items, impressions: imps }));
}

// 17) 节奏变化（rhythm_shift：后半段明显更快）
{
  const items = cards(60, { seed: 16, cats: FIVE_CATS });
  const imps = impressions(60, { bvidOf: (i) => items[i].bvid, atOf: (i) => T0 + (i < 30 ? i * 40000 : 30 * 40000 + (i - 30) * 3000) });
  add("rhythm", () => run({ items, impressions: imps }));
}

// 18) 视频页相关推荐（related_count + context_note）
{
  const items = cards(90, { seed: 17, cats: FIVE_CATS });
  const home = impressions(50, { bvidOf: (i) => items[i].bvid, pageContext: "home" });
  const related = impressions(20, { bvidOf: (i) => items[50 + i].bvid, pageContext: "video_related" });
  add("related", () => run({ items, impressions: [...home, ...related] }));
}

// 19) 平台可能归类（persona：≥100 曝光 + 集中）
{
  const items = cards(120, { seed: 18, catOf: (i) => (i % 10 === 0 ? "知识" : "游戏") });
  add("persona", () => run({ items, impressions: impressions(120, { bvidOf: (i) => items[i].bvid }) }));
}

// 20) 新类目（novelty）
{
  const items = cards(60, { seed: 19, catOf: (i) => (i < 30 ? "游戏" : i < 45 ? "知识" : "美食") });
  add("novelty", () => run({ items, impressions: impressions(60, { bvidOf: (i) => items[i].bvid }) }));
}

// 21) 前后段注意力变化（shift_session）：前半段全 A、后半段全 B，全部注视
{
  const items = cards(60, { seed: 20, catOf: (i) => (i < 30 ? "游戏" : "知识") });
  const imps = impressions(60, { bvidOf: (i) => items[i].bvid, gazeOf: () => true });
  add("shift", () => run({ items, impressions: imps }));
}

// ---------- 汇总 ----------

const fired = new Set();
const firedStories = new Set();
const perScenario = [];
for (const [name, fn] of SCENARIOS) {
  const p = fn();
  const keys = (p.sentences ?? []).map((s) => s.key);
  keys.forEach((k) => fired.add(k));
  firedStories.add(p.summary.story);
  perScenario.push({ name, keys, story: p.summary.story, blocks: (p.blocks ?? []).map((b) => b.id + b.sentences.length) });
}

test("句子覆盖率：每一条模板都能被至少一种情形触发（不允许死模板）", () => {
  const all = sentenceKeys();
  const missed = all.filter((k) => !fired.has(k));
  assert.deepEqual(missed, [], "这些句子模板从未被触发：" + missed.join(", "));
});

test("故事覆盖率：每一个摘要故事都能被触发", () => {
  const missed = storyIds().filter((id) => !firedStories.has(id));
  assert.deepEqual(missed, [], "这些故事从未被触发：" + missed.join(", "));
});

test("空态单独成立：空数据只出那一句，不出别的", () => {
  const p = run({ items: [], impressions: [] });
  assert.equal(p.sentences.length, 1);
  assert.equal(p.sentences[0].key, "empty_state");
});

test("覆盖率报告（跑测试时打印，便于人工核对）", () => {
  const all = sentenceKeys();
  const lines = [""];
  lines.push("场景 → 触发情况：");
  for (const s of perScenario) {
    lines.push("  " + s.name.padEnd(14) + " story=" + s.story.padEnd(14) + " 块=" + (s.blocks.join(",") || "无") + " | " + s.keys.join(","));
  }
  const missed = all.filter((k) => !fired.has(k));
  lines.push("");
  lines.push("句子模板覆盖：" + (all.length - missed.length) + "/" + all.length + (missed.length ? "  未触发：" + missed.join(",") : ""));
  lines.push("故事覆盖：" + firedStories.size + "/" + storyIds().length);
  console.log(lines.join("\n"));
  assert.ok(true);
});
