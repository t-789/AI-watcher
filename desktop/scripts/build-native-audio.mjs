import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, "..");
const BIN_ROOT = join(DESKTOP_ROOT, "native", "bin");
const strict = process.argv.includes("--strict");

function hasCommand(cmd, args = ["--version"]) {
  try {
    const res = spawnSync(cmd, args, { stdio: "ignore" });
    return res.status === 0 || res.status === 1;
  } catch {
    return false;
  }
}

function buildMacos() {
  const arch = process.arch === "x64" ? "x86_64" : "arm64";
  const outDir = join(BIN_ROOT, `darwin-${process.arch}`);
  const outBin = join(outDir, "audio-tap");
  const src = join(DESKTOP_ROOT, "native", "macos", "audio-tap.swift");
  if (!existsSync(src)) {
    throw new Error(`缺少 macOS 源码: ${src}`);
  }
  if (!hasCommand("swiftc", ["-version"])) {
    const msg = "[native-audio] 未检测到 swiftc，跳过 macOS audio-tap 编译";
    if (strict) throw new Error(msg);
    console.warn(msg);
    return;
  }
  mkdirSync(outDir, { recursive: true });
  // Swift 模块缓存放到系统临时目录并在构建后清理，不进入安装包（曾占约 91MB）。
  const moduleCacheDir = mkdtempSync(join(tmpdir(), "ai-watcher-swift-"));
  try {
    execFileSync(
      "swiftc",
      [
        "-O",
        "-module-cache-path",
        moduleCacheDir,
        "-target",
        `${arch}-apple-macos14.2`,
        "-framework",
        "CoreAudio",
        "-framework",
        "Foundation",
        src,
        "-o",
        outBin,
      ],
      {
        stdio: "inherit",
        env: { ...process.env, CLANG_MODULE_CACHE_PATH: moduleCacheDir },
      },
    );
  } finally {
    rmSync(moduleCacheDir, { recursive: true, force: true });
  }
  // 清理旧版本遗留在 native/bin 下的缓存，避免被打包。
  rmSync(join(BIN_ROOT, ".swift-module-cache"), { recursive: true, force: true });
  console.log(`[native-audio] 已编译 macOS 采集器: ${outBin}`);
}

function buildWindows() {
  const outDir = join(BIN_ROOT, "win32-x64");
  const outBin = join(outDir, "audio-tap.exe");
  const src = join(DESKTOP_ROOT, "native", "windows", "audio-tap.cpp");
  if (!existsSync(src)) {
    throw new Error(`缺少 Windows 源码: ${src}`);
  }
  if (process.platform !== "win32" || !hasCommand("cl.exe", [])) {
    const msg = "[native-audio] 未检测到 MSVC cl.exe（需在 Windows x64 的「x64 Native Tools Command Prompt」中构建），跳过 Windows audio-tap.exe 编译";
    if (strict) throw new Error(msg);
    console.warn(msg);
    return;
  }
  mkdirSync(outDir, { recursive: true });
  const objPath = join(outDir, "audio-tap.obj");
  execFileSync(
    "cl.exe",
    [
      "/nologo",
      "/utf-8",
      "/O2",
      "/EHsc",
      "/std:c++17",
      "/DUNICODE",
      "/D_UNICODE",
      src,
      `/Fe:${outBin}`,
      `/Fo:${objPath}`,
      "/link",
      "ole32.lib",
      "mmdevapi.lib",
      "uuid.lib",
    ],
    { stdio: "inherit" },
  );
  if (existsSync(objPath)) {
    rmSync(objPath, { force: true });
  }
  console.log(`[native-audio] 已编译 Windows 采集器: ${outBin}`);
}

if (process.platform === "darwin") {
  buildMacos();
} else if (process.platform === "win32") {
  buildWindows();
} else {
  console.log(`[native-audio] 平台 ${process.platform} 暂不编译原生进程音频采集器`);
}
