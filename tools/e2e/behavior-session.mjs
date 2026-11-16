// 真实会话补证：连续点开 10 个不同视频，验证 behavior.available 与 D(U,P) 在真实数据上成立。
// 用法：zsh -c 'source ~/.zshrc; node tools/e2e/behavior-session.mjs'
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
try { require.resolve("puppeteer-core"); } catch {
  console.error("缺少 puppeteer-core。任选其一：\n  mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core\n  npm i -D puppeteer-core");
  process.exit(2);
}
const puppeteer = require("puppeteer-core");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT, runDir: RUN } = await setupE2E({ name: "behavior", defaultCdpPort: 9413 });
const api = async (p) => (await fetch(BASE + p)).json();
const log = (...a) => console.log(...a);

const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
try {

chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
  "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
  "--remote-debugging-port=" + CDP, "--user-data-dir=" + PROFILE, "--enable-unsafe-extension-debugging", "about:blank"], { stdio: ["ignore", "pipe", "pipe"] });
const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/[^\s]+)/, { timeout: 20000 });
chrome.stdout.resume(); chrome.stderr.resume();
browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
const cdp = await browser.target().createCDPSession();
const { id } = await cdp.send("Extensions.loadUnpacked", { path: EXT });
log("扩展装载 id=" + id);
await sleep(1500);

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const visited = new Set();
let clicked = 0;
const MAX_PAGE_LOADS = 14;
let loads = 0;
for (let round = 0; round < 10; round++) {
  if (loads >= MAX_PAGE_LOADS) break;
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 }); loads++;
  await sleep(4500);
  const href = await page.evaluate((seen) => {
    const links = [...document.querySelectorAll("a[href*='/video/BV']")].filter((a) => a.offsetParent !== null);
    for (const a of links) {
      const u = a.href.split("?")[0];
      if (!seen.includes(u)) { a.click(); return u; }
    }
    return null;
  }, [...visited]);
  if (!href) { log("round", round, "no fresh link; stop"); break; }
  visited.add(href); clicked++;
  await sleep(6000);
  const where = page.url().split("?")[0];
  log("round", round, "clicked", href.slice(-14), "->", where.split("/video/")[1] ? "video page" : where.slice(0, 40));
  if (!where.includes("/video/")) { log("  (navigation did not land on video page)"); }
}
const st = await api("/api/status");
log("status:", JSON.stringify(st.counts));
const prof = await api("/api/profile?days=7");
writeFileSync(RUN + "/behavior-profile.json", JSON.stringify(prof, null, 2));
const ok = { behavior: prof?.behavior?.available === true, sample: prof?.behavior?.sample_n, D: prof?.behavior_cmp?.D,
  exposures: prof?.window?.exposure_count, actions: prof?.window?.action_count, known: prof?.window?.known_topic_ratio,
  alerts: (prof?.alerts || []).map((a) => a.rule_id) };
log("PROFILE:", JSON.stringify(ok));
log(ok.behavior && ok.D != null ? "RESULT: PASS — 真实会话下 U 可用且 D(U,P) 可算" : "RESULT: FAIL — 仍不可算");

process.exitCode = ok.behavior && ok.D != null ? 0 : 1;
} finally {
  try { await browser?.close(); } finally { chrome?.kill("SIGTERM"); srv.kill("SIGTERM"); }
}
