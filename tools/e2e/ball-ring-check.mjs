// 只验"外观通路"：真扩展、真 B 站页、真 Shadow DOM，把 ball 属性设成 good/bad，
// 看计算样式是不是实心蓝环 / 灰色虚线环，并出两张截图。（闸门逻辑由 advice-ball-check 的后端部分与代码审查覆盖）
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const { port: PORT, cdpPort: CDP, dataDir: DATA, profile: PROFILE, extensionDir: EXT, shots: SHOTS } =
  await setupE2E({ name: "rings", defaultCdpPort: 9423 });
const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
let failed = 0;
try {
  chrome = spawn(findChrome(), ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
    "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
    "--remote-debugging-port=" + CDP, "--user-data-dir=" + PROFILE, "--enable-unsafe-extension-debugging", "about:blank"],
  { stdio: ["ignore", "pipe", "pipe"] });
  const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/[^\s]+)/, { timeout: 20000 });
  chrome.stdout.resume(); chrome.stderr.resume();
  browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
  const cdp = await browser.target().createCDPSession();
  await cdp.send("Extensions.loadUnpacked", { path: EXT });
  await sleep(1200);
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto("https://www.bilibili.com/video/BV1aa4y1H7Xt/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(4000);

  const apply = async (value) => page.evaluate((v) => {
    const host = document.getElementById("ai-watcher-host");
    const ball = host?.shadowRoot?.querySelector(".aw-ball");
    if (!ball) return null;
    if (v) ball.dataset.advice = v; else delete ball.dataset.advice;
    const ring = getComputedStyle(ball, "::before");
    return { advice: ball.dataset.advice ?? null, border: ring.borderStyle, width: ring.borderWidth, color: ring.borderColor };
  }, value);

  const good = await apply("good");
  console.log("good " + JSON.stringify(good));
  if (good?.border !== "solid" || good?.advice !== "good") failed += 1;
  await page.screenshot({ path: SHOTS + "/ring-good.png" });

  const bad = await apply("bad");
  console.log("bad " + JSON.stringify(bad));
  if (bad?.border !== "dashed" || bad?.advice !== "bad") failed += 1;
  await page.screenshot({ path: SHOTS + "/ring-bad.png" });

  const none = await apply(null);
  console.log("none " + JSON.stringify(none));
  if (none?.advice !== null) failed += 1;

  console.log(failed ? "FAIL " + failed + " 项" : "全部 3 项 PASS");
  console.log("截图目录 " + SHOTS);
  await browser.close().catch(() => {});
  browser = null;
  process.exit(failed ? 1 : 0);
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  chrome?.kill("SIGTERM");
  srv.kill("SIGTERM");
}
