import { app } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DESKTOP_ROOT = resolve(HERE, "..");
export const USER_DATA_DIR_NAME = "AI-Watcher";
export const LOCAL_PORT = 3789;
export const DEFAULT_RELAY_URL = "https://aiwatcher.wubingchen.com";

export function configureUserDataPath() {
  app.setName("AI Watcher");
  // 开发/隔离验收可显式指定用户数据目录；普通启动仍使用 %APPDATA%/AI-Watcher。
  const override = String(process.env.AI_WATCHER_USER_DATA_DIR ?? "").trim();
  app.setPath("userData", override || join(app.getPath("appData"), USER_DATA_DIR_NAME));
}

export function resolveRuntimeRoot() {
  if (app.isPackaged) {
    return join(process.resourcesPath, "runtime");
  }
  return resolve(DESKTOP_ROOT, "..");
}

export function resolvePaths() {
  const userDataDir = app.getPath("userData");
  const runtimeRoot = resolveRuntimeRoot();
  const extensionSourceDir = app.isPackaged
    ? join(runtimeRoot, "extension")
    : join(runtimeRoot, "dist", "extension");
  const nativeAudioDir = app.isPackaged
    ? join(runtimeRoot, "native-audio")
    : join(DESKTOP_ROOT, "native", "bin");
  return {
    userDataDir,
    dataDir: join(userDataDir, "data"),
    asrDir: join(userDataDir, "asr"),
    nativeAudioDir,
    extensionTargetDir: join(userDataDir, "extension"),
    extensionSourceDir,
    configFile: join(userDataDir, "desktop-config.json"),
    logFile: join(userDataDir, "logs", "desktop.log"),
    runtimeRoot,
    serverEntry: join(runtimeRoot, "src", "server", "main.js"),
    assetsDir: join(DESKTOP_ROOT, "assets"),
  };
}

export function readRuntimeDefaults() {
  const defaultsPath = join(DESKTOP_ROOT, "runtime-defaults.json");
  let version = "0.1.0";
  let relayUrl = DEFAULT_RELAY_URL;
  try {
    const pkg = JSON.parse(readFileSync(join(DESKTOP_ROOT, "package.json"), "utf8"));
    if (pkg?.version) version = String(pkg.version);
  } catch {}
  if (existsSync(defaultsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(defaultsPath, "utf8"));
      if (parsed?.version) version = String(parsed.version);
      if (typeof parsed?.relayUrl === "string") {
        const cleaned = parsed.relayUrl.trim().replace(/\/+$/, "");
        if (cleaned) relayUrl = cleaned;
      }
    } catch {}
  }
  return { version, relayUrl };
}
