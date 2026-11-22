// 验收 UI 刷新策略：打字不被清空 / 数据没变不重绘 / 重绘不打断状态 / 手动刷新可用
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E, startTestServer, waitForChildOutput } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const CHROME = findChrome();
const { port: PORT, cdpPort: CDP, base: BASE, dataDir: DATA, profile: PROFILE,
  extensionDir: EXT } = await setupE2E({ name: "refresh", defaultCdpPort: 9414 });
const res = [];
const check = (n, ok, d = "") => { res.push({ n, ok }); console.log((ok ? "PASS  " : "FAIL  ") + n + (d ? "  — " + d : "")); };

const srv = await startTestServer({ port: PORT, dataDir: DATA });
let chrome = null, browser = null;
try {
chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter",
  "--disable-dev-shm-usage", "--no-first-run", "--window-size=1440,900", "--remote-debugging-port=" + CDP,
  "--user-data-dir=" + PROFILE, "--enable-unsafe-extension-debugging", "about:blank"], { stdio: ["ignore", "pipe", "pipe"] });
const { match } = await waitForChildOutput(chrome, /DevTools listening on (ws:\/\/[^\s]+)/, { timeout: 20000 });
chrome.stdout.resume(); chrome.stderr.resume();
browser = await puppeteer.connect({ browserWSEndpoint: match[1], defaultViewport: null });
const cdp = await browser.target().createCDPSession();
await cdp.send("Extensions.loadUnpacked", { path: EXT });
await sleep(1500);
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(6000);
await page.evaluate(() => document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector("[data-role=ball]")?.click());
await sleep(2500);

const seq = () => page.evaluate(() => Number(document.getElementById("ai-watcher-host").dataset.renderSeq || 0));
const inputState = () => page.evaluate(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  const el = sr.querySelector("[data-role=goal-input]");
  return { value: el?.value ?? null, focused: sr.activeElement === el || document.activeElement === el };
});

// A. 打字 + 等 25 秒（跨过旧 10s 与 20s 轮询）
const editGoal = () => page.evaluate(() => {
  const root = document.getElementById("ai-watcher-host").shadowRoot;
  root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
  root.querySelector("[data-role=edit-goal]").click();
});
await editGoal();
const seq0 = await seq();
await page.evaluate(() => { const sr = document.getElementById("ai-watcher-host").shadowRoot; sr.querySelector("[data-role=goal-input]").focus(); });
await page.keyboard.type("想刷懂游戏引擎", { delay: 90 });
const typed = await inputState();
await sleep(25000);
const after25 = await inputState();
const seq1 = await seq();
check("A 打字后立即读到", typed.value === "想刷懂游戏引擎", JSON.stringify(typed));
check("A 25 秒后输入不丢", after25.value === "想刷懂游戏引擎", "value=" + JSON.stringify(after25.value));
check("A 25 秒后焦点仍在输入框", after25.focused === true, "focused=" + after25.focused);
check("A 数据未变时未重绘", seq0 === seq1, "renderSeq " + seq0 + " -> " + seq1);

// B. 改数据 → 应重绘，且不打断 details/滚动
await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector("[data-role=cancel-goal]").click());
await page.evaluate(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  sr.querySelector('[data-role="tabs"] [data-tab="profile"]').click();
  sr.querySelector('[data-role="observationTabs"] [data-tab="evidence"]').click();
  const d = sr.querySelector("[data-role=evidencePane] details[data-metric]"); if (d) d.open = true;
  const panel = sr.querySelector("[data-role=evidencePane]");
  if (panel) panel.scrollTop = 200;
});
const preB = await page.evaluate(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  const d = sr.querySelector("[data-role=evidencePane] details[data-metric]"); const panel = sr.querySelector("[data-role=evidencePane]");
  return { open: d ? d.open : null, scroll: panel ? panel.scrollTop : null };
});
const seqB0 = await seq();
const added = await fetch(BASE + "/api/ingest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
  session_id: "refresh-check", origin: "synthetic", page_context: "home", url: "https://www.bilibili.com/", observed_at: Date.now(),
  cards: [{ title: "刷新验收用新内容", url: "https://www.bilibili.com/video/BVrefresh001/", author: "验收UP", rank: 1, view_count: 1, duration_s: 60 }],
  actions: [], page: null }) }).then((response) => response.json());
if (added.accepted?.exposures !== 1) throw new Error("刷新用的合成记录未入库：" + JSON.stringify(added));
await page.waitForFunction((before) => Number(document.getElementById("ai-watcher-host").dataset.renderSeq) > before,
  { timeout: 30000 }, seqB0).catch(() => {});
const postB = await page.evaluate(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  const d = sr.querySelector("[data-role=evidencePane] details[data-metric]"); const panel = sr.querySelector("[data-role=evidencePane]");
  return { open: d ? d.open : null, scroll: panel ? panel.scrollTop : null, goal: sr.querySelector("[data-role=goal-input]")?.value ?? null };
});
const seqB1 = await seq();
check("B 数据变化触发了重绘", seqB1 > seqB0, "renderSeq " + seqB0 + " -> " + seqB1);
check("B 重绘后 details 仍展开", postB.open === true, "open=" + postB.open);
check("B 重绘后滚动位置保住", preB.scroll == null || Math.abs((postB.scroll ?? 0) - preB.scroll) <= 4, preB.scroll + " -> " + postB.scroll);
check("B 重绘没有把旧草稿复活", postB.goal === null, "goal=" + JSON.stringify(postB.goal));

// C. 手动刷新按钮：先打一个草稿，再点刷新 —— 这就是用户报的场景
await editGoal();
await page.evaluate(() => { const sr = document.getElementById("ai-watcher-host").shadowRoot; sr.querySelector("[data-role=goal-input]").focus(); });
await page.keyboard.type("游戏引擎", { delay: 80 });
const seqC0 = await seq();
const clicked = await page.evaluate(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  const btn = sr.querySelector("[data-role=refresh]");
  if (!btn) return false; btn.click(); return true;
});
await page.waitForFunction(() => {
  const sr = document.getElementById("ai-watcher-host").shadowRoot;
  return sr.querySelector("[data-role=refresh]")?.disabled === false;
}, { timeout: 40000 });
check("C 存在手动刷新按钮并可点", clicked === true, "found=" + clicked);
check("C 手动刷新会重绘", (await seq()) > seqC0, "renderSeq " + seqC0 + " -> " + (await seq()));
const afterC = await inputState();
check("C 手动刷新后草稿不被清空", afterC.value === "游戏引擎", "value=" + JSON.stringify(afterC.value));
check("C 手动刷新后焦点仍在输入框", afterC.focused === true, "focused=" + afterC.focused);

const bad = res.filter(r => !r.ok);
console.log("\n=== " + (res.length - bad.length) + "/" + res.length + " 通过" + (bad.length ? " · 失败：" + bad.map(b => b.n).join(" / ") : ""));
process.exitCode = bad.length ? 1 : 0;
} finally {
  try { await browser?.close(); } finally { chrome?.kill("SIGTERM"); srv.kill("SIGTERM"); }
}
