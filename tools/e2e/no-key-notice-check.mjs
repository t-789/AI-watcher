// 「未配置模型 Key」提示的真机验收：全新临时数据目录 → 真实 B 站首页 → 悬浮球/抽屉顶部提示 → 「去配置」跳转与聚焦。
// 这条路径不需要系统钥匙串（missing 就是默认态），所以能在写钥匙串被拒的环境里自动跑。
// 用法：node tools/e2e/no-key-notice-check.mjs   （E2E_PORT_NO_KEY 可覆盖端口，默认 3796）
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, assertPortAvailable, cleanupOnPass, createTestWorkspace, startTestServer, testPort } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try {
  puppeteer = require("puppeteer-core");
} catch {
  console.error("缺少 puppeteer-core：mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core");
  process.exit(2);
}

const PORT = testPort(process.env.E2E_PORT_NO_KEY ?? 3796, "E2E_PORT_NO_KEY");
const VIEWPORT = { width: 1365, height: 900 };
const NOTE_TEXT = "还没配置模型 Key：标注与叙述暂用关键词分析。";
const CHROME = findChrome();

const results = [];
const shots = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  — " + detail : ""));
}
const info = (name, detail) => { results.push({ name, ok: null, detail }); console.log("INFO " + name + "  — " + detail); };

async function until(fn, timeout = 20000, step = 250) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}

async function shot(page, runDir, name) {
  const file = join(runDir, name + ".png");
  await page.screenshot({ path: file });
  shots.push(file);
  const box = await page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host")?.shadowRoot;
    const drawer = root?.querySelector('[data-role="drawer"]');
    if (!drawer) return null;
    const r = drawer.getBoundingClientRect();
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
  });
  if (box && box.width > 20 && box.height > 20) {
    const crop = file.replace(/\.png$/, "-drawer.png");
    await page.screenshot({ path: crop, clip: box });
    shots.push(crop);
  }
  return file;
}

// 诊断开关：只改本次隔离副本里的 content/overlay.js（绝不碰仓库文件），
// 用来确认"提示不出现"是否只因为读取路径写成了 ui.status.credentials。
const PATCH = process.env.E2E_NOKEY_PATCH_AI_CREDENTIALS === "1";
const LABEL = PATCH ? "patched-" : "";

await assertPortAvailable(PORT);
const env = createTestWorkspace({ name: "nokey", port: PORT });
cleanupOnPass(env.runDir);
console.log("验收目录（新建、未登录）：" + env.runDir + "，端口 " + PORT);
let server = null, browser = null, serverLog = "";
if (PATCH) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const file = join(env.extensionDir, "content/overlay.js");
  const source = readFileSync(file, "utf8");
  const hits = source.split("ui.status?.credentials").length - 1;
  if (hits !== 1) throw new Error("诊断补丁预期命中 1 处，实际 " + hits + " 处");
  writeFileSync(file, source.replace("ui.status?.credentials", "ui.status?.ai?.credentials"));
  info("诊断模式：隔离副本里把 ui.status?.credentials 改成 ui.status?.ai?.credentials（仓库未改动）", "命中 " + hits + " 处");
}
try {
  server = await startTestServer({ port: PORT, dataDir: env.dataDir,
    env: { ...process.env, DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "", SEARCH_PROVIDER: "none" },
    onLog: (text) => { serverLog += text; } });

  // 1. 全新数据目录下 /api/status 的凭据状态
  const status = await (await fetch(env.base + "/api/status")).json();
  const model = status?.ai?.credentials?.model;
  check("全新数据目录：GET /api/status 的 ai.credentials.model === \"missing\"", model === "missing",
    "ai.credentials=" + JSON.stringify(status?.ai?.credentials) + " · ai.mode=" + status?.ai?.mode + " · data_mode=" + status?.data_mode);
  info("同一响应里顶层 credentials 字段（悬浮球与提示的读取路径）", JSON.stringify(status?.credentials));

  browser = await puppeteer.launch({
    executablePath: CHROME, enableExtensions: true, headless: true, userDataDir: env.profile,
    defaultViewport: VIEWPORT, protocolTimeout: 180000,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check",
      "--lang=zh-CN", "--enable-unsafe-extension-debugging"],
  });
  const cdp = await browser.target().createCDPSession();
  const { id: extensionId } = await cdp.send("Extensions.loadUnpacked", { path: env.extensionDir });
  check("扩展在隔离 Chrome 里装载", !!extensionId, "id=" + extensionId);

  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  const ballShown = await until(() => page.evaluate(() => {
    const node = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="ball"]');
    return node ? true : false;
  }), 60000, 500);
  check("真实 B 站页面渲染悬浮球", ballShown);
  // 等状态第一次落地（球从 connecting 走进具体状态）
  await until(() => page.evaluate(() => {
    const ball = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="ball"]');
    return ball && ball.dataset.state && ball.dataset.state !== "connecting";
  }), 30000, 300);

  // 2. 悬浮球状态
  const ballState = await page.evaluate(() => {
    const ball = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="ball"]');
    return { state: ball.dataset.state, ariaLabel: ball.getAttribute("aria-label"), offline: ball.dataset.offline,
      value: ball.dataset.value, label: ball.dataset.label, text: ball.textContent.replace(/\s+/g, " ").trim() };
  });
  check("悬浮球 data-state=\"nokey\"", ballState.state === "nokey", JSON.stringify({ state: ballState.state, offline: ballState.offline }));
  check("悬浮球 aria-label 含「未配置模型 Key」", String(ballState.ariaLabel).includes("未配置模型 Key"), ballState.ariaLabel);
  check("悬浮球仍显示采集计数", ballState.value != null && ballState.value !== "", "value=" + ballState.value + " label=" + ballState.label + " 文案=" + ballState.text);
  await shot(page, env.shots, LABEL + "nokey-1-ball");

  // 3. 抽屉顶部常驻提示
  await page.evaluate(() => {
    const r = document.getElementById("ai-watcher-host").shadowRoot;
    if (r.querySelector('[data-role="drawer"]').hidden) r.querySelector('[data-role="ball"]').click();
  });
  const drawerOpen = await page.waitForFunction(() => {
    const r = document.getElementById("ai-watcher-host").shadowRoot;
    return !r.querySelector('[data-role="drawer"]').hidden;
  }, { timeout: 20000 }).then(() => true, () => false);
  check("点悬浮球能打开抽屉（nokey 状态下不锁入口）", drawerOpen);
  await sleep(800);
  const notice = await page.evaluate(() => {
    const node = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="clientNotice"]');
    if (!node) return null;
    const style = getComputedStyle(node);
    return {
      hidden: node.hidden, display: style.display, visible: !node.hidden && style.display !== "none" && node.offsetHeight > 0,
      text: node.textContent.replace(/\s+/g, " ").trim(),
      textSpan: node.querySelector(".aw-note-text")?.textContent?.trim() ?? null,
      buttons: [...node.querySelectorAll("button")].map((b) => b.textContent.trim()),
      datasetText: node.dataset.text ?? null,
    };
  });
  info("提示节点实测", JSON.stringify(notice));
  check("抽屉顶部提示 .aw-note[data-role=clientNotice] 可见", notice?.visible === true);
  check("提示文案与预期一致", notice?.textSpan === NOTE_TEXT || notice?.text === NOTE_TEXT || String(notice?.text).includes(NOTE_TEXT), JSON.stringify(notice?.text));
  check("提示里有「去配置」按钮", Array.isArray(notice?.buttons) && notice.buttons.includes("去配置"), JSON.stringify(notice?.buttons));
  await shot(page, env.shots, LABEL + "nokey-2-notice");

  // 4. 点「去配置」→ 切到用户设置并聚焦「配置服务连接」
  const clicked = await (async () => {
    const handle = await page.evaluateHandle(() => {
      const node = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="clientNotice"]');
      if (!node || node.hidden) return null;
      return [...node.querySelectorAll("button")].find((b) => b.textContent.trim() === "去配置") || null;
    });
    const element = handle.asElement();
    if (!element) { await handle.dispose(); return false; }
    try { await element.click(); } finally { await element.dispose(); }
    return true;
  })();
  check("「去配置」按钮可点击", clicked);
  await sleep(600);
  const afterClick = await page.evaluate(() => {
    const r = document.getElementById("ai-watcher-host").shadowRoot;
    const active = r.activeElement;
    const settingsTab = r.querySelector('[data-role="tabs"] [data-tab="settings"]');
    const pane = r.querySelector('[data-role="settingsPane"]');
    const entry = r.querySelector('[data-role="open-service-settings"]');
    return {
      settingsTabActive: settingsTab?.dataset.active === "1" || settingsTab?.getAttribute("aria-selected") === "true",
      settingsPaneVisible: !!pane && !pane.hidden,
      activeRole: active?.dataset?.role ?? null,
      activeText: active?.textContent?.trim().slice(0, 20) ?? null,
      activeIsEntry: !!entry && active === entry,
      entryText: entry?.textContent?.trim() ?? null,
    };
  });
  check("点「去配置」后切到「用户设置」页", afterClick.settingsTabActive && afterClick.settingsPaneVisible, JSON.stringify(afterClick));
  check("焦点落在「配置服务连接」按钮", afterClick.activeIsEntry === true, "activeRole=" + afterClick.activeRole + " activeText=" + afterClick.activeText + " entryText=" + afterClick.entryText);
  await shot(page, env.shots, LABEL + "nokey-3-after-click");

  const report = join(env.runDir, (PATCH ? "patched-" : "") + "no-key-notice-report.json");
  writeFileSync(report, JSON.stringify({ port: PORT, runDir: env.runDir, viewport: VIEWPORT, fontScale: "standard(15px)",
    status: { ai: status?.ai, topLevelCredentials: status?.credentials },
    ball: ballState, notice, afterClick, results, shots, serverLogBytes: serverLog.length }, null, 2));
  info("报告", report);
} catch (error) {
  check("脚本完整执行", false, String(error?.stack ?? error).split("\n").slice(0, 4).join(" | "));
} finally {
  try { await browser?.close(); } catch {}
  try { server?.kill("SIGTERM"); } catch {}
  console.log("\n=== 截图（视口 " + VIEWPORT.width + "×" + VIEWPORT.height + "，字号档 standard=15px）===");
  for (const file of shots) console.log(file);
  const failed = results.filter((item) => item.ok === false);
  console.log("\n复跑：node tools/e2e/no-key-notice-check.mjs");
  console.log("结果：PASS " + results.filter((i) => i.ok === true).length + " · FAIL " + failed.length);
  for (const item of failed) console.log("FAILED " + item.name + " — " + item.detail);
  if (failed.length) process.exitCode = 1;
}
