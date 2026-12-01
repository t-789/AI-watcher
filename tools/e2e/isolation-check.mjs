// 真实 Chrome 加载 MV3 扩展，经合成页面采集并写入隔离服务。
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, setupE2E, startTestServer } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(join(ROOT, "ignore/temp/e2e-deps/package.json"));
const puppeteer = require("puppeteer-core");
const chrome = findChrome();
const homeUrl = "https://www.bilibili.com/";
const videoTitle = "合成推荐视频：树与图入门";
const videoPath = "/video/BV1GJ411x7h7/";
const home = `<!doctype html><meta charset="utf-8"><title>合成推荐页</title>
  <article class="bili-video-card"><h3 class="bili-video-card__info--tit">
    <a href="${videoPath}">${videoTitle}</a>
  </h3></article>`;

const env = await setupE2E({ name: "isolation", defaultPort: 3792 });
const server = await startTestServer({ port: env.port, dataDir: env.dataDir,
  env: { ...process.env, SEARCH_PROVIDER: "none", VERIFY_FETCH_BODY: "0" } });
const serverClosed = once(server, "close");
const macCI = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true";
const configuredProtocolTimeout = Number(process.env.E2E_PROTOCOL_TIMEOUT_MS ?? 300000);
// 当前 CI 为普通检查保留 5 分钟，macOS 需要在作业限时内完成两次浏览器初始化。
const protocolTimeout = macCI
  ? Math.min(configuredProtocolTimeout, 45000)
  : configuredProtocolTimeout;
let browser;
let browserVersion;
let extensionPage;
let extensionUrl;
try {
  // 仅测试副本增加扩展内页面，用真实 runtime 消息调用真实 background。
  writeFileSync(join(env.extensionDir, "test.html"), "<!doctype html><meta charset=utf-8><title>隔离检查</title>");
  const bundleExecutable = join("Contents", "MacOS", "Google Chrome for Testing");
  const bundleRoot = resolve(chrome, "../../..");
  let executablePath = chrome;
  if (macCI && !bundleRoot.endsWith(".app") && resolve(bundleRoot, bundleExecutable) === resolve(chrome)) {
    // setup-chrome@v2 的 stable 安装会把应用包内容直接放进缓存目录。通过 .app 路径启动以保留应用包结构。
    const bundle = join(env.runDir, "Google Chrome for Testing.app");
    symlinkSync(bundleRoot, bundle, "dir");
    executablePath = join(bundle, bundleExecutable);
    console.log("使用 Chrome for Testing 应用包路径：" + executablePath);
  }
  for (const attempt of [1, 2]) {
    // 每次启动使用独立资料目录，避免上一进程残留的资料目录锁阻塞重试。
    const userDataDir = attempt === 1 ? env.profile : mkdtempSync(join(env.runDir, "profile-retry-"));
    try {
      console.log(`启动无界面 Chrome（第 ${attempt} 次）`);
      browser = await puppeteer.launch({
        executablePath,
        // Puppeteer 默认带 --disable-extensions，CDP 返回 id 也不代表扩展页面可用。
        enableExtensions: true,
        headless: true,
        dumpio: macCI,
        userDataDir,
        protocolTimeout,
        args: ["--enable-unsafe-extension-debugging", "--no-first-run", "--disable-background-networking",
          "--disable-gpu", "--disable-dev-shm-usage",
          "--host-resolver-rules=MAP *.bilibili.com ~NOTFOUND", "--no-proxy-server",
          ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])],
      });
      browserVersion = await browser.version();
      console.log(`${process.platform}/${process.arch} · Node.js ${process.version} · ${browserVersion}`);
      const cdp = await browser.target().createCDPSession();
      const { id } = await cdp.send("Extensions.loadUnpacked", { path: env.extensionDir });
      extensionUrl = "chrome-extension://" + id + "/test.html";
      extensionPage = await browser.newPage();
      break;
    } catch (error) {
      const timedOut = error instanceof puppeteer.TimeoutError
        || (error instanceof puppeteer.ProtocolError && error.message.includes("timed out"));
      if (attempt === 2 || !timedOut) throw error;
      console.warn(`Chrome 初始化超时，关闭后重试：${error.message}`);
      await browser?.close();
      browser = undefined;
    }
  }
  await extensionPage.goto(extensionUrl);
  const result = await extensionPage.evaluate(() => chrome.runtime.sendMessage({ type: "status" }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.port, env.port);
  assert.equal(result.data.data_mode, "empty");
  assert.equal(result.data.ai.mode, "degraded");
  console.log("PASS MV3 扩展连接隔离端口 " + env.port + "，数据库为空且 AI 降级");

  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.url() === homeUrl) {
      return request.respond({ contentType: "text/html; charset=utf-8", body: home });
    }
    if (request.url().startsWith("chrome-extension://")) return request.continue();
    return request.abort();
  });
  await page.goto(homeUrl, { waitUntil: "domcontentloaded" });
  const ball = await page.waitForSelector('#ai-watcher-host >>> [data-role="ball"]', { visible: true });
  await ball.click();
  await page.waitForSelector('#ai-watcher-host >>> [data-role="drawer"]', { visible: true });
  console.log("PASS 合成首页完成扩展注入，悬浮球可打开抽屉");

  const captured = await extensionPage.waitForFunction(async () => {
    const status = await chrome.runtime.sendMessage({ type: "status" });
    return status.ok && status.data.counts.exposures > 0 ? status.data.counts : false;
  }, { polling: 250 });
  const counts = await captured.jsonValue();
  assert.deepEqual(counts, { items: 1, exposures: 1, actions: 0 });
  const exported = await fetch(env.base + "/api/export", { signal: AbortSignal.timeout(5000) });
  assert.equal(exported.status, 200);
  const records = (await exported.text()).trim().split("\n").map((line) => JSON.parse(line));
  const item = records.find((record) => record.type === "item");
  const exposure = records.find((record) => record.type === "exposure");
  assert.equal(item?.title, videoTitle);
  assert.equal(item.url, new URL(videoPath, homeUrl).href);
  assert.equal(exposure?.page_context, "home");
  assert.equal(exposure.content_id, item.content_id);
  console.log("PASS 合成首页视频经内容脚本、MV3 后台与本地 API 入库，可导出对应曝光");

  writeFileSync(join(env.runDir, "isolation-report.json"), JSON.stringify({
    ...result, browser: browserVersion, node: process.version, platform: process.platform, arch: process.arch, counts,
  }, null, 2));
} finally {
  try { await browser?.close(); } finally {
    server.kill("SIGTERM");
    await serverClosed;
  }
}
