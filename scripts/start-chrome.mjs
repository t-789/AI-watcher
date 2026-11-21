#!/usr/bin/env node
// 一条命令打开"已经装好本扩展"的 Chrome：用户可以立刻刷 B 站。
// 依赖 puppeteer-core（已预装在 ignore/temp/e2e-deps，禁止 npm i 到仓库根）。
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "../tools/chrome-path.mjs";
import { prepareExtension } from "../tools/prepare-extension.mjs";
import { assertPortAvailable, testPort, waitForChildOutput } from "../tools/e2e/harness.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CHROME = findChrome();
const DEP_DIR = path.join(ROOT, "ignore/temp/e2e-deps");
const PORT = testPort(process.env.AIWATCHER_CDP_PORT ?? 9222, "AIWATCHER_CDP_PORT");
const START_URL = process.env.AIWATCHER_URL || "https://www.bilibili.com/";

function die(message) {
  console.error(message);
  process.exit(1);
}

await assertPortAvailable(PORT);
if (!fs.existsSync(CHROME)) die("找不到 Chrome：" + CHROME + "\n可用 CHROME_PATH 环境变量指定。");

let puppeteer;
try {
  puppeteer = createRequire(path.join(DEP_DIR, "package.json"))("puppeteer-core");
} catch {
  die(
    "缺少 puppeteer-core。它应当预装在 " + DEP_DIR + "\n" +
      "如果目录为空，请在该目录运行 npm install --no-save puppeteer-core。"
  );
}

const EXT_DIR = prepareExtension();
const PROFILE = fs.mkdtempSync(path.join(ROOT, "ignore/temp/chrome-manual-"));

const chrome = spawn(
  CHROME,
  [
    "--user-data-dir=" + PROFILE,
    "--remote-debugging-port=" + PORT,
    "--enable-unsafe-extension-debugging",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,900",
    START_URL,
  ],
  { stdio: ["ignore", "pipe", "pipe"] }
);

let browser;
try {
  const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/\S+)\s/, { timeout: 25000 });
  chrome.stdout.resume();
  chrome.stderr.resume();
  browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
} catch (error) {
  if (!chrome.killed && chrome.exitCode === null) chrome.kill("SIGTERM");
  die("Chrome 启动或调试连接失败：" + error.message);
}

let extensionId = null;
try {
  const session = await browser.target().createCDPSession();
  const result = await session.send("Extensions.loadUnpacked", { path: EXT_DIR });
  extensionId = result && result.id ? result.id : null;
} catch (e) {
  console.error("自动装载失败：" + (e && e.message ? e.message : String(e)));
}

if (extensionId) {
  console.log("扩展已装载 id=" + extensionId);
  console.log("刷新 " + START_URL + " 试试；右下角会出现悬浮球，点它看画像分析。");
} else {
  console.log("未能自动装载扩展。请手动操作：chrome://extensions → 打开「开发者模式」→「加载已解压的扩展程序」→ " + EXT_DIR);
  console.log("（本窗口会保持打开，关掉 Chrome 即结束。）");
}
console.log("请在已配置 API 环境变量的终端运行 npm start，启动本地服务。");

let done = false;
const finish = async (reason) => {
  if (done) return;
  done = true;
  console.log("\n" + reason + "，正在断开调试连接（Chrome 会继续留在前台）。");
  try {
    await browser.disconnect();
  } catch {
    /* 已断开 */
  }
  process.exit(0);
};
process.on("SIGINT", () => finish("收到 Ctrl-C"));
process.on("SIGTERM", () => finish("收到 SIGTERM"));
browser.on("disconnected", () => finish("浏览器已关闭"));
await new Promise(() => {});
