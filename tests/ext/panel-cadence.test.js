// 取数节奏（2026-12-14 用户报障后定下）：**打开期间不自己刷新**。
//
// 用户的场景：打开「浏览分析」不动，过一小会儿后端又请求一次模型，写出来的话几乎一样。
// 根因是 2 秒轮询 + 概览按 15 秒判旧 + 服务端按含数字的哈希判身份。改法：分析侧改成
// 「打开一次（fresh）/ 手动刷新 / 关掉再开」事件驱动；推荐观察那条 20 秒节拍保留（它按指纹缓存，不会重复调模型）。
//
// 这几条是**源码级的静态约定**，不需要浏览器就能守；真机行为由 `counter/调优/harness/probe-panel-acceptance.mjs`
// 与 `tools/e2e/refresh-check.mjs` 覆盖。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PANEL = readFileSync(new URL("../../extension/content/stream-analysis-panel.js", import.meta.url), "utf8");
const OVERLAY = readFileSync(new URL("../../extension/content/overlay.js", import.meta.url), "utf8");
const BACKGROUND = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");

test("浏览分析面板没有固定节拍（不许再出现 setInterval）", () => {
  assert.ok(!/setInterval\(/.test(PANEL), "面板里出现了 setInterval：打开期间会自己刷新");
});

test("面板打开时取的是 fresh（用户主动要一次新结论）", () => {
  assert.ok(PANEL.includes('type: "mineProfile", fresh: true'), "面板打开时没有带 fresh:true");
  assert.ok(/if \(!loaded\) void load\(true\)/.test(PANEL), "面板没有按「本次打开还没取过」这个条件取数");
});

test("面板只在本次打开取一次，取过就不再自动取", () => {
  // loaded 必须在等结果之前置位：请求还在路上时再画一次，不该再发一次。
  const loadBody = PANEL.match(/async function load\(fresh\) \{[\s\S]*?\n  \}/);
  assert.ok(loadBody, "找不到 load()");
  assert.match(loadBody[0], /loaded = true;[\s\S]*await refresh\(/, "loaded 必须在 await 之前置位");
});

test("解读还在生成时追取有上限（不是无限轮询）", () => {
  const max = PANEL.match(/const PENDING_POLL_MAX = (\d+);/);
  assert.ok(max, "缺少 PENDING_POLL_MAX");
  assert.ok(Number(max[1]) > 0 && Number(max[1]) <= 20, "追取上限不合理：" + max[1]);
  assert.match(PANEL, /pollLeft -= 1;/, "追取没有递减计数");
  assert.match(PANEL, /if \(!profile \|\| profile\.expression\?\.reason !== "pending" \|\| pollLeft <= 0\) return;/, "追取没有按条件停下");
});

test("抽屉只有真的从关到开才算新的一轮", () => {
  assert.ok(OVERLAY.includes("analysisApi?.newSession?.()"), "抽屉打开时没有通知面板开始新的一轮");
  const block = OVERLAY.match(/if \(open\) \{[\s\S]*?\n    \} else \{/);
  assert.ok(block, "找不到 setOpen 的打开分支");
  assert.match(block[0], /if \(changed\) \{[\s\S]*newSession/, "newSession 必须在 changed 分支里：重复点球不该重取");
});

test("概览一个打开周期只取一次，而且看不见就不取", () => {
  assert.match(OVERLAY, /const stale = !ui\.streamOverview;/, "概览还在按时间判旧");
  assert.match(OVERLAY, /if \(selectedTab !== "profile" \|\| observationView !== "profile"\) return;/, "概览没做可见性判断");
});

test("推荐观察那条 20 秒节拍照旧保留（它按指纹缓存，不会重复调模型）", () => {
  assert.match(OVERLAY, /setInterval\(\(\) => \{\s*\n\s*if \(!ui\.open\) return;\s*\n\s*refreshProfile\(\)\.catch\(\(\) => \{\}\);\s*\n\s*\}, 20000\);/, "推荐观察的 20 秒刷新被删了");
});

test("background 把 fresh 翻成 ?fresh=1", () => {
  assert.ok(BACKGROUND.includes('"/api/mine/profile" + (msg && msg.fresh ? "?fresh=1" : "")'), "background 没有转发 fresh");
});
