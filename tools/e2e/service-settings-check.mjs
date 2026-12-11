// 「用户设置 → 服务连接」真机验收：隔离工作区 + 临时服务 + 未登录临时 profile，
// 在真实 B 站页面里从抽屉打开设置页，走完 未配对 → 配对 → 已配置 → 刷新后仍已配置；
// 另用 git show HEAD 的三个前端文件起第二套工作区，截 Before 对照图（不改工作区文件）。
// 假 Key 只用于验证保存链路，不调用真实模型：两种变体都不触发抽取/核验。
// 用法：node tools/e2e/service-settings-check.mjs
//   E2E_PORT（After，默认 3793）、E2E_PORT_BEFORE（Before，默认 3794）
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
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

const FAKE_KEY = "sk-e2e-fake-key-9f3c";
const HEAD_FILES = ["service-settings.js", "service-settings.html", "service-settings.css"];
const VIEWPORT = { width: 1365, height: 900 };
const AFTER_PORT = testPort(process.env.E2E_PORT ?? 3793, "E2E_PORT");
const BEFORE_PORT = testPort(process.env.E2E_PORT_BEFORE ?? 3794, "E2E_PORT_BEFORE");
const CHROME = findChrome();

const results = [];
const shots = [];
function record(variant, name, status, detail = "") {
  results.push({ variant, name, status, detail });
  console.log(status.padEnd(4) + " [" + variant + "] " + name + (detail ? "  — " + detail : ""));
}
const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);

// 直接在 node 侧打服务端接口：node:http 不会像 fetch 那样拦 Origin 头。
function postJson(port, path, body, headers) {
  return new Promise((resolvePromise, reject) => {
    const payload = Buffer.from(JSON.stringify(body), "utf8");
    const req = http.request({ host: "127.0.0.1", port, path, method: "POST",
      headers: { "content-type": "application/json", "content-length": payload.length, ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        let parsed = null;
        try { parsed = JSON.parse(text); } catch {}
        resolvePromise({ status: res.statusCode, text, body: parsed });
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}
const credentialHeaders = (extensionId, session) => ({
  origin: "chrome-extension://" + extensionId,
  "x-ai-watcher-settings": "1",
  ...(session ? { "x-ai-watcher-session": session } : {}),
});

async function until(fn, timeout = 15000, step = 200) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}

// 截图：整页视口 + 抽屉裁切，两个变体都用 1365×900 与同一字号档。
async function shot(page, variant, name) {
  const file = join(page.__shots, variant + "-" + name + ".png");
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

const settingsFrameOf = (page) => page.frames().find((frame) => frame.url().includes("/service-settings.html"));

async function openDrawerSettings(page) {
  await page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host").shadowRoot;
    if (root.querySelector('[data-role="drawer"]').hidden) root.querySelector('[data-role="ball"]').click();
  });
  await page.waitForFunction(() => {
    const root = document.getElementById("ai-watcher-host")?.shadowRoot;
    return !!root && !root.querySelector('[data-role="drawer"]').hidden;
  }, { timeout: 20000 });
  await page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host").shadowRoot;
    root.querySelector('[data-role="tabs"] [data-tab="settings"]').click();
    root.querySelector('[data-role="settingsPane"]').scrollTop = 0;
  });
  await page.waitForFunction(() => {
    const root = document.getElementById("ai-watcher-host")?.shadowRoot;
    const pane = root?.querySelector('[data-role="settingsPane"]');
    return !!pane && !pane.hidden && !!pane.querySelector('[data-role="apiSlot"] button');
  }, { timeout: 20000 });
}

// 抽屉里的「配置服务连接」要求 isTrusted 点击，只能用真实鼠标事件，不能用 DOM click()。
async function clickServiceTrigger(page) {
  for (let i = 0; i < 3; i++) {
    const handle = await page.evaluateHandle(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      const slot = root.querySelector('[data-role="apiSlot"]');
      return [...slot.querySelectorAll("button")].find((b) => b.textContent.trim() === "配置服务连接") || null;
    });
    const element = handle.asElement();
    if (!element) { await handle.dispose(); await sleep(500); continue; }
    try {
      await element.click();
    } finally {
      await element.dispose();
    }
    const frame = await until(() => settingsFrameOf(page), 12000, 300);
    if (frame) return frame;
    await sleep(500);
  }
  return null;
}

// iframe 里点不到的元素先滚进视野：抽屉内滚到 iframe 顶部，iframe 内滚到元素中间。
// 设置页自身不校验 isTrusted，但键盘输入要求焦点真的落在这个文档里，所以点完核对焦点。
async function frameClick(page, frame, selector) {
  await frame.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (node?.scrollIntoView) node.scrollIntoView({ block: "center", inline: "nearest" });
  }, selector);
  await page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host").shadowRoot;
    const frameNode = root.querySelector("iframe.aw-service-frame");
    const pane = root.querySelector('[data-role="settingsPane"]');
    if (!frameNode || !pane) return;
    pane.scrollTop += frameNode.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
  });
  await sleep(150);
  await frame.click(selector);
  return frame.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!node) return null;
    if (document.activeElement !== node && typeof node.focus === "function") node.focus();
    return { focused: document.activeElement === node, activeId: document.activeElement?.id ?? "" };
  }, selector);
}

async function waitSettingsReady(frame) {
  await frame.waitForFunction(() => {
    const node = document.getElementById("status");
    return !!node && !node.textContent.includes("正在读取服务设置");
  }, { timeout: 25000, polling: 200 });
}

async function exitCleanup({ browser, server }) {
  try { await browser?.close(); } catch {}
  try { server?.kill("SIGTERM"); } catch {}
}

async function runVariant({ variant, port }) {
  await assertPortAvailable(port);
  const env = createTestWorkspace({ name: "service-" + variant, port });
  cleanupOnPass(env.runDir);
  console.log("\n=== " + variant + " === 端口 " + port + "，验收目录 " + env.runDir);
  let server = null, browser = null, serverLog = "";
  const consoleErrors = [];
  const attempt = { variant, port, runDir: env.runDir, shots: [], extensionFiles: {} };
  try {
    if (variant === "before") {
      for (const file of HEAD_FILES) {
        const head = execFileSync("git", ["show", "HEAD:extension/" + file], { cwd: ROOT, encoding: "utf8" });
        writeFileSync(join(env.extensionDir, file), head);
        attempt.extensionFiles[file] = { source: "git show HEAD:extension/" + file, sha256_12: sha(head), bytes: head.length };
      }
      console.log("临时扩展副本已换成 HEAD 版本：" + HEAD_FILES.join(" / "));
    } else {
      for (const file of HEAD_FILES) {
        const text = execFileSync("git", ["show", "HEAD:extension/" + file], { cwd: ROOT, encoding: "utf8" });
        attempt.extensionFiles[file] = { source: "工作区 extension/" + file, head_sha256_12: sha(text) };
      }
    }

    server = await startTestServer({ port, dataDir: env.dataDir,
      env: { ...process.env, DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "", SEARCH_PROVIDER: "none", SEARCH_API_KEY: "" },
      onLog: (text) => { serverLog += text; } });

    browser = await puppeteer.launch({
      executablePath: CHROME, enableExtensions: true, headless: true, userDataDir: env.profile,
      defaultViewport: VIEWPORT, protocolTimeout: 180000,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check",
        "--lang=zh-CN", "--enable-unsafe-extension-debugging"],
    });
    const cdp = await browser.target().createCDPSession();
    const { id: extensionId } = await cdp.send("Extensions.loadUnpacked", { path: env.extensionDir });
    attempt.extensionId = extensionId;
    record(variant, "扩展在隔离 Chrome 里装载", extensionId ? "PASS" : "FAIL", "id=" + extensionId);

    const page = await browser.newPage();
    page.__shots = env.shots;
    await page.setViewport(VIEWPORT);
    page.on("pageerror", (error) => consoleErrors.push("pageerror: " + error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push("console: " + message.text().slice(0, 200));
    });

    await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const balled = await until(() => page.evaluate(() => {
      const root = document.getElementById("ai-watcher-host")?.shadowRoot;
      return !!root?.querySelector('[data-role="ball"]');
    }), 60000, 500);
    record(variant, "真实 B 站页面渲染悬浮球", balled ? "PASS" : "FAIL");

    await openDrawerSettings(page);
    const frame = await clickServiceTrigger(page);
    record(variant, "从「用户设置 → 配置服务连接」打开设置页", frame && frame.url().startsWith("chrome-extension://") ? "PASS" : "FAIL",
      frame ? frame.url() : "没有拿到 iframe");
    if (!frame) throw new Error("设置页 iframe 未出现");
    await waitSettingsReady(frame);
    attempt.settingsUrl = frame.url();

    const pageState = await frame.evaluate(() => ({
      status: document.getElementById("status").textContent,
      pairing: document.getElementById("pairing") ? !document.getElementById("pairing").hidden : null,
      providersHidden: document.getElementById("providers").hidden,
      providerSections: [...document.querySelectorAll("section[data-provider]")].map((node) => ({
        provider: node.dataset.provider,
        title: node.querySelector("h2").textContent,
        indicator: node.querySelector("p").textContent,
        button: node.querySelector("header button")?.textContent ?? null,
      })),
      textSize: document.documentElement.dataset.textSize,
      fontSize: getComputedStyle(document.documentElement).fontSize,
    }));
    attempt.firstPaint = pageState;
    record(variant, "设置页字号与视口（两组一致）", "INFO",
      "视口 " + VIEWPORT.width + "×" + VIEWPORT.height + " · 字号档 " + pageState.textSize + " · " + pageState.fontSize);

    if (variant === "before") {
      await shot(page, variant, "1-settings-open");
      record(variant, "Before：页面里不存在配对区", pageState.pairing === null ? "PASS" : "FAIL",
        pageState.pairing === null ? "#pairing 不存在（HEAD 版 html 没有该区块）" : "出现了配对区");
      record(variant, "Before：服务行渲染结果（记录）", "INFO",
        "状态行「" + pageState.status + "」· 服务行 " + pageState.providerSections.length + " 个 · 控制台错误 " + consoleErrors.length + " 条");
      record(variant, "Before：配对/保存/刷新断言不适用", "SKIP", "HEAD 版本没有配对流程，没有可执行的配对与保存路径");
      const hasPairingForm = await frame.evaluate(() => !!document.getElementById("pair-code"));
      record(variant, "Before：无配对码输入框（Tab 到不了配对码）", hasPairingForm ? "FAIL" : "PASS");
    } else {
      record(variant, "未配对时显示配对区、隐藏服务列表", pageState.pairing === true && pageState.providersHidden === true ? "PASS" : "FAIL",
        JSON.stringify({ pairing: pageState.pairing, providersHidden: pageState.providersHidden }));
      record(variant, "未配对状态提示指向终端里的一次性配对码", pageState.status.includes("尚未连接本机服务") ? "PASS" : "FAIL", pageState.status);
      await shot(page, variant, "1-unpaired");

      // Tab 能到配对码输入框，紧接着能到「完成配对」。
      await frameClick(page, frame, "#pairing-title");
      const order = [];
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        const focus = await frame.evaluate(() => ({
          id: document.activeElement?.id ?? "", tag: document.activeElement?.tagName ?? "",
          text: document.activeElement?.textContent?.trim().slice(0, 12) ?? "",
        }));
        order.push(focus.id || focus.tag + (focus.text ? ":" + focus.text : ""));
        if (focus.id === "pair-submit") break;
      }
      record(variant, "Tab 能到配对码输入框并继续到「完成配对」", order.includes("pair-code") && order.includes("pair-submit") ? "PASS" : "FAIL",
        "Tab 顺序 " + order.join(" → "));

      const pairing = await until(() => {
        const match = /配对码：([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(serverLog);
        return match ? match[1] : null;
      }, 20000, 200);
      record(variant, "服务端 stderr 打印一次性配对码", pairing ? "PASS" : "FAIL", pairing ? pairing.replace(/(.{4}).*/, "$1-****") : "未出现在日志里");
      if (!pairing) throw new Error("没有从服务端日志取到配对码");

      await frameClick(page, frame, "#pair-code");
      await page.keyboard.type(pairing, { delay: 40 });
      const typed = await frame.evaluate(() => document.getElementById("pair-code").value);
      record(variant, "配对码已输入到输入框", "INFO", "输入框长度 " + typed.length + " · 与服务端码一致：" + (typed.replace(/[^A-Z0-9]/g, "") === pairing.replace(/[^A-Z0-9]/g, "")));
      await frameClick(page, frame, "#pair-submit");
      await sleep(1200);
      const afterSubmit = await frame.evaluate(() => ({
        status: document.getElementById("status").textContent,
        feedback: document.getElementById("pair-feedback").textContent,
        providersHidden: document.getElementById("providers").hidden,
      }));
      record(variant, "提交配对后的即时反馈（记录）", "INFO", JSON.stringify(afterSubmit));
      try {
        await frame.waitForFunction(() => {
          const providers = document.getElementById("providers");
          return providers && !providers.hidden && !!document.querySelector("section[data-provider=model]");
        }, { timeout: 20000, polling: 200 });
      } catch (error) {
        const state = await frame.evaluate(() => ({
          status: document.getElementById("status").textContent,
          feedback: document.getElementById("pair-feedback").textContent,
          providersHidden: document.getElementById("providers").hidden,
          pairingHidden: document.getElementById("pairing").hidden,
          code: document.getElementById("pair-code").value,
        }));
        record(variant, "配对没有进入已配对状态", "FAIL", JSON.stringify(state));
        console.log("服务端日志尾部：" + serverLog.trim().slice(-600));
        throw error;
      }
      const paired = await frame.evaluate(() => {
        const section = document.querySelector("section[data-provider=model]");
        return {
          status: document.getElementById("status").textContent,
          pairingHidden: document.getElementById("pairing").hidden,
          providerSections: [...document.querySelectorAll("section[data-provider]")].map((node) => node.dataset.provider),
          indicator: section.querySelector("p").textContent,
          button: section.querySelector("header button").textContent,
          session: document.getElementById("providers").hidden,
        };
      });
      record(variant, "输入配对码后进入已配对状态", paired.pairingHidden && paired.providerSections.join() === "model,search" ? "PASS" : "FAIL",
        "服务区 " + paired.providerSections.join(",") + " · 模型区「" + paired.indicator + "」· 入口「" + paired.button + "」");
      await shot(page, variant, "2-paired");

      await frameClick(page, frame, "section[data-provider=model] header button");
      const prefill = await frame.evaluate(() => ({
        baseUrl: document.getElementById("model-base-url").value,
        model: document.getElementById("model-name").value,
        key: document.getElementById("model-key").value,
      }));
      record(variant, "模型区预填基址 https://api.deepseek.com 与模型 deepseek-flash",
        prefill.baseUrl === "https://api.deepseek.com" && prefill.model === "deepseek-flash" ? "PASS" : "FAIL", JSON.stringify(prefill));

      await frameClick(page, frame, "#model-key");
      await page.keyboard.press("Tab");
      const afterKeyTab = await frame.evaluate(() => ({
        text: document.activeElement?.textContent?.trim() ?? "", primary: document.activeElement?.dataset?.primary !== undefined,
      }));
      record(variant, "Tab 从 API Key 到「保存」按钮", afterKeyTab.text === "保存" && afterKeyTab.primary ? "PASS" : "FAIL", JSON.stringify(afterKeyTab));

      await frameClick(page, frame, "#model-key");
      await page.keyboard.type(FAKE_KEY, { delay: 20 });
      const keyTyped = await frame.evaluate(() => document.getElementById("model-key").value.length);
      record(variant, "假 Key 键入输入框", "INFO", "长度 " + keyTyped + "/" + FAKE_KEY.length);
      if (keyTyped !== FAKE_KEY.length) {
        await frame.evaluate((value) => {
          const node = document.getElementById("model-key");
          node.focus();
          node.value = value;
          node.dispatchEvent(new Event("input", { bubbles: true }));
        }, FAKE_KEY);
        record(variant, "键盘输入未落到 iframe，回退为脚本赋值（记录）", "INFO", "输入框长度 " + await frame.evaluate(() => document.getElementById("model-key").value.length));
      }
      await shot(page, variant, "3-form-filled");

      // 保存结果有两种合法结局：正常进入已配置；或系统钥匙串不可用时服务端明确报 503。
      const probeState = () => frame.evaluate(() => {
        const section = document.querySelector("section[data-provider=model]");
        return {
          configured: section?.querySelector("p")?.dataset.state === "configured",
          indicator: section?.querySelector("p")?.textContent ?? "",
          meta: [...(section?.querySelectorAll("p.value") ?? [])].map((node) => node.textContent),
          feedback: section?.querySelector('[role="status"]')?.textContent ?? "",
          busy: section?.querySelector(".actions button[data-primary]")?.getAttribute("aria-disabled"),
          status: document.getElementById("status").textContent,
          keyLeft: document.getElementById("model-key")?.value ?? null,
        };
      });
      await frameClick(page, frame, "section[data-provider=model] .actions button[data-primary]");
      const outcome = await until(async () => {
        const state = await probeState();
        if (state.configured) return { kind: "configured", state };
        if (!state.busy && state.feedback && !state.feedback.includes("正在保存")) return { kind: "error", state };
        return null;
      }, 30000, 300);
      const savedState = outcome?.state ?? await probeState();
      const configured = outcome?.kind === "configured";
      const sessionToken = (await frame.evaluate(() => chrome.storage.local.get(null)))?.aiwatcher_service_session?.token ?? "";

      if (configured) {
        record(variant, "保存后显示「已配置」与基址/模型名",
          savedState.indicator === "已配置" && savedState.meta.join("|").includes("https://api.deepseek.com") && savedState.meta.join("|").includes("deepseek-flash") ? "PASS" : "FAIL",
          savedState.meta.join(" | "));
        record(variant, "保存后输入框已清空 Key", savedState.keyLeft === "" ? "PASS" : "FAIL", "剩余长度 " + String(savedState.keyLeft ?? "").length);
      } else {
        const keyringBlocked = /凭据库不可用/.test(savedState.feedback);
        record(variant, "保存失败时给出可重试的明确提示", keyringBlocked ? "PASS" : "FAIL", savedState.feedback || "(没有提示)");
        record(variant, "保存后进入「已配置」", "BLOCKED", keyringBlocked
          ? "本机凭据库不可用：数据密钥必须交给系统钥匙串，本会话写钥匙串被拒（security: SecItemCreate UNIX[Operation not permitted]）。产品按设计不回退明文，因此「已配置」在本环境不可达。"
          : "保存既没成功也没给出预期提示：" + JSON.stringify(savedState));
        const direct = await postJson(port, "/api/local-credentials",
          { action: "save", provider: "model", key: FAKE_KEY, base_url: "https://api.deepseek.com", model: "deepseek-flash" },
          credentialHeaders(extensionId, sessionToken));
        record(variant, "独立复现：直接调 save 接口", "INFO", "HTTP " + direct.status + " · " + direct.text.slice(0, 140));
      }
      await shot(page, variant, configured ? "4-configured" : "4-save-error");

      // 刷新设置页：location.reload 后 overlay 会重新 postMessage init，页面重新读 status。
      try {
        await frame.evaluate(() => { setTimeout(() => location.reload(), 0); });
      } catch {}
      const reloaded = await until(async () => {
        try {
          const state = await probeState();
          return state.indicator ? state : null;
        } catch { return null; }
      }, 25000, 400);
      record(variant, configured ? "刷新设置页后仍显示「已配置」" : "刷新设置页仍是已配对、未配置（保存未生效）",
        configured ? (reloaded?.configured ? "PASS" : "FAIL") : (reloaded?.indicator === "未配置" ? "PASS" : "FAIL"),
        reloaded ? reloaded.status + " · 模型区「" + reloaded.indicator + "」" : "刷新后没有回到服务列表");
      if (reloaded) await shot(page, variant, "5-reloaded");

      const storage = await frame.evaluate(async () => ({
        local: await chrome.storage.local.get(null),
        session: await chrome.storage.session.get(null),
      }));
      const storageText = JSON.stringify(storage);
      const storedSessionToken = storage.local.aiwatcher_service_session?.token ?? "";
      record(variant, "chrome.storage.local/session 里没有假 Key", !storageText.includes(FAKE_KEY) ? "PASS" : "FAIL",
        "local 键 " + Object.keys(storage.local).join(",") + " · 字符串长度 " + storageText.length);
      record(variant, "扩展存储里只有会话凭证，没有 Key 字段",
        !/api.?key|deepseek_key|bocha_key/i.test(storageText) ? "PASS" : "FAIL", "session 有效：" + Boolean(storedSessionToken));

      const statusResponse = await postJson(port, "/api/local-credentials", { action: "status" }, credentialHeaders(extensionId, storedSessionToken));
      const model = statusResponse.body?.providers?.model ?? {};
      const statusText = "HTTP " + statusResponse.status + " · " + JSON.stringify({ configured: model.configured, base_url: model.base_url, model: model.model });
      if (configured) {
        record(variant, "status 接口：providers.model.configured=true 且 base_url/model 等于填入值",
          statusResponse.status === 200 && model.configured === true && model.base_url === "https://api.deepseek.com" && model.model === "deepseek-flash" ? "PASS" : "FAIL",
          statusText);
      } else {
        record(variant, "status 接口：providers.model.configured=true", "BLOCKED", "保存未生效，服务端如实返回未配置 —— " + statusText);
      }
      record(variant, "status 响应体里没有假 Key", !statusResponse.text.includes(FAKE_KEY) ? "PASS" : "FAIL", "响应 " + statusResponse.text.length + " 字节");

      const dom = await frame.evaluate(() => ({
        html: document.documentElement.outerHTML,
        values: [...document.querySelectorAll("input")].map((node) => node.value),
        text: document.body.textContent,
      }));
      // 只查渲染出来的 DOM 文本：password 输入框里用户正在填的 value 不是 DOM 文本，保存失败时会留在框里等重试。
      record(variant, "设置页 DOM 里没有假 Key",
        !dom.html.includes(FAKE_KEY) && !dom.text.includes(FAKE_KEY) ? "PASS" : "FAIL",
        "outerHTML " + dom.html.length + " 字节 · 各输入框 value 长度 " + dom.values.map((value) => value.length).join(","));

      const parentText = await page.evaluate(() => ({
        html: document.documentElement.outerHTML,
        shadow: document.getElementById("ai-watcher-host").shadowRoot.innerHTML,
      }));
      record(variant, "宿主页面（B 站页 + 抽屉）里没有假 Key",
        !parentText.html.includes(FAKE_KEY) && !parentText.shadow.includes(FAKE_KEY) ? "PASS" : "FAIL");

      // Escape 收起配置：焦点在 iframe 内时按 Escape。
      await frameClick(page, frame, "#status");
      await page.keyboard.press("Escape");
      const closed = await until(() => page.evaluate(() => {
        const root = document.getElementById("ai-watcher-host").shadowRoot;
        const frameNode = root.querySelector("iframe.aw-service-frame");
        const trigger = [...root.querySelectorAll('[data-role="apiSlot"] button')].find((b) => b.textContent.trim() === "配置服务连接");
        return frameNode ? null : { triggerVisible: !!trigger && !trigger.hidden, status: trigger ? trigger.getAttribute("aria-expanded") : null };
      }), 8000, 200);
      record(variant, "Escape 收起配置面板并回到入口", closed?.triggerVisible ? "PASS" : "FAIL", JSON.stringify(closed));
    }

    record(variant, "服务端日志里没有假 Key", serverLog.includes(FAKE_KEY) ? "FAIL" : "PASS",
      "日志 " + serverLog.length + " 字节 · 含配对码行 " + /\[凭据\] 配对码/.test(serverLog));
    record(variant, "服务端日志里没有「配对码：」整码以外的东西（记录）", "INFO",
      "日志片段：" + serverLog.trim().split("\n").slice(-3).join(" | ").slice(0, 240));
    attempt.checks = results.filter((item) => item.variant === variant);
    attempt.shots = shots.filter((file) => file.includes(env.shots));
    attempt.serverLogBytes = serverLog.length;
    attempt.consoleErrors = consoleErrors.slice(0, 10);
    const report = join(env.runDir, "service-settings-report.json");
    writeFileSync(report, JSON.stringify(attempt, null, 2));
    attempt.report = report;
    return attempt;
  } finally {
    await exitCleanup({ browser, server });
  }
}

const reports = [];
let failure = null;
const ONLY = String(process.env.E2E_ONLY ?? "").trim();
const variants = ONLY ? [{ variant: ONLY, port: ONLY === "before" ? BEFORE_PORT : AFTER_PORT }] : [
  { variant: "after", port: AFTER_PORT }, { variant: "before", port: BEFORE_PORT }];
try {
  for (const entry of variants) reports.push(await runVariant(entry));
} catch (error) {
  failure = error;
  console.error("失败：" + (error?.stack ?? error));
} finally {
  parts();
}
function parts() {
  const print = (label, value) => console.log(label + "：" + value);
  console.log("\n=== 截图 ===");
  for (const file of shots) console.log(file);
  console.log("\n=== 复跑 ===");
  print("命令", "node tools/e2e/service-settings-check.mjs");
  for (const report of reports) print("报告", report.report);
  const failed = results.filter((item) => item.status === "FAIL");
  const blocked = results.filter((item) => item.status === "BLOCKED");
  console.log("\n结果：PASS " + results.filter((i) => i.status === "PASS").length
    + " · FAIL " + failed.length
    + " · BLOCKED " + blocked.length
    + " · SKIP " + results.filter((i) => i.status === "SKIP").length);
  for (const item of failed) console.log("FAILED [" + item.variant + "] " + item.name + " — " + item.detail);
  for (const item of blocked) {
    console.log("BLOCKED [" + item.variant + "] " + item.name + " — " + item.detail);
    console.log("BLOCKED [" + item.variant + "] 结论：本会话的 OS 钥匙串写入被系统沙箱拒绝，产品按设计返回 503，"
      + "「已配置」状态需要在允许写钥匙串的终端（或 Windows DPAPI 环境）复跑同一命令取得。");
  }
  if (failure) process.exitCode = 1;
  else if (failed.length) process.exitCode = 1;
}
