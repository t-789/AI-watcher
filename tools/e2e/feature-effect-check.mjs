// 功能真效验收：证明「类目识别」真的改变了产品输出，而不是只让一个数字变好看。
//
// 做两件事：
//   1. 真机跑一遍（隔离环境、未登录、真滚首页 + 点开两个视频），设了目标，然后读 /api/mine/profile，
//      检查判定层是不是真的产出了结论、解读语义单元、概览建议，而不是 abstain。
//   2. 同一批行数据做 A/B：把 cat_l1 全抹掉再跑一遍判定层，看结论会不会变。
//      如果抹掉类目和保留类目输出一样，说明类目对输出没有影响，这个功能就是"看着成功"。
//
// 用法：node tools/e2e/feature-effect-check.mjs

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";
import { loadBaseline } from "../../src/core/stream-analysis/baseline.js";
import { buildFacts } from "../../src/core/stream-analysis/facts.js";
import { buildFeatures } from "../../src/core/stream-analysis/features.js";
import { buildInternal } from "../../src/core/stream-analysis/internal.js";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
try { require.resolve("puppeteer-core"); } catch {
  console.error("缺少 puppeteer-core：mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core");
  process.exit(2);
}
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT, runDir: RUN } = await setupE2E({ name: "effect", defaultCdpPort: 9417 });
const api = async (p, init) => fetch(BASE + p, init).then((r) => r.json());
const post = (p, body) => api(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const log = (...a) => console.log(...a);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  — " + detail : ""));
};

const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
try {
  // 先设目标：走主模块的目标接口，浏览分析从主模块读同一份目标。
  await post("/api/goal", {
    goal_text: "我想多看科技和科普类的内容，少看纯娱乐",
    goal_topics: [{ t: "tech", w: 1 }, { t: "science", w: 1 }],
    intent_mode: "relax",
    defer_analysis: true,
  });

  chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
    "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=" + CDP, "--user-data-dir=" + PROFILE, "--enable-unsafe-extension-debugging", "about:blank"],
  { stdio: ["ignore", "pipe", "pipe"] });
  const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/[^\s]+)/, { timeout: 20000 });
  chrome.stdout.resume();
  chrome.stderr.resume();
  browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
  const cdp = await browser.target().createCDPSession();
  await cdp.send("Extensions.loadUnpacked", { path: EXT });
  await sleep(1500);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(4000);
  // 滚动 + 把鼠标停在卡片上：采集器把"连续达标 ≥1 秒且指针在卡上"才算注视，
  // 不hover 的话 gazed 永远是 0，判定层只能 abstain(no_signals)。
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.85)));
    await sleep(1200);
    const boxes = await page.evaluate(() => [...document.querySelectorAll(".bili-video-card")]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.top > 0 && r.bottom < window.innerHeight && r.width > 100)
      .slice(0, 2)
      .map((r) => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) })));
    for (const b of boxes) {
      await page.mouse.move(b.x, b.y);
      await sleep(1600);
    }
    await sleep(800);
  }
  // 两个"划走"（播放不到 3 秒就离开）+ 两个"看进去"（播 22 秒）
  const plan = [{ seconds: 2 }, { seconds: 2 }, { seconds: 22 }, { seconds: 22 }];
  for (const [round, step] of plan.entries()) {
    await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await sleep(3000);
    const href = await page.evaluate(() => {
      const links = [...document.querySelectorAll("a[href*='/video/BV']")].filter((a) => a.offsetParent !== null);
      return links.length ? links[links.length - 1].href.split("?")[0] : null;
    });
    if (!href) break;
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 60000 });
    await sleep(2500);
    await page.evaluate(async () => {
      const v = document.querySelector("video");
      if (!v) return;
      try { v.muted = true; await v.play(); } catch { /* 自动播放被拦就拉倒 */ }
    });
    await sleep(step.seconds * 1000);
    const played = await page.evaluate(() => {
      const v = document.querySelector("video");
      return v ? { t: Math.round(v.currentTime), paused: v.paused } : null;
    });
    log("视频 " + round + "（计划 " + step.seconds + " 秒）实际 " + JSON.stringify(played));
  }
  await sleep(3000);

  // 目标刚设时会被 W_MIN_DAYS 判成"目标太新"，把目标时间往回调三天（只动这个临时库）。
  // 主模块的目标表在 aiwatcher.db 的 goal 表；浏览分析自己的版本史在 mine.db 的 goal_history。
  const mainDb = join(DATA, "aiwatcher.db");
  const mineDb = join(DATA, "mine.db");
  const back = 3 * 86400000;
  for (const [file, sql] of [
    [mainDb, "UPDATE goal SET updated_at = updated_at - " + back],
    [mineDb, "UPDATE goal_history SET updated_at = updated_at - " + back],
  ]) {
    try {
      const db = new DatabaseSync(file);
      db.exec(sql);
      db.close();
    } catch (error) {
      log("回填目标时间失败（" + file + "）：" + (error?.message ?? error));
    }
  }

  const prof = await api("/api/mine/profile");
  const verdict = prof?.verdict ?? null;
  const discourse = Array.isArray(prof?.discourse) ? prof.discourse : [];
  const overview = prof?.overview ?? null;

  // 从导出里算真实已知率（与产品指标同口径：计入统计的曝光条数里能归类的比例）
  const text = await fetch(BASE + "/api/mine/export").then((r) => r.text());
  const rows = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const items = rows.filter((r) => r.kind === "items");
  const impressions = rows.filter((r) => r.kind === "impressions");
  const byBvid = new Map(items.map((r) => [r.bvid, r]));
  const seen = [...new Map(impressions.filter((r) => byBvid.has(r.bvid)).map((r) => [r.bvid, byBvid.get(r.bvid)])).values()];
  const known = seen.filter((r) => r.cat_l1);
  const knownRate = seen.length ? known.length / seen.length : 0;
  const classCounts = {};
  for (const r of known) classCounts[r.cat_l1] = (classCounts[r.cat_l1] ?? 0) + 1;

  log("曝光视频 " + seen.length + " 条，判出类目 " + known.length + "（" + (knownRate * 100).toFixed(1) + "%），类别 " + JSON.stringify(classCounts));
  check("真机已知率 ≥ 50%", knownRate >= 0.5, (knownRate * 100).toFixed(1) + "%");
  check("判出的类目不止一类", Object.keys(classCounts).length >= 2, Object.keys(classCounts).join("/"));

  check("判定层有结论（不是因类目 abstain）",
    verdict?.state !== "abstain" || !["cat_unknown", "cat_unavailable"].includes(String(verdict?.reason)),
    JSON.stringify({ state: verdict?.state, reason: verdict?.reason }));
  check("解说语义单元非空", discourse.length > 0, String(discourse.length) + " 条：" + discourse.slice(0, 2).map((u) => u.claim).join(" / "));
  const overviewBlocks = [overview?.search?.length ? "search" : null, overview?.candidates?.length ? "candidates" : null, overview?.progress ? "progress" : null].filter(Boolean);
  check("概览至少一块有内容", overviewBlocks.length > 0, overviewBlocks.join("/"));

  // ---- A/B：同一批行，把类目抹掉再跑一遍判定层 ----
  const loaded = loadStreamAnalysisConfig();
  const baseline = loadBaseline(JSON.parse(readFileSyncSafe(join(ROOT, "config/stream-analysis/baseline.json"))));
  const goalRow = rows.filter((r) => r.kind === "goal_history").sort((a, b) => (a.version ?? 0) - (b.version ?? 0)).pop() ?? null;
  const runRow = rows.filter((r) => r.kind === "runs").pop() ?? null;
  const inputOf = (nullCats) => ({
    items: items.map((r) => ({ ...r, cat_l1: nullCats ? null : r.cat_l1, cat_source: nullCats ? "unknown" : r.cat_source })),
    impressions: impressions.map((r) => ({ ...r })),
    opens: rows.filter((r) => r.kind === "opens"),
    plays: rows.filter((r) => r.kind === "plays"),
    searches: rows.filter((r) => r.kind === "searches"),
    goal: goalRow,
    run: { runId: runRow?.run_id ?? "effect", startedAt: runRow?.started_at ?? null, now: Date.now() },
    cfg: loaded.cfg,
    baseline,
  });
  const runInternal = (nullCats) => {
    const facts = buildFacts(inputOf(nullCats));
    const feats = buildFeatures(facts, baseline);
    return buildInternal(facts, feats, baseline, {});
  };
  const withCats = runInternal(false);
  const withoutCats = runInternal(true);
  const describe = (built) => JSON.stringify({
    state: built?.verdict?.state, reason: built?.verdict?.reason,
    units: (built?.discourse ?? []).length,
    search: (built?.overview?.search ?? []).length,
  });
  log("\nA/B（同一批行数据）");
  log("  有类目：" + describe(withCats));
  log("  无类目：" + describe(withoutCats));
  check("抹掉类目后判定层输出确实变了",
    describe(withCats) !== describe(withoutCats),
    "有类目 vs 无类目");
  check("抹掉类目后结论变弱或变成 abstain",
    withoutCats?.verdict?.state === "abstain" || (withoutCats?.overview?.search ?? []).length < (withCats?.overview?.search ?? []).length
      || (withoutCats?.discourse ?? []).length < (withCats?.discourse ?? []).length,
    JSON.stringify({ with: withCats?.verdict?.state, without: withoutCats?.verdict?.state }));

  const failed = results.filter((r) => !r.ok);
  log("\n" + (failed.length ? "FAIL " + failed.length + " 项" : "全部 " + results.length + " 项 PASS"));
  log("验收目录 " + RUN);
  process.exitCode = failed.length ? 1 : 0;
} finally {
  try { await browser?.close(); } finally {
    chrome?.kill("SIGTERM");
    srv.kill("SIGTERM");
  }
}

function readFileSyncSafe(file) {
  const { readFileSync } = require("node:fs");
  return readFileSync(file, "utf8");
}
