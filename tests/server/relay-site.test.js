// 中转服务官网首页、下载页、About 页与安装包同域托管回归测试。
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../relay/src/config.js";
import { createRelayDb } from "../../relay/src/db.js";
import { createRateLimiter } from "../../relay/src/ratelimit.js";
import { createRelayApp } from "../../relay/src/server.js";
import { callHandler } from "../datasets/offline-http.mjs";
import { cleanup, startServer, tempDir } from "./_helpers.mjs";

function baseRelayEnv(dataDir, extra = {}) {
  return {
    RELAY_PORT: "0",
    RELAY_DATA_DIR: dataDir,
    RELAY_INVITE_CODE: "test-invite",
    RELAY_ADMIN_USERNAME: "admin",
    RELAY_ADMIN_PASSWORD: "admin-password-123",
    LLM_PROVIDER: "deepseek",
    LLM_API_KEY: "sk-test-key",
    BOCHA_API_KEY: "sk-bocha-key",
    ...extra,
  };
}

function createRelay(t, dir, extraEnv = {}) {
  const config = loadConfig(baseRelayEnv(dir, extraEnv));
  const db = createRelayDb({ file: ":memory:" });
  t.after(() => db.close());
  db.ensureAdminUser({ username: config.adminUsername, password: config.adminPassword, dailyLimitUnits: config.defaultDailyUnits });
  return createRelayApp({ config, db, rateLimiter: createRateLimiter(config), failDelayMs: 0 });
}

function makeEl(id, { tag = "div", hidden = false, attrs = {} } = {}) {
  return {
    id,
    tagName: tag.toUpperCase(),
    hidden,
    className: "",
    textContent: "",
    href: "",
    children: [],
    attributes: { ...attrs },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === "href") this.href = String(v);
    },
    getAttribute(k) {
      return Object.hasOwn(this.attributes, k) ? this.attributes[k] : null;
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    querySelector(selector) {
      if (selector === ".current-chip") {
        return this.children.find((c) => c.className === "current-chip") || null;
      }
      return null;
    },
  };
}

async function runDownloadPageScript(html, navigatorStub) {
  const manifestMatch = html.match(/<script type="application\/json" id="release-manifest">([\s\S]*?)<\/script>/);
  assert.ok(manifestMatch, "下载页应注入 release-manifest JSON");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "下载页应包含系统自动识别内联脚本");

  const manifestEl = makeEl("release-manifest", { tag: "script" });
  manifestEl.textContent = manifestMatch[1];

  const cards = ["darwin-arm64", "win32-x64", "linux-x64"].map((pid) => {
    const card = makeEl("", { tag: "article", attrs: { "data-platform-id": pid, "data-current": "false" } });
    const chip = makeEl("", { tag: "span", hidden: true });
    chip.className = "current-chip";
    card.appendChild(chip);
    return card;
  });

  const elements = {
    "release-manifest": manifestEl,
    "detected-box": makeEl("detected-box", { attrs: { "data-state": "detecting" } }),
    "detected-badge": makeEl("detected-badge"),
    "detected-title": makeEl("detected-title"),
    "detected-desc": makeEl("detected-desc"),
    "detected-actions": makeEl("detected-actions"),
    "detected-meta": makeEl("detected-meta", { hidden: true }),
  };

  const documentStub = {
    getElementById(id) { return elements[id] || null; },
    createElement(tag) { return makeEl("", { tag }); },
    querySelectorAll(selector) { return selector === ".platform-card" ? cards : []; },
  };

  const ctx = vm.createContext({
    document: documentStub,
    navigator: navigatorStub,
    JSON,
    Number,
    Boolean,
    String,
    Array,
    Promise,
  });
  vm.runInContext(scriptMatch[1], ctx);
  for (let i = 0; i < 8; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
  return { elements, cards };
}

test("官网首页、下载页与 About 页路由可用且顶栏与核心入口完整", async (t) => {
  const dir = tempDir("relay-site-pages");
  t.after(() => cleanup(dir));
  const relay = createRelay(t, dir);

  const home = await callHandler(relay, "GET", "/");
  assert.equal(home.status, 200);
  assert.match(home.headers["content-type"], /text\/html/);
  assert.match(home.text, /href="\/download"/);
  assert.match(home.text, /href="\/about"/);
  assert.match(home.text, />下载</);
  assert.match(home.text, />关于</);
  assert.match(home.text, /按你的想法刷 B 站/);

  const homeHead = await callHandler(relay, "HEAD", "/");
  assert.equal(homeHead.status, 200);
  assert.equal(homeHead.text, "");

  const download = await callHandler(relay, "GET", "/download");
  assert.equal(download.status, 200);
  assert.match(download.text, /id="detected-box"/);
  assert.match(download.text, /macOS/);
  assert.match(download.text, /Windows/);
  assert.match(download.text, /Linux/);
  assert.match(download.text, /该平台安装包暂未上传/);

  const about = await callHandler(relay, "GET", "/about");
  assert.equal(about.status, 200);
  assert.match(about.text, /按需求推荐未看视频/);
  assert.match(about.text, /推荐与浏览观察/);
  assert.match(about.text, /视频页事实核验/);
  assert.match(about.text, /专业视角与事件补充/);

  // 未配置 RELAY_DOWNLOADS_DIR 时下载文件接口返回 404
  const dlOff = await callHandler(relay, "GET", "/downloads/manifest.json");
  assert.equal(dlOff.status, 404);
  assert.equal(dlOff.body.error.code, "downloads_disabled");
});

test("安装包同域托管：支持 manifest.json、HEAD、Range 206 断点续传、附件头与越界拦截", async (t) => {
  const dir = tempDir("relay-downloads-manifest");
  t.after(() => cleanup(dir));
  const dlDir = join(dir, "downloads");
  mkdirSync(dlDir, { recursive: true });

  const dmgBytes = Buffer.from("DMG-HEADER-0123456789-AI-WATCHER-MAC");
  const exeBytes = Buffer.from("EXE-HEADER-0123456789-AI-WATCHER-WIN");
  const appImageBytes = Buffer.from("APPIMAGE-0123456789-AI-WATCHER-LINUX");
  const dmgSha = createHash("sha256").update(dmgBytes).digest("hex");

  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.dmg"), dmgBytes);
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-win-x64.exe"), exeBytes);
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-linux-x64.AppImage"), appImageBytes);
  writeFileSync(join(dir, "secret.txt"), "private-file");
  writeFileSync(
    join(dlDir, "manifest.json"),
    JSON.stringify({
      schema_version: 1,
      version: "0.1.0",
      released_at: "2026-12-14",
      platforms: {
        "darwin-arm64": {
          files: [{ filename: "AI-Watcher-0.1.0-mac-arm64.dmg", sha256: dmgSha }],
        },
        "win32-x64": {
          files: [{ filename: "AI-Watcher-0.1.0-win-x64.exe" }],
        },
        "linux-x64": {
          files: [{ filename: "AI-Watcher-0.1.0-linux-x64.AppImage" }],
        },
      },
    }),
  );

  const handler = createRelay(t, dir, { RELAY_DOWNLOADS_DIR: dlDir });
  const srv = await startServer(handler);
  t.after(() => srv.close());

  const mRes = await fetch(`${srv.url}/downloads/manifest.json`);
  assert.equal(mRes.status, 200);
  const manifest = await mRes.json();
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.has_downloads, true);
  const mac = manifest.platforms.find((p) => p.id === "darwin-arm64");
  assert.equal(mac.files[0].size_bytes, dmgBytes.length);
  assert.equal(mac.files[0].sha256, dmgSha);

  const headRes = await fetch(`${srv.url}/downloads/AI-Watcher-0.1.0-mac-arm64.dmg`, { method: "HEAD" });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("accept-ranges"), "bytes");
  assert.equal(headRes.headers.get("content-length"), String(dmgBytes.length));
  assert.match(headRes.headers.get("content-disposition") || "", /attachment; filename="AI-Watcher-0\.1\.0-mac-arm64\.dmg"/);

  const rangeRes = await fetch(`${srv.url}/downloads/AI-Watcher-0.1.0-mac-arm64.dmg`, {
    headers: { Range: "bytes=11-20" },
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), `bytes 11-20/${dmgBytes.length}`);
  assert.equal(await rangeRes.text(), "0123456789");

  const badRange = await fetch(`${srv.url}/downloads/AI-Watcher-0.1.0-mac-arm64.dmg`, {
    headers: { Range: "bytes=999-1024" },
  });
  assert.equal(badRange.status, 416);

  const traversal = await fetch(`${srv.url}/downloads/..%2Fsecret.txt`);
  assert.ok([400, 403, 404].includes(traversal.status));

  const badEncoding = await fetch(`${srv.url}/downloads/%E0%A4%A`);
  assert.equal(badEncoding.status, 400);
});

test("安装包目录缺少 manifest.json 时自动扫描最新版本产物", async (t) => {
  const dir = tempDir("relay-downloads-autoscan");
  t.after(() => cleanup(dir));
  const dlDir = join(dir, "downloads");
  mkdirSync(dlDir, { recursive: true });

  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.dmg"), "old-mac");
  writeFileSync(join(dlDir, "AI-Watcher-0.2.0-mac-arm64.dmg"), "new-mac-dmg");
  writeFileSync(join(dlDir, "AI-Watcher-0.2.0-mac-arm64.zip"), "new-mac-zip");
  writeFileSync(join(dlDir, "AI-Watcher-0.2.0-win-x64.exe"), "new-win-exe");
  writeFileSync(join(dlDir, "AI-Watcher-0.2.0-linux-x64.deb"), "new-linux-deb");

  const relay = createRelay(t, dir, { RELAY_DOWNLOADS_DIR: dlDir });
  const res = await callHandler(relay, "GET", "/downloads/manifest.json");
  assert.equal(res.status, 200);
  assert.equal(res.body.version, "0.2.0");

  const mac = res.body.platforms.find((p) => p.id === "darwin-arm64");
  assert.deepEqual(mac.files.map((f) => f.filename), [
    "AI-Watcher-0.2.0-mac-arm64.dmg",
    "AI-Watcher-0.2.0-mac-arm64.zip",
  ]);
  const win = res.body.platforms.find((p) => p.id === "win32-x64");
  assert.deepEqual(win.files.map((f) => f.filename), ["AI-Watcher-0.2.0-win-x64.exe"]);
  const linux = res.body.platforms.find((p) => p.id === "linux-x64");
  assert.deepEqual(linux.files.map((f) => f.filename), ["AI-Watcher-0.2.0-linux-x64.deb"]);
});

test("下载页客户端脚本能正确识别各桌面系统并在不支持系统上提示暂不支持", async (t) => {
  const dir = tempDir("relay-downloads-detect");
  t.after(() => cleanup(dir));
  const dlDir = join(dir, "downloads");
  mkdirSync(dlDir, { recursive: true });

  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.dmg"), "mac-dmg");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.zip"), "mac-zip");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-win-x64.exe"), "win-exe");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-linux-x64.AppImage"), "linux-appimage");

  const relay = createRelay(t, dir, { RELAY_DOWNLOADS_DIR: dlDir });
  const page = await callHandler(relay, "GET", "/download");
  assert.equal(page.status, 200);

  // 1. macOS Apple Silicon
  const macArm = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
    platform: "MacIntel",
    userAgentData: {
      mobile: false,
      platform: "macOS",
      async getHighEntropyValues() { return { platform: "macOS", architecture: "arm", bitness: "64", mobile: false }; },
    },
  });
  assert.equal(macArm.elements["detected-box"].getAttribute("data-state"), "supported");
  assert.match(macArm.elements["detected-title"].textContent, /macOS \(Apple Silicon\)/);
  assert.equal(macArm.elements["detected-actions"].children[0].href, "/downloads/AI-Watcher-0.1.0-mac-arm64.dmg");
  assert.equal(macArm.cards[0].getAttribute("data-current"), "true");

  // 2. macOS Intel -> 暂不支持
  const macIntel = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
    platform: "MacIntel",
    userAgentData: {
      mobile: false,
      platform: "macOS",
      async getHighEntropyValues() { return { platform: "macOS", architecture: "x86", bitness: "64", mobile: false }; },
    },
  });
  assert.equal(macIntel.elements["detected-box"].getAttribute("data-state"), "unsupported");
  assert.match(macIntel.elements["detected-badge"].textContent, /暂不支持/);
  assert.match(macIntel.elements["detected-title"].textContent, /macOS \(Intel\) 暂不支持/);

  // 3. Windows x64
  const win64 = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
    platform: "Win32",
    userAgentData: {
      mobile: false,
      platform: "Windows",
      async getHighEntropyValues() { return { platform: "Windows", architecture: "x86", bitness: "64", mobile: false }; },
    },
  });
  assert.equal(win64.elements["detected-box"].getAttribute("data-state"), "supported");
  assert.equal(win64.elements["detected-actions"].children[0].href, "/downloads/AI-Watcher-0.1.0-win-x64.exe");
  assert.equal(win64.cards[1].getAttribute("data-current"), "true");

  // 4. Linux x64
  const linux64 = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0",
    platform: "Linux x86_64",
  });
  assert.equal(linux64.elements["detected-box"].getAttribute("data-state"), "supported");
  assert.equal(linux64.elements["detected-actions"].children[0].href, "/downloads/AI-Watcher-0.1.0-linux-x64.AppImage");
  assert.equal(linux64.cards[2].getAttribute("data-current"), "true");

  // 5. 移动端 iPhone -> 暂不支持
  const ios = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    platform: "iPhone",
  });
  assert.equal(ios.elements["detected-box"].getAttribute("data-state"), "unsupported");
  assert.match(ios.elements["detected-badge"].textContent, /暂不支持/);

  // 6. 未知系统 -> 暂不支持
  const unknown = await runDownloadPageScript(page.text, {
    userAgent: "CustomBot/1.0",
    platform: "UnknownOS",
  });
  assert.equal(unknown.elements["detected-box"].getAttribute("data-state"), "unsupported");
  assert.match(unknown.elements["detected-badge"].textContent, /暂不支持/);
});

test("安装包自动扫描兼容 electron-builder 产出的 Linux linux-x86_64.AppImage 与 linux-amd64.deb", async (t) => {
  const dir = tempDir("relay-downloads-linux-arch");
  t.after(() => cleanup(dir));
  const dlDir = join(dir, "downloads");
  mkdirSync(dlDir, { recursive: true });

  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-mac-arm64.dmg"), "mac-dmg");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-win-x64.exe"), "win-exe");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-linux-amd64.deb"), "linux-deb");
  writeFileSync(join(dlDir, "AI-Watcher-0.1.0-linux-x86_64.AppImage"), "linux-appimage");

  const relay = createRelay(t, dir, { RELAY_DOWNLOADS_DIR: dlDir });
  const res = await callHandler(relay, "GET", "/downloads/manifest.json");
  assert.equal(res.status, 200);
  assert.equal(res.body.version, "0.1.0");
  assert.equal(res.body.has_downloads, true);

  const linux = res.body.platforms.find((p) => p.id === "linux-x64");
  assert.equal(linux.available, true);
  assert.equal(linux.version, "0.1.0");
  assert.deepEqual(
    linux.files.map((f) => ({ filename: f.filename, format: f.format, primary: f.primary })),
    [
      { filename: "AI-Watcher-0.1.0-linux-x86_64.AppImage", format: "AppImage", primary: true },
      { filename: "AI-Watcher-0.1.0-linux-amd64.deb", format: "deb", primary: false },
    ],
  );

  const page = await callHandler(relay, "GET", "/download");
  assert.equal(page.status, 200);
  const linux64 = await runDownloadPageScript(page.text, {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0",
    platform: "Linux x86_64",
  });
  assert.equal(linux64.elements["detected-box"].getAttribute("data-state"), "supported");
  assert.equal(
    linux64.elements["detected-actions"].children[0].href,
    "/downloads/AI-Watcher-0.1.0-linux-x86_64.AppImage",
  );
  assert.equal(linux64.elements["detected-actions"].children[1].textContent, "其他格式");

  const appImageHead = await callHandler(relay, "HEAD", "/downloads/AI-Watcher-0.1.0-linux-x86_64.AppImage");
  assert.equal(appImageHead.status, 200);
  const debHead = await callHandler(relay, "HEAD", "/downloads/AI-Watcher-0.1.0-linux-amd64.deb");
  assert.equal(debHead.status, 200);
});
