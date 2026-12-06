// 类目语料长跑采集器（离线工具，不属于产品运行路径）
//
// 目的：给「12 类归并」找真值。做法是打开 B 站的分区页与排行榜，
// 只读取页面上已经渲染出来的文字（标题、UP 名、时长），不调任何平台接口、
// 不拦截网络、不做账号操作，也不读页面里的 JS 变量。
//
// 真值从哪来：站在哪个分区页，页面上列的就是那个分区的视频。
// 例如 /v/popular/rank/tech 的 100 条就是「科技」分区的排行。
//
// 用法：
//   node tools/category-harvest.mjs --out ignore/temp/category-corpus --minutes 20
//   node tools/category-harvest.mjs --out ... --only rank,region,home
// 断点续跑：<out>/state.json 记录已完成的页面，重跑会跳过。

import { createRequire } from "node:module";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "./chrome-path.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "ignore/temp/e2e-deps/"));
const puppeteer = require("puppeteer-core");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// 排行榜按分区列，页面本身就是标签，不需要再判一次。
const RANK_SLUGS = [
  "douga", "guochuang", "music", "dance", "game", "knowledge", "tech", "life",
  "food", "cinephile", "fashion", "information", "ent", "kekai", "sports", "auto", "animal",
];

// 分区首页（进页后从页面自己的导航里发现子分区，不硬编码子分区表）。
const REGION_SLUGS = [
  "douga", "game", "knowledge", "tech", "life", "food", "cinephile", "music",
  "dance", "fashion", "information", "ent", "sports", "car", "animal",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = { out: "ignore/temp/category-corpus", minutes: 20, only: ["rank", "region", "home"], scrolls: 3 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") out.out = argv[++i];
    else if (arg === "--minutes") out.minutes = Number(argv[++i]);
    else if (arg === "--only") out.only = String(argv[++i]).split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--scrolls") out.scrolls = Math.max(1, Number(argv[++i]));
    else if (arg === "--profile") out.profile = argv[++i];
    else if (arg === "--help") { console.log("node tools/category-harvest.mjs --out <dir> --minutes <n> --only rank,region,home --scrolls <n>"); process.exit(0); }
    else throw new Error("未知参数: " + arg);
  }
  return out;
}

// 页面内抽取：只读 DOM 文字。传函数给 page.evaluate，避免手写字符串转义出错。
function extractPage() {
  const text = (el) => (el && el.textContent ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const bvidOf = (href) => {
    const m = String(href || "").match(/BV[0-9A-Za-z]{10}/);
    return m ? m[0] : null;
  };
  const durSec = (raw) => {
    const parts = String(raw || "").trim().split(":").map((x) => Number(x));
    if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
    // 分区页封面把播放数、弹幕数、时长连在一起，取到的可能是「91260140:33」这种串，别当真
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 59) || parts[0] > 24) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  };
  // 分区页封面上那串「442.5万12402:08」不是标题
  const isStatsText = (t) => /^\d/.test(t) && /\d{1,2}:\d{2}/.test(t);
  // UP 名后面常跟着「· 08-14」「· 昨天 20:00」，要切掉
  const cleanUp = (t) => String(t || "").split(" · ")[0].split("·")[0].trim();
  const rows = [];
  const seen = new Set();
  const push = (bvid, title, upName, durationText) => {
    if (!bvid || seen.has(bvid)) return;
    const t = String(title || "").trim();
    if (!t) return;
    seen.add(bvid);
    rows.push({ bvid, title: t.slice(0, 200), up_name: String(upName || "").slice(0, 80), duration_s: durSec(durationText) });
  };

  // 1) 排行榜条目：.rank-item > .info > a.title
  for (const el of document.querySelectorAll(".rank-item")) {
    const a = el.querySelector("a.title") || el.querySelector("a[href*='/video/BV']");
    if (!a) continue;
    push(bvidOf(a.getAttribute("href")), a.getAttribute("title") || text(a), cleanUp(text(el.querySelector(".up-name")), ""), text(el.querySelector(".duration")));
  }

  // 2) 普通视频卡：.bili-video-card
  //    首页 feed 的标题在 .bili-video-card__info--tit；分区页换成封面锚点 + 标题锚点 + img[alt]，
  //    所以按"标题元素 → 锚点 title 属性 → 非封面锚点文字 → 封面图 alt"的顺序取，避免抓到播放数/时长。
  for (const el of document.querySelectorAll(".bili-video-card")) {
    const cover = el.querySelector("a.bili-video-card__image--link[href]") || el.querySelector("a.bili-cover-card[href]") || el.querySelector("a[href*='/video/BV']");
    if (!cover) continue;
    const titleEl = el.querySelector(".bili-video-card__info--tit");
    let title = text(titleEl) || (titleEl && titleEl.getAttribute("title")) || "";
    if (!title) {
      for (const a of el.querySelectorAll("a[href*='/video/BV']")) {
        const t = a.getAttribute("title") || text(a);
        if (t && !isStatsText(t)) { title = t; break; }
      }
    }
    if (!title) {
      const img = el.querySelector("img[alt]");
      if (img) title = img.getAttribute("alt") || "";
    }
    const owner = el.querySelector(".bili-video-card__author, .bili-video-card__info--author, a.bili-video-card__info--owner, a[href*='space.bilibili.com']");
    push(bvidOf(cover.getAttribute("href")), title,
      cleanUp(text(owner), "space.bilibili.com") || cleanUp(text(el.querySelector(".bili-video-card__author")), ""),
      text(el.querySelector(".bili-video-card__stats__duration")) || text(el.querySelector(".bili-cover-card__stats")));
  }

  // 3) 兜底：老式卡片
  if (rows.length === 0) {
    for (const el of document.querySelectorAll("[class*=video-card], [class*=rank-item], [class*=video-item]")) {
      const a = el.querySelector("a[href*='/video/BV']");
      if (!a) continue;
      push(bvidOf(a.getAttribute("href")), a.getAttribute("title") || text(a), "", "");
    }
  }

  // 分区页自己的子分区入口（用于发现子分区名，不参与分类判断）
  const subRegions = [...document.querySelectorAll("a[href*='/v/']")]
    .map((a) => ({ href: a.getAttribute("href") || "", name: text(a) }))
    .filter((x) => /^\/\/www\.bilibili\.com\/v\/[a-z]+\/[a-z0-9_-]+\/$/.test(x.href))
    .slice(0, 40);
  return { rows, title: document.title, subRegions };
}

function loadState(file) {
  if (!existsSync(file)) return { done: [], pages: 0, rows: 0 };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return { done: parsed.done ?? [], pages: parsed.pages ?? 0, rows: parsed.rows ?? 0 };
  } catch {
    return { done: [], pages: 0, rows: 0 };
  }
}

function saveState(file, state) {
  writeFileSync(file, JSON.stringify({ done: state.done, pages: state.pages, rows: state.rows }, null, 1));
}

async function harvestOne(page, url, label, kind, state, sink, itemsFile, scrolls = 3) {
  if (state.done.includes(url)) return null;
  const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await sleep(1200 + Math.floor(Math.random() * 600));
  for (let i = 0; i < scrolls; i += 1) {
    await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.9));
    await sleep(600);
  }
  const data = await page.evaluate(extractPage);
  let got = 0;
  for (const row of data.rows ?? []) {
    if (sink({ ...row, source_kind: kind, source_label: label, page_url: url, at: Date.now() }, itemsFile)) got += 1;
  }
  state.done.push(url);
  state.pages += 1;
  state.rows += got;
  console.log("[harvest] " + kind + " " + label + " " + (res && res.status ? res.status() : "?") + " +" + got + "（累计 " + state.rows + "）");
  return data;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });
  const itemsFile = join(outDir, "items.jsonl");
  const stateFile = join(outDir, "state.json");
  const state = loadState(stateFile);
  const seen = new Set();
  if (existsSync(itemsFile)) {
    for (const line of readFileSync(itemsFile, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { seen.add(JSON.parse(line).bvid); } catch { /* 忽略半行 */ }
    }
  }
  // 同一 bvid 只留第一次出现的标签（排行榜优先），避免同一标题被多标签污染。
  const sink = (row, file) => {
    if (!row.bvid || !row.title || seen.has(row.bvid)) return false;
    seen.add(row.bvid);
    appendFileSync(file, JSON.stringify(row) + "\n");
    return true;
  };

  const profile = args.profile ? resolve(ROOT, args.profile) : join(ROOT, "ignore/temp/category-harvest-profile");
  mkdirSync(profile, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    userDataDir: profile,
    args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--disable-blink-features=AutomationControlled"],
    defaultViewport: { width: 1440, height: 1000 },
  });
  const page = await browser.newPage();
  await page.setUserAgent(UA);
  const deadline = Date.now() + args.minutes * 60_000;
  const budget = () => Date.now() < deadline;

  try {
    if (args.only.includes("rank")) {
      for (const slug of RANK_SLUGS) {
        if (!budget()) break;
        try {
          await harvestOne(page, "https://www.bilibili.com/v/popular/rank/" + slug, slug, "rank", state, sink, itemsFile, args.scrolls);
        } catch (error) {
          console.log("[harvest] rank " + slug + " 失败: " + (error && error.message ? error.message : error));
        }
        saveState(stateFile, state);
      }
    }

    if (args.only.includes("region") && budget()) {
      const discovered = new Map();
      for (const slug of REGION_SLUGS) {
        if (!budget()) break;
        try {
          const data = await harvestOne(page, "https://www.bilibili.com/v/" + slug + "/", slug, "region", state, sink, itemsFile, args.scrolls);
          for (const sub of (data && data.subRegions) || []) {
            const url = sub.href.replace(/^\/\//, "https://");
            if (sub.name && sub.name.length <= 12) discovered.set(url, sub.name);
          }
        } catch (error) {
          console.log("[harvest] region " + slug + " 失败: " + (error && error.message ? error.message : error));
        }
        saveState(stateFile, state);
      }
      const subs = [...discovered].slice(0, 80);
      console.log("[harvest] 发现子分区 " + subs.length + " 个");
      for (const [url, name] of subs) {
        if (!budget()) break;
        try {
          await harvestOne(page, url, name, "region", state, sink, itemsFile, args.scrolls);
        } catch (error) {
          console.log("[harvest] sub " + name + " 失败: " + (error && error.message ? error.message : error));
        }
        saveState(stateFile, state);
      }
    }

    if (args.only.includes("home") && budget()) {
      // 首页 feed 用来测「没有分区号时的覆盖率」：它没有标签，只作覆盖样本。
      for (let round = 0; round < 12 && budget(); round += 1) {
        const url = "https://www.bilibili.com/?harvest=" + round;
        if (state.done.includes(url)) continue;
        try {
          const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
          await sleep(1800);
          let before = -1;
          for (let i = 0; i < 10 && budget(); i += 1) {
            await page.evaluate(() => window.scrollBy(0, window.innerHeight));
            await sleep(800);
            const data = await page.evaluate(extractPage);
            const rows = data.rows ?? [];
            for (const row of rows) sink({ ...row, source_kind: "home", source_label: "home", page_url: url, at: Date.now() }, itemsFile);
            if (rows.length === before) break;
            before = rows.length;
          }
          if (round % 2 === 1) await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
          state.done.push(url);
          state.pages += 1;
          console.log("[harvest] home round " + round + " " + (res && res.status ? res.status() : "?") + " 累计 " + state.rows);
        } catch (error) {
          console.log("[harvest] home 失败: " + (error && error.message ? error.message : error));
        }
        saveState(stateFile, state);
      }
    }
  } finally {
    await browser.close();
    saveState(stateFile, state);
  }

  console.log("[harvest] 完成：页面 " + state.pages + "，条目 " + seen.size + "，文件 " + itemsFile);
}

main().catch((error) => {
  console.error("[harvest] 失败: " + (error && error.stack ? error.stack : error));
  process.exit(1);
});
