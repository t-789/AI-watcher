import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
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
  const moduleCacheDir = join(BIN_ROOT, ".swift-module-cache");
  mkdirSync(moduleCacheDir, { recursive: true });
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
  console.log(`[native-audio] 已编译 macOS 采集器: ${outBin}`);
}

function buildWindows() {
  const outDir = join(BIN_ROOT, "win32-x64");
  const outBin = join(outDir, "audio-tap.exe");
  const src = join(DESKTOP_ROOT, "native", "windows", "audio-tap.cpp");
  if (!existsSync(src)) {
    throw new Error(`缺少 Windows 源码: ${src}`);
  }
  if (!hasCommand("cl.exe", [])) {
    const msg = "[native-audio] 未检测到 MSVC cl.exe，跳过 Windows audio-tap.exe 编译";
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
