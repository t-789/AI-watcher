// 本地合成页面验收：真实 Chrome MutationObserver + 实际 capture.js；不访问 B 站或个人 profile。
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ROOT, setupE2E } from "./harness.mjs";

const run = await setupE2E({ name: "capture-subtitle", defaultPort: 3792 });
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const extractor = readFileSync(ROOT + "/src/adapters/bilibili/extract.js");
const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", req.url === "/extract.js" ? "text/javascript" : "text/html; charset=utf-8");
  res.end(req.url === "/extract.js" ? extractor : '<!doctype html><title>合成字幕测试</title><div id="bilibili-player"><video width="800" height="450"></video><span class="bpx-player-subtitle-panel-text"></span></div>');
});
await new Promise((resolve) => server.listen(run.port, "127.0.0.1", resolve));
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: "new", userDataDir: run.profile, args: ["--no-first-run"],
  });
  const page = await browser.newPage();
  await page.goto(run.base + "/video/BV1xxxxxxxxx/");
  await page.evaluate((base) => {
    window.__sent = [];
    window.__mediaTime = 1;
    const video = document.querySelector("video");
    Object.defineProperties(video, {
      currentTime: { get: () => window.__mediaTime },
      duration: { get: () => 300 }, paused: { get: () => false },
    });
    window.chrome = { runtime: {
      getURL: () => base + "/extract.js",
      sendMessage: async (msg) => { window.__sent.push(msg.body); return { ok: true }; },
    } };
  }, run.base);
  await page.addScriptTag({ path: ROOT + "/extension/content/capture.js" });
  await page.waitForFunction(() => globalThis.__aiWatcher?.getState().ready);
  const update = async (text) => {
    await page.evaluate((value) => {
      window.__mediaTime += 0.1;
      const node = document.querySelector(".bpx-player-subtitle-panel-text");
      // 连续修改 Text.data：必须观察 characterData，只有 childList 会漏掉后半句。
      if (node.firstChild) node.firstChild.data = value;
      else node.textContent = value;
    }, text);
  };
  await update("每月平均使用量");
  await update("下降到了42分钟");
  await update("");
  const result = await page.evaluate(async () => {
    await globalThis.__aiWatcher.flushForVerify();
    return { lines: window.__sent.flatMap((body) => body.transcript?.segments ?? []).map((s) => s.text), progress: globalThis.__aiWatcher.progress() };
  });
  assert.deepEqual([...new Set(result.lines)], ["每月平均使用量", "下降到了42分钟"]);
  assert.equal(result.progress.watched_s, 0, "DOM 回调不累计观看时长");
  // 验证后台、暂停和重复 DOM 更新不会额外采集。
  await page.evaluate(() => globalThis.__aiWatcher.setPaused(true));
  await update("暂停期间不采集");
  assert.equal(await page.evaluate(() => globalThis.__aiWatcher.progress().segments), 2);
  console.log("PASS：短字幕与 characterData 更新均捕获，DOM 补采不累计观看，暂停隔离生效。");
  console.log("验证范围：本地合成 DOM，未验证真实 B 站字幕覆盖率。");
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
