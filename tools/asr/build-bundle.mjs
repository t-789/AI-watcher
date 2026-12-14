#!/usr/bin/env node
/**
 * 构建开源本地语音识别（ASR）增强包并生成服务器分发所需的 manifest.json。
 *
 * 组件全部为开源项目（本机离线运行）：
 *   - sherpa-onnx-node + 平台原生二进制（Apache-2.0）
 *   - SenseVoice-Small int8（Apache-2.0）
 *   - Silero-VAD（MIT）
 *
 * 默认使用国内高速镜像（hf-mirror.com + registry.npmmirror.com）直接下载纯 int8 单文件，
 * 不拉取冗余 FP32 权重，失败时自动回退到官方源，且支持 .part 断点续传与实时进度。
 *
 * 用法：
 *   node tools/asr/build-bundle.mjs --platform darwin-arm64
 *   node tools/asr/build-bundle.mjs --platform all --out-dir dist/asr-bundles
 *   node tools/asr/build-bundle.mjs --dry-run
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");

const DEFAULT_VERSION = "1.0.0";
const DEFAULT_SHERPA_VERSION = "1.12.23";
const DEFAULT_NPM_REGISTRIES = ["https://registry.npmmirror.com", "https://registry.npmjs.org"];
const DEFAULT_HF_BASES = ["https://hf-mirror.com", "https://huggingface.co"];
const SENSE_VOICE_REPO = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17";
const VAD_REPO = "csukuangfj/vad";
const FALLBACK_GITHUB_SILERO_VAD =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";

const PLATFORM_SPECS = Object.freeze({
  "darwin-arm64": {
    npmPlatformPkg: "sherpa-onnx-darwin-arm64",
    format: "tar.gz",
    ext: "tar.gz",
  },
  "darwin-x64": {
    npmPlatformPkg: "sherpa-onnx-darwin-x64",
    format: "tar.gz",
    ext: "tar.gz",
  },
  "win32-x64": {
    npmPlatformPkg: "sherpa-onnx-win-x64",
    format: "zip",
    ext: "zip",
  },
});

function parseArgs(argv) {
  const args = {
    platform: `${process.platform}-${process.arch}`,
    outDir: join(REPO_ROOT, "dist", "asr-bundles"),
    cacheDir: join(REPO_ROOT, "ignore", "asr-build-cache"),
    version: DEFAULT_VERSION,
    sherpaVersion: process.env.SHERPA_ONNX_VERSION || DEFAULT_SHERPA_VERSION,
    npmRegistry: (process.env.NPM_REGISTRY || "").trim().replace(/\/+$/, ""),
    hfMirror: (process.env.HF_ENDPOINT || "").trim().replace(/\/+$/, ""),
    senseVoiceModelUrl: (process.env.SENSE_VOICE_MODEL_URL || "").trim(),
    senseVoiceTokensUrl: (process.env.SENSE_VOICE_TOKENS_URL || "").trim(),
    sileroVadUrl: (process.env.SILERO_VAD_MODEL_URL || "").trim(),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === "--platform" && argv[i + 1]) args.platform = argv[++i];
    else if (k === "--out-dir" && argv[i + 1]) args.outDir = resolve(argv[++i]);
    else if (k === "--cache-dir" && argv[i + 1]) args.cacheDir = resolve(argv[++i]);
    else if (k === "--version" && argv[i + 1]) args.version = argv[++i];
    else if (k === "--sherpa-version" && argv[i + 1]) args.sherpaVersion = argv[++i];
    else if (k === "--npm-registry" && argv[i + 1]) args.npmRegistry = argv[++i].replace(/\/+$/, "");
    else if (k === "--hf-mirror" && argv[i + 1]) args.hfMirror = argv[++i].replace(/\/+$/, "");
    else if (k === "--sense-voice-model-url" && argv[i + 1]) args.senseVoiceModelUrl = argv[++i];
    else if (k === "--sense-voice-tokens-url" && argv[i + 1]) args.senseVoiceTokensUrl = argv[++i];
    else if (k === "--silero-vad-url" && argv[i + 1]) args.sileroVadUrl = argv[++i];
    else if (k === "--dry-run") args.dryRun = true;
    else if (k === "--help" || k === "-h") {
      console.log(
        "用法: node tools/asr/build-bundle.mjs [--platform darwin-arm64|darwin-x64|win32-x64|all] [--out-dir <dir>] [--cache-dir <dir>] [--version <ver>] [--hf-mirror <url>] [--npm-registry <url>] [--dry-run]",
      );
      process.exit(0);
    }
  }
  return args;
}

function resolvePlatforms(raw) {
  if (raw === "all") return Object.keys(PLATFORM_SPECS);
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of list) {
    if (!Object.hasOwn(PLATFORM_SPECS, item)) {
      throw new Error(`不支持的平台：${item}（支持：${Object.keys(PLATFORM_SPECS).join(", ")}, all）`);
    }
  }
  return list;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function fmtMb(bytes) {
  return (Number(bytes || 0) / 1024 / 1024).toFixed(1);
}

function buildSourceLists(args) {
  const npmRegistries = args.npmRegistry
    ? [args.npmRegistry, ...DEFAULT_NPM_REGISTRIES.filter((u) => u !== args.npmRegistry)]
    : DEFAULT_NPM_REGISTRIES;

  const hfBases = args.hfMirror
    ? [args.hfMirror, ...DEFAULT_HF_BASES.filter((u) => u !== args.hfMirror)]
    : DEFAULT_HF_BASES;

  const senseVoiceModelUrls = args.senseVoiceModelUrl
    ? [args.senseVoiceModelUrl]
    : hfBases.map((b) => `${b}/${SENSE_VOICE_REPO}/resolve/main/model.int8.onnx`);

  const senseVoiceTokensUrls = args.senseVoiceTokensUrl
    ? [args.senseVoiceTokensUrl]
    : hfBases.map((b) => `${b}/${SENSE_VOICE_REPO}/resolve/main/tokens.txt`);

  const sileroVadUrls = args.sileroVadUrl
    ? [args.sileroVadUrl]
    : [...hfBases.map((b) => `${b}/${VAD_REPO}/resolve/main/silero_vad.onnx`), FALLBACK_GITHUB_SILERO_VAD];

  return { npmRegistries, senseVoiceModelUrls, senseVoiceTokensUrls, sileroVadUrls };
}

async function downloadSingleUrl(url, destFile, label) {
  mkdirSync(dirname(destFile), { recursive: true });
  const partFile = `${destFile}.part`;
  let existingBytes = 0;
  if (existsSync(partFile)) {
    try { existingBytes = statSync(partFile).size; } catch { existingBytes = 0; }
  }

  const headers = {};
  if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

  console.log(`[asr-bundle] 下载 ${label}${existingBytes > 0 ? ` (断点续传 ${fmtMb(existingBytes)} MB)` : ""}: ${url}`);
  const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(300_000) });

  let append = false;
  let totalBytes = 0;
  if (res.status === 206 && existingBytes > 0) {
    append = true;
    const contentRange = res.headers.get("content-range") || "";
    const m = contentRange.match(/\/(\d+)$/);
    if (m) totalBytes = Number(m[1]);
  } else if (res.ok) {
    existingBytes = 0;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > 0) totalBytes = len;
  } else if (res.status === 416 && existingBytes > 0) {
    rmSync(partFile, { force: true });
    throw new Error("HTTP 416 (Range 越界，已重置临时文件)");
  } else {
    throw new Error(`HTTP ${res.status}`);
  }

  if (!res.body) throw new Error("响应体为空");

  let receivedBytes = existingBytes;
  const startedAt = Date.now();
  let lastLogAt = startedAt;

  const ws = createWriteStream(partFile, { flags: append ? "a" : "w" });
  try {
    for await (const chunk of res.body) {
      await new Promise((resolveWrite, rejectWrite) => {
        if (ws.write(chunk)) resolveWrite();
        else ws.once("drain", resolveWrite);
        ws.once("error", rejectWrite);
      });
      receivedBytes += chunk.length;
      const now = Date.now();
      if (now - lastLogAt >= 1000) {
        lastLogAt = now;
        const sec = Math.max(0.1, (now - startedAt) / 1000);
        const speedMb = (receivedBytes - existingBytes) / sec / 1024 / 1024;
        const pct = totalBytes > 0 ? ` (${Math.min(100, Math.round((receivedBytes / totalBytes) * 100))}%)` : "";
        const totalStr = totalBytes > 0 ? ` / ${fmtMb(totalBytes)} MB` : "";
        console.log(`[asr-bundle]   ${label}: ${fmtMb(receivedBytes)} MB${totalStr}${pct} · ${speedMb.toFixed(2)} MB/s`);
      }
    }
  } finally {
    await new Promise((resolveEnd) => ws.end(resolveEnd));
  }

  const finalSize = statSync(partFile).size;
  if (finalSize <= 0 || (totalBytes > 0 && finalSize < totalBytes)) {
    throw new Error(`下载不完整 (${finalSize}/${totalBytes} bytes)`);
  }
  rmSync(destFile, { force: true });
  renameSync(partFile, destFile);
  console.log(`[asr-bundle] 完成 ${label}: ${fmtMb(finalSize)} MB`);
  return destFile;
}

async function downloadToCache(urls, destFile, label) {
  if (existsSync(destFile) && statSync(destFile).size > 0) {
    console.log(`[asr-bundle] 复用缓存 ${label}: ${destFile}`);
    return destFile;
  }
  const list = Array.isArray(urls) ? urls : [urls];
  let lastErr = null;
  for (const url of list) {
    try {
      return await downloadSingleUrl(url, destFile, label);
    } catch (err) {
      lastErr = err;
      console.warn(`[asr-bundle] 源不可用 (${url}): ${err?.message ?? err}`);
    }
  }
  throw new Error(`下载 ${label} 失败：${lastErr?.message ?? "所有镜像均不可用"}`);
}

async function resolveNpmTarballUrl(registries, pkgName, wantedVersion) {
  let lastErr = null;
  for (const registry of registries) {
    const metaUrl = `${registry}/${encodeURIComponent(pkgName)}`;
    try {
      const res = await fetch(metaUrl, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const ver = data.versions?.[wantedVersion]
        ? wantedVersion
        : data["dist-tags"]?.latest;
      if (!ver || !data.versions?.[ver]?.dist?.tarball) {
        throw new Error(`未找到 npm 包版本：${pkgName}@${wantedVersion}`);
      }
      return { version: ver, tarball: data.versions[ver].dist.tarball, registry };
    } catch (err) {
      lastErr = err;
      console.warn(`[asr-bundle] 读取 npm 源失败 (${metaUrl}): ${err?.message ?? err}`);
    }
  }
  throw new Error(`读取 ${pkgName} 元信息失败：${lastErr?.message ?? "全部源失败"}`);
}

function extractNpmPackage(tarballPath, destDir) {
  mkdirSync(destDir, { recursive: true });
  execFileSync("tar", ["-xzf", tarballPath, "-C", destDir, "--strip-components=1"], {
    stdio: "inherit",
  });
}

function licensesText({ sherpaVersion }) {
  return [
    "AI Watcher Local ASR Enhancement Bundle - Open Source Licenses",
    "================================================================",
    "",
    `1. sherpa-onnx / sherpa-onnx-node (v${sherpaVersion})`,
    "   License: Apache-2.0",
    "   Source: https://github.com/k2-fsa/sherpa-onnx",
    "",
    "2. SenseVoice-Small (sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17 int8)",
    "   License: Apache-2.0 (FunAudioLLM / ModelScope / k2-fsa)",
    "   Source: https://github.com/FunAudioLLM/SenseVoice",
    "",
    "3. Silero VAD (silero_vad.onnx)",
    "   License: MIT",
    "   Source: https://github.com/snakers4/silero-vad",
    "",
    "All speech recognition runs 100% locally in user RAM. No audio is saved to disk or uploaded.",
    "",
  ].join("\n");
}

function createArchive({ stagingDir, outFile, format }) {
  mkdirSync(dirname(outFile), { recursive: true });
  rmSync(outFile, { force: true });
  if (format === "tar.gz") {
    execFileSync("tar", ["-czf", outFile, "-C", stagingDir, "."], { stdio: "inherit" });
    return;
  }
  if (format === "zip") {
    if (process.platform === "win32") {
      execFileSync(
        "powershell",
        ["-NoProfile", "-Command", `Compress-Archive -Path '${stagingDir}\\*' -DestinationPath '${outFile}' -Force`],
        { stdio: "inherit" },
      );
      return;
    }
    execFileSync("zip", ["-rq", outFile, "."], { cwd: stagingDir, stdio: "inherit" });
    return;
  }
  throw new Error(`未知打包格式：${format}`);
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  const platforms = resolvePlatforms(args.platform);
  const sources = buildSourceLists(args);

  const previewManifest = {
    schema_version: 1,
    updated_at: new Date().toISOString(),
    model: {
      name: "SenseVoice-Small (int8) + Silero-VAD",
      engine: `sherpa-onnx-node@${args.sherpaVersion}`,
      licenses: ["Apache-2.0", "MIT"],
    },
    bundles: {},
  };

  for (const p of platforms) {
    const spec = PLATFORM_SPECS[p];
    const filename = `ai-watcher-asr-${args.version}-${p}.${spec.ext}`;
    previewManifest.bundles[p] = {
      version: args.version,
      filename,
      format: spec.format,
      npm_package: spec.npmPlatformPkg,
      out_path: join(args.outDir, filename),
    };
  }

  if (args.dryRun) {
    console.log(JSON.stringify({
      dry_run: true,
      platforms,
      out_dir: args.outDir,
      sources,
      manifest_preview: previewManifest,
    }, null, 2));
    return;
  }

  mkdirSync(args.outDir, { recursive: true });
  mkdirSync(args.cacheDir, { recursive: true });

  // 1. 直接拉取纯 int8 单文件与 Silero-VAD（省去 ~900 MB 冗余 FP32 权重）
  const vadFile = await downloadToCache(
    sources.sileroVadUrls,
    join(args.cacheDir, "silero_vad.onnx"),
    "Silero-VAD (MIT)",
  );
  const svModelFile = await downloadToCache(
    sources.senseVoiceModelUrls,
    join(args.cacheDir, "sense-voice", "model.int8.onnx"),
    "SenseVoice-Small int8 模型 (Apache-2.0)",
  );
  const svTokensFile = await downloadToCache(
    sources.senseVoiceTokensUrls,
    join(args.cacheDir, "sense-voice", "tokens.txt"),
    "SenseVoice-Small 词表 tokens.txt",
  );

  // 2. 下载 sherpa-onnx-node 主包
  const mainMeta = await resolveNpmTarballUrl(sources.npmRegistries, "sherpa-onnx-node", args.sherpaVersion);
  const mainTarball = await downloadToCache(
    [mainMeta.tarball],
    join(args.cacheDir, `sherpa-onnx-node-${mainMeta.version}.tgz`),
    `sherpa-onnx-node@${mainMeta.version}`,
  );

  // 读取既有 manifest（支持增量构建单平台）
  const manifestPath = join(args.outDir, "manifest.json");
  let existingManifest = null;
  if (existsSync(manifestPath)) {
    try {
      existingManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {}
  }
  const finalManifest = {
    schema_version: 1,
    updated_at: new Date().toISOString(),
    model: {
      name: "SenseVoice-Small (int8) + Silero-VAD",
      engine: `sherpa-onnx-node@${mainMeta.version}`,
      licenses: ["Apache-2.0", "MIT"],
    },
    bundles: { ...(existingManifest?.bundles || {}) },
  };

  for (const p of platforms) {
    const spec = PLATFORM_SPECS[p];
    const platMeta = await resolveNpmTarballUrl(sources.npmRegistries, spec.npmPlatformPkg, mainMeta.version);
    const platTarball = await downloadToCache(
      [platMeta.tarball],
      join(args.cacheDir, `${spec.npmPlatformPkg}-${platMeta.version}.tgz`),
      `${spec.npmPlatformPkg}@${platMeta.version}`,
    );

    const staging = join(args.cacheDir, `staging-${p}`);
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(join(staging, "models", "sense-voice"), { recursive: true });
    mkdirSync(join(staging, "runtime", "node_modules", "sherpa-onnx-node"), { recursive: true });
    mkdirSync(join(staging, "runtime", "node_modules", spec.npmPlatformPkg), { recursive: true });

    copyFileSync(vadFile, join(staging, "models", "silero_vad.onnx"));
    copyFileSync(svModelFile, join(staging, "models", "sense-voice", "model.int8.onnx"));
    copyFileSync(svTokensFile, join(staging, "models", "sense-voice", "tokens.txt"));

    extractNpmPackage(mainTarball, join(staging, "runtime", "node_modules", "sherpa-onnx-node"));
    extractNpmPackage(platTarball, join(staging, "runtime", "node_modules", spec.npmPlatformPkg));

    writeFileSync(join(staging, "LICENSES.txt"), licensesText({ sherpaVersion: mainMeta.version }), "utf8");
    writeFileSync(
      join(staging, "bundle.json"),
      JSON.stringify(
        {
          version: args.version,
          platform: p,
          engine: `sherpa-onnx-node@${mainMeta.version}`,
          native_pkg: `${spec.npmPlatformPkg}@${platMeta.version}`,
          model_name: "SenseVoice-Small (int8) + Silero-VAD",
          licenses: ["Apache-2.0", "MIT"],
          built_at: new Date().toISOString(),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );

    const filename = `ai-watcher-asr-${args.version}-${p}.${spec.ext}`;
    const outFile = join(args.outDir, filename);
    createArchive({ stagingDir: staging, outFile, format: spec.format });
    rmSync(staging, { recursive: true, force: true });

    const sizeBytes = statSync(outFile).size;
    const sha256 = sha256File(outFile);
    finalManifest.bundles[p] = {
      version: args.version,
      filename,
      format: spec.format,
      size_bytes: sizeBytes,
      sha256,
    };
    console.log(`[asr-bundle] 完成 ${p}: ${outFile} (${fmtMb(sizeBytes)} MB, sha256=${sha256.slice(0, 12)}...)`);
  }

  writeFileSync(manifestPath, JSON.stringify(finalManifest, null, 2) + "\n", "utf8");
  console.log(`[asr-bundle] 已写入清单: ${manifestPath}`);
}

run().catch((err) => {
  console.error("[asr-bundle] 失败:", err?.message ?? err);
  process.exit(1);
});
