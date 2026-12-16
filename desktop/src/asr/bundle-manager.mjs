import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function dirSizeBytes(dir) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) {
      try { total += statSync(full).size; } catch {}
    }
  }
  return total;
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    const s = createReadStream(filePath);
    s.on("data", (chunk) => hash.update(chunk));
    s.on("error", reject);
    s.on("end", resolve);
  });
  return hash.digest("hex");
}

function safeCleanFilename(name) {
  const text = String(name ?? "").trim();
  if (!text || !/^[a-zA-Z0-9._-]+$/.test(text) || text.includes("..")) {
    throw new Error("增强包文件名不合法");
  }
  return text;
}

async function extractArchive({ archivePath, destDir, format, platform = process.platform }) {
  mkdirSync(destDir, { recursive: true });
  const fmt = format || (archivePath.endsWith(".zip") ? "zip" : "tar.gz");
  if (fmt === "tar.gz") {
    await execFileAsync("tar", ["-xzf", archivePath, "-C", destDir]);
    return;
  }
  if (fmt === "zip") {
    if (platform === "win32") {
      try {
        await execFileAsync("tar", ["-xf", archivePath, "-C", destDir]);
        return;
      } catch {
        await execFileAsync("powershell", [
          "-NoProfile",
          "-Command",
          `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
        ]);
        return;
      }
    }
    try {
      await execFileAsync("unzip", ["-oq", archivePath, "-d", destDir]);
    } catch {
      await execFileAsync("tar", ["-xf", archivePath, "-C", destDir]);
    }
    return;
  }
  throw new Error(`不支持的增强包格式：${fmt}`);
}

export function createAsrBundleManager({
  asrDir,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
  log = () => {},
} = {}) {
  const platformKey = `${platform}-${arch}`;
  const currentDir = join(asrDir, "current");
  const downloadDir = join(asrDir, ".download");

  function resolveInstalledPaths(rootDir = currentDir) {
    return {
      root: rootDir,
      vadModel: join(rootDir, "models", "silero_vad.onnx"),
      asrModel: join(rootDir, "models", "sense-voice", "model.int8.onnx"),
      asrTokens: join(rootDir, "models", "sense-voice", "tokens.txt"),
      runtimeDir: join(rootDir, "runtime"),
      manifestFile: join(rootDir, "bundle.json"),
    };
  }

  function hasRequiredFiles(paths) {
    return (
      existsSync(paths.vadModel) &&
      existsSync(paths.asrModel) &&
      existsSync(paths.asrTokens) &&
      existsSync(paths.runtimeDir)
    );
  }

  function getInstalledInfo() {
    const paths = resolveInstalledPaths(currentDir);
    if (!hasRequiredFiles(paths)) {
      return {
        installed: false,
        platformKey,
        version: null,
        sizeBytes: 0,
        installedAt: null,
        modelName: null,
        paths: null,
      };
    }
    let meta = {};
    if (existsSync(paths.manifestFile)) {
      try {
        meta = JSON.parse(readFileSync(paths.manifestFile, "utf8"));
      } catch {}
    }
    return {
      installed: true,
      platformKey,
      version: typeof meta.version === "string" ? meta.version : "1.0.0",
      sizeBytes: dirSizeBytes(currentDir),
      installedAt: typeof meta.installed_at === "string" ? meta.installed_at : null,
      modelName: typeof meta.model_name === "string" ? meta.model_name : "SenseVoice-Small (int8) + Silero-VAD",
      paths,
    };
  }

  async function fetchManifest(baseUrl) {
    const cleanBase = String(baseUrl ?? "").trim().replace(/\/+$/, "");
    if (!cleanBase) throw new Error("未配置增强包服务地址");
    const url = `${cleanBase}/v1/assets/asr/manifest.json`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`无法获取增强包清单（HTTP ${res.status}）`);
    }
    const json = await res.json();
    const bundle = json?.bundles?.[platformKey] ?? null;
    return {
      supported: Boolean(bundle),
      platformKey,
      model: json?.model ?? {
        name: "SenseVoice-Small (int8) + Silero-VAD",
        engine: "sherpa-onnx",
        licenses: ["Apache-2.0", "MIT"],
      },
      bundle,
      raw: json,
    };
  }

  async function activateStaging(stagingDir, meta = {}) {
    const paths = resolveInstalledPaths(stagingDir);
    if (!hasRequiredFiles(paths)) {
      throw new Error("增强包内容不完整，缺少必要模型或推理引擎文件");
    }
    const bundleMeta = {
      version: meta.version || "1.0.0",
      platform: platformKey,
      model_name: meta.modelName || "SenseVoice-Small (int8) + Silero-VAD",
      licenses: ["Apache-2.0", "MIT"],
      installed_at: new Date().toISOString(),
    };
    writeFileSync(paths.manifestFile, JSON.stringify(bundleMeta, null, 2) + "\n", "utf8");
    const backupDir = join(asrDir, `.backup-${Date.now()}`);
    if (existsSync(currentDir)) {
      renameSync(currentDir, backupDir);
    }
    try {
      renameSync(stagingDir, currentDir);
      rmSync(backupDir, { recursive: true, force: true });
    } catch (err) {
      if (!existsSync(currentDir) && existsSync(backupDir)) {
        try { renameSync(backupDir, currentDir); } catch {}
      }
      throw err;
    }
  }

  async function downloadAndInstall({ baseUrl, onProgress = () => {}, signal } = {}) {
    const cleanBase = String(baseUrl ?? "").trim().replace(/\/+$/, "");
    const manifest = await fetchManifest(cleanBase);
    if (!manifest.bundle) {
      throw new Error(`服务端暂未提供 ${platformKey} 平台的增强包`);
    }
    const filename = safeCleanFilename(manifest.bundle.filename);
    const expectedSha = String(manifest.bundle.sha256 ?? "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
      throw new Error("清单缺少合法的 SHA-256 校验值");
    }
    const format = manifest.bundle.format === "zip" || filename.endsWith(".zip") ? "zip" : "tar.gz";

    mkdirSync(downloadDir, { recursive: true });
    const partPath = join(downloadDir, `${filename}.part`);
    let existingBytes = 0;
    if (existsSync(partPath)) {
      try { existingBytes = statSync(partPath).size; } catch { existingBytes = 0; }
    }

    const headers = {};
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
    }
    const assetUrl = `${cleanBase}/v1/assets/asr/${filename}`;
    log(`[asr] 开始下载增强包 ${assetUrl} (offset=${existingBytes})`);
    const res = await fetchImpl(assetUrl, { headers, signal });

    let append = false;
    let totalBytes = Number(manifest.bundle.size_bytes ?? 0);
    if (res.status === 206 && existingBytes > 0) {
      append = true;
      const contentRange = res.headers?.get?.("content-range") || "";
      const m = contentRange.match(/\/(\d+)$/);
      if (m) totalBytes = Number(m[1]);
    } else if (res.ok) {
      existingBytes = 0;
      const len = Number(res.headers?.get?.("content-length") ?? 0);
      if (len > 0) totalBytes = len;
    } else if (res.status === 416 && existingBytes > 0) {
      // 可能已完整下载到 .part，直接校验
      const gotSha = await sha256File(partPath);
      if (gotSha !== expectedSha) {
        rmSync(partPath, { force: true });
        throw new Error("续传文件校验不一致，请重新下载");
      }
      return finalizeArchive(partPath, format, manifest, onProgress);
    } else {
      throw new Error(`增强包下载失败（HTTP ${res.status}）`);
    }

    let receivedBytes = existingBytes;
    const startedAt = Date.now();
    let lastReportAt = 0;
    onProgress({
      phase: "downloading",
      receivedBytes,
      totalBytes,
      percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
      bytesPerSec: 0,
    });

    if (res.body) {
      const ws = createWriteStream(partPath, { flags: append ? "a" : "w" });
      const counter = new Transform({
        transform(chunk, _encoding, callback) {
          if (signal?.aborted) {
            callback(new DOMException("下载已取消", "AbortError"));
            return;
          }
          receivedBytes += chunk.length;
          const now = Date.now();
          if (now - lastReportAt >= 120) {
            lastReportAt = now;
            const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
            onProgress({
              phase: "downloading",
              receivedBytes,
              totalBytes,
              percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
              bytesPerSec: Math.round((receivedBytes - existingBytes) / elapsedSec),
            });
          }
          callback(null, chunk);
        },
      });
      // pipeline 只挂一次 error 监听，并在流结束后关闭写流，避免每个 chunk 累积监听器。
      const source = typeof res.body.getReader === "function"
        ? Readable.fromWeb(res.body)
        : Readable.from(res.body);
      await pipeline(source, counter, ws);
    }

    onProgress({
      phase: "verifying",
      receivedBytes,
      totalBytes,
      percent: 99,
      bytesPerSec: 0,
    });

    const gotSha = await sha256File(partPath);
    if (gotSha !== expectedSha) {
      rmSync(partPath, { force: true });
      throw new Error("增强包 SHA-256 校验未通过，文件可能已损坏");
    }

    return finalizeArchive(partPath, format, manifest, onProgress);
  }

  async function finalizeArchive(archivePath, format, manifest, onProgress) {
    onProgress({ phase: "extracting", receivedBytes: 0, totalBytes: 0, percent: 99, bytesPerSec: 0 });
    const stagingDir = join(asrDir, `.staging-${Date.now()}`);
    rmSync(stagingDir, { recursive: true, force: true });
    try {
      await extractArchive({ archivePath, destDir: stagingDir, format, platform });
      await activateStaging(stagingDir, {
        version: manifest?.bundle?.version || "1.0.0",
        modelName: manifest?.model?.name || "SenseVoice-Small (int8) + Silero-VAD",
      });
    } catch (err) {
      rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
    rmSync(downloadDir, { recursive: true, force: true });
    onProgress({ phase: "ready", receivedBytes: 0, totalBytes: 0, percent: 100, bytesPerSec: 0 });
    return getInstalledInfo();
  }

  async function installFromArchive(archivePath) {
    if (!archivePath || !existsSync(archivePath)) {
      throw new Error("找不到指定的增强包文件");
    }
    const format = archivePath.toLowerCase().endsWith(".zip") ? "zip" : "tar.gz";
    const stagingDir = join(asrDir, `.staging-${Date.now()}`);
    rmSync(stagingDir, { recursive: true, force: true });
    try {
      await extractArchive({ archivePath, destDir: stagingDir, format, platform });
      let meta = {};
      const bundleJson = join(stagingDir, "bundle.json");
      if (existsSync(bundleJson)) {
        try { meta = JSON.parse(readFileSync(bundleJson, "utf8")); } catch {}
      }
      await activateStaging(stagingDir, {
        version: meta.version || "local",
        modelName: meta.model_name || "SenseVoice-Small (int8) + Silero-VAD",
      });
    } catch (err) {
      rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
    return getInstalledInfo();
  }

  function uninstall() {
    const freedBytes = dirSizeBytes(asrDir);
    rmSync(asrDir, { recursive: true, force: true });
    log(`[asr] 已卸载本地语音增强包，释放 ${freedBytes} 字节`);
    return { ok: true, freedBytes };
  }

  return {
    platformKey,
    getInstalledInfo,
    fetchManifest,
    downloadAndInstall,
    installFromArchive,
    uninstall,
  };
}
