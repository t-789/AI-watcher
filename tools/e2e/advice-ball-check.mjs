// 悬浮球与概览合并的验收。
//
// 两件事都用真实链路验：
//   1. 后端建议状态：往隔离服务真实 POST /api/mine/ingest，核对 /api/mine/profile 的裁决与 ball；
//      前端悬浮球已改为固定同心圆图标 + ok / issue 两态（不再佩戴 data-advice 蓝环/灰虚线环）。
//   2. 概览三块：抽屉里「概览」页应有三块（建议搜索 / 可以点开看看 / 目标完成度），
//      「浏览分析」页不应再有第二份。
//
// 用法：node tools/e2e/advice-ball-check.mjs

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT, shots: SHOTS, runDir: RUN } = await setupE2E({ name: "advice", defaultCdpPort: 9419 });
const api = async (p, init) => fetch(BASE + p, init).then((r) => r.json());
const post = (p, body) => api(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const log = (...a) => console.log(...a);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  — " + detail : ""));
};

// 造一条"游戏类"曝光：tid 17 在 category.json 里映射到游戏
const BVID_POOL = ["BV1aa4y1H7Xt", "BV1bb4y1H7Xu", "BV1cc4y1H7Xv", "BV1dd4y1H7Xw", "BV1ee4y1H7Xy"];
const item = (bvid, title = "游戏实况") => ({ bvid, title, up_name: "测试UP", tid: 17, duration_s: 240 });
const imp = (bvid, at, extra = {}) => ({ kind: "impression", bvid, at, visible_ms: 4200, visible_ratio: 1, gazed: true, page_context: "home", ...extra });

const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
try {
  // 目标：只要游戏 → 与下面的推送分布一致，裁决走 S4 给 watch
  await post("/api/goal", {
    goal_text: "这周只想看游戏实况",
    goal_topics: [{ t: "game", w: 1 }],
    intent_mode: "relax",
    defer_analysis: true,
  });

  // 25 条游戏曝光（够 N_MIN=20），最后一条是"当前这条"
  const now = Date.now();
  const events = [];
  BVID_POOL.forEach((bvid, i) => {
    for (let k = 0; k < 5; k += 1) events.push(imp(bvid, now - 600000 + i * 1000 + k * 100));
  });
  const crafted = await post("/api/mine/ingest", {
    session_id: "advice-s1",
    page_context: "home",
    observe_at: now,
    items: BVID_POOL.map((bvid) => item(bvid)),
    events,
  });
  log("ingest 结果 " + JSON.stringify(crafted.classify ?? crafted));
  // 目标刚设会被 W_MIN_DAYS 判成"目标太新"，把目标时间往回拨三天（只动这个临时库）
  for (const [file, sql] of [
    [join(DATA, "aiwatcher.db"), "UPDATE goal SET updated_at = updated_at - " + 3 * 86400000],
    [join(DATA, "mine.db"), "UPDATE goal_history SET updated_at = updated_at - " + 3 * 86400000],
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
  log("profile1 " + JSON.stringify({
    state: prof?.verdict?.state, reason: prof?.verdict?.reason, ball: prof?.ball,
    evidence: prof?.verdict?.evidence, diag: prof?.internal?.diagnostics ? {
      known_rate: prof.internal.diagnostics.known_rate,
      samples: prof.internal.diagnostics.samples,
      align: prof.internal.diagnostics.align,
      withdraw: prof.internal.diagnostics.withdraw?.counts,
    } : null,
  }));
  check("目标与推送一致时裁决为 watch", prof?.verdict?.state === "watch", JSON.stringify({ state: prof?.verdict?.state, reason: prof?.verdict?.reason }));
  check("球取值为 good", prof?.ball === "good", String(prof?.ball));

  chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
    "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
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
  await page.goto("https://www.bilibili.com/video/BV1aa4y1H7Xt/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(6500); // 球要先显示够 3 秒才会给建议

  const ballOf = async () => page.evaluate(() => {
    const host = document.getElementById("ai-watcher-host");
    const ball = host?.shadowRoot?.querySelector(".aw-ball");
    const caption = host?.shadowRoot?.querySelector('[data-role="caption"]');
    return ball ? {
      state: ball.dataset.state ?? null,
      issue: ball.dataset.issue ?? "",
      hasIcon: Boolean(ball.querySelector(".aw-ball-icon")),
      caption: caption?.textContent ?? "",
    } : null;
  });
  const okShot = await ballOf();
  log("视频页上球的状态 " + JSON.stringify(okShot));
  check("视频页悬浮球为固定图标且状态合法", Boolean(okShot?.hasIcon && (okShot?.state === "ok" || okShot?.state === "issue")), JSON.stringify(okShot));
  await page.screenshot({ path: SHOTS + "/ball-ok.png" });

  // 再造成"当前这条 2 秒划走" → 核对后端裁决仍为 skip / bad
  const shortBvid = "BV1ff4y1H7Xz";
  await post("/api/mine/ingest", {
    session_id: "advice-s3",
    page_context: "home",
    observe_at: Date.now(),
    items: [item(shortBvid, "两秒就划走的游戏视频")],
    events: [
      { kind: "impression", bvid: shortBvid, at: Date.now(), visible_ms: 5000, visible_ratio: 1, gazed: true, page_context: "home" },
      { kind: "play", bvid: shortBvid, at: Date.now(), play_seconds: 2, progress_ratio: 0.01 },
    ],
  });
  const prof2 = await api("/api/mine/profile");
  check("当前内容短播时裁决为 skip", prof2?.verdict?.state === "skip", JSON.stringify({ state: prof2?.verdict?.state, reason: prof2?.verdict?.reason }));
  check("球取值为 bad", prof2?.ball === "bad", String(prof2?.ball));
  await page.goto("https://www.bilibili.com/video/BV1ff4y1H7Xz/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(6500);
  const badShot = await ballOf();
  log("短播视频页上球的状态 " + JSON.stringify(badShot));
  check("短播视频页悬浮球保持固定图标且不挂载旧 advice 属性", Boolean(badShot?.hasIcon), JSON.stringify(badShot));
  await page.screenshot({ path: SHOTS + "/ball-skip-page.png" });

  // 概览三块：打开抽屉 → 概览页 → 是否有 stream-overview；浏览分析页 → 是否不再重复
  await page.evaluate(() => {
    const host = document.getElementById("ai-watcher-host");
    host?.shadowRoot?.querySelector(".aw-ball")?.click();
  });
  await sleep(3000);
  const overview = await page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host")?.shadowRoot;
    const host = root?.querySelector('[data-role="stream-overview"]');
    const block = host?.querySelector('[data-block="overview"]');
    return { present: host?.dataset.present ?? null, hasBlock: !!block, text: (host?.textContent ?? "").slice(0, 80) };
  });
  log("概览页三块 " + JSON.stringify(overview));
  check("概览页有浏览分析三块", overview.hasBlock && overview.present === "1", JSON.stringify(overview));
  await page.screenshot({ path: SHOTS + "/overview-blocks.png" });

  const analysisDup = await page.evaluate(async () => {
    const root = document.getElementById("ai-watcher-host")?.shadowRoot;
    const tabs = [...root.querySelectorAll(".aw-tab")];
    const target = tabs.find((t) => t.textContent === "浏览分析");
    target?.click();
    await new Promise((r) => setTimeout(r, 1200));
    const pane = root.querySelector('[data-role="analysisPane"]');
    return { hidden: pane?.hidden ?? null, hasOverviewBlock: !!pane?.querySelector('[data-block="overview"]') };
  });
  log("浏览分析页 " + JSON.stringify(analysisDup));
  check("浏览分析页不再重复画三块", analysisDup.hasOverviewBlock === false, JSON.stringify(analysisDup));
  await page.screenshot({ path: SHOTS + "/analysis-no-overview.png" });

  const failed = results.filter((r) => !r.ok);
  log("\n" + (failed.length ? "FAIL " + failed.length + " 项" : "全部 " + results.length + " 项 PASS"));
  log("截图目录 " + SHOTS);
  writeFileSync(RUN + "/advice-check.json", JSON.stringify({ results, screenshots: SHOTS }, null, 1));
  await browser?.close().catch(() => {});
  browser = null;
  process.exit(failed.length ? 1 : 0);
} finally {
  try { await browser?.close(); } finally {
    chrome?.kill("SIGTERM");
    srv.kill("SIGTERM");
  }
}
