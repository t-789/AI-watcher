// 真机类目识别验收：真开 B 站、真滚首页，看落库的曝光里有多少条被判出了类目。
//
// 做法与其它 e2e 一致：本次新建目录、未登录 profile、扩展副本只连测试端口，
// 不碰用户的 3789 与 data/。跑完把落库标题写出来，方便离线做「关键词 vs 权重表」拆解。
//
// 用法：
//   node tools/e2e/category-rate-check.mjs
//   E2E_PORT=3795 E2E_CDP_PORT=9416 node tools/e2e/category-rate-check.mjs

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
try { require.resolve("puppeteer-core"); } catch {
  console.error("缺少 puppeteer-core：mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core");
  process.exit(2);
}
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT, runDir: RUN } = await setupE2E({ name: "catrate", defaultCdpPort: 9415 });
const api = async (p) => fetch(BASE + p).then((r) => r.json());
const log = (...a) => console.log(...a);

const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
try {
  chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
    "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
    "--remote-debugging-port=" + CDP, "--user-data-dir=" + PROFILE, "--enable-unsafe-extension-debugging", "about:blank"],
  { stdio: ["ignore", "pipe", "pipe"] });
  const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/[^\s]+)/, { timeout: 20000 });
  chrome.stdout.resume();
  chrome.stderr.resume();
  browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
  const cdp = await browser.target().createCDPSession();
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: EXT });
  log("扩展装载 id=" + id);
  await sleep(1500);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  // 首页滚 6 屏，每屏停 2.5 秒：满足浏览分析采集器的可见比例/持续时间门槛
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(4000);
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.85)));
    await sleep(2500);
  }
  // 再进两个视频页（视频页会补标签/简介，采集器也会记 open）
  for (let round = 0; round < 2; round += 1) {
    await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await sleep(3500);
    const href = await page.evaluate(() => {
      const links = [...document.querySelectorAll("a[href*='/video/BV']")].filter((a) => a.offsetParent !== null);
      return links.length ? links[links.length - 1].href.split("?")[0] : null;
    });
    if (!href) break;
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 60000 });
    await sleep(4000);
  }
  await sleep(3000);

  const st = await api("/api/mine/status");
  log("status.counts " + JSON.stringify(st.counts));
  log("config_hash " + st.config_hash + "，baseline v" + st.baseline_version);

  const text = await fetch(BASE + "/api/mine/export").then((r) => r.text());
  const rows = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const items = rows.filter((r) => r.kind === "items");
  const impressions = rows.filter((r) => r.kind === "impressions");
  const byBvid = new Map(items.map((r) => [r.bvid, r]));
  // 已知率按"计入统计的曝光条数"算，与产品指标同口径
  const seen = impressions.filter((r) => byBvid.has(r.bvid)).map((r) => byBvid.get(r.bvid));
  const unique = [...new Map(seen.map((r) => [r.bvid, r])).values()];
  const known = unique.filter((r) => r.cat_l1);
  const bySource = {};
  for (const r of known) bySource[r.cat_source] = (bySource[r.cat_source] ?? 0) + 1;
  const rate = unique.length ? known.length / unique.length : 0;

  log("曝光视频 " + unique.length + " 条（曝光事件 " + impressions.length + " 次），判出类目 " + known.length
    + " 条，已知率 " + (rate * 100).toFixed(1) + "%");
  log("来源分布 " + JSON.stringify(bySource));
  const outFile = RUN + "/real-session-items.jsonl";
  writeFileSync(outFile, unique.map((r) => JSON.stringify({ bvid: r.bvid, title: r.title, up_name: r.up_name, cat_l1: r.cat_l1, cat_source: r.cat_source, cat_conf: r.cat_conf })).join("\n") + "\n");
  log("落库标题写到 " + outFile);

  // 顺带看判定层：类目已知率上去以后，浏览分析还会不会因为 low_known_rate 直接 abstain
  const prof = await api("/api/mine/profile");
  const verdict = prof?.verdict ?? null;
  const platform = prof?.facts?.platform ?? prof?.features?.platform ?? null;
  log("profile.verdict " + JSON.stringify({ state: verdict?.state, reason: verdict?.reason }));
  if (platform?.knownRate != null) log("profile.platform.knownRate " + platform.knownRate);

  log(rate >= 0.5 ? "RESULT: PASS — 真机已知率 " + (rate * 100).toFixed(1) + "%" : "RESULT: FAIL — 真机已知率只有 " + (rate * 100).toFixed(1) + "%");
  process.exitCode = rate >= 0.5 ? 0 : 1;
} finally {
  try { await browser?.close(); } finally {
    chrome?.kill("SIGTERM");
    srv.kill("SIGTERM");
  }
}
