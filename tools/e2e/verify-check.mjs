// 核验浮层验收（PLAN-VERIFY 阶段 5）：不连 B 站、不碰 3789。
// 在本机 3791 起一个只有 /video/BVtest/ 的静态页，页面里用桩模拟 chrome.runtime / chrome.storage 与采集脚本的 watchSeconds，
// 再加载真实的 extension/content/verify-panel.js，检查：不适用不显示、满 30 秒自动启动、两档自动展开一次、每日上限、反馈、字幕提示、链接带标题、无定性词。
// 用法：node tools/e2e/verify-check.mjs
import http from "node:http";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E } from "./harness.mjs";

const { port: PORT, profile: PROFILE, runDir: RUN } = await setupE2E({ name: "verify", defaultPort: 3791 });
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try {
  puppeteer = require("puppeteer-core");
} catch {
  console.error("缺少 puppeteer-core：mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core");
  process.exit(2);
}
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OVERLAY = readFileSync(ROOT + "/extension/content/overlay.js", "utf8");
const PANEL = readFileSync(ROOT + "/extension/content/verify-panel.js", "utf8");
const { VERIFY } = await import(ROOT + "/src/core/constants.js");

const CLAIM = { text: "原生刷新率提高到了180Hz", kind: "number", t: 97.4, query: "小米电视 180Hz" };
const contradicted = {
  verdict: "contradicted", reason: null, claim: CLAIM,
  sources: [
    { title: "新华网：小米电视参数", url: "https://www.xinhuanet.com/a/1", site: "xinhuanet.com", tier: 2, stance: "contradict", quote: "刷新率为165Hz", published_at: "2026-09-23" },
    { title: "IT之家：小米电视上手", url: "https://www.ithome.com/b/2", site: "ithome.com", tier: 3, stance: "contradict", quote: "165Hz", published_at: "2026-09-24" },
  ],
  related: [{ title: "知乎：180Hz 有必要吗", url: "https://zhuanlan.zhihu.com/p/3", site: "zhihu.com", tier: 4 }],
  text: ["视频中的这句话：「原生刷新率提高到了180Hz」", "检索到的来源与这句说法不一致。", "· [不一致] xinhuanet.com｜新华网：小米电视参数（https://www.xinhuanet.com/a/1）", "依据范围：仅基于检索到的 3 个来源的标题与摘要，不代表全部信息。", "检索时间：2026-11-09"].join("\n"),
  checked_at: Date.parse("2026-11-09T08:00:00Z"),
};
const consistent = { ...contradicted, verdict: "consistent", sources: contradicted.sources.map((s) => ({ ...s, stance: "support" })), text: contradicted.text.replace("检索到的来源与这句说法不一致。", "检索到的来源与这句说法一致。") };

// 页面里的桩：scenario 决定服务端怎么回答；所有消息记在 window.__msgs
function page(scenario) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>BVtest</title></head><body><video></video>
<script>
window.__msgs = [];
window.__store = ${JSON.stringify(scenario.storage || {})};
const S = ${JSON.stringify(scenario)};
let peeks = 0;
window.__watch = 0;
window.__chars = 160;
window.__flushed = 0;
globalThis.__aiWatcher = { getState: () => ({ paused: false }), watchSeconds: () => window.__watch,
  progress: () => ({ watched_s: window.__watch, duration_s: S.duration || null, chars: window.__chars, visibility: "visible" }),
  flushForVerify: async () => { window.__flushed++; return S.flush !== false; },
  reportIssue: async () => { window.__msgs.push({ type: "issue" }); return { ok: true, data: { queued: false } }; }
};
window.chrome = {
  storage: { local: {
    get: async (k) => (k in window.__store ? { [k]: window.__store[k] } : {}),
    set: async (o) => { Object.assign(window.__store, o); },
  } },
  runtime: { sendMessage: async (msg) => {
    window.__msgs.push(msg);
    if (msg.type === "verify") {
      peeks += 1;
      const started = window.__msgs.some((m) => m.type === "verifyStart");
      const base = { ok: true, content_id: "c1", enabled: true, gate: { status: S.gate }, transcript: { subtitle_seen: S.subtitle_seen }, peek: true };
      if (!started) return { ok: true, status: 200, data: { ...base, status: "idle", verifications: [], popup: null } };
      const done = window.__msgs.filter((m) => m.type === "verify").length >= 3;
      return { ok: true, status: 200, data: done ? { ...base, status: S.outcome || "done", verifications: S.verifications, popup: S.popup, last_round: { status: S.outcome || "done", received_chars: 160 } } : { ...base, status: "running", verifications: [], popup: null } };
    }
    if (msg.type === "verifyStart") return { ok: true, status: 200, data: { status: "running" } };
    if (msg.type === "verifyFeedback") return { ok: true, status: 200, data: { ok: true } };
    return { ok: false, status: 0 };
  } },
};
</script>
<script>${OVERLAY}</script><script>${PANEL}</script></body></html>`;
}

let current = null;
const server = http.createServer((req, res) => {
  if (!current || !req.url.startsWith("/video/BVtest")) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page(current));
});
await new Promise((r, reject) => { server.once("error", reject); server.listen(PORT, "127.0.0.1", r); });

let browser;
try {
  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", userDataDir: PROFILE, args: ["--no-first-run", "--lang=zh-CN"] });
} catch (error) {
  server.close();
  throw error;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

async function open(scenario) {
  current = scenario;
  const p = await browser.newPage();
  await p.goto("http://127.0.0.1:" + PORT + "/video/BVtest/", { waitUntil: "domcontentloaded" });
  return p;
}
const shadowText = (p) => p.evaluate(() => {
  const host = document.getElementById("ai-watcher-verify-host");
  return host ? { shown: host.style.display !== "none", text: host.shadowRoot.querySelector(".vp").textContent, cardOpen: !host.shadowRoot.querySelector(".vp-card").hidden, alert: host.shadowRoot.querySelector(".vp-pill").dataset.alert } : null;
});
const msgs = (p) => p.evaluate(() => window.__msgs.map((m) => m.type + (m.kind ? ":" + m.kind : "")));

try {
  // 1. 不适用：不显示
  {
    const p = await open({ gate: "not_applicable", subtitle_seen: true, verifications: [], popup: null });
    await sleep(3500);
    const st = await shadowText(p);
    check("不适用的内容不显示浮层", st && !st.shown, JSON.stringify(st && { shown: st.shown }));
    await p.close();
  }
  // 2. 可核验：先安静显示，满 30 秒自动启动，结论为「不一致」→ 自动展开一次 + 反馈
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: 0 });
    await sleep(5000);
    let st = await shadowText(p);
    check("可核验：显示安静的「核验」入口，不自动展开", st && st.shown && !st.cardOpen && st.text.includes("核验"), JSON.stringify(st));
    check("没满 30 秒不启动核验", !(await msgs(p)).includes("verifyStart"));
    await p.evaluate(() => { window.__watch = 31; });
    await sleep(14000);
    st = await shadowText(p);
    check("满 30 秒自动启动核验", (await msgs(p)).includes("verifyStart"));
    check("「不一致」自动展开并标红", st.cardOpen && st.alert === "1", "alert=" + st.alert);
    check("展开内容含原句、档位文案、依据范围", st.text.includes("原生刷新率提高到了180Hz") && st.text.includes("不一致") && st.text.includes("依据范围"));
    const links = await p.evaluate(() => [...document.getElementById("ai-watcher-verify-host").shadowRoot.querySelectorAll("a")].map((a) => ({ text: a.textContent, href: a.href })));
    check("来源链接显示标题而不是网址", links.length === 3 && links.every((l) => !l.text.startsWith("http")), links.map((l) => l.text).join(" | "));
    const banned = VERIFY.bannedWords.find((w) => st.text.includes(w));
    check("浮层文本不含定性词", !banned, banned || "");
    const book = await p.evaluate(() => window.__store.aiwatcher_verify_popups);
    check("自动展开计入当天次数", book && book.count === 1 && book.shown.length === 1, JSON.stringify(book));
    await p.evaluate(() => [...document.getElementById("ai-watcher-verify-host").shadowRoot.querySelectorAll(".vp-btn")].find((b) => b.textContent === "判错了").click());
    await sleep(500);
    check("「判错了」发出 wrong 反馈", (await msgs(p)).includes("verifyFeedback:wrong"));
    await p.close();
  }
  // 3. 当天已弹 3 次：不自动展开，但仍标红可点开
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: 0, storage: { aiwatcher_verify_popups: { day: "", count: 0, shown: [] } } });
    await p.evaluate(() => {
      const d = new Date();
      window.__store.aiwatcher_verify_popups = { day: d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(), count: 3, shown: ["/video/other"] };
      window.__watch = 31;
    });
    await sleep(17000);
    const st = await shadowText(p);
    check("当天已弹 3 次：不再自动展开，入口仍标红", st && !st.cardOpen && st.alert === "1");
    await p.close();
  }
  // 4. 「一致」不自动展开；没开字幕时点开能看到字幕提示
  {
    const p = await open({ gate: "eligible", subtitle_seen: false, verifications: [consistent], popup: null });
    await p.evaluate(() => { window.__watch = 31; });
    await sleep(17000);
    let st = await shadowText(p);
    check("「一致」不自动展开", st && !st.cardOpen && st.alert === "0", st && st.text.slice(0, 20));
    await p.evaluate(() => document.getElementById("ai-watcher-verify-host").shadowRoot.querySelector(".vp-pill").click());
    await sleep(500);
    st = await shadowText(p);
    check("点开后看到结论与字幕提示", st.cardOpen && st.text.includes("一致") && st.text.includes("开启字幕后"));
    await p.close();
  }
  // 真实两个浮层脚本共同加载，检查长文案、窄屏、缩放和抽屉避让。
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [], popup: null, outcome: "no_claims", duration: 600 });
    await p.evaluate(() => { window.__watch = 31; });
    await sleep(4000);
    check("600 秒视频在 31 秒时尚未达到 20% 门槛", !(await msgs(p)).includes("verifyStart"));
    await p.evaluate(() => { window.__watch = 121; });
    await sleep(14000);
    check("达到 20% 自动核验前先冲洗字幕", await p.evaluate(() => window.__flushed === 1));
    for (const [width, height, scale] of [[1365, 900, 1], [390, 844, 1], [683, 450, 2]]) {
      await p.setViewport({ width, height, deviceScaleFactor: scale });
      const rects = await p.evaluate(() => {
        const verify = document.getElementById("ai-watcher-verify-host").shadowRoot;
        const overlay = document.getElementById("ai-watcher-overlay-host") || [...document.querySelectorAll("div")].find((e) => e.shadowRoot?.querySelector(".aw-caption"));
        const pill = verify.querySelector(".vp-pill").getBoundingClientRect();
        const caption = overlay.shadowRoot.querySelector(".aw-caption").getBoundingClientRect();
        return { left: pill.left, right: pill.right, height: pill.height, bottom: pill.bottom, captionTop: caption.top, text: verify.querySelector(".vp-pill").textContent };
      });
      check("长文案不逐字换行且避开状态条 " + width + "px", rects.left >= 0 && rects.right <= width && rects.height < 40 && rects.bottom < rects.captionTop, JSON.stringify(rects));
      await p.screenshot({ path: RUN + "/layout-" + width + ".png" });
    }
    await p.evaluate(() => document.getElementById("ai-watcher-verify-host").shadowRoot.querySelector(".vp-pill").click());
    await sleep(200);
    check("无断言仍有新内容、重试和记录问题入口", await p.evaluate(() => {
      const text = document.getElementById("ai-watcher-verify-host").shadowRoot.textContent;
      return text.includes("核验新内容") && text.includes("重新核验") && text.includes("记录问题");
    }));
    await p.evaluate(() => [...document.getElementById("ai-watcher-verify-host").shadowRoot.querySelectorAll("button")].find((b) => b.textContent === "记录问题").click());
    check("无结果也能记录问题", (await msgs(p)).includes("issue"));
    await p.evaluate(() => {
      const overlay = [...document.querySelectorAll("div")].find((e) => e.shadowRoot?.querySelector(".aw-ball"));
      overlay.shadowRoot.querySelector(".aw-ball").click();
    });
    check("抽屉展开时核验浮层避让", await p.evaluate(() => document.getElementById("ai-watcher-verify-host").style.visibility === "hidden"));
    await p.evaluate(() => {
      const overlay = [...document.querySelectorAll("div")].find((e) => e.shadowRoot?.querySelector(".aw-ball"));
      overlay.shadowRoot.querySelector(".aw-close").click();
      const originalNow = Date.now;
      Date.now = () => originalNow() + 61000;
      window.__chars = 400;
    });
    await sleep(6500);
    check("无断言后新增字幕会自动启动下一轮", await p.evaluate(() => window.__msgs.filter((m) => m.type === "verifyStart").length === 2));
    await p.close();
  }
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [], popup: null, flush: false });
    await p.evaluate(() => { window.__watch = 31; });
    await sleep(4500);
    check("字幕冲洗失败不会启动核验", !(await msgs(p)).includes("verifyStart"));
    const st = await shadowText(p);
    check("冲洗失败显示可重试状态", st.text.includes("核验未完成"));
    await p.close();
  }
} finally {
  await browser.close();
  server.close();
  writeFileSync(RUN + "/verify-check-report.json", JSON.stringify(results, null, 2));
}

const failed = results.filter((r) => !r.ok);
console.log("\nverify-check: " + (results.length - failed.length) + "/" + results.length + " 通过");
process.exit(failed.length ? 1 : 0);
