import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildStreamAnalysisProfile } from "../../src/core/stream-analysis/index.js";
import { createClassifier, knownRate } from "../../src/core/stream-analysis/category.js";
import { normalizedEntropy, median, quantile, hhi, variationDistance, toDistribution } from "../../src/core/stream-analysis/metrics.js";
import { describeSituation, sampleLevel, knownLevel } from "../../src/core/stream-analysis/situation.js";
import { buildSentences, sentenceKeys, EMPTY_SENTENCE } from "../../src/core/stream-analysis/wording.js";
import { pickStory, storyIds } from "../../src/core/stream-analysis/story.js";
import { pct, secs, mins, entropy as fmtEntropy, clip } from "../../src/core/stream-analysis/format.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const readJSON = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

const category = readJSON("config/stream-analysis/category.json");
const thresholds = readJSON("config/stream-analysis/thresholds.json");
const windowCfg = readJSON("config/stream-analysis/window.json");
const cfg = { ...thresholds, window: windowCfg.decision_window, categoryCount: category.count };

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

function profileOf({ items, impressions, opens = [], plays = [], run, walkthrough = null }) {
  return buildStreamAnalysisProfile({
    items,
    impressions,
    opens,
    plays,
    searches: [],
    run: run ?? { runId: "run-1", startedAt: T0, now: T0 + 60 * MIN },
    cfg,
    walkthrough,
  });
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

// ---------- 空态 ----------

test("空态：一条曝光都没有时，只有那句空态，且不报错", () => {
  const p = profileOf({ items: [], impressions: [] });
  assert.equal(p.samples.empty, true);
  assert.equal(p.situation.S, "S0");
  assert.deepEqual(p.blocks, []);
  assert.equal(p.sentences.length, 1);
  assert.equal(p.sentences[0].key, EMPTY_SENTENCE.key);
  assert.equal(p.summary.story, "empty");
  assert.ok(p.notes.length >= 2);
});

// ---------- 正常态 ----------

test("正常态：能出 A/B/C 三块，且句子顺序稳定", () => {
  const items = makeItems(60);
  const impressions = makeImpressions(items, { gazeRatio: 0.5 });
  const p = profileOf({ items, impressions });
  assert.equal(p.situation.S, "S2");
  assert.ok(p.blocks.length >= 2, "至少两块有内容");
  const keys = p.sentences.map((s) => s.key);
  assert.ok(keys.includes("imp_count"));
  assert.ok(keys.includes("attention_top"));
  // 每个块都有标题且不为空
  for (const b of p.blocks) {
    assert.ok(b.title && b.sentences.length > 0);
  }
  // 确定性：同样输入两次，逐字节相同
  const p2 = profileOf({ items, impressions });
  assert.equal(JSON.stringify(p.sentences), JSON.stringify(p2.sentences));
  assert.equal(p.summary.text, p2.summary.text);
});

test("句子契约：每条都有 key/block/text/vars，且 vars 能反算文本里的数字", () => {
  const items = makeItems(120);
  const impressions = makeImpressions(items, { gazeRatio: 0.5, visibleMs: 2000 });
  const p = profileOf({ items, impressions });
  for (const s of p.sentences) {
    assert.ok(s.key && s.block && s.text, "缺少必需字段: " + JSON.stringify(s));
    assert.equal(typeof s.vars, "object");
    // 文本里的每个数字（百分比/条数/秒）都应当能在 vars 里找到来源
    const nums = (s.text.match(/\d+/g) ?? []).map(Number);
    const sources = Object.values(s.vars)
      .map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null))
      .filter((v) => v != null);
    for (const n of nums) {
      const ok = sources.some((v) => {
        const candidates = [v, v * 100, Math.round(v * 100), Math.round(v), Math.round(v / 1000), Math.round(v * 1000)];
        return candidates.some((c) => Math.abs(c - n) <= 1);
      });
      assert.ok(ok, `句子 ${s.key} 的数字 ${n} 在 vars 里找不到来源: ${JSON.stringify(s.vars)}`);
    }
  }
});

test("互斥：重复/作者各自只出一条", () => {
  const items = makeItems(80); // 2 个类别交替
  // 让 bvid 大量重复 → 重复率 > 0.35
  const impressions = [];
  for (let i = 0; i < 80; i += 1) {
    const it = items[i % 20];
    impressions.push({ bvid: it.bvid, at: T0 + i * 20000, visible_ms: 3000, gazed: i % 2 === 0, session_id: "s1" });
  }
  const p = profileOf({ items, impressions });
  const repeatKeys = p.sentences.filter((s) => s.key.startsWith("repeat_")).map((s) => s.key);
  assert.equal(repeatKeys.length, 1, "重复类句子只能出一条，实际：" + repeatKeys.join(","));
  const authorKeys = p.sentences.filter((s) => s.key.startsWith("author_")).map((s) => s.key);
  assert.ok(authorKeys.length <= 1, "作者类句子最多一条");
});

test("类别全未知：依赖类目的句子全部闭嘴，摘要切成 blind，口径说明里交代原因", () => {
  const items = makeItems(60).map((it) => ({ ...it, cat_l1: null }));
  const impressions = makeImpressions(items, { gazeRatio: 0.5 });
  const p = profileOf({ items, impressions });
  assert.equal(p.situation.K, "K0");
  const catKeys = ["attention_top", "attention_second", "attention_level", "dist_diff", "gap_k", "persona", "novelty"];
  for (const k of catKeys) {
    assert.ok(!p.sentences.some((s) => s.key === k), "类别瞎时不该出 " + k);
  }
  assert.equal(p.summary.story, "blind");
  assert.ok(p.notes.some((n) => n.key === "known_note"), "必须常显一句说明为什么没有分布");
});

test("截断：块内句子不超过上限", () => {
  const items = makeItems(150);
  const impressions = makeImpressions(items, { gazeRatio: 0.5 });
  const p = profileOf({ items, impressions });
  for (const b of p.blocks) {
    const limit = { A: 6, B: 5, C: 6 }[b.id];
    assert.ok(b.sentences.length <= limit, `块 ${b.id} 超限: ${b.sentences.length}`);
  }
});

test("故事：窄且重复时选 narrow_repeat", () => {
  const items = makeItems(120).map((it, i) => ({ ...it, cat_l1: i % 10 === 0 ? "知识" : "游戏" }));
  const impressions = [];
  for (let i = 0; i < 120; i += 1) {
    const it = items[i % 30]; // 高度重复
    impressions.push({ bvid: it.bvid, at: T0 + i * 15000, visible_ms: 2500, gazed: i % 3 === 0, session_id: "s1" });
  }
  const p = profileOf({ items, impressions });
  assert.equal(p.situation.cat, "dominant");
  assert.equal(p.situation.rep, "heavy");
  assert.equal(p.summary.story, "narrow_repeat");
});

test("故事：正常数据落到 normal 或其它已知故事，绝不返回 undefined", () => {
  const ids = new Set(storyIds());
  const items = makeItems(40, { cats: ["游戏", "知识", "生活", "美食", "影视", "音乐"] });
  const impressions = makeImpressions(items, { gazeRatio: 0.6, visibleMs: 6000, gapSec: 30 });
  const p = profileOf({ items, impressions });
  assert.ok(ids.has(p.summary.story), "未知故事 id: " + p.summary.story);
  assert.ok(p.summary.text.length > 0);
});

test("结构走查：填了关闭步数才出 structure_steps", () => {
  const items = makeItems(40);
  const impressions = makeImpressions(items);
  const without = profileOf({ items, impressions });
  assert.ok(!without.sentences.some((s) => s.key === "structure_steps"));
  const withWalk = profileOf({ items, impressions, walkthrough: { closeSteps: 3, entryCount: 2 } });
  assert.ok(withWalk.sentences.some((s) => s.key === "structure_steps"));
  assert.ok(withWalk.sentences.some((s) => s.key === "options_count"));
});

test("模板自检：所有 key 唯一，且每条 sentence 的 key 都在模板表里", () => {
  const keys = sentenceKeys();
  assert.equal(new Set(keys).size, keys.length, "模板 key 有重复");
  const items = makeItems(120);
  const impressions = makeImpressions(items, { gazeRatio: 0.5 });
  const p = profileOf({ items, impressions, walkthrough: { closeSteps: 3, entryCount: 2 } });
  for (const s of p.sentences) {
    if (s.key === "empty_state") continue;
    assert.ok(keys.includes(s.key), "出现了未注册的句子 key: " + s.key);
  }
});

// ---------- 页面上下文：首页推荐 vs 视频页相关推荐 ----------

function withContext(imps, ctx) {
  return imps.map((e) => ({ ...e, page_context: ctx }));
}

test("上下文：平台侧分布只算主上下文（默认首页），视频页相关推荐不进主分布", () => {
  const items = makeItems(60);
  const home = withContext(makeImpressions(items.slice(0, 40), { gazeRatio: 0.5 }), "home");
  const related = withContext(makeImpressions(items.slice(40, 60), { gazeRatio: 0.5 }), "video_related");
  const p = profileOf({ items, impressions: [...home, ...related] });

  assert.equal(p.diagnostics.platform.main_context, "home");
  assert.equal(p.diagnostics.platform.ctx_counts.home, 40);
  assert.equal(p.diagnostics.platform.ctx_counts.video_related, 20);
  // 平台侧指标分母只有 home 的 40 条
  assert.equal(p.diagnostics.platform.repeat_rate, 0);
  assert.ok(p.sentences.some((s) => s.key === "related_count"), "应单独报告相关推荐条数");
  const rel = p.sentences.find((s) => s.key === "related_count");
  assert.match(rel.text, /20 条/);
  assert.ok(p.notes.some((n) => n.key === "context_note"), "必须说明分布只算哪一部分");
});

test("上下文：只刷了视频页时，主上下文退化为 video_related 而不是假装是首页", () => {
  const items = makeItems(40);
  const related = withContext(makeImpressions(items, { gazeRatio: 0.5 }), "video_related");
  const p = profileOf({ items, impressions: related });
  assert.equal(p.diagnostics.platform.main_context, "video_related");
  assert.ok(p.notes.some((n) => n.key === "context_note"));
});

test("上下文：相关推荐不足 5 条时不单独出句子（避免噪音）", () => {
  const items = makeItems(60);
  const home = withContext(makeImpressions(items.slice(0, 50)), "home");
  const related = withContext(makeImpressions(items.slice(50, 53)), "video_related");
  const p = profileOf({ items, impressions: [...home, ...related] });
  assert.ok(!p.sentences.some((s) => s.key === "related_count"));
});
test("搜索曝光只计数，不单独生成推荐画像，也不改变混合样本的推荐分母", () => {
  const items = makeItems(30);
  const search = withContext(makeImpressions(items, { gazeRatio: 1 }), "search");
  const onlySearch = profileOf({ items, impressions: search });
  assert.equal(onlySearch.samples.search_impressions, 30);
  assert.equal(onlySearch.samples.impressions, 0);
  assert.equal(onlySearch.samples.gazed, 0);
  assert.equal(onlySearch.diagnostics.platform.main_context, null);
  assert.equal(onlySearch.diagnostics.platform.entropy, null);
  assert.equal(onlySearch.blocks.length, 0);
  assert.match(onlySearch.summary.text, /推荐样本暂不足/);

  const related = withContext(makeImpressions(items.slice(0, 5)), "video_related");
  const mixed = profileOf({ items, impressions: [...search, ...related] });
  assert.equal(mixed.diagnostics.platform.main_context, "video_related");
  assert.equal(mixed.samples.impressions, related.length);
  assert.equal(mixed.samples.search_impressions, search.length);
});
