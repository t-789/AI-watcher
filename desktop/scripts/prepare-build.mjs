import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, "..");
const REPO_ROOT = resolve(DESKTOP_ROOT, "..");

const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
const version = String(rootPkg.version || "0.1.0");

// 1. 同步根仓库版本号到 desktop/package.json（单一真源）
const desktopPkgPath = join(DESKTOP_ROOT, "package.json");
const desktopPkg = JSON.parse(readFileSync(desktopPkgPath, "utf8"));
if (desktopPkg.version !== version) {
  desktopPkg.version = version;
  writeFileSync(desktopPkgPath, JSON.stringify(desktopPkg, null, 2) + "\n");
}

// 2. 同步根仓库版本号到扩展 manifest（单一真源），再复用扩展构建与校验脚本
const extManifestPath = join(REPO_ROOT, "extension", "manifest.json");
const extManifest = JSON.parse(readFileSync(extManifestPath, "utf8"));
if (extManifest.version !== version) {
  extManifest.version = version;
  writeFileSync(extManifestPath, JSON.stringify(extManifest, null, 2) + "\n");
}
execFileSync(process.execPath, [join(REPO_ROOT, "tools", "prepare-extension.mjs")], {
  cwd: REPO_ROOT,
  stdio: "inherit",
});
execFileSync(process.execPath, [join(REPO_ROOT, "tools", "check-extension.mjs")], {
  cwd: REPO_ROOT,
  stdio: "inherit",
});

// 3. 写入构建期默认配置（优先使用环境变量，未传时回退至默认正式地址）
const DEFAULT_RELAY_URL = "https://aiwatcher.wubingchen.com";
const rawRelayUrl = process.env.AI_WATCHER_RELAY_URL === undefined
  ? DEFAULT_RELAY_URL
  : process.env.AI_WATCHER_RELAY_URL;
const relayUrl = String(rawRelayUrl).trim().replace(/\/+$/, "");
const defaults = {
  version,
  relayUrl,
  builtAt: new Date().toISOString(),
};
writeFileSync(join(DESKTOP_ROOT, "runtime-defaults.json"), JSON.stringify(defaults, null, 2) + "\n");

// 4. 生成/更新图标资源
execFileSync(process.execPath, [join(HERE, "generate-icons.mjs")], {
  cwd: DESKTOP_ROOT,
  stdio: "inherit",
});

// 5. 编译当前平台原生进程音频采集器（缺失编译器时不阻断其他打包流程）
execFileSync(process.execPath, [join(HERE, "build-native-audio.mjs")], {
  cwd: DESKTOP_ROOT,
  stdio: "inherit",
});

console.log(`[prepare-build] version=${version} relayUrl=${relayUrl || "(未预置)"}`);
