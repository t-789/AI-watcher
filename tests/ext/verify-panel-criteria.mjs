// 核验浮层「判据展示」验收（PLAN-VERIFY-EVIDENCE 第 3 步）：四类标签 + 材料不足 + 网页正文 + 旧记录缺字段。
// 不连 B 站、不碰 3789：本机 3791 起一个只有 /video/BVtest/ 的静态页，页面里用桩模拟 chrome.runtime / chrome.storage，
// 再加载真实的 extension/content/verify-panel.js（PANEL_PATH 可指定兼容统一抽屉的版本做对照）。
// 用法：node tests/ext/verify-panel-criteria.mjs
//       PANEL_PATH=ignore/temp/panel-before-t3.js SHOT_TAG=before node tests/ext/verify-panel-criteria.mjs
import http from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E } from "../../tools/e2e/harness.mjs";

const { port: PORT, profile: PROFILE } = await setupE2E({ name: "panel-criteria", defaultPort: 3791 });
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OVERLAY = readFileSync(ROOT + "/extension/content/overlay.js", "utf8");
const PANEL = readFileSync(process.env.PANEL_PATH || ROOT + "/extension/content/verify-panel.js", "utf8");
const TAG = process.env.SHOT_TAG || "after";
const SHOTS = ROOT + "/ignore/temp/shots-t3";
mkdirSync(SHOTS, { recursive: true });
const { VERIFY } = await import(ROOT + "/src/core/constants.js");

// 三条断言：①五类判据齐全（含网页正文） ②题目相关但缺条件 ③缺字段的旧记录
const SOURCES_A = [
  { title: "国家航天局：嫦娥六号返回器成功着陆", url: "https://www.cnsa.gov.cn/a/1", site: "cnsa.gov.cn", tier: 1, stance: "support", subject: "嫦娥六号", quote: "嫦娥六号返回器成功着陆", snippet: "嫦娥六号返回器携带月球样品于 2024 年 6 月 25 日成功着陆", published_at: "2024-06-25", evidence: "web_body" },
  { title: "某媒体：嫦娥六号采样重量", url: "https://www.example.com/b/2", site: "example.com", tier: 3, stance: "contradict", diff: "number", quote: "采集月壤 1000 克", published_at: "2024-06-26" },
  { title: "某统计：2022 年全年数据", url: "https://www.example.com/c/3", site: "example.com", tier: 3, stance: "irrelevant", downgraded: "condition_mismatch", quote: "2022 年全年出生人口 956 万", scope: { matched: [], mismatched: ["2022年"], unknown: [] } },
  { title: "某百科：嫦娥五号", url: "https://www.example.com/d/4", site: "example.com", tier: 3, stance: "irrelevant", downgraded: "subject_mismatch", subject: "嫦娥五号", quote: "嫦娥五号完成采样返回" },
  { title: "只有标题的旧来源", url: "https://www.example.com/e/5", site: "example.com", tier: 3, stance: "irrelevant" },
];
const SOURCES_C = [
  { title: "后续报道：着陆后的结果", url: "https://www.example.com/g/8", site: "example.com", tier: 3, stance: "irrelevant", downgraded: "partial_coverage", subject: "嫦娥六号", quote: "嫦娥六号于 6 月 25 日着陆" },
  { title: "同稿摘要与正文说法不同", url: "https://www.example.com/h/9", site: "example.com", tier: 3, stance: "irrelevant", downgraded: "evidence_conflict", summary_stance: "support", evidence: "web_body", paragraph: { index: 4, url: "https://www.example.com/h/9", published_at: "2024-06-26", fetched_at: "2026-11-21T10:00:00Z", clause: "采集月壤 1935.3 克" } },
  { title: "电动自行车 CCC 认证新规", url: "https://www.example.com/i/10", site: "example.com", tier: 3, stance: "irrelevant", downgraded: "scope_unknown", quote: "每车配备一车一池", scope: { matched: [], mismatched: [], unknown: ["一车一池"], components: { value: [{ quote: "一车一电", state: "suspected_transcription", near: "一车一池" }] } } },
];
const items = [
  {
    verdict: "partially_off", reason: null,
    claim: { text: "嫦娥六号是第一个在月球背面采样的探测器", kind: "event", t: 92, query: "嫦娥六号 月球背面 采样", context: { entity: "中国嫦娥六号", qualifiers: ["2024年"] } },
    sources: SOURCES_A,
    related: [{ title: "知乎：嫦娥六号讨论", url: "https://zhuanlan.zhihu.com/p/9", site: "zhihu.com", tier: 4 }],
    counts: { S: 1, C: 1, independent: 5 },
    text: ["视频中的这句话：「嫦娥六号是第一个在月球背面采样的探测器」", "这句说法与来源部分一致，但有出入（数字不同）。", "依据范围：仅基于检索到的 6 个来源的标题与摘要，不代表全部信息。"].join("\n"),
    checked_at: Date.parse("2026-11-21T08:00:00Z"),
  },
  {
    verdict: "undetermined", reason: "no_relevant",
    claim: { text: "Python 3.12 才扩展了 f-string 的解析语法", kind: "event", t: 210, query: "Python f-string 3.12" },
    sources: [{ title: "官方文档：Python 3.6 引入 f-string", url: "https://docs.python.org/e/6", site: "docs.python.org", tier: 1, stance: "irrelevant", downgraded: "scope_unknown", quote: "Python 3.6 引入 f-string", snippet: "Python 3.6 引入 f-string，后续版本扩展了解析语法", scope: { matched: [], mismatched: [], unknown: ["3.12"] } }],
    related: [],
    counts: { S: 0, C: 0, independent: 1 },
    text: ["视频中的这句话：「Python 3.12 才扩展了 f-string 的解析语法」", "检索摘要没有提供足够的对应信息，暂时无法判断。", "依据范围：仅基于检索到的 1 个来源的标题与摘要，不代表全部信息。"].join("\n"),
    checked_at: Date.parse("2026-11-21T08:00:00Z"),
  },
  {
    verdict: "undetermined", reason: "no_relevant",
    claim: { text: "电动自行车新规要求一车一电", kind: "event", t: 320, query: "电动自行车 CCC 认证 新规" },
    sources: SOURCES_C,
    related: [],
    counts: { S: 0, C: 0, independent: 3 },
    text: ["视频中的这句话：「电动自行车新规要求一车一电」", "检索摘要没有提供足够的对应信息，暂时无法判断。", "依据范围：仅基于检索到的 3 个来源的标题与摘要，不代表全部信息。"].join("\n"),
    checked_at: Date.parse("2026-11-21T08:00:00Z"),
  },
  {
    // 旧记录：没有 downgraded / scope / evidence / snippet，仍要正常渲染
    verdict: "undetermined", reason: "single_source",
    claim: { text: "原生刷新率提高到了180Hz", kind: "number", t: 97.4 },
    sources: [{ title: "某站旧结论里的来源", url: "https://www.example.com/old/7", site: "example.com", tier: 3, stance: "support", quote: "原生4K 180Hz", published_at: "2026-09-23" }],
    related: [],
    counts: { S: 1, C: 0, independent: 1 },
    text: ["视频中的这句话：「原生刷新率提高到了180Hz」", "已找到 1 个独立来源支持这句说法，仍需交叉验证。", "依据范围：仅基于检索到的 1 个来源的标题与摘要，不代表全部信息。"].join("\n"),
    checked_at: Date.parse("2026-09-23T08:00:00Z"),
  },
];

function page() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>BVtest</title></head><body><video></video>
<script>
const RESULTS = ${JSON.stringify(items)};
window.__msgs = [];
// 观看秒数故意低于门槛（600×20%→120 秒）：只看读 peek 的展示，不触发自动核验
globalThis.__aiWatcher = { getState: () => ({ paused: false }), watchSeconds: () => 5,
  progress: () => ({ watched_s: 5, duration_s: 600, chars: 160, visibility: "visible" }),
  flushForVerify: async () => true, reportIssue: async () => ({ ok: true, data: { queued: false } }) };
window.__store = {};
window.chrome = {
  storage: { local: { get: async (k) => (k in window.__store ? { [k]: window.__store[k] } : {}), set: async (o) => { Object.assign(window.__store, o); } } },
  runtime: { sendMessage: async (msg) => {
    window.__msgs.push(msg);
    if (msg.type === "verify") return { ok: true, status: 200, data: { ok: true, content_id: "c1", enabled: true, gate: { status: "eligible" },
      transcript: { subtitle_seen: true }, peek: true, strategy: "legacy", deferred: [], status: "done", verifications: RESULTS, popup: null,
      last_round: { status: "done", received_chars: 160 } } };
    if (msg.type === "verifyStart") return { ok: true, status: 200, data: { status: "running" } };
    if (msg.type === "sourceLink") return { ok: true, status: 200, data: { state: "restricted", http_status: 403 } };
    if (msg.type === "verifyFeedback") return { ok: true, status: 200, data: { ok: true } };
    return { ok: false, status: 0 };
  } },
};
</script>
<script>${OVERLAY}</script><script>${PANEL}</script></body></html>`;
}

let current = null;
const server = http.createServer((req, res) => {
  if (req.url === "/favicon.ico") {
    res.writeHead(204);
    return res.end();
  }
  if (!current || !req.url.startsWith("/video/BVtest")) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page());
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(PORT, "127.0.0.1", resolve); });

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: "new", userDataDir: PROFILE,
  args: ["--no-first-run", ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : []), "--lang=zh-CN"],
});

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

try {
  current = true;
  const p = await browser.newPage();
  // 浮层是 shadow DOM 里现拼的：CSS/JS 写坏时最先表现出来的是页面报错或卡片尺寸为 0，两者都记下来
  const pageErrors = [];
  p.on("pageerror", (error) => pageErrors.push(String(error && error.message ? error.message : error)));
  p.on("console", (msg) => { if (msg.type() === "error") pageErrors.push("console: " + msg.text()); });
  await p.setViewport({ width: 1280, height: 800 });
  await p.goto("http://127.0.0.1:" + PORT + "/video/BVtest/", { waitUntil: "domcontentloaded" });
  const opened = await p.waitForFunction(() => window.__msgs.some((m) => m.type === "verify"), { timeout: 30000 }).catch(() => false);
  check("浮层发起只读 peek（不自动开跑）", opened && !(await p.evaluate(() => window.__msgs.some((m) => m.type === "verifyStart"))));
  await sleep(1200);
  await p.screenshot({ path: SHOTS + "/" + TAG + "-closed.png" });
  await p.evaluate(() => {
    const root = document.getElementById("ai-watcher-host").shadowRoot;
    root.querySelector('[data-role="ball"]').click();
    root.querySelector('[data-role="tabs"] [data-tab="verify"]').click();
  });
  await sleep(400);
  // 展开三条断言的来源区与其中第一条的「依据与上下文」
  await p.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    for (const node of shadow.querySelectorAll('.vp-claim [data-key="sources"]')) node.open = true;
    const scope = shadow.querySelector('.vp-claim [data-key="scope"]');
    if (scope) scope.open = true;
  });
  await sleep(400);
  const state = await p.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    const claims = [...shadow.querySelectorAll(".vp-claim")];
    const groups = [...shadow.querySelectorAll(".vp-src-group")].map((node) => node.textContent);
    const why = [...shadow.querySelectorAll(".vp-src-why")].map((node) => node.textContent);
    const tags = [...shadow.querySelectorAll(".vp-tag")].map((node) => ({ text: node.textContent, cls: node.dataset.class || "", stance: node.dataset.stance || "" }));
    const evid = [...shadow.querySelectorAll(".vp-evid")].map((node) => node.textContent);
    const para = [...shadow.querySelectorAll(".vp-para")].map((node) => node.textContent);
    const notes = [...shadow.querySelectorAll(".vp-src-note")].map((node) => node.textContent);
    const links = [...shadow.querySelectorAll(".vp-src-row > a")].map((node) => ({ text: node.textContent, title: node.title }));
    const checks = [...shadow.querySelectorAll('.vp-src-row .vp-btn')].filter((node) => node.textContent === "检查链接").length;
    const oldClaim = claims.find((node) => node.textContent.includes("原生刷新率提高到了180Hz"));
    return {
      text: shadow.querySelector(".vp").textContent, groups, why, notes, tags, evid, para, links, checks,
      claims: claims.length, badges: claims.map((node) => node.querySelector(".vp-badge").textContent),
      oldClaimText: oldClaim ? oldClaim.textContent : "", oldClaimScope: !!(oldClaim && oldClaim.querySelector('[data-key="scope"]')),
    };
  });
  await p.screenshot({ path: SHOTS + "/" + TAG + "-sources.png" });

  check("五类文案都在浮层上可见", ["支持这句", "与这句有出入", "对象或条件对不上", "题目相关，缺少对应证据", "当前材料不足"].every((label) => state.text.includes(label)), state.tags.map((t) => t.text).join(" / "));
  check("判定理由由字段推出：对象、年份、缺的条件", state.why.some((w) => w === "对象是「嫦娥五号」，这句锚定「中国嫦娥六号」") && state.why.some((w) => w.includes("来源写的是另一个年份")) && state.why.some((w) => w === "材料缺少这项条件/数值（「3.12」）"), state.why.join(" | "));
  check("部分覆盖与证据冲突分开说", state.why.some((w) => w === "来源讲的是后来的结果，未覆盖这句里的当时状态") && state.why.some((w) => w === "摘要与正文说法不一致，未据此判断（摘要原判支持）"), state.why.filter((w) => /后来|正文/.test(w)).join(" | "));
  check("疑似转写差异并排两边的原文", state.notes.includes("字幕写「一车一电」，来源写「一车一池」，疑似转写差异"), state.notes.join(" | "));
  check("正文来源显示段落号与网页正文", state.para.includes("第 5 段") && state.evid.includes("网页正文"), JSON.stringify({ para: state.para, evid: state.evid }));
  check("材料不足只给参与判断的材料，不猜原因", state.why.some((w) => w.startsWith("参与判断的材料：「只有标题的旧来源")), state.why.filter((w) => w.startsWith("参与判断的材料")).join(" | "));
  check("网页正文标记只出现在正文来源上（2 条正文，旧记录没有）", state.evid.length === 2 && state.evid.every((text) => text === "网页正文") && !state.oldClaimText.includes("网页正文"), JSON.stringify(state.evid));
  check("按四类分组（第一条断言 4 组）+ 单向标签", state.groups.length === 4 && state.groups.every((g) => /· \d+ 条$/u.test(g)), state.groups.join(" | "));
  check("旧记录（缺 downgraded/scope/evidence）正常渲染为「支持这句」", state.oldClaimText.includes("支持这句") && !state.oldClaimText.includes("当前材料不足"), state.oldClaimText.slice(0, 80));
  // 10 条比对来源 + 1 条相关链接：按钮与带标题的链接一个都不能少
  check("检查链接按钮与带标题的链接都还在", state.checks === 11 && state.links.length === 11 && state.links.every((l) => l.title && l.title.length > 0), "检查链接 " + state.checks + " 个 / 链接 " + state.links.length + " 条");
  check("聚合档位与独立支持数照旧显示", state.badges.some((b) => b === "部分有出入") && state.badges.some((b) => b === "单一来源支持 · 待补证"), state.badges.join(" / "));
  check("文案不含定性词", !VERIFY.bannedWords.find((w) => state.text.includes(w)), state.text.slice(0, 40));
  const layout = await p.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    const card = shadow.querySelector(".vp-card");
    const box = card.getBoundingClientRect();
    const row = shadow.querySelector(".vp-src-row");
    const tag = shadow.querySelector(".vp-tag");
    return {
      card: { w: Math.round(box.width), h: Math.round(box.height), hidden: card.hidden },
      cardBg: getComputedStyle(card).backgroundColor,
      rowHeight: row ? Math.round(row.getBoundingClientRect().height) : 0,
      tagColor: tag ? getComputedStyle(tag).color : "",
      whyColor: shadow.querySelector(".vp-src-why") ? getComputedStyle(shadow.querySelector(".vp-src-why")).color : "n/a",
    };
  });
  check("浮层真的渲染出来（卡片有尺寸、样式生效）", layout.card.w > 300 && layout.card.h > 200 && !layout.card.hidden && layout.cardBg === "rgb(255, 255, 255)" && layout.rowHeight > 20 && layout.tagColor !== "" && layout.whyColor !== "", JSON.stringify(layout));
  check("页面没有报错（CSS/JS 没有写坏）", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
  await p.close();
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log("\n判据展示验收（" + TAG + "）：" + (results.length - failed.length) + "/" + results.length + " 通过；截图在 ignore/temp/shots-t3/");
if (failed.length) process.exitCode = 1;
