// 抽屉内容核验验收（PLAN-VERIFY 阶段 5）：不连 B 站、不碰 3789。
// 在本机 3791 起一个只有 /video/BVtest/ 的静态页，页面里用桩模拟 chrome.runtime / chrome.storage 与采集脚本的 watchSeconds，
// 再加载真实的 extension/content/verify-panel.js，检查：适用性状态、满 30 秒自动启动、自动展开资格、每日上限、提醒开关、字幕提示与来源入口。
// 用法：node tools/e2e/verify-check.mjs
import http from "node:http";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, setupE2E } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";

const { port: PORT, profile: PROFILE, runDir: RUN } = await setupE2E({ name: "verify", defaultPort: 3791 });
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try {
  puppeteer = require("puppeteer-core");
} catch {
  console.error("缺少 puppeteer-core：mkdir -p ignore/temp/e2e-deps && cd ignore/temp/e2e-deps && npm i puppeteer-core");
  process.exit(2);
}
const CHROME = findChrome();
const OVERLAY = readFileSync(ROOT + "/extension/content/overlay.js", "utf8");
// PANEL_PATH 可指定兼容统一抽屉的核验脚本做对照。
const PANEL = readFileSync(process.env.PANEL_PATH || ROOT + "/extension/content/verify-panel.js", "utf8");
const { VERIFY, VERIFY_PROFILES } = await import(ROOT + "/src/core/constants.js");
const { ASSESSMENT_LABELS, ASSESSMENT_VERSION } = await import(ROOT + "/src/core/verify.js");

const CLAIM = { text: "原生刷新率提高到了180Hz", kind: "number", t: 97.4, query: "小米电视 180Hz" };
const assessment = (key, basis, popup = false) => ({
  assessment_version: ASSESSMENT_VERSION, assessment: key, assessment_label: ASSESSMENT_LABELS[key],
  assessment_basis: basis, auto_open_eligible: popup,
});
const contradicted = {
  ...assessment("strong_contradict", "2 份独立报道给出了不相符的说法。", true),
  verdict: "contradicted", reason: null, claim: CLAIM,
  sources: [
    { title: "新华网：小米电视参数", url: "https://www.xinhuanet.com/a/1", site: "xinhuanet.com", tier: 2, stance: "contradict", quote: "刷新率为165Hz", published_at: "2026-09-23" },
    { title: "IT之家：小米电视上手", url: "https://www.ithome.com/b/2", site: "ithome.com", tier: 3, stance: "contradict", quote: "165Hz", published_at: "2026-09-24" },
  ],
  related: [{ title: "知乎：180Hz 有必要吗", url: "https://zhuanlan.zhihu.com/p/3", site: "zhihu.com", tier: 4 }],
  text: ["视频中的这句话：「原生刷新率提高到了180Hz」", "检索到的来源与这句说法不一致。", "· [不一致] xinhuanet.com｜新华网：小米电视参数（https://www.xinhuanet.com/a/1）", "依据范围：仅基于检索到的 3 个来源的标题与摘要，不代表全部信息。", "检索时间：2026-11-09"].join("\n"),
  checked_at: Date.parse("2026-11-09T08:00:00Z"),
};
contradicted.assessment_sources = contradicted.sources.map((source) => ({ ...source, fact_vote: true }));
contradicted.assessment_related = contradicted.related;
const consistent = { ...contradicted, assessment_sources: contradicted.assessment_sources.map((source) => ({ ...source, stance: "support" })), ...assessment("strong_support", "2 份独立报道支持这句。"), verdict: "consistent", sources: contradicted.sources.map((s) => ({ ...s, stance: "support" })), text: contradicted.text.replace("检索到的来源与这句说法不一致。", "检索到的来源与这句说法一致。") };

// 页面里的桩：scenario 决定服务端怎么回答；所有消息记在 window.__msgs
let sharedStore = {};
let sharedMode = "standard";
function page(scenario) {
  const initialStore = scenario.sharedStorage ? { ...sharedStore, ...(scenario.storage || {}) } : (scenario.storage || {});
  const initialMode = scenario.sharedStorage ? sharedMode : (scenario.mode || "standard");
  return `<!doctype html><html><head><meta charset="utf-8"><title>BVtest</title></head><body><video></video>
<script>
const __origSetInterval = window.setInterval.bind(window);
const __origDateNow = Date.now.bind(Date);
const __t0 = __origDateNow();
const __SPEED = 4;
Date.now = () => __t0 + (__origDateNow() - __t0) * __SPEED;
window.setInterval = (fn, ms, ...args) => __origSetInterval(fn, Math.max(25, Math.floor((Number(ms) || 0) / __SPEED)), ...args);
window.__msgs = [];
window.__store = ${JSON.stringify(initialStore)};
window.__guardMode = ${JSON.stringify(initialMode)};
const S = ${JSON.stringify(scenario)};
const PROFILES = ${JSON.stringify(VERIFY_PROFILES)};
let profile = S.profile;
window.__goalError = false;
let peeks = 0;
window.__results = S.verifications;
window.__peeks = 0;
window.__verifyOffline = false;
window.__watch = S.initialWatch || 0;
window.__chars = 160;
window.__flushed = 0;
// 策略、进度步骤、待解析记录和「保持运行」都做成运行时可改：同一个页面里要能观察到进度文案逐级变化
let strategy = S.strategy || "legacy";
let round = S.round || null;
let deferred = S.deferred || [];
let hold = S.hold === true;
window.__setStrategy = (v) => { strategy = v; };
window.__setRound = (v) => { round = v; };
window.__setDeferred = (v) => { deferred = v; };
window.__setHold = (v) => { hold = v; };
const storageListeners = [];
window.__emitStorageChange = (changes) => {
  for (const [k, ch] of Object.entries(changes || {})) {
    if (ch && "newValue" in ch) {
      if (ch.newValue === undefined) delete window.__store[k];
      else window.__store[k] = structuredClone(ch.newValue);
      if (k === "aiwatcher_verify_mode" && typeof ch.newValue === "string") {
        window.__guardMode = ch.newValue;
      }
    }
  }
  for (const fn of storageListeners) {
    try { fn(changes, "local"); } catch {}
  }
};
globalThis.__aiWatcher = { getState: () => ({ paused: false }), watchSeconds: () => window.__watch,
  progress: () => ({ watched_s: window.__watch, duration_s: S.duration || null, chars: window.__chars, visibility: "visible" }),
  flushForVerify: async () => { window.__flushed++; return S.flush !== false; },
  reportIssue: async () => { window.__msgs.push({ type: "issue" }); return { ok: true, data: { queued: false } }; }
};
window.chrome = {
  storage: {
    local: {
      get: async (k) => (k in window.__store ? { [k]: structuredClone(window.__store[k]) } : {}),
      set: async (o) => {
        const changes = {};
        for (const [k, v] of Object.entries(o)) {
          changes[k] = { oldValue: window.__store[k], newValue: structuredClone(v) };
          window.__store[k] = structuredClone(v);
        }
        if (S.sharedStorage) {
          await fetch("/__shared_store", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) }).catch(() => {});
        }
      },
    },
    onChanged: {
      addListener: (fn) => { if (typeof fn === "function") storageListeners.push(fn); },
    },
  },
  runtime: { sendMessage: async (msg) => {
    window.__msgs.push(msg);
    if (msg.type === "status" && profile) {
      return { ok: true, data: { data_mode: profile.data_mode, window: profile.window, ai: { mode: "degraded" }, search: null } };
    }
    if (msg.type === "profile" && profile) return { ok: true, data: profile };
    if (msg.type === "goal" && profile) {
      if (window.__goalError) return { ok: false, status: 500, error: { message: "测试保存失败" } };
      const { goal_text, intent_mode } = msg.body;
      profile = { ...profile, goal: { present: true, text: goal_text, intent_mode } };
      return { ok: true, data: { goal_text, intent_mode, analysis_pending: false } };
    }
    if (msg.type === "verifySettingsGet") {
      if (S.sharedStorage) {
        const res = await fetch("/__shared_mode").then((r) => r.json());
        window.__guardMode = res.mode;
      }
      const p = PROFILES[window.__guardMode] || PROFILES.standard;
      return { ok: true, status: 200, data: { mode: p.mode, profile: { mode: p.mode, schedule: p.schedule, popup: p.popup, ui: p.ui } } };
    }
    if (msg.type === "verifySettingsSet") {
      window.__guardMode = msg.mode;
      if (S.sharedStorage) {
        await fetch("/__shared_mode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: msg.mode }) });
      }
      const p = PROFILES[window.__guardMode] || PROFILES.standard;
      return { ok: true, status: 200, data: { mode: p.mode, profile: { mode: p.mode, schedule: p.schedule, popup: p.popup, ui: p.ui } } };
    }
    if (msg.type === "verify") {
      peeks += 1; window.__peeks = peeks;
      if (window.__verifyOffline) return { ok: false, status: 0 };
      const activeMode = S.policy?.mode || window.__guardMode || "standard";
      const prof = PROFILES[activeMode] || PROFILES.standard;
      const policy = S.policy || { mode: prof.mode, auto_open_assessments: prof.popup.auto_open_assessments, min_contradict_for_popup: prof.popup.min_contradict_for_popup, ui: prof.ui };
      const schedule = S.schedule || prof.schedule;
      const started = S.initial_done || window.__msgs.some((m) => m.type === "verifyStart");
      // 越过门控：本次 run 之前发过带 override_gate 的启动，或已存结论本身带 gate_override
      const over = window.__msgs.some((m) => m.type === "verifyStart" && m.override_gate === true)
        || (window.__results || []).some((r) => r.gate_override === true);
      const live = over && Array.isArray(S.override_results) ? S.override_results : window.__results;
      const base = { ok: true, content_id: "c1", enabled: S.enabled !== false, gate: { status: S.gate }, transcript: { subtitle_seen: S.subtitle_seen, ...(S.transcript || {}) }, peek: true, strategy, deferred, policy, schedule };
      if (!started) return { ok: true, status: 200, data: { ...base, status: "idle", verifications: [], popup: null, last_round: null } };
      const done = !hold && (S.initial_done === true || (over && S.override_immediate === true) || window.__msgs.filter((m) => m.type === "verify").length >= 3);
      if (!done) return { ok: true, status: 200, data: { ...base, status: "running", verifications: S.live_results || over ? live : [], popup: null, last_round: round } };
      return { ok: true, status: 200, data: { ...base, status: S.outcome || "done", verifications: live, popup: S.popup, last_round: round || { status: S.outcome || "done", received_chars: 160 } } };
    }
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
const server = http.createServer(async (req, res) => {
  if (req.url === "/__shared_mode" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ mode: sharedMode }));
  }
  if (req.url === "/__shared_mode" && req.method === "POST") {
    let raw = ""; for await (const c of req) raw += c;
    sharedMode = JSON.parse(raw).mode || "standard";
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ mode: sharedMode }));
  }
  if (req.url === "/__shared_store" && req.method === "POST") {
    let raw = ""; for await (const c of req) raw += c;
    Object.assign(sharedStore, JSON.parse(raw));
    res.writeHead(200);
    return res.end("ok");
  }
  if (!current || (!req.url.startsWith("/video/BV") && req.url !== "/")) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page(current));
});
await new Promise((r, reject) => { server.once("error", reject); server.listen(PORT, "127.0.0.1", r); });

let browser;
try {
  // 受限环境（无特权沙箱的容器/CI）里 Chrome 自带沙箱起不来，渲染进程不启动就永远拿不到主框架，
  // 报错是 "Requesting main frame too early!"。默认不加，需要时设 E2E_NO_SANDBOX=1；profile 仍是一次性未登录的。
  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", userDataDir: PROFILE, args: ["--no-first-run", ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : []), "--lang=zh-CN"] });
} catch (error) {
  server.close();
  throw error;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

async function open(scenario, path) {
  current = scenario;
  const p = await browser.newPage();
  await p.goto("http://127.0.0.1:" + PORT + (path || (scenario.home ? "/" : "/video/BVtest/")), { waitUntil: "domcontentloaded" });
  return p;
}
const openVerify = (p) => p.evaluate(() => {
  const root = document.getElementById("ai-watcher-host").shadowRoot;
  if (root.querySelector('[data-role="drawer"]').hidden) root.querySelector('[data-role="ball"]').click();
  root.querySelector('[data-role="tabs"] [data-tab="verify"]').click();
});
const shadowText = (p) => p.evaluate(() => {
  const root = document.getElementById("ai-watcher-host")?.shadowRoot;
  if (!root) return null;
  const drawerOpen = !root.querySelector('[data-role="drawer"]').hidden;
  const pane = root.querySelector('[data-role="verifyPane"]');
  const selected = drawerOpen && !pane.hidden;
  return {
    drawerOpen, selected, text: pane.textContent,
    cardOpen: selected && !pane.querySelector(".vp-card").hidden && !pane.querySelector('[data-role="verify-facts"]').hidden,
    badge: root.querySelector('[data-role="ball"]').dataset.verify,
  };
});
const msgs = (p) => p.evaluate(() => window.__msgs.map((m) => m.type + (m.kind ? ":" + m.kind : "")));
// 启动核验消息的实际字段（含手动越门控与失败重试）
const starts = (p) => p.evaluate(() => window.__msgs.filter((m) => m.type === "verifyStart").map((m) => ({ trigger: m.trigger, force: m.force === true, override_gate: m.override_gate === true, retry_failed: m.retry_failed === true })));
// 只读核验轮次状态提示，避开字幕和可用性提示。
const hintText = (p) => p.evaluate(() => {
  const node = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="verify-status"]');
  return node ? node.textContent : "";
});
// 超时只返回 false，让断言自己记 FAIL：未改动浮层上跑 Before 时这些条件本来就等不到
const waitFor = async (p, fn, timeout = 20000) => {
  try {
    await p.waitForFunction(fn, { timeout });
    return true;
  } catch {
    return false;
  }
};
// 超时只返回 false，让断言自己记 FAIL：未改动浮层上跑 Before 时这里本来就等不到 agent 文案
const waitHint = async (p, part) => {
  try {
    await p.waitForFunction((want) => {
      const node = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="verify-status"]');
      return !!node && node.textContent.includes(want);
    }, { timeout: 15000 }, part);
    return true;
  } catch {
    return false;
  }
};

try {
  if (process.env.VERIFY_UI_FOLLOWUP_ONLY !== "1") {
  // 1. 不适用（娱乐 / vlog / 观点等）：不再整块隐藏，只给安静的「手动核验」入口
  {
    const p = await open({ gate: "not_applicable", subtitle_seen: true, verifications: [], popup: null });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await sleep(50);
    const closed = await shadowText(p);
    check("不适用：保持抽屉关闭，无结果角标", !closed.drawerOpen && closed.badge === "0", JSON.stringify(closed));
    await openVerify(p);
    check("不适用的内容可在核验页手动核验", (await shadowText(p)).text.includes("这类视频默认不自动核验"));
    check("不适用：不会自动启动核验", !(await msgs(p)).includes("verifyStart"));
    await p.close();
  }
  // 1b. 面板被关掉（enabled:false）时才真的不显示
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [], popup: null, enabled: false });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await sleep(50);
    await openVerify(p);
    const st = await shadowText(p);
    check("服务关闭核验时显示说明", st.selected && !st.cardOpen && st.text.includes("未启用内容核验"));

    await p.close();
  }
  // 1c. 手动越门控（P4）：入口 → 说明 → 点击带 override_gate → 结论照常渲染但不进自动展开
  {
    const SHOT = RUN + "/manual-after";
    const overItem = { ...contradicted, gate_override: true };
    const p = await open({ gate: "not_applicable", subtitle_seen: true, verifications: [], popup: null, override_results: [overItem], override_immediate: true });
    await p.setViewport({ width: 1280, height: 800 });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await sleep(50);
    await p.screenshot({ path: SHOT + "-closed.png" });
    let st = await shadowText(p);
    check("手动核验入口等待用户打开抽屉", !st.drawerOpen && st.badge === "0");
    await openVerify(p);
    await sleep(50);
    st = await shadowText(p);
    check("手动核验：卡片说明「这类视频默认不自动核验」", st.cardOpen && st.text.includes("这类视频默认不自动核验"), st.text.slice(0, 40));
    check("手动核验：主按钮沿用「现在核验」", await p.evaluate(() => [...document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll("button")].some((b) => b.dataset.primary === "1" && b.textContent === "现在核验")));
    await p.screenshot({ path: SHOT + "-card.png" });
    await p.evaluate(() => [...document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll("button")].find((b) => b.dataset.primary === "1").click());
    await p.waitForFunction(() => window.__msgs.some((m) => m.type === "verifyStart"), { timeout: 10000 });
    const sent = await starts(p);
    check("点击后发出的 verifyStart 带 override_gate:true、trigger:manual", sent.length === 1 && sent[0].override_gate === true && sent[0].trigger === "manual" && sent[0].force === false, JSON.stringify(sent));
    await waitFor(p, () => document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim").length === 1, 25000);
    st = await shadowText(p);
    check("越过门控后的结论照常渲染", st.text.includes("原生刷新率提高到了180Hz") && st.text.includes("发现 1 处可疑说法"));
    check("手动结论下隐藏门控文案且主按钮切为「核验新内容」", !st.text.includes("这类视频默认不自动核验") && st.text.includes("核验新内容"));
    await p.screenshot({ path: SHOT + "-results.png" });
    check("手动核验不写自动展开额度", await p.evaluate(() => window.__store.aiwatcher_verify_popups === undefined));
    await p.close();
  }
  // 1d. 已有手动结论 + 服务端给了 popup 序号：也不自动展开、不标红、不占额度
  {
    const p = await open({ gate: "not_applicable", subtitle_seen: true, verifications: [{ ...contradicted, gate_override: true }], popup: 0, initial_done: true });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    const st = await shadowText(p);
    check("已有手动结论也不自动展开（即使服务端给了 popup 序号）", !st.drawerOpen && st.badge === "0");
    check("已有手动结论不消耗自动展开额度", await p.evaluate(() => window.__store.aiwatcher_verify_popups === undefined), JSON.stringify(await p.evaluate(() => window.__store.aiwatcher_verify_popups ?? null)));
    await openVerify(p);
    await sleep(50);
    const opened = await shadowText(p);
    check("点开能看到手动结论并隐藏默认不自动核验文案", opened.cardOpen && !opened.text.includes("这类视频默认不自动核验") && opened.text.includes("发现 1 处可疑说法"));
    await p.close();
  }
  // 1e. 入口只对 not_applicable 开口：pending 保留分类提示并隐藏按钮、not_found（内容没入库）仍隐藏
  {
    const p = await open({ gate: "pending", subtitle_seen: true, verifications: [], popup: null });
    await p.waitForFunction(() => window.__peeks >= 2, { timeout: 30000 });
    await openVerify(p);
    const st = await shadowText(p);
    const btnHidden = await p.evaluate(() => document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector(".vp-btns")?.hidden === true);
    check("打标未完成（pending）时显示等待分类并屏蔽按钮", st.selected && st.cardOpen && st.text.includes("正在分析视频分类…") && btnHidden);
    await p.close();
  }
  {
    const p = await open({ gate: "not_found", subtitle_seen: true, verifications: [], popup: null });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await sleep(50);
    await openVerify(p);
    const st = await shadowText(p);
    check("内容还没入库时等待视频信息", st.selected && !st.cardOpen);
    await p.close();
  }
  // 历史争议继续抑制打扰。事实核验区保留来源引文并移除旧调试与常驻重核按钮。
  {
    const disputedItem = { ...contradicted, user_disputed: true };
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [disputedItem], popup: 0, initial_done: true });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    check("已标记争议的历史结论不会自动展开或占用额度", !(await shadowText(p)).drawerOpen
      && await p.evaluate(() => window.__store.aiwatcher_verify_popups === undefined));
    await openVerify(p);
    const state = await shadowText(p);
    check("删除事实核验的调试与常驻重核按钮", state.text.includes("原生刷新率提高到了180Hz") && state.text.includes("新华网")
      && !state.text.includes("重新核验") && !/判错了|已标记判错|检查链接|打不开|记录问题/.test(state.text));
    await p.close();
  }
  // 旧的类别静音在设置中可恢复，按同一存储键生效。
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: 0, initial_done: true,
      storage: { aiwatcher_verify_muted_kinds: ["number"] } });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    check("已有数字类别静音阻止自动展开", !(await shadowText(p)).drawerOpen);
    await openVerify(p);
    await p.click("#ai-watcher-host >>> [data-role=tabs] [data-tab=settings]");
    const input = "#ai-watcher-host >>> [data-role=verifyReminderSlot] input[value=number]";
    check("设置页读取原有静音偏好", await p.$eval(input, (node) => !node.checked));
    await p.click(input);
    await p.waitForFunction(() => window.__store.aiwatcher_verify_muted_kinds.length === 0);
    await waitFor(p, () => !document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="verifyPane"]').hidden, 15000);
    check("恢复类别后允许下一次合格提醒", (await shadowText(p)).cardOpen);
    await p.close();
  }
  // 1g. 待解析三类混合：统一汇总在底部折叠「核验范围」，不占首屏、不自动展开
  {
    const SHOT = RUN + "/deferred-after";
    const mixed = [
      { quote: "地球绕太阳一圈是一年", reason: "common_knowledge", missing: "教材里的基础事实，无需检索", from: "line", i: 2, t: 20 },
      { quote: "它最高支持 65W 充电", reason: "ambiguous_entity", missing: null, from: "line", i: 3, t: 41.2 },
      { quote: "售价只要三千多", reason: "missing_condition", missing: "型号", from: "claim", i: null, t: null },
    ];
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: null, deferred: mixed, initial_done: true });
    await p.setViewport({ width: 1280, height: 800 });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    const st = await shadowText(p);
    check("待解析提示不自动展开、不占自动展开额度", !st.cardOpen && (await p.evaluate(() => window.__store.aiwatcher_verify_popups === undefined)));
    await p.screenshot({ path: SHOT + "-closed.png" });
    await openVerify(p);
    await sleep(50);
    await p.screenshot({ path: SHOT + "-card.png" });
    const scopeState = await p.evaluate(() => {
      const box = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="scope-fold"]');
      return box ? { hidden: box.hidden, open: box.open, summary: box.querySelector("summary").textContent } : null;
    });
    check("底部核验范围默认收起", scopeState && !scopeState.hidden && !scopeState.open && scopeState.summary === "核验范围", JSON.stringify(scopeState));
    await p.evaluate(() => { document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').open = true; });
    await sleep(50);
    const scopeText = await p.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').textContent);
    check("展开核验范围后汇总未核验句数", scopeText.includes("另有 3 句因指代不明确等原因未核验。"), scopeText);
    const claimsCount = await p.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim").length);
    check("待解析条目不进入可疑项", claimsCount === 1);
    await p.screenshot({ path: SHOT + "-expanded.png" });
    await p.close();
  }
  // 1h. 只有公认常识：核验范围汇总为「属公认常识未检索」
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: null, initial_done: true, deferred: [
      { quote: "地球绕太阳一圈是一年", reason: "common_knowledge", missing: null, from: "line", i: 2, t: 20 },
      { quote: "水在一百摄氏度沸腾", reason: "common_knowledge", missing: "基础物理常识", from: "line", i: 4, t: 33 },
    ] });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await openVerify(p);
    await sleep(50);
    await p.evaluate(() => { document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').open = true; });
    await sleep(50);
    const scopeText = await p.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').textContent);
    check("只有公认常识时核验范围提示「另有 2 句属公认常识未检索。」", scopeText.includes("另有 2 句属公认常识未检索。"), scopeText);
    await p.close();
  }
  // 1i. 混合名额已满与提问/猜测的未核验记录：不进可疑项、在核验范围汇总
  {
    const SHOT = RUN + "/deferred-destinations-after";
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: null, initial_done: true, deferred: [
      { quote: "电池容量是五千毫安时", reason: "pending_budget", missing: "本轮核验上限已满，未安排检索", from: "claim", i: null, t: 12 },
      { quote: "它是不是比上一代更强", reason: "not_assertion", missing: "原句是提问，不是作者主张", from: "claim", i: null, t: 18 },
      { quote: "售价只要三千多", reason: "missing_condition", missing: "型号", from: "claim", i: null, t: null },
    ] });
    await p.setViewport({ width: 1280, height: 800 });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await openVerify(p);
    await sleep(50);
    await p.evaluate(() => { document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').open = true; });
    await sleep(50);
    const scopeText = await p.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').textContent);
    check("核验范围汇总全部未核验句数", scopeText.includes("另有 3 句因指代不明确等原因未核验。"), scopeText);
    await p.screenshot({ path: SHOT + "-expanded.png" });
    await p.close();
  }
  // 达到观看门槛后核验，合格的强否定自动展开一次。
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: 0 });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 10000 });
    let st = await shadowText(p);
    check("可核验：显示安静的「核验」入口，不自动展开", !st.drawerOpen && st.badge === "0");
    check("可核验页面不出现手动核验文案", !st.text.includes("手动核验"));
    check("没满 30 秒不启动核验", !(await msgs(p)).includes("verifyStart"));
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector('[data-role="ball"]').click();
      root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
    });
    await p.evaluate(() => { window.__watch = 31; });
    await waitFor(p, () => window.__msgs.some((m) => m.type === "verifyStart") && !document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="verifyPane"]').hidden && document.getElementById("ai-watcher-host")?.shadowRoot?.querySelectorAll(".vp-claim").length === 1, 20000);
    st = await shadowText(p);
    check("满 30 秒自动启动核验", (await msgs(p)).includes("verifyStart"));
    check("「不一致」自动展开抽屉并切到核验页", st.cardOpen && st.badge === "1" && st.text.includes("发现 1 处可疑说法"));
    check("卡片含原句、逐字引文与核验范围", st.text.includes("原生刷新率提高到了180Hz") && st.text.includes("错误") && st.text.includes("刷新率为165Hz") && st.text.includes("核验范围"));
    const links = await p.evaluate(() => [...document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-quote-source a")].map((a) => ({ text: a.textContent, href: a.href })));
    check("来源链接显示标题而不是网址", links.length === 2 && links.every((l) => !l.text.startsWith("http")), links.map((l) => l.text).join(" | "));
    const banned = VERIFY.bannedWords.find((w) => st.text.replaceAll(ASSESSMENT_LABELS.strong_contradict, "").includes(w));
    check("浮层文本不含定性词", !banned, banned || "");
    check("legacy 结论不出现内部诊断行", !st.text.includes("待核验的问题") && !st.text.includes("停止原因") && !st.text.includes("补充查证找到"));
    const book = await p.evaluate(() => window.__store.aiwatcher_verify_popups);
    check("自动展开记录已提示视频", book && Array.isArray(book.shown) && book.shown.length === 1, JSON.stringify(book));
    await p.screenshot({ path: RUN + "/fact-collapsed.png" });
    const toggle = await p.$('#ai-watcher-host >>> [data-role="scope-fold"] > summary');
    await toggle.focus();
    await p.keyboard.press("Enter");
    const isOpen = () => p.$eval('#ai-watcher-host >>> [data-role="scope-fold"]', (node) => node.open);
    check("键盘 Enter 展开核验范围", await isOpen());
    await p.screenshot({ path: RUN + "/fact-expanded.png" });
    await p.keyboard.press("Space");
    check("键盘空格收起核验范围", !(await isOpen()));
    await p.close();
  }
  // 4. 「一致」不自动展开；没开字幕时点开能看到字幕提示
  {
    const p = await open({ gate: "eligible", subtitle_seen: false, verifications: [consistent], popup: null });
    await p.evaluate(() => { window.__watch = 31; });
    await waitFor(p, () => window.__msgs.some((m) => m.type === "verifyStart") && document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector('[data-role="ball"]')?.dataset.verify === "1", 20000);
    let st = await shadowText(p);
    check("「一致」只显示安静角标", !st.drawerOpen && st.badge === "1");
    await openVerify(p);
    await sleep(50);
    st = await shadowText(p);
    check("点开后看到主结论、正确与字幕提示", st.cardOpen && st.text.includes("已核对 1 处说法，未发现与资料不符的内容") && st.text.includes("正确") && st.text.includes("开启字幕后可核对更多说法"));
    await p.close();
  }
  // 核验和观察共用抽屉，核对观看门槛、窄屏布局与普通导航。
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [], popup: null, outcome: "no_claims", duration: 600 });
    await p.evaluate(() => { window.__watch = 31; });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 10000 });
    check("600 秒视频在 31 秒时尚未达到 20% 门槛", !(await msgs(p)).includes("verifyStart"));
    await p.evaluate(() => { window.__watch = 121; });
    await p.waitForFunction(() => window.__flushed === 1 && window.__msgs.some((m) => m.type === "verifyStart"), { timeout: 15000 });
    check("达到 20% 自动核验前先冲洗字幕", await p.evaluate(() => window.__flushed === 1));
    await openVerify(p);
    await p.waitForFunction(() => document.getElementById("ai-watcher-host")?.shadowRoot?.textContent.includes("核验新内容"), { timeout: 15000 });
    for (const [width, height, scale] of [[1365, 900, 1], [390, 844, 1], [683, 450, 2]]) {
      await p.setViewport({ width, height, deviceScaleFactor: scale });
      const layout = await p.evaluate(() => {
        const root = document.getElementById("ai-watcher-host").shadowRoot;
        const drawer = root.querySelector('[data-role="drawer"]').getBoundingClientRect();
        const tabs = root.querySelector('[data-role="tabs"]');
        const body = root.querySelector(".vp-body");
        return { width: drawer.width, height: drawer.height, top: drawer.top, right: drawer.right,
          overflow: tabs.scrollWidth > tabs.clientWidth || body.scrollWidth > body.clientWidth,
          fontSize: parseFloat(getComputedStyle(body).fontSize) };
      });
      check("抽屉保持原尺寸且核验内容可读 " + width + "px", layout.width === Math.min(width, 396)
        && layout.height === height && layout.top === 0 && layout.right <= width && !layout.overflow && layout.fontSize >= 14, JSON.stringify(layout));
      await p.screenshot({ path: RUN + "/layout-" + width + ".png" });
    }
    check("无断言仍可核验新内容且无常驻重新核验", await p.evaluate(() => {
      const text = document.getElementById("ai-watcher-host").shadowRoot.textContent;
      return text.includes("核验新内容") && !text.includes("重新核验");
    }));
    const switched = await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector('[data-role="tabs"] [data-tab="profile"]').click();
      return !root.querySelector('[data-role="drawer"]').hidden && root.querySelector('[data-role="verifyPane"]').hidden
        && !document.getElementById("ai-watcher-verify-host");
    });
    check("切回推荐观察仍在同一抽屉", switched);
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector(".aw-close").click();
      const originalNow = Date.now;
      Date.now = () => originalNow() + 61000;
      window.__chars = 400;
    });
    await p.waitForFunction(() => window.__msgs.filter((m) => m.type === "verifyStart").length === 2, { timeout: 15000 });
    check("无断言后新增字幕会自动启动下一轮", await p.evaluate(() => window.__msgs.filter((m) => m.type === "verifyStart").length === 2));
    await p.close();
  }
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [], popup: null, flush: false });
    await p.evaluate(() => { window.__watch = 31; });
    await p.waitForFunction(() => window.__flushed === 1);
    await openVerify(p);
    check("字幕冲洗失败不会启动核验", !(await msgs(p)).includes("verifyStart"));
    check("冲洗失败显示可重试状态，下一次轮询后仍保留", await p.waitForFunction(() => {
      const panel = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="verifyPane"]');
      return window.__peeks >= 2 && panel.querySelector('[data-role="verify-status"]').textContent.includes("暂未送到本地服务")
        && panel.querySelector(".vp-btn[data-primary]").textContent === "重试";
    }, { timeout: 15000 }).then(() => true, () => false));
    await p.close();
  }
  // 新结论分级呈现：可疑项优先级、矛盾「不符/相符」、折叠其他说法与离线降级。
  {
    const keys = Object.keys(ASSESSMENT_LABELS);
    const rows = keys.map((key, index) => ({
      ...contradicted, ...assessment(key, "核验结果 " + index),
      claim: { ...CLAIM, text: "测试说法 " + index, t: index * 10 },
      verdict: "undetermined",
      assessment_sources: key === "undetermined" ? [] : contradicted.sources.map((source, i) => ({
        ...source, fact_vote: true, stance: key === "conflicting" ? (i ? "support" : "contradict") : (key.endsWith("support") ? "support" : "contradict"),
      })),
      assessment_related: [],
    }));
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: rows, popup: 0, initial_done: true });
    await p.waitForFunction(() => window.__peeks >= 1);
    check("单一一手反驳无提醒", !(await shadowText(p)).drawerOpen
      && await p.evaluate(() => window.__store.aiwatcher_verify_popups === undefined));
    await openVerify(p);
    const result = await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const suspicious = [...root.querySelectorAll(".vp-claim")].map((node) => node.dataset.assessment);
      const conflict = root.querySelector('[data-assessment="conflicting"]');
      const stanceLabels = [...conflict.querySelectorAll(".vp-stance-label")].map((node) => node.textContent);
      const otherFold = root.querySelector('[data-role="other-fold"]');
      const otherOpenBefore = otherFold.open;
      const otherSummary = otherFold.querySelector('[data-role="summary-other"]').textContent;
      const otherAssessments = [...otherFold.querySelectorAll(".vp-other-row")].map((n) => n.dataset.assessment);
      const otherNotes = [...otherFold.querySelectorAll(".vp-other-row .vp-other-note")].map((n) => n.textContent);
      return { suspicious, stanceLabels, otherOpenBefore, otherSummary, otherAssessments, otherNotes };
    });
    check("可疑项按 strong_contradict/conflicting/weak_contradict 排列，其余折叠",
      result.suspicious.join() === "strong_contradict,conflicting,weak_contradict"
      && !result.otherOpenBefore && result.otherSummary === "查看已核对的其他 3 处说法"
      && result.otherAssessments.join() === "strong_support,weak_support,undetermined"
      && result.otherNotes[2] === "资料不足", JSON.stringify(result));
    check("来源矛盾仅标「不符」「相符」", result.stanceLabels.join() === "不符,相符", JSON.stringify(result.stanceLabels));
    await p.evaluate(() => { window.__verifyOffline = true; });
    const offline = await waitHint(p, "部分内容未能完成核验");
    check("服务离线时保留既有结论", offline && await p.$eval('#ai-watcher-host >>> [data-role="verify-conclusion"]', (node) => node.textContent === "发现 3 处可疑说法"));
    await p.close();
  }
  // 面板阅读回归：真实轮询经过多次后不重建节点、跳滚动或合上详情。
  {
    const longQuote = "国家统计局发布的年度公报显示当年全国粮食总产量为七亿零六百五十万吨比上年增加百分之一点六这是一个很长的引文用于验证三行截断与展开全文交互。";
    const many = Array.from({ length: 9 }, (_, i) => {
      if (i < 3) {
        return {
          ...contradicted,
          claim: { ...CLAIM, text: "第" + (i + 1) + "条可疑说明：原生刷新率提高到了180Hz", t: i * 15 },
          assessment_sources: [{ ...contradicted.assessment_sources[0], quote: longQuote }],
        };
      }
      return {
        ...consistent,
        claim: { ...CLAIM, text: "第" + (i + 1) + "条参数说明：原生刷新率提高到了180Hz", t: i * 15 },
        ...(i % 3 ? {} : assessment("undetermined", "摘要缺少可核对的资料。")),
        verdict: i % 3 ? "consistent" : "undetermined", reason: i % 3 ? null : "no_relevant",
      };
    });
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: many, popup: null, initial_done: true });
    await p.waitForFunction(() => window.__peeks >= 1, { timeout: 30000 });
    await openVerify(p);
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim").length === 3, { timeout: 15000 });
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const claims = [...root.querySelectorAll(".vp-claim")];
      claims[1].querySelector('[data-role="expand-quote"]').click();
      root.querySelector('[data-role="other-fold"]').open = true;
      root.querySelector(".vp-body").scrollTop = claims[1].offsetTop - claims[0].offsetTop;
      const focus = claims[1].querySelector(".vp-quote-source a"); focus.focus({ preventScroll: true });
      window.__reader = { nodes: claims, scroll: root.querySelector(".vp-body").scrollTop, focus, peeks: window.__peeks };
    });
    await p.waitForFunction(() => window.__peeks - window.__reader.peeks >= 2, { timeout: 25000 });
    const unchanged = await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return {
        same: [...root.querySelectorAll(".vp-claim")].every((node, i) => node === window.__reader.nodes[i]),
        scroll: Math.abs(root.querySelector(".vp-body").scrollTop - window.__reader.scroll),
        otherOpen: root.querySelector('[data-role="other-fold"]').open,
        quoteExpanded: window.__reader.nodes[1].querySelector('[data-role="expand-quote"]').textContent === "收起",
        focus: root.activeElement === window.__reader.focus,
        peeks: window.__peeks - window.__reader.peeks,
      };
    });
    check("连续轮询保留滚动、展开状态、节点和焦点", unchanged.same && unchanged.scroll < 1 && unchanged.otherOpen && unchanged.quoteExpanded && unchanged.focus && unchanged.peeks >= 2, JSON.stringify(unchanged));
    await p.evaluate(() => { window.__results[2] = { ...window.__results[2], checked_at: window.__results[2].checked_at + 1000 }; });
    await p.waitForFunction(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return root.querySelectorAll(".vp-claim")[2] !== window.__reader.nodes[2];
    }, { timeout: 15000 });
    check("新结果更新不重建正在阅读的其他说法", await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return root.querySelectorAll(".vp-claim")[1] === window.__reader.nodes[1] && Math.abs(root.querySelector(".vp-body").scrollTop - window.__reader.scroll) < 1;
    }));
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const node = root.querySelectorAll(".vp-claim")[1];
      node.querySelector('[data-role="expand-quote"]').focus({ preventScroll: true });
      window.__selfUpdate = { node, scroll: root.querySelector(".vp-body").scrollTop };
      window.__results[1] = { ...window.__results[1], checked_at: window.__results[1].checked_at + 2000 };
    });
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim")[1] !== window.__selfUpdate.node, { timeout: 15000 });
    check("当前说法更新保留展开、焦点和阅读位置", await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const node = root.querySelectorAll(".vp-claim")[1];
      return node.querySelector('[data-role="expand-quote"]').textContent === "收起" && root.activeElement === node.querySelector('[data-role="expand-quote"]') && Math.abs(root.querySelector(".vp-body").scrollTop - window.__selfUpdate.scroll) < 1;
    }));
    await p.evaluate(() => { document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-wrap").dataset.textSize = "largest"; });
    for (const [width, height] of [[1365, 900], [390, 844], [320, 680]]) {
      await p.setViewport({ width, height });
      await p.evaluate(() => {
        const root = document.getElementById("ai-watcher-host").shadowRoot;
        root.querySelector(".vp-body").scrollTop = 0;
      });
      const layout = await p.evaluate(() => {
        const root = document.getElementById("ai-watcher-host").shadowRoot;
        const box = root.querySelector(".vp-card").getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, noOverflow: root.querySelector(".vp-body").scrollWidth <= root.querySelector(".vp-body").clientWidth };
      });
      check("展开面板在 " + width + "px 内完整显示", layout.left >= 0 && layout.right <= width && layout.top >= 0 && layout.noOverflow, JSON.stringify(layout));
      await p.screenshot({ path: RUN + "/reader-" + width + ".png" });
    }
    await p.close();
  }
  // agent 策略：运行中保留已有结论并提示正在核对新内容；完成后内部诊断字段不暴露在界面，deferred 进底部核验范围。
  {
    const SHOT = RUN + "/agent-after";
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [contradicted], popup: null, live_results: true, hold: true });
    await p.setViewport({ width: 1280, height: 800 });
    await p.evaluate(() => { window.__watch = 31; });
    await p.waitForFunction(() => window.__msgs.some((m) => m.type === "verifyStart"), { timeout: 30000 });
    await openVerify(p);
    await waitHint(p, "正在核对新内容…");
    let st = await shadowText(p);
    check("运行中保留主结论并提示「正在核对新内容…」", st.cardOpen && st.text.includes("发现 1 处可疑说法") && st.text.includes("正在核对新内容…") && st.text.includes("核验中…"), st.text.slice(0, 80));
    await p.screenshot({ path: SHOT + "-progress.png" });
    await p.close();
  }
  {
    const SHOT = RUN + "/agent-after";
    const notes = {
      strategy: "agent", plan_version: 1,
      plan: { question: "小米电视的原生刷新率是 180Hz 还是 165Hz？", query: "小米电视 刷新率 官方参数", query_source: "model", evidence_needed: "官方参数", anchors: [{ quote: "小米电视", kind: "entity", from: "title", i: null, t: null }] },
      gap: "thin_support",
      steps: [{ claim: 0, step: "search", query: "小米电视 刷新率 官方参数", ok: true, requests: 1 }],
      stop_reason: "no_added_evidence",
      refine: { query: "小米电视 165Hz 官方参数", ok: true, added: 2, reason: null, before_reason: "thin_support" },
      requests: { external: 2, cached: 0, model: 3 }, escalation: null,
    };
    const round = {
      status: "done", strategy: "agent", deadline_exceeded: false,
      steps: [{ claim: 0, step: "search", query: "小米电视 刷新率 官方参数", ok: true, at_ms: 900 }],
      gaps: [{ claim: 0, gap: "thin_support", stop_reason: "no_added_evidence", queries: ["小米电视 刷新率 官方参数"] }],
      requests: { external: 2, cached: 1, model: 3, per_claim: { 0: 2 }, refines: { 0: 1 }, limits: { maxExternalRequestsPerRound: 6 }, started_at: 0, deadline_at: 120000 },
      plan_limits: { maxExternalRequestsPerRound: 6, roundDeadlineMs: 120000 },
    };
    const deferred = [
      { quote: "它最高支持 65W 充电", reason: "ambiguous_entity", missing: null, from: "line", i: 3, t: 41.2 },
      { quote: "售价只要三千多", reason: "missing_condition", missing: "型号", from: "claim", i: null, t: null },
    ];
    const p = await open({ gate: "eligible", subtitle_seen: true, verifications: [{ ...contradicted, search_notes: notes }], popup: 0, strategy: "agent", round, deferred, initial_done: true });
    await p.setViewport({ width: 1280, height: 800 });
    await p.waitForFunction(() => {
      const card = document.getElementById("ai-watcher-host")?.shadowRoot?.querySelector(".vp-card");
      return !!card && !card.hidden && document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim").length === 1;
    }, { timeout: 30000 });
    const st = await shadowText(p);
    check("agent 界面不暴露内部过程字段（问题/停止原因/缺口/查找次数）",
      st.cardOpen && !st.text.includes("待核验的问题") && !st.text.includes("停止原因") && !st.text.includes("证据缺口") && !st.text.includes("本轮查找资料"));
    const scopeBox = await p.evaluate(() => {
      const box = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]');
      return box ? { hidden: box.hidden, open: box.open, claims: document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-claim").length } : null;
    });
    check("deferred 默认收起在核验范围，不占首屏且不算可疑项", scopeBox && !scopeBox.hidden && !scopeBox.open && scopeBox.claims === 1, JSON.stringify(scopeBox));
    await p.screenshot({ path: SHOT + "-card.png" });
    await p.evaluate(() => {
      const box = document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]');
      if (box) box.open = true;
    });
    await sleep(200);
    const scopeText = await p.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="scope-fold"]').textContent);
    check("核验范围展开后汇总未核验句数", scopeText.includes("另有 2 句因指代不明确等原因未核验。"), scopeText);
    const book = await p.evaluate(() => window.__store.aiwatcher_verify_popups);
    check("deferred 不占自动展开名额", book && Array.isArray(book.shown) && book.shown.length === 1, JSON.stringify(book));
    const bannedAgent = VERIFY.bannedWords.find((w) => st.text.replaceAll(ASSESSMENT_LABELS.strong_contradict, "").includes(w));
    check("agent 文案同样不含定性词", !bannedAgent, bannedAgent || "");
    await p.close();
  }
  }
  // 旧版结果必须可辨认，放入折叠区并提示需重新核验；界面不展示内部字幕字数细节。
  {
    const p = await open({ gate: "eligible", subtitle_seen: true, initial_done: true,
      transcript: { chars: 3600, deduplicated_chars: 2900, duplicate_chars: 700 },
      verifications: [{ ...consistent, needs_reverification: true, sources: [{ ...consistent.sources[0], basis: "corroborated_case_name", subject: "林珊珊" }] }], popup: null });
    await p.waitForFunction(() => window.__msgs.some((m) => m.type === "verify"), { timeout: 15000 });
    await openVerify(p);
    await p.waitForFunction(() => document.getElementById("ai-watcher-host")?.shadowRoot?.textContent.includes("旧结果"), { timeout: 15000 });
    const content = await shadowText(p);
    const hasOldReverifyBtn = await p.evaluate(() => [...document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll("button")].some((b) => b.textContent === "重新核验"));
    check("旧结论提示需重新核验且折叠区显示「旧结果」", content.text.includes("已有 1 处旧结果，需重新核验")
      && content.text.includes("旧结果") && content.text.includes("需重新核验")
      && content.text.includes("核验新内容") && !hasOldReverifyBtn);
    check("界面不暴露字幕去重/原始字数等内部进度", !content.text.includes("相邻重复"));
    await p.screenshot({ path: RUN + "/fact-legacy.png" });
    await p.close();
  }
  // 在本地静态页用真实 pointer 事件验收用户操作。
  {
    const p = await open({
      home: true,
      profile: {
        data_mode: "synthetic", window: { days: 7, exposure_count: 1 },
        exposure: { available: true, topics: [{ t: "tech", w: 1 }] },
        alerts: [{ rule_id: "repeat_heavy", title: "重复曝光率 53%", detail: "原始统计依据示例", thresholds_used: { minExposure: 20 } }],
        notes: ["前一窗口曝光不足或主题未知：trend 为 null，narrowing 不评估。"],
        ai: { narrative: "推荐曝光较多，主题熵 0.72，重复曝光率 53%。" },
        recent: {
          activity: [{ title: "近期播放样本", action_type: "watch" }],
          recommendations: [{ title: "近期推荐样本", page_context: "home", origin: "synthetic" }],
        },
      },
    });
    const sel = (role) => "#ai-watcher-host >>> [data-role=" + role + "]";
    await p.setViewport({ width: 1200, height: 800 });
    await p.waitForFunction(() => {
      const root = document.getElementById("ai-watcher-host")?.shadowRoot;
      const b = root?.querySelector('[data-role="ball"]');
      const c = root?.querySelector('[data-role="caption"]');
      return b?.dataset.state === "ok" && Boolean(b?.querySelector(".aw-ball-icon")) && c?.textContent === "点击展开抽屉";
    });
    const visibility = () => p.$eval(sel("caption"), (el) => getComputedStyle(el).visibility);
    const ball = await p.$(sel("ball"));
    check("鼠标未悬停时隐藏状态条", await visibility() === "hidden");
    await ball.hover();
    check("悬停球时显示状态条", await visibility() === "visible");
    const center = async (el) => {
      const box = await el.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const drag = async (el, dx, dy) => {
      const { x, y } = await center(el);
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + dx, y + dy, { steps: 8 });
      await p.mouse.up();
    };
    const before = await center(ball);
    await drag(ball, -230, -160);
    const after = await center(ball);
    const ballSaved = await p.evaluate(() => window.__store.aiwatcher_ball_position);
    check("球可自由拖动，保存位置且松手不打开抽屉", before.x - after.x === 230 && before.y - after.y === 160
      && ballSaved?.right === 248 && ballSaved?.bottom === 178 && !(await shadowText(p)).drawerOpen);
    await p.mouse.click(after.x, after.y);
    const sizeBefore = await (await p.$(sel("drawer"))).boundingBox();
    await drag(await p.$(sel("dragHandle")), -240, 0);
    const sizeAfter = await (await p.$(sel("drawer"))).boundingBox();
    const drawerSaved = await p.evaluate(() => window.__store.aiwatcher_drawer_position);
    check("拖动标题横移抽屉，保存位置且尺寸不变", sizeBefore.x - sizeAfter.x === 240
      && sizeAfter.width === 396 && sizeAfter.height === 800 && drawerSaved?.right === 240);
    const resizeHandle = await p.$(sel("resizeHandle"));
    await drag(resizeHandle, -120, 0);
    const wider = await (await p.$(sel("drawer"))).boundingBox();
    const widthSaved = await p.evaluate(() => window.__store.aiwatcher_drawer_width);
    check("向左拖动边缘加宽，右缘保持原位", wider.width === 516 && wider.x + wider.width === sizeAfter.x + sizeAfter.width
      && widthSaved === 516);
    await drag(resizeHandle, 120, 0);
    check("向右拖动边缘缩窄并保存", await p.evaluate(() => window.__store.aiwatcher_drawer_width) === 396);
    const observation = await p.$eval(sel("profilePane"), (pane) => ({
      text: pane.textContent,
    }));
    check("推荐概览显示两种近期记录，统计内容留在独立子页", observation.text.includes("近期播放样本")
      && observation.text.includes("近期推荐样本") && !observation.text.includes("原始统计依据示例"));
    await p.screenshot({ path: RUN + "/drawer-observation.png" });
    const conclusion = await p.$eval("#ai-watcher-host >>> .aw-observation", (el) => el.textContent);
    check("观察结论只描述现象，统计术语留在依据里", conclusion.includes("多次出现相同的内容")
      && !/曝光|熵|53%/.test(conclusion));
    await p.click(sel("observation-evidence"));
    const focusedEvidence = await p.$eval(sel("evidencePane"), (el) => ({
      group: el.getRootNode().activeElement?.dataset.evidence,
      visible: !el.hidden,
      content: el.textContent,
    }));
    check("结论入口切换统计子页并聚焦对应分组", focusedEvidence.visible && focusedEvidence.group === "metrics"
      && focusedEvidence.content.includes("原始统计依据示例") && focusedEvidence.content.includes("指标解析"));
    check("提醒依据保留原因并隐藏原始参数和内部标记", focusedEvidence.content.includes("暂时无法比较变化")
      && !/minExposure|trend 为 null|narrowing 不评估/.test(focusedEvidence.content));
    await p.click("#ai-watcher-host >>> [data-evidence-link=guide]");
    await p.waitForSelector(sel("evidence-top"), { visible: true });
    check("回顶箭头位于页脚，不遮挡统计正文", await p.$eval(sel("evidence-top"), (el) => {
      const pane = el.getRootNode().querySelector('[data-role="evidencePane"]');
      return el.textContent === "↑" && el.getAttribute("aria-label") === "返回顶部"
        && el.getBoundingClientRect().top >= pane.getBoundingClientRect().bottom;
    }));
    await p.click(sel("evidence-top"));
    check("返回顶部回到目录并聚焦统计依据标题", await p.$eval(sel("evidencePane"), (el) =>
      el.scrollTop === 0 && el.getRootNode().activeElement?.dataset.role === "evidence-heading"));
    await p.click(sel("evidence-back"));
    check("返回概览后恢复按钮焦点", await p.$eval(sel("observation-evidence"), (el) => el === el.getRootNode().activeElement));

    await openVerify(p);
    let state = await shadowText(p);
    check("非视频页的内容核验提示先打开视频", state.selected && !state.cardOpen && state.text.includes("打开 B 站视频"));

    await p.click("#ai-watcher-host >>> [data-role=tabs] [data-tab=settings]");
    const settings = await p.$eval(sel("settingsPane"), (pane) => pane.textContent);
    check("用户设置提供目标、文字大小、服务状态、问题反馈和数据管理", ["我的目标", "文字大小", "服务状态", "问题反馈", "数据管理", "当前使用基础分类"].every((text) => settings.includes(text)));
    await p.click(sel("edit-goal"));
    await p.$eval(sel("goal-input"), (input) => {
      input.value = "两周内搞懂注意力机制";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await p.evaluate(() => { window.__goalError = true; });
    await p.click(sel("save-goal"));
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot
      .querySelector('[data-role="goalSlot"]').textContent.includes("未能保存，草稿已保留"));
    check("目标保存失败时保留草稿", await p.$eval(sel("goal-input"), (input) => input.value) === "两周内搞懂注意力机制");
    await p.evaluate(() => { window.__goalError = false; });
    await p.click(sel("save-goal"));
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="edit-goal"]'));
    const goal = await p.$eval(sel("goalSlot"), (slot) => slot.textContent);
    check("目标保存后收起表单，展示当前目标和修改入口", goal.includes("两周内搞懂注意力机制")
      && goal.includes("修改目标") && !await p.$(sel("goal-input")));
    await p.screenshot({ path: RUN + "/drawer-settings.png" });
    await p.click("#ai-watcher-host >>> [data-role=displaySlot] input[value=largest]");
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-wrap").dataset.textSize === "largest");
    check("特大字号生效并保存到扩展本地设置", await p.$eval(sel("drawer"), (el) => parseFloat(getComputedStyle(el).fontSize)) === 19.5
      && await p.evaluate(() => window.__store.aiwatcher_text_size) === "largest");
    await p.click(sel("edit-goal"));
    check("再次修改时表单预填原目标", await p.$eval(sel("goal-input"), (input) => input.value) === "两周内搞懂注意力机制");
    await p.keyboard.press("Escape");
    check("Escape 可收起并把焦点还给球", await p.$eval(sel("ball"), (el) => el === el.getRootNode().activeElement));
    await p.setViewport({ width: 320, height: 700 });
    const narrowBall = await ball.boundingBox();
    check("缩窄窗口后悬浮球仍在可见范围", narrowBall.x >= 0 && narrowBall.x + narrowBall.width <= 320);
    await p.close();
  }

  // 自适应护航与适老化呈现验收（设计文档 §7 第 3 项）
  {
    sharedStore = {};
    sharedMode = "standard";
    const singleTier1Alert = {
      ...assessment("strong_contradict", "1 份一手记录给出了与这句不相符的说法。", false),
      verdict: "undetermined", reason: "conflict_unclear",
      claim: { text: "示例市 2025 年出生人口为 12 万。", kind: "number", t: 84, query: "示例市 2025 年 出生人口" },
      diffs: ["number"],
      assessment_counts: { support: { tier1: 0, tier2: 0 }, contradict: { tier1: 1, tier2: 0 } },
      assessment_sources: [
        {
          title: "2025年统计公报原文", url: "https://stats.gov.cn/sj/tjgb/1", site: "stats.gov.cn", tier: 4,
          stance: "contradict", diff: "number", quote: "2025 年该市出生人口为 8.4 万。", published_at: "2026-01-18",
          fact_vote: true, fact_source: { tier: 1, publisher: "国家统计局", group: "NBS" },
        },
        {
          title: "普通论坛讨论", url: "https://example.com/forum", site: "example.com", tier: 4,
          stance: "irrelevant", snippet: "网友猜测内容", fact_vote: false,
          fact_source: { tier: 3, publisher: "论坛", group: "forum" },
        },
      ],
      assessment_related: [{ title: "延伸阅读", url: "https://example.com/ref", site: "example.com", tier: 4 }],
      checked_at: Date.parse("2026-12-04T08:00:00Z"),
    };
    const guardianScenario = {
      sharedStorage: true, gate: "eligible", subtitle_seen: true,
      verifications: [singleTier1Alert, consistent], popup: 0, initial_done: true,
    };
    const p = await open(guardianScenario, "/video/BVguard0/");
    await p.setViewport({ width: 1280, height: 800 });
    await p.waitForFunction(() => !!document.getElementById("ai-watcher-host")?.shadowRoot);
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector('[data-role="ball"]').click();
      root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
      root.querySelector('[data-role="verify-mode-options"] input[value="guardian"]').click();
    });
    await p.waitForFunction(() => window.__store.aiwatcher_verify_mode === "guardian"
      && document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-wrap").dataset.textSize === "large");
    check("强护航：切换后自动联动 large 字号并同步服务端", sharedMode === "guardian");

    // 刷新页面验证持久化，并在 396px 抽屉下验收卡片层级与无溢出
    await p.goto("http://127.0.0.1:" + PORT + "/video/BVguard1/", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => {
      const root = document.getElementById("ai-watcher-host")?.shadowRoot;
      return root && !root.querySelector('[data-role="drawer"]').hidden
        && !root.querySelector('[data-role="verifyPane"]').hidden
        && root.querySelectorAll(".vp-claim").length === 1
        && root.querySelectorAll(".vp-other-row").length === 1;
    }, { timeout: 15000 });
    const gLarge = await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const claims = [...root.querySelectorAll(".vp-claim")];
      const otherFold = root.querySelector('[data-role="other-fold"]');
      const body = root.querySelector(".vp-body");
      return {
        mode: root.querySelector(".vp-card").dataset.mode,
        textSize: root.querySelector(".aw-wrap").dataset.textSize,
        width: Math.round(root.querySelector('[data-role="drawer"]').getBoundingClientRect().width),
        noBanner: root.querySelectorAll(".vp-guardian-banner").length === 0,
        noTabs: root.querySelectorAll(".vp-tab").length === 0,
        claimsCount: claims.length,
        quoteText: claims[0]?.querySelector(".vp-quote-body")?.textContent || "",
        otherOpen: otherFold?.open,
        otherCount: otherFold?.querySelectorAll(".vp-other-row").length ?? 0,
        overflow: body.scrollWidth > body.clientWidth,
      };
    });
    check("强护航刷新保持模式与大字号，采用统一简洁布局且其余说法默认折叠", gLarge.mode === "guardian"
      && gLarge.textSize === "large" && gLarge.width === 396
      && gLarge.noBanner && gLarge.noTabs && gLarge.claimsCount === 1
      && gLarge.quoteText.includes("2025 年该市出生人口为 8.4 万。")
      && gLarge.otherOpen === false && gLarge.otherCount === 1 && !gLarge.overflow, JSON.stringify(gLarge));

    await p.evaluate(() => {
      document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="other-fold"]').open = true;
    });
    check("强护航下非警报说法收进折叠区且展开可见", await p.evaluate(() => {
      const rows = document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".vp-other-row");
      return rows.length === 1 && rows[0].dataset.assessment === "strong_support";
    }));

    // 手动改字号为 largest 后验证 396px 无溢出，且切换模式不覆盖手动字号
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
      root.querySelector('.aw-size-options input[value="largest"]').click();
    });
    await p.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-wrap").dataset.textSize === "largest");
    await p.evaluate(() => {
      document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="tabs"] [data-tab="verify"]').click();
    });
    check("强护航在 396px + largest 字号下无横向溢出", await p.evaluate(() => {
      const body = document.getElementById("ai-watcher-host").shadowRoot.querySelector(".vp-body");
      return body.scrollWidth <= body.clientWidth;
    }));

    // 模拟跨标签页 storage.onChanged 切换模式：手动字号不被覆盖
    await p.evaluate(() => {
      window.__emitStorageChange({ aiwatcher_verify_mode: { oldValue: "guardian", newValue: "light" } });
    });
    await waitFor(p, () => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".vp-card").dataset.mode === "light", 8000);
    check("跨标签页同步切换模式后保留用户手动字号", await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return root.querySelector(".vp-card").dataset.mode === "light"
        && root.querySelector(".aw-wrap").dataset.textSize === "largest";
    }));

    // 切回 guardian，连续访问多个不同视频验证不受每日 3 次封顶截断，且同视频不重复展开
    await p.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
      root.querySelector('[data-role="verify-mode-options"] input[value="guardian"]').click();
    });
    await p.waitForFunction(() => window.__store.aiwatcher_verify_mode === "guardian");
    let openedAll = true;
    for (const vid of ["BVguard2", "BVguard3", "BVguard4"]) {
      const pv = await open(guardianScenario, "/video/" + vid + "/");
      const ok = await waitFor(pv, () => {
        const root = document.getElementById("ai-watcher-host")?.shadowRoot;
        return root && !root.querySelector('[data-role="drawer"]').hidden && !root.querySelector('[data-role="verifyPane"]').hidden;
      }, 15000);
      if (!ok) openedAll = false;
      await pv.close();
    }
    const repeatPage = await open(guardianScenario, "/video/BVguard1/");
    await repeatPage.waitForFunction(() => window.__peeks >= 1, { timeout: 15000 });
    await sleep(50);
    const repeatClosed = !(await shadowText(repeatPage)).drawerOpen;
    await repeatPage.close();
    check("连续 4 个视频均不受自然日封顶截断，且同视频不重复自动展开", openedAll && repeatClosed && (sharedStore.aiwatcher_verify_popups?.shown?.length ?? 0) >= 4);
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
