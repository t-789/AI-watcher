// 用分区页的渲染标题（document.title）补全「分区名 → 12 类」表。
// 只用页面已渲染的文字：站在 /v/<slug>/ 时，标题里就写着这个分区叫什么。
// 目前产品拿不到 tname（扩展不上报），这张表是为"将来有路径上报分区名"准备的，
// 同时让 by_tname 与实际分区名对齐，避免出现"表里全是旧名字"。
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";

const ROOT = process.cwd();
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const { findChrome } = await import("./chrome-path.mjs");

const SLUG_CLASS = {
  douga: "动画", guochuang: "动画", music: "音乐", dance: "舞蹈", game: "游戏",
  knowledge: "知识", tech: "科技", life: "生活", food: "美食", cinephile: "影视",
  fashion: "时尚", information: "资讯", ent: "其他", sports: "生活", car: "生活", animal: "生活",
};

const profile = ROOT + "/ignore/temp/hp-tname";
if (!existsSync(profile)) mkdirSync(profile, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  userDataDir: profile,
  args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN"],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
await page.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
const found = {};
for (const slug of Object.keys(SLUG_CLASS)) {
  try {
    await page.goto("https://www.bilibili.com/v/" + slug + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await new Promise((r) => setTimeout(r, 2200));
    const title = await page.title();
    // "舞蹈-哔哩哔哩 (゜-゜)つロ 干杯~-bilibili" → 取第一个 "-" 前面那段
    const name = String(title).split("-")[0].replace(/\s+/g, "").trim();
    // 分区页顶部导航里通常也写着当前分区名，再抓一遍做交叉核对
    const crumbs = await page.evaluate(() => [...document.querySelectorAll("a[href*='/v/']")]
      .map((a) => (a.textContent || "").replace(/\s+/g, "").trim())
      .filter((t) => t && t.length <= 8).slice(0, 12));
    found[slug] = { name, title: String(title).slice(0, 60), crumbs };
    console.log(slug + " → " + name + "   （标题 " + String(title).slice(0, 30) + "；导航 " + crumbs.join("/") + "）");
  } catch (error) {
    console.log(slug + " 失败: " + (error?.message ?? error));
  }
}
await browser.close();

const out = {};
for (const [slug, info] of Object.entries(found)) {
  if (!info.name) continue;
  out[info.name] = SLUG_CLASS[slug];
}
const file = ROOT + "/ignore/temp/tname-map.json";
writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
const cfg = JSON.parse(readFileSync(ROOT + "/config/stream-analysis/category.json", "utf8"));
const missing = Object.entries(out).filter(([name]) => !(name in (cfg.by_tname ?? {})));
console.log("\n抓到分区名 " + Object.keys(out).length + " 个，其中表里还没有的 " + missing.length + " 个："
  + (missing.map(([n, c]) => n + "→" + c).join(" ") || "（无）"));
console.log("写出 " + file);
