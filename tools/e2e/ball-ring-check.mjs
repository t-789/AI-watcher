// 悬浮球外观与悬停稳定性验收：真扩展、真 B 站页、真 Shadow DOM，
// 验证固定同心圆图标、ok / issue 两态底色切换，以及悬停展开胶囊时球体不发生垂直位移。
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

  const inspect = async (nextState) => page.evaluate((st) => {
    const host = document.getElementById("ai-watcher-host");
    const ball = host?.shadowRoot?.querySelector(".aw-ball");
    const caption = host?.shadowRoot?.querySelector('[data-role="caption"]');
    if (!ball) return null;
    if (st) ball.dataset.state = st;
    const icon = ball.querySelector(".aw-ball-icon");
    const cs = getComputedStyle(ball);
    return {
      state: ball.dataset.state ?? null,
      hasIcon: Boolean(icon),
      iconWidth: icon ? icon.getBoundingClientRect().width : 0,
      bg: cs.backgroundImage,
      caption: caption?.textContent ?? "",
      rectTop: Math.round(ball.getBoundingClientRect().top),
    };
  }, nextState);

  const ok = await inspect("ok");
  console.log("ok " + JSON.stringify(ok));
  if (ok?.state !== "ok" || !ok?.hasIcon) failed += 1;
  await page.screenshot({ path: SHOTS + "/ball-ok.png" });

  // 悬停弹出胶囊时，球体垂直位置应保持不变
  const beforeHover = await page.evaluate(() => {
    const ball = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector(".aw-ball");
    return ball ? ball.getBoundingClientRect().top : null;
  });
  const ballEl = await page.$("#ai-watcher-host >>> .aw-ball");
  if (ballEl) await ballEl.hover();
  await sleep(250);
  const afterHover = await page.evaluate(() => {
    const ball = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector(".aw-ball");
    return ball ? ball.getBoundingClientRect().top : null;
  });
  console.log("hoverTop " + JSON.stringify({ beforeHover, afterHover }));
  if (beforeHover === null || afterHover === null || Math.abs(afterHover - beforeHover) > 0.5) failed += 1;

  const issue = await inspect("issue");
  console.log("issue " + JSON.stringify(issue));
  if (issue?.state !== "issue" || !issue?.hasIcon || issue?.bg === ok?.bg) failed += 1;
  await page.screenshot({ path: SHOTS + "/ball-issue.png" });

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
