import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { findChrome } from "../chrome-path.mjs";
import { ROOT, setupE2E } from "./harness.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try {
  puppeteer = require("puppeteer-core");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
  console.error("缺少浏览器试测依赖 puppeteer-core");
  process.exit(2);
}

const workspace = await setupE2E({ name: "verify-popup-history", defaultPort: 3798 });
const source = readFileSync(workspace.extensionDir + "/content/verify-panel.js", "utf8");
const paths = Array.from({ length: 201 }, (_, i) => "/video/BVhistory" + (i + 1));
const bookKey = "aiwatcher_verify_popups";

function setupPage() {
  const host = document.getElementById("ai-watcher-host");
  const pane = document.createElement("div");
  pane.dataset.role = "verifyPane";
  host.attachShadow({ mode: "open" }).append(pane);
  window.__result = { opened: 0, peeks: 0 };
  window.__aiWatcherDrawer = {
    mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false,
    openVerify() { window.__result.opened += 1; },
  };
  window.chrome.storage = { local: {
    async get(key) {
      const raw = localStorage.getItem(key);
      return raw === null ? {} : { [key]: JSON.parse(raw) };
    },
    async set(patch) { for (const [key, value] of Object.entries(patch)) localStorage.setItem(key, JSON.stringify(value)); },
  } };
  window.chrome.runtime = { async sendMessage(message) {
    if (message.type !== "verify") return { ok: false };
    window.__result.peeks += 1;
    return { ok: true, data: { status: "done", gate: { status: "eligible" }, popup: 0,
      verifications: [{ assessment_version: 1, assessment: "strong_contradict", assessment_label: "错误", auto_open_eligible: true,
        assessment_counts: { contradict: { tier1: 1, tier2: 1 } }, claim: { kind: "number", text: "合成核验断言" } }],
    } };
  } };
  const schedule = window.setInterval;
  window.setInterval = (fn) => schedule(fn, 50);
  let now = Date.parse("2026-12-08T12:00:00+08:00");
  Date.now = () => { now += 60_000; return now; };
}

const server = createServer((req, res) => {
  if (req.url === "/verify-panel.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(source);
  } else if (paths.includes(req.url)) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
      `<!doctype html><meta charset="UTF-8"><div id="ai-watcher-host"></div><script>(${setupPage})()</script><script src="/verify-panel.js"></script>`);
  } else {
    res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
  }
});

let browser;
try {
  const listening = once(server, "listening");
  server.listen(workspace.port, "127.0.0.1");
  await listening;
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, userDataDir: workspace.profile,
    args: ["--no-first-run", ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])] });
  const [page] = await browser.pages();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(workspace.base);
  await page.evaluate((key, shown) => localStorage.setItem(key, JSON.stringify({ shown, owners: {} })), bookKey, paths.slice(0, 199));
  async function visit(path) {
    await page.goto(workspace.base + path, { waitUntil: "domcontentloaded" });
    try {
      await page.waitForFunction(() => window.__result?.peeks >= 2, { timeout: 5000 });
    } catch (error) {
      throw new Error(path + " 未收到核验轮询" + (pageErrors.length ? "，页面错误：" + pageErrors.join("；") : ""), { cause: error });
    }
    return page.evaluate((key) => ({ ...window.__result, shown: JSON.parse(localStorage.getItem(key)).shown }), bookKey);
  }

  const first = paths[0];
  const last = paths[200];
  const at200 = await visit(paths[199]);
  assert.equal(at200.opened, 1);
  assert.equal(at200.shown.length, 200);
  assert.equal((await visit(first)).opened, 0);
  const at201 = await visit(last);
  assert.equal(at201.opened, 1);
  assert.equal(at201.shown.length, 200);
  assert.ok(!at201.shown.includes(first));
  const newest = (await visit(last)).opened;
  assert.equal(newest, 0);
  const evicted = (await visit(first)).opened;
  console.log("第 200 条后首条回访展开 0 次。第 201 条后仍保留 200 条，最近一条回访展开 " + newest + " 次，已淘汰首条回访展开 " + evicted + " 次。");
} finally {
  await browser?.close();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}
