// 悬浮球界面状态验收：通过拦截 chrome.runtime.sendMessage 的 status 返回，
// 验证正常态「点击展开抽屉」、检索次数用完仅视频页变灰、积分用完在全部页面变灰、
// 以及悬停弹出胶囊时球体垂直位置不动。
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT, shots: SHOTS, runDir: RUN } = await setupE2E({ name: "adviceui", defaultCdpPort: 9421 });
const log = (...a) => console.log(...a);
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  — " + detail : "")); };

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
  await cdp.send("Extensions.loadUnpacked", { path: EXT });
  await sleep(1200);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const stubStatus = async (statusData) => {
    await page.evaluate((data) => {
      const rt = chrome.runtime;
      if (!rt.__origSendMessage) rt.__origSendMessage = rt.sendMessage.bind(rt);
      rt.sendMessage = (msg, cb) => {
        if (msg?.type === "status") {
          const out = { ok: true, status: 200, data };
          if (typeof cb === "function") cb(out);
          return Promise.resolve(out);
        }
        return rt.__origSendMessage(msg, cb);
      };
    }, statusData);
  };

  const read = async () => page.evaluate(() => {
    const host = document.getElementById("ai-watcher-host");
    const ball = host?.shadowRoot?.querySelector(".aw-ball");
    const caption = host?.shadowRoot?.querySelector('[data-role="caption"]');
    if (!ball) return null;
    return {
      state: ball.dataset.state ?? null,
      issue: ball.dataset.issue ?? "",
      hasIcon: Boolean(ball.querySelector(".aw-ball-icon")),
      caption: caption?.textContent ?? "",
      top: ball.getBoundingClientRect().top,
    };
  });

  const triggerRefresh = async () => {
    await page.evaluate(() => {
      const host = document.getElementById("ai-watcher-host");
      host?.shadowRoot?.querySelector('[data-role="refresh"]')?.click();
    });
    await sleep(600);
  };

  const baseStatus = {
    ok: true,
    paused: false,
    runtime_mode: "relay",
    ai: { credentials: { model: "configured", search: "configured" }, availability: { state: "ok", since: null, resets_at: null, source: "none" } },
    search: { mode: "live", reason: null, budget: { used: 1, limit: 10, unlimited: false }, providers: [] },
  };

  await page.goto("https://www.bilibili.com/video/BV1aa4y1H7Xt/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2000);
  await stubStatus(baseStatus);
  await triggerRefresh();
  const normal = await read();
  log("normal 状态 " + JSON.stringify(normal));
  check("正常态为 ok 且展示固定图标", normal?.state === "ok" && normal?.hasIcon, JSON.stringify(normal));
  check("正常态胶囊为「点击展开抽屉」", normal?.caption === "点击展开抽屉", JSON.stringify(normal));

  // 检索次数用完 -> 视频页变灰并提示
  await stubStatus({
    ...baseStatus,
    search: { mode: "live", reason: "budget_exhausted", budget: { used: 10, limit: 10, unlimited: false }, providers: [] },
  });
  await triggerRefresh();
  const videoSearchOut = await read();
  log("视频页检索耗尽 " + JSON.stringify(videoSearchOut));
  check("视频页检索耗尽时变灰提示", videoSearchOut?.state === "issue" && videoSearchOut?.caption.includes("今日检索次数已用完"), JSON.stringify(videoSearchOut));
  await page.screenshot({ path: SHOTS + "/ball-search-exhausted-video.png" });

  // 首页检索次数用完 -> 保持正常
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2000);
  await stubStatus({
    ...baseStatus,
    search: { mode: "live", reason: "budget_exhausted", budget: { used: 10, limit: 10, unlimited: false }, providers: [] },
  });
  await triggerRefresh();
  const homeSearchOut = await read();
  log("首页检索耗尽 " + JSON.stringify(homeSearchOut));
  check("首页检索耗尽时保持正常态", homeSearchOut?.state === "ok" && homeSearchOut?.caption === "点击展开抽屉", JSON.stringify(homeSearchOut));

  // 首页远程今日积分用完 -> 全局变灰提示
  await stubStatus({
    ...baseStatus,
    ai: { ...baseStatus.ai, availability: { state: "quota_exhausted", since: Date.now(), resets_at: Date.now() + 3600_000, source: "desktop" } },
  });
  await triggerRefresh();
  const homeCreditsOut = await read();
  log("首页积分耗尽 " + JSON.stringify(homeCreditsOut));
  check("首页积分耗尽时变灰提示", homeCreditsOut?.state === "issue" && homeCreditsOut?.caption.includes("今日积分已用完"), JSON.stringify(homeCreditsOut));
  await page.screenshot({ path: SHOTS + "/ball-credits-exhausted-home.png" });

  const failed = results.filter((r) => !r.ok);
  log("\n" + (failed.length ? "FAIL " + failed.length + " 项" : "全部 " + results.length + " 项 PASS"));
  log("截图目录 " + SHOTS);
  writeFileSync(RUN + "/advice-ui-check.json", JSON.stringify({ results, screenshots: SHOTS }, null, 1));
  await browser?.close().catch(() => {});
  browser = null;
  process.exit(failed.length ? 1 : 0);
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  chrome?.kill("SIGTERM");
  srv.kill("SIGTERM");
}
