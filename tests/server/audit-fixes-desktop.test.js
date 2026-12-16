import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createConfigStore } from "../../desktop/src/config-store.mjs";
import { createAsrBundleManager } from "../../desktop/src/asr/bundle-manager.mjs";
import { createAsrController } from "../../desktop/src/asr/controller.mjs";
import { isRecentlySeen } from "../../desktop/src/renderer/time-format.js";
import { checkForUpdate, isNewerVersion } from "../../desktop/src/update-check.mjs";
import { cleanup, tempDir } from "./_helpers.mjs";

const REPO = join(import.meta.dirname, "..", "..");
const desktopSrc = (rel) => readFileSync(join(REPO, "desktop", rel), "utf8");

function makeFakeArchive(dir) {
  const contentDir = join(dir, "pkg-src");
  mkdirSync(join(contentDir, "models", "sense-voice"), { recursive: true });
  mkdirSync(join(contentDir, "runtime", "node_modules", "sherpa-onnx-node"), { recursive: true });
  writeFileSync(join(contentDir, "models", "silero_vad.onnx"), "fake-vad");
  writeFileSync(join(contentDir, "models", "sense-voice", "model.int8.onnx"), "fake-model");
  writeFileSync(join(contentDir, "models", "sense-voice", "tokens.txt"), "0 <blk>\n");
  writeFileSync(join(contentDir, "runtime", "node_modules", "sherpa-onnx-node", "index.js"), "module.exports = {};\n");
  const archivePath = join(dir, "fake-bundle.tar.gz");
  execFileSync("tar", ["-czf", archivePath, "-C", contentDir, "."]);
  const bytes = readFileSync(archivePath);
  return { archivePath, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function fakeCapture() {
  const proc = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.exitCode = null;
  proc.kill = () => {
    if (proc.exitCode !== null) return;
    proc.exitCode = 0;
    proc.stdout.end();
    proc.emit("exit", 0);
  };
  return proc;
}

function fakeWorker({ onSend = null } = {}) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.send = (msg) => {
    if (onSend) onSend(msg, child);
    if (msg?.type === "shutdown") {
      setTimeout(() => {
        child.exitCode = 0;
        child.emit("exit", 0);
      }, 20);
    }
  };
  child.kill = () => {
    if (child.exitCode !== null) return;
    child.exitCode = 0;
    child.emit("exit", 0);
  };
  return child;
}

test("isRecentlySeen：ISO 字符串近期为真、过期与非法值与空值为假", () => {
  const now = Date.now();
  assert.equal(isRecentlySeen(new Date(now - 30_000).toISOString()), true);
  assert.equal(isRecentlySeen(new Date(now - 6 * 60_000).toISOString()), false);
  assert.equal(isRecentlySeen(new Date(now - 4 * 60_000).toISOString(), 5 * 60_000), true);
  assert.equal(isRecentlySeen("not-a-date"), false);
  assert.equal(isRecentlySeen(""), false);
  assert.equal(isRecentlySeen(null), false);
  assert.equal(isRecentlySeen(new Date(now + 60_000).toISOString()), false);
});

test("config-store：解密结果进程内缓存、写入/外部变更失效、轻量读取不解密", (t) => {
  const dir = tempDir("desktop-config-cache");
  t.after(() => cleanup(dir));
  const file = join(dir, "config.json");
  const counters = { decrypt: 0 };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from("ENC:" + text, "utf8"),
    decryptString: (buf) => {
      counters.decrypt += 1;
      return buf.toString("utf8").replace(/^ENC:/, "");
    },
  };
  const store = createConfigStore({ file, safeStorage, defaultRelayUrl: "https://relay.example.org" });
  store.saveByok({ modelKey: "m1", searchKey: "s1", supplementKey: "u1" });
  counters.decrypt = 0;

  // 首次读取按需解密三个 BYOK 字段；之后重复读取命中缓存。
  const c1 = store.getPublicConfig();
  assert.equal(c1.byok.hasModelKey, true);
  assert.equal(c1.byok.hasSearchKey, true);
  assert.equal(c1.byok.hasSupplementKey, true);
  assert.equal(counters.decrypt, 3);
  store.getPublicConfig();
  store.getPublicConfig();
  assert.equal(counters.decrypt, 3);

  // 轻量配置（ASR 等高频路径）完全不触碰 safeStorage。
  const light = store.getLightConfig();
  assert.equal(light.asr.enabled, false);
  assert.equal(counters.decrypt, 3);

  // 写入 relay 会话只失效 relay.token，不连带重解密 BYOK。
  store.setRelaySession({ token: "tok", username: "alice" });
  counters.decrypt = 0;
  const c2 = store.getPublicConfig();
  assert.equal(c2.relay.loggedIn, true);
  assert.equal(counters.decrypt, 1);

  // 外部修改配置文件后自动重新加载并失效缓存。
  const raw = JSON.parse(readFileSync(file, "utf8"));
  raw.byok.supplementKeyEnc = Buffer.from("ENC:u2", "utf8").toString("base64");
  writeFileSync(file, JSON.stringify(raw, null, 2));
  const future = new Date(Date.now() + 5000);
  utimesSync(file, future, future);
  counters.decrypt = 0;
  const c3 = store.getPublicConfig();
  assert.equal(c3.byok.hasSupplementKey, true);
  assert.ok(counters.decrypt >= 1);
  store.setMode("byok");
  assert.equal(store.getRuntimePayload().supplement.key, "u2");
});

test("controller：未安装时 tick 不读 getPublicConfig/不解密、不同步状态；轮询按状态退避", async () => {
  let installed = false;
  let enabled = true;
  const configCalls = { public: 0, light: 0, enabled: 0 };
  const syncCalls = { n: 0 };
  const controller = createAsrController({
    bundleManager: { getInstalledInfo: () => ({ installed, version: null, paths: null }) },
    configStore: {
      getPublicConfig: () => { configCalls.public += 1; return { asr: { enabled, mirrorUrlOverride: "" }, relay: { effectiveUrl: "" } }; },
      getLightConfig: () => { configCalls.light += 1; return { asr: { enabled, mirrorUrlOverride: "", effectiveUrl: "" }, relay: { effectiveUrl: "" } }; },
      getAsrEnabled: () => { configCalls.enabled += 1; return enabled; },
      updateAsr: (patch) => { if (typeof patch.enabled === "boolean") enabled = patch.enabled; },
    },
    serverHost: { syncAsrStatus: async () => { syncCalls.n += 1; return { ok: true, data: { playback_state: null } }; } },
    nativeAudioDir: "/nonexistent-native-dir",
    platform: "darwin",
    arch: "arm64",
    spawnCaptureFn: () => fakeCapture(),
  });
  for (let i = 0; i < 5; i += 1) await controller.tick();
  assert.equal(configCalls.public, 0);
  assert.equal(syncCalls.n, 0);
  assert.equal(controller.getState().state, "not_installed");
  assert.equal(controller.nextPollDelay(), 30_000);

  installed = true;
  enabled = false;
  await controller.tick();
  assert.equal(controller.getState().state, "disabled");
  assert.equal(controller.nextPollDelay(), 10_000);

  enabled = true;
  assert.equal(controller.nextPollDelay(), 1000);
  await controller.stop();
});

test("controller：无采集器时 supported=false 且拦截下载", async () => {
  const dir = tempDir("desktop-no-helper");
  const controller = createAsrController({
    bundleManager: { getInstalledInfo: () => ({ installed: false, paths: null }) },
    configStore: { getAsrEnabled: () => false, getLightConfig: () => ({ asr: { enabled: false }, relay: {} }) },
    serverHost: { syncAsrStatus: async () => ({ ok: true, data: {} }) },
    nativeAudioDir: dir,
    platform: "win32",
    arch: "x64",
  });
  assert.equal(controller.getState().supported, false);
  await assert.rejects(() => controller.startDownload(), /当前平台暂不支持本地语音增强/);
  await controller.tick();
  assert.equal(controller.getState().state, "unsupported");
  cleanup(dir);
});

test("controller：多 P 切换触发 reset，sessionId 含 part_key，心跳漂移按 playbackState.at 判断", async (t) => {
  const dir = tempDir("desktop-part-key");
  t.after(() => cleanup(dir));
  const base = Date.now();
  let playback = null;
  const sent = [];
  const syncedPayloads = [];
  const controller = createAsrController({
    bundleManager: { getInstalledInfo: () => ({ installed: true, paths: { runtimeDir: dir } }) },
    configStore: {
      getAsrEnabled: () => true,
      getLightConfig: () => ({ asr: { enabled: true, mirrorUrlOverride: "", effectiveUrl: "" }, relay: { effectiveUrl: "" } }),
      updateAsr: () => {},
    },
    serverHost: {
      syncAsrStatus: async (payload) => {
        syncedPayloads.push(payload);
        return { ok: true, data: { paused: false, playback_state: playback } };
      },
      ingestAsrSegments: async () => ({ ok: true, data: {} }),
    },
    nativeAudioDir: dir,
    platform: "darwin",
    arch: "arm64",
    forkWorkerFn: () => { const w = fakeWorker({ onSend: (msg) => sent.push(msg) }); return w; },
    spawnCaptureFn: () => fakeCapture(),
  });
  t.after(() => controller.stop());
  const makeState = ({ partKey, time, at }) => ({
    bvid: "BV1wcxi6zEsG",
    part_key: partKey,
    title: "多 P 测试",
    url: "https://www.bilibili.com/video/BV1wcxi6zEsG?p=3",
    current_time: time,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
    at,
    received_at: Date.now(),
  });
  const lastWorkerMsg = () => sent.filter((m) => m.type !== "init").at(-1);

  playback = makeState({ partKey: "www.bilibili.com/video/BV1wcxi6zEsG?p=2", time: 10, at: base });
  await controller.tick();
  assert.equal(lastWorkerMsg().type, "reset");
  assert.match(lastWorkerMsg().sessionId, /-p2$/);
  assert.equal(syncedPayloads.at(-1).part_key, "www.bilibili.com/video/BV1wcxi6zEsG?p=2");

  // 同 bvid 切到另一 P：即使时间相同也必须 reset，且 sessionId 不同。
  playback = makeState({ partKey: "www.bilibili.com/video/BV1wcxi6zEsG?p=3", time: 10, at: base + 1500 });
  await controller.tick();
  assert.equal(lastWorkerMsg().type, "reset");
  assert.match(lastWorkerMsg().sessionId, /-p3$/);

  // 心跳继续前进：按 at 差值推算无漂移，不 reset。
  playback = makeState({ partKey: "www.bilibili.com/video/BV1wcxi6zEsG?p=3", time: 11.5, at: base + 3000 });
  await controller.tick();
  assert.equal(lastWorkerMsg().type, "sync");

  // 同一采样时刻时间跳变 > 3s：判定 jumped。
  playback = makeState({ partKey: "www.bilibili.com/video/BV1wcxi6zEsG?p=3", time: 25, at: base + 3100 });
  await controller.tick();
  assert.equal(lastWorkerMsg().type, "reset");
});

test("controller：unsupported_browser 事件给出扩展可见状态；卸载先等 worker 退出", async (t) => {
  const dir = tempDir("desktop-uninstall-order");
  t.after(() => cleanup(dir));
  const events = [];
  const cap = fakeCapture();
  let playback = {
    bvid: "BV1wcxi6zEsG",
    part_key: "www.bilibili.com/video/BV1wcxi6zEsG",
    current_time: 1,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
    at: Date.now(),
    received_at: Date.now(),
  };
  const controller = createAsrController({
    bundleManager: {
      getInstalledInfo: () => ({ installed: true, paths: { runtimeDir: dir } }),
      uninstall: () => { events.push("uninstall"); return { ok: true, freedBytes: 0 }; },
    },
    configStore: {
      getAsrEnabled: () => true,
      getLightConfig: () => ({ asr: { enabled: true, mirrorUrlOverride: "", effectiveUrl: "" }, relay: { effectiveUrl: "" } }),
      updateAsr: () => {},
    },
    serverHost: {
      syncAsrStatus: async () => ({ ok: true, data: { paused: false, playback_state: playback } }),
      ingestAsrSegments: async () => ({ ok: true, data: {} }),
    },
    nativeAudioDir: dir,
    platform: "darwin",
    arch: "arm64",
    forkWorkerFn: () => fakeWorker({ onSend: (msg) => { if (msg.type === "shutdown") events.push("shutdown_sent"); } }),
    spawnCaptureFn: () => cap,
  });
  t.after(() => controller.stop());
  await controller.tick();
  cap.stderr.write(JSON.stringify({ event: "unsupported_browser", state: "unsupported", reason: "当前浏览器不支持本地语音增强" }) + "\n");
  await controller.tick();
  const state = controller.getState();
  assert.equal(state.state, "unsupported");
  assert.match(state.reason, /当前浏览器不支持本地语音增强/);

  await controller.uninstall();
  assert.deepEqual(events, ["shutdown_sent", "uninstall"]);
});

test("bundle-manager：分块下载不再累积 error 监听器（无 MaxListenersExceededWarning）", async (t) => {
  const dir = tempDir("desktop-download-leak");
  t.after(() => cleanup(dir));
  const { archivePath, bytes, sha256 } = makeFakeArchive(dir);
  const manifest = {
    model: { name: "SenseVoice-Small" },
    bundles: { [process.platform + "-" + process.arch]: { version: "1.0.0", filename: "fake-bundle.tar.gz", format: "tar.gz", size_bytes: bytes.length, sha256 } },
  };
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/manifest.json")) {
      return { ok: true, status: 200, json: async () => manifest };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (String(name).toLowerCase() === "content-length" ? String(bytes.length) : null) },
      body: (async function* () {
        for (let i = 0; i < bytes.length; i += 64) yield bytes.subarray(i, i + 64);
      })(),
    };
  };
  const warnings = [];
  const onWarning = (w) => { if (w?.name === "MaxListenersExceededWarning") warnings.push(w); };
  process.on("warning", onWarning);
  t.after(() => process.off("warning", onWarning));
  const mgr = createAsrBundleManager({ asrDir: join(dir, "asr"), platform: process.platform, arch: process.arch, fetchImpl });
  const http = "http://127.0.0.1:9";
  const installed = await mgr.downloadAndInstall({ baseUrl: http });
  await new Promise((r) => setImmediate(r));
  assert.equal(installed.installed, true);
  assert.equal(warnings.length, 0);
  assert.ok(archivePath.length > 0);
});

test("update-check：比较版本并解析 /downloads/manifest.json", async () => {
  assert.equal(isNewerVersion("0.3.0", "0.2.0"), true);
  assert.equal(isNewerVersion("v0.2.1", "0.2.0"), true);
  assert.equal(isNewerVersion("0.2.0", "0.2.0"), false);
  assert.equal(isNewerVersion("bad", "0.2.0"), false);
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        version: "0.3.0",
        notes: "修复若干问题",
        platforms: [{ id: "darwin-arm64", available: true, version: "0.3.0", files: [{ filename: "AI-Watcher-0.3.0.dmg", url: "/downloads/AI-Watcher-0.3.0.dmg", primary: true }] }],
      }),
    };
  };
  const res = await checkForUpdate({ relayUrl: "https://relay.example.org/", currentVersion: "0.2.0", platform: "darwin", arch: "arm64", fetchImpl });
  assert.equal(requested[0], "https://relay.example.org/downloads/manifest.json");
  assert.equal(res.status, "checked");
  assert.equal(res.available, true);
  assert.equal(res.latestVersion, "0.3.0");
  assert.equal(res.downloadUrl, "https://relay.example.org/downloads/AI-Watcher-0.3.0.dmg");
  assert.equal(res.pageUrl, "https://relay.example.org/download");
  const same = await checkForUpdate({ relayUrl: "https://relay.example.org", currentVersion: "0.3.0", platform: "darwin", arch: "arm64", fetchImpl });
  assert.equal(same.available, false);
  const failed = await checkForUpdate({ relayUrl: "https://relay.example.org", currentVersion: "0.2.0", platform: "darwin", arch: "arm64", fetchImpl: async () => ({ ok: false, status: 503 }) });
  assert.equal(failed.status, "error");
  assert.equal(failed.available, false);
});

test("桌面端渲染与主进程静态检查：时间戳、补查展示、恢复按钮、引导、文案与更新提示", () => {
  const app = desktopSrc("src/renderer/app.js");
  assert.doesNotMatch(app, /Number\(extSeen\)/);
  assert.match(app, /isRecentlySeen\(extSeen\)/);
  assert.match(app, /import \{ isRecentlySeen \} from "\.\/time-format\.js"/);
  assert.match(app, /function formatConnectionTestSummary/);
  assert.match(app, /DeepSeek 补查/);
  assert.match(app, /state\.byokPreviousMode = state\.app\.config\.mode/);
  assert.match(app, /恢复之前的设置/);
  assert.match(app, /auth_failed: `密钥无效\$\{statusHint\}，请检查 Key 是否正确`/);
  assert.match(app, /reason === "auth_failed" && Number\(res\.status\) === 403/);
  assert.match(app, /Edge 在左侧边栏/);
  assert.match(app, /13 个类目/);
  assert.match(app, /远程服务地址（高级）/);
  assert.match(app, /usage-relay-panel/);
  assert.match(app, /deepseek_search_count_today/);
  assert.match(app, /RELAY_QUOTA_THROTTLE_MS = 60_000/);
  assert.match(app, /发现新版本/);
  assert.match(app, /当前平台暂不支持本地语音增强/);
  assert.doesNotMatch(app, /测试联调用/);
  assert.doesNotMatch(app, /12 个类目/);
  const html = desktopSrc("src/renderer/index.html");
  assert.match(html, /<span id="sidebar-version"><\/span>/);
  const main = desktopSrc("src/main.mjs");
  assert.match(main, /checkForUpdate/);
  assert.match(main, /function extractErrorMessage/);
  assert.match(main, /extractErrorMessage\(res\.data\?\.error, "测试未能完成"\)/);
  assert.match(main, /update: updateInfo/);
  assert.ok(main.indexOf("applyNativeTheme(configStore.getLightConfig().theme)") > main.indexOf("app.whenReady()"), "原生主题应在 app ready 之后设置");
  const folderFn = main.slice(main.indexOf("async function openExtensionFolder"), main.indexOf("function applyWindowMinSize"));
  assert.doesNotMatch(folderFn, /syncExtensionDir/, "打开扩展文件夹不得重新同步而清除重载提示");
});

test("桌面端构建与原生采集静态检查：临时 Swift 缓存、打包过滤、plist 权限、模板图标与白名单", () => {
  const build = desktopSrc("scripts/build-native-audio.mjs");
  assert.match(build, /mkdtempSync\(join\(tmpdir\(\), "ai-watcher-swift-"\)\)/);
  assert.match(build, /rmSync\(moduleCacheDir, \{ recursive: true, force: true \}\)/);
  assert.match(build, /-apple-macos14\.2/);
  assert.doesNotMatch(build, /moduleCacheDir = join\(BIN_ROOT/);
  assert.doesNotMatch(build, /mkdirSync\(moduleCacheDir/);
  const yml = desktopSrc("electron-builder.yml");
  assert.match(yml, /!\*\*\/\.swift-module-cache/);
  assert.match(yml, /NSAudioCaptureUsageDescription/);
  const icons = desktopSrc("scripts/generate-icons.mjs");
  assert.match(icons, /const base = white \? 255 : 0/);
  assert.match(icons, /setPixel\(pixels, size, x, y, base, base, base, 255\)/);
  assert.match(icons, /trayTemplateWhite\.png/);
  const prepare = desktopSrc("scripts/prepare-build.mjs");
  assert.match(prepare, /extManifestPath/);
  assert.match(prepare, /extManifest\.version = version/);
  const swift = readFileSync(join(REPO, "desktop/native/macos/audio-tap.swift"), "utf8");
  const cpp = readFileSync(join(REPO, "desktop/native/windows/audio-tap.cpp"), "utf8");
  assert.match(swift, /com\.google\.Chrome/);
  assert.match(swift, /com\.microsoft\.edgemac/);
  assert.match(swift, /unsupported_browser/);
  assert.match(cpp, /"chrome\.exe", "msedge\.exe", "chromium\.exe", "brave\.exe", "arc\.exe"/);
  assert.match(cpp, /unsupported_browser/);
  assert.match(cpp, /当前浏览器不支持本地语音增强/);
  const controller = desktopSrc("src/asr/controller.mjs");
  assert.match(controller, /currentVideo\.sessionId/);
  assert.match(controller, /partToken/);
  assert.match(controller, /playbackState\.at/);
  assert.match(controller, /未捕获到浏览器声音，请确认正在播放音频/);
  assert.match(controller, /await stopWorkerProc\(\)/);
  assert.doesNotMatch(controller, /lastSyncAt/);
  const bundle = desktopSrc("src/asr/bundle-manager.mjs");
  assert.match(bundle, /pipeline\(source, counter, ws\)/);
  assert.doesNotMatch(bundle, /ws\.once\("error", reject\)/);
});
