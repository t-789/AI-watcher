// 建议外观的界面侧验收：把真实的消息通道拦一下，喂进 good / bad 两种 ball，
// 看球有没有按规矩戴环（实心蓝环 / 灰色虚线环），以及闸门（抽屉关着、视频页、3 秒、冷却）是否生效。
// 后端"真实数据 → ball"由 advice-ball-check.mjs 验，这一支只验界面。
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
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

  // 拦消息通道：只改 mineProfile 的返回，其他消息照原样走
  const stubBall = async (value) => {
    await page.evaluate((ball) => {
      const rt = chrome.runtime;
      if (!rt.__awPatched) {
        const original = rt.sendMessage.bind(rt);
        rt.__awBall = null;
        rt.sendMessage = (msg, cb) => {
          if (msg && msg.type === "mineProfile" && rt.__awBall) {
            const res = { ok: true, data: { ball: rt.__awBall, overview: null } };
            if (cb) { setTimeout(() => cb(res), 0); return; }
            return Promise.resolve(res);
          }
          return original(msg, cb);
        };
        rt.__awPatched = true;
      }
      rt.__awBall = ball;
    }, value);
  };

  const read = async () => page.evaluate(() => {
    const host = document.getElementById("ai-watcher-host");
    const ball = host?.shadowRoot?.querySelector(".aw-ball");
    if (!ball) return null;
    const ring = getComputedStyle(ball, "::before");
    return { advice: ball.dataset.advice ?? null, debug: host.dataset.adviceDebug ?? null, border: ring.borderStyle, width: ring.borderWidth };
  });

  await page.goto("https://www.bilibili.com/video/BV1aa4y1H7Xt/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await stubBall("good");
  await sleep(7000);
  const good = await read();
  log("good 状态 " + JSON.stringify(good));
  check("视频页戴上蓝环（data-advice=good）", good?.advice === "good", JSON.stringify(good));
  check("蓝环是实线", good?.border === "solid", String(good?.border));
  await page.screenshot({ path: SHOTS + "/advice-good.png" });

  // 换一条视频页（避免 24h 单条冷却），喂 bad
  await page.goto("https://www.bilibili.com/video/BV1ff4y1H7Xz/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await stubBall("bad");
  await sleep(7000);
  const bad = await read();
  log("bad 状态 " + JSON.stringify(bad));
  check("视频页戴上灰虚线环（data-advice=bad）", bad?.advice === "bad", JSON.stringify(bad));
  check("灰环是虚线", bad?.border === "dashed", String(bad?.border));
  await page.screenshot({ path: SHOTS + "/advice-bad.png" });

  // 打开抽屉 → 建议外观必须消失
  await page.evaluate(() => {
    const host = document.getElementById("ai-watcher-host");
    host?.shadowRoot?.querySelector(".aw-ball")?.click();
  });
  await sleep(6500);
  const drawer = await read();
  log("抽屉打开后 " + JSON.stringify(drawer));
  check("抽屉一开就不戴环", drawer?.advice === null, JSON.stringify(drawer));
  await page.screenshot({ path: SHOTS + "/advice-drawer-open.png" });

  // 首页不给建议
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(6500);
  const home = await read();
  log("首页 " + JSON.stringify(home));
  check("首页不戴环", home?.advice === null, JSON.stringify(home));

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
