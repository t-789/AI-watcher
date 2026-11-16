// 只在本机验收：真实 MV3 后台经测试扩展访问隔离服务，不访问 B 站或 AI/搜索。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { ROOT, setupE2E, startTestServer } from "./harness.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const env = await setupE2E({ name: "isolation", defaultPort: 3792 });
const server = await startTestServer({ port: env.port, dataDir: env.dataDir,
  env: { ...process.env, DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "", SEARCH_PROVIDER: "none" } });
let browser;
try {
  // 仅测试副本增加扩展内页面，用真实 runtime 消息调用真实 background。
  writeFileSync(env.extensionDir + "/test.html", "<!doctype html><meta charset=utf-8><title>隔离检查</title>");
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    // Puppeteer 默认带 --disable-extensions，CDP 返回 id 也不代表扩展页面可用。
    enableExtensions: true,
    headless: "new", userDataDir: env.profile,
    args: ["--enable-unsafe-extension-debugging", "--no-first-run"],
  });
  const cdp = await browser.target().createCDPSession();
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: env.extensionDir });
  const page = await browser.newPage();
  await page.goto("chrome-extension://" + id + "/test.html");
  const result = await page.evaluate(() => chrome.runtime.sendMessage({ type: "status" }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.port, env.port);
  assert.equal(result.data.data_mode, "empty");
  assert.equal(result.data.ai.mode, "degraded");
  writeFileSync(env.runDir + "/isolation-report.json", JSON.stringify(result, null, 2));
  console.log("PASS 测试扩展已装载，真实后台消息只连隔离端口 " + env.port + "，数据库为空且 AI 降级");
} finally {
  try { await browser?.close(); } finally { server.kill("SIGTERM"); }
}
